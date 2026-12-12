/*
 * wordle-worker.js — pattern / entropy compute kernel for the Wordle solver.
 *
 * Runs off the main thread. Every hot loop works on packed typed arrays and
 * allocates nothing per guess/target pair, which keeps V8 on the fast path.
 *
 * Protocol (main -> worker)
 *   { type: 'init',    length, N, letters: ArrayBuffer, counts: ArrayBuffer }
 *   { type: 'targets', generation, indices: Int32Array }
 *   { type: 'job',     jobId, generation, start, guessIdx: Int32Array }
 *
 * Protocol (worker -> main)
 *   { type: 'result',  jobId, generation, start, entropies: Float64Array }
 *
 * Data layout
 *   letters[i * length + p]  letter code 0..25 at position p of word i
 *   counts[i * 26 + c]       number of times letter c occurs in word i
 *
 * Pattern encoding
 *   A pattern is a base-3 integer, one digit per position (0 gray, 1 yellow,
 *   2 green) with the first letter as the most significant digit. The longest
 *   supported word (11) only needs 3^11 = 177147 distinct codes, so a plain
 *   Uint32Array works as the histogram for every length.
 */
'use strict';

var LENGTH = 0;
var WORD_COUNT = 0;
var WEIGHTS = null;        // Int32Array(LENGTH) — base-3 place value per position
var LETTERS = null;        // Uint8Array(WORD_COUNT * LENGTH)
var COUNTS = null;         // Uint8Array(WORD_COUNT * 26)
var DISTINCT = null;       // Uint8Array(WORD_COUNT) — 1 when no letter repeats
var PAT_COUNTS = null;     // Uint32Array(3^LENGTH) — histogram scratch
var PAT_TOUCHED = null;    // Int32Array(3^LENGTH) — list of dirty buckets
var USED = null;           // Int16Array(26) — per-pair letter supply scratch
var USED_TOUCHED = null;   // Uint8Array(LENGTH * 2) — dirty supply slots
var TARGETS = null;        // Int32Array — candidate indices for the live generation
var TARGET_COUNT = 0;
var TARGET_GENERATION = -1;

// ==========================
// Initialisation
// ==========================
function init(msg) {
    LENGTH = msg.length | 0;
    WORD_COUNT = msg.N | 0;
    LETTERS = new Uint8Array(msg.letters);
    COUNTS = new Uint8Array(msg.counts);

    WEIGHTS = new Int32Array(LENGTH);
    var place = 1;
    for (var p = LENGTH - 1; p >= 0; p--) {
        WEIGHTS[p] = place;
        place *= 3;
    }

    DISTINCT = new Uint8Array(WORD_COUNT);
    for (var i = 0; i < WORD_COUNT; i++) {
        var base = i * LENGTH;
        var mask = 0;
        var ok = 1;
        for (var q = 0; q < LENGTH; q++) {
            var bit = 1 << LETTERS[base + q];
            if (mask & bit) { ok = 0; break; }
            mask |= bit;
        }
        DISTINCT[i] = ok;
    }

    PAT_COUNTS = new Uint32Array(place);
    PAT_TOUCHED = new Int32Array(place);
    USED = new Int16Array(26);
    USED_TOUCHED = new Uint8Array(LENGTH * 2);

    TARGETS = null;
    TARGET_COUNT = 0;
    TARGET_GENERATION = -1;
}

// ==========================
// Entropy — guesses with no repeated letters
// ==========================
// Every guess letter occurs once, so a letter can be yellow at most one
// position: no supply bookkeeping is needed at all.
function entropyDistinct(gIdx, targets, tn) {
    var letters = LETTERS;
    var counts = COUNTS;
    var weights = WEIGHTS;
    var patCounts = PAT_COUNTS;
    var touched = PAT_TOUCHED;
    var n = LENGTH;
    var gb = gIdx * n;
    var inv = 1 / tn;
    var nTouched = 0;
    var sum = 0;

    for (var k = 0; k < tn; k++) {
        var ti = targets[k];
        var tb = ti * n;
        var cb = ti * 26;
        var code = 0;
        for (var p = 0; p < n; p++) {
            var gc = letters[gb + p];
            var w = weights[p];
            if (gc === letters[tb + p]) code += w + w;
            else if (counts[cb + gc] !== 0) code += w;
        }
        if (patCounts[code] === 0) { touched[nTouched] = code; nTouched++; }
        patCounts[code] += 1;
    }

    for (var b = 0; b < nTouched; b++) {
        var bucket = touched[b];
        var prob = patCounts[bucket] * inv;
        sum -= prob * Math.log2(prob);
        patCounts[bucket] = 0;
    }
    return sum;
}

// ==========================
// Entropy — general case (repeated guess letters)
// ==========================
// Greens consume the target's supply of a letter first; yellows then take what
// is left, scanning positions left to right. A touched list keeps the scratch
// arrays clean without clearing 26 slots per pair.
function entropyGeneric(gIdx, targets, tn) {
    var letters = LETTERS;
    var counts = COUNTS;
    var weights = WEIGHTS;
    var used = USED;
    var usedTouched = USED_TOUCHED;
    var patCounts = PAT_COUNTS;
    var touched = PAT_TOUCHED;
    var n = LENGTH;
    var gb = gIdx * n;
    var inv = 1 / tn;
    var nTouched = 0;
    var sum = 0;

    for (var k = 0; k < tn; k++) {
        var ti = targets[k];
        var tb = ti * n;
        var cb = ti * 26;
        var code = 0;
        var nu = 0;

        // Green pass — also consumes supply for the yellow phase.
        for (var p = 0; p < n; p++) {
            var gc = letters[gb + p];
            if (gc === letters[tb + p]) {
                used[gc] += 1;
                usedTouched[nu] = gc;
                nu++;
                code += weights[p] + weights[p];
            }
        }

        // Yellow pass — left to right while supply lasts.
        for (var q = 0; q < n; q++) {
            var lc = letters[gb + q];
            if (letters[tb + q] === lc) continue;
            if (counts[cb + lc] !== used[lc]) {
                used[lc] += 1;
                usedTouched[nu] = lc;
                nu++;
                code += weights[q];
            }
        }

        for (var r = 0; r < nu; r++) used[usedTouched[r]] = 0;

        if (patCounts[code] === 0) { touched[nTouched] = code; nTouched++; }
        patCounts[code] += 1;
    }

    for (var b = 0; b < nTouched; b++) {
        var bucket = touched[b];
        var prob = patCounts[bucket] * inv;
        sum -= prob * Math.log2(prob);
        patCounts[bucket] = 0;
    }
    return sum;
}

// ==========================
// Job execution
// ==========================
function runJob(msg) {
    var guesses = msg.guessIdx;
    var count = guesses.length;
    var out = new Float64Array(count);

    if (msg.generation === TARGET_GENERATION && TARGET_COUNT !== 0) {
        var targets = TARGETS;
        var tn = TARGET_COUNT;
        for (var i = 0; i < count; i++) {
            var g = guesses[i];
            out[i] = DISTINCT[g] ? entropyDistinct(g, targets, tn) : entropyGeneric(g, targets, tn);
        }
    }

    self.postMessage(
        { type: 'result', jobId: msg.jobId, generation: msg.generation, start: msg.start, entropies: out },
        [out.buffer, guesses.buffer]
    );
}

self.onmessage = function (event) {
    var msg = event.data;
    switch (msg.type) {
        case 'init':
            init(msg);
            break;
        case 'targets':
            TARGETS = msg.indices;
            TARGET_COUNT = TARGETS.length;
            TARGET_GENERATION = msg.generation;
            break;
        case 'job':
            runJob(msg);
            break;
        default:
            break;
    }
};
