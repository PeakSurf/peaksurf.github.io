/* PeakSurf /next/ — live camera component.
   Behaviour is unchanged from web/classic-live: GoSurf camera pages whose id
   is listed in live-preview/camera-streams.js are played muted in
   live-preview/player.html (HLS from the provider's CDN); a YouTube live
   (operator's own channel) plays in YouTube's no-cookie embed; other cameras
   get a link-out to the provider page. A spot may also carry webcam_embed:
   the operator's own player (e.g. an ipcamlive camera shown on a club's
   site), played in the frame when its host is in EMBED_OK. Keep in step
   with scripts/web_export.py _cam_kind(), which marks the map pills. */
// RIGHTS: embedded third-party streams (GoSurf/Viewsurf) — owner decision 2026-09-27: keep the embeds.
// YouTube lives are public embeds offered by their channel (2026-12-19).
// webcam_embed players: operators' public embed players, no frame-blocking
// headers when checked (2026-12-22); the source link stays under the frame.
'use strict';

const Webcam = (() => {
    let streamsPromise = null;
    let lastState = null;   // {badge, status} i18n keys, for re-render on language change

    function loadStreams() {
        if (window.PEAKSURF_CAMERA_STREAMS) return Promise.resolve(window.PEAKSURF_CAMERA_STREAMS);
        if (streamsPromise) return streamsPromise;
        streamsPromise = new Promise(resolve => {
            const s = document.createElement('script');
            s.src = CFG.cameraStreamsUrl;
            s.async = true;
            s.onload = () => resolve(window.PEAKSURF_CAMERA_STREAMS || {});
            s.onerror = () => { streamsPromise = null; resolve({}); };
            document.head.appendChild(s);
        });
        return streamsPromise;
    }

    // A channel's /live page always opens its current live; a video id
    // dies when the stream restarts, so channels are preferred.
    function youtubeEmbed(webcamUrl) {
        const u = String(webcamUrl || '');
        const ch = u.match(/youtube\.com\/channel\/(UC[\w-]{22})(?:\/live)?/);
        const q = 'autoplay=1&mute=1&playsinline=1&rel=0';
        if (ch) return `https://www.youtube-nocookie.com/embed/live_stream?channel=${ch[1]}&${q}`;
        const v = u.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|live\/)|youtu\.be\/)([\w-]{11})/);
        return v ? `https://www.youtube-nocookie.com/embed/${v[1]}?${q}` : null;
    }

    // Hosts whose players may run in our frame (owner-reviewed config
    // field webcam_embed). Same list as web_export.py EMBED_OK.
    const EMBED_OK = [
        /^https:\/\/(?:www\.)?ipcamlive\.com\/player\/player\.php\?alias=[0-9a-z]+(?:&[\w=&-]*)?$/,
        /^https:\/\/platforms\d+\.joada\.net\/embeded\/embeded\.html\?uuid=[0-9a-f-]+&type=(?:live|vod)$/,
        /^https:\/\/www\.vision-environnement\.com\/live\/player\/player\.php\?id=[\w-]+$/,
        /^https:\/\/webcams\.windy\.com\/webcams\/public\/embed\/player\/\d+\/(?:day|live)$/,
        /^https:\/\/services\.whatsupcams\.com\/wgt\/[\w-]+\/$/,
        /^https:\/\/v\.angelcam\.com\/iframe\?v=[0-9a-z]+(?:&autoplay=1)?$/,
        /^https:\/\/www\.3cat\.cat\/3catinfo\/el-temps\/[\w-]+\/camera\/embed\/\d+\/$/,
        /^https:\/\/plataforma\.streamingbarcelona\.com\/[\w-]+\/es\/embed\/$/,
    ];
    function operatorEmbed(embedUrl) {
        const u = String(embedUrl || '');
        if (!u) return null;
        const yt = youtubeEmbed(u);
        if (yt) return yt;
        return EMBED_OK.some(re => re.test(u)) ? u : null;
    }

    function directSource(webcamUrl, streams) {
        const m = String(webcamUrl || '').match(/gosurf\.fr\/webcam\/[^/]+\/(\d+)(?:\/|$)/);
        return m && streams ? streams[m[1]] : null;
    }

    function els() {
        return {
            section: document.getElementById('live-camera-section'),
            frame: document.getElementById('live-camera-frame'),
            empty: document.getElementById('live-camera-empty'),
            link: document.getElementById('webcam-link'),
            status: document.getElementById('live-camera-status'),
            badge: document.getElementById('live-camera-badge-text'),
            layout: document.getElementById('decision-layout'),
        };
    }

    function setState(badgeKey, statusKey) {
        lastState = { badgeKey, statusKey };
        const e = els();
        if (e.badge) e.badge.textContent = t(badgeKey);
        if (e.status) e.status.textContent = t(statusKey);
    }

    let renderToken = 0;
    async function render(webcamUrl, spotName, embedUrl) {
        const e = els();
        if (!e.section || !e.frame) return;
        const token = ++renderToken;
        webcamUrl = webcamUrl || embedUrl;
        if (!webcamUrl) {
            e.section.hidden = true;
            if (e.layout) e.layout.classList.add('no-camera');
            e.frame.removeAttribute('src');
            return;
        }
        e.section.hidden = false;
        if (e.layout) e.layout.classList.remove('no-camera');
        e.link.href = webcamUrl;
        e.frame.title = t('cam.frameTitle', { name: spotName || '' });
        const streams = await loadStreams();
        if (token !== renderToken) return;
        const own = operatorEmbed(embedUrl);
        const source = own ? null : directSource(webcamUrl, streams);
        const yt = own || (source ? null : youtubeEmbed(webcamUrl));
        // No embeddable feed: a slim "open the camera" row instead of an
        // empty 16:9 box at the top of the page (app.css .is-link-only).
        e.section.classList.toggle('is-link-only', !source && !yt);
        if (e.layout) e.layout.classList.toggle('no-camera', !source && !yt);
        if (yt) {
            // No postMessage states from YouTube: "live · muted" once loaded.
            e.frame.hidden = false;
            e.empty.hidden = true;
            setState('cam.badgeLive', 'cam.starting');
            e.frame.onload = () => { if (token === renderToken) setState('cam.badgeLive', 'cam.playing'); };
            if (e.frame.getAttribute('src') !== yt) e.frame.src = yt;
            return;
        }
        e.frame.onload = null;
        if (source) {
            const playerUrl = `${CFG.cameraPlayerUrl}?source=${encodeURIComponent(source)}`;
            e.frame.hidden = false;
            e.empty.hidden = true;
            setState('cam.badgeLive', 'cam.starting');
            if (e.frame.getAttribute('src') !== playerUrl) e.frame.src = playerUrl;
            return;
        }
        e.frame.removeAttribute('src');
        e.frame.hidden = true;
        e.empty.hidden = false;
        e.empty.textContent = t('cam.noEmbed');
        setState('cam.badgeCamera', 'cam.linkOnly');
    }

    function relabel() {
        const e = els();
        if (lastState) setState(lastState.badgeKey, lastState.statusKey);
        if (e.empty && !e.empty.hidden) e.empty.textContent = t('cam.noEmbed');
    }

    window.addEventListener('message', event => {
        const frame = document.getElementById('live-camera-frame');
        if (event.origin !== window.location.origin || !frame || event.source !== frame.contentWindow) return;
        if (!event.data || event.data.scope !== 'peaksurf-camera') return;
        if (event.data.type === 'playing') setState('cam.badgeLive', 'cam.playing');
        else if (event.data.type === 'blocked') setState(lastState ? lastState.badgeKey : 'cam.badgeLive', 'cam.blocked');
        else if (event.data.type === 'error') setState('cam.badgeOffline', 'cam.unavailable');
    });

    return { render, relabel };
})();
