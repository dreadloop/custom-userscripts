const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/youtube-home-feed-extender.user.js'), 'utf8');
const TARGET = 'browse-feedFEwhat_to_watch';
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

const ids = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);
const video = id => ({ richItemRenderer: { content: { lockupViewModel: { contentId: id } } } });
const loader = token => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } });
const items = (videos, next) => [...videos.map(video), ...(next ? [loader(next)] : [])];
const append = (videos, next) => ({ onResponseReceivedActions: [
    { appendContinuationItemsAction: { targetId: TARGET, continuationItems: items(videos, next) } }] });
// A chip's first response replaces the chip bar and the grid.
const chipPage = (videos, next) => ({
    onResponseReceivedActions: [
        { reloadContinuationItemsCommand: { targetId: TARGET, slot: 'HEADER', continuationItems: [{ feedFilterChipBarRenderer: {} }] } },
        { reloadContinuationItemsCommand: { targetId: TARGET, slot: 'BODY', continuationItems: items(videos, next) } }],
    frameworkUpdates: { entityBatchUpdate: { mutations: videos.map(id => ({ entityKey: id })) } }
});
const chip = (label, isSelected = false) => ({ chipCloudChipRenderer: { isSelected, text: { simpleText: label },
    navigationEndpoint: { continuationCommand: { token: `chip-${label}` } } } });
const home = (videos, next, chips = ['Watched', 'Music', 'Games']) => ({ contents: { twoColumnBrowseResultsRenderer: { tabs: [
    { tabRenderer: { selected: true, tabIdentifier: 'FEwhat_to_watch', content: { richGridRenderer: {
        targetId: TARGET, contents: items(videos, next),
        header: { feedFilterChipBarRenderer: { contents: [chip('All', true), ...chips.map(label => chip(label))] } } } } } }] } } });

// `pages` maps a continuation token to its response. A number is an HTTP error.
async function fixture(pages, run, { initial = home(ids('h', 20), 'main') } = {}) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const requests = [];
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
        if (url.pathname !== '/youtubei/v1/browse') return route.abort();
        const sent = route.request().postDataBuffer();
        const { continuation, browseId } = JSON.parse(sent[0] === 0x1f ? gunzipSync(sent) : sent);
        requests.push(continuation ?? browseId);
        const reply = pages[continuation ?? browseId];
        return typeof reply === 'object' ? route.fulfill({ json: reply }) : route.fulfill({ status: reply ?? 404, body: '{}' });
    });
    try {
        await page.goto('https://www.youtube.com/');
        await page.addScriptTag({ content: source });
        await page.evaluate(data => { window.ytInitialData = data; }, initial);
        const browse = body => page.evaluate(async body => {
            const response = await fetch(new Request('/youtubei/v1/browse', { method: 'POST', body: JSON.stringify(body) }));
            return { status: response.status, data: await response.json() };
        }, body);
        const load = async token => {
            const { data } = await browse({ continuation: token });
            const actions = data.onResponseReceivedActions ?? [];
            const added = actions.flatMap(action => action.appendContinuationItemsAction?.continuationItems ?? []);
            return {
                data,
                replaces: actions.some(action => action.reloadContinuationItemsCommand),
                videos: added.map(item => item.richItemRenderer?.content.lockupViewModel.contentId).filter(Boolean),
                next: added.at(-1)?.continuationItemRenderer?.continuationEndpoint.continuationCommand.token
            };
        };
        await run({ page, requests, browse, load });
    } finally {
        await context.close();
    }
}

test('leaves ordinary home pages untouched', async () => {
    const reply = append(ids('m', 15), 'main-2');
    await fixture({ main: reply }, async ({ load, requests }) => {
        assert.deepEqual((await load('main')).data, reply);
        assert.deepEqual(requests, ['main']);
    });
});

const mix = (...lists) => lists[0].flatMap((_, i) => lists.map(list => list[i]));

test('continues a finished feed with a mix of topics, without repeats', async () => {
    await fixture({
        main: append(ids('m', 15)),
        'chip-Music': chipPage(['h0', 'm0', ...ids('a', 14)], 'music-2'),
        'chip-Games': chipPage(['a0', ...ids('c', 14)], 'games-2'),
        'music-2': append(ids('b', 14)),
        'games-2': append(ids('d', 14))
    }, async ({ load, requests }) => {
        const first = await load('main');
        assert.deepEqual(first.videos, [...ids('m', 15), ...mix(ids('a', 14), ids('c', 14))]);
        assert.equal(first.next, 'music-2');
        assert.equal(first.replaces, false);
        assert.ok(first.data.frameworkUpdates.entityBatchUpdate.mutations.some(({ entityKey }) => entityKey === 'c0'));
        const second = await load('music-2');
        assert.deepEqual(second.videos, mix(ids('b', 14), ids('d', 14)));
        assert.equal(second.next, undefined);
        assert.equal(new Set(requests).size, 5);
        assert.equal(requests.length, 5);
    });
});

test('takes turns until every topic is used', async () => {
    const labels = ['A', 'B', 'C', 'D', 'E'];
    const pages = { main: append(ids('m', 15)) };
    for (const label of labels) {
        pages[`chip-${label}`] = chipPage(ids(`${label}1-`, 14), `${label}-2`);
        pages[`${label}-2`] = append(ids(`${label}2-`, 14));
    }
    await fixture(pages, async ({ load, requests }) => {
        const batches = [];
        for (let next = 'main'; next;) {
            const batch = await load(next);
            batches.push(batch.videos);
            next = batch.next;
        }
        assert.equal(new Set(batches.flat()).size, 15 + 5 * 28);
        assert.equal(batches.flat().length, 15 + 5 * 28);
        assert.equal(new Set(requests).size, requests.length);
        assert.deepEqual([...new Set(batches[1].map(id => id[0]))].sort(), ['A', 'D', 'E']);
    }, { initial: home(ids('h', 20), 'main', labels) });
});

test('clicking a chip the feed already used still switches topics', async () => {
    const music = chipPage(ids('a', 14), 'music-2');
    await fixture({ main: append(ids('m', 15)), 'chip-Music': music }, async ({ load }) => {
        const { next } = await load('main');
        assert.notEqual(next, 'chip-Music');
        assert.deepEqual((await load('chip-Music')).data, music);
    });
});

// YouTube keeps the All feed's loader pending while a topic is open, and a
// short topic makes it fire. Returning to All restores the old feed and loader.
const select = (page, label) => page.evaluate(label => {
    document.body.innerHTML = `<ytd-browse page-subtype="home"><ytd-feed-filter-chip-bar-renderer>${['All', 'Music', 'Games'].map(name =>
        `<yt-chip-cloud-chip-renderer><button aria-selected="${name === label}"> ${name} </button></yt-chip-cloud-chip-renderer>`).join('')
    }</ytd-feed-filter-chip-bar-renderer></ytd-browse>`;
}, label);

test('keeps the All feed out of an open topic and resumes it afterwards', async () => {
    await fixture({
        main: append(ids('m', 15)),
        'chip-Music': chipPage(ids('a', 14), 'music-2'),
        'chip-Games': chipPage(ids('c', 14))
    }, async ({ page, load }) => {
        await select(page, 'Music');
        const topic = await load('main');
        assert.deepEqual(topic.videos, []);
        assert.equal(topic.next, undefined);
        await select(page, 'All');
        const resumed = await load('main');
        assert.deepEqual(resumed.videos, [...ids('m', 15), ...mix(ids('a', 14), ids('c', 14))]);
        assert.equal(resumed.next, 'music-2');
    });
});

test('keeps videos that were still loading when a topic was opened', async () => {
    await fixture({
        main: append(ids('m', 15)),
        'chip-Music': chipPage(ids('a', 14), 'music-2'),
        'chip-Games': chipPage(ids('c', 14))
    }, async ({ page, load }) => {
        await select(page, 'All');
        let opened;
        await page.route('**/youtubei/v1/browse', async route => {
            if (route.request().postDataJSON().continuation === 'chip-Games') await (opened ??= select(page, 'Music'));
            return route.fallback();
        });
        assert.deepEqual((await load('main')).videos, []);
        await select(page, 'All');
        const resumed = await load('main');
        assert.deepEqual(resumed.videos, [...ids('m', 15), ...mix(ids('a', 14), ids('c', 14))]);
        assert.equal(resumed.next, 'music-2');
    });
});

test('an open topic keeps loading its own pages when the All feed is waiting on the same one', async () => {
    const more = append(ids('b', 14), 'music-3');
    const last = append(ids('d', 14));
    await fixture({
        main: append(ids('m', 15)), 'chip-Music': chipPage(ids('a', 14), 'music-2'),
        'music-2': more, 'music-3': last
    }, async ({ page, load }) => {
        await select(page, 'All');
        assert.equal((await load('main')).next, 'music-2');
        await select(page, 'Music');
        await load('chip-Music');
        assert.deepEqual((await load('music-2')).data, more);
        assert.deepEqual((await load('music-3')).data, last);
        await select(page, 'All');
        assert.deepEqual((await load('music-2')).videos, mix(ids('b', 14), ids('d', 14)));
    });
});

test('keeps one topic\'s next page out of another topic and out of All', async () => {
    const more = append(ids('b', 14), 'music-3');
    await fixture({
        'chip-Music': chipPage(ids('a', 14), 'music-2'), 'chip-Games': chipPage(ids('c', 5)), 'music-2': more
    }, async ({ page, load }) => {
        await select(page, 'Music');
        await load('chip-Music');
        for (const label of ['Games', 'All']) {
            await select(page, label);
            if (label === 'Games') await load('chip-Games');
            const leaked = await load('music-2');
            assert.deepEqual(leaked.videos, [], label);
            assert.equal(leaked.next, undefined, label);
        }
        await select(page, 'Music');
        await load('chip-Music');
        assert.deepEqual((await load('music-2')).data, more);
    });
});

test('uses every topic even when none of them has a second page', async () => {
    const labels = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const pages = { main: append(ids('m', 15)) };
    for (const label of labels) pages[`chip-${label}`] = chipPage(ids(label, 5));
    await fixture(pages, async ({ load }) => {
        assert.equal(new Set((await load('main')).videos).size, 15 + 8 * 5);
    }, { initial: home(ids('h', 20), 'main', labels) });
});

test('tries a failed topic again with the next batch', async () => {
    const pages = { main: append(ids('m', 15)), 'chip-Music': 500, 'chip-Games': chipPage(ids('c', 14), 'games-2'), 'games-2': append(ids('d', 14)) };
    await fixture(pages, async ({ load, requests }) => {
        assert.equal((await load('main')).next, 'games-2');
        assert.equal(requests.filter(token => token === 'chip-Music').length, 1);
        pages['chip-Music'] = chipPage(ids('a', 14));
        assert.deepEqual((await load('games-2')).videos, mix(ids('d', 14), ids('a', 14)));
    });
});

test('a malformed topic page does not lose the topics loaded with it', async () => {
    await fixture({ main: append(ids('m', 15)), 'chip-Music': { onResponseReceivedActions: {} },
        'chip-Games': chipPage(ids('c', 14), 'games-2') }, async ({ load }) => {
        const result = await load('main');
        assert.deepEqual(result.videos, [...ids('m', 15), ...ids('c', 14)]);
        assert.equal(result.next, 'games-2');
    });
});

test('gives repeated requests for one page the same videos', async () => {
    await fixture({ main: append(ids('m', 15)), 'chip-Music': chipPage(ids('a', 14), 'music-2'),
        'chip-Games': chipPage(ids('c', 14)) }, async ({ load, requests }) => {
        const [first, second] = await Promise.all([load('main'), load('main')]);
        assert.deepEqual(second.data, first.data);
        assert.equal(first.next, 'music-2');
        assert.equal(requests.filter(token => token.startsWith('chip-')).length, 2);
    });
});

test('keeps topics when YouTube cancels a page that is still loading', async () => {
    await fixture({ main: append(ids('m', 15)), 'chip-Music': chipPage(ids('a', 14), 'music-2'),
        'chip-Games': chipPage(ids('c', 14)) }, async ({ page, load }) => {
        let cancelled;
        await page.route('**/youtubei/v1/browse', async route => {
            if (route.request().postDataJSON().continuation.startsWith('chip-')) await (cancelled ??= page.evaluate(() => window.controller.abort()));
            return route.fallback();
        });
        await page.evaluate(async () => {
            window.controller = new AbortController();
            const response = await fetch('/youtubei/v1/browse', { method: 'POST', body: JSON.stringify({ continuation: 'main' }), signal: controller.signal }).catch(() => null);
            await response?.text().catch(() => null);
        });
        const retried = await load('main');
        assert.deepEqual(retried.videos, [...ids('m', 15), ...mix(ids('a', 14), ids('c', 14))]);
        assert.equal(retried.next, 'music-2');
    });
});

test('continues when the last home page is empty', async () => {
    for (const main of [{}, append([])]) {
        await fixture({ main, 'chip-Music': chipPage(ids('a', 14), 'music-2') }, async ({ load }) => {
            const result = await load('main');
            assert.deepEqual(result.videos, ids('a', 14));
            assert.equal(result.next, 'music-2');
        });
    }
});

test('leaves a response it does not recognize untouched', async () => {
    const reply = { onResponseReceivedActions: [{ appendContinuationItemsAction: {
        targetId: TARGET, continuationItems: [{ newKindOfRenderer: {} }] } }] };
    await fixture({ main: reply }, async ({ load, requests }) => {
        assert.deepEqual((await load('main')).data, reply);
        assert.deepEqual(requests, ['main']);
    });
});

test('a failed chip is skipped and a failed page can be retried', async () => {
    await fixture({
        main: append(ids('m', 15)),
        'chip-Music': 500,
        'chip-Games': chipPage(ids('c', 14), 'games-2'),
        'games-2': append(ids('d', 2), 'games-3'),
        'games-3': 500
    }, async ({ load }) => {
        const first = await load('main');
        assert.deepEqual(first.videos, [...ids('m', 15), ...ids('c', 14)]);
        const second = await load(first.next);
        assert.deepEqual(second.videos, ids('d', 2));
        assert.equal(second.next, 'games-3');
    });
});

test('limits the extra requests for one batch', async () => {
    const pages = { main: append(['h0'], 'p1') };
    for (let i = 1; i < 12; i++) pages[`p${i}`] = append(['h0'], `p${i + 1}`);
    await fixture(pages, async ({ load, requests }) => {
        assert.equal((await load('main')).next, 'p7');
        assert.equal(requests.length, 7);
    });
});

test('extends a home feed reached from another page', async () => {
    await fixture({
        FEwhat_to_watch: home(ids('h', 20), 'main'),
        main: append(ids('m', 15)),
        'chip-Music': chipPage(ids('a', 14), 'music-2')
    }, async ({ browse, load }) => {
        await browse({ browseId: 'FEwhat_to_watch' });
        assert.equal((await load('main')).next, 'music-2');
    }, { initial: {} });
});

test('ignores other feeds and passes errors through', async () => {
    const other = append(ids('x', 2));
    await fixture({ other, main: 503 }, async ({ load, browse, requests }) => {
        assert.deepEqual((await load('other')).data, other);
        assert.equal((await browse({ continuation: 'main' })).status, 503);
        assert.deepEqual(requests, ['other', 'main']);
    });
});

test('reads gzipped requests and runs once when injected twice', async () => {
    await fixture({ main: append(ids('m', 15)), 'chip-Music': chipPage(ids('a', 14), 'music-2') }, async ({ page }) => {
        const wrapped = await page.evaluateHandle(() => window.fetch);
        await page.addScriptTag({ content: source });
        assert.equal(await page.evaluate(first => window.fetch === first, wrapped), true);
        const text = await page.evaluate(async () => {
            const stream = new Blob([JSON.stringify({ continuation: 'main' })]).stream().pipeThrough(new CompressionStream('gzip'));
            const body = await new Response(stream).arrayBuffer();
            return (await fetch('/youtubei/v1/browse', { method: 'POST', body, headers: { 'content-encoding': 'gzip' } })).text();
        });
        assert.match(text, /music-2/);
    });
});
