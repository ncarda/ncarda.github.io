/* Team Ranking UI: DOM rendering, events, CSV import/export and the SVG matchup graph. */
(function () {
  'use strict';

  var E = window.RankingEngine;
  var $ = function (id) { return document.getElementById(id); };
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var COLORS = { blue: '#3b82f6', green: '#10b981', orange: '#f97316', slate: '#64748b', gold: '#f59e0b' };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function fmtNum(value) { return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100); }
  function fmtRating(value) { return !isFinite(value) ? '—' : (value > 0 ? '+' : '') + value.toFixed(2); }
  function fmtK(value) { return !isFinite(value) ? '—' : (Math.abs(value) >= 1 ? value.toFixed(2) : Number(value.toPrecision(3)).toString()); }
  function signedZ(value) { return (value >= 0 ? '+' : '') + value.toFixed(2); }

  /* 2012 NFC North v AFC South sample (date, winner, winnerScore, loser, loserScore). */
  var PRESET_ROWS = [
    ['2012-09-09', 'Chicago', 41, 'Indianapolis', 21],
    ['2012-09-09', 'Minnesota', 26, 'Jacksonville', 23],
    ['2012-09-16', 'Indianapolis', 23, 'Minnesota', 20],
    ['2012-09-23', 'Tennessee', 44, 'Detroit', 41],
    ['2012-10-07', 'Indianapolis', 30, 'Green Bay', 27],
    ['2012-10-07', 'Chicago', 41, 'Jacksonville', 3],
    ['2012-10-07', 'Minnesota', 30, 'Tennessee', 7],
    ['2012-10-14', 'Green Bay', 42, 'Houston', 24],
    ['2012-10-28', 'Green Bay', 24, 'Jacksonville', 15],
    ['2012-11-04', 'Chicago', 51, 'Tennessee', 20],
    ['2012-11-04', 'Detroit', 31, 'Jacksonville', 14],
    ['2012-11-11', 'Houston', 13, 'Chicago', 6],
    ['2012-11-22', 'Houston', 34, 'Detroit', 31],
    ['2012-12-02', 'Indianapolis', 35, 'Detroit', 33],
    ['2012-12-23', 'Minnesota', 23, 'Houston', 6],
    ['2012-12-23', 'Green Bay', 55, 'Tennessee', 7]
  ];
  var PRESET = PRESET_ROWS.map(function (row, index) {
    return {
      id: 'preset-' + (index + 1),
      date: row[0],
      winner: row[1],
      winnerScore: row[2],
      loser: row[3],
      loserScore: row[4],
      mov: row[2] - row[4]
    };
  });

  function cloneGames(list) {
    return list.map(function (g) {
      return { id: g.id, date: g.date, winner: g.winner, winnerScore: g.winnerScore, loser: g.loser, loserScore: g.loserScore, mov: g.mov };
    });
  }

  var state = {
    games: [],
    teams: new Map(),
    model: 'path',
    layout: 'tiered',
    selected: null,
    previousRanks: {},
    lastRanks: {},
    analysis: null,
    history: null,
    historyRequestId: 0,
    historyLoading: false,
    historyScope: 'top10',
    historyResolution: 'weekly',
    historyDateStart: null,
    historyDateEnd: null
  };

  var graph = {
    svg: null,
    positions: new Map(),
    sizes: new Map(),
    tiers: new Map(),
    layoutKey: '',
    view: null,
    raf: 0,
    drag: null,
    pan: null,
    edgeEls: []
  };

  /* ---------- small UI helpers ---------- */

  function toast(message, type) {
    var container = $('toastContainer');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
    el.textContent = message;
    container.appendChild(el);
    while (container.children.length > 4) container.removeChild(container.firstChild);
    setTimeout(function () { el.remove(); }, 3500);
  }

  function refreshTeams() {
    var forms = new Map();
    state.games.forEach(function (g) {
      E.registerTeam(forms, g.winner);
      E.registerTeam(forms, g.loser);
    });
    state.teams = forms;
    return forms;
  }

  function renderDatalist() {
    var list = $('teams-list');
    if (!list) return;
    var seen = new Set();
    var html = '';
    state.games.forEach(function (g) {
      [g.winner, g.loser].forEach(function (name) {
        if (seen.has(name)) return;
        seen.add(name);
        html += '<option value="' + esc(name) + '"></option>';
      });
    });
    list.innerHTML = html;
  }

  function setDefaultDate() {
    var input = $('date-input');
    if (!input) return;
    input.value = E.latestDate(state.games) || E.todayISO();
  }

  function snapshotRanks() {
    state.previousRanks = Object.assign({}, state.lastRanks);
  }

  function updateControls() {
    ['path', 'massey'].forEach(function (model) {
      var button = $('model-' + model);
      if (!button) return;
      button.classList.toggle('active', state.model === model);
      button.setAttribute('aria-pressed', state.model === model ? 'true' : 'false');
    });
    ['tiered', 'circle'].forEach(function (mode) {
      var button = $('graph-layout-' + mode);
      if (!button) return;
      button.classList.toggle('active', state.layout === mode);
      button.setAttribute('aria-pressed', state.layout === mode ? 'true' : 'false');
    });
    [['history-scope-top10', 'top10'], ['history-scope-all', 'all']].forEach(function (pair) {
      var button = $(pair[0]);
      if (!button) return;
      var active = state.historyScope === pair[1];
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    [['history-res-weekly', 'weekly'], ['history-res-daily', 'daily']].forEach(function (pair) {
      var button = $(pair[0]);
      if (!button) return;
      var active = state.historyResolution === pair[1];
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  /* ---------- match history ---------- */

  function renderHistory(analysis) {
    var count = $('game-count');
    if (count) count.textContent = state.games.length;
    var tbody = $('game-list');
    if (!tbody) return;
    if (state.games.length === 0) {
      tbody.innerHTML = '<tr><td class="empty-row" colspan="8">No game data recorded yet.</td></tr>';
      return;
    }
    var edgeById = new Map(analysis.edges.map(function (edge) { return [edge.id, edge]; }));
    tbody.innerHTML = state.games.map(function (g) {
      var edge = edgeById.get(g.id);
      var attenuated = edge
        ? '<td class="num att" title="Saturation ' + edge.baseAttenuatedMov.toFixed(2) +
          ' × time decay ' + edge.timeDecay.toFixed(3) +
          ' (' + edge.days + ' day' + (edge.days === 1 ? '' : 's') + ')">' + fmtRating(edge.attenuatedMov) + '</td>'
        : '<td class="num muted">—</td>';
      return '<tr>' +
        '<td class="mono muted">' + esc(g.date || '—') + '</td>' +
        '<td class="winner">' + esc(g.winner) + '</td>' +
        '<td class="loser">' + esc(g.loser) + '</td>' +
        '<td class="num">' + fmtNum(g.winnerScore) + '</td>' +
        '<td class="num muted">' + fmtNum(g.loserScore) + '</td>' +
        '<td class="num">+' + fmtNum(g.mov) + '</td>' +
        attenuated +
        '<td class="num"><button type="button" class="icon-btn" data-game-id="' + esc(g.id) + '" title="Delete match" aria-label="Delete match ' + esc(g.winner) + ' vs ' + esc(g.loser) + '"><i class="fa-solid fa-trash-can" aria-hidden="true"></i></button></td>' +
        '</tr>';
    }).join('');
  }

  /* ---------- rankings table & caption ---------- */

  function renderCaption(analysis) {
    var caption = $('model-caption');
    if (!caption) return;
    var meta = analysis.meta;
    var bits = [];
    if (meta.model === 'path') {
      bits.push('Model: Path Score');
      bits.push(meta.games + (meta.games === 1 ? ' game' : ' games'));
      bits.push('γ ' + (isFinite(meta.gamma) ? meta.gamma.toFixed(2) : '—'));
      bits.push('k ' + fmtK(analysis.k));
    } else {
      bits.push('Model: Massey');
      bits.push(meta.games + (meta.games === 1 ? ' game' : ' games'));
      bits.push('ridge λ ' + (isFinite(meta.lambda) ? meta.lambda.toFixed(4) : '0.0010'));
      bits.push('k ' + fmtK(analysis.k));
    }
    var decay = analysis.timeDecay;
    if (decay && analysis.edges.length > 0) {
      var maxDrop = Number(((decay.floor - 1) * 100).toFixed(2));
      bits.push('time decay ' + ((decay.decayRate - 1) * 100).toFixed(3) + '% / day, ' + maxDrop + '% max' +
        ' (oldest ' + decay.oldestDate + 'd; ref ' + (decay.referenceDate || '—') + ')');
    }
    if (meta.fallback) bits.push('model solve failed — showing Path Score');
    caption.textContent = bits.join(' · ') + ' — click a row to highlight its lineage.';
  }

  function renderRankings(analysis) {
    var tbody = $('rankings-table');
    if (!tbody) return;
    var ranks = analysis.ranks;
    if (ranks.length === 0) {
      tbody.innerHTML = '<tr><td class="empty-row" colspan="8">No team data to display.</td></tr>';
      state.previousRanks = {};
      state.lastRanks = {};
      return;
    }
    var current = {};
    ranks.forEach(function (team) { current[team.name] = team.rank; });
    /* Track the freshly painted order; previousRanks stays as the pre-recalculation snapshot. */
    state.lastRanks = current;

    tbody.innerHTML = ranks.map(function (team) {
      var selected = state.selected === team.name;
      var prev = state.previousRanks[team.name];
      var change = '<span class="muted">-</span>';
      if (prev !== undefined) {
        var diff = prev - team.rank;
        if (diff === 0) change = '<span class="muted">0</span>';
        else {
          change = '<span class="change ' + (diff > 0 ? 'up' : 'down') + '"><i class="fa-solid fa-caret-' +
            (diff > 0 ? 'up' : 'down') + '" aria-hidden="true"></i> ' + (diff > 0 ? '+' + diff : diff) + '</span>';
        }
      }
      var rankClass = team.rank <= 3 ? 'rank-' + team.rank : 'rank-n';
      var outCell = team.out === null
        ? '<td class="num muted" title="Path Score model only">—</td>'
        : '<td class="num out" title="Sum of best paths to ' + team.reachOut + ' reachable team(s)">' + team.out.toFixed(2) + '</td>';
      var inCell = team.in === null
        ? '<td class="num muted" title="Path Score model only">—</td>'
        : '<td class="num in" title="Sum of best paths from ' + team.reachIn + ' reachable team(s)">' + team.in.toFixed(2) + '</td>';
      var rawClass = team.z > 0.001 ? 'pos' : (team.z < -0.001 ? 'neg' : '');
      return '<tr class="rank-row' + (selected ? ' selected' : '') + '" data-team="' + esc(team.name) +
        '" tabindex="0" aria-selected="' + selected + '" title="Click to select ' + esc(team.name) + ' in the graph">' +
        '<td><span class="rank-badge ' + rankClass + '">#' + team.rank + '</span></td>' +
        '<td><span class="team-cell">' + (selected ? '<i class="fa-solid fa-crosshairs" aria-hidden="true"></i>' : '') +
        esc(team.name) + '</span></td>' +
        '<td class="num">' + team.wins + '-' + team.losses + '</td>' +
        '<td class="num">' + change + '</td>' +
        outCell + inCell +
        '<td class="num raw ' + rawClass + '">' + fmtRating(team.raw) + '</td>' +
        '<td class="num z">' + signedZ(team.z) + '</td>' +
        '</tr>';
    }).join('');
  }

  /* ---------- SVG graph ---------- */

  var NODE_H = 48;
  var NODE_GAP = 44;
  var ROW_GAP = 115;
  var MAX_ROW_W = 1500;
  var ARROW_LEN = 9;
  var ARROW_HALF = 4.5;

  function nodeSize(team) {
    var longest = Math.max(team.name.length + 2, ('(' + team.wins + '-' + team.losses + ')').length);
    return { w: Math.max(120, longest * 7.4 + 24), h: NODE_H };
  }

  /* Deterministic seeds: one row per rating quintile (wide tiers wrap), or a circle. */
  function computeLayout(analysis, mode) {
    var n = analysis.ranks.length;
    var positions = new Map();
    var sizes = new Map();
    var tiers = new Map();
    analysis.ranks.forEach(function (team, index) {
      sizes.set(team.name, nodeSize(team));
      tiers.set(team.name, n === 0 ? 0 : Math.min(4, Math.floor(index * 5 / n)));
    });

    if (mode === 'circle') {
      var radius = Math.max(220, n * 40);
      analysis.names.forEach(function (name, index) {
        var angle = (2 * Math.PI * index / Math.max(n, 1)) - Math.PI / 2;
        positions.set(name, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
      });
      return { positions: positions, sizes: sizes, tiers: tiers };
    }

    var rowsByTier = new Map();
    analysis.ranks.forEach(function (team) {
      var level = tiers.get(team.name) || 0;
      if (!rowsByTier.has(level)) rowsByTier.set(level, []);
      rowsByTier.get(level).push(team);
    });
    var y = 0;
    Array.from(rowsByTier.keys()).sort(function (a, b) { return a - b; }).forEach(function (level) {
      var row = [];
      var rowWidth = 0;
      function flush() {
        if (!row.length) return;
        var total = row.reduce(function (sum, cell) { return sum + cell.width; }, 0) + NODE_GAP * (row.length - 1);
        var x = -total / 2;
        row.forEach(function (cell) {
          positions.set(cell.team.name, { x: x + cell.width / 2, y: y });
          x += cell.width + NODE_GAP;
        });
        y += ROW_GAP;
        row = [];
        rowWidth = 0;
      }
      rowsByTier.get(level).forEach(function (team) {
        var width = sizes.get(team.name).w;
        if (row.length > 0 && rowWidth + NODE_GAP + width > MAX_ROW_W) flush();
        row.push({ team: team, width: width });
        rowWidth += (row.length > 1 ? NODE_GAP : 0) + width;
      });
      flush();
    });
    return { positions: positions, sizes: sizes, tiers: tiers };
  }

  function computeLineage(analysis, selected) {
    var lineage = { upstream: new Set(), downstream: new Set(), connected: new Set() };
    if (!selected || !analysis.byName.has(selected)) return lineage;
    var inAdj = new Map();
    var outAdj = new Map();
    analysis.names.forEach(function (name) { inAdj.set(name, []); outAdj.set(name, []); });
    analysis.edges.forEach(function (edge) {
      if (inAdj.has(edge.loser)) inAdj.get(edge.loser).push(edge.winner);
      if (outAdj.has(edge.winner)) outAdj.get(edge.winner).push(edge.loser);
    });
    function walk(start, adj, set) {
      var queue = [start];
      for (var i = 0; i < queue.length; i++) {
        var neighbours = adj.get(queue[i]) || [];
        for (var j = 0; j < neighbours.length; j++) {
          if (!set.has(neighbours[j])) { set.add(neighbours[j]); queue.push(neighbours[j]); }
        }
      }
    }
    walk(selected, inAdj, lineage.upstream);
    walk(selected, outAdj, lineage.downstream);
    analysis.edges.forEach(function (edge) {
      var up = (edge.winner === selected || lineage.upstream.has(edge.winner)) &&
               (edge.loser === selected || lineage.upstream.has(edge.loser));
      var down = (edge.winner === selected || lineage.downstream.has(edge.winner)) &&
                 (edge.loser === selected || lineage.downstream.has(edge.loser));
      if (up || down) lineage.connected.add(edge.id);
    });
    return lineage;
  }

  function edgePoint(center, size, toward) {
    var dx = toward.x - center.x;
    var dy = toward.y - center.y;
    if (dx === 0 && dy === 0) return { x: center.x, y: center.y };
    var tx = dx !== 0 ? (size.w / 2) / Math.abs(dx) : Infinity;
    var ty = dy !== 0 ? (size.h / 2) / Math.abs(dy) : Infinity;
    var t = Math.min(tx, ty);
    return { x: center.x + dx * t, y: center.y + dy * t };
  }

  function edgeShape(edge, pair, positions, sizes, tiers) {
    var a = positions.get(edge.winner);
    var b = positions.get(edge.loser);
    if (!a || !b) return null;
    var sa = sizes.get(edge.winner);
    var sb = sizes.get(edge.loser);
    var dx = b.x - a.x;
    var dy = b.y - a.y;
    var dist = Math.hypot(dx, dy) || 1;
    var curved = pair.count > 1 || tiers.get(edge.winner) === tiers.get(edge.loser);
    var offset = 0;
    if (curved) offset = pair.count > 1 ? (pair.index - (pair.count - 1) / 2) * 44 : 30;
    var ctrl = offset === 0 ? null : {
      x: (a.x + b.x) / 2 - (dy / dist) * offset,
      y: (a.y + b.y) / 2 + (dx / dist) * offset
    };
    var start = edgePoint(a, sa, ctrl || b);
    var end = edgePoint(b, sb, ctrl || a);
    var d = ctrl
      ? 'M ' + start.x.toFixed(2) + ' ' + start.y.toFixed(2) + ' Q ' + ctrl.x.toFixed(2) + ' ' + ctrl.y.toFixed(2) + ' ' + end.x.toFixed(2) + ' ' + end.y.toFixed(2)
      : 'M ' + start.x.toFixed(2) + ' ' + start.y.toFixed(2) + ' L ' + end.x.toFixed(2) + ' ' + end.y.toFixed(2);
    var tx = ctrl ? end.x - ctrl.x : end.x - start.x;
    var ty = ctrl ? end.y - ctrl.y : end.y - start.y;
    var len = Math.hypot(tx, ty) || 1;
    var ux = tx / len;
    var uy = ty / len;
    var bx = end.x - ux * ARROW_LEN;
    var by = end.y - uy * ARROW_LEN;
    var arrow = [
      end.x.toFixed(2) + ',' + end.y.toFixed(2),
      (bx - uy * ARROW_HALF).toFixed(2) + ',' + (by + ux * ARROW_HALF).toFixed(2),
      (bx + uy * ARROW_HALF).toFixed(2) + ',' + (by - ux * ARROW_HALF).toFixed(2)
    ].join(' ');
    return { d: d, arrow: arrow };
  }

  function edgeStyle(edge, lineage) {
    if (!state.selected) return { color: COLORS.blue, opacity: 0.6 };
    if (edge.winner === state.selected) return { color: COLORS.green, opacity: 0.95 };
    if (edge.loser === state.selected) return { color: COLORS.orange, opacity: 0.95 };
    if (lineage.connected.has(edge.id)) return { color: COLORS.blue, opacity: 0.35 };
    return { color: COLORS.blue, opacity: 0.08 };
  }

  function edgeTooltip(edge, pairCount) {
    var text = edge.winner + ' → ' + edge.loser;
    if (edge.date) text += '\n' + edge.date + ' · ' + fmtNum(edge.winnerScore) + '–' + fmtNum(edge.loserScore);
    text += '\nMOV ' + fmtNum(edge.mov) +
      ' · saturation ' + edge.baseAttenuatedMov.toFixed(2) +
      ' × time decay ' + edge.timeDecay.toFixed(3) + ' (' + edge.days + 'd)' +
      ' = attenuated ' + edge.attenuatedMov.toFixed(2);
    if (pairCount > 1) text += '\n' + pairCount + ' games between this pair';
    return text;
  }

  function applyView() {
    if (!graph.svg || !graph.view) return;
    graph.svg.setAttribute('viewBox', [graph.view.x, graph.view.y, graph.view.w, graph.view.h].map(function (v) {
      return Number(v).toFixed(2);
    }).join(' '));
  }

  function setView(view, animate) {
    if (graph.raf) cancelAnimationFrame(graph.raf);
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || !graph.view || reduce) {
      graph.view = view;
      applyView();
      return;
    }
    var from = graph.view;
    var start = performance.now();
    function step(now) {
      var t = Math.min(1, (now - start) / 220);
      var k = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      graph.view = {
        x: from.x + (view.x - from.x) * k,
        y: from.y + (view.y - from.y) * k,
        w: from.w + (view.w - from.w) * k,
        h: from.h + (view.h - from.h) * k
      };
      applyView();
      if (t < 1) graph.raf = requestAnimationFrame(step);
    }
    graph.raf = requestAnimationFrame(step);
  }

  function fitView(animate) {
    if (!graph.svg || graph.positions.size === 0) return;
    var rect = graph.svg.getBoundingClientRect();
    var width = rect.width || 900;
    var height = rect.height || 620;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    graph.positions.forEach(function (pos, name) {
      var size = graph.sizes.get(name);
      minX = Math.min(minX, pos.x - size.w / 2);
      maxX = Math.max(maxX, pos.x + size.w / 2);
      minY = Math.min(minY, pos.y - size.h / 2);
      maxY = Math.max(maxY, pos.y + size.h / 2);
    });
    var pad = 48;
    var bw = Math.max(120, maxX - minX + pad * 2);
    var bh = Math.max(120, maxY - minY + pad * 2);
    var aspect = width / height;
    if (bw / bh < aspect) bw = bh * aspect; else bh = bw / aspect;
    var cx = (minX + maxX) / 2;
    var cy = (minY + maxY) / 2;
    setView({ x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh }, !!animate);
  }

  function focusTeam(team) {
    var pos = graph.positions.get(team);
    if (!pos || !graph.view) return;
    setView({
      x: pos.x - graph.view.w / 2,
      y: pos.y - graph.view.h / 2,
      w: graph.view.w,
      h: graph.view.h
    }, true);
  }

  function screenToWorld(svg, clientX, clientY, inverse) {
    var matrix = inverse || svg.getScreenCTM().inverse();
    var point = new DOMPoint(clientX, clientY).matrixTransform(matrix);
    return { x: point.x, y: point.y };
  }

  function updateEdgesFor(team) {
    graph.edgeEls.forEach(function (item) {
      if (item.edge.winner !== team && item.edge.loser !== team) return;
      var shape = edgeShape(item.edge, item.pair, graph.positions, graph.sizes, graph.tiers);
      if (!shape) return;
      item.path.setAttribute('d', shape.d);
      item.arrow.setAttribute('points', shape.arrow);
    });
  }

  function bindGraphPointer(svg) {
    svg.addEventListener('pointerdown', function (event) {
      if (event.button !== undefined && event.button !== 0) return;
      if (!graph.view) return;
      var inverse = svg.getScreenCTM().inverse();
      var start = screenToWorld(svg, event.clientX, event.clientY, inverse);
      var node = event.target.closest ? event.target.closest('.graph-node') : null;
      if (node) {
        var team = node.getAttribute('data-team');
        var pos = graph.positions.get(team);
        if (!pos) return;
        graph.drag = {
          team: team, node: node, pointerId: event.pointerId, inverse: inverse,
          start: start, origin: { x: pos.x, y: pos.y }, moved: false
        };
        node.classList.add('dragging');
      } else {
        graph.pan = {
          pointerId: event.pointerId, inverse: inverse, start: start,
          view: { x: graph.view.x, y: graph.view.y, w: graph.view.w, h: graph.view.h }
        };
        svg.classList.add('panning');
      }
      try { svg.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
      event.preventDefault();
    });

    svg.addEventListener('pointermove', function (event) {
      if (graph.drag && graph.drag.pointerId === event.pointerId) {
        var drag = graph.drag;
        var point = screenToWorld(svg, event.clientX, event.clientY, drag.inverse);
        var dx = point.x - drag.start.x;
        var dy = point.y - drag.start.y;
        if (!drag.moved && Math.hypot(dx, dy) < 3) return;
        if (!drag.moved) {
          drag.moved = true;
          if (graph.raf) cancelAnimationFrame(graph.raf);
        }
        var pos = { x: drag.origin.x + dx, y: drag.origin.y + dy };
        graph.positions.set(drag.team, pos);
        var size = graph.sizes.get(drag.team);
        drag.node.setAttribute('transform', 'translate(' + (pos.x - size.w / 2).toFixed(2) + ' ' + (pos.y - size.h / 2).toFixed(2) + ')');
        updateEdgesFor(drag.team);
        return;
      }
      if (graph.pan && graph.pan.pointerId === event.pointerId) {
        var pan = graph.pan;
        var current = screenToWorld(svg, event.clientX, event.clientY, pan.inverse);
        graph.view = {
          x: pan.view.x - (current.x - pan.start.x),
          y: pan.view.y - (current.y - pan.start.y),
          w: pan.view.w,
          h: pan.view.h
        };
        applyView();
      }
    });

    function endPointer(event) {
      if (graph.drag && graph.drag.pointerId === event.pointerId) {
        var drag = graph.drag;
        graph.drag = null;
        drag.node.classList.remove('dragging');
        if (!drag.moved && event.type === 'pointerup') selectTeam(drag.team);
      }
      if (graph.pan && graph.pan.pointerId === event.pointerId) {
        graph.pan = null;
        svg.classList.remove('panning');
      }
      try { svg.releasePointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    }
    svg.addEventListener('pointerup', endPointer);
    svg.addEventListener('pointercancel', endPointer);

    svg.addEventListener('wheel', function (event) {
      event.preventDefault();
      if (!graph.view) return;
      var point = screenToWorld(svg, event.clientX, event.clientY);
      var view = graph.view;
      var factor = Math.exp(event.deltaY * 0.0012);
      var nw = Math.max(120, Math.min(6000, view.w * factor));
      var ratio = nw / view.w;
      setView({
        x: point.x - (point.x - view.x) * ratio,
        y: point.y - (point.y - view.y) * ratio,
        w: nw,
        h: view.h * ratio
      }, false);
    }, { passive: false });

    svg.addEventListener('dblclick', function (event) {
      event.preventDefault();
      if (state.selected) {
        state.selected = null;
        render();
      }
    });
  }

  function ensureGraphSvg(container) {
    if (graph.svg && graph.svg.isConnected) return graph.svg;
    container.innerHTML = '';
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'graph-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Team matchup graph');
    container.appendChild(svg);
    graph.svg = svg;
    bindGraphPointer(svg);
    return svg;
  }

  function renderGraph(analysis, options) {
    var opts = options || {};
    var container = $('graph-container');
    if (!container) return;

    if (analysis.names.length === 0) {
      graph.svg = null;
      graph.positions = new Map();
      graph.sizes = new Map();
      graph.tiers = new Map();
      graph.layoutKey = '';
      graph.view = null;
      graph.edgeEls = [];
      container.innerHTML = '<div class="graph-empty">No teams yet — add a match or load the sample dataset.</div>';
      return;
    }

    var teamsKey = analysis.names.join('\u0000');
    var layoutKey = state.layout + '|' + teamsKey;
    var fit = !!opts.fit;
    if (graph.layoutKey !== layoutKey || opts.reseed) {
      var layout = computeLayout(analysis, state.layout);
      graph.positions = layout.positions;
      graph.sizes = layout.sizes;
      graph.tiers = layout.tiers;
      graph.layoutKey = layoutKey;
      fit = true;
    }

    var svg = ensureGraphSvg(container);
    if (!graph.view) fit = true;

    var lineage = computeLineage(analysis, state.selected);
    var pairMeta = new Map();
    var pairGroups = new Map();
    analysis.edges.forEach(function (edge) {
      var key = edge.winner + '\u0000' + edge.loser;
      if (!pairGroups.has(key)) pairGroups.set(key, []);
      pairGroups.get(key).push(edge);
    });
    pairGroups.forEach(function (list) {
      list.forEach(function (edge, index) {
        pairMeta.set(edge.id, { index: index, count: list.length });
      });
    });

    var edgesHtml = analysis.edges.map(function (edge) {
      var pair = pairMeta.get(edge.id) || { index: 0, count: 1 };
      var shape = edgeShape(edge, pair, graph.positions, graph.sizes, graph.tiers);
      if (!shape) return '';
      var style = edgeStyle(edge, lineage);
      return '<g class="graph-edge" data-edge-id="' + esc(edge.id) + '">' +
        '<title>' + esc(edgeTooltip(edge, pair.count)) + '</title>' +
        '<path d="' + shape.d + '" fill="none" stroke="' + style.color + '" stroke-width="1.6" stroke-linecap="round" opacity="' + style.opacity + '"/>' +
        '<polygon points="' + shape.arrow + '" fill="' + style.color + '" opacity="' + style.opacity + '"/>' +
        '</g>';
    }).join('');

    var modelLabel = analysis.meta.model === 'massey' ? 'Massey' : 'Path Score';
    var nodesHtml = analysis.ranks.map(function (team) {
      var pos = graph.positions.get(team.name);
      var size = graph.sizes.get(team.name);
      if (!pos || !size) return '';
      var selected = state.selected === team.name;
      var fill = '#0f172a';
      var stroke = COLORS.blue;
      var opacity = 1;
      if (team.rank === 1) { fill = '#1e1b4b'; stroke = COLORS.gold; }
      else if (team.z >= 0.75) stroke = COLORS.green;
      else if (team.z <= -0.75) stroke = COLORS.slate;
      if (state.selected) {
        if (selected) { fill = '#1e293b'; stroke = '#fbbf24'; }
        else if (lineage.upstream.has(team.name)) stroke = COLORS.orange;
        else if (lineage.downstream.has(team.name)) stroke = COLORS.green;
        else opacity = 0.35;
      }
      var textFill = opacity < 1 ? '#64748b' : '#f8fafc';
      var recordFill = opacity < 1 ? '#64748b' : '#94a3b8';
      var tooltip = team.name + '\n' + modelLabel + ': ' + fmtRating(team.raw) +
        ' · z ' + signedZ(team.z) + '\nRecord: ' + team.wins + '-' + team.losses;
      return '<g class="graph-node" data-team="' + esc(team.name) + '" transform="translate(' +
        (pos.x - size.w / 2).toFixed(2) + ' ' + (pos.y - size.h / 2).toFixed(2) + ')" opacity="' + opacity + '">' +
        '<title>' + esc(tooltip) + '</title>' +
        '<rect width="' + size.w.toFixed(2) + '" height="' + size.h + '" rx="9" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (selected ? 3 : 2) + '"/>' +
        '<text x="' + (size.w / 2).toFixed(2) + '" y="19" text-anchor="middle" fill="' + textFill + '" font-size="12" font-weight="600">' + esc('#' + team.rank + ' ' + team.name) + '</text>' +
        '<text x="' + (size.w / 2).toFixed(2) + '" y="35" text-anchor="middle" fill="' + recordFill + '" font-size="11">' + esc('(' + team.wins + '-' + team.losses + ')') + '</text>' +
        '</g>';
    }).join('');

    svg.innerHTML = '<g class="graph-edges">' + edgesHtml + '</g><g class="graph-nodes">' + nodesHtml + '</g>';

    graph.edgeEls = [];
    var edgeById = new Map(analysis.edges.map(function (edge) { return [edge.id, edge]; }));
    Array.prototype.forEach.call(svg.querySelectorAll('.graph-edge'), function (group) {
      var edge = edgeById.get(group.getAttribute('data-edge-id'));
      if (!edge) return;
      graph.edgeEls.push({
        edge: edge,
        pair: pairMeta.get(edge.id) || { index: 0, count: 1 },
        path: group.querySelector('path'),
        arrow: group.querySelector('polygon')
      });
    });

    if (fit) fitView(false);
    else applyView();
  }

  /* ---------- ranking history bump chart ---------- */

  var HISTORY_PALETTE = ['#60a5fa', '#34d399', '#fb7185', '#a78bfa', '#22d3ee', '#f97316', '#4ade80', '#e879f9', '#38bdf8', '#f87171', '#2dd4bf', '#c084fc', '#a3e635', '#fdba74', '#818cf8', '#f472b6'];
  var HISTORY_SELECTED = '#fbbf24';
  var HISTORY_RANK_GAP = 14;
  var historyWorker = null;
  var historyWorkerDisabled = false;
  var historyResetPending = false;

  function topTenNames(analysis) {
    var names = new Set();
    if (!analysis || !analysis.ranks.length) return names;
    analysis.ranks.slice(0, 10).forEach(function (row) { names.add(row.name); });
    return names;
  }

  function historyBounds() {
    var dates = state.history && state.history.dates ? state.history.dates : [];
    return { min: dates.length ? dates[0] : null, max: dates.length ? dates[dates.length - 1] : null };
  }

  function applyHistoryDates(reset) {
    var bounds = historyBounds();
    var startInput = $('history-date-start');
    var endInput = $('history-date-end');
    [startInput, endInput].forEach(function (input) {
      if (!input) return;
      input.min = bounds.min || '';
      input.max = bounds.max || '';
    });
    if (!bounds.min) {
      state.historyDateStart = null;
      state.historyDateEnd = null;
    } else {
      if (reset || !state.historyDateStart || state.historyDateStart < bounds.min || state.historyDateStart > bounds.max) state.historyDateStart = bounds.min;
      if (reset || !state.historyDateEnd || state.historyDateEnd < bounds.min || state.historyDateEnd > bounds.max) state.historyDateEnd = bounds.max;
    }
    if (startInput) startInput.value = state.historyDateStart || '';
    if (endInput) endInput.value = state.historyDateEnd || '';
  }

  function computeHistorySync() {
    state.historyLoading = false;
    try {
      state.history = E.buildRankHistory(state.games, { model: state.model, resolution: state.historyResolution });
    } catch (err) {
      state.history = null;
      toast('Ranking history failed: ' + (err && err.message ? err.message : String(err)), 'error');
    }
    applyHistoryDates(historyResetPending);
    historyResetPending = false;
    renderRankHistory();
  }

  function ensureHistoryWorker() {
    if (historyWorker) return historyWorker;
    if (historyWorkerDisabled || typeof Worker === 'undefined') return null;
    try {
      var worker = new Worker('rank-history-worker.js');
      worker.onmessage = handleHistoryMessage;
      worker.onerror = function () {
        historyWorkerDisabled = true;
        historyWorker = null;
        if (state.historyLoading) computeHistorySync();
      };
      historyWorker = worker;
    } catch (err) {
      historyWorkerDisabled = true;
      historyWorker = null;
    }
    return historyWorker;
  }

  function handleHistoryMessage(event) {
    var data = event.data || {};
    if (data.requestId !== state.historyRequestId) return;
    state.historyLoading = false;
    if (data.error) {
      state.history = null;
      toast('Ranking history failed: ' + data.error, 'error');
    } else {
      state.history = data.history || null;
    }
    applyHistoryDates(historyResetPending);
    historyResetPending = false;
    renderRankHistory();
  }

  function requestRankHistory(resetRange) {
    state.historyRequestId++;
    state.historyLoading = true;
    state.history = null;
    historyResetPending = !!resetRange;
    renderRankHistory();
    var worker = ensureHistoryWorker();
    if (worker) {
      try {
        worker.postMessage({
          requestId: state.historyRequestId,
          games: cloneGames(state.games),
          model: state.model,
          resolution: state.historyResolution
        });
        return;
      } catch (err) {
        historyWorkerDisabled = true;
        historyWorker = null;
      }
    }
    computeHistorySync();
  }

  function onHistoryDateInput() {
    var bounds = historyBounds();
    var startInput = $('history-date-start');
    var endInput = $('history-date-end');
    function clampDate(value) {
      if (!value) return null;
      if (!bounds.min) return null;
      if (value < bounds.min) return bounds.min;
      if (value > bounds.max) return bounds.max;
      return value;
    }
    state.historyDateStart = clampDate(startInput ? startInput.value : '') || (bounds.min ? bounds.min : null);
    state.historyDateEnd = clampDate(endInput ? endInput.value : '') || (bounds.max ? bounds.max : null);
    if (startInput) startInput.value = state.historyDateStart || '';
    if (endInput) endInput.value = state.historyDateEnd || '';
    renderRankHistory();
  }

  function resetHistoryDates() {
    state.historyDateStart = null;
    state.historyDateEnd = null;
    applyHistoryDates(true);
    renderRankHistory();
  }

  function setHistoryScope(scope) {
    var next = scope === 'all' ? 'all' : 'top10';
    if (next === state.historyScope) return;
    state.historyScope = next;
    updateControls();
    renderRankHistory();
  }

  function setHistoryResolution(resolution) {
    var next = resolution === 'daily' ? 'daily' : 'weekly';
    if (next === state.historyResolution) return;
    state.historyResolution = next;
    updateControls();
    requestRankHistory(false);
  }

  function historyTooltip(teamName, point) {
    return teamName + '\n' + point.date +
      '\nRank: #' + point.rank + ' \u00b7 Record: ' + point.wins + '-' + point.losses +
      '\nRaw Pts: ' + fmtRating(point.raw) + ' \u00b7 Z-Score: ' + signedZ(point.z);
  }

  function renderRankHistory() {
    var container = $('rank-history-container');
    if (!container) return;
    var svg = $('rank-history-svg');
    var empty = $('rank-history-empty');
    var loading = $('rank-history-loading');

    function showEmpty(message) {
      if (loading) loading.classList.add('hidden');
      if (svg) { svg.classList.add('hidden'); svg.innerHTML = ''; }
      if (empty) { empty.textContent = message; empty.classList.remove('hidden'); }
    }

    if (state.historyLoading) {
      if (loading) loading.classList.remove('hidden');
      if (svg) svg.classList.add('hidden');
      if (empty) empty.classList.add('hidden');
      return;
    }
    if (loading) loading.classList.add('hidden');

    var history = state.history;
    if (!history || !history.dates || !history.dates.length) {
      showEmpty(state.games.length ? 'No ranking snapshots available.' : 'No ranking history yet — add a match or load the sample dataset.');
      return;
    }

    var datesAll = history.dates;
    var start = state.historyDateStart || datesAll[0];
    var end = state.historyDateEnd || datesAll[datesAll.length - 1];
    if (start > end) {
      showEmpty('The "From" date is after the "To" date — adjust the date range.');
      return;
    }
    var dates = datesAll.filter(function (date) { return date >= start && date <= end; });
    if (!dates.length) {
      showEmpty('No ranking snapshots in the selected date range.');
      return;
    }
    var positionByDate = new Map();
    dates.forEach(function (date, index) { positionByDate.set(date, index); });

    var scopeAll = state.historyScope === 'all';
    var topTen = topTenNames(state.analysis);
    var selected = state.selected;
    var displayed = [];
    history.teams.forEach(function (team, teamIndex) {
      var points = [];
      team.points.forEach(function (point) {
        var position = positionByDate.get(point.date);
        if (position === undefined) return;
        points.push({
          date: point.date, dateIndex: position, rank: point.rank,
          raw: point.raw, z: point.z, wins: point.wins, losses: point.losses
        });
      });
      if (!points.length) return;
      if (!scopeAll && !topTen.has(team.name) && selected !== team.name) return;
      displayed.push({ name: team.name, color: HISTORY_PALETTE[teamIndex % HISTORY_PALETTE.length], points: points });
    });
    if (!displayed.length) {
      showEmpty('No teams have ranking data in the selected date range.');
      return;
    }
    if (!svg) return;
    svg.classList.remove('hidden');
    if (empty) empty.classList.add('hidden');

    var maxRank = 1;
    displayed.forEach(function (team) {
      team.points.forEach(function (point) { if (point.rank > maxRank) maxRank = point.rank; });
    });
    var width = Math.max(320, container.clientWidth || 900);
    var viewHeight = Math.max(220, container.clientHeight || 420);
    var pad = { top: 22, right: width < 560 ? 104 : 136, bottom: 36, left: 40 };
    var plotW = Math.max(60, width - pad.left - pad.right);
    /* One rank row per label height keeps each end label exactly at its line end; tall charts scroll vertically. */
    var plotH = Math.max(Math.max(60, viewHeight - pad.top - pad.bottom), (maxRank - 1) * HISTORY_RANK_GAP);
    var height = pad.top + plotH + pad.bottom;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.style.height = height + 'px';
    function f(v) { return Number(v).toFixed(2); }
    function xAt(index) { return dates.length <= 1 ? pad.left + plotW / 2 : pad.left + (index / (dates.length - 1)) * plotW; }
    function yAt(rank) { return maxRank <= 1 ? pad.top + plotH / 2 : pad.top + ((rank - 1) / (maxRank - 1)) * plotH; }

    var parts = [];
    var yStep = Math.max(1, Math.ceil(maxRank / 10));
    for (var r = 1; r <= maxRank; r++) {
      if (!(r === 1 || r === maxRank || (r - 1) % yStep === 0)) continue;
      var gy = yAt(r);
      parts.push('<line x1="' + f(pad.left) + '" y1="' + f(gy) + '" x2="' + f(pad.left + plotW) + '" y2="' + f(gy) + '" stroke="#1e293b" stroke-width="1"/>');
      parts.push('<text class="rank-history-rank-label" x="' + f(pad.left - 8) + '" y="' + f(gy + 3.5) + '" text-anchor="end" fill="#64748b" font-size="10">#' + r + '</text>');
    }

    var maxLabels = dates.length === 1 ? 1 : Math.min(dates.length, Math.max(2, Math.floor(plotW / 84)));
    var shortDates = dates.length > 7;
    var lastIndex = -1;
    for (var li = 0; li < maxLabels; li++) {
      var dateIndex = maxLabels === 1 ? 0 : Math.round(li * (dates.length - 1) / (maxLabels - 1));
      if (dateIndex === lastIndex) continue;
      lastIndex = dateIndex;
      var dateText = shortDates ? dates[dateIndex].slice(5) : dates[dateIndex];
      parts.push('<text class="rank-history-x-label" x="' + f(xAt(dateIndex)) + '" y="' + f(pad.top + plotH + 20) + '" text-anchor="middle" fill="#64748b" font-size="10">' + esc(dateText) + '</text>');
    }

    var ordered = displayed.slice().sort(function (a, b) {
      if (a.name === selected) return 1;
      if (b.name === selected) return -1;
      return 0;
    });
    var labels = [];
    ordered.forEach(function (team) {
      var isSelected = selected === team.name;
      var dim = !!selected && !isSelected;
      var color = isSelected ? HISTORY_SELECTED : team.color;
      var opacity = dim ? 0.25 : (selected ? 1 : 0.9);
      var strokeWidth = isSelected ? 3.2 : (selected ? 1.6 : 2);
      var lastPoint = team.points[team.points.length - 1];
      var group = '<g class="rank-history-team' + (isSelected ? ' selected' : '') + '" data-team="' + esc(team.name) + '" opacity="' + opacity + '">';
      if (team.points.length > 1) {
        var d = 'M ' + f(xAt(team.points[0].dateIndex)) + ' ' + f(yAt(team.points[0].rank));
        for (var i = 1; i < team.points.length; i++) {
          var p0 = team.points[i - 1];
          var p1 = team.points[i];
          var x0 = xAt(p0.dateIndex), y0 = yAt(p0.rank);
          var x1 = xAt(p1.dateIndex), y1 = yAt(p1.rank);
          var xm = (x0 + x1) / 2;
          d += ' C ' + f(xm) + ' ' + f(y0) + ', ' + f(xm) + ' ' + f(y1) + ', ' + f(x1) + ' ' + f(y1);
        }
        group += '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + strokeWidth + '" stroke-linecap="round" stroke-linejoin="round"><title>' + esc(historyTooltip(team.name, lastPoint)) + '</title></path>';
      }
      team.points.forEach(function (point) {
        group += '<circle cx="' + f(xAt(point.dateIndex)) + '" cy="' + f(yAt(point.rank)) + '" r="' + (isSelected ? 4 : 2.8) + '" fill="' + color + '" stroke="#090d16" stroke-width="1.5"><title>' + esc(historyTooltip(team.name, point)) + '</title></circle>';
      });
      group += '</g>';
      parts.push(group);
      labels.push({ name: team.name, rank: lastPoint ? lastPoint.rank : 1, y: yAt(lastPoint ? lastPoint.rank : 1), selected: isSelected });
    });

    /* Ranks are unique per snapshot and every rank row is at least HISTORY_RANK_GAP tall, so labels never collide. */
    labels.forEach(function (label) { label.labelY = label.y; });
    var lastDate = dates[dates.length - 1];
    var labelX = pad.left + plotW + 10;
    var maxChars = Math.max(8, Math.floor(pad.right / 6.6) - 2);
    var labelsHtml = labels.map(function (label) {
      var text = '#' + label.rank + ' ' + label.name;
      if (text.length > maxChars) text = text.slice(0, maxChars - 1) + '\u2026';
      var fill = label.selected ? HISTORY_SELECTED : (selected ? '#64748b' : '#cbd5e1');
      return '<g class="rank-history-team rank-history-label' + (label.selected ? ' selected' : '') + '" data-team="' + esc(label.name) + '">' +
        '<title>' + esc('#' + label.rank + ' ' + label.name + ' \u00b7 ' + lastDate) + '</title>' +
        '<text x="' + f(labelX) + '" y="' + f(label.labelY + 3.5) + '" fill="' + fill + '" font-size="10" font-weight="' + (label.selected ? '700' : '600') + '">' + esc(text) + '</text></g>';
    }).join('');
    parts.push('<g class="rank-history-labels">' + labelsHtml + '</g>');
    svg.innerHTML = parts.join('');
  }

  /* ---------- pipeline ---------- */

  function render() {
    if (!state.analysis) return;
    renderCaption(state.analysis);
    renderRankings(state.analysis);
    renderGraph(state.analysis);
    renderRankHistory();
  }

  function selectTeam(team) {
    if (!team) return;
    state.selected = state.selected === team ? null : team;
    render();
    if (state.selected) focusTeam(state.selected);
  }

  function updateApp(options) {
    var opts = options || {};
    refreshTeams();
    renderDatalist();
    state.analysis = E.buildAnalysis(state.games, { model: state.model });
    renderHistory(state.analysis);
    renderRankings(state.analysis);
    renderCaption(state.analysis);
    renderGraph(state.analysis, { reseed: !!opts.reseed, fit: !!opts.fit });
    updateControls();
    requestRankHistory(true);
  }

  function applyModel() {
    if (!state.analysis) { updateApp(); return; }
    state.analysis = E.buildAnalysis(state.games, { model: state.model });
    renderCaption(state.analysis);
    renderRankings(state.analysis);
    renderGraph(state.analysis);
  }

  function setRatingModel(model) {
    if (!E.MODELS[model] || model === state.model) return;
    state.model = model;
    updateControls();
    snapshotRanks();
    applyModel();
    requestRankHistory(false);
  }

  function setLayout(mode) {
    var next = mode === 'tiered' ? 'tiered' : 'circle';
    if (next === state.layout) return;
    state.layout = next;
    updateControls();
    if (state.analysis) renderGraph(state.analysis, { reseed: true });
  }

  function loadGames(list) {
    state.games = cloneGames(list);
    state.selected = null;
    state.previousRanks = {};
    state.lastRanks = {};
    setDefaultDate();
    updateApp({ reseed: true });
  }

  /* ---------- CSV import / export ---------- */

  function showCSVStatus(message, type) {
    var status = $('csv-import-status');
    if (!status) return;
    status.classList.remove('hidden', 'status-error', 'status-success');
    status.classList.add(type === 'error' ? 'status-error' : 'status-success');
    status.textContent = message;
  }

  function closeCSVModal() {
    var modal = $('csv-modal');
    if (modal) modal.classList.add('hidden');
  }

  function readCSVFile(file) {
    if (!file) return;
    var textarea = $('csv-paste-input');
    if (file.size > 5 * 1024 * 1024) {
      showCSVStatus('That file is larger than 5 MB — split it before importing.', 'error');
      return;
    }
    if (typeof file.text === 'function') {
      file.text().then(function (text) { textarea.value = text; }).catch(function () {
        showCSVStatus('Could not read that file. Paste the CSV text instead.', 'error');
      });
    } else {
      var reader = new FileReader();
      reader.onload = function (event) { textarea.value = String(event.target.result || ''); };
      reader.onerror = function () { showCSVStatus('Could not read that file. Paste the CSV text instead.', 'error'); };
      reader.readAsText(file);
    }
  }

  function summariseImportErrors(result) {
    var errors = result.errors || [];
    var lines = errors.slice(0, 4).map(function (error) { return 'line ' + error.line + ': ' + error.message; });
    if (errors.length > 4) lines.push('…and ' + (errors.length - 4) + ' more');
    return lines.join('\n');
  }

  function importCSVText(text) {
    refreshTeams();
    var result = E.parseGamesCSV(text, new Map(state.teams), E.createId);
    if (result.games.length === 0) {
      showCSVStatus('No valid match rows found.\n' + summariseImportErrors(result), 'error');
      return;
    }
    var modeInput = document.querySelector('input[name="import-mode"]:checked');
    var mode = modeInput ? modeInput.value : 'replace';
    var existing = new Set(state.games.map(E.gameKey));
    var duplicates = result.games.filter(function (g) { return existing.has(E.gameKey(g)); }).length;

    snapshotRanks();
    if (mode === 'replace') {
      state.games = result.games;
      state.previousRanks = {};
      state.lastRanks = {};
    } else {
      state.games = state.games.concat(result.games);
    }
    state.selected = null;
    setDefaultDate();
    updateApp({ reseed: true });
    closeCSVModal();

    var summary = 'Imported ' + result.games.length + ' match(es)';
    if (result.skipped) summary += ' · ' + result.skipped + ' skipped';
    if (duplicates + result.duplicates) summary += ' · ' + (duplicates + result.duplicates) + ' duplicate(s)';
    toast(summary, 'success');
  }

  function importCSV() {
    var textarea = $('csv-paste-input');
    var text = textarea ? textarea.value : '';
    if (!text.trim()) {
      showCSVStatus('Please select a file or paste CSV text first.', 'error');
      return;
    }
    importCSVText(text);
  }

  var STATSHAWK_WORKER = 'https://square-silence-9d2a.nickcarda.workers.dev/results';

  function statsHawkCSV(matches) {
    var rows = [['Date', 'Winner', 'WinnerScore', 'Loser', 'LoserScore']];
    (matches || []).forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      var date = String(m.Date || '');
      var winner = String(m.Winner || '');
      var loser = String(m.Loser || '');
      var ws = m.WinnerScore;
      var ls = m.LoserScore;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !winner || !loser) return;
      if (!isFinite(Number(ws)) || !isFinite(Number(ls))) return;
      rows.push([date, winner, ws, loser, ls]);
    });
    return rows.map(function (row) { return row.map(E.csvField).join(','); }).join('\n');
  }

  function fetchStatsHawk() {
    var leagueEl = $('statshawk-league');
    var rangeEl = $('statshawk-range-type');
    var seasonEl = $('statshawk-season');
    var fromEl = $('statshawk-from');
    var toEl = $('statshawk-to');
    var league = leagueEl ? leagueEl.value : '';
    var mode = rangeEl ? rangeEl.value : 'season';
    var season = seasonEl ? seasonEl.value.trim() : '';
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    var years = [];

    if (!league) {
      showCSVStatus('Please choose a league first.', 'error');
      return;
    }
    if (mode === 'range') {
      if (!E.parseDate(from).ok || !E.parseDate(to).ok) {
        showCSVStatus('Please choose both a From and To date for a date range.', 'error');
        return;
      }
      if (from > to) {
        showCSVStatus('The From date must be on or before the To date.', 'error');
        return;
      }
      var startYear = Number(from.slice(0, 4));
      var endYear = Number(to.slice(0, 4));
      if (endYear - startYear > 20) {
        showCSVStatus('That date range is too wide — use 20 years or fewer.', 'error');
        return;
      }
      for (var y = startYear; y <= endYear; y++) years.push(y);
    } else {
      if (!/^\d{4}$/.test(season) || Number(season) < 1900 || Number(season) > 2100) {
        showCSVStatus('Season must be a four-digit year (e.g. 2026).', 'error');
        return;
      }
      years.push(Number(season));
    }

    var button = $('btn-fetch-statshawk');
    if (button) button.disabled = true;
    showCSVStatus('Fetching from StatsHawk…', 'success');

    Promise.all(years.map(function (year) {
      var query = new URLSearchParams();
      query.set('league', league);
      query.set('season', String(year));
      if (mode === 'range') {
        query.set('from', from);
        query.set('to', to);
      }
      return fetch(STATSHAWK_WORKER + '?' + query.toString(), { headers: { Accept: 'application/json' } })
        .then(function (resp) {
          if (!resp.ok) {
            return resp.text().then(function (body) {
              throw new Error('StatsHawk returned HTTP ' + resp.status + (body ? ': ' + body.slice(0, 160) : ''));
            });
          }
          return resp.json();
        })
        .then(function (data) {
          if (!data || !Array.isArray(data.matches)) throw new Error('Unexpected StatsHawk response');
          return data.matches;
        });
    })).then(function (lists) {
      var matches = [];
      lists.forEach(function (list) { matches = matches.concat(list); });
      if (matches.length === 0) throw new Error('no completed matches found for that league and range');
      importCSVText(statsHawkCSV(matches));
    }).catch(function (err) {
      showCSVStatus('Could not fetch from StatsHawk: ' + (err && err.message ? err.message : 'network error'), 'error');
    }).then(function () {
      if (button) button.disabled = false;
    });
  }

  function syncStatsHawkRange() {
    var rangeEl = $('statshawk-range-type');
    var isRange = rangeEl && rangeEl.value === 'range';
    var seasonRow = $('statshawk-season-row');
    var rangeRow = $('statshawk-range-row');
    if (seasonRow) seasonRow.classList.toggle('hidden', isRange);
    if (rangeRow) rangeRow.classList.toggle('hidden', !isRange);
  }

  function exportGamesCSV() {
    if (state.games.length === 0) {
      toast('No game results available to export.', 'error');
      return;
    }
    var csv = E.gamesToCSV(state.games);
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'team_matches_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  /* ---------- events & boot ---------- */

  function setupEvents() {
    var form = $('game-form');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        refreshTeams();
        var date = E.parseDate($('date-input').value);
        var winner = E.resolveTeam(state.teams, $('winner-input').value);
        var loser = E.resolveTeam(state.teams, $('loser-input').value);
        var ws = E.normalizeScore($('winner-score-input').value);
        var ls = E.normalizeScore($('loser-score-input').value);
        if (!date.ok) { toast('Date: ' + date.error, 'error'); return; }
        if (!winner.ok) { toast('Winner: ' + winner.error, 'error'); return; }
        if (!loser.ok) { toast('Loser: ' + loser.error, 'error'); return; }
        if (winner.key === loser.key) { toast('A team cannot beat itself.', 'error'); return; }
        if (!ws.ok) { toast('Winner score: ' + ws.error, 'error'); return; }
        if (!ls.ok) { toast('Loser score: ' + ls.error, 'error'); return; }
        if (!(ws.value > ls.value)) { toast('Winner score must be greater than loser score.', 'error'); return; }
        snapshotRanks();
        state.games.push({
          id: E.createId(),
          date: date.iso,
          winner: E.registerTeam(state.teams, winner.name),
          winnerScore: ws.value,
          loser: E.registerTeam(state.teams, loser.name),
          loserScore: ls.value,
          mov: ws.value - ls.value
        });
        $('winner-input').value = '';
        $('loser-input').value = '';
        $('winner-score-input').value = '24';
        $('loser-score-input').value = '17';
        updateApp({ reseed: true });
        $('winner-input').focus();
      });
    }

    ['path', 'massey'].forEach(function (model) {
      var button = $('model-' + model);
      if (button) button.addEventListener('click', function () { setRatingModel(model); });
    });

    ['tiered', 'circle'].forEach(function (mode) {
      var button = $('graph-layout-' + mode);
      if (button) button.addEventListener('click', function () { setLayout(mode); });
    });

    [['history-scope-top10', 'top10'], ['history-scope-all', 'all']].forEach(function (pair) {
      var button = $(pair[0]);
      if (button) button.addEventListener('click', function () { setHistoryScope(pair[1]); });
    });
    [['history-res-weekly', 'weekly'], ['history-res-daily', 'daily']].forEach(function (pair) {
      var button = $(pair[0]);
      if (button) button.addEventListener('click', function () { setHistoryResolution(pair[1]); });
    });
    ['history-date-start', 'history-date-end'].forEach(function (id) {
      var input = $(id);
      if (input) input.addEventListener('change', onHistoryDateInput);
    });
    var resetDates = $('history-reset-dates');
    if (resetDates) resetDates.addEventListener('click', resetHistoryDates);
    var historyContainer = $('rank-history-container');
    if (historyContainer) {
      historyContainer.addEventListener('click', function (event) {
        var target = event.target.closest ? event.target.closest('[data-team]') : null;
        if (target) selectTeam(target.getAttribute('data-team'));
      });
    }
    var resizeRaf = 0;
    window.addEventListener('resize', function () {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(function () {
        resizeRaf = 0;
        renderRankHistory();
      });
    });

    var center = $('btn-center-graph');
    if (center) center.addEventListener('click', function () { fitView(true); });

    var reset = $('btn-reset-layout');
    if (reset) {
      reset.addEventListener('click', function () {
        state.selected = null;
        if (!state.analysis) return;
        renderGraph(state.analysis, { reseed: true });
        renderRankings(state.analysis);
        renderRankHistory();
      });
    }

    var exportBtn = $('btn-export-csv');
    if (exportBtn) exportBtn.addEventListener('click', exportGamesCSV);

    var gameList = $('game-list');
    if (gameList) {
      gameList.addEventListener('click', function (event) {
        var button = event.target.closest('button[data-game-id]');
        if (!button) return;
        snapshotRanks();
        state.games = state.games.filter(function (g) { return g.id !== button.getAttribute('data-game-id'); });
        state.selected = null;
        updateApp({ reseed: true });
      });
    }

    var rankTable = $('rankings-table');
    if (rankTable) {
      rankTable.addEventListener('click', function (event) {
        var row = event.target.closest('tr[data-team]');
        if (row) selectTeam(row.getAttribute('data-team'));
      });
      rankTable.addEventListener('keydown', function (event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        var row = event.target.closest('tr[data-team]');
        if (!row) return;
        event.preventDefault();
        selectTeam(row.getAttribute('data-team'));
      });
    }

    var demo = $('preset-demo');
    if (demo) demo.addEventListener('click', function () { loadGames(PRESET); });

    var clear = $('preset-clear');
    if (clear) {
      clear.addEventListener('click', function () {
        if (state.games.length && !window.confirm('Remove all recorded matches?')) return;
        loadGames([]);
      });
    }

    var guideModal = $('guide-modal');
    var openGuide = $('btn-open-guide');
    if (openGuide && guideModal) openGuide.addEventListener('click', function () { guideModal.classList.remove('hidden'); });
    var closeGuide = $('btn-close-guide');
    if (closeGuide && guideModal) closeGuide.addEventListener('click', function () { guideModal.classList.add('hidden'); });
    if (guideModal) guideModal.addEventListener('click', function (event) { if (event.target === guideModal) guideModal.classList.add('hidden'); });

    var csvModal = $('csv-modal');
    var openCsv = $('btn-open-csv');
    if (openCsv && csvModal) {
      openCsv.addEventListener('click', function () {
        var status = $('csv-import-status');
        if (status) { status.classList.add('hidden'); status.textContent = ''; }
        var textarea = $('csv-paste-input');
        if (textarea) textarea.value = '';
        var fileReset = $('csv-file-input');
        if (fileReset) fileReset.value = '';
        var replaceRadio = document.querySelector('input[name="import-mode"][value="replace"]');
        if (replaceRadio) replaceRadio.checked = true;
        var seasonField = $('statshawk-season');
        if (seasonField && !seasonField.value) seasonField.value = String(new Date().getFullYear());
        syncStatsHawkRange();
        csvModal.classList.remove('hidden');
      });
    }
    ['btn-close-csv', 'btn-cancel-csv'].forEach(function (id) {
      var button = $(id);
      if (button) button.addEventListener('click', closeCSVModal);
    });
    if (csvModal) csvModal.addEventListener('click', function (event) { if (event.target === csvModal) closeCSVModal(); });

    var dropzone = $('csv-dropzone');
    var fileInput = $('csv-file-input');
    if (dropzone && fileInput) {
      dropzone.addEventListener('click', function () { fileInput.click(); });
      dropzone.addEventListener('dragover', function (event) {
        event.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', function () { dropzone.classList.remove('dragover'); });
      dropzone.addEventListener('drop', function (event) {
        event.preventDefault();
        dropzone.classList.remove('dragover');
        var files = event.dataTransfer && event.dataTransfer.files;
        if (!files || files.length === 0) return;
        try { fileInput.files = files; } catch (err) { /* some browsers refuse; read directly */ }
        readCSVFile(files[0]);
      });
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length > 0) readCSVFile(fileInput.files[0]);
      });
    }
    var confirmImport = $('btn-confirm-import');
    if (confirmImport) confirmImport.addEventListener('click', importCSV);
    var fetchStatsHawkBtn = $('btn-fetch-statshawk');
    if (fetchStatsHawkBtn) fetchStatsHawkBtn.addEventListener('click', fetchStatsHawk);
    var statsHawkRange = $('statshawk-range-type');
    if (statsHawkRange) statsHawkRange.addEventListener('change', syncStatsHawkRange);

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (csvModal && !csvModal.classList.contains('hidden')) closeCSVModal();
      if (guideModal && !guideModal.classList.contains('hidden')) guideModal.classList.add('hidden');
    });
  }

  function boot() {
    state.games = cloneGames(PRESET);
    state.model = 'path';
    state.layout = 'tiered';
    refreshTeams();
    setDefaultDate();
    updateControls();
    setupEvents();
    updateApp({ reseed: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
