// ==UserScript==
// @name         YouTube Home Feed Extender
// @namespace    custom-userscripts
// @version      1.3.2
// @description  When the YouTube home feed runs out, continue it with a mix of videos from your topic chips.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @noframes
// @grant        none
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';

    const KEY = '__customYoutubeHomeFeedExtender';
    if (window[KEY]) return;
    window[KEY] = true;

    // Topic chips to skip, in lower case, exactly as YouTube labels them in English.
    const SKIP_CHIPS = new Set(['all', 'custom feed', 'watched', 'posts']);
    const MIN_NEW_VIDEOS = 12; // per batch
    const MAX_EXTRA_REQUESTS = 6; // per batch, unless the feed would end with topics unused
    const TOPICS_PER_BATCH = 3;

    const originalFetch = window.fetch;
    let feed = null; // the home feed that loaded last
    let initialDataRead = false;

    const videoId = item => {
        const content = item.richItemRenderer?.content;
        return content?.lockupViewModel?.contentId ?? content?.videoRenderer?.videoId;
    };
    const tokenOf = item =>
        item?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    const chipLabel = chip =>
        (chip.text?.simpleText ?? chip.text?.runs?.map(run => run.text).join('') ?? '').trim();

    function registerHome(data) {
        const tab = data?.contents?.twoColumnBrowseResultsRenderer?.tabs
            ?.find(entry => entry.tabRenderer?.selected)?.tabRenderer;
        const grid = tab?.content?.richGridRenderer;
        const token = tokenOf(grid?.contents?.find(tokenOf));
        if (tab?.tabIdentifier !== 'FEwhat_to_watch' || !token) return;

        const bar = (grid.header?.feedFilterChipBarRenderer?.contents ?? [])
            .map(entry => entry.chipCloudChipRenderer).filter(Boolean);
        const chips = bar
            .filter(chip => !chip.isSelected && chipLabel(chip) &&
                !SKIP_CHIPS.has(chipLabel(chip).toLowerCase()))
            .map(chip => chip.navigationEndpoint?.continuationCommand?.token)
            .filter(Boolean)
            .map(chipToken => ({ token: chipToken }));
        feed = {
            pending: token, // the page YouTube asks for next
            seen: new Set(grid.contents.map(videoId).filter(Boolean)),
            // Topics to draw from in turn. An entry gains a `loader` once its first
            // page has loaded. Only those can be handed to YouTube: clicking a chip
            // sends the chip's own token, which must still switch topics.
            topics: chips,
            mixing: false,
            homeLabel: chipLabel(bar.find(chip => chip.isSelected) ?? {}),
            last: null, // the latest token and a promise of the page it produced
            // Tokens YouTube loads for a topic the user opened, and that topic's label.
            chipTokens: new Map(bar.map(chip => [chip.navigationEndpoint?.continuationCommand?.token, chipLabel(chip)])),
            topicTokens: new Map(),
            targetId: grid.targetId
        };
    }

    function openLabel() {
        return document.querySelector('ytd-browse[page-subtype="home"] ' +
            'ytd-feed-filter-chip-bar-renderer yt-chip-cloud-chip-renderer [aria-selected="true"]')?.textContent.trim();
    }

    // YouTube keeps the loader of the feed the user left pending, and a short
    // topic makes it fire. YouTube would add that page to the topic.
    function topicIsOpen(feed) {
        const label = openLabel();
        return Boolean(label && feed.homeLabel && label !== feed.homeLabel);
    }

    function withoutItems(data, feed) {
        const targetId = readPage(data).body?.targetId ?? feed.targetId;
        return { ...data, onResponseReceivedActions: [
            { appendContinuationItemsAction: { continuationItems: [], targetId } }] };
    }

    // Finds the action that adds grid items. `ended` means the response adds
    // nothing at all, which differs from content this script does not recognize.
    function readPage(data) {
        const bodies = (data.onResponseReceivedActions ?? [])
            .map(action => action.appendContinuationItemsAction ?? action.reloadContinuationItemsCommand)
            .filter(body => body?.continuationItems?.length);
        // A chip's first response also replaces the chip bar, so pick the grid's items.
        const body = bodies.find(({ continuationItems }) =>
            continuationItems.some(item => item.richItemRenderer || tokenOf(item)));
        const items = body?.continuationItems ?? [];
        return {
            body,
            ended: !bodies.length,
            items: items.filter(item => !tokenOf(item)),
            next: items.find(tokenOf)
        };
    }

    function takeNew(items, feed) {
        return items.filter(item => {
            const id = videoId(item);
            if (!id) return true;
            if (feed.seen.has(id)) return false;
            feed.seen.add(id);
            return true;
        });
    }

    // YouTube may gzip its request bodies.
    async function readRequest(copy) {
        const buffer = await copy.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
        const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
        return new Response(stream).json();
    }

    // Repeats YouTube's own request with a different continuation token. It leaves
    // out the abort signal, so a cancelled page still finishes and can be reused.
    async function requestPage(copy, request, token) {
        const headers = new Headers(copy.headers);
        headers.delete('content-encoding');
        const response = await originalFetch.call(window, copy.url, {
            method: 'POST',
            headers,
            credentials: copy.credentials,
            body: JSON.stringify({ ...request, continuation: token })
        });
        return response.ok ? response.json() : null;
    }

    // Cards read some of their state from these updates, not from the items.
    function mergeUpdates(data, extra) {
        const added = extra.frameworkUpdates?.entityBatchUpdate;
        if (!added?.mutations?.length) return;
        data.frameworkUpdates ??= {};
        const updates = data.frameworkUpdates.entityBatchUpdate ??= { ...added, mutations: [] };
        updates.mutations = [...(updates.mutations ?? []), ...added.mutations];
    }

    function interleave(lists) {
        const mixed = [];
        for (let i = 0; lists.some(list => i < list.length); i++) {
            for (const list of lists) if (i < list.length) mixed.push(list[i]);
        }
        return mixed;
    }

    function queueTopic(feed, loader) {
        const token = tokenOf(loader);
        if (token && !feed.topics.some(topic => topic.token === token)) feed.topics.push({ token, loader });
    }

    async function extend(data, feed, copy, request) {
        const page = readPage(data);
        if (!page.body && !(page.ended && feed.targetId)) return false;

        let items = takeNew(page.items, feed);
        let { next } = page;
        let changed = items.length !== page.items.length;
        let budget = MAX_EXTRA_REQUESTS;
        const enough = () => items.filter(videoId).length >= MIN_NEW_VIDEOS;
        const load = async token => {
            try {
                const extra = await requestPage(copy, request, token);
                const more = extra && readPage(extra);
                return more?.body || more?.ended ? { extra, more } : null;
            } catch {
                return null;
            }
        };
        const accept = ({ extra, more }) => {
            mergeUpdates(data, extra);
            changed = true;
            return takeNew(more.items, feed);
        };

        // YouTube asks for more only after new videos push its loader down the
        // page, so a batch of mostly repeats would stall the feed.
        while (!feed.mixing && next && !enough() && budget > 0) {
            budget--;
            const result = await load(tokenOf(next));
            if (!result) break; // YouTube retries this page itself.
            items.push(...accept(result));
            next = result.more.next;
        }

        if (feed.mixing || !next) {
            // Keep the end of the ordinary feed in order, then mix topics after it.
            const ordinary = feed.mixing ? [] : items;
            const lists = feed.mixing ? [items] : [];
            feed.mixing = true;
            queueTopic(feed, next);
            next = undefined;
            let wanted = TOPICS_PER_BATCH - lists.length;
            const failed = [];
            const hasLoader = () => feed.topics.some(topic => topic.loader);
            while (feed.topics.length && (budget > 0 || !hasLoader())) {
                const batch = feed.topics.splice(0, budget > 0 ? Math.min(wanted, budget) : wanted);
                budget -= batch.length;
                const results = await Promise.all(batch.map(({ token }) => load(token)));
                results.forEach((result, i) => {
                    if (result) {
                        lists.push(accept(result));
                        queueTopic(feed, result.more.next);
                    } else {
                        failed.push(batch[i]);
                    }
                });
                items = [...ordinary, ...interleave(lists)];
                if (enough() && hasLoader()) break;
                wanted = TOPICS_PER_BATCH;
            }
            feed.topics.push(...failed); // for the next batch
            const index = feed.topics.findIndex(topic => topic.loader);
            if (index >= 0) [{ loader: next }] = feed.topics.splice(index, 1);
            if (next !== page.next) changed = true;
        }

        feed.pending = tokenOf(next);
        if (!changed) return false;
        const continuationItems = next ? [...items, next] : items;
        if (page.body) {
            page.body.continuationItems = continuationItems;
        } else {
            data.onResponseReceivedActions = [...(data.onResponseReceivedActions ?? []),
                { appendContinuationItemsAction: { continuationItems, targetId: feed.targetId } }];
        }
        return true;
    }

    async function handle(response, copy, requestPromise) {
        try {
            const request = await requestPromise;
            if (!request || !response.ok) return response;
            if (request.browseId === 'FEwhat_to_watch') {
                registerHome(await response.clone().json());
                return response;
            }
            const current = feed;
            const token = request.continuation;
            if (!current || !token) return response;

            // A topic can reach the same page the All feed is waiting for.
            const inTopic = topicIsOpen(current);
            const label = openLabel();
            const owner = current.chipTokens.get(token) ?? current.topicTokens.get(token);
            if (current.chipTokens.has(token) || (inTopic && owner === label)) {
                const next = tokenOf(readPage(await response.clone().json()).next);
                if (next) current.topicTokens.set(next, owner);
                return response;
            }
            const forAll = token === current.pending || token === current.last?.token;
            // Dropping a topic's page loses nothing: opening the topic again reloads it.
            const leftover = Boolean(label && owner && owner !== label);
            if (!forAll && !leftover) return response;

            let data = await response.clone().json();
            if (inTopic || !forAll) {
                data = withoutItems(data, current);
            } else {
                // Returning to All repeats the pending request. Its videos already
                // count as seen, so reuse the page instead of building it again.
                const repeated = current.last?.token === token;
                if (!repeated) {
                    const page = data;
                    current.last = { token, page: extend(page, current, copy, request).then(changed => ({ data: page, changed })) };
                }
                const { last } = current;
                let changed;
                try {
                    ({ data, changed } = await last.page);
                } catch (error) {
                    if (current.last === last) current.last = null;
                    throw error;
                }
                if (topicIsOpen(current)) data = withoutItems(data, current);
                else if (!changed && !repeated) return response;
            }

            const headers = new Headers(response.headers);
            headers.delete('content-encoding');
            headers.delete('content-length');
            const replacement = new Response(JSON.stringify(data), {
                status: response.status, statusText: response.statusText, headers
            });
            Object.defineProperty(replacement, 'url', { value: response.url });
            return replacement;
        } catch (error) {
            console.warn('[Home Feed Extender]', error);
            return response;
        }
    }

    window.fetch = function(input, init) {
        const url = input instanceof Request ? input.url : String(input);
        // Copying a request would use up a stream body before YouTube sends it.
        if (!url.includes('/youtubei/v1/browse') || init?.body instanceof ReadableStream) {
            return originalFetch.apply(this, arguments);
        }
        let copy;
        try {
            if (!initialDataRead && window.ytInitialData) {
                initialDataRead = true;
                registerHome(window.ytInitialData);
            }
            copy = new Request(input instanceof Request ? input.clone() : input, init);
        } catch {
            return originalFetch.apply(this, arguments);
        }
        const requestPromise = readRequest(copy).catch(() => null);
        return originalFetch.apply(this, arguments)
            .then(response => handle(response, copy, requestPromise));
    };
})();
