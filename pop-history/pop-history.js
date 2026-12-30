(() => {
    'use strict';

    const NS = 'http://www.w3.org/2000/svg';
    const DATA = {
        topo: 'data/states_history.topojson',
        states: 'data/state_populations.json',
        cities: 'data/cities.json',
        centers: 'data/population_center.json'
    };
    const VIRIDIS = ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'];
    const MAX_CITIES = 48;
    const PLAY_MS = 1400;
    const SPLIT_MIN = -125;
    const SPLIT_MAX = -67;
    const MAX_ZOOM = 5;

    const fmtInt = new Intl.NumberFormat('en-US');
    const fmtCompact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
    const fmtPct = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
    const fmtPct1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

    const $ = id => document.getElementById(id);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function hexToRgb(hex) {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const srgbToLin = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    const linToSrgb = c => c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    function rgbToOklab(rgb) {
        const [r, g, b] = rgb.map(v => srgbToLin(v / 255));
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        return [
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
        ];
    }
    function oklabToHex(lab) {
        const [L, a, b] = lab;
        const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
        const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
        const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
        const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
        const rgb = [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
        ].map(v => Math.round(clamp(linToSrgb(clamp(v, 0, 1)), 0, 1) * 255));
        return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
    }
    const RAMP = (() => {
        const labs = VIRIDIS.map(h => rgbToOklab(hexToRgb(h)));
        const lut = [];
        for (let i = 0; i < 256; i++) {
            const t = i / 255 * (labs.length - 1);
            const j = Math.min(labs.length - 2, Math.floor(t));
            const f = t - j;
            lut.push(oklabToHex(labs[j].map((v, k) => v + (labs[j + 1][k] - v) * f)));
        }
        return lut;
    })();
    function labelInk(hex) {
        if (!hex) return 'var(--ph-text)';
        const [r, g, b] = hexToRgb(hex).map(v => srgbToLin(v / 255));
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return lum > 0.42 ? 'rgba(8,14,26,0.84)' : 'rgba(255,255,255,0.88)';
    }

    const state = {
        years: [], yearIndex: 0, currentYear: null, mode: 'population',
        showCities: true, showCenter: true, showSplit: false, theme: 'dark',
        playing: false, playTimer: null, splitLon: -96.5, splitDragId: null, splitDragging: false,
        width: 0, height: 0, projection: null, path: null, xMin: 0, xMax: 0, yRef: 0, pad: null,
        data: null, series: null, seriesById: {}, usTotal: {}, fitFeatures: [],
        cities: [], cityById: new Map(), centers: [], centerByYear: new Map(),
        yearCache: new Map(), loaded: false, currentEntity: null,
        tipKey: null, hoverEl: null, splitEntries: [], splitPrefix: [0], splitTotal: 0,
        view: { k: 1, tx: 0, ty: 0 }, viewAnim: 0, wheelTarget: null, appliedK: null,
        mapPointers: new Map(), mapGesture: null, suppressMapClick: false,
        resizeRaf: 0
    };
    const el = {};

    function cacheDom() {
        [
            'phStage', 'phMap', 'phViewport', 'phLayerStates', 'phLayerStateLabels', 'phLayerCenters', 'phLayerCities',
            'phZoom', 'zoomHint', 'zoomOut', 'zoomIn', 'zoomReset',
            'phLayerSplit', 'phSplitShade', 'phSplitLine', 'phSplitHit', 'phSplitHandle',
            'phSplitWestLabel', 'phSplitEastLabel', 'phYear', 'phTotal', 'phGrowth', 'phKicker',
            'toggleCities', 'toggleCenter', 'toggleSplit', 'modePopulation', 'modeDensity',
            'themeToggle', 'themeLabel', 'phLegend', 'legendTitle', 'legendMin', 'legendMax', 'legendUnit',
            'splitPanel', 'splitLonText', 'splitWestPop', 'splitWestPct', 'splitEastPop', 'splitEastPct',
            'phLoading', 'phError', 'phErrorText', 'phTooltip', 'prevYear', 'playToggle', 'playLabel',
            'playIcon', 'pauseIcon', 'nextYear', 'yearSlider', 'yearTicks', 'tlYear', 'tlTotal', 'phApp'
        ].forEach(id => { el[id] = $(id); });
    }

    // ---------- Data loading + validation ----------
    async function fetchJson(url) {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error(url + ' returned HTTP ' + res.status);
        return res.json();
    }

    function validateData(topo, sp, cities, centers) {
        if (!window.d3 || !window.topojson) throw new Error('Mapping libraries failed to load.');
        if (!topo || topo.type !== 'Topology' || !topo.objects) throw new Error('states_history.topojson is not a TopoJSON topology.');
        if (!sp || !Array.isArray(sp.years) || !sp.years.length) throw new Error('state_populations.json is missing its years array.');
        if (!sp.series || typeof sp.series !== 'object' || !sp.us_total) throw new Error('state_populations.json is missing series or us_total.');
        if (!cities || !Array.isArray(cities.cities)) throw new Error('cities.json is missing its cities array.');
        if (!centers || !Array.isArray(centers.centers) || centers.centers.length !== sp.years.length) throw new Error('population_center.json does not cover every census year.');
        const ys = sp.years.map(Number);
        for (let i = 0; i < ys.length; i++) {
            if (!Number.isFinite(ys[i]) || (i && ys[i] <= ys[i - 1])) throw new Error('Census years must be increasing numbers.');
            if (!topo.objects['states_' + ys[i]]) throw new Error('TopoJSON is missing object states_' + ys[i] + '.');
            if (String(cities.years && cities.years[i]) !== String(ys[i])) throw new Error('cities.json years do not match state_populations.json.');
            if (String(centers.years && centers.years[i]) !== String(ys[i])) throw new Error('population_center.json years do not match state_populations.json.');
            if (Number(centers.centers[i].year) !== ys[i]) throw new Error('population_center.json centers are not in year order.');
            if (sp.us_total[String(ys[i])] == null) throw new Error('us_total is missing ' + ys[i] + '.');
        }
        centers.centers.forEach(c => {
            if (!Number.isFinite(Number(c.lon)) || !Number.isFinite(Number(c.lat))) throw new Error('Invalid center coordinates for ' + c.year + '.');
        });
        cities.cities.forEach(c => {
            if (!c.id || !c.name || !Number.isFinite(Number(c.lon)) || !Number.isFinite(Number(c.lat))) throw new Error('Invalid city record: ' + (c.id || c.name || 'unknown') + '.');
        });
        return ys;
    }

    function assignData(topo, sp, cities, centers, ys) {
        state.years = ys;
        state.series = sp.series;
        state.seriesById = sp.series;
        state.usTotal = sp.us_total;
        state.centers = centers.centers.map(c => ({
            year: Number(c.year), lon: Number(c.lon), lat: Number(c.lat),
            county: String(c.county || ''), location: String(c.location || '')
        }));
        state.centerByYear = new Map(state.centers.map(c => [c.year, c]));
        state.cities = cities.cities.map(c => ({
            id: String(c.id), name: String(c.name), state: String(c.state || ''),
            lon: Number(c.lon), lat: Number(c.lat),
            values: ys.map(y => {
                const v = Number(c.population && c.population[String(y)]);
                return Number.isFinite(v) && v > 0 ? v : 0;
            })
        })).filter(c => c.values.some(v => v > 0));
        state.cityById = new Map(state.cities.map(c => [c.id, c]));
        state.data = { topo };
        const lastYear = ys[ys.length - 1];
        const fc = window.topojson.feature(topo, topo.objects['states_' + lastYear]);
        state.fitFeatures = (fc.features || []).filter(f => f && f.geometry);
        if (!state.fitFeatures.length) throw new Error('The latest boundary object has no features.');
    }

    function getYearData(year) {
        const key = String(year);
        if (state.yearCache.has(key)) return state.yearCache.get(key);
        const topo = state.data.topo;
        const obj = topo.objects['states_' + key];
        const fc = window.topojson.feature(topo, obj);
        const features = (fc.features || []).filter(f => f && f.geometry);
        const byId = new Map();
        features.forEach(f => {
            const props = f.properties || {};
            const id = String(f.id != null ? f.id : (props.id || ''));
            if (!id) throw new Error('A boundary feature for ' + key + ' has no id.');
            const series = state.seriesById[props.series];
            let pop = 0;
            if (series && series.population) {
                const v = Number(series.population[key]);
                if (Number.isFinite(v) && v > 0) pop = v;
            }
            let centroid = null;
            try {
                const c = window.d3.geoCentroid(f);
                if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) centroid = c;
            } catch (e) { /* feature centroid unavailable */ }
            f._id = id;
            f._pop = pop;
            f._area = Number(props.area_sqmi) || 0;
            f._density = f._area > 0 ? pop / f._area : 0;
            f._centroid = centroid;
            byId.set(id, f);
        });
        const out = { features, byId, fc };
        state.yearCache.set(key, out);
        return out;
    }

    // ---------- Projection + layout ----------
    function mapPadding(w) {
        if (w >= 1180) return { l: 180, r: 244, t: 24, b: 24 };
        if (w > 820) return { l: 16, r: 232, t: 18, b: 94 };
        return { l: 10, r: 12, t: 218, b: 112 };
    }

    function layoutMap() {
        const rect = el.phStage.getBoundingClientRect();
        const w = Math.max(320, Math.round(rect.width));
        const h = Math.max(360, Math.round(rect.height));
        const oldW = state.width, oldH = state.height;
        state.width = w;
        state.height = h;
        el.phMap.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
        el.phMap.setAttribute('width', String(w));
        el.phMap.setAttribute('height', String(h));

        const pad = mapPadding(w);
        state.pad = pad;
        const proj = window.d3.geoAlbersUsa();
        proj.fitExtent([[pad.l, pad.t], [w - pad.r, h - pad.b]], { type: 'FeatureCollection', features: state.fitFeatures });
        state.projection = proj;
        state.path = window.d3.geoPath(proj);

        const a = proj([SPLIT_MIN, 39]);
        const b = proj([SPLIT_MAX, 39]);
        const ref = proj([-96, 39]);
        state.xMin = a && Number.isFinite(a[0]) ? a[0] : pad.l;
        state.xMax = b && Number.isFinite(b[0]) ? b[0] : w - pad.r;
        if (state.xMax <= state.xMin) { state.xMin = pad.l; state.xMax = w - pad.r; }
        state.yRef = ref && Number.isFinite(ref[1]) ? ref[1] : h * 0.48;
        if (oldW > 0 && oldH > 0) {
            state.view = clampView({ k: state.view.k, tx: state.view.tx * (w / oldW), ty: state.view.ty * (h / oldH) });
        } else {
            state.view = { k: 1, tx: 0, ty: 0 };
        }
        applyView();
    }

    function lonToX(lon) {
        const p = state.projection([clamp(lon, SPLIT_MIN, SPLIT_MAX), 39]);
        if (p && Number.isFinite(p[0])) return p[0];
        const t = (clamp(lon, SPLIT_MIN, SPLIT_MAX) - SPLIT_MIN) / (SPLIT_MAX - SPLIT_MIN);
        return state.xMin + t * (state.xMax - state.xMin);
    }

    function lonFromX(x) {
        const inv = state.projection.invert([x, state.yRef]);
        if (inv && Number.isFinite(inv[0])) return clamp(inv[0], SPLIT_MIN, SPLIT_MAX);
        const t = clamp((x - state.xMin) / Math.max(1, state.xMax - state.xMin), 0, 1);
        return clamp(SPLIT_MIN + t * (SPLIT_MAX - SPLIT_MIN), SPLIT_MIN, SPLIT_MAX);
    }

    // ---------- Zoom + pan ----------
    function clampView(v) {
        let k = clamp(Number(v.k) || 1, 1, MAX_ZOOM);
        let tx = Number(v.tx) || 0, ty = Number(v.ty) || 0;
        if (k <= 1.0001) return { k: 1, tx: 0, ty: 0 };
        const w = state.width, h = state.height;
        tx = clamp(tx, w - k * w, 0);
        ty = clamp(ty, h - k * h, 0);
        return { k, tx, ty };
    }

    function zoomTarget(base, k, cx, cy) {
        const nextK = clamp(Number(k) || 1, 1, MAX_ZOOM);
        const bx = (cx - base.tx) / base.k;
        const by = (cy - base.ty) / base.k;
        return clampView({ k: nextK, tx: cx - bx * nextK, ty: cy - by * nextK });
    }

    function mapLocalPoint(clientX, clientY) {
        const r = el.phMap.getBoundingClientRect();
        const sx = r.width > 0 ? state.width / r.width : 1;
        const sy = r.height > 0 ? state.height / r.height : 1;
        return { x: (clientX - r.left) * sx, y: (clientY - r.top) * sy };
    }

    function stopViewAnimation(clearTarget) {
        if (state.viewAnim) {
            cancelAnimationFrame(state.viewAnim);
            state.viewAnim = 0;
        }
        if (clearTarget) state.wheelTarget = null;
    }

    function animateView(target, ms, done) {
        if (state.viewAnim) {
            cancelAnimationFrame(state.viewAnim);
            state.viewAnim = 0;
        }
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
        target = clampView(target);
        if (!(ms > 0)) {
            state.view = target;
            applyView();
            if (done) done();
            return;
        }
        const start = { k: state.view.k, tx: state.view.tx, ty: state.view.ty };
        const t0 = performance.now();
        const step = now => {
            const t = clamp((now - t0) / ms, 0, 1);
            const e = 1 - Math.pow(1 - t, 3);
            state.view = {
                k: start.k + (target.k - start.k) * e,
                tx: start.tx + (target.tx - start.tx) * e,
                ty: start.ty + (target.ty - start.ty) * e
            };
            applyView();
            if (t < 1) {
                state.viewAnim = requestAnimationFrame(step);
            } else {
                state.viewAnim = 0;
                state.view = target;
                applyView();
                if (done) done();
            }
        };
        state.viewAnim = requestAnimationFrame(step);
    }

    function updateZoomUi() {
        const k = state.view.k;
        el.zoomReset.textContent = k.toFixed(1) + '×';
        el.zoomReset.setAttribute('aria-label', 'Reset zoom; current zoom ' + k.toFixed(1) + '×');
        el.zoomOut.disabled = k <= 1.001;
        el.zoomIn.disabled = k >= MAX_ZOOM - 0.001;
        el.zoomHint.hidden = k > 1.001;
    }

    function applyView() {
        const v = state.view, k = v.k;
        el.phViewport.setAttribute('transform', 'translate(' + v.tx.toFixed(2) + ' ' + v.ty.toFixed(2) + ') scale(' + k.toFixed(4) + ')');
        el.phMap.classList.toggle('is-zoomed', k > 1.001);
        if (state.appliedK == null || Math.abs(k - state.appliedK) > 0.0005) {
            el.phMap.querySelectorAll('[data-base-r]').forEach(n => {
                const baseR = Number(n.dataset.baseR);
                if (Number.isFinite(baseR)) n.setAttribute('r', (baseR / k).toFixed(2));
            });
            el.phMap.querySelectorAll('.ph-state-label').forEach(t => {
                t.style.fontSize = (9 / k).toFixed(2) + 'px';
            });
            state.appliedK = k;
        }
        updateSplitVisual();
        updateZoomUi();
    }

    function zoomBy(factor, cx, cy) {
        stopViewAnimation(true);
        animateView(zoomTarget(state.view, state.view.k * factor, cx, cy), 190);
    }

    function zoomCenter(factor) {
        zoomBy(factor, state.width / 2, state.height / 2);
    }

    function resetView() {
        stopViewAnimation(true);
        animateView({ k: 1, tx: 0, ty: 0 }, 220);
    }

    function mapGestureActive() {
        return state.mapPointers.size > 1 || !!(state.mapGesture && state.mapGesture.type !== 'pending');
    }

    function clearMapGesture() {
        state.mapPointers.clear();
        state.mapGesture = null;
        state.suppressMapClick = false;
        el.phMap.classList.remove('is-panning');
    }

    // ---------- Choropleth ----------
    const stateValue = f => state.mode === 'density' ? f._density : f._pop;

    function makeScale(features) {
        const vals = [];
        features.forEach(f => {
            const v = stateValue(f);
            if (Number.isFinite(v) && v > 0) vals.push(v);
        });
        if (!vals.length) return { empty: true, min: 0, max: 0, t: () => null };
        let min = Math.min.apply(null, vals);
        let max = Math.max.apply(null, vals);
        if (min === max) {
            if (max <= 0) return { empty: true, min: 0, max: 0, t: () => null };
            min = max / 2;
            max = max * 1.5;
        }
        const lmin = Math.log(min), lmax = Math.log(max);
        return {
            empty: false, min, max,
            t: v => (Number.isFinite(v) && v > 0) ? clamp((Math.log(v) - lmin) / (lmax - lmin), 0, 1) : null
        };
    }

    function legendNumber(v, density) {
        if (density) {
            if (v >= 100) return fmtCompact.format(v);
            if (v >= 10) return v.toFixed(1);
            if (v >= 1) return v.toFixed(2);
            return v.toFixed(3);
        }
        return fmtCompact.format(v);
    }

    function updateLegend(scale) {
        const density = state.mode === 'density';
        el.legendTitle.textContent = density ? 'Density' : 'Population';
        el.legendUnit.textContent = density ? 'residents / sq mi' : 'residents';
        el.legendMin.textContent = scale.empty ? '—' : legendNumber(scale.min, density);
        el.legendMax.textContent = scale.empty ? '—' : legendNumber(scale.max, density);
        el.phLegend.setAttribute('aria-label', density ? 'Population density choropleth legend, log scale' : 'Population choropleth legend, log scale');
    }

    function renderStates() {
        const yd = getYearData(state.currentYear);
        state.currentEntity = yd;
        const layer = el.phLayerStates;
        const labelLayer = el.phLayerStateLabels;
        layer.textContent = '';
        labelLayer.textContent = '';
        state.hoverEl = null;

        const scale = makeScale(yd.features);
        const paths = [];
        yd.features.forEach(f => {
            let d = '';
            try { d = state.path(f) || ''; } catch (e) { d = ''; }
            if (!d) return;
            const path = document.createElementNS(NS, 'path');
            const val = stateValue(f);
            const t = scale.t(val);
            const fill = t == null ? 'var(--ph-nodata)' : RAMP[Math.round(t * 255)];
            path.setAttribute('d', d);
            path.setAttribute('class', 'ph-state');
            path.setAttribute('fill', fill);
            path.dataset.id = f._id;
            path.dataset.value = String(val);
            path.dataset.fill = fill;
            f._fill = fill;
            paths.push(path);
        });
        const frag = document.createDocumentFragment();
        paths.forEach(p => frag.appendChild(p));
        layer.appendChild(frag);

        const lfrag = document.createDocumentFragment();
        yd.features.forEach(f => {
            if (!(f._pop > 0)) return;
            let b, c;
            try {
                b = state.path.bounds(f);
                c = state.path.centroid(f);
            } catch (e) { return; }
            if (!b || !c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return;
            const bw = b[1][0] - b[0][0], bh = b[1][1] - b[0][1];
            if (bw < 48 || bh < 30 || bw * bh < 1750) return;
            const txt = document.createElementNS(NS, 'text');
            txt.setAttribute('x', c[0].toFixed(1));
            txt.setAttribute('y', c[1].toFixed(1));
            txt.setAttribute('text-anchor', 'middle');
            txt.setAttribute('dominant-baseline', 'central');
            txt.setAttribute('class', 'ph-state-label');
            txt.style.fontSize = (9 / state.view.k).toFixed(2) + 'px';
            txt.setAttribute('fill', labelInk(f._fill));
            txt.textContent = String((f.properties && f.properties.abbr) || '');
            lfrag.appendChild(txt);
        });
        labelLayer.appendChild(lfrag);
        updateLegend(scale);
    }

    // ---------- Centers ----------
    function renderCenters() {
        const layer = el.phLayerCenters;
        layer.textContent = '';
        layer.style.display = state.showCenter ? '' : 'none';
        if (!state.showCenter) return;
        const proj = state.projection;
        const pts = [];
        state.centers.forEach(c => {
            if (c.year > state.currentYear) return;
            const p = proj([c.lon, c.lat]);
            if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) pts.push({ c, p });
        });
        if (!pts.length) return;
        if (pts.length > 1) {
            const d = pts.map((o, i) => (i ? 'L' : 'M') + o.p[0].toFixed(1) + ' ' + o.p[1].toFixed(1)).join(' ');
            const line = document.createElementNS(NS, 'path');
            line.setAttribute('d', d);
            line.setAttribute('class', 'ph-center-line');
            layer.appendChild(line);
        }
        const frag = document.createDocumentFragment();
        const makeCircle = (cls, baseR) => {
            const circle = document.createElementNS(NS, 'circle');
            circle.setAttribute('class', cls);
            circle.dataset.baseR = String(baseR);
            circle.setAttribute('r', (baseR / state.view.k).toFixed(2));
            return circle;
        };
        pts.forEach(({ c, p }) => {
            const current = c.year === state.currentYear;
            const g = document.createElementNS(NS, 'g');
            g.setAttribute('transform', 'translate(' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + ')');
            g.setAttribute('class', current ? 'ph-center is-current' : 'ph-center is-prior');
            if (current) {
                g.appendChild(makeCircle('ph-center-halo', 23));
                g.appendChild(makeCircle('ph-center-pulse', 11));
                g.appendChild(makeCircle('ph-center-ring', 14));
                g.appendChild(makeCircle('ph-center-glow', 8));
                g.appendChild(makeCircle('ph-center-core', 3.8));
            } else {
                g.appendChild(makeCircle('ph-center-dot', 3.7));
            }
            const hit = makeCircle('ph-center-hit', current ? 25 : 12);
            hit.dataset.centerYear = String(c.year);
            g.appendChild(hit);
            frag.appendChild(g);
        });
        layer.appendChild(frag);
    }

    // ---------- Cities ----------
    function renderCities() {
        const layer = el.phLayerCities;
        layer.textContent = '';
        layer.style.display = state.showCities ? '' : 'none';
        if (!state.showCities) return;
        const idx = state.yearIndex;
        const proj = state.projection;
        const list = [];
        state.cities.forEach(c => {
            const pop = c.values[idx] || 0;
            if (pop <= 0) return;
            const p = proj([c.lon, c.lat]);
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
            list.push({ c, pop, x: p[0], y: p[1] });
        });
        if (!list.length) return;
        list.sort((a, b) => b.pop - a.pop);
        const shown = list.slice(0, MAX_CITIES);
        const maxPop = shown[0].pop;
        const scale = state.width < 700 ? 0.86 : 1;
        const frag = document.createDocumentFragment();
        shown.slice().reverse().forEach(o => {
            const baseR = clamp((2.4 + 11.6 * Math.sqrt(o.pop / maxPop)) * scale, 2.4, 14.2);
            const circle = document.createElementNS(NS, 'circle');
            circle.setAttribute('cx', o.x.toFixed(1));
            circle.setAttribute('cy', o.y.toFixed(1));
            circle.dataset.baseR = baseR.toFixed(2);
            circle.setAttribute('r', (baseR / state.view.k).toFixed(2));
            circle.setAttribute('class', 'ph-city');
            circle.dataset.id = o.c.id;
            frag.appendChild(circle);
        });
        layer.appendChild(frag);
    }

    // ---------- East / West split ----------
    function updateSplitEntries() {
        const yd = state.currentEntity || getYearData(state.currentYear);
        const entries = [];
        let total = 0;
        yd.features.forEach(f => {
            if (!(f._pop > 0) || !f._centroid) return;
            const lon = f._centroid[0];
            if (!Number.isFinite(lon)) return;
            entries.push({ lon, pop: f._pop });
            total += f._pop;
        });
        entries.sort((a, b) => a.lon - b.lon);
        state.splitEntries = entries;
        state.splitTotal = total;
        const prefix = [0];
        entries.forEach((e, i) => prefix.push(prefix[i] + e.pop));
        state.splitPrefix = prefix;
    }

    function westPopulationAt(lon) {
        const entries = state.splitEntries;
        let lo = 0, hi = entries.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (entries[mid].lon < lon) lo = mid + 1; else hi = mid;
        }
        return state.splitPrefix[lo];
    }

    function formatLon(lon) {
        return Math.abs(lon).toFixed(1) + '° ' + (lon < 0 ? 'W' : 'E');
    }

    function updateSplitVisual() {
        el.phLayerSplit.style.display = state.showSplit ? '' : 'none';
        if (!state.showSplit) return;
        const w = state.width, h = state.height;
        const x = clamp(lonToX(state.splitLon) * state.view.k + state.view.tx, 4, Math.max(4, w - 4));
        el.phSplitShade.setAttribute('width', Math.max(0, x).toFixed(1));
        el.phSplitShade.setAttribute('height', String(h));
        el.phSplitLine.setAttribute('x1', x.toFixed(1));
        el.phSplitLine.setAttribute('x2', x.toFixed(1));
        el.phSplitLine.setAttribute('y1', '0');
        el.phSplitLine.setAttribute('y2', String(h));
        el.phSplitHit.setAttribute('x', (x - 16).toFixed(1));
        el.phSplitHit.setAttribute('y', '0');
        el.phSplitHit.setAttribute('width', '32');
        el.phSplitHit.setAttribute('height', String(h));
        const handleY = clamp(h * 0.036, 14, 26);
        el.phSplitHandle.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + handleY.toFixed(1) + ')');
        const labelY = Math.max(150, h * 0.52);
        el.phSplitWestLabel.setAttribute('x', (x - 12).toFixed(1));
        el.phSplitWestLabel.setAttribute('y', labelY.toFixed(1));
        el.phSplitEastLabel.setAttribute('x', (x + 12).toFixed(1));
        el.phSplitEastLabel.setAttribute('y', labelY.toFixed(1));
        const showSides = x > 92 && x < w - 92;
        el.phSplitWestLabel.style.visibility = showSides ? 'visible' : 'hidden';
        el.phSplitEastLabel.style.visibility = showSides ? 'visible' : 'hidden';
        el.phSplitHandle.setAttribute('aria-valuenow', state.splitLon.toFixed(1));
        el.phSplitHandle.setAttribute('aria-valuetext', formatLon(state.splitLon) + ' longitude');
    }

    function updateSplitTable() {
        const total = state.splitTotal;
        const west = westPopulationAt(state.splitLon);
        const east = Math.max(0, total - west);
        const westPct = total > 0 ? west / total * 100 : 0;
        const eastPct = total > 0 ? 100 - westPct : 0;
        el.splitLonText.textContent = formatLon(state.splitLon);
        el.splitWestPop.textContent = fmtInt.format(Math.round(west));
        el.splitWestPct.textContent = fmtPct1.format(westPct) + '%';
        el.splitEastPop.textContent = fmtInt.format(Math.round(east));
        el.splitEastPct.textContent = fmtPct1.format(eastPct) + '%';
    }

    function splitClientToLon(clientX) {
        const rect = el.phMap.getBoundingClientRect();
        const scaleX = rect.width > 0 ? state.width / rect.width : 1;
        const screenX = (clientX - rect.left) * scaleX;
        const x = clamp((screenX - state.view.tx) / state.view.k, Math.min(state.xMin, state.xMax), Math.max(state.xMin, state.xMax));
        return clamp(Math.round(lonFromX(x) * 10) / 10, SPLIT_MIN, SPLIT_MAX);
    }

    function setSplitLon(lon, fromDrag) {
        const next = clamp(Math.round(lon * 10) / 10, SPLIT_MIN, SPLIT_MAX);
        if (!fromDrag && next === state.splitLon) return;
        state.splitLon = next;
        updateSplitVisual();
        updateSplitTable();
    }

    function onSplitMove(e) {
        if (state.splitDragId !== e.pointerId) return;
        setSplitLon(splitClientToLon(e.clientX), true);
    }

    function endSplitDrag(e) {
        if (e && e.pointerId != null && state.splitDragId !== e.pointerId) return;
        state.splitDragId = null;
        state.splitDragging = false;
        window.removeEventListener('pointermove', onSplitMove);
        window.removeEventListener('pointerup', endSplitDrag);
        window.removeEventListener('pointercancel', endSplitDrag);
        document.body.classList.remove('ph-dragging');
    }

    function beginSplitDrag(e) {
        if (!state.showSplit) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        state.splitDragId = e.pointerId;
        state.splitDragging = true;
        document.body.classList.add('ph-dragging');
        window.addEventListener('pointermove', onSplitMove);
        window.addEventListener('pointerup', endSplitDrag);
        window.addEventListener('pointercancel', endSplitDrag);
        if (e.currentTarget === el.phSplitHandle) el.phSplitHandle.focus({ preventScroll: true });
        setSplitLon(splitClientToLon(e.clientX), true);
    }

    function onSplitKeydown(e) {
        if (!state.showSplit) return;
        const step = e.shiftKey ? 2 : 0.5;
        let next = null;
        if (e.key === 'ArrowLeft') next = state.splitLon - step;
        else if (e.key === 'ArrowRight') next = state.splitLon + step;
        else if (e.key === 'Home') next = SPLIT_MIN;
        else if (e.key === 'End') next = SPLIT_MAX;
        if (next == null) return;
        e.preventDefault();
        e.stopPropagation();
        setSplitLon(next, false);
    }

    // ---------- Tooltip + sparkline ----------
    function fmtShare(pop) {
        const total = Number(state.usTotal[String(state.currentYear)]) || 0;
        if (!(pop > 0) || !(total > 0)) return '—';
        return fmtPct.format(pop / total * 100) + '%';
    }

    function fmtDensity(d) {
        if (!(d > 0)) return null;
        if (d >= 100) return fmtInt.format(Math.round(d));
        if (d >= 10) return d.toFixed(1);
        return d.toFixed(2);
    }

    function sparklineSVG(values, selectedIndex) {
        const W = 236, H = 68, padL = 4, padR = 4, padT = 10, padB = 20;
        const n = state.years.length;
        const plotW = W - padL - padR;
        const xFor = i => padL + (n > 1 ? i / (n - 1) * plotW : plotW / 2);
        const valid = [];
        values.forEach((v, i) => {
            const num = v == null ? NaN : Number(v);
            if (Number.isFinite(num) && num > 0) valid.push({ i, v: num });
        });
        const firstY = state.years[0], lastY = state.years[n - 1];
        let out = '<svg class="ph-spark" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Population trend, ' + firstY + ' to ' + lastY + '">';
        out += '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" class="ph-spark-base"/>';
        if (valid.length) {
            let max = 0;
            valid.forEach(p => { if (p.v > max) max = p.v; });
            const yFor = v => padT + (1 - v / max) * (H - padT - padB);
            const segments = [];
            let cur = [];
            valid.forEach(p => {
                if (cur.length && p.i !== cur[cur.length - 1].i + 1) { segments.push(cur); cur = []; }
                cur.push(p);
            });
            if (cur.length) segments.push(cur);
            segments.forEach(seg => {
                if (seg.length === 1) {
                    out += '<circle cx="' + xFor(seg[0].i).toFixed(1) + '" cy="' + yFor(seg[0].v).toFixed(1) + '" r="1.8" class="ph-spark-point"/>';
                } else {
                    out += '<path d="' + seg.map((p, k) => (k ? 'L' : 'M') + xFor(p.i).toFixed(1) + ' ' + yFor(p.v).toFixed(1)).join(' ') + '" class="ph-spark-line"/>';
                }
            });
            const sv = values[selectedIndex] == null ? NaN : Number(values[selectedIndex]);
            const sx = xFor(selectedIndex);
            out += '<line x1="' + sx.toFixed(1) + '" y1="' + (padT - 2) + '" x2="' + sx.toFixed(1) + '" y2="' + (H - padB) + '" class="ph-spark-guide"/>';
            if (Number.isFinite(sv) && sv > 0) {
                const sy = yFor(sv);
                out += '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="6.4" class="ph-spark-halo"/>';
                out += '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="3.2" class="ph-spark-dot"/>';
            } else {
                out += '<circle cx="' + sx.toFixed(1) + '" cy="' + (H - padB) + '" r="2.6" class="ph-spark-empty-dot"/>';
            }
        }
        out += '<text x="' + padL + '" y="' + (H - 5) + '" class="ph-spark-axis">' + firstY + '</text>';
        out += '<text x="' + (W - padR) + '" y="' + (H - 5) + '" text-anchor="end" class="ph-spark-axis">' + lastY + '</text>';
        out += '</svg>';
        return out;
    }

    function seriesValues(seriesKey) {
        const s = state.series?.[seriesKey];
        if (!s || !s.population) return state.years.map(() => null);
        return state.years.map(y => {
            const v = s.population[String(y)];
            return v == null ? null : Number(v);
        });
    }

    function stateTipHTML(f) {
        const props = f.properties || {};
        const pop = f._pop || 0;
        const kind = String(props.kind || 'State');
        const density = fmtDensity(f._density);
        let meta;
        if (pop > 0) {
            meta = '<span><b>' + fmtShare(pop) + '</b> of U.S. population</span>' + (density ? '<span>' + density + ' / sq mi</span>' : '');
        } else {
            meta = '<span>Not enumerated for this ' + esc(kind.toLowerCase()) + '</span>';
        }
        return '<div class="tt-top"><span class="tt-kicker">' + esc(kind.toUpperCase()) + ' · ' + state.currentYear + ' CENSUS</span><span class="tt-chip">' + esc(props.abbr || f._id) + '</span></div>' +
            '<div class="tt-name">' + esc(props.name || f._id) + '</div>' +
            '<div class="tt-value-row">' + (pop > 0 ? '<strong>' + fmtInt.format(pop) + '</strong><span>residents</span>' : '<strong class="tt-none">No census count</strong>') + '</div>' +
            '<div class="tt-meta">' + meta + '</div>' +
            '<div class="tt-spark-head"><span>Population trend</span><span>' + state.years[0] + '–' + state.years[state.years.length - 1] + '</span></div>' +
            sparklineSVG(seriesValues(props.series), state.yearIndex);
    }

    function cityTipHTML(c) {
        const pop = c.values[state.yearIndex] || 0;
        return '<div class="tt-top"><span class="tt-kicker">CITY · ' + state.currentYear + ' CENSUS</span><span class="tt-chip">' + esc(c.state) + '</span></div>' +
            '<div class="tt-name">' + esc(c.name) + '</div>' +
            '<div class="tt-value-row">' + (pop > 0 ? '<strong>' + fmtInt.format(pop) + '</strong><span>residents</span>' : '<strong class="tt-none">No census count</strong>') + '</div>' +
            '<div class="tt-meta">' + (pop > 0 ? '<span><b>' + fmtShare(pop) + '</b> of U.S. population</span>' : '<span>Not listed in this census</span>') + '</div>' +
            '<div class="tt-spark-head"><span>Population trend</span><span>' + state.years[0] + '–' + state.years[state.years.length - 1] + '</span></div>' +
            sparklineSVG(c.values, state.yearIndex);
    }

    function centerTipHTML(c) {
        const lat = Math.abs(c.lat).toFixed(4) + '° ' + (c.lat < 0 ? 'S' : 'N');
        const lon = Math.abs(c.lon).toFixed(4) + '° ' + (c.lon < 0 ? 'W' : 'E');
        return '<div class="tt-top"><span class="tt-kicker">Mean Center of Population</span><span class="tt-chip">' + c.year + '</span></div>' +
            '<div class="tt-name">' + esc(c.county) + '</div>' +
            '<div class="tt-coords">' + lat + ', ' + lon + '</div>' +
            '<div class="tt-loc">' + esc(c.location) + '</div>' +
            '<div class="tt-note">The balance point of the U.S. population in the ' + c.year + ' Census.</div>';
    }

    function positionTip(x, y) {
        const pad = 12, gap = 16;
        const tw = el.phTooltip.offsetWidth, th = el.phTooltip.offsetHeight;
        let left = x + gap;
        let top = y + gap;
        if (left + tw > window.innerWidth - pad) left = x - gap - tw;
        if (top + th > window.innerHeight - pad) top = y - gap - th;
        left = clamp(left, pad, Math.max(pad, window.innerWidth - pad - tw));
        top = clamp(top, pad, Math.max(pad, window.innerHeight - pad - th));
        el.phTooltip.style.transform = 'translate3d(' + Math.round(left) + 'px,' + Math.round(top) + 'px,0)';
    }

    function showTip(key, html, x, y) {
        if (state.tipKey !== key) {
            el.phTooltip.innerHTML = html;
            state.tipKey = key;
            el.phTooltip.classList.add('is-visible');
            el.phTooltip.setAttribute('aria-hidden', 'false');
        }
        positionTip(x, y);
    }

    function hideTooltip() {
        if (state.tipKey !== null || el.phTooltip.classList.contains('is-visible')) {
            el.phTooltip.classList.remove('is-visible');
            el.phTooltip.setAttribute('aria-hidden', 'true');
            state.tipKey = null;
        }
        if (state.hoverEl) {
            state.hoverEl.classList.remove('is-hover');
            state.hoverEl = null;
        }
    }

    function eventPoint(e, target) {
        let x = e.clientX, y = e.clientY;
        if ((!x && !y) && target) {
            const r = target.getBoundingClientRect();
            x = r.left + r.width / 2;
            y = r.top + r.height / 2;
        }
        return [x || 0, y || 0];
    }

    function onStateMove(e) {
        if (mapGestureActive()) { hideTooltip(); return; }
        const target = e.target.closest ? e.target.closest('.ph-state') : null;
        if (!target || !state.currentEntity) return;
        if (state.hoverEl !== target) {
            if (state.hoverEl) state.hoverEl.classList.remove('is-hover');
            target.classList.add('is-hover');
            state.hoverEl = target;
        }
        const f = state.currentEntity.byId.get(target.dataset.id);
        if (!f) return;
        const pt = eventPoint(e, target);
        showTip('s:' + f._id + ':' + state.currentYear, stateTipHTML(f), pt[0], pt[1]);
    }

    function onStateLeave() {
        if (state.splitDragging) return;
        hideTooltip();
    }

    function onCityMove(e) {
        if (mapGestureActive()) { hideTooltip(); return; }
        const target = e.target.closest ? e.target.closest('.ph-city') : null;
        if (!target) return;
        const c = state.cityById.get(target.dataset.id);
        if (!c) return;
        const pt = eventPoint(e, target);
        showTip('c:' + c.id + ':' + state.currentYear, cityTipHTML(c), pt[0], pt[1]);
    }

    function onCityLeave() {
        if (state.splitDragging) return;
        hideTooltip();
    }

    function onCenterMove(e) {
        if (mapGestureActive()) { hideTooltip(); return; }
        const target = e.target.closest ? e.target.closest('[data-center-year]') : null;
        if (!target) return;
        const c = state.centerByYear.get(Number(target.dataset.centerYear));
        if (!c) return;
        const pt = eventPoint(e, target);
        showTip('p:' + c.year, centerTipHTML(c), pt[0], pt[1]);
    }

    function onCenterLeave() {
        if (state.splitDragging) return;
        hideTooltip();
    }

    // ---------- Timeline + heading ----------
    function syncHeading() {
        const year = state.currentYear;
        const i = state.yearIndex;
        const total = Number(state.usTotal[String(year)]) || 0;
        el.phYear.textContent = String(year);
        el.phTotal.textContent = fmtInt.format(total);
        el.tlYear.textContent = String(year);
        el.tlTotal.textContent = fmtInt.format(total);
        if (i === 0) {
            el.phGrowth.textContent = 'First federal census';
        } else {
            const prevYear = state.years[i - 1];
            const prev = Number(state.usTotal[String(prevYear)]) || 0;
            const pct = prev > 0 ? (total / prev - 1) * 100 : 0;
            const sign = pct >= 0 ? '+' : '−';
            el.phGrowth.textContent = sign + Math.abs(pct).toFixed(1) + '% from ' + prevYear;
        }
    }

    function updateTimeline() {
        const n = state.years.length, last = n - 1;
        const ratio = last > 0 ? state.yearIndex / last : 0;
        el.yearSlider.value = String(state.yearIndex);
        el.yearSlider.style.setProperty('--pct', (ratio * 100).toFixed(2) + '%');
        el.yearSlider.setAttribute('aria-valuemin', String(state.years[0]));
        el.yearSlider.setAttribute('aria-valuemax', String(state.years[last]));
        el.yearSlider.setAttribute('aria-valuenow', String(state.currentYear));
        el.yearSlider.setAttribute('aria-valuetext', state.currentYear + ' census');
        el.yearTicks.querySelectorAll('.ph-tick').forEach((t, i) => {
            t.classList.toggle('is-active', i === state.yearIndex);
            t.classList.toggle('is-past', i < state.yearIndex);
        });
        el.prevYear.disabled = state.yearIndex <= 0;
        el.nextYear.disabled = state.yearIndex >= last;
    }

    function buildTimeline() {
        const n = state.years.length, last = n - 1;
        el.yearSlider.min = '0';
        el.yearSlider.max = String(last);
        el.yearSlider.step = '1';
        const labelled = new Set([0, last]);
        if (n <= 8) {
            for (let i = 0; i < n; i++) labelled.add(i);
        } else {
            const preferred = [1850, 1900, 1950, 2000]
                .map(y => state.years.indexOf(y))
                .filter(i => i > 0 && i < last);
            if (preferred.length) preferred.forEach(i => labelled.add(i));
            else [0.25, 0.5, 0.75].forEach(f => labelled.add(Math.round(last * f)));
        }
        el.yearTicks.textContent = '';
        const frag = document.createDocumentFragment();
        state.years.forEach((y, i) => {
            const ratio = last > 0 ? i / last : 0;
            const tick = document.createElement('span');
            tick.className = 'ph-tick';
            tick.dataset.index = String(i);
            tick.style.left = 'calc(' + (ratio * 100).toFixed(4) + '% + ' + ((1 - ratio) * 9).toFixed(3) + 'px)';
            const dot = document.createElement('i');
            tick.appendChild(dot);
            if (labelled.has(i)) {
                const b = document.createElement('b');
                b.textContent = String(y);
                tick.appendChild(b);
            }
            frag.appendChild(tick);
        });
        el.yearTicks.appendChild(frag);
    }

    function selectYear(index) {
        if (!state.loaded) return;
        const next = clamp(Math.round(Number(index) || 0), 0, state.years.length - 1);
        if (next === state.yearIndex && state.currentYear != null) return;
        state.yearIndex = next;
        state.currentYear = state.years[next];
        hideTooltip();
        syncHeading();
        updateTimeline();
        renderStates();
        renderCenters();
        renderCities();
        if (state.showSplit) {
            updateSplitEntries();
            updateSplitVisual();
            updateSplitTable();
        }
    }

    function syncPlayButton() {
        el.playLabel.textContent = state.playing ? 'Pause' : 'Play';
        el.playToggle.setAttribute('aria-label', state.playing ? 'Pause census timeline' : 'Play census timeline');
        el.playIcon.hidden = state.playing;
        el.pauseIcon.hidden = !state.playing;
    }

    function stopPlayback() {
        if (state.playTimer) clearInterval(state.playTimer);
        state.playTimer = null;
        if (state.playing) {
            state.playing = false;
            syncPlayButton();
        }
    }

    function startPlayback() {
        if (state.playing) return;
        if (state.yearIndex >= state.years.length - 1) {
            state.yearIndex = 0;
            state.currentYear = state.years[0];
            hideTooltip();
            syncHeading();
            updateTimeline();
            renderStates();
            renderCenters();
            renderCities();
            if (state.showSplit) {
                updateSplitEntries();
                updateSplitVisual();
                updateSplitTable();
            }
        }
        state.playing = true;
        syncPlayButton();
        state.playTimer = setInterval(() => {
            if (state.yearIndex >= state.years.length - 1) {
                stopPlayback();
                return;
            }
            state.yearIndex += 1;
            state.currentYear = state.years[state.yearIndex];
            hideTooltip();
            syncHeading();
            updateTimeline();
            renderStates();
            renderCenters();
            renderCities();
            if (state.showSplit) {
                updateSplitEntries();
                updateSplitVisual();
                updateSplitTable();
            }
            if (state.yearIndex >= state.years.length - 1) stopPlayback();
        }, PLAY_MS);
    }

    function togglePlayback() {
        if (state.playing) stopPlayback(); else startPlayback();
    }

    function stepYear(delta) {
        stopPlayback();
        const next = clamp(state.yearIndex + delta, 0, state.years.length - 1);
        if (next !== state.yearIndex) selectYear(next);
    }

    // ---------- Controls ----------
    function syncToggle(button, on) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    function setMode(mode) {
        if (mode !== 'population' && mode !== 'density') return;
        if (state.mode === mode) return;
        state.mode = mode;
        const pop = mode === 'population';
        el.modePopulation.classList.toggle('is-active', pop);
        el.modePopulation.setAttribute('aria-pressed', pop ? 'true' : 'false');
        el.modeDensity.classList.toggle('is-active', !pop);
        el.modeDensity.setAttribute('aria-pressed', !pop ? 'true' : 'false');
        if (state.loaded) {
            hideTooltip();
            renderStates();
        }
    }

    function setCities(on) {
        state.showCities = !!on;
        syncToggle(el.toggleCities, state.showCities);
        if (state.showCities) renderCities();
        else {
            el.phLayerCities.textContent = '';
            el.phLayerCities.style.display = 'none';
            hideTooltip();
        }
    }

    function setCenter(on) {
        state.showCenter = !!on;
        syncToggle(el.toggleCenter, state.showCenter);
        if (state.showCenter) renderCenters();
        else {
            el.phLayerCenters.textContent = '';
            el.phLayerCenters.style.display = 'none';
            hideTooltip();
        }
    }

    function setSplit(on) {
        state.showSplit = !!on;
        syncToggle(el.toggleSplit, state.showSplit);
        el.phApp.classList.toggle('is-split', state.showSplit);
        el.splitPanel.hidden = !state.showSplit;
        if (state.showSplit) {
            updateSplitEntries();
            updateSplitVisual();
            updateSplitTable();
        } else {
            endSplitDrag();
            el.phLayerSplit.style.display = 'none';
            if (document.activeElement === el.phSplitHandle) el.phSplitHandle.blur();
            hideTooltip();
        }
    }

    function setTheme(theme) {
        state.theme = theme === 'light' ? 'light' : 'dark';
        if (state.theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
        else document.documentElement.removeAttribute('data-theme');
        const light = state.theme === 'light';
        el.themeLabel.textContent = light ? 'Dark mode' : 'Light mode';
        el.themeToggle.setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode');
    }

    function pointerPair() {
        const vals = Array.from(state.mapPointers.values());
        return vals.length >= 2 ? [vals[0], vals[1]] : null;
    }

    function beginPinch() {
        const pair = pointerPair();
        if (!pair) return;
        stopViewAnimation(true);
        hideTooltip();
        const mid = mapLocalPoint((pair[0].x + pair[1].x) / 2, (pair[0].y + pair[1].y) / 2);
        state.mapGesture = {
            type: 'pinch',
            startDist: Math.max(1, Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y)),
            startK: state.view.k,
            baseX: (mid.x - state.view.tx) / state.view.k,
            baseY: (mid.y - state.view.ty) / state.view.k
        };
        state.suppressMapClick = true;
        el.phMap.classList.add('is-panning');
        state.mapPointers.forEach((v, id) => {
            try { el.phMap.setPointerCapture(id); } catch (err) { /* ignore */ }
        });
    }

    function onMapWheel(e) {
        if (!state.loaded) return;
        e.preventDefault();
        hideTooltip();
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : (e.deltaMode === 2 ? e.deltaY * state.height : e.deltaY);
        if (!delta) return;
        const factor = clamp(Math.exp(-delta * 0.0016), 0.72, 1.38);
        const pt = mapLocalPoint(e.clientX, e.clientY);
        const base = state.wheelTarget || state.view;
        const target = zoomTarget(base, base.k * factor, pt.x, pt.y);
        state.wheelTarget = target;
        animateView(target, 130, () => { state.wheelTarget = null; });
    }

    function onMapPointerDown(e) {
        if (!state.loaded) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest('#phLayerSplit')) return;
        state.mapPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (state.mapPointers.size === 1) {
            state.mapGesture = {
                type: 'pending', id: e.pointerId,
                startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY
            };
        } else if (state.mapPointers.size === 2) {
            beginPinch();
        }
    }

    function onMapPointerMove(e) {
        const rec = state.mapPointers.get(e.pointerId);
        if (rec) { rec.x = e.clientX; rec.y = e.clientY; }
        const g = state.mapGesture;
        if (!g) return;
        if (g.type === 'pending' && g.id === e.pointerId) {
            if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 5) return;
            stopViewAnimation(true);
            hideTooltip();
            g.type = 'pan';
            g.lastX = g.startX;
            g.lastY = g.startY;
            state.suppressMapClick = true;
            el.phMap.classList.add('is-panning');
            try { el.phMap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        }
        if (g.type === 'pan' && g.id === e.pointerId) {
            const r = el.phMap.getBoundingClientRect();
            const sx = r.width > 0 ? state.width / r.width : 1;
            const sy = r.height > 0 ? state.height / r.height : 1;
            const dx = (e.clientX - g.lastX) * sx;
            const dy = (e.clientY - g.lastY) * sy;
            g.lastX = e.clientX;
            g.lastY = e.clientY;
            if (dx || dy) {
                state.view = clampView({ k: state.view.k, tx: state.view.tx + dx, ty: state.view.ty + dy });
                applyView();
            }
            hideTooltip();
            e.preventDefault();
            return;
        }
        if (g.type === 'pinch' && state.mapPointers.size >= 2) {
            const pair = pointerPair();
            if (!pair) return;
            const mid = mapLocalPoint((pair[0].x + pair[1].x) / 2, (pair[0].y + pair[1].y) / 2);
            const dist = Math.max(1, Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y));
            const k = clamp(g.startK * dist / g.startDist, 1, MAX_ZOOM);
            state.view = clampView({ k, tx: mid.x - g.baseX * k, ty: mid.y - g.baseY * k });
            applyView();
            hideTooltip();
            e.preventDefault();
        }
    }

    function endMapPointer(e) {
        if (e && e.pointerId != null) {
            state.mapPointers.delete(e.pointerId);
            try {
                if (el.phMap.hasPointerCapture && el.phMap.hasPointerCapture(e.pointerId)) el.phMap.releasePointerCapture(e.pointerId);
            } catch (err) { /* ignore */ }
        }
        const g = state.mapGesture;
        if (!g) return;
        if (g.type === 'pinch') {
            if (state.mapPointers.size >= 2) { beginPinch(); return; }
            if (state.mapPointers.size === 1) {
                const entry = state.mapPointers.entries().next().value;
                state.mapGesture = {
                    type: 'pending', id: entry[0],
                    startX: entry[1].x, startY: entry[1].y, lastX: entry[1].x, lastY: entry[1].y
                };
                return;
            }
            state.mapGesture = null;
            el.phMap.classList.remove('is-panning');
            if (state.suppressMapClick) window.setTimeout(() => { state.suppressMapClick = false; }, 80);
            return;
        }
        if (e && e.pointerId != null && g.id !== e.pointerId) return;
        state.mapGesture = null;
        el.phMap.classList.remove('is-panning');
        if (state.suppressMapClick) window.setTimeout(() => { state.suppressMapClick = false; }, 80);
    }

    function onMapDblClick(e) {
        if (!state.loaded) return;
        if (e.target && e.target.closest && e.target.closest('#phLayerSplit')) return;
        e.preventDefault();
        hideTooltip();
        stopViewAnimation(true);
        const pt = mapLocalPoint(e.clientX, e.clientY);
        animateView(zoomTarget(state.view, state.view.k * 1.7, pt.x, pt.y), 220);
    }

    function bindControls() {
        el.toggleCities.addEventListener('click', () => setCities(!state.showCities));
        el.toggleCenter.addEventListener('click', () => setCenter(!state.showCenter));
        el.toggleSplit.addEventListener('click', () => setSplit(!state.showSplit));
        el.modePopulation.addEventListener('click', () => setMode('population'));
        el.modeDensity.addEventListener('click', () => setMode('density'));
        el.themeToggle.addEventListener('click', () => setTheme(state.theme === 'light' ? 'dark' : 'light'));
        el.zoomIn.addEventListener('click', () => { hideTooltip(); zoomCenter(1.5); });
        el.zoomOut.addEventListener('click', () => { hideTooltip(); zoomCenter(1 / 1.5); });
        el.zoomReset.addEventListener('click', () => { hideTooltip(); resetView(); });

        el.prevYear.addEventListener('click', () => stepYear(-1));
        el.nextYear.addEventListener('click', () => stepYear(1));
        el.playToggle.addEventListener('click', togglePlayback);
        el.yearSlider.addEventListener('input', () => {
            stopPlayback();
            selectYear(Number(el.yearSlider.value));
        });
        el.yearSlider.addEventListener('pointerdown', stopPlayback);

        document.addEventListener('keydown', e => {
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.target && e.target.closest && e.target.closest('#phSplitHandle')) return;
            const tag = e.target && e.target.tagName ? e.target.tagName : '';
            if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && e.target !== el.yearSlider) return;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                stepYear(e.key === 'ArrowLeft' ? -1 : 1);
            } else if (e.key === ' ' || e.code === 'Space') {
                if (tag === 'BUTTON' || tag === 'A') return;
                e.preventDefault();
                togglePlayback();
            }
        });

        el.phLayerStates.addEventListener('pointermove', onStateMove);
        el.phLayerStates.addEventListener('pointerleave', onStateLeave);
        el.phLayerStates.addEventListener('click', onStateMove);
        el.phLayerCities.addEventListener('pointermove', onCityMove);
        el.phLayerCities.addEventListener('pointerleave', onCityLeave);
        el.phLayerCities.addEventListener('click', onCityMove);
        el.phLayerCenters.addEventListener('pointermove', onCenterMove);
        el.phLayerCenters.addEventListener('pointerleave', onCenterLeave);
        el.phLayerCenters.addEventListener('click', onCenterMove);
        el.phMap.addEventListener('click', e => {
            if (!(e.target.closest && e.target.closest('.ph-state, .ph-city, [data-center-year]'))) hideTooltip();
        });
        el.phMap.addEventListener('click', e => {
            if (state.suppressMapClick) {
                e.stopPropagation();
                e.preventDefault();
                state.suppressMapClick = false;
            }
        }, true);
        el.phMap.addEventListener('wheel', onMapWheel, { passive: false });
        el.phMap.addEventListener('pointerdown', onMapPointerDown);
        el.phMap.addEventListener('pointermove', onMapPointerMove);
        el.phMap.addEventListener('pointerup', endMapPointer);
        el.phMap.addEventListener('pointercancel', endMapPointer);
        el.phMap.addEventListener('dblclick', onMapDblClick);
        el.phMap.addEventListener('pointerleave', () => { if (!state.splitDragging && !mapGestureActive()) hideTooltip(); });
        window.addEventListener('blur', () => { hideTooltip(); clearMapGesture(); stopViewAnimation(true); });
        window.addEventListener('scroll', hideTooltip, { passive: true });
        window.addEventListener('pointerup', e => {
            if (state.mapGesture && state.mapPointers.has(e.pointerId)) endMapPointer(e);
        });
        window.addEventListener('pointercancel', e => {
            if (state.mapGesture && state.mapPointers.has(e.pointerId)) endMapPointer(e);
        });

        el.phSplitHit.addEventListener('pointerdown', beginSplitDrag);
        el.phSplitHandle.addEventListener('pointerdown', beginSplitDrag);
        el.phSplitHandle.addEventListener('keydown', onSplitKeydown);

        state.centers.forEach(c => { /* centers are cached after load */ });
    }

    // ---------- Resize + init ----------
    function resizeMap() {
        if (!state.loaded) return;
        const rect = el.phStage.getBoundingClientRect();
        const w = Math.max(320, Math.round(rect.width));
        const h = Math.max(360, Math.round(rect.height));
        if (w === state.width && h === state.height) return;
        hideTooltip();
        stopViewAnimation(true);
        clearMapGesture();
        layoutMap();
        renderStates();
        renderCenters();
        renderCities();
        if (state.showSplit) {
            updateSplitVisual();
            updateSplitTable();
        }
    }

    function showError(err) {
        el.phLoading.classList.add('is-hidden');
        el.phError.hidden = false;
        if (location.protocol === 'file:') {
            el.phErrorText.textContent = 'This page loads local JSON and TopoJSON files with fetch, which browsers block on file://. Serve the repository root over HTTP — for example, run "python -m http.server 8000" — then open http://localhost:8000/pop-history/.';
        } else {
            el.phErrorText.textContent = (err && err.message ? err.message : 'Unknown error') + ' Check that the files in pop-history/data/ match the schemas in DATA_GUIDE.md and that you are serving from the repository root.';
        }
    }

    async function init() {
        cacheDom();
        bindControls();
        setTheme('dark');
        setMode('population');
        syncToggle(el.toggleCities, state.showCities);
        syncToggle(el.toggleCenter, state.showCenter);
        syncToggle(el.toggleSplit, state.showSplit);
        syncPlayButton();

        try {
            const [topo, sp, cities, centers] = await Promise.all([
                fetchJson(DATA.topo), fetchJson(DATA.states), fetchJson(DATA.cities), fetchJson(DATA.centers)
            ]);
            const ys = validateData(topo, sp, cities, centers);
            assignData(topo, sp, cities, centers, ys);
            el.phKicker.textContent = 'U.S. Population History · ' + ys[0] + '–' + ys[ys.length - 1];
            buildTimeline();
            layoutMap();
            state.loaded = true;
            state.currentYear = null;
            state.yearIndex = ys.length - 1;
            selectYear(ys.length - 1);
            el.phLoading.classList.add('is-hidden');
            window.setTimeout(() => { if (state.loaded) el.phLoading.hidden = true; }, 300);

            if (window.ResizeObserver) {
                const ro = new ResizeObserver(() => {
                    if (state.resizeRaf) return;
                    state.resizeRaf = requestAnimationFrame(() => { state.resizeRaf = 0; resizeMap(); });
                });
                ro.observe(el.phStage);
            }
            window.addEventListener('resize', () => {
                if (state.resizeRaf) return;
                state.resizeRaf = requestAnimationFrame(() => { state.resizeRaf = 0; resizeMap(); });
            });
        } catch (err) {
            console.error(err);
            showError(err);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
