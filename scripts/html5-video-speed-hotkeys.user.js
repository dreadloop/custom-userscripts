// ==UserScript==
// @name         HTML5 Video Speed Hotkeys
// @namespace    custom-userscripts
// @version      1.4.5
// @description  Adjust HTML5 video speed with U/H in 0.25x steps, with a brief on-screen indicator.
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// @license      MIT
// ==/UserScript==

(function() {
    'use strict';

    const instanceKey = Symbol.for('local.html5-video-speed-hotkeys');
    window[instanceKey]?.();

    const indicators = new WeakMap();
    const visibleIndicators = new Set();
    const duration = 500;
    let updateFrame = null;

    function isEditing(event) {
        return event.composedPath().some(node => node instanceof Element && (
            node.matches('input, textarea, select') || node.isContentEditable ||
            node.closest('[role="textbox"], [role="searchbox"], .monaco-editor, .cm-editor, .CodeMirror')
        ));
    }

    function getFocusedElement() {
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        return active;
    }

    function getVisibleArea(video) {
        const rect = video.getBoundingClientRect();
        let left = Math.max(rect.left, 0);
        let top = Math.max(rect.top, 0);
        let right = Math.min(rect.right, window.innerWidth);
        let bottom = Math.min(rect.bottom, window.innerHeight);
        const positioned = ['absolute', 'fixed'].includes(getComputedStyle(video).position);
        let canClip = !positioned;
        for (let element = video; element; element = element.parentElement) {
            const style = getComputedStyle(element);
            if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return 0;
            // Positioned videos can escape clipping ancestors outside their containing block.
            if (element === video.offsetParent) canClip = true;
            if (canClip && element !== video && element !== document.body && element !== document.documentElement) {
                const bounds = element.getBoundingClientRect();
                const scaleX = element.offsetWidth ? bounds.width / element.offsetWidth : 1;
                const scaleY = element.offsetHeight ? bounds.height / element.offsetHeight : 1;
                const clipLeft = bounds.left + element.clientLeft * scaleX;
                const clipTop = bounds.top + element.clientTop * scaleY;
                if (style.overflowX !== 'visible') {
                    left = Math.max(left, clipLeft);
                    right = Math.min(right, clipLeft + element.clientWidth * scaleX);
                }
                if (style.overflowY !== 'visible') {
                    top = Math.max(top, clipTop);
                    bottom = Math.min(bottom, clipTop + element.clientHeight * scaleY);
                }
            }
            if (right <= left || bottom <= top) return 0;
        }
        return (right - left) * (bottom - top);
    }

    function selectVideo() {
        const candidates = Array.from(document.querySelectorAll('video'))
            .map(video => ({ video, area: getVisibleArea(video) }))
            .filter(candidate => candidate.area > 0)
            .sort((a, b) => b.area - a.area);
        const fullscreen = document.fullscreenElement;
        const focused = getFocusedElement();
        const fullscreenVideo = candidates.find(({ video }) => fullscreen?.contains(video));
        const focusedVideo = candidates.find(({ video }) => {
            if (video === focused) return true;
            const player = video.closest('.html5-video-player, #movie_player') || video.parentElement;
            return player && player !== document.body && player !== document.documentElement && player.contains(focused);
        });
        return (fullscreenVideo || focusedVideo ||
            candidates.find(({ video }) => !video.paused && !video.ended) || candidates[0])?.video;
    }

    function createIndicator(video) {
        const host = document.createElement('div');
        host.setAttribute('data-video-speed-hotkeys', '');
        host.setAttribute('role', 'status');
        host.setAttribute('aria-live', 'polite');
        host.setAttribute('aria-atomic', 'true');
        // An owned shadow root leaves the player's styles alone.
        const hostStyles = {
            all: 'initial', position: 'absolute', display: 'block', margin: '0', padding: '0',
            border: '0', width: 'max-content', height: 'auto', inset: 'auto',
            transform: 'translateX(-50%)', zIndex: 'auto', pointerEvents: 'none',
            background: 'transparent', maxWidth: 'calc(100vw - 16px)',
        };
        for (const [property, value] of Object.entries(hostStyles)) {
            const cssProperty = property.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
            host.style.setProperty(cssProperty, value, 'important');
        }
        const root = host.attachShadow({ mode: 'open' });
        const text = document.createElement('span');
        Object.assign(text.style, {
            display: 'inline-block', padding: '10px 20px', borderRadius: '3px',
            background: 'rgba(0, 0, 0, 0.5)', color: '#eee',
            fontFamily: 'YouTube Noto, Roboto, Arial, Helvetica, sans-serif',
            fontSize: '19.25px', fontWeight: '400', lineHeight: '1.3',
            whiteSpace: 'nowrap', textAlign: 'center', pointerEvents: 'none',
        });
        root.appendChild(text);
        const record = { video, host, text, timer: null, fullscreen: null };
        indicators.set(video, record);
        return record;
    }

    function positionIndicator(record) {
        const { video, host, text } = record;
        if (!video.isConnected || !getVisibleArea(video)) {
            hideIndicator(record);
            return;
        }
        const fullscreen = document.fullscreenElement?.contains(video) ? document.fullscreenElement : null;
        const player = video.closest('.html5-video-player, #movie_player');
        const anchor = fullscreen || player || video;
        const rect = anchor.getBoundingClientRect();
        // Classic YouTube text uses 175% of the player's font; other sites use a stable size.
        const playerFont = player ? parseFloat(getComputedStyle(player).fontSize) : 11;
        text.style.fontSize = (playerFont * 1.75) + 'px';
        const hasPopover = typeof host.showPopover === 'function';
        const nativeFullscreen = fullscreen?.tagName === 'VIDEO';
        const parent = nativeFullscreen ? document.body : video.parentElement;
        // A video element cannot render an ordinary child overlay in native fullscreen.
        if (!parent || (!hasPopover && nativeFullscreen)) {
            hideIndicator(record);
            return;
        }
        if (hasPopover && host.matches(':popover-open') && (!nativeFullscreen || record.fullscreen !== fullscreen)) host.hidePopover();
        record.fullscreen = fullscreen;
        // Share the video's layer and clipping ancestors so player decorations cover both.
        // Only native video fullscreen needs an overlay in the browser's top layer.
        if (nativeFullscreen) host.setAttribute('popover', 'manual');
        else host.removeAttribute('popover');
        host.style.setProperty('position', nativeFullscreen ? 'fixed' : 'absolute', 'important');
        host.style.setProperty('z-index', getComputedStyle(video).zIndex, 'important');
        if (nativeFullscreen) {
            if (host.parentElement !== parent) parent.appendChild(host);
        } else if (video.nextSibling !== host) {
            video.after(host);
        }

        const left = rect.left + rect.width / 2;
        const top = rect.top + rect.height * 0.1;
        if (nativeFullscreen) {
            host.style.setProperty('left', left + 'px', 'important');
            host.style.setProperty('top', top + 'px', 'important');
        } else {
            // Measure the actual containing block without changing page-owned layout.
            // This also accounts for scrolled ancestors, borders, and scaled players.
            host.style.setProperty('left', '0px', 'important');
            host.style.setProperty('top', '0px', 'important');
            const origin = host.getBoundingClientRect();
            const style = getComputedStyle(host);
            const scaleX = origin.width / parseFloat(style.width) || 1;
            const scaleY = origin.height / parseFloat(style.height) || 1;
            host.style.setProperty('left', ((left - origin.left - origin.width / 2) / scaleX) + 'px', 'important');
            host.style.setProperty('top', ((top - origin.top) / scaleY) + 'px', 'important');
        }
        if (nativeFullscreen && !host.matches(':popover-open')) {
            try {
                host.showPopover();
            } catch {
                hideIndicator(record);
            }
        }
    }

    function listenForPositionChanges(listen) {
        const method = listen ? 'addEventListener' : 'removeEventListener';
        window[method]('scroll', schedulePositionUpdate, true);
        window[method]('resize', schedulePositionUpdate);
        document[method]('fullscreenchange', schedulePositionUpdate);
    }

    function schedulePositionUpdate() {
        if (updateFrame !== null) return;
        updateFrame = requestAnimationFrame(() => {
            updateFrame = null;
            for (const record of visibleIndicators) positionIndicator(record);
        });
    }

    function hideIndicator(record) {
        clearTimeout(record.timer);
        record.timer = null;
        record.host.remove();
        visibleIndicators.delete(record);
        if (!visibleIndicators.size) {
            listenForPositionChanges(false);
            if (updateFrame !== null) cancelAnimationFrame(updateFrame);
            updateFrame = null;
        }
    }

    function showIndicator(video, speed) {
        const record = indicators.get(video) || createIndicator(video);
        clearTimeout(record.timer);
        record.text.textContent = Number(speed.toFixed(2)) + 'x';
        if (!visibleIndicators.size) listenForPositionChanges(true);
        visibleIndicators.add(record);
        positionIndicator(record);
        if (visibleIndicators.has(record)) record.timer = setTimeout(() => hideIndicator(record), duration);
    }

    function onKeydown(event) {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
            event.isComposing || event.keyCode === 229) return;
        const key = event.key?.toLowerCase();
        if ((key !== 'u' && key !== 'h') || isEditing(event)) return;
        const video = selectVideo();
        if (!video) return;
        const current = video.playbackRate;
        if (!Number.isFinite(current)) return;
        const next = Math.max(0.25, Math.min(16, Math.round((current + (key === 'u' ? 0.25 : -0.25)) * 100) / 100));
        if (next === current) return;
        try {
            video.playbackRate = next;
        } catch {
            // Browsers or site-owned setters can reject a playback rate. Leave the key unhandled.
            return;
        }
        const effectiveRate = video.playbackRate;
        if (!Number.isFinite(effectiveRate) || effectiveRate === current) return;
        event.preventDefault();
        showIndicator(video, effectiveRate);
    }

    function start() {
        window.addEventListener('keydown', onKeydown);
    }

    function stop() {
        window.removeEventListener('keydown', onKeydown);
        for (const record of visibleIndicators) hideIndicator(record);
    }

    function dispose() {
        stop();
        window.removeEventListener('pagehide', stop);
        window.removeEventListener('pageshow', start);
        if (window[instanceKey] === dispose) delete window[instanceKey];
    }

    // Replace a previous injection and resume keyboard handling after a back/forward-cache restore.
    window[instanceKey] = dispose;
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', start);
    start();
})();
