// ==UserScript==
// @name         YouTube Inline PiP Button
// @namespace    custom-userscripts
// @version      1.3.2
// @description  Adds a picture-in-picture toggle beside the YouTube player's settings button.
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

    const PARTS = '#movie_player,video,.ytp-settings-button,.ytp-pip-button,.ytp-right-controls';
    const EVENTS = ['loadedmetadata', 'loadeddata', 'emptied', 'error',
        'enterpictureinpicture', 'leavepictureinpicture'];
    let running = false;
    let queued = null;
    let player = null;
    let video = null;
    let button = null;
    let nativeIcon = null;
    let operation = null;
    let iconSerial = 0;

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
        nativeIcon = null;
    }

    function cloneIcon(source) {
        const clone = source.cloneNode(true);
        const elements = [clone, ...clone.querySelectorAll('*')];
        const ids = new Map();
        const prefix = `${ID}-icon-${++iconSerial}`;
        for (const element of elements) {
            for (const attribute of Array.from(element.attributes)) {
                if (attribute.name.toLowerCase().startsWith('on')) element.removeAttributeNode(attribute);
            }
            if (element.id) {
                const replacement = `${prefix}-${ids.size}`;
                ids.set(element.id, replacement);
                element.id = replacement;
            }
        }
        // Native SVGs can use <use> or local paint references. Keep those
        // references inside the copied icon rather than duplicating page IDs.
        for (const element of elements) {
            for (const attribute of Array.from(element.attributes)) {
                let value = attribute.value;
                if (value.startsWith('#') && ids.has(value.slice(1))) value = `#${ids.get(value.slice(1))}`;
                value = value.replace(/url\(#([^)]*)\)/g, (match, id) =>
                    ids.has(id) ? `url(#${ids.get(id)})` : match);
                if (value !== attribute.value) attribute.value = value;
            }
        }
        clone.setAttribute('aria-hidden', 'true');
        clone.setAttribute('focusable', 'false');
        return clone;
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
        const icon = player.querySelector('.ytp-pip-button svg');
        if (!settings || !icon || !video) { removeButton(); return; }
        if (!button?.isConnected || nativeIcon !== icon) {
            removeButton();
            button = document.createElement('button');
            button.id = ID;
            button.type = 'button';
            button.className = 'ytp-button';
            // Copy only the icon. Native button state and handlers belong to
            // YouTube; this control has its own keyboard and accessibility state.
            button.append(cloneIcon(icon));
            button.addEventListener('click', toggle);
            nativeIcon = icon;
        }
        if (settings.previousElementSibling !== button) settings.before(button);
        update();
    }

    async function toggle(event) {
        event.preventDefault();
        event.stopPropagation();
        if (!running || operation || event.currentTarget !== button || !button?.isConnected) return;
        // Read the current player and media at activation, even if a queued DOM
        // reconciliation has not run yet. Never act through a detached control.
        reconcile();
        if (event.currentTarget !== button || button.disabled || !video?.isConnected) return;
        const job = { button, video, focused: document.activeElement === button };
        operation = job;
        update();
        try {
            // Invoke directly in this click, before awaiting, to retain the
            // browser's transient user activation. Another video's PiP is replaced.
            if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
            else await video.requestPictureInPicture();
        } catch {
            // Error objects can contain media URLs or page details.
            console.warn('[YouTube Inline PiP] Unable to change picture-in-picture mode.');
        } finally {
            if (operation === job) operation = null;
            if (running) {
                reconcile();
                // Disabling a focused button drops its focus. Restore only that
                // loss, without overriding a new control or a user's chosen focus.
                if (job.focused && button === job.button && video === job.video &&
                    button.isConnected && !button.disabled && document.hasFocus() &&
                    document.activeElement === document.body) button.focus({ preventScroll: true });
            }
        }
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
            } else if ((record.target instanceof Element && record.target.closest('.ytp-pip-button')) ||
                Array.from(record.addedNodes).some(relevant) || Array.from(record.removedNodes).some(relevant)) {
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
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', start);
    start();
})();
