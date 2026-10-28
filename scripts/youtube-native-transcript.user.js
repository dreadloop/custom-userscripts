// ==UserScript==
// @name         YouTube Native Transcript Button + Copy
// @namespace    custom-userscripts
// @version      1.4.1
// @description  Adds a Transcript shortcut and a Copy button to YouTube's native transcript panel.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_setClipboard
// @grant        unsafeWindow
// ==/UserScript==

(() => {
    'use strict';

    const KEY = Symbol.for('custom-userscripts.youtube-native-transcript');
    if (window.top !== window.self || document[KEY]) return;
    document[KEY] = true;

    const ACTION_ID = 'yt-native-transcript-action';
    const ACTION_WRAPPER_ATTR = 'data-yt-native-transcript-action';
    const ACTION_HOST_ATTR = 'data-yt-native-transcript-host';
    const ACTION_STYLE_ID = 'yt-native-transcript-style';
    const COPY_ID = 'yt-native-transcript-copy';
    const COPY_SLOT_ATTR = 'data-yt-native-transcript-copy-slot';
    const PANEL_IDS = ['engagement-panel-searchable-transcript', 'PAmodern_transcript_view'];
    const SEGMENTS = 'ytd-transcript-segment-renderer, transcript-segment-view-model';
    const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let running = true;
    let navigationPending = false;
    let navigationRecovery = null;
    let generation = 0;
    let actionTimer = null;
    let actionRepairTimer = null;
    let copyTimer = null;
    let opening = null;
    let copying = null;
    let actionObserver = null;
    let observedRow = null;
    let observedScope = null;
    let observedPath = [];
    let actionQueued = null;
    const feedbackTimers = new Map();
    const staleModels = new WeakMap();
    const copyBindings = new WeakMap();
    const actionBindings = new WeakSet();

    const clean = value => String(value ?? '').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
    const currentVideoId = () => location.pathname === '/watch'
        ? new URLSearchParams(location.search).get('v') || '' : '';
    function isVisible(element) {
        if (!element?.isConnected || element.hidden) return false;
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
    }

    // Page-owned data and methods live outside Tampermonkey's isolated world.
    function pageNode(element) {
        if (!element || element.wrappedJSObject) return element?.wrappedJSObject || element;
        // Matching by index scans every element with the same tag, which grows
        // with comments and transcript rows. Skip it when the worlds share nodes.
        if (uw !== window && uw.document !== document && element.localName) {
            const index = [...document.getElementsByTagName(element.localName)].indexOf(element);
            return uw.document.getElementsByTagName(element.localName)[index] || element;
        }
        return element;
    }

    function pageElement(selector) {
        return pageNode(uw.document.querySelector(selector));
    }

    function allPanelModels(panel) {
        const native = pageNode(panel);
        if (!native) return [];
        const renderers = [...native.querySelectorAll('ytd-transcript-renderer, ' +
            'ytd-transcript-search-panel-renderer, ytd-transcript-segment-list-renderer, ' +
            'yt-section-list-renderer, ytd-section-list-renderer, ytd-macro-markers-list-renderer')].reverse();
        renderers.push(native);
        return [...new Set(renderers.flatMap(element => {
            const node = pageNode(element);
            return [node?.polymerController?.data, node?.inst?.data, node?.data];
        }))]
            .filter(value => value && typeof value === 'object');
    }

    function modelIdentity(model) {
        const list = transcriptList(model);
        return list?.initialSegments || list?.contents || list || model;
    }

    const currentModel = model => !staleModels.has(model) || staleModels.get(model) !== modelIdentity(model);
    const panelModels = panel => allPanelModels(panel).filter(currentModel);

    function getPlayerResponse(videoId) {
        const sources = [
            () => pageElement('#movie_player')?.getPlayerResponse?.(),
            () => uw.ytInitialPlayerResponse,
            () => {
                const raw = uw.ytplayer?.config?.args?.player_response;
                return typeof raw === 'string' ? JSON.parse(raw) : raw;
            }
        ];
        for (const source of sources) {
            try {
                const value = source();
                if (value?.videoDetails?.videoId === videoId) return value;
            } catch {}
        }
        return null;
    }

    function pageMatches(videoId = currentVideoId()) {
        if (!videoId || currentVideoId() !== videoId) return false;
        const declared = document.querySelector('ytd-watch-flexy')?.getAttribute('video-id');
        return declared ? declared === videoId : !!getPlayerResponse(videoId);
    }

    function pageReady(videoId = currentVideoId()) {
        return running && !navigationPending && pageMatches(videoId);
    }

    function recoverNavigation() {
        if (!navigationPending || !navigationRecovery || !pageMatches()) return;
        // A missing finish event must not suspend this document forever. Page-data
        // completion can settle the same video; activation alone requires a new
        // video identity so it cannot revive the page we are leaving.
        if (navigationRecovery.dataUpdated ||
                (navigationRecovery.activated && currentVideoId() !== navigationRecovery.videoId)) {
            navigationPending = false;
            navigationRecovery = null;
        }
    }

    function makeSvg(path) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        const shape = document.createElementNS(ns, 'path');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.style.cssText = 'display:block;fill:currentColor';
        shape.setAttribute('d', path);
        svg.append(shape);
        return svg;
    }

    const icons = {
        transcript: () => makeSvg('M4 5h16v2H4V5zm0 4h16v2H4V9zm0 4h10v2H4v-2zm0 4h10v2H4v-2zm12-4 5 3-5 3v-6z'),
        copy: () => makeSvg('M8 7V4h12v12h-3v4H4V7h4zm2-1v1h7v7h1V6h-8zM6 9v9h9V9H6z'),
        ok: () => makeSvg('M9.1 16.2 4.9 12l1.4-1.4 2.8 2.8 8.6-8.6 1.4 1.4-10 10z'),
        error: () => makeSvg('M11 5h2v9h-2V5zm0 11h2v2h-2v-2z')
    };

    function cloneYouTubeButton(source, { id, label, icon, iconOnly = false }) {
        const button = source.cloneNode(true);
        // Preserve native decoration and typography, but never copied actions,
        // identifiers, hidden state, or references to another control's labels.
        for (const element of [button, ...button.querySelectorAll('*')]) {
            for (const attribute of [...element.attributes]) {
                if (/^(?:on|aria-|data-)/i.test(attribute.name) ||
                        ['id', 'title', 'href', 'command', 'commandfor', 'form', 'formaction',
                            'popovertarget', 'popovertargetaction', 'hidden', 'disabled', 'tabindex',
                            'autofocus', 'accesskey', 'name', 'value', 'formmethod', 'formtarget'].includes(attribute.name)) {
                    element.removeAttribute(attribute.name);
                }
            }
        }
        let iconHost = button.querySelector('.ytSpecButtonShapeNextIcon, ' +
            '.yt-spec-button-shape-next__icon, .yt-spec-button-shape-next__icon-leading');
        const textHost = button.querySelector('.ytSpecButtonShapeNextButtonTextContent, ' +
            '.yt-spec-button-shape-next__button-text-content');
        if (!iconHost) {
            iconHost = document.createElement('div');
            iconHost.className = 'ytSpecButtonShapeNextIcon ytSpecButtonShapeNextElevatedContent';
            if (textHost) textHost.before(iconHost);
            else button.prepend(iconHost);
        }
        iconHost.dataset.ytNativeTranscriptIcon = '1';
        iconHost.setAttribute('aria-hidden', 'true');
        iconHost.replaceChildren(icon);
        if (iconOnly) textHost?.remove();
        else if (textHost) {
            const walker = document.createTreeWalker(textHost, NodeFilter.SHOW_TEXT);
            const nodes = [];
            while (walker.nextNode()) nodes.push(walker.currentNode);
            const labelNode = nodes.find(node => node.textContent.trim());
            if (labelNode) for (const node of nodes) node.textContent = node === labelNode ? label : '';
            else textHost.append(label);
        } else {
            const text = document.createElement('div');
            text.className = 'ytSpecButtonShapeNextButtonTextContent';
            text.textContent = label;
            iconHost.after(text);
        }
        if (!iconOnly) {
            // The overflow control is circular. Its clone needs the native
            // icon-and-label shape when Share itself is inside the menu.
            for (const [circle, leading] of [
                ['ytSpecButtonShapeNextIconButton', 'ytSpecButtonShapeNextIconLeading'],
                ['yt-spec-button-shape-next--icon-button', 'yt-spec-button-shape-next--icon-leading']
            ]) {
                if (button.classList.contains(circle)) {
                    button.classList.replace(circle, leading);
                }
            }
        }
        button.id = id;
        button.type = 'button';
        button.disabled = false;
        button.tabIndex = 0;
        for (const property of ['display', 'visibility', 'opacity']) button.style.removeProperty(property);
        button.setAttribute('aria-label', label);
        button.title = label;
        return button;
    }

    function makeStatus(container) {
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        status.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;' +
            'overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0';
        container.append(status);
    }

    function setState(button, state, message = '') {
        const isCopy = button.id === COPY_ID;
        const idle = isCopy ? 'Copy transcript' : 'Transcript';
        const label = state === 'error' ? (isCopy ? 'Copy failed' : 'Transcript unavailable') :
            message || (state === 'busy' ? (isCopy ? 'Copying transcript' : 'Opening transcript') : idle);
        const busy = state === 'busy';
        button.setAttribute('aria-label', label);
        button.title = message || label;
        button.setAttribute('aria-busy', String(busy));
        button.setAttribute('aria-disabled', String(busy));
        // Keep focus while pending; native disabled buttons lose keyboard focus.
        button.querySelector('[data-yt-native-transcript-icon="1"]')?.replaceChildren(
            (state === 'ok' ? icons.ok : state === 'error' ? icons.error : isCopy ? icons.copy : icons.transcript)());
        const status = button.parentElement?.querySelector('[role="status"]');
        if (status) status.textContent = state === 'idle' ? '' : message || label;
    }

    function showFeedback(button, state, message) {
        clearTimeout(feedbackTimers.get(button));
        setState(button, state, message);
        feedbackTimers.set(button, setTimeout(() => {
            feedbackTimers.delete(button);
            if (button.isConnected) setState(button, 'idle');
        }, 2000));
    }

    function actionRow() {
        const metadata = document.querySelector('ytd-watch-metadata') ||
            document.querySelector('ytd-video-primary-info-renderer');
        const scope = metadata?.querySelector('#actions') || metadata;
        const rows = scope ? [...scope.querySelectorAll('#top-level-buttons-computed, #flexible-item-buttons')] : [];
        // Share's native visual template can be in the fixed or flexible row.
        return rows.find(row => shareButton(row)) || rows[0] || null;
    }

    function shareButton(row) {
        // Renderer/command semantics also work with a localized interface.
        for (const renderer of row.querySelectorAll('ytd-button-renderer, yt-button-view-model, button-view-model')) {
            const native = pageNode(renderer);
            const models = [native.data, native.polymerController?.data, native.inst?.data];
            if (models.some(data => findData(data, value => value.shareEntityServiceEndpoint ||
                    value.icon?.iconType === 'SHARE' || value.iconName === 'SHARE'))) {
                const button = renderer.querySelector('button');
                if (button) return button;
            }
        }
        return row.querySelector('ytd-button-renderer [data-icon="SHARE"]')?.closest('button') ||
            [...row.querySelectorAll('button')].find(button => button.id !== ACTION_ID &&
                /\bshare\b/i.test(clean(`${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`))) || null;
    }

    function placeActionSlot(slot, host, before = null) {
        const focused = slot.contains(document.activeElement) ? document.activeElement : null;
        host.insertBefore(slot, before);
        if (focused?.isConnected) focused.focus({ preventScroll: true });
    }

    function ensureActionButton() {
        const wrapper = document.querySelector(`[${ACTION_WRAPPER_ATTR}]`);
        if (!pageReady()) {
            wrapper?.parentElement?.removeAttribute(ACTION_HOST_ATTR);
            wrapper?.remove();
            return;
        }
        const row = actionRow();
        const share = row && shareButton(row);
        const menu = row?.closest('ytd-menu-renderer');
        const scope = menu || row?.closest('#actions');
        const template = share || scope?.querySelector('#button-shape button');
        const fixed = scope?.querySelector('#top-level-buttons-computed') ||
            row?.closest('#top-level-buttons-computed');
        // Keep both indexed button lists intact. The segmented renderer owns only
        // its native inner subtree, so an inert peer can follow Like/Dislike. Its
        // width then includes Transcript in YouTube's own menu measurements.
        const vote = fixed?.querySelector('segmented-like-dislike-button-view-model, ' +
            'ytd-segmented-like-dislike-button-renderer');
        const anchor = menu?.closest('#actions-inner') || menu?.closest('#menu') || menu || fixed;
        const host = vote || anchor?.parentElement;
        if (!host || !template) return;
        if (!document.getElementById(ACTION_STYLE_ID)) {
            const style = document.createElement('style');
            style.id = ACTION_STYLE_ID;
            // The native lighting layer is absolutely positioned. Keep its bounds
            // within Like/Dislike instead of stretching across the Transcript slot.
            style.textContent = `[${ACTION_HOST_ATTR}] { display:inline-flex!important;align-items:center!important }
                [${ACTION_HOST_ATTR}] > yt-smartimation { position:relative }`;
            (document.head || document.documentElement).append(style);
        }
        if (vote) host.setAttribute(ACTION_HOST_ATTR, '');
        if (actionBindings.has(wrapper?.querySelector(`#${ACTION_ID}`))) {
            if (wrapper.parentElement !== host) {
                wrapper.parentElement?.removeAttribute(ACTION_HOST_ATTR);
                if (vote) placeActionSlot(wrapper, host);
                else placeActionSlot(wrapper, host, anchor.nextSibling);
            } else if (vote && host.lastElementChild !== wrapper) placeActionSlot(wrapper, host);
            else if (!vote && wrapper.previousElementSibling !== anchor) placeActionSlot(wrapper, host, anchor.nextSibling);
            return;
        }
        if (wrapper?.parentElement !== host) wrapper?.parentElement?.removeAttribute(ACTION_HOST_ATTR);
        wrapper?.remove();
        const button = cloneYouTubeButton(template, { id: ACTION_ID, label: 'Transcript', icon: icons.transcript() });
        const slot = document.createElement('span');
        slot.setAttribute(ACTION_WRAPPER_ATTR, '1');
        slot.style.cssText = 'display:inline-flex;align-items:center;flex:0 0 auto;margin-inline-start:8px';
        slot.append(button);
        actionBindings.add(button);
        makeStatus(slot);
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            void handleOpen(button);
        }, true);
        if (vote) host.append(slot);
        else host.insertBefore(slot, anchor.nextSibling);
    }

    function stopActionObservation() {
        actionObserver?.disconnect();
        observedRow = null;
        observedScope = null;
        observedPath = [];
        actionQueued = null;
    }

    function scheduleActionRepair() {
        if (!running || !currentVideoId() || actionQueued) return;
        const ticket = {};
        actionQueued = ticket;
        queueMicrotask(() => {
            if (actionQueued !== ticket) return;
            actionQueued = null;
            if (!running || !currentVideoId()) return;
            recoverNavigation();
            observeActionStructure();
            ensureActionButton();
            if (!document.getElementById(ACTION_ID)) retryActionHydration();
        });
    }

    function retryActionHydration() {
        clearTimeout(actionRepairTimer);
        const videoId = currentVideoId();
        let attempts = 0;
        const retry = () => {
            actionRepairTimer = null;
            if (!running || currentVideoId() !== videoId) return;
            recoverNavigation();
            observeActionStructure();
            ensureActionButton();
            // Native renderer data can arrive just after its DOM, without producing
            // another mutation. Retry briefly, then leave structural recovery armed.
            if (!document.getElementById(ACTION_ID) && ++attempts < 16) {
                actionRepairTimer = setTimeout(retry, 250);
            }
        };
        actionRepairTimer = setTimeout(retry, 250);
    }

    function observeActionStructure() {
        if (!running || !currentVideoId()) { stopActionObservation(); return; }
        const wrapper = document.querySelector(`[${ACTION_WRAPPER_ATTR}]`);
        const row = wrapper ? null : actionRow();
        const scope = wrapper?.parentElement || row?.closest('ytd-menu-renderer') || row?.closest('#actions') || row ||
            document.querySelector('ytd-watch-metadata, ytd-video-primary-info-renderer') ||
            document.querySelector('ytd-watch-flexy') || document.querySelector('ytd-page-manager') ||
            document.body || document.documentElement;
        if (!scope) return;
        const path = [];
        for (let element = scope; element; element = element.parentElement) path.push(element);
        if (observedRow === row && observedScope === scope &&
                observedPath.length === path.length && observedPath.every((element, index) => element === path[index])) return;
        if (!actionObserver) actionObserver = new MutationObserver(records => {
            const parts = 'ytd-watch-flexy, ytd-watch-metadata, ytd-video-primary-info-renderer, ' +
                '#actions, #top-level-buttons-computed, #flexible-item-buttons';
            const relevant = records.some(record => {
                if (record.type === 'attributes' || observedPath.includes(record.target) ||
                        (observedRow && observedScope?.contains(record.target))) return true;
                // Pending discovery can cover a larger container, but playback and
                // transcript-row churn must never start action scans.
                return [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
                    (node.matches(parts) || node.querySelector(parts)));
            });
            if (relevant) scheduleActionRepair();
        });
        actionObserver.disconnect();
        observedRow = row;
        observedScope = scope;
        observedPath = path;
        const watch = document.querySelector('ytd-watch-flexy');
        // Discover late native controls deeply only until a template is available.
        // Once installed, watch our host and its ancestors directly. Native menu
        // resizing must not trigger custom repairs.
        for (const element of path) {
            actionObserver.observe(element, {
                childList: true,
                subtree: !wrapper && element === scope,
                ...(element === scope && row ? { characterData: true, attributes: true, attributeFilter: ['aria-label', 'title'] } : {}),
                ...(element === watch ? { attributes: true, attributeFilter: ['video-id'] } : {})
            });
        }
        if (watch && !path.includes(watch)) actionObserver.observe(watch, {
            attributes: true, attributeFilter: ['video-id']
        });
    }

    function transcriptPanels() {
        return [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer')].filter(panel => {
            const id = panel.getAttribute('target-id') || panel.getAttribute('data-target-id') || '';
            return PANEL_IDS.includes(id) || /transcript/i.test(id) ||
                !!panel.querySelector('ytd-transcript-renderer, ytd-transcript-search-panel-renderer, ' + SEGMENTS);
        });
    }

    function usablePanel(panel) {
        const body = panel?.querySelector('ytd-transcript-renderer, ytd-transcript-search-panel-renderer');
        if (!isVisible(panel) || panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' ||
                (body && !isVisible(body))) return false;
        const models = allPanelModels(panel);
        return !models.length || models.some(currentModel);
    }

    const openTranscriptPanel = () => transcriptPanels().find(usablePanel) || null;
    const hasSegments = panel => !!panel?.querySelector(SEGMENTS) ||
        !!transcriptFromPanelModel(panelModels(panel));

    function operationCurrent(operation) {
        return operation.generation === generation && pageReady(operation.videoId) &&
            currentVideoId() === operation.videoId && operation.button.isConnected;
    }

    function guard(operation) {
        if (!operationCurrent(operation) || operation.controller.signal.aborted) {
            throw new DOMException('Operation canceled', 'AbortError');
        }
    }

    function beginOperation(button, timeout) {
        clearTimeout(feedbackTimers.get(button));
        feedbackTimers.delete(button);
        const operation = { button, videoId: currentVideoId(), generation, controller: new AbortController() };
        operation.timeout = setTimeout(() => operation.controller.abort(), timeout);
        setState(button, 'busy');
        return operation;
    }

    function pause(operation, milliseconds) {
        guard(operation);
        return new Promise((resolve, reject) => {
            const signal = operation.controller.signal;
            const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
            function abort() { clearTimeout(timer); reject(new DOMException('Operation canceled', 'AbortError')); }
            signal.addEventListener('abort', abort, { once: true });
        });
    }

    async function waitForPanel(operation, populated, timeout) {
        const end = performance.now() + timeout;
        while (performance.now() < end) {
            guard(operation);
            const panel = openTranscriptPanel();
            if (panel && (!populated || hasSegments(panel))) return panel;
            await pause(operation, 50);
        }
        return null;
    }

    function nativeShowTranscriptControl() {
        const scope = document.querySelector('ytd-watch-metadata') ||
            document.querySelector('ytd-video-primary-info-renderer');
        if (!scope) return null;
        return scope.querySelector('ytd-video-description-transcript-section-renderer button, ' +
            'ytd-video-description-transcript-section-renderer [role="button"]') ||
            [...scope.querySelectorAll('button, [role="button"]')].find(element => {
                if (element.id === ACTION_ID || element.id === COPY_ID) return false;
                const label = clean(element.getAttribute('aria-label') || element.textContent);
                return /\bshow\s+transcript\b/i.test(label) || /^transcript$/i.test(label);
            }) || null;
    }

    async function clickNativeTranscriptControl(operation) {
        guard(operation);
        const control = nativeShowTranscriptControl();
        if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true') return null;
        control.click();
        const panel = await waitForPanel(operation, false, 1000);
        return panel && (hasSegments(panel) ? panel : await waitForPanel(operation, true, 4000));
    }

    async function openTranscript(operation) {
        let panel = openTranscriptPanel();
        if (panel && hasSegments(panel)) return panel;
        panel = await clickNativeTranscriptControl(operation);
        if (panel) return panel;
        guard(operation);
        const metadata = document.querySelector('ytd-watch-metadata');
        const expander = metadata?.querySelector('#description-inline-expander, ytd-text-inline-expander');
        const more = expander?.querySelector('#expand, button[aria-label*="more" i]');
        const less = expander?.querySelector('#collapse, button[aria-label*="less" i]');
        if (!expander || isVisible(less) || !more) return null;
        const position = { x: scrollX, y: scrollY };
        let userChangedDescription = false;
        const onInteraction = event => { if (event.isTrusted) userChangedDescription = true; };
        expander.addEventListener('click', onInteraction, true);
        try {
            // Some layouts instantiate the native control only after expansion.
            more.click();
            scrollTo(position.x, position.y);
            await pause(operation, 100);
            return await clickNativeTranscriptControl(operation);
        } finally {
            expander.removeEventListener('click', onInteraction, true);
            if (operationCurrent(operation) && expander.isConnected && !userChangedDescription) {
                const unchangedPosition = scrollX === position.x && scrollY === position.y;
                expander.querySelector('#collapse, button[aria-label*="less" i]')?.click();
                // Do not undo a scroll the user made while the transcript loaded.
                if (unchangedPosition) scrollTo(position.x, position.y);
            }
        }
    }

    async function handleOpen(button) {
        if (opening || !pageReady() || !button.isConnected) return;
        const operation = beginOperation(button, 12000);
        opening = operation;
        installCopyAfterOpen();
        try {
            const panel = await openTranscript(operation);
            guard(operation);
            if (!panel) throw new Error('Transcript unavailable');
            ensureCopyButton(panel);
            setState(button, 'idle');
        } catch {
            if (operationCurrent(operation)) showFeedback(button, 'error', 'Transcript unavailable. Try Show transcript in the description.');
        } finally {
            clearTimeout(operation.timeout);
            if (opening === operation) opening = null;
        }
    }

    // Callers pass a panel that openTranscriptPanel just accepted. Checking it
    // again would rescan every transcript row; Copy rechecks before reading it.
    function ensureCopyButton(panel) {
        if (!pageReady() || !panel || !hasSegments(panel)) return;
        const header = panel.querySelector('ytd-engagement-panel-title-header-renderer, #header, #title-header');
        const visibilitySlot = header?.querySelector('#visibility-button');
        const close = visibilitySlot?.querySelector('button');
        const parent = visibilitySlot?.parentElement;
        if (!close || !parent) return;
        let slot = header.querySelector(`[${COPY_SLOT_ATTR}]`);
        if (slot?.parentElement === parent && slot.querySelector(`#${COPY_ID}`)) {
            if (slot.nextElementSibling !== visibilitySlot) parent.insertBefore(slot, visibilitySlot);
            return;
        }
        slot?.remove();
        const button = cloneYouTubeButton(close, { id: COPY_ID, label: 'Copy transcript', icon: icons.copy(), iconOnly: true });
        // Use an inert peer, not a cloned native custom element/controller.
        slot = document.createElement('span');
        slot.setAttribute(COPY_SLOT_ATTR, '1');
        slot.style.cssText = 'display:flex;align-items:center;justify-content:center;flex:0 0 auto';
        slot.append(button);
        makeStatus(slot);
        const models = panelModels(panel);
        copyBindings.set(button, {
            identities: models.map(modelIdentity), languages: JSON.stringify(selectedLanguages(panel, models))
        });
        button.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            // Page scripts must not trigger the privileged clipboard API.
            if (!event.isTrusted) return;
            void copyTranscript(button, panel);
        }, true);
        parent.insertBefore(slot, visibilitySlot);
    }

    function runsText(value) {
        if (typeof value === 'string') return value;
        if (typeof value?.simpleText === 'string') return value.simpleText;
        if (typeof value?.content === 'string') return value.content;
        return Array.isArray(value?.runs) ? value.runs.map(run => run?.text ?? run?.content ?? '').join('') : '';
    }

    const finalize = lines => lines.map(clean).filter(Boolean).join('\n');

    function findData(root, test) {
        const seen = new WeakSet();
        const stack = [root];
        let budget = 15000;
        while (stack.length && budget-- > 0) {
            const value = stack.pop();
            if (!value || typeof value !== 'object' || seen.has(value)) continue;
            seen.add(value);
            const result = test(value);
            if (result) return result;
            const children = Array.isArray(value) ? value : Object.values(value);
            for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        }
        return null;
    }

    function transcriptList(model) {
        return findData(model, value => value.transcriptSegmentListRenderer) ||
            (Array.isArray(model?.initialSegments) ? model : null) ||
            findData(model, value => value.sectionListRenderer || value.macroMarkersListRenderer) ||
            (Array.isArray(model?.contents) ? model : null);
    }

    function hasContinuation(value) {
        return !!(value.continuationItemRenderer || value.continuationItemViewModel ||
            value.continuationEndpoint || value.nextContinuationData ||
            value.reloadContinuationData || value.continuations?.length);
    }

    function modernTranscriptText(list) {
        const lines = [];
        const seen = new WeakSet();
        let budget = 15000;
        const visitAll = items => Array.isArray(items) && items.every(visit);
        function visit(value) {
            if (!value || typeof value !== 'object' || seen.has(value) || !budget-- || hasContinuation(value)) return false;
            seen.add(value);
            // Follow only the native transcript's ordered content lists. Chapter
            // headers, commands and lazy DOM rows are not spoken transcript text.
            const section = value.sectionListRenderer || value.macroMarkersListRenderer || value.itemSectionRenderer;
            if (section) return visit(section);
            if (value.macroMarkersPanelItemViewModel) return visit(value.macroMarkersPanelItemViewModel.item);
            if (value.timelineChapterViewModel) {
                const chapter = value.timelineChapterViewModel;
                return !hasContinuation(chapter) && (!chapter.contents || visitAll(chapter.contents));
            }
            if (value.timelineItemViewModel) return !hasContinuation(value.timelineItemViewModel) &&
                visitAll(value.timelineItemViewModel.contentItems);
            if (value.transcriptSegmentViewModel) {
                const segment = value.transcriptSegmentViewModel;
                const text = runsText(segment.attributedText) || runsText(segment.simpleText);
                if (!clean(text)) return false;
                lines.push(text);
                return true;
            }
            return visitAll(value.contents);
        }
        return visit(list) ? finalize(lines) : '';
    }

    function transcriptFromPanelModel(models) {
        for (const model of models) {
            const list = transcriptList(model);
            if (!list) continue;
            // A continuation means this is only a page of the transcript.
            if (hasContinuation(list)) return '';
            if (!Array.isArray(list.initialSegments)) return modernTranscriptText(list);
            const lines = [];
            let complete = true;
            for (const item of list.initialSegments) {
                const segment = item?.transcriptSegmentRenderer || item?.transcriptSegmentViewModel;
                // Chapter headings are presentation, not spoken transcript segments.
                if (item?.transcriptSectionHeaderRenderer) continue;
                const text = runsText(segment?.snippet) || runsText(segment?.text) || runsText(segment?.content);
                if (!segment || !text) { complete = false; break; }
                lines.push(text);
            }
            const text = complete ? finalize(lines) : '';
            return text;
        }
        return '';
    }

    function selectedLanguages(panel, models) {
        const labels = [...panel.querySelectorAll('[aria-selected="true"], [aria-checked="true"], ' +
            'yt-dropdown-menu #label-text, ytd-transcript-footer-renderer yt-dropdown-menu button, ' +
            'ytd-transcript-footer-renderer [role="combobox"]')]
            .filter(isVisible).map(element => clean(element.textContent || element.getAttribute('aria-label')));
        for (const model of models) {
            const menu = findData(model, value => value.sortFilterSubMenuRenderer);
            for (const item of menu?.subMenuItems || []) if (item.selected) labels.push(clean(runsText(item.title)));
        }
        return [...new Set(labels.filter(Boolean).map(label => label.toLocaleLowerCase()))].sort();
    }

    function copyContextCurrent(operation) {
        guard(operation);
        if (!usablePanel(operation.panel) || openTranscriptPanel() !== operation.panel) throw new Error('Panel changed');
        const models = panelModels(operation.panel);
        if (models.length !== operation.models.length || models.some((model, index) => model !== operation.models[index]) ||
                models.some((model, index) => modelIdentity(model) !== operation.identities[index]) ||
                JSON.stringify(selectedLanguages(operation.panel, models)) !== operation.languages) throw new Error('Transcript changed');
    }

    function getWholeTranscript(operation) {
        copyContextCurrent(operation);
        // A search result can be a filtered subset even without pagination.
        if ([...operation.panel.querySelectorAll('input')].some(input => clean(input.value))) {
            throw Object.assign(new Error('Search active'), { feedback: 'Clear the transcript search, then copy again.' });
        }
        const binding = copyBindings.get(operation.button);
        // Language labels can change before the newly selected data arrives.
        const selectionPending = binding && binding.languages !== operation.languages &&
            binding.identities.length === operation.identities.length &&
            binding.identities.every((identity, index) => identity === operation.identities[index]);
        const text = selectionPending ? '' : transcriptFromPanelModel(operation.models);
        if (!text) throw new Error('Transcript unavailable');
        copyBindings.set(operation.button, { identities: operation.identities, languages: operation.languages });
        return text;
    }

    async function writeClipboard(operation, text) {
        copyContextCurrent(operation);
        if (typeof GM_setClipboard !== 'function') {
            await navigator.clipboard.writeText(text);
            return;
        }
        // The legacy API is callback based. Report success only after confirmation.
        await new Promise((resolve, reject) => {
            const signal = operation.controller.signal;
            const abort = () => reject(new DOMException('Operation canceled', 'AbortError'));
            signal.addEventListener('abort', abort, { once: true });
            try {
                GM_setClipboard(text, 'text', () => { signal.removeEventListener('abort', abort); resolve(); });
            } catch (error) {
                signal.removeEventListener('abort', abort);
                reject(error);
            }
        });
    }

    async function copyTranscript(button, panel) {
        if (copying || !pageReady() || !button.isConnected || !usablePanel(panel)) return;
        const operation = beginOperation(button, 15000);
        operation.panel = panel;
        operation.models = panelModels(panel);
        operation.identities = operation.models.map(modelIdentity);
        operation.languages = JSON.stringify(selectedLanguages(panel, operation.models));
        copying = operation;
        try {
            const text = getWholeTranscript(operation);
            copyContextCurrent(operation);
            await writeClipboard(operation, text);
            copyContextCurrent(operation);
            showFeedback(button, 'ok', 'Transcript copied');
        } catch (error) {
            if (operationCurrent(operation)) showFeedback(button, 'error',
                error?.feedback || 'Copy failed. Reopen the transcript and try again.');
        } finally {
            clearTimeout(operation.timeout);
            if (copying === operation) copying = null;
        }
    }

    function cancelMaintenance() {
        clearTimeout(actionTimer);
        clearTimeout(actionRepairTimer);
        clearTimeout(copyTimer);
        actionTimer = null;
        actionRepairTimer = null;
        copyTimer = null;
    }

    function cancelWork(markStale = true) {
        generation++;
        cancelMaintenance();
        stopActionObservation();
        for (const operation of [opening, copying]) {
            if (operation) { operation.controller.abort(); clearTimeout(operation.timeout); }
        }
        opening = null;
        copying = null;
        for (const timer of feedbackTimers.values()) clearTimeout(timer);
        feedbackTimers.clear();
        if (markStale) for (const panel of transcriptPanels()) for (const model of allPanelModels(panel)) {
            staleModels.set(model, modelIdentity(model));
        }
        document.querySelectorAll(`[${ACTION_WRAPPER_ATTR}], [${COPY_SLOT_ATTR}]`).forEach(element => element.remove());
        document.querySelectorAll(`[${ACTION_HOST_ATTR}]`).forEach(element => element.removeAttribute(ACTION_HOST_ATTR));
    }

    // Short retries cover page-owned data hydration. Structural observation
    // keeps the action alive after that window without following playback.
    function refreshControls() {
        if (!running) return;
        clearTimeout(actionTimer);
        let attempts = 0;
        const videoId = currentVideoId();
        const tryInstall = () => {
            actionTimer = null;
            if (!running || currentVideoId() !== videoId) return;
            recoverNavigation();
            observeActionStructure();
            ensureActionButton();
            if (!videoId) return;
            const panel = openTranscriptPanel();
            ensureCopyButton(panel);
            // Stop once nothing is missing. Structural observation and the open
            // handlers cover later changes.
            const settled = document.getElementById(ACTION_ID) && (!panel || panel.querySelector(`#${COPY_ID}`));
            if (!settled && ++attempts < 16) actionTimer = setTimeout(tryInstall, 250);
        };
        tryInstall();
    }

    function installAfterNavigation() {
        if (!running) return;
        navigationPending = false;
        navigationRecovery = null;
        refreshControls();
    }

    function resumeVisiblePage() {
        if (!running || document.hidden) return;
        if (navigationRecovery) navigationRecovery.activated = true;
        // Background tabs can hydrate renderer properties after timers were
        // throttled, without a DOM mutation. Activation gives them a fresh window.
        refreshControls();
    }

    function installCopyAfterOpen() {
        if (!pageReady()) return;
        clearTimeout(copyTimer);
        let attempts = 0;
        const videoId = currentVideoId();
        const tryInstall = () => {
            copyTimer = null;
            if (!pageReady(videoId) || currentVideoId() !== videoId) return;
            const panel = openTranscriptPanel();
            if (panel) {
                ensureCopyButton(panel);
                if (panel.querySelector(`#${COPY_ID}`)) return;
            }
            if (++attempts < 24) copyTimer = setTimeout(tryInstall, 250);
        };
        copyTimer = setTimeout(tryInstall, 0);
    }

    document.addEventListener('click', event => {
        if (!pageReady()) return;
        const control = event.target?.closest?.('button, [role="button"]');
        if (!control || control.id === ACTION_ID || control.id === COPY_ID) return;
        const panel = control.closest('ytd-engagement-panel-section-list-renderer');
        const button = panel?.querySelector(`#${COPY_ID}`);
        const binding = button && copyBindings.get(button);
        // Transcript rows only seek, and long transcripts make this check costly.
        if (binding && !control.closest(SEGMENTS) && usablePanel(panel)) {
            const models = panelModels(panel);
            const identities = models.map(modelIdentity);
            // Remember loaded data before another native language-menu interaction.
            // A label change alone is insufficient evidence that new data arrived.
            if ((identities.length !== binding.identities.length ||
                    identities.some((identity, index) => identity !== binding.identities[index]))) {
                copyBindings.set(button, { identities, languages: JSON.stringify(selectedLanguages(panel, models)) });
            }
        }
        const label = clean(control.getAttribute('aria-label') || control.textContent);
        if (control.closest('ytd-video-description-transcript-section-renderer') ||
                /\bshow\s+transcript\b/i.test(label) || /^transcript$/i.test(label)) installCopyAfterOpen();
    }, true);

    window.addEventListener('yt-navigate-start', () => {
        navigationPending = true;
        navigationRecovery = {
            videoId: document.querySelector('ytd-watch-flexy')?.getAttribute('video-id') || currentVideoId(),
            dataUpdated: false,
            activated: false
        };
        cancelWork();
        if (running) observeActionStructure();
    }, true);
    window.addEventListener('yt-navigate-finish', installAfterNavigation, true);
    window.addEventListener('yt-page-data-updated', () => {
        if (navigationRecovery) navigationRecovery.dataUpdated = true;
        refreshControls();
    }, true);
    document.addEventListener('visibilitychange', resumeVisiblePage, true);
    window.addEventListener('focus', resumeVisiblePage);
    // A fresh tab's document load does not depend on YouTube's SPA events.
    window.addEventListener('load', installAfterNavigation, { once: true });
    window.addEventListener('pagehide', () => { running = false; cancelWork(false); }, true);
    window.addEventListener('pageshow', () => { running = true; installAfterNavigation(); }, true);
    installAfterNavigation();
})();
