// ==UserScript==
// @name         YouTube Inline PiP Button
// @namespace    custom-userscripts
// @version      1.5.0
// @description  Adds a picture-in-picture toggle beside the YouTube player's settings button and maps it to the P key.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    const ID = 'custom-inline-pip';
    const KEY = Symbol.for('custom-userscripts.youtube-inline-pip');
    if (document[KEY] || !document.pictureInPictureEnabled ||
        typeof HTMLVideoElement.prototype.requestPictureInPicture !== 'function' ||
        typeof document.exitPictureInPicture !== 'function') return;
    document[KEY] = true;

    const PARTS = '#movie_player,video,.ytp-settings-button,.ytp-right-controls';
    // The path of YouTube's own PiP icon, whose native button stays hidden in Chromium.
    const ICON = 'M1 6a2 2 0 012-2h18a2 2 0 012 2v12a2 2 0 01-2 2H3a2 2 0 01-2-2V6Zm2 0v12h18V6H3Zm16 6h-6v4h6v-4Z';
    const EVENTS = ['loadedmetadata', 'loadeddata', 'emptied', 'error',
        'enterpictureinpicture', 'leavepictureinpicture'];
    let running = false;
    let queued = null;
    let player = null;
    let video = null;
    let button = null;
    let operation = null;

    function schedule() {
        if (!running || queued) return;
        const ticket = {};
        queued = ticket;
        queueMicrotask(() => {
            if (queued !== ticket) return;
            queued = null;
            if (running) reconcile();
        });
    }

    function observeVideo(next) {
        if (next === video) return;
        if (video) for (const type of EVENTS) video.removeEventListener(type, schedule);
        video = next;
        if (video) for (const type of EVENTS) video.addEventListener(type, schedule);
    }

    function removeButton() {
        if (button) {
            button.removeEventListener('click', toggle);
            button.remove();
        }
        button = null;
    }

    function makeIcon() {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        const path = document.createElementNS(ns, 'path');
        const attributes = { fill: 'currentColor', height: '24', viewBox: '0 0 24 24', width: '24',
            'aria-hidden': 'true', focusable: 'false' };
        for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
        path.setAttribute('d', ICON);
        svg.append(path);
        return svg;
    }

    function update() {
        if (!button) return;
        const active = Boolean(video && document.pictureInPictureElement === video);
        const available = video && typeof video.requestPictureInPicture === 'function' &&
            document.pictureInPictureEnabled && !video.disablePictureInPicture && !video.error &&
            video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth > 0;
        button.disabled = Boolean(operation) || (!active && !available);
        button.setAttribute('aria-pressed', String(active));
        button.setAttribute('aria-label', active ? 'Exit picture in picture' : 'Picture in picture');
    }

    function reconcile() {
        const next = document.querySelector('#movie_player');
        if (next !== player) {
            removeButton();
            observeVideo(null);
            player = next;
        }
        if (!player) return;
        observeVideo(player.querySelector('video.html5-main-video') || player.querySelector('video'));
        const settings = player.querySelector('.ytp-settings-button');
        if (!settings || !video) { removeButton(); return; }
        if (!button?.isConnected) {
            removeButton();
            button = document.createElement('button');
            button.id = ID;
            button.type = 'button';
            button.className = 'ytp-button';
            button.append(makeIcon());
            button.addEventListener('click', toggle);
        }
        if (settings.previousElementSibling !== button) settings.before(button);
        update();
    }

    function toggle(event) {
        event.preventDefault();
        event.stopPropagation();
        if (event.currentTarget === button) changePictureInPicture();
    }

    function editing(event) {
        return event.composedPath().some(node => node instanceof Element && (
            node.matches('input, textarea, select') || node.isContentEditable ||
            node.closest('[role="textbox"], [role="searchbox"]')));
    }

    function onKeyDown(event) {
        if (!running || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
            event.shiftKey || event.repeat || event.isComposing || event.keyCode === 229) return;
        if (event.key?.toLowerCase() !== 'p' || editing(event)) return;
        // The shortcut claims the key only when it will change PiP, leaving it
        // to the page while the video cannot enter or leave it.
        if (changePictureInPicture()) event.preventDefault();
    }

    // Starts the change in this key or click event and reports whether it did.
    function changePictureInPicture() {
        if (!running || operation) return false;
        // Read the current player and media at activation, even if a queued DOM
        // reconciliation has not run yet. Never act through a detached control.
        reconcile();
        if (!button?.isConnected || button.disabled || !video?.isConnected) return false;
        const job = { button, video, focused: document.activeElement === button };
        operation = job;
        update();
        let request;
        try {
            // Invoke directly here, before awaiting, so the call retains the
            // browser's transient user activation. Another video's PiP is replaced.
            request = document.pictureInPictureElement === video ?
                document.exitPictureInPicture() : video.requestPictureInPicture();
        } catch (error) {
            request = Promise.reject(error);
        }
        request.catch(() => {
            // Error objects can contain media URLs or page details.
            console.warn('[YouTube Inline PiP] Unable to change picture-in-picture mode.');
        }).finally(() => {
            if (operation === job) operation = null;
            if (!running) return;
            reconcile();
            // Disabling a focused button drops its focus. Restore only that
            // loss, without overriding a new control or a user's chosen focus.
            if (job.focused && button === job.button && video === job.video &&
                button.isConnected && !button.disabled && document.hasFocus() &&
                document.activeElement === document.body) button.focus({ preventScroll: true });
        });
        return true;
    }

    function relevant(node) {
        return node instanceof Element && node.id !== ID && !node.closest(`#${ID}`) &&
            (node.matches(PARTS) || Boolean(node.querySelector(PARTS)));
    }

    const observer = new MutationObserver(records => {
        if (!running) return;
        if (player && !player.isConnected) { schedule(); return; }
        for (const record of records) {
            if (record.type === 'attributes') {
                if (record.target === video) { schedule(); return; }
            } else if (Array.from(record.addedNodes).some(relevant) || Array.from(record.removedNodes).some(relevant)) {
                schedule();
                return;
            }
        }
    });

    function stop() {
        running = false;
        queued = null;
        observer.disconnect();
        removeButton();
        observeVideo(null);
        player = null;
        // An API request cannot be canceled. Retain its lock until it settles,
        // and preserve any existing PiP session instead of closing it on navigation.
    }

    function start() {
        if (running) return;
        running = true;
        // Discover late/replaced players, but reconcile only relevant changes.
        // Attribute observation is limited to the native video PiP restriction.
        observer.observe(document.body, { childList: true, subtree: true,
            attributes: true, attributeFilter: ['disablepictureinpicture'] });
        reconcile();
    }

    document.addEventListener('yt-navigate-start', stop);
    document.addEventListener('yt-navigate-finish', start);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', start);
    start();
})();
