const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/youtube-scroll-preview-guard.user.js'), 'utf8');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

function card(id, kind = 'modern') {
    const content = `<ytd-thumbnail><a id="thumbnail" href="/watch?v=fixture-${id}" tabindex="0">
        <span class="image">${id}</span><button type="button" class="control" aria-label="Watch later">Later</button>
        </a></ytd-thumbnail><a class="title" href="/watch?v=fixture-${id}">Video ${id}</a>`;
    if (kind === 'modern') return `<yt-lockup-view-model><div class="ytLockupViewModelHost card" data-card="${id}">
        <a id="thumbnail" class="ytLockupViewModelContentImage" href="/watch?v=fixture-${id}" tabindex="0">
            <yt-thumbnail-view-model><div class="ytThumbnailViewModelImage image">${id}</div></yt-thumbnail-view-model>
        </a><button type="button" class="control" aria-label="Watch later">Later</button>
        <a class="title" href="/watch?v=fixture-${id}">Video ${id}</a></div></yt-lockup-view-model>`;
    if (kind === 'compact') return `<ytd-compact-video-renderer class="card" data-card="${id}">${content}</ytd-compact-video-renderer>`;
    const tag = kind === 'grid' ? 'ytd-grid-video-renderer' : kind === 'rich' ? 'ytd-rich-grid-media' : 'ytd-video-renderer';
    return `<${tag}><div id="dismissible" class="card" data-card="${id}">${content}</div></${tag}>`;
}

async function fixture(run, { kind = 'modern', nested = false, fallback = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const contents = `<div style="height:80px"></div>${card('a', kind)}${card('b', kind)}${card('c', kind)}<div style="height:1600px"></div>`;
    await context.route('**/*', route => route.request().isNavigationRequest() && new URL(route.request().url()).pathname === '/watch'
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Disposable watch fixture</title><p>Watch fixture</p>' })
        : route.request().url() === 'https://www.youtube.com/'
        ? route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>
            body {margin:0} ytd-app, yt-lockup-view-model, ytd-video-renderer, ytd-rich-grid-media,
            ytd-grid-video-renderer, ytd-thumbnail, yt-thumbnail-view-model {display:block}
            .card {position:relative;display:block;width:300px;height:220px;margin-left:80px;margin-bottom:20px;background:#ddd}
            ytd-thumbnail {height:170px} #thumbnail {display:block;position:relative;height:170px;color:inherit}
            .image {display:block;height:170px;background:#789} .title {display:block;height:40px}
            .control {position:absolute;top:10px;right:10px;z-index:2}
            ytd-moving-thumbnail-renderer, animated-thumbnail-overlay-view-model {display:block;position:absolute;inset:0;background:#f00;pointer-events:none}
            #scroller {height:650px;overflow:auto} #main-player {position:fixed;right:0;top:0}
            ytd-video-preview {display:block;position:fixed;left:500px;top:80px;width:220px;height:180px;background:#999}
            </style><ytd-app><video id="main-player"></video>${nested ? `<div id="scroller">${contents}</div>` : contents}</ytd-app>` })
        : route.abort());
    try {
        await page.goto('https://www.youtube.com/');
        await page.evaluate(({ fallback, inline }) => {
            window.preview = { current: null, opens: [], leaves: [], clicks: 0, controlHovers: 0, keys: 0, trustedMoves: [], otherActions: 0 };
            // Model the inspected lockup mouseenter/mouseleave controller and bubbling action router.
            window.bindCard = root => {
                const id = root.dataset.card;
                const thumbnail = root.querySelector('ytd-thumbnail, yt-thumbnail-view-model');
                let job;
                root.addEventListener('mouseenter', () => {
                    root.dataset.nativeHovered = 'true';
                    // Animated-only fixtures use a separate image path without inline-player actions.
                    if (!inline) return;
                    clearTimeout(job);
                    job = setTimeout(() => root.dispatchEvent(new CustomEvent('yt-action', {
                        bubbles: true, composed: true, detail: {
                            actionName: 'yt-open-video-preview-action', optionalAction: false,
                            args: [{ mediaRenderer: root.closest('yt-lockup-view-model, ytd-video-renderer, ytd-rich-grid-media, ytd-grid-video-renderer, ytd-compact-video-renderer'), thumbnail, isAutoplay: false }],
                            returnValue: [],
                        },
                    })), 80);
                });
                root.addEventListener('mouseleave', event => {
                    root.dataset.nativeHovered = 'false';
                    // The inline controller preserves playback when entering its portal.
                    if (event.relatedTarget instanceof Element && event.relatedTarget.closest('ytd-video-preview')) return;
                    clearTimeout(job);
                    window.preview.leaves.push(id);
                    root.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true,
                        detail: { actionName: 'yt-terminate-video-preview-action', args: null, returnValue: [] } }));
                });
                if (fallback) {
                    let imageJob;
                    let hovered = false;
                    const animatedTag = fallback === 'modern' ? 'animated-thumbnail-overlay-view-model' : 'ytd-moving-thumbnail-renderer';
                    const imageEnter = () => {
                        if (hovered) return;
                        hovered = true;
                        clearTimeout(imageJob);
                        imageJob = setTimeout(() => {
                            if (!thumbnail.querySelector(animatedTag)) {
                                const asset = document.createElement(animatedTag);
                                if (fallback === 'modern') {
                                    asset.className = 'ytAnimatedThumbnailOverlayViewModelHost';
                                    asset.append(document.createElement('img'));
                                }
                                (thumbnail.querySelector('a') || thumbnail).append(asset);
                            }
                        }, 150);
                    };
                    const imageLeave = () => {
                        hovered = false;
                        clearTimeout(imageJob);
                        thumbnail.querySelector(animatedTag)?.remove();
                    };
                    // Modern lockups pass external hover state from root mouseover to the thumbnail.
                    // This delay models image completion; it is not a claimed modern YouTube hover timer.
                    (fallback === 'modern' ? root : thumbnail).addEventListener(fallback === 'modern' ? 'mouseover' : 'mouseenter', imageEnter);
                    (fallback === 'modern' ? root : thumbnail).addEventListener('mouseleave', imageLeave);
                }
                root.querySelector('.control').addEventListener('mouseenter', () => window.preview.controlHovers++);
                root.querySelector('.control').addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); window.preview.clicks++; });
            };
            for (const root of document.querySelectorAll('[data-card]')) window.bindCard(root);
            document.querySelector('ytd-app').addEventListener('yt-action', event => {
                if (event.detail.actionName === 'yt-open-video-preview-action') {
                    const id = event.detail.args[0].thumbnail.closest('[data-card]').dataset.card;
                    window.preview.current = id;
                    window.preview.opens.push(id);
                } else if (event.detail.actionName === 'yt-terminate-video-preview-action') window.preview.current = null;
                else window.preview.otherActions++;
            });
            document.addEventListener('keydown', () => window.preview.keys++);
            document.addEventListener('pointermove', event => window.preview.trustedMoves.push({ trusted: event.isTrusted, x: event.clientX, y: event.clientY }));
            document.querySelector('#main-player').dataset.playing = 'true';
        }, { fallback, inline: kind !== 'compact' && fallback !== 'modern' });
        await page.addScriptTag({ content: source });
        await run(page);
        assert.deepEqual(errors, [], 'The userscript must not throw in the browser.');
    } finally { await context.close(); }
}

const quiet = page => page.waitForTimeout(210);
const state = page => page.evaluate(() => window.preview);
const move = (page, x = 130, y = 140) => page.mouse.move(x, y);
const modernAssets = 'animated-thumbnail-overlay-view-model';
const visibleModernAssets = page => page.evaluate(() => [...document.querySelectorAll('animated-thumbnail-overlay-view-model')].filter(element => {
    for (let node = element; node instanceof Element; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return element.getBoundingClientRect().width > 0;
}).length);
async function scroll(page, amount = 240, nested = false) {
    await page.mouse.wheel(0, amount);
    await page.waitForFunction(({ amount, nested }) => (nested ? document.querySelector('#scroller').scrollTop : window.scrollY) >= amount, { amount, nested });
}

for (const kind of ['modern', 'legacy', 'rich', 'grid']) {
    test(`${kind} cards retain intentional hover and rearm within the same card after scrolling`, async () => {
        await fixture(async page => {
            await move(page);
            await quiet(page);
            assert.equal((await state(page)).current, 'a');
            await scroll(page, 20);
            await quiet(page);
            assert.equal((await state(page)).current, null);
            await page.waitForTimeout(350);
            assert.equal((await state(page)).current, null, 'Stopping scroll does not rearm a stationary cursor.');
            await move(page, 132, 140);
            await quiet(page);
            assert.equal((await state(page)).current, 'a', 'Movement inside the same card restores its native hover delay.');
        }, { kind });
    });
}

test('scroll blocks pending previews and new cards passing under a stationary cursor', async () => {
    await fixture(async page => {
        await move(page);
        await scroll(page);
        await quiet(page);
        assert.equal(await page.evaluate(() => document.elementFromPoint(130, 140).closest('[data-card]').dataset.card), 'b');
        assert.deepEqual((await state(page)).opens, [], 'Neither the pending card nor the card scrolled underneath opens.');
        await move(page, 132, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'b');
    });
});

test('real pointer motion during repeated trackpad-sized scrolling stays blocked after momentum ends', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        for (let index = 0; index < 4; index++) {
            await page.mouse.wheel(0, 3);
            await move(page, 131 + index, 140);
            await page.waitForTimeout(25);
        }
        await quiet(page);
        assert.equal((await state(page)).current, null);
        await page.waitForTimeout(350);
        assert.equal((await state(page)).current, null);
        await move(page, 138, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'a');
    });
});

test('same-coordinate trusted moves and synthetic pointer movement cannot rearm previews', async () => {
    await fixture(async page => {
        await move(page);
        await scroll(page, 20);
        await quiet(page);
        await move(page);
        await page.evaluate(() => document.elementFromPoint(130, 140).dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, pointerType: 'mouse', clientX: 150, clientY: 140, movementX: 20,
        })));
        await quiet(page);
        assert.equal((await state(page)).current, null);
        assert.ok((await state(page)).trustedMoves.filter(event => event.trusted && event.x === 130 && event.y === 140).length >= 2,
            'Chromium delivered a trusted same-coordinate move, rather than this test only assuming one.');
        await move(page, 132, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'a');
    });
});

test('repeated scroll-only nested-container inertia stays blocked without wheel events', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        for (const amount of [80, 160, 240]) {
            await page.evaluate(amount => { document.querySelector('#scroller').scrollTop = amount; }, amount);
            await page.waitForTimeout(25);
            await move(page, 130 + amount / 80, 140);
        }
        await page.waitForFunction(() => document.querySelector('#scroller').scrollTop === 240);
        await quiet(page);
        assert.equal((await state(page)).current, null);
        await move(page, 136, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'b');
    }, { nested: true });
});

test('thumbnail link clicking navigates normally while previews are blocked', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await scroll(page, 20);
        const box = await page.locator('[data-card="a"] #thumbnail').boundingBox();
        await Promise.all([
            page.waitForURL('https://www.youtube.com/watch?v=fixture-a'),
            page.mouse.click(box.x + 50, box.y + 90),
        ]);
        assert.equal(await page.title(), 'Disposable watch fixture');
    });
});

test('dragging cannot rearm a preview until later button-free pointer movement', async () => {
    await fixture(async page => {
        await move(page);
        await scroll(page, 20);
        await quiet(page);
        // Real mouse input supplies the browser's buttons state.
        await page.mouse.down();
        await move(page, 134, 140);
        await quiet(page);
        assert.equal((await state(page)).current, null);
        await page.mouse.up();
        await quiet(page);
        assert.equal((await state(page)).current, null, 'Button release alone does not rearm.');
        await move(page, 136, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'a');
    });
});

test('scrolling terminates an ongoing preview when its controls are outside the card', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await page.evaluate(() => document.querySelector('ytd-app').append(document.createElement('ytd-video-preview')));
        await move(page, 550, 120);
        assert.equal((await state(page)).current, 'a', 'The native relatedTarget exception keeps the portal preview active.');
        await page.mouse.wheel(0, 20);
        await quiet(page);
        assert.equal((await state(page)).current, null, 'The guard retains the card reference after entering portal controls.');
    });
});

test('dynamic cards and SPA navigation retain the movement requirement', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await page.evaluate(html => {
            window.dispatchEvent(new CustomEvent('yt-navigate-start'));
            document.querySelector('[data-card="a"]').outerHTML = html;
            window.bindCard(document.querySelector('[data-card="dynamic"]'));
            window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
            const root = document.querySelector('[data-card="dynamic"]');
            root.dispatchEvent(new MouseEvent('mouseenter', { clientX: 130, clientY: 140 }));
        }, card('dynamic'));
        await quiet(page);
        assert.equal((await state(page)).current, null);
        await move(page, 132, 140);
        await quiet(page);
        assert.equal((await state(page)).current, 'dynamic');
    });
});

test('thumbnail control hover, clicks, keyboard activation, and scrolling remain available while blocked', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await scroll(page, 20);
        assert.equal(await page.locator('[data-card="a"]').getAttribute('data-native-hovered'), 'true',
            'Scrolling closes the preview without removing native card hover state needed by controls.');
        const box = await page.locator('[data-card="a"] .control').boundingBox();
        await page.mouse.move(box.x + 5, box.y + 5);
        await page.mouse.click(box.x + 5, box.y + 5);
        await page.locator('[data-card="a"] .control').focus();
        await page.keyboard.press('Enter');
        const current = await state(page);
        assert.ok(current.controlHovers > 0);
        assert.equal(current.clicks, 2);
        assert.ok(current.keys > 0);
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Watch later');
        assert.equal(await page.locator('#main-player').getAttribute('data-playing'), 'true');
        assert.ok(await page.evaluate(() => window.scrollY > 0));
    });
});

test('a delayed open action stays blocked after quiet time while unrelated actions still route', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await scroll(page, 20);
        await quiet(page);
        await page.evaluate(() => {
            const root = document.querySelector('[data-card="a"]');
            const emit = (actionName, args) => root.dispatchEvent(new CustomEvent('yt-action', {
                bubbles: true, composed: true, detail: { actionName, args, optionalAction: false, returnValue: [] },
            }));
            emit('yt-open-video-preview-action', [{ mediaRenderer: root.parentElement, thumbnail: root.querySelector('ytd-thumbnail, yt-thumbnail-view-model'), isAutoplay: false }]);
            emit('fixture-thumbnail-control-action', []);
        });
        const current = await state(page);
        assert.equal(current.current, null);
        assert.deepEqual(current.opens, ['a']);
        assert.equal(current.otherActions, 1);
    });
});

test('ctrl-wheel and zero-delta wheel events do not invalidate a preview', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await page.evaluate(() => {
            const target = document.elementFromPoint(130, 140);
            target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 1, ctrlKey: true }));
            target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaX: 0, deltaY: 0 }));
        });
        await quiet(page);
        assert.equal((await state(page)).current, 'a');
    });
});

test('moving thumbnail fallback stays visually hidden until post-scroll pointer movement', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        assert.equal(await page.locator('[data-card="a"] ytd-moving-thumbnail-renderer').count(), 1);
        await scroll(page);
        await quiet(page);
        const visible = () => page.evaluate(() => [...document.querySelectorAll('ytd-moving-thumbnail-renderer')].filter(element => {
            for (let node = element; node instanceof Element; node = node.parentElement) {
                const style = getComputedStyle(node);
                if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
            }
            return element.getBoundingClientRect().width > 0;
        }).length);
        assert.equal(await visible(), 0);
        await move(page, 132, 140);
        await quiet(page);
        assert.equal(await visible(), 1);
    }, { kind: 'compact', fallback: true });
});

test('modern animated recommendation previews passing under a stationary cursor stay hidden after scrolling', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        assert.equal(await visibleModernAssets(page), 1);
        assert.deepEqual((await state(page)).opens, [], 'Modern animated images do not emit inline-player actions.');
        await scroll(page);
        await quiet(page);
        assert.equal(await page.locator('[data-card="b"] ' + modernAssets).count(), 1, 'The native modern root hover rendered its animated asset.');
        assert.equal(await visibleModernAssets(page), 0, 'The guard must cover modern animated overlays as well as the legacy moving renderer.');
        await page.waitForTimeout(350);
        assert.equal(await visibleModernAssets(page), 0, 'Quiet time alone must not expose the animated asset.');
        await move(page, 132, 140);
        assert.equal(await page.locator('[data-card="b"] ' + modernAssets).count(), 0, 'Movement resets the native image lifecycle before it restarts.');
        await quiet(page);
        assert.equal(await visibleModernAssets(page), 1);
    }, { fallback: 'modern' });
});

test('modern animated previews rebuild on same-card movement and retain thumbnail controls', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await page.locator('[data-card="a"] ' + modernAssets).evaluate(asset => { asset.dataset.previousAnimation = 'true'; });
        await scroll(page, 20);
        await quiet(page);
        await move(page, 132, 140);
        assert.equal(await page.locator('[data-card="a"] ' + modernAssets).count(), 0, 'An already loaded animation must not be exposed without a native reset.');
        await quiet(page);
        assert.equal(await visibleModernAssets(page), 1, 'Root mouseover restores externally supplied modern thumbnail hover state.');
        assert.equal(await page.locator('[data-card="a"] ' + modernAssets).getAttribute('data-previous-animation'), null,
            'Rearming creates a new native animated asset instead of revealing the previous instance.');
        await page.mouse.wheel(0, 2);
        const box = await page.locator('[data-card="a"] .control').boundingBox();
        await page.mouse.move(box.x + 5, box.y + 5);
        await page.mouse.click(box.x + 5, box.y + 5);
        assert.equal((await state(page)).clicks, 1);
        assert.ok((await state(page)).controlHovers > 0);
        assert.deepEqual((await state(page)).opens, []);
    }, { fallback: 'modern' });
});

test('new modern animated recommendations after SPA navigation require movement', async () => {
    await fixture(async page => {
        await move(page);
        await quiet(page);
        await page.evaluate(html => {
            window.dispatchEvent(new CustomEvent('yt-navigate-start'));
            document.querySelector('[data-card="a"]').outerHTML = html;
            const root = document.querySelector('[data-card="dynamic"]');
            window.bindCard(root);
            window.dispatchEvent(new CustomEvent('yt-navigate-finish'));
            root.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 130, clientY: 140 }));
        }, card('dynamic'));
        await quiet(page);
        assert.equal(await page.locator('[data-card="dynamic"] ' + modernAssets).count(), 1);
        assert.equal(await visibleModernAssets(page), 0);
        await move(page, 132, 140);
        await quiet(page);
        assert.equal(await visibleModernAssets(page), 1);
        assert.deepEqual((await state(page)).opens, []);
    }, { fallback: 'modern' });
});

test('duplicate initialization and BFCache preserve one guard, while final pagehide removes it', async () => {
    await fixture(async page => {
        await page.addScriptTag({ content: source });
        await move(page);
        await quiet(page);
        await scroll(page, 20);
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        await quiet(page);
        await move(page, 132, 140);
        await quiet(page);
        assert.deepEqual((await state(page)).opens, ['a', 'a'], 'Reinitialization must not duplicate native hover replay.');
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
        await scroll(page, 40);
        await page.evaluate(() => document.querySelector('[data-card="a"]').dispatchEvent(new MouseEvent('mouseenter')));
        await quiet(page);
        assert.equal((await state(page)).current, 'a', 'A removed guard no longer blocks native handlers.');
    });
});
