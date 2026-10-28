// ==UserScript==
// @name         YouTube Not Interested Button
// @namespace    custom-userscripts
// @version      1.2.11
// @description  Adds a Not interested shortcut beside eligible video menus on English-language YouTube.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
    'use strict';
    const CLASS = 'yt-quick-not-interested';
    const QUIET = `${CLASS}-quiet`;
    if (document.getElementById(`${CLASS}-style`)) return;
    // A feed lockup sits inside a rich item. Treat that pair as one card.
    const CARD = 'ytd-rich-item-renderer,yt-lockup-view-model:not(ytd-rich-item-renderer *),ytd-compact-video-renderer,ytd-video-renderer';
    const WRAPPER = '.ytLockupMetadataViewModelMenuButton,.yt-lockup-metadata-view-model-wiz__menu-button,.yt-lockup-metadata-view-model__menu-button,ytd-menu-renderer';
    const MENU = [
        '.ytLockupMetadataViewModelMenuButton button',
        '.yt-lockup-metadata-view-model-wiz__menu-button button',
        '.yt-lockup-metadata-view-model__menu-button button',
        'ytd-menu-renderer yt-icon-button button'
    ].map(selector => `${selector}:not(.${CLASS})`).join(',');
    const POPUP = 'ytd-menu-popup-renderer,ytd-popup-container yt-list-view-model[role="menu"],ytd-popup-container yt-list-view-model[role="listbox"]';
    const bindings = new WeakMap();
    const pending = new Set();
    const awaitingModels = new Map();
    let flushTimer = 0;
    let hydrationTimer = 0;
    let active = null;
    let running = false;

    const style = document.createElement('style');
    style.id = `${CLASS}-style`;
    style.textContent = `
        /* Apply before opening so even the first painted frame is transparent.
           Hide the popup shell too (background/shadow), keeping layout and clicks intact. */
        html.${QUIET} ytd-menu-popup-renderer,
        html.${QUIET} ytd-popup-container > :has(ytd-menu-popup-renderer),
        html.${QUIET} ytd-popup-container > :has(yt-list-view-model[role="menu"]),
        html.${QUIET} ytd-popup-container > :has(yt-list-view-model[role="listbox"]) {
            opacity: 0 !important;
            transition: none !important;
        }
        /* Zero specificity preserves native absolute/relative positioning rules. */
        :where(.${CLASS}-host) { position: relative; }
        .${CLASS} {
            position: absolute; left: 50%; top: 100%; transform: translateX(-50%); box-sizing: border-box;
            width: 40px; height: 40px; padding: 8px; border: 0;
            border-radius: 50%; background: transparent;
            color: var(--yt-spec-text-primary, #0f0f0f); cursor: pointer;
            display: inline-flex; align-items: center; justify-content: center;
        }
        /* Bottom-right menus stay beside the shortcut even when cards reflow vertically. */
        :is(.ytLockupMetadataViewModelHorizontal, .ytLockupMetadataViewModelBottomRight, ytd-compact-video-renderer, ytd-video-renderer) .${CLASS} {
            left: auto; right: 100%; top: 50%; transform: translateY(-50%);
        }
        /* Compact horizontal cards need a separate row for bottom-right actions. */
        .ytLockupMetadataViewModelHorizontal:has(.${CLASS}):has(.ytLockupMetadataViewModelBottomRight) .ytLockupMetadataViewModelTextContainer {
            padding-bottom: 40px; box-sizing: border-box;
        }
        /* Vertical cards have room beside the text; do not add an empty bottom row. */
        .ytLockupMetadataViewModelVertical:has(.${CLASS}):has(.ytLockupMetadataViewModelBottomRight) .ytLockupMetadataViewModelTextContainer {
            padding-right: 80px; box-sizing: border-box;
        }
        /* Older/top-right variants reserve the full two-button width. The watch
           sidebar's moved menu sits below the text, so it needs no reserved width. */
        .ytLockupMetadataViewModelHorizontal:has(.${CLASS}):not(.ytLockupMetadataViewModelMoveLockupOverflowMenuToBottomRight):not(:has(.ytLockupMetadataViewModelBottomRight)) .ytLockupMetadataViewModelTextContainer {
            padding-right: 80px; box-sizing: border-box;
        }
        :is(ytd-compact-video-renderer, ytd-video-renderer):has(.${CLASS}) #metadata {
            padding-right: 80px; box-sizing: border-box;
        }
        html[dark] .${CLASS} { color: var(--yt-spec-text-primary, #f1f1f1); }
        .${CLASS}:hover { background: var(--yt-spec-badge-chip-background, rgba(128,128,128,.2)); }
        .${CLASS}:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
        .${CLASS}:disabled { opacity: .45; cursor: pointer; }
        .${CLASS} svg { width: 24px; height: 24px; pointer-events: none; }
    `;
    document.head.append(style);

    function visible(element) {
        // Our suppression changes opacity; hidden native menus must still be actionable.
        return element.isConnected && element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility !== 'hidden';
    }

    function videoKey(card) {
        return card.querySelector('a[href*="/watch?"],a[href*="/shorts/"]')?.getAttribute('href') || '';
    }

    function normalize(text) {
        return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().toLowerCase() : '';
    }

    function models(element) {
        const result = [];
        if (!element) return result;
        // Page-owned data can be absent, malformed, or exposed by a throwing getter.
        for (const read of [() => element.data, () => element.polymerController?.data,
            () => element.isWebComponentWrapper && typeof element.componentProps?.data === 'function'
                ? element.componentProps.data() : null]) {
            try {
                const model = read();
                if (model && typeof model === 'object' && !result.includes(model)) result.push(model);
            } catch { /* Retry through the other known native data holder. */ }
        }
        return result;
    }

    function modelDisabled(model) {
        try {
            const entry = model?.menuServiceItemRenderer || model?.listItemViewModel || model?.buttonViewModel || model;
            return Boolean(entry?.isDisabled || entry?.enabled === false || entry?.state === 'BUTTON_VIEW_MODEL_STATE_DISABLED');
        } catch { return true; }
    }

    function feedbackToken(model) {
        try {
            const entry = model?.menuServiceItemRenderer || model?.listItemViewModel || model?.buttonViewModel || model;
            if (modelDisabled(entry)) return '';
            const command = entry?.serviceEndpoint || entry?.onTap?.innertubeCommand ||
                entry?.rendererContext?.commandContext?.onTap?.innertubeCommand;
            const token = command?.feedbackEndpoint?.feedbackToken;
            return typeof token === 'string' && token.trim() ? token : '';
        } catch { return ''; }
    }

    function nativeActionToken(menu) {
        // Read only this menu's known models. Opaque tokens stay local and are
        // compared without decoding, logging, saving, or issuing a request.
        const tokens = new Set();
        const hosts = [menu.closest('button-view-model,yt-button-view-model'), menu.closest('ytd-menu-renderer')];
        for (const host of hosts) {
            for (const model of models(host)) {
                try {
                    if (modelDisabled(model)) return '';
                    const modern = model?.onTap?.innertubeCommand?.showSheetCommand
                        ?.panelLoadingStrategy?.inlineContent?.sheetViewModel?.content?.listViewModel?.listItems;
                    for (const item of Array.isArray(modern) ? modern : []) {
                        const entry = item?.listItemViewModel;
                        if (normalize(entry?.title?.content) !== 'not interested') continue;
                        if (modelDisabled(entry)) return '';
                        const token = feedbackToken(entry);
                        if (token) tokens.add(token);
                    }
                    for (const item of Array.isArray(model?.items) ? model.items : []) {
                        const entry = item?.menuServiceItemRenderer;
                        const text = entry?.text;
                        const label = typeof text?.simpleText === 'string' ? text.simpleText :
                            Array.isArray(text?.runs) && text.runs.every(run => typeof run?.text === 'string')
                                ? text.runs.map(run => run.text).join('') : '';
                        if (normalize(label) !== 'not interested') continue;
                        if (modelDisabled(entry)) return '';
                        const token = feedbackToken(entry);
                        if (token) tokens.add(token);
                    }
                } catch { /* Unrecognized models must not prevent other cards from loading. */ }
            }
        }
        return tokens.size === 1 ? tokens.values().next().value : '';
    }

    function ownsAction(item, token, menu, popup) {
        const tokens = new Set();
        const hosts = new Set([item, item.closest('button-view-model,yt-button-view-model'),
            item.closest('yt-list-item-view-model')]);
        for (const host of hosts) {
            for (const model of models(host)) {
                // A disabled native action must not be masked by another holder.
                if (modelDisabled(model)) return false;
                const value = feedbackToken(model);
                if (value) tokens.add(value);
            }
        }
        // Wiz renders sheet rows without their own data. The sheet retains its
        // reactive model and native opener. Match the row by its list position.
        const sheet = popup.closest('yt-sheet-view-model');
        if (sheet) {
            const openers = new Set([menu, menu.closest('button-view-model,yt-button-view-model'),
                menu.closest('ytd-menu-renderer')].filter(Boolean));
            if (!openers.has(sheet.positionTarget)) return false;
            // Livestream sheets retain an empty download holder. Count that
            // model's row too, but not any ordinary row rendered inside it.
            const rows = Array.from(popup.querySelectorAll('yt-list-item-view-model,yt-download-list-item-view-model'))
                .filter(row => row.closest('yt-list-view-model') === popup &&
                    (row.matches('yt-download-list-item-view-model') || !row.closest('yt-download-list-item-view-model')));
            const index = rows.indexOf(item.closest('yt-list-item-view-model'));
            for (const model of models(sheet)) {
                try {
                    if (modelDisabled(model)) return false;
                    const entries = model?.content?.listViewModel?.listItems;
                    if (!Array.isArray(entries) || entries.length !== rows.length || index < 0) continue;
                    if (!rows.every((row, position) => entries[position]?.[
                        row.matches('yt-download-list-item-view-model') ? 'downloadListItemViewModel' : 'listItemViewModel'
                    ])) return false;
                    const entry = entries[index]?.listItemViewModel;
                    if (modelDisabled(entry)) return false;
                    const value = feedbackToken(entry);
                    if (value && normalize(entry?.title?.content) !== 'not interested') return false;
                    if (value) tokens.add(value);
                } catch { /* Wait for a readable sheet model within the deadline. */ }
            }
        }
        // Unknown data can hydrate after the DOM. Never accept it on text alone.
        return tokens.size ? tokens.size === 1 && tokens.has(token) : null;
    }

    function removeButton(button) {
        if (active?.button === button) finish();
        const host = button.parentElement;
        bindings.delete(button);
        button.remove();
        if (host && !host.querySelector(`.${CLASS}`)) host.classList.remove(`${CLASS}-host`);
    }

    // Cached cards can reconnect before Wiz assigns the native menu's model,
    // without any subsequent DOM mutation. Retry those cards briefly as a batch.
    function awaitModel(card) {
        if (!awaitingModels.has(card)) awaitingModels.set(card, performance.now() + 2000);
        if (!hydrationTimer) hydrationTimer = setTimeout(retryModels, 100);
    }

    function retryModels() {
        hydrationTimer = 0;
        for (const [card, deadline] of awaitingModels) {
            if (!card.isConnected || performance.now() >= deadline) awaitingModels.delete(card);
            else decorate(card, false);
        }
        if (awaitingModels.size) hydrationTimer = setTimeout(retryModels, 100);
    }

    function decorate(card, retry = true) {
        if (!card.isConnected) { awaitingModels.delete(card); return; }
        const menu = card.querySelector(MENU);
        // Anchor to the native button's immediate box, not the metadata layout.
        // This follows its initial and hover positions without changing its margins.
        const host = menu?.parentElement;
        const candidate = menu && !menu.matches(':disabled,[disabled],[aria-disabled="true"]') &&
            videoKey(card) && menu.closest(WRAPPER) &&
            host && !host.closest('a,button');
        const eligible = candidate && nativeActionToken(menu);
        if (!candidate || eligible) awaitingModels.delete(card);
        else if (retry) awaitModel(card);
        let button;
        for (const existing of card.querySelectorAll(`.${CLASS}`)) {
            if (existing.closest(CARD) !== card && bindings.get(existing)?.card !== card && existing.parentElement !== host) continue;
            if (eligible && existing.parentElement === host && !button) button = existing;
            else removeButton(existing);
        }
        if (!eligible) return;
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = CLASS;
            button.title = 'Not interested';
            button.setAttribute('aria-label', 'Not interested');
            // YouTube's Not interested icon is a circle with a diagonal slash.
            const ns = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(ns, 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('aria-hidden', 'true');
            const path = document.createElementNS(ns, 'path');
            path.setAttribute('d', 'M12 1C5.925 1 1 5.925 1 12s4.925 11 11 11 11-4.925 11-11S18.075 1 12 1Zm0 2a9 9 0 018.246 12.605L4.755 6.661A8.99 8.99 0 0112 3ZM3.754 8.393l15.491 8.944A9 9 0 013.754 8.393Z');
            path.setAttribute('fill', 'currentColor');
            svg.append(path);
            button.append(svg);
            host.classList.add(`${CLASS}-host`);
            host.append(button);
        }
        // Refresh references when YouTube replaces or recycles card contents.
        bindings.set(button, { card, menu });
    }

    function collect(root) {
        if (!(root instanceof Element) || root.closest('video,#movie_player,ytd-live-chat-frame')) return;
        if (root.matches(CARD)) pending.add(root);
        const owner = root.closest(CARD);
        if (owner) pending.add(owner);
        else root.querySelectorAll(CARD).forEach(card => pending.add(card));
    }

    function flush() {
        flushTimer = 0;
        const cards = Array.from(pending);
        pending.clear();
        cards.forEach(card => decorate(card));
    }

    // Inspect only changed subtrees/cards. No per-frame full-document rescans,
    // attribute observer, persistent interval, direct request, or idle menu polling.
    const observer = new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (!(node instanceof Element) || node.closest(`.${CLASS}`)) continue;
                collect(node);
            }
            // Removed menu buttons have no added subtree to collect. Inspect their
            // surviving card only, rather than rescanning after whole-card removal.
            if (Array.from(record.removedNodes).some(node => node instanceof Element && !node.classList.contains(CLASS))) {
                const card = record.target instanceof Element ? record.target.closest(CARD) : null;
                if (card && !record.target.closest(`.${CLASS}`)) pending.add(card);
            }
        }
        if (pending.size && !flushTimer) flushTimer = setTimeout(flush, 100);
    });

    // Native binding completion can occur after navigation, with no added nodes.
    for (const type of ['yt-rendererstamper-finished', 'yt-renderidom-finished']) {
        document.addEventListener(type, event => {
            if (!running || !(event.target instanceof Element)) return;
            // A container event covers every card below it. Cards that already
            // have a shortcut refresh on pointer entry and on activation.
            if (event.target.closest(CARD)) collect(event.target);
            else if (!event.target.closest('video,#movie_player,ytd-live-chat-frame')) {
                for (const card of event.target.querySelectorAll(CARD)) {
                    if (!card.querySelector(`.${CLASS}`)) pending.add(card);
                }
            }
            if (pending.size && !flushTimer) flushTimer = setTimeout(flush, 100);
        }, true);
    }

    function finish(restoreFocus = false) {
        if (!active) return;
        const job = active;
        active = null;
        clearTimeout(job.timer);
        document.documentElement.classList.remove(QUIET);
        job.button.disabled = false;
        // Restore focus only when our disabling lost it. Keep focus chosen by
        // YouTube or the user, and never return to a removed or recycled video.
        const focused = document.activeElement;
        if (restoreFocus && job.focused && running && !document.hidden && job.button.isConnected &&
            job.card.isConnected && videoKey(job.card) === job.key && job.card.querySelector(MENU) === job.menu &&
            (focused === document.body || job.popup?.contains(focused)) &&
            !Array.from(document.querySelectorAll(POPUP)).some(visible)) {
            job.button.focus({ preventScroll: true });
        }
    }

    function activate(button) {
        if (!running || document.hidden || active || !button.isConnected) return;
        const binding = bindings.get(button);
        if (!binding) return;
        const { card, menu } = binding;
        const token = nativeActionToken(menu);
        if (!token) { decorate(card); return; }
        const key = videoKey(card);
        if (!key || !menu.isConnected || !visible(menu) || menu.matches(':disabled,[disabled],[aria-disabled="true"]')) return;
        // Never consume a menu that was already open for some other video.
        if (Array.from(document.querySelectorAll(POPUP)).some(visible)) {
            button.title = 'Close the open menu, then try again';
            return;
        }
        button.title = 'Not interested';
        const focused = document.activeElement === button;
        button.disabled = true;
        const job = { button, card, menu, key, token, focused, popup: null,
            url: location.href, timer: 0, deadline: performance.now() + 1800 };
        active = job;
        document.documentElement.classList.add(QUIET);
        // Keep the closing animation invisible too. Never retain suppression
        // indefinitely if YouTube fails to close its menu after the click.
        function settle(popup, deadline) {
            if (active !== job) return;
            if (!visible(popup) || performance.now() >= deadline) {
                finish(true);
                return;
            }
            job.timer = setTimeout(() => settle(popup, deadline), 40);
        }
        function poll() {
            if (active !== job) return;
            if (!running || !card.isConnected || !menu.isConnected || !button.isConnected ||
                location.href !== job.url || videoKey(card) !== key ||
                card.querySelector(MENU) !== menu || nativeActionToken(menu) !== token) {
                finish();
                return;
            }
            // A delayed timer must not execute an action after its deadline.
            if (performance.now() >= job.deadline) {
                button.title = 'Not interested unavailable; use the video menu';
                finish(true);
                return;
            }
            const popups = Array.from(document.querySelectorAll(POPUP)).filter(visible);
            if (popups.length > 1) { finish(); return; }
            const popup = popups[0];
            if (popup) {
                // Prefer the native inner button. Other feature configurations
                // attach the command to the row itself.
                const items = Array.from(popup.querySelectorAll('ytd-menu-service-item-renderer,yt-list-item-view-model'))
                    .map(row => row.matches('yt-list-item-view-model')
                        ? row.querySelector('button.ytListItemViewModelButtonOrAnchor,button[role="menuitem"],button[role="option"]') || row
                        : row);
                const matches = items.filter(candidate => {
                    const label = candidate.querySelector('.ytListItemViewModelTitle,yt-formatted-string') || candidate;
                    return normalize(label.textContent) === 'not interested' && visible(candidate);
                });
                if (matches.length > 1) { finish(true); return; }
                const item = matches[0];
                if (item) {
                    // Matching text cannot establish ownership. Compare the native
                    // command with the immutable token captured before opening.
                    const ownership = ownsAction(item, token, menu, popup);
                    if (item.matches(':disabled,[disabled],[aria-disabled="true"]') ||
                        item.closest('yt-list-item-view-model')?.matches('[disabled],[aria-disabled="true"]') || ownership === false) {
                        button.title = 'Not interested unavailable; use the video menu';
                        finish(true);
                        return;
                    }
                    if (ownership === null) {
                        job.timer = setTimeout(poll, 60);
                        return;
                    }
                    job.popup = popup;
                    // Use YouTube's own command; retain its usual Undo behavior.
                    try {
                        item.click();
                        settle(popup, performance.now() + 400);
                    } catch {
                        button.title = 'Not interested unavailable; use the video menu';
                        finish(true);
                        console.warn('[YT Not Interested] Native action failed.');
                    }
                    return;
                }
            }
            // Leave unrecognized menus available on timeout; never send a global Escape.
            job.timer = setTimeout(poll, 60);
        }
        try {
            menu.click();
            if (active === job) job.timer = setTimeout(poll, 60);
        } catch {
            button.title = 'Not interested unavailable; use the video menu';
            finish(true);
            console.warn('[YT Not Interested] Unable to open the native menu.');
        }
    }

    // Retry late native data on card entry, without a page scan or timer.
    // Also refresh recycled cards whose menu model changed without DOM additions.
    for (const type of ['pointerover', 'focusin']) {
        document.addEventListener(type, event => {
            if (!running) return;
            const card = event.target instanceof Element ? event.target.closest(CARD) : null;
            if (card && (!(event.relatedTarget instanceof Node) || !card.contains(event.relatedTarget))) decorate(card);
        }, true);
    }

    // Capture prevents card/menu ancestor handlers from interpreting shortcut clicks.
    document.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest(`.${CLASS}`) : null;
        if (button) {
            event.preventDefault();
            event.stopImmediatePropagation();
            activate(button);
        } else if (event.isTrusted) finish();
    }, true);
    for (const type of ['pointerdown', 'mousedown']) {
        document.addEventListener(type, event => {
            if (event.isTrusted) finish();
            if (event.target instanceof Element && event.target.closest(`.${CLASS}`)) event.stopPropagation();
        }, true);
    }
    document.addEventListener('keydown', event => { if (event.isTrusted) finish(); }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });

    function stop() {
        running = false;
        observer.disconnect();
        clearTimeout(flushTimer);
        flushTimer = 0;
        pending.clear();
        clearTimeout(hydrationTimer);
        hydrationTimer = 0;
        awaitingModels.clear();
        finish();
    }
    function start() {
        if (running) return;
        running = true;
        observer.observe(document.body, { childList: true, subtree: true });
        document.querySelectorAll(CARD).forEach(card => decorate(card));
    }
    document.addEventListener('yt-navigate-start', stop);
    document.addEventListener('yt-navigate-finish', start);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', start);
    start();
})();
