/* PeakSurf /next/ — maps (loaded on demand with vendored Leaflet).
   1. Spots map ("explore"): every spot on one map, driven by the coarse
      3-hourly series in index.json (no per-spot downloads).
        · screen-space clusters (quality ring) that split as you zoom in,
          value pills per spot, names from zoom 10;
        · search (spots, regions, coastal zones) and zone quick-jump chips
          with the live count of Good spots at the chosen time;
        · locate-me, "all spots", zoom;
        · bottom dock: spots in view sorted best first, or the selected
          spot's card (swipe / ‹ › through the list), variable chips and a
          timeline whose strip shows when the spots in view are good.
   2. Ocean map: delegated to ocean.js (Copernicus Marine IBI swell field,
      lazy per-frame PNGs under data/ocean/), loaded when the tab is opened. */
'use strict';

const Maps = (() => {
    const RATING_COLORS = { Epic: '#1ac0c6', Good: '#1ac0c6', Fair: '#f59e0b', Poor: '#ef4444', Flat: '#475569' };
    const SURFACE_COLORS = { Clean: '#1ac0c6', Textured: '#f59e0b', Messy: '#ef4444' };
    const WAVE_SCALE = [[0, '#334155'], [0.15, '#0ea5e9'], [0.4, '#10b981'], [0.65, '#f59e0b'], [1, '#ef4444']];
    const WIND_SCALE = [[0, '#10b981'], [0.3, '#f59e0b'], [0.6, '#ef4444'], [1, '#dc2626']];
    const PERIOD_SCALE = [[0, '#ef4444'], [0.3, '#f59e0b'], [0.6, '#10b981'], [1, '#1ac0c6']];
    const NO_DATA = '#475569';
    // Esri Canvas tiles: keyless. CARTO basemaps began returning an
    // "API KEY REQUIRED" tile in 2026-09.
    const TILE_ATTR = 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> &mdash; Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
    const TILE_DARK = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    const TILE_DARK_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
    const VIEW_KEY = 'peaksurf_mx_view';
    const VAR_KEY = 'peaksurf_mx_var';

    // Coastal zones for the quick-jump chips and search: the free-text
    // regions of the spot config grouped the way surfers talk about the
    // coast. A region missing here becomes its own chip, so a new spot
    // never disappears from the navigation.
    const ZONES = [
        { id: 'bzh', fr: 'Bretagne & Manche', en: 'Brittany & Channel', regions: ['Nord-Pas-de-Calais', 'Normandie', 'Ille-et-Vilaine', 'Cotes-d-Armor', 'Finistere', 'Morbihan', 'Bretagne'] },
        { id: 'vendee', fr: 'Vendée & Charente', en: 'Vendée & Charente', regions: ['Loire-Atlantique', 'Vendee', 'Charente-Maritime'] },
        { id: 'landes', fr: 'Gironde & Landes', en: 'Gironde & Landes', regions: ['Gironde', 'Landes'] },
        { id: 'basque', fr: 'Côte basque', en: 'Basque coast', regions: ['Pays Basque', 'Basque Country'] },
        { id: 'cantabria', fr: 'Cantabrie & Asturies', en: 'Cantabria & Asturias', regions: ['Cantabria', 'Asturias'] },
        { id: 'galicia', fr: 'Galice', en: 'Galicia', regions: ['Galicia'] },
        { id: 'portugal', fr: 'Portugal', en: 'Portugal', regions: ['Minho', 'Porto', 'Nazare', 'Peniche', 'Ericeira', 'Sintra', 'Cascais', 'Lisboa'] },
        { id: 'algarve', fr: 'Algarve', en: 'Algarve', regions: ['Algarve'] },
        { id: 'morocco', fr: 'Maroc', en: 'Morocco', regions: ['Morocco', 'Morocco (South)'] },
        { id: 'andalucia', fr: 'Andalousie', en: 'Andalusia', regions: ['Andalousie'] },
        { id: 'valencia', fr: 'Valence & Murcie', en: 'Valencia & Murcia', regions: ['Valence', 'Murcie'] },
        { id: 'baleares', fr: 'Baléares', en: 'Balearics', regions: ['Baleares'] },
        { id: 'catalonia', fr: 'Catalogne', en: 'Catalonia', regions: ['Catalogne'] },
        { id: 'provence', fr: 'Languedoc & Provence', en: 'Languedoc & Provence', regions: ['Languedoc', 'Mediterranee'] },
        { id: 'azur', fr: 'Côte d’Azur', en: 'French Riviera', regions: ["Cote d'Azur"] },
        { id: 'corse', fr: 'Corse', en: 'Corsica', regions: ['Corse'] },
        { id: 'uk', fr: 'Cornouailles & Galles', en: 'Cornwall & Wales', regions: ['Cornwall', 'Devon', 'Pembrokeshire', 'Gower'] },
        { id: 'ireland', fr: 'Irlande', en: 'Ireland', regions: ['Donegal', 'Sligo', 'Mayo', 'Clare', 'Kerry', 'Cork', 'Waterford', 'Antrim'] },
    ];
    const ZONE_OF_REGION = new Map(ZONES.flatMap(z => z.regions.map(r => [r, z.id])));

    function lerpColor(a, b, f) {
        const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
        const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
        const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * f));
        return '#' + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1);
    }
    function colorScale(val, min, max, stops) {
        if (val == null || isNaN(val)) return NO_DATA;
        const x = Math.max(0, Math.min(1, (val - min) / (max - min || 1)));
        for (let i = 1; i < stops.length; i++) {
            if (x <= stops[i][0]) return lerpColor(stops[i - 1][1], stops[i][1], (x - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
        }
        return stops[stops.length - 1][1];
    }
    function dirColor(deg) {
        if (deg == null || isNaN(deg)) return NO_DATA;
        return `hsl(${(360 - deg + 210) % 360}, 70%, 55%)`;
    }
    const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const shortName = n => { const s = String(n).split(',')[0].trim(); return s.length > 18 ? s.slice(0, 17) + '…' : s; };

    /* =============== 1. spots map =============== */
    let smap = null, sLayer = null, sIdx = 0, sVar = 'rating', sPlay = null, sAxis = [];
    let sel = null;                 // spot whose card is open
    let camOnly = false;                         // "Webcams" chip: only spots with a camera
    let listOpen = false, listFilter = null;   // listFilter: ids of a cluster too tight to split
    let clusters = [];              // {members, marker, el, latlng}
    let zones = [], zoneById = new Map(), activeZone = null;
    let inView = [];                // entries in the current view, best first
    let me = null, meMarker = null;
    let reducedMotion = false, renderQueued = false, wired = false, lastCard = null;

    function zoneIdOf(e) {
        // "Mediterranee" (the first French Med spots) runs to Fréjus: east of
        // Toulon it is the Riviera.
        if (e.region === 'Mediterranee' && e.lon > 6.3) return 'azur';
        return ZONE_OF_REGION.get(e.region) || 'r:' + (e.region || '?');
    }
    function zoneName(z) { return z.def ? z.def[getLang()] || z.def.fr : regionLabel(z.region); }
    function buildZones() {
        zones = []; zoneById = new Map();
        const order = new Map(ZONES.map((z, i) => [z.id, i]));
        for (const e of S.index.spots) {
            if (e.lat == null || e.lon == null) continue;
            const id = zoneIdOf(e);
            let z = zoneById.get(id);
            if (!z) {
                z = { id, def: ZONES.find(x => x.id === id) || null, region: e.region, entries: [], ord: order.has(id) ? order.get(id) : 1000 + zones.length };
                zoneById.set(id, z); zones.push(z);
            }
            z.entries.push(e);
        }
        zones.sort((a, b) => a.ord - b.ord);
        for (const z of zones) z.bounds = L.latLngBounds(z.entries.map(e => [e.lat, e.lon]));
    }

    function coarseAxis() {
        const idx = S.index;
        const first = idx.spots[0];
        const n = first ? coarseCount(idx, first) : 0;
        const every = (idx.coarse && idx.coarse.every) || 3;
        const cutoff = new Date(); cutoff.setMinutes(0, 0, 0);
        const out = [];
        for (let ci = 0; ci < n; ci++) {
            const ms = indexHourMs(idx, ci * every);
            if (ms + every * 3600000 > cutoff.getTime()) out.push({ ci, ms });
        }
        return out;
    }
    function nowIdx() {
        const now = Date.now();
        let best = Infinity, k = 0;
        sAxis.forEach((a, i) => { const d = Math.abs(a.ms - now); if (d < best) { best = d; k = i; } });
        return k;
    }
    function hourOf(entry, i = sIdx) { const a = sAxis[i]; return a ? coarseHour(S.index, entry, a.ci) : null; }
    /** Rating char straight from the index string (no object per call). */
    function ratingCharAt(entry, i) {
        const a = sAxis[i];
        if (!a || !entry.r) return '-';
        const every = (S.index.coarse && S.index.coarse.every) || 3;
        return entry.r[a.ci * every] || '-';
    }
    const RANK = { G: 3, F: 2, P: 1, '-': 0 };
    function quality(entry, i = sIdx) {
        const h = hourOf(entry, i);
        return RANK[ratingCharAt(entry, i)] * 100 + (h && h.ml_wave_height_max != null ? Math.min(99, h.ml_wave_height_max * 10) : 0);
    }

    function markerProps(h, v) {
        if (!h) return { color: NO_DATA, label: '--' };
        switch (v) {
            case 'rating': { const k = ratingKey(h); return { color: RATING_COLORS[k], label: ratingLabel(k) }; }
            case 'wave_range': { const x = h.ml_wave_height_max; return { color: colorScale(x, 0, 3, WAVE_SCALE), label: x != null ? `${fmtRange(h.ml_wave_height_min, h.ml_wave_height_max)} m` : '--' }; }
            case 'wave_sets': { const x = h.ml_wave_height_sets != null ? h.ml_wave_height_sets : h.ml_wave_height_max; return { color: colorScale(x, 0, 3.5, WAVE_SCALE), label: x != null ? `${fmt(x)} m` : '--' }; }
            case 'surface': { const s = h.ml_surface; return { color: SURFACE_COLORS[s] || NO_DATA, label: s ? surfaceLabel(s) : '--' }; }
            case 'wind_gust': { const x = h.wind_gusts_kmh != null ? h.wind_gusts_kmh : h.wind_speed_kmh; return { color: colorScale(x, 0, 60, WIND_SCALE), label: x != null ? `${Math.round(x)} km/h` : '--' }; }
            case 'hs_offshore': { const x = h.wave_height_model; return { color: colorScale(x, 0, 4, WAVE_SCALE), label: x != null ? `Hs ${fmt(x)} m` : '--' }; }
            case 'wave_period': { const x = h.peak_period; return { color: colorScale(x, 4, 18, PERIOD_SCALE), label: x != null ? `${fmt(x, 0)} s` : '--' }; }
            case 'wind_speed': { const x = h.wind_speed_kmh; return { color: colorScale(x, 0, 50, WIND_SCALE), label: x != null ? `${Math.round(x)} km/h` : '--' }; }
            case 'wind_dir': { const x = h.wind_speed_kmh; return { color: colorScale(x, 0, 50, WIND_SCALE), label: `${compassLabel(h.wind_direction) || '--'} ${x != null ? Math.round(x) + ' km/h' : ''}`.trim() }; }
            case 'wave_dir': { const x = h.wave_height_model; return { color: dirColor(h.wave_direction), label: `${compassLabel(h.wave_direction) || '--'} ${x != null ? fmt(x) + ' m' : ''}`.trim() }; }
            default: return { color: NO_DATA, label: '--' };
        }
    }
    /** Pill content: short value + optional travel arrow. */
    function pillValue(h, v) {
        if (!h) return { txt: '–', arrow: null };
        const r = x => (x != null ? Math.round(x) : '–');
        switch (v) {
            case 'rating': case 'wave_sets': {
                const x = v === 'wave_sets' && h.ml_wave_height_sets != null ? h.ml_wave_height_sets : h.ml_wave_height_max;
                return { txt: x != null ? fmt(x) : '–', arrow: null };
            }
            case 'wave_range': return { txt: h.ml_wave_height_max != null ? fmtRange(h.ml_wave_height_min, h.ml_wave_height_max) : '–', arrow: null };
            case 'surface': return { txt: h.ml_surface ? surfaceLabel(h.ml_surface) : '–', arrow: null };
            case 'hs_offshore': return { txt: h.wave_height_model != null ? fmt(h.wave_height_model) : '–', arrow: null };
            case 'wave_period': return { txt: h.peak_period != null ? fmt(h.peak_period, 0) + 's' : '–', arrow: null };
            case 'wind_speed': case 'wind_dir': return { txt: r(h.wind_speed_kmh), arrow: h.wind_direction };
            case 'wind_gust': return { txt: r(h.wind_gusts_kmh != null ? h.wind_gusts_kmh : h.wind_speed_kmh), arrow: null };
            case 'wave_dir': return { txt: h.wave_height_model != null ? fmt(h.wave_height_model) : '–', arrow: h.wave_direction };
            default: return { txt: '–', arrow: null };
        }
    }
    const arrowHtml = (deg, color) => deg == null ? '' : `<i class="mx-arrow" style="--dir:${travelBearing(deg)}deg;color:${color}" aria-hidden="true"></i>`;

    /* ---------- clustering ---------- */
    function rankOf(e, favs) {
        return (e.id === sel ? 1e7 : 0) + (e.id === S.current ? 1e6 : 0) + (favs.has(e.id) ? 1e5 : 0) + quality(e);
    }
    function recluster() {
        if (!smap) return;
        const z = smap.getZoom();
        const names = z >= 10;
        const RX = z >= 13 ? 0 : names ? 84 : 52, RY = z >= 13 ? 0 : names ? 44 : 28;
        const favs = new Set(typeof getFavorites === 'function' ? getFavorites() : []);
        const list = S.index.spots.filter(e => e.lat != null && e.lon != null && (shown(e) || e.id === sel))
            .map(e => ({ e, p: smap.project([e.lat, e.lon], z), r: rankOf(e, favs) }))
            .sort((a, b) => b.r - a.r);
        const out = [];
        for (const it of list) {
            let host = null;
            if (RX && it.e.id !== sel) {
                for (const c of out) {
                    if (c.solo) continue;
                    if (Math.abs(c.p.x - it.p.x) < RX && Math.abs(c.p.y - it.p.y) < RY) { host = c; break; }
                }
            }
            if (host) host.members.push(it.e);
            else out.push({ p: it.p, members: [it.e], solo: it.e.id === sel });
        }
        sLayer.clearLayers();
        clusters = out.map(c => {
            const n = c.members.length;
            const latlng = n === 1 ? L.latLng(c.members[0].lat, c.members[0].lon)
                : L.latLng(c.members.reduce((s, e) => s + e.lat, 0) / n, c.members.reduce((s, e) => s + e.lon, 0) / n);
            const marker = L.marker(latlng, {
                icon: L.divIcon({ className: 'mx-mk', html: '', iconSize: [0, 0] }),
                keyboard: true, riseOnHover: true,
                zIndexOffset: c.solo ? 2000 : n === 1 ? 100 + Math.round(quality(c.members[0]) / 10) : 0,
            });
            const cl = { members: c.members, marker, latlng, names };
            marker.on('click', () => onClusterTap(cl));
            marker.addTo(sLayer);
            cl.el = marker.getElement();
            return cl;
        });
        paintMarkers();
    }
    function paintMarkers() {
        for (const c of clusters) {
            const el = c.el;
            if (!el) continue;
            if (c.members.length === 1) {
                const e = c.members[0], h = hourOf(e);
                const p = markerProps(h, sVar), v = pillValue(h, sVar);
                const isSel = e.id === sel, isCur = e.id === S.current;
                const name = isSel || c.names ? `<span class="mx-name">${escapeHtml(shortName(e.name))}</span>` : '';
                el.innerHTML = `<span class="mx-spot${isSel ? ' is-sel' : ''}${isCur ? ' is-cur' : ''}${h && h.is_day === 0 ? ' is-night' : ''}"><span class="mx-pill" style="--c:${p.color}">${v.arrow != null ? arrowHtml(v.arrow, p.color) : '<i class="mx-dot" aria-hidden="true"></i>'}<b>${escapeHtml(v.txt)}</b>${camGlyph(e, 'mx-pill-cam')}</span>${name}</span>`;
                const label = `${e.name}: ${p.label}${e.cam ? ' · ' + t(e.cam === 1 ? 'mx.camLive' : 'mx.camLink') : ''}`;
                el.setAttribute('aria-label', label);
                el.title = label;
            } else {
                const cols = c.members.map(e => ({ q: quality(e), c: markerProps(hourOf(e), sVar).color })).sort((a, b) => b.q - a.q);
                const step = 100 / cols.length;
                const ring = cols.map((x, i) => `${x.c} ${(i * step).toFixed(2)}% ${((i + 1) * step).toFixed(2)}%`).join(', ');
                const good = c.members.filter(e => ratingCharAt(e, sIdx) === 'G').length;
                el.innerHTML = `<span class="mx-clu${c.members.length > 9 ? ' is-big' : ''}" style="--ring:conic-gradient(${ring})"><b>${c.members.length}</b>${good ? `<i class="mx-clu-good">${good}</i>` : ''}</span>`;
                const label = t('mx.clusterAria', { n: c.members.length, g: good });
                el.setAttribute('aria-label', label);
                el.title = label;
            }
        }
    }
    function onClusterTap(c) {
        if (c.members.length === 1) { selectSpot(c.members[0].id, { fly: false }); return; }
        const b = L.latLngBounds(c.members.map(e => [e.lat, e.lon]));
        const target = smap.getBoundsZoom(b, false, L.point(80, 80));
        if (target - smap.getZoom() < 0.75 || smap.getZoom() >= smap.getMaxZoom() - 0.5) {
            // Too tight to split on screen: list them in the dock.
            listFilter = c.members.map(e => e.id);
            sel = null; listOpen = true;
            renderPanel();
            return;
        }
        flyToBounds(b, { maxZoom: Math.min(smap.getMaxZoom(), Math.max(target, smap.getZoom() + 1.5)) });
    }

    /* ---------- webcam glyph (index `cam`: 1 plays here, 2 link only) ---------- */
    const CAM_PATH = '<path d="M4 7.5h3l1.6-2.2h6.8L17 7.5h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/>';
    function camGlyph(e, cls) {
        if (!e || !e.cam) return '';
        const label = t(e.cam === 1 ? 'mx.camLive' : 'mx.camLink');
        return `<i class="${cls}${e.cam === 1 ? ' is-live' : ''}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><svg viewBox="0 0 24 24" aria-hidden="true">${CAM_PATH}</svg></i>`;
    }
    const shown = e => !camOnly || !!e.cam;

    /* ---------- camera helpers (overlays eat into the map) ---------- */
    function pads() {
        const stage = $('mx-stage').getBoundingClientRect();
        const top = $('mx-stage').querySelector('.mx-top').getBoundingClientRect();
        const dock = $('mx-dock').getBoundingClientRect();
        const lg = $('map-legend').getBoundingClientRect();
        const floating = stage.width > 760 && dock.width < stage.width * 0.6;
        return {
            tl: L.point(floating ? dock.right - stage.left + 16 : 24, top.bottom - stage.top + 14),
            br: L.point(76, floating ? 44 + lg.height : stage.bottom - dock.top + lg.height + 44),
        };
    }
    function flyToBounds(b, opts = {}) {
        const p = pads();
        smap.flyToBounds(b, { paddingTopLeft: p.tl, paddingBottomRight: p.br, maxZoom: opts.maxZoom || 11, duration: reducedMotion ? 0 : 0.9, animate: !reducedMotion });
    }
    function flyToPoint(latlng, zoom) {
        const p = pads(), size = smap.getSize();
        // centre of the free area between the overlays
        const cx = (p.tl.x + size.x - p.br.x) / 2, cy = (p.tl.y + size.y - p.br.y) / 2;
        const target = smap.project(latlng, zoom).subtract(L.point(cx, cy)).add(size.divideBy(2));
        smap.flyTo(smap.unproject(target, zoom), zoom, { duration: reducedMotion ? 0 : 0.8, animate: !reducedMotion });
    }
    function ensureVisible(latlng) {
        const p = pads();
        smap.panInside(latlng, { paddingTopLeft: p.tl, paddingBottomRight: p.br, animate: !reducedMotion });
    }

    /* ---------- selection ---------- */
    function selectSpot(id, { fly = true } = {}) {
        const e = S.index.byId[id];
        if (!e || e.lat == null) return;
        sel = id; listFilter = null;
        recluster();
        renderPanel();
        requestAnimationFrame(() => {
            const ll = L.latLng(e.lat, e.lon);
            if (fly) flyToPoint(ll, Math.max(smap.getZoom(), 10));
            else ensureVisible(ll);
        });
    }
    function closeCard() {
        sel = null;
        recluster();
        renderPanel();
    }
    function stepSel(d) {
        const ids = (listFilter ? inView.filter(e => listFilter.includes(e.id)) : inView).map(e => e.id);
        if (!ids.length) return;
        let i = ids.indexOf(sel);
        i = i < 0 ? 0 : (i + d + ids.length) % ids.length;
        const keep = listFilter;
        selectSpot(ids[i]);
        listFilter = keep;
    }

    /* ---------- dock panel: list or card ---------- */
    function computeInView() {
        const b = smap.getBounds().pad(-0.02);
        inView = S.index.spots.filter(e => e.lat != null && shown(e) && b.contains([e.lat, e.lon]))
            .map(e => ({ e, q: quality(e) })).sort((a, b) => b.q - a.q).map(x => x.e);
    }
    function distLabel(e) {
        if (!me) return '';
        const km = haversineKm(me.lat, me.lon, e.lat, e.lon);
        return ' · ' + t('mx.kmAway', { km: km < 10 ? fmt(km, 1) : fmt(km, 0) });
    }
    function badge(h) {
        const k = h ? ratingKey(h) : 'Flat';
        return `<span class="mx-badge r-${k.toLowerCase()}">${escapeHtml(ratingLabel(k))}</span>`;
    }
    function rowHtml(e) {
        const h = hourOf(e), p = markerProps(h, sVar);
        const w = h && h.ml_wave_height_max != null ? `${fmtRange(h.ml_wave_height_min, h.ml_wave_height_max)} m` : '--';
        const extra = sVar === 'rating' || sVar === 'wave_range' ? (h && h.ml_surface ? surfaceLabel(h.ml_surface) : '') : p.label;
        return `<button type="button" class="mx-row" data-mx-pick="${escapeHtml(e.id)}">
            <span class="mx-row-dot" style="background:${p.color}"></span>
            <span class="mx-row-main"><strong>${escapeHtml(e.name)}${camGlyph(e, 'mx-row-cam')}</strong><span>${escapeHtml(regionLabel(e.region))}${escapeHtml(distLabel(e))}</span></span>
            <span class="mx-row-val"><b>${escapeHtml(w)}</b><span>${escapeHtml(extra)}</span></span>
            ${badge(h)}
        </button>`;
    }
    function cardHtml(e) {
        const h = hourOf(e);
        const a = sAxis[sIdx];
        const fav = typeof getFavorites === 'function' && getFavorites().includes(e.id);
        const eff = h && h.wind_direction != null ? getWindEffect(h, { shore_normal: e.sn }).key : null;
        const waves = h && h.ml_wave_height_max != null ? `${fmtRange(h.ml_wave_height_min, h.ml_wave_height_max)}<small>m</small>` : '--';
        const sets = h && h.ml_wave_height_sets != null ? `<em>${escapeHtml(t('mx.sets'))} ${escapeHtml(fmt(h.ml_wave_height_sets))} m</em>` : '';
        const wind = h && h.wind_speed_kmh != null ? `${h.wind_direction != null ? arrowHtml(h.wind_direction, eff ? windEffectColor(eff) : '#cbd5e1') : ''}${Math.round(h.wind_speed_kmh)}<small>km/h</small>` : '--';
        const swell = h && h.wave_height_model != null ? `${fmt(h.wave_height_model)}<small>m</small>${h.peak_period != null ? ` · ${fmt(h.peak_period, 0)}<small>s</small>` : ''}` : '--';
        const bars = [];
        const upcoming = sAxis.slice(sIdx, sIdx + 12);
        const maxW = Math.max(0.5, ...upcoming.map(x => (coarseHour(S.index, e, x.ci).ml_wave_height_max || 0)));
        upcoming.forEach((x, k) => {
            const hh = coarseHour(S.index, e, x.ci);
            const key = ratingKey(hh), w = hh.ml_wave_height_max || 0;
            const pz = zonedParts(x.ms, e.tz);
            bars.push(`<button type="button" class="mx-hbar${k === 0 ? ' is-on' : ''}${hh.is_day === 0 ? ' is-night' : ''}" data-mx-step="${sIdx + k}" aria-label="${escapeHtml(fmtInstant(x.ms, e.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}: ${escapeHtml(ratingLabel(key))}, ${escapeHtml(w ? fmt(w) + ' m' : '--')}">
                <span class="mx-hbar-v">${w ? escapeHtml(fmt(w)) : '–'}</span>
                <span class="mx-hbar-b" style="height:${Math.max(5, Math.round(w / maxW * 30))}px;background:${RATING_COLORS[key]}"></span>
                <span class="mx-hbar-t">${pz.hour < 3 ? escapeHtml(fmtInstant(x.ms, e.tz, { weekday: 'short' })) : k % 2 ? '' : escapeHtml(hourLabel(pz.hour))}</span>
            </button>`);
        });
        const ids = (listFilter ? inView.filter(x => listFilter.includes(x.id)) : inView);
        const pos = ids.findIndex(x => x.id === e.id);
        const fresh = e.id !== lastCard;
        lastCard = e.id;
        return `<div class="mx-card${fresh ? ' is-new' : ''}" data-id="${escapeHtml(e.id)}">
            <div class="mx-card-head">
                ${badge(h)}
                <div class="mx-card-title"><strong>${escapeHtml(e.name)}${camGlyph(e, 'mx-row-cam')}</strong><span>${escapeHtml(regionLabel(e.region))}${escapeHtml(distLabel(e))}${a ? ' · ' + escapeHtml(fmtInstant(a.ms, e.tz, { weekday: 'short', hour: '2-digit', minute: '2-digit' })) : ''}</span></div>
                <button type="button" class="mx-ibtn${fav ? ' is-fav' : ''}" data-mx-fav aria-pressed="${fav}" aria-label="${escapeHtml(t(fav ? 'fav.remove' : 'fav.add'))}">${fav ? '&#9733;' : '&#9734;'}</button>
                <button type="button" class="mx-ibtn" data-mx-close aria-label="${escapeHtml(t('common.close'))}">&times;</button>
            </div>
            <div class="mx-stats">
                <div><span>${escapeHtml(t('mx.statWaves'))}</span><b>${waves}</b>${sets}</div>
                <div><span>${escapeHtml(t('mx.statSurface'))}</span><b class="sf-${(h && h.ml_surface || '').toLowerCase()}">${escapeHtml(h && h.ml_surface ? surfaceLabel(h.ml_surface) : '--')}</b></div>
                <div><span>${escapeHtml(t('mx.statWind'))}</span><b>${wind}</b>${eff ? `<em style="color:${windEffectColor(eff)}">${escapeHtml(t('wind.' + eff))}</em>` : ''}</div>
                <div><span>${escapeHtml(t('mx.statSwell'))}</span><b>${swell}</b>${h && h.wave_direction != null ? `<em>${arrowHtml(h.wave_direction, '#7dd3fc')}${escapeHtml(compassLabel(h.wave_direction))}</em>` : ''}</div>
            </div>
            <div class="mx-hours" role="group" aria-label="${escapeHtml(t('map.next36h'))}">${bars.join('')}</div>
            <div class="mx-card-actions">
                <button type="button" class="mx-ibtn" data-mx-step-sel="-1" aria-label="${escapeHtml(t('mx.prevSpot'))}"${ids.length < 2 ? ' disabled' : ''}>&#8249;</button>
                <button type="button" class="mx-cta" data-open-spot="${escapeHtml(e.id)}" data-time="${escapeHtml(h ? h.time : '')}">${escapeHtml(t('map.viewForecast'))}<span aria-hidden="true">&rarr;</span></button>
                <button type="button" class="mx-ibtn" data-mx-step-sel="1" aria-label="${escapeHtml(t('mx.nextSpot'))}"${ids.length < 2 ? ' disabled' : ''}>&#8250;</button>
            </div>
            ${e.cam ? `<button type="button" class="mx-camcta${e.cam === 1 ? ' is-live' : ''}" data-open-spot="${escapeHtml(e.id)}" data-cam="1"><svg viewBox="0 0 24 24" aria-hidden="true">${CAM_PATH}</svg><span>${escapeHtml(t(e.cam === 1 ? 'mx.watchCam' : 'mx.openCam'))}</span>${e.cam === 1 ? `<i>${escapeHtml(t('cam.badgeLive'))}</i>` : ''}</button>` : ''}
            ${ids.length > 1 && pos >= 0 ? `<div class="mx-card-pos">${pos + 1} / ${ids.length} · ${escapeHtml(t('mx.swipeHint'))}</div>` : ''}
        </div>`;
    }
    function renderPanel() {
        const panel = $('mx-panel');
        if (!panel || !smap) return;
        if (sel && S.index.byId[sel]) {
            panel.innerHTML = cardHtml(S.index.byId[sel]);
            panel.dataset.mode = 'card';
        } else {
            sel = null; lastCard = null;
            const list = listFilter ? inView.filter(e => listFilter.includes(e.id)) : inView;
            const good = list.filter(e => ratingCharAt(e, sIdx) === 'G').length;
            const fair = list.filter(e => ratingCharAt(e, sIdx) === 'F').length;
            const head = list.length
                ? `<button type="button" class="mx-sum" data-mx-list aria-expanded="${listOpen}">
                       <span class="mx-sum-txt"><strong>${escapeHtml(t(listFilter ? 'mx.sumCluster' : 'mx.sumView', { n: list.length }))}</strong>
                       <span class="mx-sum-chips">${good ? `<i class="r-good">${good} ${escapeHtml(ratingLabel('Good'))}</i>` : ''}${fair ? `<i class="r-fair">${fair} ${escapeHtml(ratingLabel('Fair'))}</i>` : ''}${!good && !fair ? `<i>${escapeHtml(t('mx.nothingGood'))}</i>` : ''}</span></span>
                       <span class="mx-sum-cta">${escapeHtml(t(listOpen ? 'mx.hideList' : 'mx.showList'))}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></span>
                   </button>`
                : `<div class="mx-sum is-empty">${escapeHtml(t('mx.noneInView'))}</div>`;
            panel.innerHTML = head + (listOpen && list.length ? `<div class="mx-list">${list.slice(0, 80).map(rowHtml).join('')}</div>` : '');
            panel.dataset.mode = listOpen ? 'list' : 'sum';
        }
        layoutOverlays();
    }

    /* ---------- zone chips & search ---------- */
    function renderZones() {
        const box = $('mx-zones');
        if (!box) return;
        const favIds = typeof getFavorites === 'function' ? getFavorites().filter(id => S.index.byId[id]) : [];
        const chip = (id, label, extra, icon) => `<button type="button" class="mx-chip${activeZone === id ? ' is-on' : ''}" data-mx-zone="${escapeHtml(id)}" aria-pressed="${activeZone === id}">${icon || ''}<span>${escapeHtml(label)}</span>${extra || ''}</button>`;
        const goodIn = list => list.filter(e => ratingCharAt(e, sIdx) === 'G').length;
        let html = chip('@near', t('mx.nearMe'), '', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5L3.5 10.6l7.1 2.8 2.8 7.1z"/></svg>');
        if (favIds.length) {
            const g = goodIn(favIds.map(id => S.index.byId[id]));
            html += chip('@fav', t('mx.favourites'), g ? `<i class="mx-chip-n">${g}</i>` : '', '<span class="mx-chip-star" aria-hidden="true">&#9733;</span>');
        }
        const nCam = S.index.spots.filter(e => e.cam && e.lat != null).length;
        if (nCam) html += `<button type="button" class="mx-chip mx-chip-cam${camOnly ? ' is-on' : ''}" data-mx-zone="@cam" aria-pressed="${camOnly}"><svg viewBox="0 0 24 24" aria-hidden="true">${CAM_PATH}</svg><span>${escapeHtml(t('mx.webcams'))}</span><i class="mx-chip-c">${nCam}</i></button>`;
        for (const z of zones) {
            const g = goodIn(z.entries);
            html += chip(z.id, zoneName(z), g ? `<i class="mx-chip-n" title="${escapeHtml(t('mx.goodCount', { n: g }))}">${g}</i>` : '');
        }
        box.innerHTML = html;
    }
    function goZone(id) {
        activeZone = id;
        if (id === '@near') { activeZone = null; locate(); renderZones(); return; }
        if (id === '@cam') { activeZone = null; toggleCamOnly(); return; }
        let list;
        if (id === '@fav') list = getFavorites().map(x => S.index.byId[x]).filter(e => e && e.lat != null);
        else list = (zoneById.get(id) || {}).entries || [];
        if (!list.length) return;
        sel = null; listFilter = null;
        flyToBounds(L.latLngBounds(list.map(e => [e.lat, e.lon])), { maxZoom: 10.5 });
        renderZones();
        const el = $('mx-zones').querySelector(`[data-mx-zone="${CSS.escape(id)}"]`);
        if (el) el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    function toggleCamOnly() {
        camOnly = !camOnly;
        if (camOnly && sel && !(S.index.byId[sel] || {}).cam) sel = null;
        listFilter = null;
        computeInView();
        recluster();
        renderZones();
        renderHist();
        renderTime();
        renderPanel();
        // Nothing with a camera on screen: frame every camera instead.
        if (camOnly && !inView.length) {
            const cams = S.index.spots.filter(e => e.cam && e.lat != null);
            if (cams.length) flyToBounds(L.latLngBounds(cams.map(e => [e.lat, e.lon])), { maxZoom: 9 });
        }
    }
    function searchResults(q) {
        const nq = norm(q.trim());
        const out = [];
        if (!nq) {
            const favs = getFavorites().map(id => S.index.byId[id]).filter(Boolean).slice(0, 6);
            favs.forEach(e => out.push({ kind: 'spot', e }));
            return out;
        }
        for (const z of zones) if (norm(zoneName(z)).includes(nq) || z.entries.some(e => norm(e.region) === nq)) out.push({ kind: 'zone', z });
        const spots = S.index.spots.filter(e => e.lat != null && (norm(e.name).includes(nq) || e.id.includes(nq) || norm(e.region).includes(nq) || norm(regionLabel(e.region)).includes(nq)))
            .map(e => ({ e, s: norm(e.name).startsWith(nq) ? 0 : norm(e.name).includes(nq) ? 1 : 2 }))
            .sort((a, b) => a.s - b.s || a.e.name.localeCompare(b.e.name));
        spots.slice(0, 12).forEach(x => out.push({ kind: 'spot', e: x.e }));
        return out.slice(0, 14);
    }
    function renderResults() {
        const input = $('mx-search'), box = $('mx-results');
        const q = input.value;
        $('mx-search-clear').hidden = !q;
        if (document.activeElement !== input && !q) { box.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
        const res = searchResults(q);
        if (!res.length) {
            box.innerHTML = q.trim() ? `<div class="mx-res-empty">${escapeHtml(t('nav.noResults'))}</div>` : '';
        } else {
            box.innerHTML = (q.trim() ? '' : `<div class="mx-res-head">${escapeHtml(t('mx.favourites'))}</div>`) + res.map((r, i) => {
                if (r.kind === 'zone') {
                    const g = r.z.entries.filter(e => ratingCharAt(e, sIdx) === 'G').length;
                    return `<button type="button" role="option" id="mx-opt-${i}" class="mx-res" data-mx-zone="${escapeHtml(r.z.id)}"><span class="mx-res-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><polygon points="1.5 6 1.5 21.5 8 18 16 21.5 22.5 18 22.5 2.5 16 6 8 2.5 1.5 6"/></svg></span><span class="mx-res-main"><strong>${escapeHtml(zoneName(r.z))}</strong><span>${escapeHtml(t('mx.zoneSpots', { n: r.z.entries.length }))}${g ? ' · ' + escapeHtml(t('mx.goodCount', { n: g })) : ''}</span></span></button>`;
                }
                const h = hourOf(r.e), k = h ? ratingKey(h) : 'Flat';
                return `<button type="button" role="option" id="mx-opt-${i}" class="mx-res" data-mx-pick="${escapeHtml(r.e.id)}"><span class="mx-row-dot" style="background:${RATING_COLORS[k]}"></span><span class="mx-res-main"><strong>${escapeHtml(r.e.name)}${camGlyph(r.e, 'mx-row-cam')}</strong><span>${escapeHtml(regionLabel(r.e.region) || '')}${escapeHtml(distLabel(r.e))}</span></span>${badge(h)}</button>`;
            }).join('');
        }
        box.hidden = !box.innerHTML;
        input.setAttribute('aria-expanded', String(!box.hidden));
    }
    function endSearch() {
        const input = $('mx-search');
        input.value = '';
        input.blur();
        $('mx-results').hidden = true;
        $('mx-search-clear').hidden = true;
        input.setAttribute('aria-expanded', 'false');
    }

    /* ---------- locate me ---------- */
    let toastTimer = 0;
    function toast(msg) {
        const el = $('mx-toast');
        el.textContent = msg;
        el.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
    }
    function locate() {
        const btn = $('mx-ctl').querySelector('[data-mx="locate"]');
        if (!navigator.geolocation) { toast(t('mx.geoFail')); return; }
        btn.classList.add('is-busy');
        navigator.geolocation.getCurrentPosition(pos => {
            btn.classList.remove('is-busy');
            btn.classList.add('is-on');
            me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
            const ll = L.latLng(me.lat, me.lon);
            if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: 'mx-me', html: '<span></span>', iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 3000 }).addTo(smap);
            else meMarker.setLatLng(ll);
            const near = S.index.spots.filter(e => e.lat != null).map(e => ({ e, d: haversineKm(me.lat, me.lon, e.lat, e.lon) })).sort((a, b) => a.d - b.d);
            const close = near.filter(x => x.d < 60).slice(0, 12);
            const pick = close.length >= 2 ? close : near.slice(0, 3);
            sel = null; listFilter = null; activeZone = null;
            flyToBounds(L.latLngBounds([ll, ...pick.map(x => [x.e.lat, x.e.lon])]), { maxZoom: 11 });
            if (near.length && near[0].d > 150) toast(t('mx.farAway', { km: fmt(near[0].d, 0) }));
            renderZones();
        }, err => {
            btn.classList.remove('is-busy');
            toast(t(err && err.code === 1 ? 'mx.geoDenied' : 'mx.geoFail'));
        }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 });
    }

    /* ---------- time ---------- */
    function renderTime() {
        const a = sAxis[sIdx];
        const el = $('map-time-display');
        const txt = a ? fmtInstant(a.ms, undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '--';
        el.textContent = txt;
        const slider = $('map-time-slider');
        slider.value = String(sIdx);
        slider.setAttribute('aria-valuetext', txt);
        $('mx-now').hidden = sIdx === nowIdx();
        const n = inView.length;
        const g = inView.filter(e => ratingCharAt(e, sIdx) === 'G').length;
        $('mx-best').textContent = n ? t('mx.goodShort', { g, n }) : '';
    }
    /** Strip above the slider: share of spots in view rated Good (teal) /
        Fair (amber) at every step — where the good windows are. */
    function renderHist() {
        const box = $('mx-hist'), days = $('mx-days');
        if (!box) return;
        const pool = inView.length ? inView : S.index.spots;
        const n = Math.max(1, pool.length), N = sAxis.length;
        let html = '';
        for (let i = 0; i < N; i++) {
            let g = 0, f = 0;
            for (const e of pool) { const c = ratingCharAt(e, i); if (c === 'G') g++; else if (c === 'F') f++; }
            const gh = Math.round(g / n * 100), fh = Math.round(f / n * 100);
            html += `<span style="--g:${gh}%;--f:${fh}%"></span>`;
        }
        box.innerHTML = html;
        box.style.setProperty('--n', N);
        let dh = '', last = '';
        sAxis.forEach((a, i) => {
            const d = fmtInstant(a.ms, undefined, { weekday: 'short' });
            if (d !== last) {
                dh += `<span class="mx-day${last ? '' : ' is-first'}" style="left:${(i / Math.max(1, N) * 100).toFixed(2)}%">${escapeHtml(d)}</span>`;
                last = d;
            }
        });
        days.innerHTML = dh;
    }
    function setStep(i) {
        sIdx = clamp(i, 0, Math.max(0, sAxis.length - 1));
        scheduleRender();
    }
    function scheduleRender() {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => {
            renderQueued = false;
            renderTime();
            paintMarkers();
            renderPanel();
            renderZones();
            if (!$('mx-results').hidden) renderResults();
        });
    }
    function stopSpotsPlay() {
        if (sPlay) clearInterval(sPlay);
        sPlay = null;
        const b = $('map-play');
        if (!b) return;
        b.classList.remove('is-on');
        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
        b.setAttribute('aria-pressed', 'false');
        b.setAttribute('aria-label', t('map.play'));
    }
    function toggleSpotsPlay() {
        if (sPlay) { stopSpotsPlay(); return; }
        const b = $('map-play');
        b.classList.add('is-on');
        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
        b.setAttribute('aria-pressed', 'true');
        b.setAttribute('aria-label', t('map.pause'));
        sPlay = setInterval(() => setStep((sIdx + 1) % Math.max(1, sAxis.length)), 650);
    }

    /* ---------- legend & overlay layout ---------- */
    function renderLegend() {
        const legend = $('map-legend');
        const dots = rows => rows.map(([c, l]) => `<span class="mx-lg"><i style="background:${c}"></i>${escapeHtml(l)}</span>`).join('');
        if (sVar === 'rating') {
            legend.innerHTML = dots([[RATING_COLORS.Good, ratingLabel('Good')], [RATING_COLORS.Fair, ratingLabel('Fair')], [RATING_COLORS.Poor, ratingLabel('Poor')]]) + `<span class="mx-lg-note"><span class="mx-lg-pill">${escapeHtml(fmt(1.2))}</span>${escapeHtml(t('mx.pillWaves'))}</span>`;
        } else if (sVar === 'surface') {
            legend.innerHTML = dots([[SURFACE_COLORS.Clean, surfaceLabel('Clean')], [SURFACE_COLORS.Textured, surfaceLabel('Textured')], [SURFACE_COLORS.Messy, surfaceLabel('Messy')]]);
        } else if (sVar === 'wave_dir') {
            legend.innerHTML = `<span class="mx-lg-note">${escapeHtml(t('mx.arrowTravel'))}</span>`;
        } else {
            const cfg = { wave_range: [WAVE_SCALE, 0, 3, 'm'], wave_sets: [WAVE_SCALE, 0, 3.5, 'm'], wave_period: [PERIOD_SCALE, 4, 18, 's'], wind_speed: [WIND_SCALE, 0, 50, 'km/h'], wind_dir: [WIND_SCALE, 0, 50, 'km/h'], wind_gust: [WIND_SCALE, 0, 60, 'km/h'], hs_offshore: [WAVE_SCALE, 0, 4, 'm'] }[sVar] || [WAVE_SCALE, 0, 3, ''];
            legend.innerHTML = `<span class="mx-lg-scale"><span>${escapeHtml(fmt(cfg[1], 0))}</span><i style="background:linear-gradient(90deg, ${cfg[0].map(s => `${s[1]} ${s[0] * 100}%`).join(', ')})"></i><span>${escapeHtml(fmt(cfg[2], cfg[2] % 1 ? 1 : 0))} ${escapeHtml(cfg[3])}</span></span>` + (sVar === 'wind_dir' ? `<span class="mx-lg-note">${escapeHtml(t('mx.arrowTravel'))}</span>` : '');
        }
    }
    function layoutOverlays() {
        const stage = $('mx-stage');
        if (!stage) return;
        const dock = $('mx-dock').getBoundingClientRect(), st = stage.getBoundingClientRect();
        const wide = st.width > 760 && dock.width < st.width * 0.6;
        stage.style.setProperty('--dock-h', (wide ? 0 : Math.round(st.bottom - dock.top)) + 'px');
    }

    /* ---------- wiring ---------- */
    function setVar(v) {
        sVar = v;
        storeSet(VAR_KEY, v);
        document.querySelectorAll('#mx-vars [data-var]').forEach(b => {
            const on = b.dataset.var === v;
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
        });
        renderLegend();
        paintMarkers();
        renderPanel();
    }
    function saveView() {
        if (!smap) return;
        const c = smap.getCenter();
        try { sessionStorage.setItem(VIEW_KEY, JSON.stringify([c.lat, c.lng, smap.getZoom()])); } catch (e) { /* private mode */ }
    }
    function savedView() {
        try { const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) || 'null'); return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v : null; } catch (e) { return null; }
    }
    function wire() {
        if (wired) return;
        wired = true;
        const stage = $('mx-stage');
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        reducedMotion = mq.matches;
        if (mq.addEventListener) mq.addEventListener('change', () => { reducedMotion = mq.matches; });
        // Overlays must not leak gestures to the map underneath.
        stage.querySelectorAll('.mx-top, .mx-ctl, .mx-dock, .mx-legend').forEach(el => { L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el); });

        $('mx-vars').addEventListener('click', e => { const b = e.target.closest('[data-var]'); if (b) setVar(b.dataset.var); });
        $('mx-vars').addEventListener('keydown', e => {
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            const bs = [...$('mx-vars').querySelectorAll('[data-var]')];
            const i = bs.findIndex(b => b.dataset.var === sVar);
            const n = bs[(i + (e.key === 'ArrowRight' ? 1 : -1) + bs.length) % bs.length];
            e.preventDefault(); setVar(n.dataset.var); n.focus();
            n.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        });
        $('map-time-slider').addEventListener('input', e => { stopSpotsPlay(); setStep(Number(e.target.value) || 0); });
        $('map-play').addEventListener('click', toggleSpotsPlay);
        $('mx-now').addEventListener('click', () => { stopSpotsPlay(); setStep(nowIdx()); });
        $('mx-ctl').addEventListener('click', e => {
            const b = e.target.closest('[data-mx]');
            if (!b) return;
            const k = b.dataset.mx;
            if (k === 'zin') smap.zoomIn(1);
            else if (k === 'zout') smap.zoomOut(1);
            else if (k === 'locate') locate();
            else if (k === 'all') { sel = null; listFilter = null; activeZone = null; flyToBounds(L.latLngBounds(S.index.spots.filter(x => x.lat != null).map(x => [x.lat, x.lon])), { maxZoom: 7 }); renderZones(); }
        });
        $('mx-zones').addEventListener('click', e => { const b = e.target.closest('[data-mx-zone]'); if (b) goZone(b.dataset.mxZone); });

        const input = $('mx-search');
        input.addEventListener('input', renderResults);
        input.addEventListener('focus', () => { stage.classList.add('is-searching'); renderResults(); });
        input.addEventListener('blur', () => setTimeout(() => { stage.classList.remove('is-searching'); if (!input.value) { $('mx-results').hidden = true; input.setAttribute('aria-expanded', 'false'); } }, 180));
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter') { const f = $('mx-results').querySelector('.mx-res'); if (f) { e.preventDefault(); f.click(); } }
            if (e.key === 'Escape') endSearch();
        });
        $('mx-search-clear').addEventListener('click', () => { input.value = ''; renderResults(); input.focus(); });
        $('mx-results').addEventListener('mousedown', e => e.preventDefault());   // keep focus until click
        $('mx-results').addEventListener('click', e => {
            const z = e.target.closest('[data-mx-zone]'), p = e.target.closest('[data-mx-pick]');
            if (z) { endSearch(); goZone(z.dataset.mxZone); }
            else if (p) { endSearch(); selectSpot(p.dataset.mxPick); }
        });

        const panel = $('mx-panel');
        panel.addEventListener('click', e => {
            const t0 = e.target;
            const open = t0.closest('[data-open-spot]');
            if (open) {
                stopSpotsPlay();
                switchView('forecast');
                const toCam = open.dataset.cam === '1';
                const ready = openSpot(open.dataset.openSpot, { focusTime: open.dataset.time || null });
                window.scrollTo({ top: 0, behavior: 'auto' });
                if (toCam) Promise.resolve(ready).then(() => {
                    const sec = $('live-camera-section');
                    if (sec && !sec.hidden) sec.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
                });
                return;
            }
            if (t0.closest('[data-mx-close]')) { closeCard(); return; }
            if (t0.closest('[data-mx-fav]')) { toggleFavorite(sel); renderPanel(); renderZones(); return; }
            const st = t0.closest('[data-mx-step-sel]');
            if (st) { stepSel(Number(st.dataset.mxStepSel)); return; }
            const hb = t0.closest('[data-mx-step]');
            if (hb) { stopSpotsPlay(); setStep(Number(hb.dataset.mxStep)); return; }
            const pick = t0.closest('[data-mx-pick]');
            if (pick) { selectSpot(pick.dataset.mxPick); return; }
            if (t0.closest('[data-mx-list]')) { listOpen = !listOpen; if (!listOpen) listFilter = null; renderPanel(); }
        });
        // Swipe the card left / right to walk through the spots in view.
        let sx = null, sy = null;
        panel.addEventListener('touchstart', e => { if (panel.dataset.mode !== 'card' || e.touches.length !== 1) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
        panel.addEventListener('touchend', e => {
            if (sx == null) return;
            const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
            sx = null;
            if (e.target.closest('.mx-hours')) return;
            if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepSel(dx < 0 ? 1 : -1);
            else if (dy > 70 && Math.abs(dy) > Math.abs(dx) * 1.5) closeCard();
        }, { passive: true });
        document.addEventListener('keydown', e => {
            if ($('spots-map-view').hidden || e.target.closest('input, select, textarea')) return;
            if (e.key === 'Escape' && sel) closeCard();
        });
        if ('ResizeObserver' in window) new ResizeObserver(layoutOverlays).observe($('mx-dock'));
        window.addEventListener('resize', () => { if (smap && !$('spots-map-view').hidden) { smap.invalidateSize(); layoutOverlays(); } });
    }

    function buildSpots() {
        sAxis = coarseAxis();
        sIdx = nowIdx();
        const slider = $('map-time-slider');
        slider.max = String(Math.max(0, sAxis.length - 1));
        buildZones();
        if (sel && !S.index.byId[sel]) sel = null;
        computeInView();
        recluster();
        renderZones();
        renderLegend();
        renderHist();
        renderTime();
        renderPanel();
    }
    /** Wide screens: bring the whole map under the sticky header (phones
        show it full screen anyway). */
    function scrollIntoPlace() {
        const tabs = document.querySelector('.primary-view-tabs');
        const header = document.querySelector('.header');
        const card = document.querySelector('.spots-map-card');
        if (!tabs || !card || window.matchMedia('(max-width: 760px)').matches) return;
        if (card.getBoundingClientRect().bottom <= window.innerHeight) return;
        const top = tabs.getBoundingClientRect().top - (header ? header.getBoundingClientRect().height : 0) - 8;
        if (top > 20) window.scrollTo({ top: window.scrollY + top, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    function initialView() {
        const v = savedView();
        if (v) { smap.setView([v[0], v[1]], v[2], { animate: false }); return; }
        const cur = currentEntry();
        const z = cur && zoneById.get(zoneIdOf(cur));
        if (z) {
            const p = pads();
            smap.fitBounds(z.bounds, { paddingTopLeft: p.tl, paddingBottomRight: p.br, maxZoom: 10, animate: false });
        } else smap.setView([44.5, -2.5], 5, { animate: false });
    }
    function showSpots(opts = {}) {
        if (!S.index) return;
        if (!smap) {
            wire();
            const saved = storeGet(VAR_KEY);
            if (saved && document.querySelector(`#mx-vars [data-var="${saved}"]`)) sVar = saved;
            smap = L.map('conditions-map', {
                zoomControl: false, attributionControl: true, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90,
                minZoom: 3, maxZoom: 14, worldCopyJump: true, tapTolerance: 18,
            });
            smap.attributionControl.setPrefix(false);
            L.tileLayer(TILE_DARK, { attribution: `${TILE_ATTR} · <a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>`, maxZoom: 16, maxNativeZoom: 16, minZoom: 3, className: 'mx-tiles' }).addTo(smap);
            smap.createPane('mxLabels').style.zIndex = 390;
            smap.getPane('mxLabels').style.pointerEvents = 'none';
            L.tileLayer(TILE_DARK_LABELS, { pane: 'mxLabels', maxZoom: 16, maxNativeZoom: 16, minZoom: 3, className: 'mx-labels' }).addTo(smap);
            sLayer = L.layerGroup().addTo(smap);
            const attrib = $('conditions-map').querySelector('.leaflet-control-attribution');
            if (attrib) attrib.addEventListener('click', e => { if (!e.target.closest('a')) attrib.classList.toggle('is-open'); });
            smap.setView([44.5, -2.5], 5, { animate: false });
            buildZones();
            setVar(sVar);
            smap.on('zoomend', () => { recluster(); });
            smap.on('moveend', () => { computeInView(); renderHist(); renderTime(); renderPanel(); saveView(); });
            smap.on('dragstart', () => { if (activeZone) { activeZone = null; renderZones(); } });
            smap.on('click', () => {
                if (!$('mx-results').hidden) { endSearch(); return; }
                if (sel) closeCard();
                else if (listOpen) { listOpen = false; listFilter = null; renderPanel(); }
            });
            buildSpots();
            requestAnimationFrame(() => { smap.invalidateSize(); layoutOverlays(); initialView(); });
        }
        scrollIntoPlace();
        setTimeout(() => {
            smap.invalidateSize();
            layoutOverlays();
            if (opts.focus && S.index.byId[opts.focus]) selectSpot(opts.focus);
        }, 30);
    }

    /* =============== 2. ocean map =============== */
    // Lives in ocean.js (canvas swell field + particles), loaded on first use.
    let ocean = null;
    function showOcean() {
        if (!S.index) return Promise.resolve();
        return loadScript(assetUrl('ocean.js')).then(() => { ocean = window.Ocean; ocean.show(); });
    }

    /* =============== hooks =============== */
    function onSpotChanged() {
        if (smap) paintMarkers();
        if (ocean) ocean.onSpotChanged();
    }
    function onIndexChanged() {
        if (smap) buildSpots();
        if (ocean) ocean.onIndexChanged();
    }
    function relabel() {
        if (smap) { stopSpotsPlay(); renderTime(); renderHist(); paintMarkers(); renderLegend(); renderZones(); renderPanel(); }
        if (ocean) ocean.relabel();
    }
    function stop() {
        if (smap) stopSpotsPlay();
        if (ocean) ocean.stop();
    }
    const TILES = { dark: TILE_DARK, darkLabels: TILE_DARK_LABELS, attr: TILE_ATTR };
    return { showSpots, showOcean, onSpotChanged, onIndexChanged, relabel, stop, TILES, RATING_COLORS, _debug: () => ({ zoom: smap && smap.getZoom(), clusters: clusters.length, inView: inView.length, sel, sVar, sIdx }) };
})();
window.Maps = Maps;
