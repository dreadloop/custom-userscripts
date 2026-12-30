// ==UserScript==
// @name         YouTube Scroll Preview Guard
// @namespace    custom-userscripts
// @version      1.0.2
// @description  Keep thumbnails still after scrolling until you move the pointer.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @noframes
// @grant        none
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';

    const KEY = '__customYoutubeScrollPreviewGuard';
    if (window[KEY]) return;

    const ROOTS = 'yt-lockup-view-model .ytLockupViewModelHost, ' +
        ':is(ytd-video-renderer, ytd-rich-grid-media, ytd-grid-video-renderer) #dismissible, ' +
        'ytd-compact-video-renderer';
    const THUMBNAILS = 'ytd-thumbnail, yt-thumbnail-view-model';
    const BLOCKED = 'data-custom-scroll-preview-blocked';
    const QUIET_MS = 150;
    const listeners = new AbortController();
    const style = document.createElement('style');
    // Both legacy and modern cards can use an animated image without a player
    // action. Hide only those overlays; leave hover controls and links intact.
    style.textContent = `html[${BLOCKED}] :is(ytd-moving-thumbnail-renderer, animated-thumbnail-overlay-view-model) { display: none !important; }`;
    let needsMovement = false;
    let lastScroll = -Infinity;
    let point = null;
    let hoverRoot = null;

    function rootFor(element) {
        return element instanceof Element ? element.closest(ROOTS) : null;
    }

    function reflectState() {
        document.documentElement?.toggleAttribute(BLOCKED, needsMovement);
    }

    function mountStyle() {
        if (!style.isConnected && document.documentElement) document.documentElement.append(style);
        reflectState();
    }

    function hoverEvent(element, type, coordinates = {}) {
        element.dispatchEvent(new MouseEvent(type, {
            ...coordinates, bubbles: type === 'mouseover', composed: false, relatedTarget: null
        }));
    }

    function cancelHover() {
        const root = hoverRoot;
        hoverRoot = null;
        if (!root?.isConnected) return;
        const thumbnail = root.querySelector(THUMBNAILS);
        if (thumbnail) hoverEvent(thumbnail, 'mouseleave');
        // YouTube's native leave handler clears the hover controller's pending job.
        // A null relatedTarget avoids its exception for entering the preview player.
        hoverEvent(root, 'mouseleave');
    }

    function invalidate() {
        lastScroll = performance.now();
        if (!needsMovement) {
            needsMovement = true;
            reflectState();
            // Close the inline player through its native action without clearing
            // the card's hover state, which also controls its thumbnail buttons.
            if (hoverRoot?.isConnected) hoverRoot.dispatchEvent(new CustomEvent('yt-action', {
                bubbles: true, composed: true,
                detail: { actionName: 'yt-terminate-video-preview-action',
                    optionalAction: false, args: null, returnValue: [] }
            }));
        }
    }

    function onWheel(event) {
        if (event.ctrlKey || (!event.deltaX && !event.deltaY)) return;
        // Wheel runs before scrolling can put a different card under the pointer.
        point = { x: event.clientX, y: event.clientY };
        invalidate();
    }

    function onEnter(event) {
        const root = rootFor(event.target);
        if (root && (event.target === root || event.target.matches(THUMBNAILS))) hoverRoot = root;
    }

    function onLeave(event) {
        if (event.target !== hoverRoot) return;
        // Inline players can live outside their card. Keep its root for cancellation.
        if (event.relatedTarget instanceof Element && event.relatedTarget.closest('ytd-video-preview')) return;
        hoverRoot = null;
    }

    function onMove(event) {
        if (!event.isTrusted || event.pointerType !== 'mouse' || !event.isPrimary) return;
        const moved = point ? event.clientX !== point.x || event.clientY !== point.y :
            event.movementX !== 0 || event.movementY !== 0;
        point = { x: event.clientX, y: event.clientY };
        if (!moved || event.buttons || !needsMovement || performance.now() - lastScroll < QUIET_MS) return;

        const root = rootFor(event.target);
        cancelHover();
        needsMovement = false;
        reflectState();
        // A card may already be under the cursor, so no new native enter will fire.
        // Restart its normal hover delay only after this actual pointer movement.
        if (root?.isConnected) {
            const coordinates = { clientX: event.clientX, clientY: event.clientY,
                screenX: event.screenX, screenY: event.screenY };
            // Modern cards supply thumbnail hover state from their mouseover
            // handler. Mouseenter alone would leave images and controls inactive.
            hoverEvent(root, 'mouseover', coordinates);
            hoverEvent(root, 'mouseenter', coordinates);
            const thumbnail = root.querySelector(THUMBNAILS);
            if (thumbnail) hoverEvent(thumbnail, 'mouseenter', coordinates);
        }
    }

    function onAction(event) {
        if (event.detail?.actionName !== 'yt-open-video-preview-action') return;
        // Current YouTube routes delayed inline-preview opens through yt-action.
        // Block that action rather than mouse events needed by thumbnail controls.
        if (needsMovement) event.stopImmediatePropagation();
        else {
            const options = event.detail.args?.[0];
            hoverRoot = rootFor(options?.thumbnail) || rootFor(options?.mediaRenderer) || hoverRoot;
        }
    }

    function onPageHide(event) {
        invalidate();
        if (!event.persisted) {
            listeners.abort();
            style.remove();
            document.documentElement?.removeAttribute(BLOCKED);
            delete window[KEY];
        }
    }

    function listen(type, handler, passive = false) {
        window.addEventListener(type, handler, { capture: true, passive, signal: listeners.signal });
    }

    window[KEY] = true;
    listen('wheel', onWheel, true);
    listen('scroll', invalidate, true);
    listen('pointermove', onMove, true);
    listen('mouseenter', onEnter, true);
    listen('mouseleave', onLeave, true);
    listen('yt-action', onAction);
    listen('yt-navigate-start', invalidate, true);
    listen('blur', event => { if (event.target === window) invalidate(); }, true);
    listen('pagehide', onPageHide, true);
    mountStyle();
    if (!style.isConnected) {
        window.addEventListener('DOMContentLoaded', mountStyle, { once: true, signal: listeners.signal });
    }
})();
