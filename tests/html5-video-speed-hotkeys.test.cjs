const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/html5-video-speed-hotkeys.user.js'), 'utf8');
let browser;

before(async () => {
    browser = await chromium.launch({ headless: true });
});

after(async () => {
    await browser?.close();
});

async function fixture(run, body = '<video id="first" tabindex="0"></video>') {
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.setContent(`<!doctype html><style>
            body { margin: 0; }
            video { display: block; width: 320px; height: 180px; }
        </style>${body}`);
        await page.evaluate(() => {
            window.rateEvents = {};
            for (const video of document.querySelectorAll('video')) {
                window.rateEvents[video.id] = 0;
                video.addEventListener('ratechange', () => window.rateEvents[video.id]++);
            }
        });
        await page.addScriptTag({ content: source });
        await run(page);
        assert.deepEqual(errors, [], 'The script must not throw uncaught browser errors.');
    } finally {
        await context.close();
    }
}

async function key(page, options = {}) {
    return page.evaluate(({ target = 'body', prevented = false, ...init }) => {
        const element = target === 'shadow-input'
            ? document.querySelector('#shadow-host').shadowRoot.querySelector('input')
            : document.querySelector(target);
        const event = new KeyboardEvent('keydown', {
            key: 'u', bubbles: true, cancelable: true, composed: true, ...init
        });
        if (prevented) event.preventDefault();
        element.dispatchEvent(event);
        return event.defaultPrevented;
    }, options);
}

async function rates(page) {
    return page.evaluate(() => Object.fromEntries(
        [...document.querySelectorAll('video')].map(video => [video.id, video.playbackRate])
    ));
}

async function shownIndicators(page) {
    return page.evaluate(() => [...document.querySelectorAll('[data-video-speed-hotkeys]')]
        .filter(host => {
            const style = getComputedStyle(host);
            const rect = host.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden'
                && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
        })
        .map(host => host.shadowRoot?.textContent.trim()));
}

test('U/H adjust speed once and produce one native ratechange event', async () => {
    await fixture(async page => {
        await key(page);
        await page.waitForFunction(() => window.rateEvents.first >= 1);
        await page.waitForTimeout(50);
        assert.deepEqual(await rates(page), { first: 1.25 });
        assert.equal(await page.evaluate(() => window.rateEvents.first), 1);
        assert.ok((await shownIndicators(page)).some(text => text.includes('1.25x')));
        await key(page, { key: 'h' });
        await page.waitForFunction(() => window.rateEvents.first >= 2);
        await page.waitForTimeout(50);
        assert.deepEqual(await rates(page), { first: 1 });
        assert.equal(await page.evaluate(() => window.rateEvents.first), 2);
    });
});

test('modifier, composing, unrelated, and already handled keys leave speed unchanged', async () => {
    await fixture(async page => {
        for (const options of [
            { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
            { isComposing: true }, { keyCode: 229 }, { key: 'x' }, { prevented: true }
        ]) {
            const prevented = await key(page, options);
            assert.deepEqual(await rates(page), { first: 1 }, JSON.stringify(options));
            assert.equal(prevented, Boolean(options.prevented), 'Ignored keys retain their original default behavior.');
        }
        assert.deepEqual(await shownIndicators(page), []);
    });
});

test('typing in form fields, editable descendants, and shadow DOM does not adjust speed', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const host = document.querySelector('#shadow-host');
            host.attachShadow({ mode: 'open' }).innerHTML = '<input>';
        });
        for (const target of ['input', 'textarea', 'select', '#editable-child', '#monaco-child', 'shadow-input']) {
            assert.equal(await key(page, { target }), false, target);
            assert.deepEqual(await rates(page), { first: 1 }, target);
        }
    }, `<video id="first"></video><input><textarea></textarea><select><option>Choice</option></select>
        <div contenteditable="true"><span id="editable-child">Editable</span></div>
        <div class="monaco-editor"><span id="monaco-child" tabindex="0">Editor</span></div>
        <div id="shadow-host"></div>`);
});

test('native held-key repeats remain usable', async () => {
    await fixture(async page => {
        await key(page);
        await key(page, { repeat: true });
        assert.deepEqual(await rates(page), { first: 1.5 });
    });
});

test('pages without a visible video leave hotkeys available', async () => {
    for (const body of ['', '<video id="hidden" style="display:none"></video>']) {
        await fixture(async page => {
            assert.equal(await key(page), false);
            assert.deepEqual(await shownIndicators(page), []);
        }, body);
    }
});

test('hidden, transparent, and offscreen videos do not displace a visible paused video', async () => {
    await fixture(async page => {
        await key(page);
        assert.deepEqual(await rates(page), { hidden: 1, transparent: 1, offscreen: 1, visible: 1.25 });
    }, `<video id="hidden" style="display:none"></video>
        <video id="transparent" style="opacity:0"></video>
        <video id="offscreen" style="position:absolute;left:-1000px"></video>
        <video id="visible"></video>`);
});

test('an overflow-clipped playing video does not displace a visible player', async () => {
    for (const visiblePlaying of [false, true]) {
        await fixture(async page => {
            await page.evaluate(playing => {
                Object.defineProperty(document.querySelector('#clipped'), 'paused', { get: () => false });
                Object.defineProperty(document.querySelector('#visible'), 'paused', { get: () => !playing });
            }, visiblePlaying);
            await key(page);
            assert.deepEqual(await rates(page), { clipped: 1, visible: 1.25 });
        }, `<div style="height:0;overflow:hidden"><video id="clipped" style="width:480px;height:300px"></video></div>
            <video id="visible"></video>`);
    }
});

test('partially clipped area determines the largest visible fallback', async () => {
    await fixture(async page => {
        await key(page);
        assert.deepEqual(await rates(page), { clipped: 1, visible: 1.25 });
    }, `<div style="width:100px;height:80px;overflow:hidden">
            <video id="clipped" style="width:480px;height:300px"></video>
        </div><video id="visible"></video>`);
});

test('fixed and absolute videos that escape a static overflow ancestor remain selectable', async () => {
    for (const position of ['fixed', 'absolute']) {
        await fixture(async page => {
            assert.equal(await page.evaluate(() => document.elementFromPoint(50, 50)?.id), 'escaping',
                `${position} fixture really renders outside its zero-height ancestor`);
            await key(page);
            assert.deepEqual(await rates(page), { escaping: 1.25, visible: 1 });
        }, `<div style="position:relative">
            <div style="height:0;overflow:hidden">
                <video id="escaping" style="position:${position};top:0;left:0;width:480px;height:300px"></video>
            </div>
            <video id="visible" style="margin-left:550px"></video>
        </div>`);
    }
});

test('a visible buffering player takes priority over paused players', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const video = document.querySelector('#playing');
            Object.defineProperty(video, 'paused', { get: () => false });
            Object.defineProperty(video, 'readyState', { get: () => 2 });
        });
        await key(page);
        assert.deepEqual(await rates(page), { first: 1, playing: 1.25 });
    }, '<video id="first"></video><video id="playing"></video>');
});

test('the focused video takes priority over another playing video', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            Object.defineProperty(document.querySelector('#first'), 'paused', { get: () => false });
            document.querySelector('#focused').focus();
        });
        await key(page, { target: '#focused' });
        assert.deepEqual(await rates(page), { first: 1, focused: 1.25 });
    }, '<video id="first"></video><video id="focused" tabindex="0"></video>');
});

test('a fullscreen player takes priority over focus outside it', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            document.querySelector('#first').focus();
            // Simulate fullscreen state to isolate selection from browser activation rules.
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true, get: () => document.querySelector('#fullscreen-player')
            });
        });
        await key(page, { target: '#first' });
        assert.deepEqual(await rates(page), { first: 1, fullscreen: 1.25 });
    }, '<video id="first" tabindex="0"></video><div id="fullscreen-player"><video id="fullscreen"></video></div>');
});

test('the largest visible paused video is the fallback', async () => {
    await fixture(async page => {
        await key(page);
        assert.deepEqual(await rates(page), { small: 1, large: 1.25 });
    }, '<video id="small" style="width:100px;height:60px"></video><video id="large"></video>');
});

test('an existing indicator renders above actual wrapper and video fullscreen', async () => {
    for (const target of ['#player', '#first']) {
        await fixture(async page => {
            await key(page);
            await page.evaluate(target => {
                document.querySelector('#enter').onclick = () => document.querySelector(target).requestFullscreen();
            }, target);
            await page.locator('#enter').click();
            await page.waitForFunction(() => document.fullscreenElement !== null);
            // Freeze expiry during image capture; ordinary timer behavior has its own regression.
            await page.clock.install();
            await page.clock.pauseAt(Date.now() + 100);
            await key(page);
            const host = page.locator('[data-video-speed-hotkeys]');
            const rect = await host.boundingBox();
            assert.ok(rect && rect.width > 0 && rect.height > 0, target);
            const shown = await page.screenshot({ clip: rect });
            await host.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
            const hidden = await page.screenshot({ clip: rect });
            // Native video controls can capture hit tests above a visible popover, so check actual paint.
            assert.equal(shown.equals(hidden), false, target + ' must paint the indicator above fullscreen');
            await host.evaluate(element => element.style.setProperty('opacity', '1', 'important'));
            await page.evaluate(() => new Promise((resolve, reject) => {
                document.addEventListener('fullscreenchange', resolve, { once: true });
                document.exitFullscreen().catch(reject);
            }));
            await page.clock.runFor(32);
            assert.equal(await host.getAttribute('popover'), null, 'Exiting fullscreen returns to ordinary page stacking.');
            const restoredRect = await host.boundingBox();
            const restoredShown = await page.screenshot({ clip: restoredRect });
            await host.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
            const restoredHidden = await page.screenshot({ clip: restoredRect });
            assert.equal(restoredShown.equals(restoredHidden), false, 'The existing popup remains visible after leaving fullscreen.');
        }, '<div id="player"><video id="first"></video></div><button id="enter">Fullscreen</button>');
    }
});

test('speed remains bounded and boundary keys do not consume input', async () => {
    await fixture(async page => {
        await page.evaluate(() => { document.querySelector('video').playbackRate = 16; });
        assert.equal(await key(page), false);
        assert.deepEqual(await rates(page), { first: 16 });
        await key(page, { key: 'h' });
        assert.deepEqual(await rates(page), { first: 15.75 });
        await page.evaluate(() => { document.querySelector('video').playbackRate = 0.25; });
        assert.equal(await key(page, { key: 'h' }), false);
        assert.deepEqual(await rates(page), { first: 0.25 });
    });
});

test('a rejected playback rate leaves the key available and produces no indicator', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            Object.defineProperty(document.querySelector('video'), 'playbackRate', {
                get: () => 1,
                set: () => { throw new DOMException('Unsupported fixture rate', 'NotSupportedError'); }
            });
        });
        assert.equal(await key(page), false);
        assert.deepEqual(await rates(page), { first: 1 });
        assert.deepEqual(await shownIndicators(page), []);
    });
});

test('feedback reports the effective rate and ignores setters that leave speed unchanged', async () => {
    for (const accepted of [false, true]) {
        await fixture(async page => {
            await page.evaluate(accept => {
                let speed = 1;
                Object.defineProperty(document.querySelector('video'), 'playbackRate', {
                    get: () => speed,
                    set: () => { if (accept) speed = 1.2; }
                });
            }, accepted);
            assert.equal(await key(page), accepted);
            assert.deepEqual(await rates(page), { first: accepted ? 1.2 : 1 });
            const indicators = await shownIndicators(page);
            if (accepted) assert.ok(indicators.some(text => text.includes('1.2x')));
            else assert.deepEqual(indicators, []);
        });
    }
});

test('changing two players does not leave either speed indicator stuck', async () => {
    await fixture(async page => {
        await page.locator('#first').focus();
        await key(page, { target: '#first' });
        await page.locator('#second').focus();
        await key(page, { target: '#second' });
        assert.deepEqual(await rates(page), { first: 1.25, second: 1.25 });
        assert.equal((await shownIndicators(page)).length, 2);
        await page.waitForTimeout(700);
        assert.deepEqual(await shownIndicators(page), []);
    }, '<video id="first" tabindex="0"></video><video id="second" tabindex="0"></video>');
});

test('page-owned indicator classes and wrapper layout remain unchanged', async () => {
    await fixture(async page => {
        const snapshot = () => page.evaluate(() => {
            const wrapper = document.querySelector('#player');
            const child = document.querySelector('#positioned');
            const rect = child.getBoundingClientRect();
            return {
                wrapperStyle: wrapper.getAttribute('style'),
                collisionHTML: document.querySelector('.global-speed-overlay').outerHTML,
                childRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
            };
        });
        const before = await snapshot();
        await key(page);
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(await rates(page), { first: 1.25 });
        assert.equal((await shownIndicators(page)).length, 1);
    }, `<div id="player" class="html5-video-player" style="margin-top:160px">
        <video id="first"></video>
        <span id="positioned" style="position:absolute;top:0;left:0">Page control</span>
        <div class="global-speed-overlay" style="color:red">Page-owned content</div>
        </div>`);
});

test('the page header occludes the scrolled indicator while its exposed portion still paints', async () => {
    await fixture(async page => {
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 100);
        await page.evaluate(() => window.scrollTo(0, 110));
        const headerClip = { x: 0, y: 0, width: 1000, height: 56 };
        const headerBefore = await page.screenshot({ clip: headerClip });
        await key(page);
        const headerAfter = await page.screenshot({ clip: headerClip });
        assert.ok(headerBefore.equals(headerAfter), 'The indicator must not paint over the opaque header.');
        const popup = page.locator('[data-video-speed-hotkeys]');
        const rect = await popup.boundingBox();
        assert.ok(Math.abs(rect.y - 30) < 0.05, 'The popup remains anchored to the scrolled player.');
        assert.ok(rect.y + rect.height > 56, 'Part of the popup is still below the header.');
        const exposed = { x: rect.x, y: 56, width: rect.width, height: rect.y + rect.height - 56 };
        const shown = await page.screenshot({ clip: exposed });
        await popup.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
        const hidden = await page.screenshot({ clip: exposed });
        assert.equal(shown.equals(hidden), false, 'The part inside the visible player must still paint.');
    }, `<header style="position:fixed;inset:0 0 auto;height:56px;background:#151515;z-index:2020">Page header</header>
        <div id="player" class="html5-video-player" style="position:relative;margin-top:100px;width:800px;font-size:11px;background:#536478">
        <video id="first" style="width:800px;height:400px"></video></div><div style="height:1500px"></div>`);
});

test('indicator geometry respects transformed players without changing their layout', async () => {
    await fixture(async page => {
        await key(page);
        const geometry = await page.evaluate(() => {
            const player = document.querySelector('#player');
            const rect = player.getBoundingClientRect();
            const popup = document.querySelector('[data-video-speed-hotkeys]').getBoundingClientRect();
            return {
                topOffset: popup.top - rect.top,
                centerOffset: popup.left + popup.width / 2 - (rect.left + rect.width / 2),
                height: rect.height,
                style: player.getAttribute('style'),
            };
        });
        assert.ok(Math.abs(geometry.topOffset - geometry.height * 0.1) < 0.1);
        assert.ok(Math.abs(geometry.centerOffset) < 0.1);
        assert.equal(geometry.style, 'margin:100px 0 0 80px;width:800px;transform:scale(0.75);transform-origin:top left');
    }, `<div id="player" class="html5-video-player" style="margin:100px 0 0 80px;width:800px;transform:scale(0.75);transform-origin:top left">
        <video id="first" style="width:800px;height:400px"></video></div>`);
});

test('a player strip that covers the video also covers the indicator', async () => {
    await fixture(async page => {
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 100);
        await page.evaluate(() => window.scrollTo(0, 110));
        await key(page);
        const popup = page.locator('[data-video-speed-hotkeys]');
        const strip = { x: 300, y: 40, width: 200, height: 16 };
        const exposed = { x: 300, y: 56, width: 200, height: 19 };
        const stripShown = await page.screenshot({ clip: strip });
        const exposedShown = await page.screenshot({ clip: exposed });
        await popup.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
        const stripHidden = await page.screenshot({ clip: strip });
        const exposedHidden = await page.screenshot({ clip: exposed });
        assert.ok(stripShown.equals(stripHidden), 'The strip must cover the popup as it covers the video.');
        assert.equal(exposedShown.equals(exposedHidden), false, 'The uncovered part of the popup remains visible.');
    }, `<header style="position:fixed;inset:0 0 auto;height:40px;background:#111;z-index:2020"></header>
        <div id="movie_player" class="html5-video-player" style="position:relative;z-index:0;margin-top:100px;width:800px;font-size:11px;background:#536478">
        <div><video id="first" style="width:800px;height:400px"></video></div>
        <div style="position:absolute;top:50px;left:0;width:100%;height:16px;background:#0c0c0c;border-top:1px solid #303030;box-sizing:border-box;z-index:10"></div>
        </div><div style="height:1500px"></div>`);
});

test('the indicator shares the video container clipping boundary', async () => {
    await fixture(async page => {
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 100);
        await key(page);
        const popup = page.locator('[data-video-speed-hotkeys]');
        const clipped = { x: 300, y: 140, width: 200, height: 16 };
        const exposed = { x: 300, y: 156, width: 200, height: 25 };
        const clippedShown = await page.screenshot({ clip: clipped });
        const exposedShown = await page.screenshot({ clip: exposed });
        await popup.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
        const clippedHidden = await page.screenshot({ clip: clipped });
        const exposedHidden = await page.screenshot({ clip: exposed });
        assert.ok(clippedShown.equals(clippedHidden), 'The popup must inherit the video container clipping.');
        assert.equal(exposedShown.equals(exposedHidden), false, 'The unclipped portion must still paint.');
    }, `<div class="html5-video-player" style="position:relative;margin-top:100px;width:800px;font-size:11px;background:#536478">
        <div style="clip-path:inset(56px 0 0)"><video id="first" style="width:800px;height:400px"></video></div></div>`);
});

test('a clipped player does not paint its indicator outside the clipping container', async () => {
    await fixture(async page => {
        await page.clock.install();
        await page.clock.pauseAt(Date.now() + 100);
        await key(page);
        const popup = page.locator('[data-video-speed-hotkeys]');
        const outsideClip = { x: 300, y: 80, width: 200, height: 20 };
        const insideClip = { x: 300, y: 100, width: 200, height: 25 };
        const outsideShown = await page.screenshot({ clip: outsideClip });
        const insideShown = await page.screenshot({ clip: insideClip });
        await popup.evaluate(element => element.style.setProperty('opacity', '0', 'important'));
        const outsideHidden = await page.screenshot({ clip: outsideClip });
        const insideHidden = await page.screenshot({ clip: insideClip });
        assert.ok(outsideShown.equals(outsideHidden), 'The clipped part must not paint outside the player container.');
        assert.equal(insideShown.equals(insideHidden), false, 'The unclipped part must still paint.');
    }, `<div style="position:relative;overflow:hidden;margin-top:100px;height:200px;width:800px;background:#536478">
        <div class="html5-video-player" style="position:relative;top:-60px;font-size:11px">
        <video id="first" style="width:800px;height:400px"></video></div></div>`);
});

for (const nested of [false, true]) {
    test(`the indicator stays anchored during ${nested ? 'nested container' : 'page'} scrolling`, async () => {
        const player = `<div id="player" class="html5-video-player" style="margin-top:100px;width:800px;font-size:11px">
            <video id="first" style="width:800px;height:400px"></video>
            </div><div style="height:1500px"></div>`;
        await fixture(async page => {
            await page.clock.install();
            await page.clock.pauseAt(Date.now() + 100);
            const position = () => page.evaluate(() => {
                const anchor = document.querySelector('#player').getBoundingClientRect();
                const popup = document.querySelector('[data-video-speed-hotkeys]').getBoundingClientRect();
                return {
                    top: popup.top,
                    relativeTop: popup.top - anchor.top,
                    centerOffset: popup.left + popup.width / 2 - (anchor.left + anchor.width / 2),
                    anchorHeight: anchor.height,
                };
            });
            // Absolute layout quantizes coordinates to subpixels, including after text changes.
            const samePosition = (actual, expected, message) => {
                for (const property of Object.keys(expected)) {
                    assert.ok(Math.abs(actual[property] - expected[property]) < 0.05, `${message} (${property})`);
                }
            };
            const scroll = async amount => {
                await page.evaluate(({ amount, nested }) => {
                    const target = nested ? document.querySelector('#scroller') : window;
                    target.scrollTo(0, amount);
                    target.dispatchEvent(new Event('scroll'));
                }, { amount, nested });
                await page.clock.runFor(32);
            };

            await key(page);
            const initial = await position();
            assert.ok(Math.abs(initial.relativeTop - initial.anchorHeight * 0.1) < 0.05);
            await scroll(200);
            const scrolled = await position();
            assert.ok(Math.abs(scrolled.relativeTop - initial.relativeTop) < 0.05, 'Scrolling must not shift the popup within the player.');
            assert.ok(Math.abs(scrolled.centerOffset) < 0.05);
            assert.ok(Math.abs(scrolled.top - (initial.top - 200)) < 0.05);
            assert.ok(scrolled.top < 0, 'The anchor can scroll above the viewport while part of the video remains visible.');

            await key(page, { key: 'h' });
            samePosition(await position(), scrolled, 'Changing speed on a scrolled page uses the same anchor.');
            await scroll(0);
            samePosition(await position(), initial, 'The popup returns with the player while its timer is active.');
            await scroll(600);
            assert.equal(await page.locator('[data-video-speed-hotkeys]').count(), 0, 'An offscreen player releases its popup.');
            assert.deepEqual(await rates(page), { first: 1 });
        }, nested ? `<div id="scroller" style="height:600px;overflow:auto">${player}</div>` : player);
    });
}

test('reinitialization does not double changes and pagehide clears indicators', async () => {
    await fixture(async page => {
        await page.addScriptTag({ content: source });
        await key(page);
        assert.deepEqual(await rates(page), { first: 1.25 });
        assert.equal((await shownIndicators(page)).length, 1);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
        assert.deepEqual(await shownIndicators(page), []);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        await key(page);
        assert.deepEqual(await rates(page), { first: 1.5 }, 'Restored pages retain the hotkeys.');
    });
});
