/*
 * solver.js — Entropy Wordle Solver (main thread).
 *
 * Design notes
 *   - The dictionary is parsed once into per-length buckets. Only the selected
 *     length is packed into typed arrays (letters + letter counts), so no
 *     per-word char arrays are retained for the other 140k words.
 *   - All entropy maths runs in wordle-worker.js, one chunk of guesses at a
 *     time, so the UI thread never blocks. A pure-JS fallback is used when
 *     workers are unavailable.
 *   - The guess pool is trimmed deterministically (never randomly) when a full
 *     scan would exceed the pair budget, and rankings are cached per candidate
 *     set so repeat calculations are instant.
 */
const WordleSolver = (() => {
    'use strict';

    // ==========================
    // Constants
    // ==========================
    const MIN_WORD_LENGTH = 4;
    const MAX_WORD_LENGTH = 11;
    const DISPLAY_LIMIT = 250;
    const CHUNK_SIZE = 64;
    const MAX_WORKERS = 6;
    /** Guess/target pairs each worker may evaluate before the pool is trimmed.
     *  Sized from measured in-browser throughput (~13 M pairs/s per worker under
     *  multi-worker contention) to keep a calculation near 0.7 s. */
    const PAIR_BUDGET_PER_WORKER = 10 * 1000 * 1000;
    /** Candidate sample size used to pre-rank guesses on oversized pools. */
    const PREFILTER_SAMPLE = 512;
    const RENDER_THROTTLE_MS = 120;
    const RESULT_CACHE_LIMIT = 24;
    const DICTIONARY_URL = '/wordle/wordl.txt';
    const PATTERN_RE = /^[012]+$/;

    // ==========================
    // DOM cache
    // ==========================
    const DOM = {
        tg: document.getElementById('topGuesses'),
        count: document.getElementById('count'),
        maxEvalCount: document.getElementById('maxEvalCount'),
        bonusDisplay: document.getElementById('winBonusDisplay'),
        wordLength: document.getElementById('wordLength'),
        guessWord: document.getElementById('guessWord'),
        pattern: document.getElementById('pattern'),
        calculateBtn: document.getElementById('calculateBtn'),
        submitBtn: document.getElementById('submitFeedbackBtn'),
        resetBtn: document.getElementById('resetBtn'),
        hardModeToggle: document.getElementById('hardModeToggle')
    };

    // ==========================
    // State
    // ==========================
    const wordsByLength = new Map();   // length -> string[]
    const wordIndex = new Map();       // word -> index inside its length bucket
    const resultCache = new Map();     // candidate signature -> ranking entry

    let dictionaryReady = false;
    let currentLength = 5;
    let words = [];                    // words for currentLength
    let wordCount = 0;
    let letters = null;                // Uint8Array(wordCount * currentLength)
    let counts = null;                 // Uint8Array(wordCount * 26)
    let weights = null;                // Int32Array(currentLength), base-3 places
    let patternSpace = 1;              // 3 ^ currentLength
    let allIndices = new Int32Array(0);
    let candidateIndices = new Int32Array(0);
    let candidateMask = new Uint8Array(0);
    let hardMode = false;
    let running = false;
    let generation = 0;
    let backend = null;
    let pendingLength = DOM.wordLength ? Number(DOM.wordLength.value) || 5 : 5;

    // ==========================
    // Small utilities
    // ==========================
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));
    const formatInt = value => Number(value).toLocaleString('en-US');

    /** Stable, order-sensitive hash of a candidate index list. */
    function signatureOf(indices) {
        let hash = 0x811c9dc5 >>> 0;
        for (let i = 0; i < indices.length; i++) {
            hash = (hash ^ indices[i]) >>> 0;
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        return currentLength + ':' + (hardMode ? 1 : 0) + ':' + indices.length.toString(36) + ':' + hash.toString(36);
    }

    /** Deterministic xorshift32 used for the pre-ranking candidate sample. */
    function makeRandom(seedText) {
        let seed = 0x9e3779b9 | 0;
        for (let i = 0; i < seedText.length; i++) {
            seed = (Math.imul(seed, 31) + seedText.charCodeAt(i)) | 0;
        }
        if (seed === 0) seed = 0x9e3779b9 | 0;
        return function next(bound) {
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            return (seed >>> 0) % bound;
        };
    }

    /** Reservoir sample of candidate indices — reproducible for a given set. */
    function sampleIndices(indices, size, seedText) {
        const total = indices.length;
        if (size >= total) return indices.slice();
        const out = new Int32Array(size);
        for (let i = 0; i < size; i++) out[i] = indices[i];
        const next = makeRandom(seedText);
        for (let i = size; i < total; i++) {
            const slot = next(i + 1);
            if (slot < size) out[slot] = indices[i];
        }
        return out;
    }

    /** Orders indices by descending proxy entropy (deterministic tie-break). */
    function selectTopK(indices, proxy, k) {
        if (k >= indices.length) return indices.slice();
        const order = new Array(indices.length);
        for (let i = 0; i < order.length; i++) order[i] = i;
        order.sort((a, b) => (proxy[b] - proxy[a]) || (a - b));
        const out = new Int32Array(k);
        for (let i = 0; i < k; i++) out[i] = indices[order[i]];
        return out;
    }

    /**
     * Decides whether the whole guess pool fits the pair budget. When it does
     * not, a sampled pre-ranking shrinks the pool to `k` guesses deterministically.
     */
    function planSearch(targetCount, guessCount, budget) {
        if (guessCount * targetCount <= budget) {
            return { prefilter: false, sampleSize: 0, k: guessCount, pairs: guessCount * targetCount };
        }
        const sampleSize = Math.min(targetCount, PREFILTER_SAMPLE);
        const remaining = Math.max(0, budget - guessCount * sampleSize);
        let k = Math.floor(remaining / targetCount);
        k = Math.max(DISPLAY_LIMIT, Math.min(guessCount, k));
        return { prefilter: true, sampleSize, k, pairs: guessCount * sampleSize + k * targetCount };
    }

    // ==========================
    // Dictionary: parse once, bucket by length
    // ==========================
    function parseDictionary(text) {
        wordsByLength.clear();
        wordIndex.clear();

        const seen = new Set();
        const lines = text.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let end = line.length;
            if (end !== 0 && line.charCodeAt(end - 1) === 13) end--;   // strip CR
            if (end < MIN_WORD_LENGTH || end > MAX_WORD_LENGTH) continue;

            let valid = true;
            for (let p = 0; p < end; p++) {
                const code = line.charCodeAt(p);
                if (code < 97 || code > 122) { valid = false; break; }   // a-z only
            }
            if (!valid) continue;

            const word = end === line.length ? line : line.slice(0, end);
            if (seen.has(word)) continue;
            seen.add(word);

            let bucket = wordsByLength.get(end);
            if (!bucket) { bucket = []; wordsByLength.set(end, bucket); }
            bucket.push(word);
        }
    }

    /** Packs the selected length into the typed arrays used by every kernel. */
    function prepareLength(length) {
        currentLength = length;
        words = wordsByLength.get(length) || [];
        wordCount = words.length;

        wordIndex.clear();
        for (let i = 0; i < wordCount; i++) wordIndex.set(words[i], i);

        letters = new Uint8Array(wordCount * length);
        counts = new Uint8Array(wordCount * 26);
        for (let i = 0; i < wordCount; i++) {
            const word = words[i];
            const lb = i * length;
            const cb = i * 26;
            for (let p = 0; p < length; p++) {
                const code = word.charCodeAt(p) - 97;
                letters[lb + p] = code;
                counts[cb + code] += 1;
            }
        }

        weights = new Int32Array(length);
        let place = 1;
        for (let p = length - 1; p >= 0; p--) { weights[p] = place; place *= 3; }
        patternSpace = place;

        allIndices = new Int32Array(wordCount);
        for (let i = 0; i < wordCount; i++) allIndices[i] = i;

        candidateIndices = allIndices;
        candidateMask = new Uint8Array(wordCount);
        candidateMask.fill(1);

        resultCache.clear();
        if (backend) backend.initLength(length, wordCount, letters, counts);

        if (DOM.guessWord && DOM.pattern) {
            DOM.guessWord.maxLength = length;
            DOM.pattern.maxLength = length;
            // The best starting guess is filled in once the ranking arrives.
            DOM.guessWord.placeholder = 'Computing best guess...';
            DOM.pattern.placeholder = 'e.g. ' + '0'.repeat(length - 1) + '2';
            DOM.guessWord.value = '';
            DOM.pattern.value = '';
        }

        updateStats();
        renderNote('Ready. ' + formatInt(wordCount) + ' words loaded.');
    }

    // ==========================
    // Pattern kernel (main thread)
    // ==========================
    // Mirrors wordle-worker.js. Used to apply feedback and by the fallback
    // backend; returns the base-3 code of the pattern (guess vs target).
    const scratchUsed = new Int16Array(26);
    const scratchTouched = new Uint8Array(MAX_WORD_LENGTH * 2);
    const scratchGuess = new Uint8Array(MAX_WORD_LENGTH);

    function patternCode(guessLetters, targetIndex) {
        const n = currentLength;
        const tb = targetIndex * n;
        const cb = targetIndex * 26;
        let code = 0;
        let nu = 0;

        for (let p = 0; p < n; p++) {
            const gc = guessLetters[p];
            if (gc === letters[tb + p]) {
                scratchUsed[gc] += 1;
                scratchTouched[nu] = gc;
                nu++;
                code += weights[p] + weights[p];
            }
        }

        for (let p = 0; p < n; p++) {
            const gc = guessLetters[p];
            if (letters[tb + p] === gc) continue;
            if (counts[cb + gc] !== scratchUsed[gc]) {
                scratchUsed[gc] += 1;
                scratchTouched[nu] = gc;
                nu++;
                code += weights[p];
            }
        }

        for (let i = 0; i < nu; i++) scratchUsed[scratchTouched[i]] = 0;
        return code;
    }

    /** Entropy of a guess over an explicit target list (fallback backend). */
    function entropyOf(guessLetters, targets, tn, hist, touched) {
        let nTouched = 0;
        let sum = 0;
        const inv = 1 / tn;

        for (let k = 0; k < tn; k++) {
            const code = patternCode(guessLetters, targets[k]);
            if (hist[code] === 0) { touched[nTouched] = code; nTouched++; }
            hist[code] += 1;
        }

        for (let i = 0; i < nTouched; i++) {
            const code = touched[i];
            const prob = hist[code] * inv;
            sum -= prob * Math.log2(prob);
            hist[code] = 0;
        }
        return sum;
    }

    // ==========================
    // Compute backends
    // ==========================
    // Both backends expose the same contract:
    //   initLength(length, count, lettersData, countsData)
    //   setTargets(generation, indices)
    //   run(guesses, generation, onProgress) -> Promise<Float64Array>
    //   workerCount, kind, dispose()
    function createWorkerBackend() {
        if (typeof Worker !== 'function' || typeof location === 'undefined') return null;

        const requested = (navigator && navigator.hardwareConcurrency) || 4;
        const size = Math.max(1, Math.min(MAX_WORKERS, requested - 1));
        const url = new URL('wordle-worker.js', location.href).href;
        const slots = [];

        try {
            for (let i = 0; i < size; i++) {
                slots.push({ worker: new Worker(url), id: i, busy: false, dead: false });
            }
        } catch (err) {
            for (const slot of slots) slot.worker.terminate();
            return null;
        }

        let run = null;
        const IDLE_TIMEOUT_MS = 5000;

        function stopWatchdog(current) {
            if (current && current.timer !== null && current.timer !== undefined) {
                clearTimeout(current.timer);
                current.timer = null;
            }
        }

        /** Rejects a run that stops making progress (dead worker, missing script). */
        function armWatchdog(current) {
            stopWatchdog(current);
            current.timer = setTimeout(() => {
                if (run !== current) return;
                run = null;
                current.timer = null;
                current.reject(new Error('Worker timed out'));
            }, IDLE_TIMEOUT_MS);
        }

        function settle() {
            if (!run) return;
            const current = run;
            run = null;
            stopWatchdog(current);
            current.resolve(current.out);
        }

        function pump() {
            if (!run) return;
            for (let i = 0; i < slots.length; i++) {
                const slot = slots[i];
                if (slot.busy || slot.dead || run.next >= run.total) continue;
                const start = run.next;
                const end = Math.min(run.total, start + CHUNK_SIZE);
                run.next = end;
                slot.busy = true;
                const slice = run.guesses.slice(start, end);
                slot.worker.postMessage(
                    { type: 'job', jobId: slot.id, generation: run.generation, start, guessIdx: slice },
                    [slice.buffer]
                );
            }
            if (run.next >= run.total && run.completed >= run.total) settle();
        }

        function handleMessage(slot, msg) {
            slot.busy = false;
            const current = run;
            if (!current || msg.generation !== current.generation) { pump(); return; }
            current.out.set(msg.entropies, msg.start);
            current.completed += msg.entropies.length;
            if (current.onProgress) current.onProgress(current.completed, current.total);
            armWatchdog(current);
            pump();
        }

        function handleError(slot, message) {
            slot.dead = true;
            slot.busy = false;
            const current = run;
            run = null;
            stopWatchdog(current);
            if (current) current.reject(new Error(message || 'Worker failure'));
        }

        for (const slot of slots) {
            slot.worker.onmessage = event => handleMessage(slot, event.data);
            slot.worker.onerror = event => handleError(slot, event && event.message);
        }

        return {
            kind: 'worker',
            workerCount: slots.length,
            pairBudget: PAIR_BUDGET_PER_WORKER * slots.length,
            initLength(length, count, lettersData, countsData) {
                for (const slot of slots) {
                    const lettersCopy = lettersData.slice();
                    const countsCopy = countsData.slice();
                    slot.worker.postMessage(
                        { type: 'init', length, N: count, letters: lettersCopy.buffer, counts: countsCopy.buffer },
                        [lettersCopy.buffer, countsCopy.buffer]
                    );
                }
            },
            setTargets(gen, indices) {
                for (const slot of slots) {
                    const copy = indices.slice();
                    slot.worker.postMessage({ type: 'targets', generation: gen, indices: copy }, [copy.buffer]);
                }
            },
            run(guesses, gen, onProgress) {
                return new Promise((resolve, reject) => {
                    if (run) {
                        const stale = run;
                        run = null;
                        stopWatchdog(stale);
                        const cancelled = new Error('superseded');
                        cancelled.cancelled = true;
                        stale.reject(cancelled);
                    }
                    if (slots.every(slot => slot.dead)) {
                        reject(new Error('Workers unavailable'));
                        return;
                    }
                    run = {
                        generation: gen,
                        guesses,
                        total: guesses.length,
                        next: 0,
                        completed: 0,
                        out: new Float64Array(guesses.length),
                        onProgress,
                        timer: null,
                        resolve,
                        reject
                    };
                    if (run.total === 0) { settle(); return; }
                    pump();
                    if (run) armWatchdog(run);
                });
            },
            dispose() {
                stopWatchdog(run);
                run = null;
                for (const slot of slots) slot.worker.terminate();
            }
        };
    }

    /**
     * Fallback backend: same maths on the main thread, sliced into ~8 ms
     * timeboxes so input and rendering stay responsive.
     */
    function createInlineBackend() {
        let targets = null;
        let targetGeneration = -1;
        let hist = null;
        let touched = null;

        function ensureScratch() {
            if (!hist || hist.length !== patternSpace) {
                hist = new Uint32Array(patternSpace);
                touched = new Int32Array(patternSpace);
            }
        }

        return {
            kind: 'inline',
            workerCount: 1,
            // No worker threads: allow a larger pair budget because the sliced
            // loop keeps the page responsive even when the run takes longer.
            pairBudget: PAIR_BUDGET_PER_WORKER * 4,
            initLength() {
                targets = null;
                targetGeneration = -1;
                hist = null;
                touched = null;
            },
            setTargets(gen, indices) {
                targets = indices;
                targetGeneration = gen;
                ensureScratch();
            },
            async run(guesses, gen, onProgress) {
                const total = guesses.length;
                const out = new Float64Array(total);
                if (gen !== targetGeneration || !targets || targets.length === 0) return out;

                const tn = targets.length;
                const n = currentLength;
                let sliceStart = now();

                for (let i = 0; i < total; i++) {
                    const g = guesses[i];
                    const gb = g * n;
                    for (let p = 0; p < n; p++) scratchGuess[p] = letters[gb + p];
                    out[i] = entropyOf(scratchGuess, targets, tn, hist, touched);

                    if ((i & 15) === 0 && now() - sliceStart > 8) {
                        if (onProgress) onProgress(i + 1, total);
                        await nextTick();
                        if (gen !== targetGeneration) return out;   // superseded
                        sliceStart = now();
                    }
                }

                if (onProgress) onProgress(total, total);
                return out;
            },
            dispose() { }
        };
    }

    function createBackend() {
        const workerBackend = createWorkerBackend();
        return workerBackend || createInlineBackend();
    }

    // ==========================
    // Rendering
    // ==========================
    function renderNote(text) {
        if (!DOM.tg) return;
        const item = document.createElement('li');
        item.className = 'center-note';
        item.textContent = text;
        DOM.tg.replaceChildren(item);
    }

    function renderError(text) {
        if (!DOM.tg) return;
        const item = document.createElement('li');
        item.className = 'error-message';
        item.textContent = text;
        DOM.tg.replaceChildren(item);
    }

    function makeBadge(text, color) {
        const badge = document.createElement('span');
        badge.className = 'badge-' + color;
        badge.textContent = text;
        return badge;
    }

    function buildRow(word, entropyText, isCandidate, isWinner) {
        const item = document.createElement('li');
        item.className = 'clickable-word';
        item.dataset.word = word;

        const left = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = word.toUpperCase();
        left.appendChild(strong);
        if (isWinner) left.appendChild(makeBadge('Winner!', 'blue'));
        else if (isCandidate) left.appendChild(makeBadge('Possible Answer', 'green'));

        const right = document.createElement('div');
        right.className = 'entropy-val';
        right.textContent = entropyText;

        item.appendChild(left);
        item.appendChild(right);
        return item;
    }

    function renderRanking(entry) {
        if (!DOM.tg) return;
        const fragment = document.createDocumentFragment();
        const rows = entry.top.length;
        const winner = candidateIndices.length === 1;

        for (let i = 0; i < rows; i++) {
            const index = entry.top[i];
            const entropy = entry.entropy[i];
            fragment.appendChild(buildRow(
                words[index],
                entropy === null ? 'Only word left' : entropy.toFixed(3) + ' bits',
                candidateMask[index] !== 0,
                winner
            ));
        }

        DOM.tg.replaceChildren(fragment);
        updateEvaluated(entry.evaluated, entry.total);
        updateBestGuessPlaceholder(rows ? words[entry.top[0]] : '');
    }

    /** Mirrors the top ranked word into the guess box placeholder. */
    function updateBestGuessPlaceholder(word) {
        if (!DOM.guessWord) return;
        DOM.guessWord.placeholder = word
            ? 'Best guess: ' + word.toUpperCase()
            : 'e.g. ' + 'A'.repeat(currentLength);
    }

    function updateStats() {
        const remaining = candidateIndices.length;
        if (DOM.count) DOM.count.innerText = formatInt(remaining);
        if (DOM.bonusDisplay) {
            DOM.bonusDisplay.innerText = remaining <= 1 ? 'N/A' : (1 / Math.log2(remaining)).toFixed(3);
        }
    }

    function updateEvaluated(evaluated, total) {
        if (!DOM.maxEvalCount) return;
        DOM.maxEvalCount.innerText = total ? formatInt(evaluated) + ' / ' + formatInt(total) : '-';
    }

    function setBusy(busy) {
        if (!DOM.calculateBtn) return;
        DOM.calculateBtn.disabled = busy;
        DOM.calculateBtn.textContent = busy ? 'Calculating...' : 'Calculate Entropy';
    }

    /** Throttled progress feedback shared by both compute stages. */
    function progressHandler(prefix, total) {
        let lastPaint = 0;
        updateEvaluated(0, total);
        return function onProgress(done) {
            if (DOM.maxEvalCount) DOM.maxEvalCount.innerText = formatInt(done) + ' / ' + formatInt(total);
            const stamp = now();
            if (done < total && stamp - lastPaint < RENDER_THROTTLE_MS) return;
            lastPaint = stamp;
            const percent = total ? Math.floor((done * 100) / total) : 100;
            renderNote(prefix + ' - ' + percent + '% (' + formatInt(done) + ' / ' + formatInt(total) + ' guesses)');
        };
    }

    /** Ranks evaluated guesses by entropy + win bonus (only top rows are kept). */
    function buildRanking(guesses, entropies, targetCount) {
        const bonus = 1 / Math.log2(targetCount);
        const count = guesses.length;
        const scores = new Float64Array(count);
        const order = new Array(count);

        for (let i = 0; i < count; i++) {
            scores[i] = entropies[i] + (candidateMask[guesses[i]] !== 0 ? bonus : 0);
            order[i] = i;
        }
        order.sort((a, b) => (scores[b] - scores[a]) || (a - b));

        const limit = Math.min(DISPLAY_LIMIT, count);
        const top = new Int32Array(limit);
        const entropy = new Float64Array(limit);
        for (let i = 0; i < limit; i++) {
            top[i] = guesses[order[i]];
            entropy[i] = entropies[order[i]];
        }
        return { top, entropy };
    }

    function trimCache() {
        while (resultCache.size > RESULT_CACHE_LIMIT) {
            const oldest = resultCache.keys().next();
            if (oldest.done) break;
            resultCache.delete(oldest.value);
        }
    }

    // ==========================
    // Main calculation
    // ==========================
    async function calculate() {
        if (!dictionaryReady) { renderNote('Dictionary still loading...'); return; }
        if (running) return;

        const targetCount = candidateIndices.length;
        if (targetCount === 0) {
            renderNote('No valid words remain. Adjust the feedback or reset the game.');
            updateEvaluated(0, 0);
            updateBestGuessPlaceholder('');
            return;
        }
        if (targetCount === 1) {
            renderRanking({ top: Int32Array.of(candidateIndices[0]), entropy: [null], evaluated: 0, total: 0 });
            return;
        }

        hardMode = !!(DOM.hardModeToggle && DOM.hardModeToggle.checked);
        const cacheKey = signatureOf(candidateIndices);
        const cached = resultCache.get(cacheKey);
        if (cached) { renderRanking(cached); return; }

        running = true;
        setBusy(true);
        const gen = ++generation;
        const guessPool = hardMode ? candidateIndices : allIndices;

        try {
            const plan = planSearch(targetCount, guessPool.length, backend.pairBudget);
            let guesses = guessPool;
            let evaluated = guessPool.length;

            if (plan.prefilter) {
                renderNote('Pre-ranking ' + formatInt(guessPool.length) + ' guesses on a ' +
                    formatInt(plan.sampleSize) + '-word sample...');
                backend.setTargets(gen, sampleIndices(candidateIndices, plan.sampleSize, cacheKey));
                const proxy = await backend.run(guessPool, gen, progressHandler('Pre-ranking', guessPool.length));
                if (gen !== generation) return;

                guesses = selectTopK(guessPool, proxy, plan.k);
                evaluated = guesses.length;
            }

            backend.setTargets(gen, candidateIndices);
            const entropies = await backend.run(guesses, gen, progressHandler('Evaluating', guesses.length));
            if (gen !== generation) return;

            const ranking = buildRanking(guesses, entropies, targetCount);
            const entry = {
                top: ranking.top,
                entropy: ranking.entropy,
                evaluated,
                total: guessPool.length
            };
            resultCache.set(cacheKey, entry);
            trimCache();
            renderRanking(entry);
        } catch (err) {
            // A superseded run (length switch, reset, new calculation) is not a failure.
            if (gen !== generation || (err && err.cancelled)) return;

            console.error('Calculation failed', err);
            if (backend.kind === 'worker') {
                backend.dispose();
                backend = createInlineBackend();
                backend.initLength(currentLength, wordCount, letters, counts);
                renderNote('Workers unavailable - recalculating on the main thread...');
                running = false;
                setBusy(false);
                return calculate();
            }
            renderError('Calculation failed: ' + (err && err.message ? err.message : err));
        } finally {
            if (gen === generation) {
                running = false;
                setBusy(false);
            }
        }
    }

    // ==========================
    // Feedback
    // ==========================
    function refreshCandidateMask() {
        if (candidateMask.length !== wordCount) candidateMask = new Uint8Array(wordCount);
        else candidateMask.fill(0);
        for (let i = 0; i < candidateIndices.length; i++) candidateMask[candidateIndices[i]] = 1;
    }

    function applyFeedback() {
        if (!dictionaryReady) { alert('The dictionary is still loading.'); return; }
        if (!DOM.guessWord || !DOM.pattern) return;

        const guessInput = DOM.guessWord;
        const patternInput = DOM.pattern;
        const guess = guessInput.value.trim().toLowerCase();
        const pattern = patternInput.value.trim();

        if (guess.length !== currentLength) {
            alert('Please enter a ' + currentLength + '-letter guess.');
            guessInput.focus();
            return;
        }
        if (pattern.length !== currentLength || !PATTERN_RE.test(pattern)) {
            alert('Pattern must be ' + currentLength + ' digits: 0 = gray, 1 = yellow, 2 = green.');
            patternInput.focus();
            return;
        }

        for (let p = 0; p < currentLength; p++) {
            const code = guess.charCodeAt(p) - 97;
            if (code < 0 || code > 25) { alert('Guesses may only contain the letters A-Z.'); return; }
            scratchGuess[p] = code;
        }

        hardMode = !!(DOM.hardModeToggle && DOM.hardModeToggle.checked);
        if (hardMode) {
            const index = wordIndex.get(guess);
            if (index === undefined || candidateMask[index] === 0) {
                alert('Hard Mode is enabled. You can only guess words that are still possible answers.');
                return;
            }
        }

        let targetCode = 0;
        for (let p = 0; p < currentLength; p++) targetCode = targetCode * 3 + (pattern.charCodeAt(p) - 48);

        const previous = candidateIndices;
        const next = new Int32Array(previous.length);
        let count = 0;
        for (let i = 0; i < previous.length; i++) {
            const index = previous[i];
            if (patternCode(scratchGuess, index) === targetCode) { next[count] = index; count++; }
        }

        const unchanged = count === previous.length;
        candidateIndices = unchanged ? previous : next.slice(0, count);

        refreshCandidateMask();
        updateStats();

        guessInput.value = '';
        patternInput.value = '';

        if (count === 0) {
            generation++;
            running = false;
            setBusy(false);
            renderNote('No words match that feedback. Check the guess and pattern, or reset the game.');
            updateEvaluated(0, 0);
            updateBestGuessPlaceholder('');
            return;
        }

        if (unchanged) {
            renderNote('That feedback eliminated nothing - every remaining word matches that pattern.');
        }

        patternInput.focus();
        calculate();
    }

    // ==========================
    // Word length / reset
    // ==========================
    function setWordLength(value) {
        const length = Number(value);
        if (!Number.isInteger(length) || length < MIN_WORD_LENGTH || length > MAX_WORD_LENGTH) return;

        if (!dictionaryReady) {
            pendingLength = length;
            return;
        }

        generation++;               // drop anything still in flight
        running = false;
        setBusy(false);
        hardMode = !!(DOM.hardModeToggle && DOM.hardModeToggle.checked);
        prepareLength(length);
        updateEvaluated(0, 0);
        calculate();                // new game: recommend a starting guess
    }

    function resetGame() {
        if (!dictionaryReady) { renderNote('Dictionary still loading...'); return; }

        generation++;
        running = false;
        setBusy(false);

        candidateIndices = allIndices;
        refreshCandidateMask();
        updateStats();
        updateEvaluated(0, 0);

        if (DOM.guessWord) DOM.guessWord.value = '';
        if (DOM.pattern) DOM.pattern.value = '';
        renderNote('Reset complete. ' + formatInt(wordCount) + ' words loaded.');
        calculate();                // new game: recommend a starting guess
    }

    // ==========================
    // Word selection
    // ==========================
    function selectWord(word) {
        if (!DOM.guessWord || !DOM.pattern) return;
        DOM.guessWord.value = String(word).toUpperCase();
        DOM.pattern.focus();
    }

    // ==========================
    // Event wiring
    // ==========================
    DOM.wordLength?.addEventListener('change', event => setWordLength(event.target.value));
    DOM.calculateBtn?.addEventListener('click', () => { calculate(); });
    DOM.submitBtn?.addEventListener('click', applyFeedback);
    DOM.resetBtn?.addEventListener('click', resetGame);

    DOM.guessWord?.addEventListener('keydown', event => {
        if (event.key === 'Enter') applyFeedback();
    });
    DOM.pattern?.addEventListener('keydown', event => {
        if (event.key === 'Enter') applyFeedback();
    });

    // One delegated listener instead of 250 inline handlers: rows carry data-word.
    DOM.tg?.addEventListener('click', event => {
        const target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        const row = target.closest('li.clickable-word');
        if (row && row.dataset && row.dataset.word) selectWord(row.dataset.word);
    });

    // ==========================
    // Dictionary loading / init
    // ==========================
    async function loadDictionary() {
        try {
            const response = await fetch(DICTIONARY_URL, { cache: 'force-cache' });
            if (!response.ok) throw new Error('HTTP ' + response.status);

            parseDictionary(await response.text());
            dictionaryReady = true;

            backend = createBackend();
            setWordLength(pendingLength);
            if (DOM.wordLength) DOM.wordLength.value = String(currentLength);
        } catch (err) {
            console.error('Error loading dictionary', err);
            renderError('Error loading dictionary.');
        }
    }

    loadDictionary();

    return { selectWord, calculate, applyFeedback, reset: resetGame, setWordLength };
})();
