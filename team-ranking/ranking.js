/* Team ranking engine: pure, DOM-free math and parsing (browser global + CommonJS). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RankingEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var K_SATURATION = 0.95;
  var K_ANCHOR = Math.atanh(K_SATURATION);
  var TIME_DECAY_FLOOR = 0.60;
  var MS_PER_DAY = 86400000;
  var RIDGE = 0.001;
  var GAMMA_MIN = 0.05;
  var GAMMA_MAX = 0.95;

  var MODELS = { path: { label: 'Path Score' }, massey: { label: 'Massey' } };

  function clamp(value, lo, hi) { return value < lo ? lo : (value > hi ? hi : value); }
  function compareNames(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }
  function pad2(value) { return value < 10 ? '0' + value : String(value); }

  function createId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  /* ---------- dates, scores, teams ---------- */

  function isCalendarDate(y, m, d) {
    if (!(y >= 1000 && y <= 9999) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return false;
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /* Accepts ISO YYYY-MM-DD / YYYY/MM/DD and US M/D/YYYY. */
  function parseDate(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (!text) return { ok: false, error: 'date is empty' };
    var iso = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/.exec(text);
    var us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    var y, m, d;
    if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]); }
    else if (us) { y = Number(us[3]); m = Number(us[1]); d = Number(us[2]); }
    else return { ok: false, error: 'date "' + text + '" is not in YYYY-MM-DD or M/D/YYYY format' };
    if (!isCalendarDate(y, m, d)) return { ok: false, error: 'date "' + text + '" is not a valid calendar date' };
    return {
      ok: true,
      iso: y + '-' + pad2(m) + '-' + pad2(d),
      day: Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY)
    };
  }

  function todayISO() {
    var now = new Date();
    return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
  }

  function dayNumberToISO(day) {
    var dt = new Date(day * MS_PER_DAY);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function latestDay(games) {
    var latest = null;
    (games || []).forEach(function (g) {
      var parsed = parseDate(g.date);
      if (parsed.ok && (latest === null || parsed.day > latest)) latest = parsed.day;
    });
    return latest;
  }

  function latestDate(games) {
    var day = latestDay(games);
    return day === null ? null : dayNumberToISO(day);
  }

  function normalizeScore(raw) {
    var text = String(raw == null ? '' : raw).trim();
    if (!/^\+?\d+(\.\d+)?$/.test(text)) return { ok: false, error: 'score "' + text + '" is not a non-negative number' };
    var value = Number(text);
    if (!isFinite(value) || value < 0) return { ok: false, error: 'score must be zero or greater (got "' + text + '")' };
    return { ok: true, value: value };
  }

  function cleanName(name) { return String(name == null ? '' : name).trim().replace(/\s+/g, ' '); }
  function teamKey(name) { return cleanName(name).toLowerCase(); }

  function registerTeam(forms, name) {
    var display = cleanName(name);
    if (!display) return '';
    var key = display.toLowerCase();
    if (!forms.has(key)) forms.set(key, display);
    return forms.get(key);
  }

  function resolveTeam(forms, raw) {
    var display = cleanName(raw);
    if (!display) return { ok: false, error: 'team name is empty' };
    var key = display.toLowerCase();
    return { ok: true, name: (forms && forms.get(key)) || display, key: key };
  }

  function gameKey(g) {
    return [g.date, String(g.winner).toLowerCase(), g.winnerScore, String(g.loser).toLowerCase(), g.loserScore].join('|');
  }

  /* ---------- CSV (RFC 4180) ---------- */

  function parseCSV(text) {
    var src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var rows = [];
    var errors = [];
    var cells = [];
    var field = '';
    var tokenStarted = false;
    var inQuotes = false;
    var line = 1;
    var rowLine = 1;
    var i = 0;

    function startCell() { if (!tokenStarted) { if (cells.length === 0) rowLine = line; tokenStarted = true; } }
    function endField() { cells.push(field); field = ''; tokenStarted = true; }
    function endRow() {
      endField();
      if (cells.length === 1 && cells[0].trim() === '') { cells = []; tokenStarted = false; return; }
      rows.push({ cells: cells, line: rowLine });
      cells = [];
      tokenStarted = false;
    }

    while (i < src.length) {
      var ch = src.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (src.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        if (ch === '\n') line++;
        field += ch; i++; continue;
      }
      if (ch === '"') { startCell(); inQuotes = true; i++; continue; }
      if (ch === ',') { startCell(); endField(); i++; continue; }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && src.charAt(i + 1) === '\n') i++;
        i++;
        endRow();
        line++;
        continue;
      }
      startCell();
      field += ch;
      i++;
    }
    if (inQuotes) errors.push({ line: rowLine, message: 'unterminated quoted field' });
    if (tokenStarted || field !== '') endRow();
    return { rows: rows, errors: errors };
  }

  function csvField(value) {
    var s = String(value == null ? '' : value);
    if (/[",\r\n]/.test(s) || s !== s.trim()) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function gamesToCSV(games) {
    var rows = [['Date', 'Winner', 'WinnerScore', 'Loser', 'LoserScore']];
    (games || []).forEach(function (g) { rows.push([g.date, g.winner, g.winnerScore, g.loser, g.loserScore]); });
    return '\uFEFF' + rows.map(function (row) { return row.map(csvField).join(','); }).join('\r\n') + '\r\n';
  }

  function looksLikeHeader(cells) {
    var joined = cells.join(' ').toLowerCase();
    return joined.indexOf('date') !== -1 && joined.indexOf('winner') !== -1 && joined.indexOf('loser') !== -1;
  }

  /* Parse CSV text into games, skipping a header row when present and rejecting invalid rows. */
  function parseGamesCSV(text, teamForms, makeId) {
    var parsed = parseCSV(text);
    var forms = teamForms || new Map();
    var nextId = makeId || createId;
    var games = [];
    var errors = parsed.errors.slice();
    var skipped = 0;
    var duplicates = 0;
    var headerChecked = false;
    var seen = new Set();

    parsed.rows.forEach(function (row, index) {
      var cells = row.cells.map(function (c) { return String(c).trim(); });
      if (cells.every(function (c) { return c === ''; })) return;
      if (!headerChecked && index === 0 && looksLikeHeader(cells)) { headerChecked = true; return; }
      if (cells.length < 5) {
        skipped++;
        errors.push({ line: row.line, message: 'expected 5 columns (date, winner, winner score, loser, loser score) but found ' + cells.length });
        return;
      }
      var date = parseDate(cells[0]);
      var winner = resolveTeam(forms, cells[1]);
      var loser = resolveTeam(forms, cells[3]);
      var ws = normalizeScore(cells[2]);
      var ls = normalizeScore(cells[4]);
      if (!date.ok) { skipped++; errors.push({ line: row.line, message: date.error }); return; }
      if (!winner.ok) { skipped++; errors.push({ line: row.line, message: 'winner: ' + winner.error }); return; }
      if (!loser.ok) { skipped++; errors.push({ line: row.line, message: 'loser: ' + loser.error }); return; }
      if (!ws.ok) { skipped++; errors.push({ line: row.line, message: 'winner score: ' + ws.error }); return; }
      if (!ls.ok) { skipped++; errors.push({ line: row.line, message: 'loser score: ' + ls.error }); return; }
      if (winner.key === loser.key) { skipped++; errors.push({ line: row.line, message: '"' + winner.name + '" cannot beat itself' }); return; }
      if (!(ws.value > ls.value)) { skipped++; errors.push({ line: row.line, message: 'winner score must be greater than loser score' }); return; }
      var canonicalWinner = registerTeam(forms, winner.name);
      var canonicalLoser = registerTeam(forms, loser.name);
      var dupKey = date.iso + '|' + winner.key + '|' + loser.key + '|' + ws.value + '|' + ls.value;
      if (seen.has(dupKey)) duplicates++;
      seen.add(dupKey);
      games.push({
        id: nextId(),
        date: date.iso,
        winner: canonicalWinner,
        winnerScore: ws.value,
        loser: canonicalLoser,
        loserScore: ls.value,
        mov: ws.value - ls.value
      });
    });

    return { games: games, errors: errors, skipped: skipped, duplicates: duplicates };
  }

  /* ---------- margin attenuation & time decay ---------- */

  /* Saturated weight w = k * tanh(MOV / k). */
  function attenuate(mov, k) {
    var kk = (isFinite(k) && k > 0) ? k : 1;
    var m = Number(mov);
    if (!isFinite(m) || m <= 0) return 0;
    return kk * Math.tanh(m / kk);
  }

  /* k = p95 / atanh(0.95), so the 95th-percentile MOV maps to 95% of the cap. */
  function computeK(games) {
    var movs = [];
    (games || []).forEach(function (g) { var m = Number(g.mov); if (isFinite(m)) movs.push(m); });
    if (movs.length === 0) return 1;
    movs.sort(function (a, b) { return a - b; });
    var pos = (movs.length - 1) * K_SATURATION;
    var lo = Math.floor(pos);
    var hi = Math.ceil(pos);
    var p95 = lo === hi ? movs[lo] : movs[lo] + (movs[hi] - movs[lo]) * (pos - lo);
    if (!(p95 > 0)) return 1;
    return Math.max(1e-9, p95 / K_ANCHOR);
  }

  /* Latest game anchors day 0 (decay 1); the oldest game lands on the 60% floor. */
  function computeTimeDecay(games, referenceDay) {
    var ref = (typeof referenceDay === 'number' && isFinite(referenceDay)) ? referenceDay : null;
    if (ref === null) {
      var latest = latestDay(games);
      ref = latest === null ? parseDate(todayISO()).day : latest;
    }
    var entries = [];
    var oldest = 0;
    (games || []).forEach(function (g) {
      var parsed = parseDate(g.date);
      var days = Math.max(0, ref - (parsed.ok ? parsed.day : ref));
      if (days > oldest) oldest = days;
      entries.push({ days: days, decay: 1 });
    });
    var rate = oldest > 0 ? Math.pow(TIME_DECAY_FLOOR, 1 / oldest) : 1;
    entries.forEach(function (entry) {
      entry.decay = Math.max(Math.pow(rate, entry.days), TIME_DECAY_FLOOR);
    });
    return {
      referenceDay: ref,
      referenceDate: dayNumberToISO(ref),
      oldestDate: oldest,
      decayRate: rate,
      floor: TIME_DECAY_FLOOR,
      entries: entries
    };
  }

  function buildEdges(games, k, decay) {
    var timeDecay = decay || computeTimeDecay(games);
    return (games || []).map(function (g, index) {
      var entry = timeDecay.entries[index] || { days: 0, decay: 1 };
      var saturated = attenuate(g.mov, k);
      return {
        id: g.id,
        date: g.date,
        winner: g.winner,
        winnerScore: g.winnerScore,
        loser: g.loser,
        loserScore: g.loserScore,
        mov: g.mov,
        baseAttenuatedMov: saturated,
        timeDecay: entry.decay,
        days: entry.days,
        attenuatedMov: saturated * entry.decay
      };
    });
  }

  /* ---------- Path Score: best arithmetic-mean decayed paths ---------- */

  /* best[u][v] = strongest path score from u to v. Each path scores
     (sum of weights / length) * gamma^(length - 1); DP over path length is exact
     for each length. Walks may traverse cycles but never return to the start,
     and length is capped at n - 1 edges. */
  function computePathScores(teams, edges, gamma) {
    var n = teams.length;
    var result = new Map();
    if (n === 0) return result;

    var index = new Map();
    teams.forEach(function (team, i) { index.set(team, i); });
    var outAdj = [];
    for (var i0 = 0; i0 < n; i0++) outAdj.push([]);
    (edges || []).forEach(function (e) {
      var u = index.get(e.winner);
      var v = index.get(e.loser);
      if (u === undefined || v === undefined || u === v) return;
      if (!(e.attenuatedMov > 0)) return;
      outAdj[u].push({ to: v, weight: e.attenuatedMov });
    });

    var best = [];
    for (var i1 = 0; i1 < n; i1++) best.push(new Float64Array(n));

    for (var s = 0; s < n; s++) {
      var cur = new Float64Array(n);
      var next = new Float64Array(n);
      cur.fill(-Infinity);
      cur[s] = 0;
      var bestRow = best[s];
      for (var len = 1; len <= n - 1; len++) {
        next.fill(-Infinity);
        var extended = false;
        for (var u = 0; u < n; u++) {
          if (cur[u] === -Infinity) continue;
          var adj = outAdj[u];
          for (var ai = 0; ai < adj.length; ai++) {
            var target = adj[ai].to;
            if (target === s) continue;
            var candidate = cur[u] + adj[ai].weight;
            if (candidate > next[target]) next[target] = candidate;
            extended = true;
          }
        }
        if (!extended) break;
        var decay = Math.pow(gamma, len - 1);
        for (var v = 0; v < n; v++) {
          if (v === s || next[v] === -Infinity) continue;
          var score = (next[v] / len) * decay;
          if (score > bestRow[v]) bestRow[v] = score;
        }
        var swap = cur;
        cur = next;
        next = swap;
      }
    }

    for (var a = 0; a < n; a++) {
      var outTotal = 0;
      var inTotal = 0;
      var reachOut = 0;
      var reachIn = 0;
      for (var b = 0; b < n; b++) {
        if (b === a) continue;
        if (best[a][b] > 0) { outTotal += best[a][b]; reachOut++; }
        if (best[b][a] > 0) { inTotal += best[b][a]; reachIn++; }
      }
      result.set(teams[a], { out: outTotal, in: inTotal, reachOut: reachOut, reachIn: reachIn });
    }
    return result;
  }

  /* ---------- Massey least-squares ratings ---------- */

  /* Gaussian elimination with partial pivoting; null when singular. */
  function solveLinearSystem(A, b) {
    var n = b.length;
    if (n === 0) return new Float64Array(0);
    var M = [];
    for (var i = 0; i < n; i++) M.push(Float64Array.from(A[i]));
    var x = Float64Array.from(b);
    for (var col = 0; col < n; col++) {
      var pivot = col;
      var maxAbs = Math.abs(M[col][col]);
      for (var row = col + 1; row < n; row++) {
        var val = Math.abs(M[row][col]);
        if (val > maxAbs) { maxAbs = val; pivot = row; }
      }
      if (!(maxAbs > 1e-12)) return null;
      if (pivot !== col) {
        var tmpRow = M[col]; M[col] = M[pivot]; M[pivot] = tmpRow;
        var tmpVal = x[col]; x[col] = x[pivot]; x[pivot] = tmpVal;
      }
      var diag = M[col][col];
      for (var row2 = col + 1; row2 < n; row2++) {
        var factor = M[row2][col] / diag;
        if (factor === 0) continue;
        var rowM = M[row2];
        var rowP = M[col];
        for (var c = col; c < n; c++) rowM[c] -= factor * rowP[c];
        x[row2] -= factor * x[col];
      }
    }
    var out = new Float64Array(n);
    for (var r = n - 1; r >= 0; r--) {
      var acc = x[r];
      for (var c2 = r + 1; c2 < n; c2++) acc -= M[r][c2] * out[c2];
      out[r] = acc / M[r][r];
    }
    return out;
  }

  function computeMassey(teams, edges) {
    var n = teams.length;
    if (n === 0) return new Map();
    var index = new Map();
    teams.forEach(function (team, i) { index.set(team, i); });
    var M = [];
    for (var r = 0; r < n; r++) M.push(new Float64Array(n));
    var p = new Float64Array(n);

    (edges || []).forEach(function (e) {
      var i = index.get(e.winner);
      var j = index.get(e.loser);
      if (i === undefined || j === undefined || i === j) return;
      var m = Number.isFinite(e.attenuatedMov) ? e.attenuatedMov : 0;
      M[i][i] += 1;
      M[j][j] += 1;
      M[i][j] -= 1;
      M[j][i] -= 1;
      p[i] += m;
      p[j] -= m;
    });
    for (var d = 0; d < n; d++) M[d][d] += RIDGE;

    var sol = solveLinearSystem(M, p);
    if (!sol) return null;
    var ratings = new Map();
    teams.forEach(function (team, i) { ratings.set(team, sol[i]); });
    return ratings;
  }

  /* ---------- model aggregation ---------- */

  /* Outlier-robust default per-hop decay: median / max of attenuated edge weights. */
  function autoGamma(edges) {
    var weights = (edges || []).map(function (e) { return e.attenuatedMov; })
      .filter(function (w) { return w > 0; })
      .sort(function (a, b) { return a - b; });
    if (weights.length === 0) return 0.95;
    var max = weights[weights.length - 1];
    if (!(max > 0)) return 0.95;
    var mid = (weights.length - 1) / 2;
    var lo = Math.floor(mid);
    var hi = Math.ceil(mid);
    var median = lo === hi ? weights[lo] : (weights[lo] + weights[hi]) / 2;
    return clamp(median / max, GAMMA_MIN, GAMMA_MAX);
  }

  function standardize(values) {
    var n = values.length;
    if (n === 0) return [];
    var mean = 0;
    for (var i = 0; i < n; i++) mean += values[i];
    mean /= n;
    var variance = 0;
    for (var j = 0; j < n; j++) variance += (values[j] - mean) * (values[j] - mean);
    variance /= n;
    var sd = Math.sqrt(variance);
    var out = new Array(n);
    for (var k = 0; k < n; k++) out[k] = sd > 0 ? (values[k] - mean) / sd : 0;
    return out;
  }

  /* Full pipeline: games -> teams -> time-decayed attenuated edges -> ratings. Every game is kept. */
  function buildAnalysis(rawGames, options) {
    var opts = options || {};
    var games = rawGames || [];

    var names = [];
    var seen = new Set();
    games.forEach(function (g) {
      [g.winner, g.loser].forEach(function (name) {
        if (!seen.has(name)) { seen.add(name); names.push(name); }
      });
    });
    names.sort(compareNames);

    var k = computeK(games);
    var referenceDay;
    if (typeof opts.referenceDay === 'number' && isFinite(opts.referenceDay)) referenceDay = opts.referenceDay;
    else if (opts.referenceDate) {
      var parsedRef = parseDate(opts.referenceDate);
      if (parsedRef.ok) referenceDay = parsedRef.day;
    }
    var decay = computeTimeDecay(games, referenceDay);
    var edges = buildEdges(games, k, decay);

    var meta = {
      requestedModel: opts.model === 'massey' ? 'massey' : 'path',
      model: opts.model === 'massey' ? 'massey' : 'path',
      games: games.length,
      k: k,
      timeDecay: {
        referenceDay: decay.referenceDay,
        referenceDate: decay.referenceDate,
        oldestDate: decay.oldestDate,
        decayRate: decay.decayRate,
        floor: decay.floor
      }
    };

    var ratings = null;
    var path = null;
    if (meta.model === 'massey') {
      var massey = computeMassey(names, edges);
      if (!massey) {
        meta.model = 'path';
        meta.fallback = true;
      } else {
        ratings = massey;
        meta.lambda = RIDGE;
      }
    }
    if (meta.model === 'path') {
      var gamma = autoGamma(edges);
      meta.gamma = gamma;
      path = computePathScores(names, edges, gamma);
      ratings = new Map();
      names.forEach(function (name) {
        var row = path.get(name);
        ratings.set(name, row ? row.out - row.in : 0);
      });
    }

    var records = new Map();
    names.forEach(function (name) { records.set(name, { wins: 0, losses: 0 }); });
    games.forEach(function (g) {
      if (records.has(g.winner)) records.get(g.winner).wins++;
      if (records.has(g.loser)) records.get(g.loser).losses++;
    });

    var zScores = standardize(names.map(function (name) { return ratings.get(name) || 0; }));
    var ranks = names.map(function (name, i) {
      var rec = records.get(name);
      var row = path ? path.get(name) : null;
      return {
        name: name,
        wins: rec.wins,
        losses: rec.losses,
        out: row ? row.out : null,
        in: row ? row.in : null,
        reachOut: row ? row.reachOut : 0,
        reachIn: row ? row.reachIn : 0,
        raw: ratings.get(name) || 0,
        z: zScores[i]
      };
    });
    ranks.sort(function (a, b) {
      var diff = b.raw - a.raw;
      if (Math.abs(diff) > 1e-9) return diff;
      var outDiff = (b.out || 0) - (a.out || 0);
      if (Math.abs(outDiff) > 1e-9) return outDiff;
      return compareNames(a.name, b.name);
    });
    ranks.forEach(function (row, i) { row.rank = i + 1; });

    var byName = new Map();
    ranks.forEach(function (row) { byName.set(row.name, row); });

    return {
      names: names,
      ranks: ranks,
      byName: byName,
      edges: edges,
      k: k,
      timeDecay: meta.timeDecay,
      meta: meta
    };
  }

  /* ---------- cumulative rank history ---------- */

  /* Daily snapshots use every unique game date; weekly snapshots take the latest
     game date in each Sunday-start calendar week and always include the earliest
     and latest dates. Snapshot d ranks every game with date <= d. */
  function buildRankHistory(rawGames, options) {
    var opts = options || {};
    var resolution = opts.resolution === 'daily' ? 'daily' : 'weekly';
    var model = opts.model === 'massey' ? 'massey' : 'path';
    var entries = [];
    (rawGames || []).forEach(function (game) {
      var parsed = parseDate(game && game.date);
      if (parsed.ok) entries.push({ game: game, day: parsed.day });
    });
    entries.sort(function (a, b) { return a.day - b.day; });

    var uniqueDays = [];
    entries.forEach(function (entry) {
      if (uniqueDays.length === 0 || uniqueDays[uniqueDays.length - 1] !== entry.day) uniqueDays.push(entry.day);
    });

    var snapshotDays = [];
    if (uniqueDays.length > 0) {
      if (resolution === 'daily') {
        snapshotDays = uniqueDays.slice();
      } else {
        var firstDay = uniqueDays[0];
        var bucket = null;
        uniqueDays.forEach(function (day) {
          /* Epoch day 0 (1970-01-01) is a Thursday; +4 shifts week boundaries to Sunday. */
          var index = Math.floor((day + 4) / 7);
          if (bucket !== null && index !== bucket.index) {
            snapshotDays.push(bucket.lastDay);
            bucket = null;
          }
          if (bucket === null) bucket = { index: index, lastDay: day };
          else bucket.lastDay = day;
        });
        if (bucket !== null) snapshotDays.push(bucket.lastDay);
        if (snapshotDays[0] !== firstDay) snapshotDays.unshift(firstDay);
      }
    }

    var dates = snapshotDays.map(dayNumberToISO);
    var teamMap = new Map();
    var allTeams = new Set();
    entries.forEach(function (entry) {
      allTeams.add(entry.game.winner);
      allTeams.add(entry.game.loser);
    });

    var upto = [];
    var cursor = 0;
    snapshotDays.forEach(function (day, dateIndex) {
      while (cursor < entries.length && entries[cursor].day <= day) {
        upto.push(entries[cursor].game);
        cursor++;
      }
      var analysis = buildAnalysis(upto, { model: model, referenceDate: dates[dateIndex] });
      analysis.ranks.forEach(function (row) {
        var team = teamMap.get(row.name);
        if (!team) {
          team = { name: row.name, points: [] };
          teamMap.set(row.name, team);
        }
        team.points.push({
          date: dates[dateIndex],
          dateIndex: dateIndex,
          rank: row.rank,
          raw: row.raw,
          z: row.z,
          wins: row.wins,
          losses: row.losses
        });
      });
    });

    return {
      dates: dates,
      resolution: resolution,
      teams: Array.from(teamMap.values()),
      totalTeams: allTeams.size
    };
  }

  return {
    MODELS: MODELS,
    TIME_DECAY_FLOOR: TIME_DECAY_FLOOR,
    RIDGE: RIDGE,
    createId: createId,
    parseDate: parseDate,
    todayISO: todayISO,
    dayNumberToISO: dayNumberToISO,
    latestDay: latestDay,
    latestDate: latestDate,
    normalizeScore: normalizeScore,
    cleanName: cleanName,
    teamKey: teamKey,
    registerTeam: registerTeam,
    resolveTeam: resolveTeam,
    gameKey: gameKey,
    parseCSV: parseCSV,
    csvField: csvField,
    gamesToCSV: gamesToCSV,
    parseGamesCSV: parseGamesCSV,
    attenuate: attenuate,
    computeK: computeK,
    computeTimeDecay: computeTimeDecay,
    buildEdges: buildEdges,
    computePathScores: computePathScores,
    solveLinearSystem: solveLinearSystem,
    computeMassey: computeMassey,
    autoGamma: autoGamma,
    standardize: standardize,
    buildAnalysis: buildAnalysis,
    buildRankHistory: buildRankHistory
  };
});
