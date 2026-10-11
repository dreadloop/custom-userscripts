const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/youtube-native-transcript.user.js'), 'utf8');
const action = '#yt-native-transcript-action';
const copy = '#yt-native-transcript-copy';
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function fixture(run, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    const warnings = [];
    const requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (['warning', 'error'].includes(message.type())) warnings.push(message.text());
    });
    await context.route('**/*', route => {
        if (route.request().isNavigationRequest()) return route.fulfill({
            contentType: 'text/html',
            body: `<!doctype html><style>
                ytd-watch-flexy, ytd-watch-metadata, ytd-engagement-panel-section-list-renderer,
                ytd-engagement-panel-title-header-renderer, ytd-transcript-renderer,
                ytd-transcript-segment-renderer {display:block}
                #actions, #header-controls, yt-smartimation {display:flex;align-items:center}
                ytd-menu-renderer {display:flex;align-items:flex-start}
                #top-level-buttons-computed {display:flex;align-items:center}
                #flexible-item-buttons {display:flex}
                #native-vote {display:block}
                button {min-height:36px}
            </style><ytd-watch-flexy video-id="fixture-video"><ytd-watch-metadata>
                <div id="actions"><div id="top-level-buttons-computed">
                    <segmented-like-dislike-button-view-model id="native-vote"><yt-smartimation><button aria-label="Like">Like</button><button aria-label="Dislike">Dislike</button></yt-smartimation></segmented-like-dislike-button-view-model>
                    <span id="share-slot"><button id="native-share" aria-label="Share"
                        data-command="native-command" command="share" aria-controls="fixture-dialog"
                        onclick="window.nativeHandlerCalls++">
                        <span class="ytSpecButtonShapeNextIcon"><svg id="native-icon"></svg></span>
                        <span class="ytSpecButtonShapeNextButtonTextContent">Share</span>
                    </button></span>
                </div></div>
                <ytd-video-description-transcript-section-renderer>
                    <button id="native-open">Show transcript</button>
                </ytd-video-description-transcript-section-renderer>
            </ytd-watch-metadata></ytd-watch-flexy>
            <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"
                visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" style="display:none">
                <ytd-engagement-panel-title-header-renderer><div id="header-controls">
                    <span id="visibility-button"><button id="native-close" aria-label="Close transcript"
                        data-command="native-close" onclick="window.nativeHandlerCalls++">
                        <span class="ytSpecButtonShapeNextIcon"><svg id="close-icon"></svg></span>
                    </button></span>
                </div></ytd-engagement-panel-title-header-renderer>
                <ytd-transcript-renderer><ytd-transcript-footer-renderer>
                    <yt-dropdown-menu><button id="language-selection"><span id="label-text">English</span></button></yt-dropdown-menu>
                </ytd-transcript-footer-renderer><div id="segments"></div></ytd-transcript-renderer>
            </ytd-engagement-panel-section-list-renderer>`
        });
        requests.push(route.request().url());
        return route.abort();
    });
    try {
        await page.goto('https://www.youtube.com/watch?v=fixture-video');
        await page.evaluate(config => {
            window.nativeHandlerCalls = 0;
            window.nativeOpenCalls = 0;
            window.clipboardWrites = [];
            window.captionRequests = [];
            window.clipboardMode = config.clipboardMode || 'immediate';
            window.fetchMode = config.fetchMode || 'success';
            window.captionJSON = config.captionJSON || { events: [{ segs: [{ utf8: 'Fallback caption' }] }] };
            window.observerCreations = 0;
            window.observerScopes = [];
            window.intervalCreations = 0;
            const NativeObserver = MutationObserver;
            window.MutationObserver = class extends NativeObserver {
                constructor(callback) { super(callback); window.observerCreations++; }
                observe(target, settings) {
                    window.observerScopes.push({ tag: target.nodeName, id: target.id || '', subtree: !!settings.subtree });
                    return super.observe(target, settings);
                }
            };
            const nativeInterval = window.setInterval;
            window.setInterval = (...args) => { window.intervalCreations++; return nativeInterval(...args); };
            window.GM_setClipboard = (text, type, callback) => {
                window.clipboardWrites.push(text);
                if (window.clipboardMode === 'throw') throw new Error('fixture-sensitive-error-details');
                if (window.clipboardMode === 'pending') window.confirmClipboard = callback;
                else callback?.();
            };
            window.fetch = (url, settings = {}) => {
                window.captionRequests.push({ url: String(url), credentials: settings.credentials, redirect: settings.redirect });
                const response = () => ({ ok: true, json: async () => window.captionJSON });
                if (window.fetchMode === 'pending') return new Promise((resolve, reject) => {
                    window.resolveFetch = () => resolve(response());
                    settings.signal?.addEventListener('abort', () => { window.fetchAborted = true; reject(new DOMException('Aborted', 'AbortError')); });
                });
                if (window.fetchMode === 'reject') return Promise.reject(new Error('fixture-sensitive-error-details'));
                return Promise.resolve(response());
            };
            window.makeModel = lines => ({ transcriptSegmentListRenderer: {
                initialSegments: lines.map((text, index) => ({ transcriptSegmentRenderer: {
                    snippet: { runs: [{ text }] }, startMs: String(index * 1000), endMs: String((index + 1) * 1000)
                } }))
            } });
            window.panel = document.querySelector('ytd-engagement-panel-section-list-renderer');
            window.panel.data = config.noModel ? {} : window.makeModel(config.lines || ['First complete line', 'Second complete line']);
            if (config.continuation) window.panel.data.transcriptSegmentListRenderer.continuations = [{ nextContinuationData: { continuation: 'fixture-continuation' } }];
            if (config.malformedModel) window.panel.data.transcriptSegmentListRenderer.initialSegments.push({ unsupportedFixtureRenderer: { text: 'Unknown transcript content' } });
            if (config.chapterModel) window.panel.data.transcriptSegmentListRenderer.initialSegments.unshift({ transcriptSectionHeaderRenderer: { title: { simpleText: 'Chapter heading' } } });
            if (!config.noRows) document.querySelector('#segments').innerHTML =
                '<ytd-transcript-segment-renderer><span class="segment-text">Only the visible subset</span></ytd-transcript-segment-renderer>';
            window.ytInitialPlayerResponse = {
                videoDetails: { videoId: 'fixture-video' },
                captions: { playerCaptionsTracklistRenderer: { captionTracks: config.tracks || [] } }
            };
            if (config.selectedLanguage) document.querySelector('#label-text').textContent = config.selectedLanguage;
            window.showPanel = () => {
                window.panel.style.display = 'block';
                window.panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
            };
            document.querySelector('#native-open').addEventListener('click', () => {
                window.nativeOpenCalls++;
                if (!config.openFailure) window.showPanel();
            });
            document.querySelector('#native-close').addEventListener('click', () => {
                window.panel.style.display = 'none';
                window.panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
            });
            if (config.nativeHidden) {
                const button = document.querySelector('#native-share');
                button.hidden = true;
                button.disabled = true;
                button.tabIndex = -1;
                button.setAttribute('aria-hidden', 'true');
            }
            window.savedActionRow = document.querySelector('#top-level-buttons-computed');
            window.savedShare = document.querySelector('#native-share');
            if (config.overflowShare) {
                document.getElementById('share-slot').remove();
                const overflow = document.createElement('span');
                overflow.id = 'button-shape';
                overflow.innerHTML = '<button aria-label="More actions" class="ytSpecButtonShapeNextHost ytSpecButtonShapeNextIconButton"><span class="ytSpecButtonShapeNextIcon"></span></button>';
                document.getElementById('actions').append(overflow);
            }
            if (config.delayedActions) window.savedActionRow.remove();
            if (config.delayedShare) window.savedShare.remove();
            if (config.lateVideoId) document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'previous-video');
            if (config.unhydratedShare) {
                const renderer = document.createElement('button-view-model');
                window.savedShare.setAttribute('aria-label', 'Partager');
                window.savedShare.textContent = 'Partager';
                window.savedShare.parentElement.append(renderer);
                renderer.append(window.savedShare);
                window.lateRenderer = renderer;
            }
            if (config.flexibleShare || config.emptyFlexibleRow) {
                const flexible = document.createElement('div');
                flexible.id = 'flexible-item-buttons';
                document.querySelector('#actions').append(flexible);
                window.flexibleRow = flexible;
                if (config.flexibleShare) flexible.append(document.getElementById('share-slot'));
            }
            if (config.nativeMenu) {
                const actions = document.getElementById('actions');
                const inner = document.createElement('div');
                inner.id = 'actions-inner';
                const anchor = document.createElement('div');
                anchor.id = 'menu';
                const menu = document.createElement('ytd-menu-renderer');
                menu.append(...actions.childNodes);
                anchor.append(menu);
                inner.append(anchor);
                actions.append(inner);
            }
        }, options);
        if (options.clocked) await page.clock.install();
        await page.addScriptTag({ content: source });
        await run(page, warnings);
        assert.deepEqual(errors, [], 'The transcript controls must not cause uncaught page errors.');
        assert.deepEqual(requests, [], 'All network activity must remain inside the isolated fixture.');
    } finally {
        await context.close();
    }
}

async function open(page, native = false) {
    await page.locator(native ? '#native-open' : action).click();
    await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-copy')));
}

async function copyAndWait(page) {
    await page.locator(copy).click();
    await page.waitForFunction(() => window.clipboardWrites.length > 0);
}

function track(language, url = 'https://www.youtube.com/api/timedtext?v=fixture-video') {
    return { baseUrl: url, name: { simpleText: language }, languageCode: language === 'English' ? 'en' : 'fr', vssId: language === 'English' ? '.en' : '.fr' };
}

// YouTube's modern transcript stores whole chapter sections in the backing
// list even when it has only rendered a subset of their timeline rows.
function modernTranscript(lines) {
    return { sectionListRenderer: { targetId: 'PAmodern_transcript_view', contents: [
        { itemSectionRenderer: {
            header: { macroMarkersPanelItemViewModel: { item: { timelineChapterViewModel: { title: 'Chapter heading' } } } },
            contents: lines.map((text, index) => ({ macroMarkersPanelItemViewModel: { item: {
                timelineItemViewModel: { contentItems: [{ transcriptSegmentViewModel: {
                    timestamp: `0:${String(index).padStart(2, '0')}`,
                    ...(index % 2 ? { simpleText: text } : { attributedText: { content: text } })
                } }] }
            } } }))
        } }
    ] } };
}

async function setModernTranscript(page, model) {
    await page.evaluate(model => {
        window.panel.data = { content: model };
        const renderer = document.querySelector('ytd-transcript-renderer');
        const list = document.createElement('yt-section-list-renderer');
        list.data = model.sectionListRenderer || model.macroMarkersListRenderer;
        renderer.replaceWith(list);
        const row = document.createElement('transcript-segment-view-model');
        row.textContent = 'Only the visible subset';
        list.append(row);
    }, model);
}

test('Copy reads the complete native modern transcript model instead of only visible rows', async () => {
    const lines = ['First modern line', 'Repeated speech', 'Repeated speech', '1:23', '你好', 'Final modern line'];
    await fixture(async page => {
        await setModernTranscript(page, modernTranscript(lines));
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), [lines.join('\n')]);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
    });
});

test('Copy accepts the native unwrapped legacy segment-list data', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.panel.data = {};
            document.querySelector('ytd-transcript-renderer').data = window.makeModel(['Native direct list']).transcriptSegmentListRenderer;
        });
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Native direct list']);
    });
});

test('Copy reads whole modern lists owned only by the native section renderer', async () => {
    await fixture(async page => {
        await setModernTranscript(page, modernTranscript(['Native owner first', 'Native owner final']));
        await page.evaluate(() => { window.panel.data = {}; });
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Native owner first\nNative owner final']);
    });
});

test('modern chapter content and macro-marker lists preserve complete speech order', async () => {
    await fixture(async page => {
        const list = modernTranscript(['First chapter line', 'Final chapter line']).sectionListRenderer;
        const items = list.contents[0].itemSectionRenderer.contents.map(item => item.macroMarkersPanelItemViewModel.item);
        list.contents = [{ macroMarkersPanelItemViewModel: { item: {
            timelineChapterViewModel: { title: 'Exclude chapter title', contents: items }
        } } }];
        await setModernTranscript(page, { macroMarkersListRenderer: list });
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['First chapter line\nFinal chapter line']);
    });
});

test('continuations inside modern timeline items prevent partial copying', async () => {
    await fixture(async page => {
        const model = modernTranscript(['Only the first page']);
        model.sectionListRenderer.contents[0].itemSectionRenderer.contents[0]
            .macroMarkersPanelItemViewModel.item.timelineItemViewModel.continuations = [{ nextContinuationData: {} }];
        await setModernTranscript(page, model);
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    });
});

test('replaced modern list contents cancel a pending caption fallback before copying', async () => {
    await fixture(async page => {
        await setModernTranscript(page, modernTranscript(['Earlier native model']));
        await page.evaluate(() => {
            const search = document.createElement('input');
            search.value = 'filtered';
            window.panel.append(search);
        });
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => window.captionRequests.length === 1);
        await page.evaluate(() => {
            window.panel.data.content.sectionListRenderer.contents = [];
            window.resolveFetch();
        });
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    }, { tracks: [track('English')], fetchMode: 'pending' });
});

test('modern pagination and unsupported speech cannot report partial copy success', async () => {
    for (const malformed of [false, true]) {
        await fixture(async page => {
            const model = modernTranscript(['Valid beginning']);
            if (malformed) model.sectionListRenderer.contents[0].itemSectionRenderer.contents.push({ unknownSpeechViewModel: { text: 'Unrecognized ending' } });
            else model.sectionListRenderer.contents.push({ continuationItemViewModel: { continuationEndpoint: {} } });
            await setModernTranscript(page, model);
            await open(page);
            await page.locator(copy).click();
            await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
            assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        });
    }
});

test('Transcript remains available when Share is only in the overflow menu', async () => {
    await fixture(async page => {
        const button = page.locator(action);
        await button.waitFor();
        assert.equal(await button.innerText(), 'Transcript');
        assert.equal(await button.getAttribute('aria-label'), 'Transcript');
        assert.equal(await button.evaluate(node => node.classList.contains('ytSpecButtonShapeNextIconButton')), false);
        assert.equal(await button.evaluate(node => node.parentElement.parentElement.id), 'native-vote');
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { overflowShare: true });
});

test('the overflow fallback stays connected when Share returns after startup retries', async () => {
    await fixture(async page => {
        await page.locator(action).waitFor();
        await page.evaluate(() => { window.originalAction = document.getElementById('yt-native-transcript-action'); });
        await page.clock.runFor(5000);
        await page.evaluate(() => {
            const slot = document.createElement('span');
            slot.id = 'returning-share';
            slot.append(window.savedShare);
            window.flexibleRow.append(slot);
        });
        await page.waitForFunction(() => document.getElementById('returning-share'));
        assert.equal(await page.evaluate(() => window.originalAction === document.getElementById('yt-native-transcript-action')), true);
        assert.equal(await page.locator(action).count(), 1);
    }, { overflowShare: true, emptyFlexibleRow: true, clocked: true });
});

test('native indexed shrink and rebuild cycles preserve native controls and Transcript focus', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.locator(action).focus();
        const result = await page.evaluate(async () => {
            const button = document.getElementById('yt-native-transcript-action');
            const slot = button.parentElement;
            const menu = document.querySelector('ytd-menu-renderer');
            const flexible = document.getElementById('flexible-item-buttons');
            const share = flexible.firstElementChild;
            const counts = [];
            const nativeQuery = document.querySelector.bind(document);
            window.actionQueries = 0;
            document.querySelector = selector => {
                if (selector.includes('ytd-watch-metadata')) window.actionQueries++;
                return nativeQuery(selector);
            };
            for (let index = 0; index < 40; index++) {
                flexible.children[0]?.remove();
                await Promise.resolve();
                await Promise.resolve();
                flexible.insertBefore(share, flexible.children[0] || null);
                await Promise.resolve();
                await Promise.resolve();
                counts.push(flexible.querySelectorAll('button').length);
            }
            return { counts, queries: window.actionQueries,
                outsideLists: ![...menu.querySelectorAll('#top-level-buttons-computed, #flexible-item-buttons')].some(row => [...row.children].includes(slot)), host: slot.parentElement.id,
                afterVotes: slot.previousElementSibling?.localName === 'yt-smartimation',
                connected: button.isConnected, focused: document.activeElement === button,
                buttons: document.querySelectorAll('#yt-native-transcript-action').length };
        });
        assert.equal(result.outsideLists, true);
        assert.equal(result.host, 'native-vote');
        assert.equal(result.afterVotes, true);
        assert.ok(result.counts.every(count => count === 1));
        assert.equal(result.queries, 0);
        assert.equal(result.connected, true);
        assert.equal(result.focused, true);
        assert.equal(result.buttons, 1);
        await open(page);
    }, { nativeMenu: true, flexibleShare: true, clocked: true });
});

test('both native layouts preserve Like, Dislike, Transcript, Share order and alignment', async () => {
    for (const flexibleShare of [false, true]) {
        await fixture(async page => {
            await page.addStyleTag({ content: 'button {height:40px;box-sizing:border-box;display:inline-flex;align-items:center} svg {width:24px;height:24px} #top-level-buttons-computed {height:40px;margin-bottom:8px} #flexible-item-buttons {height:48px}' });
            const geometry = await page.evaluate(() => {
                const controls = ['Like', 'Dislike', 'Transcript', 'Share'].map(label =>
                    document.querySelector(`button[aria-label="${label}"]`).getBoundingClientRect());
                return controls.map(rect => ({ left: rect.left, right: rect.right, top: rect.top, height: rect.height }));
            });
            for (let index = 1; index < geometry.length; index++) {
                assert.ok(geometry[index].left >= geometry[index - 1].right, 'Controls must retain their original order without overlap');
                assert.equal(geometry[index].top, geometry[0].top);
                assert.equal(geometry[index].height, geometry[0].height);
            }
            const count = await page.evaluate(() => document.getElementById('top-level-buttons-computed').children.length);
            assert.equal(count, flexibleShare ? 1 : 2, 'The native fixed array must retain its original entries');
        }, { nativeMenu: true, flexibleShare });
    }
});

test('native lighting stays within Like/Dislike without bridging the Transcript gap', async () => {
    await fixture(async page => {
        await page.addStyleTag({ content: '#native-vote {position:relative} yt-light-shape {position:absolute;inset:0;pointer-events:none}' });
        await page.evaluate(() => {
            document.querySelector('#native-vote > yt-smartimation').append(document.createElement('yt-light-shape'));
        });
        const geometry = await page.evaluate(() => {
            const native = document.querySelector('#native-vote > yt-smartimation');
            const light = native.querySelector('yt-light-shape');
            const bounds = element => {
                const rect = element.getBoundingClientRect();
                return { left: rect.left, right: rect.right, top: rect.top, height: rect.height };
            };
            return { native: bounds(native), light: bounds(light),
                transcript: bounds(document.getElementById('yt-native-transcript-action')),
                contained: light.offsetParent === native };
        });
        assert.equal(geometry.contained, true, 'Native decoration must use its original group as its containing block');
        assert.deepEqual(geometry.light, geometry.native);
        assert.ok(geometry.light.right < geometry.transcript.left, 'Decoration must leave the button gap clear');
    }, { nativeMenu: true, flexibleShare: true });
});

test('native vote subtree updates preserve Transcript and navigation restores native host styling', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.locator(action).focus();
        const updated = await page.evaluate(() => {
            const button = document.getElementById('yt-native-transcript-action');
            const host = document.getElementById('native-vote');
            host.querySelector('yt-smartimation').replaceChildren(document.createElement('button'));
            return { same: button === document.getElementById('yt-native-transcript-action'),
                focused: document.activeElement === button, display: getComputedStyle(host).display };
        });
        assert.equal(updated.same, true);
        assert.equal(updated.focused, true);
        assert.equal(updated.display, 'flex');
        await page.evaluate(() => document.getElementById('native-vote').append(document.createElement('span')));
        await page.waitForFunction(() => document.getElementById('native-vote').lastElementChild?.hasAttribute('data-yt-native-transcript-action'));
        assert.equal(await page.locator(action).evaluate(button => document.activeElement === button), true);
        await page.evaluate(() => window.dispatchEvent(new Event('yt-navigate-start')));
        assert.equal(await page.locator(action).count(), 0);
        assert.equal(await page.locator('#native-vote').evaluate(host => host.hasAttribute('data-yt-native-transcript-host')), false);
        assert.equal(await page.locator('#native-vote').evaluate(host => getComputedStyle(host).display), 'block');
    }, { nativeMenu: true, flexibleShare: true, clocked: true });
});

test('replacing the native menu or action host recovers exactly one isolated shortcut', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.evaluate(() => {
            window.originalAction = document.getElementById('yt-native-transcript-action');
            const menu = document.querySelector('ytd-menu-renderer');
            menu.replaceWith(menu.cloneNode(true));
        });
        await page.waitForFunction(() => document.querySelector('[data-yt-native-transcript-action]')?.parentElement?.isConnected);
        assert.equal(await page.locator(action).count(), 1);
        await page.evaluate(() => {
            const host = document.getElementById('actions');
            const replacement = host.cloneNode(true);
            replacement.querySelector('[data-yt-native-transcript-action]').remove();
            host.replaceWith(replacement);
        });
        await page.locator(action).waitFor();
        assert.equal(await page.locator(action).count(), 1);
        assert.equal(await page.locator(action).evaluate(button => button.parentElement.parentElement.id), 'native-vote');
        await open(page);
    }, { nativeMenu: true, clocked: true });
});

test('native action and copy controls retain placement and safe button semantics', async () => {
    await fixture(async page => {
        assert.equal(await page.locator(action).count(), 1);
        const state = await page.locator(action).evaluate(button => ({
            afterVotes: button.parentElement.previousElementSibling?.localName === 'yt-smartimation',
            hidden: button.hidden, disabled: button.disabled, tabindex: button.tabIndex,
            type: button.type, label: button.getAttribute('aria-label'),
            handlers: [button, ...button.querySelectorAll('*')].flatMap(node => [...node.attributes].filter(attr => /^on/i.test(attr.name)).map(attr => attr.name)),
            nativeAttrs: ['data-command', 'command', 'aria-controls', 'aria-hidden'].filter(attr => button.hasAttribute(attr)),
            copiedIds: [...button.querySelectorAll('[id]')].map(node => node.id)
        }));
        assert.equal(state.afterVotes, true);
        assert.equal(state.hidden, false);
        assert.equal(state.disabled, false);
        assert.equal(state.tabindex, 0);
        assert.equal(state.type, 'button');
        assert.equal(state.label, 'Transcript');
        assert.deepEqual(state.handlers, []);
        assert.deepEqual(state.nativeAttrs, []);
        assert.ok(!state.copiedIds.includes('native-icon'));
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
        assert.equal(await page.evaluate(() => window.nativeHandlerCalls), 0);
        assert.equal(await page.locator(copy).evaluate(button => button.parentElement.nextElementSibling?.id === 'visibility-button'), true);
    }, { nativeHidden: true });
});

test('model copy preserves short, repeated, timestamp-looking, and Unicode speech without fetching', async () => {
    const lines = ['Hi', 'Hi', '1:23', '你好', 'Final line'];
    await fixture(async page => {
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), [lines.join('\n')]);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
        await page.waitForFunction(() => /copied/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.equal(await page.locator('[role="status"]').count() > 0, true);
    }, { lines, tracks: [track('English')] });
});

test('a complete one-word model remains a valid transcript even without rendered rows', async () => {
    await fixture(async page => {
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Hi']);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
    }, { lines: ['Hi'], noRows: true });
});

test('YouTube native opening also installs Copy and repeat initialization does not duplicate actions', async () => {
    await fixture(async page => {
        await open(page, true);
        await page.addScriptTag({ content: source });
        await page.evaluate(() => document.dispatchEvent(new Event('yt-page-data-updated')));
        await page.waitForTimeout(40);
        assert.equal(await page.locator(action).count(), 1);
        assert.equal(await page.locator(copy).count(), 1);
        await copyAndWait(page);
        assert.equal(await page.evaluate(() => window.clipboardWrites.length), 1);
    });
});

test('copy waits for GM clipboard completion and repeated clicks do not overlap', async () => {
    await fixture(async page => {
        await open(page);
        await copyAndWait(page);
        assert.equal(await page.locator(copy).getAttribute('aria-busy'), 'true');
        assert.doesNotMatch(await page.locator(copy).getAttribute('aria-label'), /copied/i);
        await page.evaluate(() => document.querySelector('#yt-native-transcript-copy').click());
        assert.equal(await page.evaluate(() => window.clipboardWrites.length), 1);
        await page.evaluate(() => window.confirmClipboard());
        await page.waitForFunction(() => /copied/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
    }, { clipboardMode: 'pending' });
});

test('caption fallback fetches only the exactly selected native language with safe request options', async () => {
    await fixture(async page => {
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Bonjour']);
        const requests = await page.evaluate(() => window.captionRequests);
        assert.equal(requests.length, 1);
        assert.equal(new URL(requests[0].url).searchParams.get('lang'), 'fr');
        assert.equal(new URL(requests[0].url).searchParams.get('fmt'), 'json3');
        assert.equal(requests[0].credentials, 'same-origin');
        assert.equal(requests[0].redirect, 'error');
    }, { noModel: true, selectedLanguage: 'French', tracks: [track('English'), track('French', 'https://www.youtube.com/api/timedtext?v=fixture-video&lang=fr')], captionJSON: { events: [{ segs: [{ utf8: 'Bonjour' }] }] } });
});

test('ambiguous caption language and incomplete DOM rows cannot silently copy partial or different text', async () => {
    for (const tracks of [[], [track('French'), track('German')]]) await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed|unavailable/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
    }, { noModel: true, selectedLanguage: 'English', tracks });
});

test('caption URL validation blocks external origins, wrong videos, and unexpected endpoints', async () => {
    for (const url of [
        'https://example.invalid/api/timedtext?v=fixture-video',
        'http://www.youtube.com/api/timedtext?v=fixture-video',
        'https://www.youtube.com/api/timedtext?v=other-video',
        'https://www.youtube.com/youtubei/v1/get_transcript?v=fixture-video'
    ]) await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed|unavailable/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
    }, { noModel: true, tracks: [track('English', url)] });
});

test('model continuation prevents partial success and uses the complete selected caption instead', async () => {
    await fixture(async page => {
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Complete fallback']);
        assert.equal(await page.evaluate(() => window.captionRequests.length), 1);
    }, { continuation: true, tracks: [track('English')], captionJSON: { events: [{ segs: [{ utf8: 'Complete fallback' }] }] } });
});

test('unknown model entries reject partial text while chapter headings do not become speech', async () => {
    for (const malformedModel of [false, true]) await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        if (malformedModel) {
            await page.waitForFunction(() => /failed|unavailable/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
            assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        } else {
            await page.waitForFunction(() => window.clipboardWrites.length > 0);
            assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['First complete line\nSecond complete line']);
        }
    }, malformedModel ? { malformedModel } : { chapterModel: true });
});

test('navigation and pagehide abort caption fetches before stale clipboard writes', async () => {
    for (const pageHide of [false, true]) await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => window.captionRequests.length > 0);
        await page.evaluate(hide => {
            window.staleCopy = document.querySelector('#yt-native-transcript-copy');
            if (hide) window.dispatchEvent(new PageTransitionEvent('pagehide'));
            else {
                document.dispatchEvent(new Event('yt-navigate-start'));
                history.replaceState(null, '', '/watch?v=next-video');
                document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'next-video');
            }
            window.resolveFetch();
            window.staleCopy.click();
        }, pageHide);
        await page.waitForTimeout(40);
        assert.equal(await page.evaluate(() => window.fetchAborted), true);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.equal(await page.locator(action).count(), 0);
        assert.equal(await page.locator(copy).count(), 0);
    }, { noModel: true, tracks: [track('English')], fetchMode: 'pending' });
});

test('hidden or stale native panels cannot be copied by retained controls', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            window.staleCopy = document.querySelector('#yt-native-transcript-copy');
            window.panel.style.display = 'none';
            window.panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
            window.staleCopy.click();
        });
        await page.waitForTimeout(40);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
    });
});

test('pending opening resists repeated clicks and navigation removes retained action ownership', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.staleAction = document.querySelector('#yt-native-transcript-action');
            window.staleAction.click();
            window.staleAction.click();
        });
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
        assert.equal(await page.locator(action).getAttribute('aria-busy'), 'true');
        await page.evaluate(() => {
            document.dispatchEvent(new Event('yt-navigate-start'));
            window.showPanel();
            window.staleAction.click();
        });
        await page.waitForTimeout(80);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
        assert.equal(await page.locator(action).count(), 0);
        assert.equal(await page.locator(copy).count(), 0);
    }, { openFailure: true });
});

test('clipboard and fetch rejection show useful feedback without logging sensitive exception details', async () => {
    for (const clipboardMode of ['throw', 'immediate']) await fixture(async (page, warnings) => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed|unavailable/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.ok(warnings.every(message => !message.includes('fixture-sensitive-error-details')));
        assert.equal(await page.locator(copy).getAttribute('aria-busy'), 'false');
    }, clipboardMode === 'throw' ? { clipboardMode } : { noModel: true, tracks: [track('English')], fetchMode: 'reject' });
});

test('keyboard controls work while settled observation avoids native menu descendants', async () => {
    await fixture(async page => {
        await page.locator(action).focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-copy')));
        await page.locator(copy).focus();
        await page.keyboard.press('Space');
        await page.waitForFunction(() => window.clipboardWrites.length > 0);
        assert.equal(await page.evaluate(() => window.intervalCreations), 0);
        // Playwright observes the document for selector waits. The script's
        // discovery may observe action controls deeply before installation.
        const deepTargets = await page.evaluate(() => window.observerScopes
            .filter(scope => scope.subtree && scope.tag !== '#document').map(scope => scope.id));
        assert.ok(deepTargets.length > 0);
        assert.ok(deepTargets.every(id => id === 'actions'));
    });
});

test('a child transcript model takes priority over an older panel model', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            document.querySelector('ytd-transcript-renderer').data = window.makeModel(['Current child transcript']);
        });
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Current child transcript']);
    });
});

test('a changed language cannot reuse the previous language model while new data loads', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            const item = document.createElement('span');
            item.setAttribute('aria-selected', 'true');
            item.textContent = 'French';
            document.querySelector('#language-selection').replaceWith(item);
        });
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    });
});

test('caption fetch completion cannot copy after the selected language changes', async () => {
    await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => window.captionRequests.length > 0);
        await page.evaluate(() => {
            document.querySelector('#language-selection').textContent = 'French';
            window.resolveFetch();
        });
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    }, { noModel: true, tracks: [track('English')], fetchMode: 'pending' });
});

test('a search-filtered model cannot report its subset as the whole transcript', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            const input = document.createElement('input');
            input.value = 'Filtered query';
            window.panel.append(input);
        });
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    });
});

test('back-forward cache restoration reinstalls the controls for the same transcript', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-copy')));
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['First complete line\nSecond complete line']);
    });
});

test('navigation ignores old panel data until the new video list replaces it', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            document.dispatchEvent(new Event('yt-navigate-start'));
            history.replaceState(null, '', '/watch?v=next-video');
            document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'next-video');
            document.dispatchEvent(new Event('yt-navigate-finish'));
        });
        assert.equal(await page.locator(copy).count(), 0);
        await page.evaluate(() => {
            window.panel.data.transcriptSegmentListRenderer.initialSegments = window.makeModel(['New video transcript']).transcriptSegmentListRenderer.initialSegments;
            document.dispatchEvent(new Event('yt-page-data-updated'));
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-copy')));
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['New video transcript']);
    });
});

test('a stalled caption request is aborted and returns useful failure feedback', async () => {
    await fixture(async page => {
        await page.clock.install();
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => window.captionRequests.length > 0);
        await page.clock.fastForward(15001);
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.equal(await page.evaluate(() => window.fetchAborted), true);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.equal(await page.locator(copy).getAttribute('aria-busy'), 'false');
    }, { noModel: true, tracks: [track('English')], fetchMode: 'pending' });
});

test('a malformed caption segment cannot silently produce a partial transcript', async () => {
    await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    }, { noModel: true, tracks: [track('English')], captionJSON: { events: [
        { segs: [{ utf8: 'Only the first part' }] }, { segs: [{ unsupportedText: 'Missing second part' }] }
    ] } });
});

test('native Share command discovery works when the interface label is localized', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            document.querySelector('[data-yt-native-transcript-action]').remove();
            const share = document.querySelector('#native-share');
            share.textContent = 'Partager';
            share.setAttribute('aria-label', 'Partager');
            const renderer = document.createElement('button-view-model');
            renderer.data = { onTap: { serialCommand: { commands: [{ innertubeCommand: { shareEntityServiceEndpoint: {} } }] } } };
            share.parentElement.append(renderer);
            renderer.append(share);
            document.dispatchEvent(new Event('yt-page-data-updated'));
        });
        assert.equal(await page.locator(action).count(), 1);
        assert.equal(await page.locator(action).evaluate(button => button.parentElement.parentElement.id === 'native-vote'), true);
    });
});

test('page scripts cannot invoke the privileged clipboard operation with synthetic clicks', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => document.querySelector('#yt-native-transcript-copy').click());
        await page.waitForTimeout(30);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        assert.deepEqual(await page.evaluate(() => window.captionRequests), []);
        await copyAndWait(page);
        assert.equal(await page.evaluate(() => window.clipboardWrites.length), 1);
    });
});

test('successive language changes cannot reuse a newly loaded earlier language', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            window.panel.data = window.makeModel(['French data']);
            document.querySelector('#language-selection').textContent = 'French';
        });
        await page.locator('#language-selection').click();
        await page.evaluate(() => document.querySelector('#language-selection').textContent = 'English');
        await page.locator(copy).click();
        await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    });
});

test('long models preserve all speech and still reject pagination after thousands of segments', async () => {
    const lines = Array.from({ length: 3000 }, (_, index) => `Transcript line ${index}`);
    for (const continuation of [false, true]) await fixture(async page => {
        await open(page);
        await page.locator(copy).click();
        if (continuation) {
            await page.waitForFunction(() => /failed/i.test(document.querySelector('#yt-native-transcript-copy')?.getAttribute('aria-label')));
            assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
        } else {
            await page.waitForFunction(() => window.clipboardWrites.length > 0);
            assert.deepEqual(await page.evaluate(() => window.clipboardWrites), [lines.join('\n')]);
        }
    }, { lines, continuation });
});

test('late action-row creation recovers without another YouTube navigation event', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => document.querySelector('#actions').append(window.savedActionRow));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { delayedActions: true, clocked: true });
});

test('delayed Share hydration recovers after startup retries expire', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => document.querySelector('#share-slot').append(window.savedShare));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
    }, { delayedShare: true, clocked: true });
});

test('a late current video-id recovers after startup retries expire', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'fixture-video'));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
    }, { lateVideoId: true, clocked: true });
});

test('a settled action row is repaired when YouTube replaces it later', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        await page.evaluate(() => {
            const row = document.querySelector('#top-level-buttons-computed');
            const replacement = row.cloneNode(true);
            row.replaceWith(replacement);
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { clocked: true });
});

test('late native renderer data gets a short hydration window after its row arrives', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        await page.evaluate(() => {
            window.savedShare.setAttribute('aria-label', 'Partager');
            window.savedShare.textContent = 'Partager';
            const renderer = document.createElement('button-view-model');
            window.savedShare.parentElement.append(renderer);
            renderer.append(window.savedShare);
            document.querySelector('#actions').append(window.savedActionRow);
            window.lateRenderer = renderer;
        });
        await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            window.lateRenderer.data = { onTap: { serialCommand: { commands: [
                { innertubeCommand: { shareEntityServiceEndpoint: {} } }
            ] } } };
        });
        await page.clock.fastForward(500);
        assert.equal(await page.locator(action).count(), 1);
    }, { delayedActions: true, clocked: true });
});

test('settled structural recovery ignores player and transcript descendant churn', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const player = document.createElement('div');
            player.id = 'movie_player';
            document.querySelector('ytd-watch-flexy').append(player);
        });
        await page.waitForTimeout(30);
        await page.evaluate(() => {
            const nativeQuery = document.querySelector.bind(document);
            window.actionQueries = 0;
            document.querySelector = selector => {
                if (selector.includes('ytd-watch-metadata')) window.actionQueries++;
                return nativeQuery(selector);
            };
            const player = document.getElementById('movie_player');
            const rows = document.getElementById('segments');
            for (let index = 0; index < 50; index++) {
                player.append(document.createElement('span'));
                rows.append(document.createElement('ytd-transcript-segment-renderer'));
            }
        });
        await page.waitForTimeout(40);
        assert.equal(await page.evaluate(() => window.actionQueries), 0);
    }, { clocked: true });
});

test('pagehide stops structural repair until pageshow resumes it', async () => {
    await fixture(async page => {
        for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            document.querySelector('#actions').append(window.savedActionRow);
        });
        await page.clock.fastForward(1000);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
    }, { delayedActions: true, clocked: true });
});

async function expireStartup(page) {
    for (let elapsed = 0; elapsed < 6000; elapsed += 250) await page.clock.fastForward(250);
}

for (const wakeup of ['focus', 'visibilitychange']) test(`${wakeup} repairs late property-only Share hydration`, async () => {
    await fixture(async page => {
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(eventName => {
            window.lateRenderer.data = { iconName: 'SHARE' };
            if (eventName === 'focus') window.dispatchEvent(new Event('focus'));
            else document.dispatchEvent(new Event('visibilitychange'));
        }, wakeup);
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { clocked: true, unhydratedShare: true });
});

test('activation retries renderer data that hydrates after the tab receives focus', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => { window.lateRenderer.data = { iconName: 'SHARE' }; });
        await page.clock.fastForward(250);
        assert.equal(await page.locator(action).count(), 1);
    }, { clocked: true, unhydratedShare: true });
});

test('page data completion recovers a missing navigation-finish event on initial loading', async () => {
    await fixture(async page => {
        await page.evaluate(() => document.dispatchEvent(new Event('yt-navigate-start')));
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            window.panel.data = window.makeModel(['Newly hydrated transcript']);
            document.dispatchEvent(new Event('yt-page-data-updated'));
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { clocked: true });
});

test('foreground recovery waits for the new route and native video identity to agree', async () => {
    await fixture(async page => {
        await open(page);
        await page.evaluate(() => {
            window.staleCopy = document.querySelector('#yt-native-transcript-copy');
            document.dispatchEvent(new Event('yt-navigate-start'));
            window.dispatchEvent(new Event('focus'));
        });
        assert.equal(await page.locator(action).count(), 0, 'Focus must not revive the departing video.');
        await page.evaluate(() => {
            history.replaceState(null, '', '/watch?v=next-video');
            window.dispatchEvent(new Event('focus'));
        });
        assert.equal(await page.locator(action).count(), 0, 'A new URL alone must not revive old native data.');
        await page.evaluate(() => document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'next-video'));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
        assert.equal(await page.locator(copy).count(), 0, 'The previous transcript model must remain stale.');
        await page.evaluate(() => window.staleCopy.click());
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), []);
    }, { clocked: true });
});

test('page-data recovery remains armed when the native video-id updates later', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            document.dispatchEvent(new Event('yt-navigate-start'));
            history.replaceState(null, '', '/watch?v=next-video');
            document.dispatchEvent(new Event('yt-page-data-updated'));
        });
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'next-video'));
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
    }, { clocked: true });
});

test('hidden tabs and pagehide do not reactivate installation on focus or page-data events', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.evaluate(() => {
            window.lateRenderer.data = { iconName: 'SHARE' };
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
        });
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            Object.defineProperty(document, 'hidden', { configurable: true, value: false });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
            document.dispatchEvent(new Event('yt-page-data-updated'));
        });
        await page.clock.fastForward(1000);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        assert.equal(await page.locator(action).count(), 1);
    }, { clocked: true, unhydratedShare: true });
});

test('ordinary element focus does not restart settled installation', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.evaluate(() => {
            const nativeQuery = document.querySelector.bind(document);
            window.actionQueries = 0;
            document.querySelector = selector => {
                if (selector.includes('ytd-watch-metadata')) window.actionQueries++;
                return nativeQuery(selector);
            };
            document.getElementById('native-share').focus();
            document.getElementById('native-open').focus();
        });
        await page.clock.fastForward(1000);
        assert.equal(await page.evaluate(() => window.actionQueries), 0);
    }, { clocked: true });
});

test('fresh document load recovers initial navigation without YouTube completion events', async () => {
    await fixture(async page => {
        await page.evaluate(() => document.dispatchEvent(new Event('yt-navigate-start')));
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            window.panel.data = window.makeModel(['Fresh document transcript']);
            window.dispatchEvent(new Event('load'));
        });
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
        await copyAndWait(page);
        assert.deepEqual(await page.evaluate(() => window.clipboardWrites), ['Fresh document transcript']);
    }, { clocked: true });
});

test('Share in the native flexible container supplies a working isolated shortcut', async () => {
    await fixture(async page => {
        const button = page.locator(action);
        assert.equal(await button.count(), 1);
        assert.equal(await button.evaluate(button => button.parentElement.parentElement.id), 'native-vote');
        await open(page);
        assert.equal(await page.evaluate(() => window.nativeOpenCalls), 1);
    }, { flexibleShare: true });
});

test('Share arriving inside an existing flexible container recovers after startup expires', async () => {
    await fixture(async page => {
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            const outer = document.createElement('yt-button-view-model');
            outer.data = {};
            outer.polymerController = { data: { icon: { iconType: 'SHARE' } } };
            window.savedShare.textContent = 'Partager';
            window.savedShare.setAttribute('aria-label', 'Partager');
            outer.append(window.savedShare);
            window.flexibleRow.append(outer);
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).evaluate(button => button.parentElement.parentElement.id), 'native-vote');
        await open(page);
    }, { emptyFlexibleRow: true, delayedShare: true, clocked: true });
});

test('the shortcut stays connected while Share moves between native button containers', async () => {
    await fixture(async page => {
        await expireStartup(page);
        await page.evaluate(() => window.flexibleRow.append(document.getElementById('share-slot')));
        assert.equal(await page.locator(action).evaluate(button => button.parentElement.parentElement.id), 'native-vote');
        assert.equal(await page.locator(action).count(), 1);
        await page.evaluate(() => window.savedActionRow.append(document.getElementById('share-slot')));
        assert.equal(await page.locator(action).evaluate(button => button.parentElement.parentElement.id), 'native-vote');
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
    }, { emptyFlexibleRow: true, clocked: true });
});

test('late flexible-container creation inside an existing action wrapper recovers', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.flexiblePlaceholder = document.createElement('span');
            document.querySelector('#actions').append(window.flexiblePlaceholder);
        });
        await expireStartup(page);
        assert.equal(await page.locator(action).count(), 0);
        await page.evaluate(() => {
            const row = document.createElement('div');
            row.id = 'flexible-item-buttons';
            window.flexiblePlaceholder.append(row);
            row.append(window.savedShare);
        });
        await page.waitForFunction(() => Boolean(document.querySelector('#yt-native-transcript-action')), null, { timeout: 1500 });
        assert.equal(await page.locator(action).count(), 1);
        await open(page);
    }, { delayedShare: true, clocked: true });
});
