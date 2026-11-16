const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/youtube-inline-pip.user.js'), 'utf8');
const control = '#custom-inline-pip';
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function fixture(run, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    const errors = [];
    const warnings = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (['warning', 'error'].includes(message.type())) warnings.push(message.text());
    });
    try {
        await page.setContent(`<!doctype html><style>
            .html5-video-player { width:640px; height:420px; }
            video { width:640px; height:360px; display:block; }
            .ytp-button { width:48px; height:48px; color:#fff; background:#222; border:0; }
            .ytp-button svg { width:24px; height:24px; }
            .ytp-pip-button { display:none; }
        </style>`);
        await page.evaluate(config => {
            window.requests = [];
            window.exits = 0;
            window.pipVideo = null;
            window.nativeHandlerCalls = 0;
            window.requestMode = 'success';
            window.requestWasSynchronous = false;
            window.observerCreations = 0;
            const NativeObserver = MutationObserver;
            const bodyObservers = new WeakSet();
            window.MutationObserver = class extends NativeObserver {
                observe(target, settings) {
                    // Playwright also installs a document observer for selectors.
                    // Count only observers used for the page's body discovery.
                    if (target === document.body && settings.childList && settings.subtree && !bodyObservers.has(this)) {
                        bodyObservers.add(this);
                        window.observerCreations++;
                    }
                    return super.observe(target, settings);
                }
            };
            Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: config.supported !== false });
            Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => window.pipVideo });
            document.exitPictureInPicture = config.missingExit ? undefined : () => {
                window.exits++;
                const oldVideo = window.pipVideo;
                window.pipVideo = null;
                oldVideo?.dispatchEvent(new Event('leavepictureinpicture'));
                return Promise.resolve();
            };
            HTMLVideoElement.prototype.requestPictureInPicture = config.missingRequest ? undefined : function() {
                window.requests.push(this.id);
                window.requestWasSynchronous = Boolean(window.clickPhase);
                const video = this;
                const enter = () => {
                    window.pipVideo = video;
                    video.dispatchEvent(new Event('enterpictureinpicture'));
                    return {};
                };
                if (window.requestMode === 'pending') return new Promise((resolve, reject) => {
                    window.resolveRequest = () => resolve(enter());
                    window.rejectRequest = () => reject(new Error('fixture-sensitive-error-details'));
                });
                if (window.requestMode === 'reject') return Promise.reject(new Error('fixture-sensitive-error-details'));
                return Promise.resolve(enter());
            };
            window.makeVideo = (id, main = true, flags = {}) => {
                const video = document.createElement('video');
                video.id = id;
                if (main) video.className = 'html5-main-video';
                const state = { readyState: 1, videoWidth: 640, error: null, ...flags };
                video.fixtureState = state;
                for (const property of ['readyState', 'videoWidth', 'error']) {
                    Object.defineProperty(video, property, { get: () => state[property] });
                }
                return video;
            };
            window.makeControls = () => {
                const controls = document.createElement('div');
                controls.className = 'ytp-right-controls';
                controls.innerHTML = `<button class="ytp-pip-button ytp-button" hidden disabled tabindex="-1"
                    aria-hidden="true" aria-pressed="true" title="Native tooltip" onclick="window.nativeHandlerCalls++">
                    <svg viewBox="0 0 24 24" onclick="window.nativeHandlerCalls++">
                        <defs><linearGradient id="fixture-pip-fill"><stop offset="0" stop-color="#fff"/></linearGradient>
                            <path id="fixture-pip-shape" d="M2 3h20v18H2z"/></defs>
                        <rect width="20" height="18" fill="url(#fixture-pip-fill)"/>
                        <use href="#fixture-pip-shape"/>
                    </svg></button><button class="ytp-settings-button ytp-button">Settings</button>`;
                return controls;
            };
            window.makePlayer = (id = 'main-video', controls = true, flags = {}) => {
                const player = document.createElement('div');
                player.id = 'movie_player';
                player.className = 'html5-video-player';
                player.append(window.makeVideo(id, true, flags));
                if (controls) player.append(window.makeControls());
                document.body.append(player);
                return player;
            };
            if (!config.noPlayer) window.makePlayer('main-video', !config.noControls, config.videoFlags);
        }, options);
        await page.addScriptTag({ content: source });
        await run(page, warnings);
        assert.deepEqual(errors, [], 'The PiP control must not cause uncaught page errors.');
    } finally {
        await context.close();
    }
}

async function click(page) {
    await page.evaluate(() => {
        window.clickPhase = true;
        document.querySelector('#custom-inline-pip').click();
        window.clickPhase = false;
    });
}

async function enabled(page) {
    await page.waitForFunction(() => document.querySelector('#custom-inline-pip')?.disabled === false);
}

test('unsupported PiP APIs create neither a control nor an observer', async () => {
    for (const options of [{ supported: false }, { missingRequest: true }, { missingExit: true }]) {
        await fixture(async page => {
            assert.equal(await page.locator(control).count(), 0);
            assert.equal(await page.evaluate(() => window.observerCreations), 0);
            await page.evaluate(() => window.makePlayer('later'));
            await page.waitForTimeout(30);
            assert.equal(await page.locator(control).count(), 0);
        }, options);
    }
});

test('the new control shows the native PiP icon with its own state and no native handlers', async () => {
    await fixture(async page => {
        await enabled(page);
        const snapshot = await page.evaluate(() => {
            const button = document.querySelector('#custom-inline-pip');
            const svg = button.querySelector('svg');
            return {
                type: button.type, hidden: button.hidden, tabindex: button.tabIndex,
                disabled: button.disabled, label: button.getAttribute('aria-label'),
                pressed: button.getAttribute('aria-pressed'), title: button.getAttribute('title'),
                nativeClass: button.classList.contains('ytp-pip-button'), baseClass: button.classList.contains('ytp-button'),
                viewBox: svg.getAttribute('viewBox'), fill: svg.getAttribute('fill'),
                iconHidden: svg.getAttribute('aria-hidden'), paths: svg.querySelectorAll('path').length,
                iconWidth: svg.getBoundingClientRect().width,
                beforeSettings: button.nextElementSibling?.classList.contains('ytp-settings-button')
            };
        });
        assert.equal(snapshot.type, 'button');
        assert.equal(snapshot.hidden, false);
        assert.equal(snapshot.disabled, false);
        assert.equal(snapshot.tabindex, 0);
        assert.match(snapshot.label, /picture in picture/i);
        assert.equal(snapshot.pressed, 'false');
        assert.equal(snapshot.title, null);
        assert.equal(snapshot.nativeClass, false);
        assert.equal(snapshot.baseClass, true);
        assert.equal(snapshot.beforeSettings, true);
        assert.equal(snapshot.viewBox, '0 0 24 24');
        assert.equal(snapshot.fill, 'currentColor');
        assert.equal(snapshot.iconHidden, 'true');
        assert.equal(snapshot.paths, 1);
        assert.equal(snapshot.iconWidth, 24);
        await click(page);
        assert.equal(await page.evaluate(() => window.nativeHandlerCalls), 0);
        assert.equal(await page.evaluate(() => window.requestWasSynchronous), true);
    });
});

test('the control does not depend on YouTube providing a native PiP button', async () => {
    await fixture(async page => {
        assert.equal(await page.locator(control).count(), 0);
        await page.evaluate(() => {
            const controls = window.makeControls();
            controls.querySelector('.ytp-pip-button').remove();
            document.querySelector('#movie_player').append(controls);
        });
        await enabled(page);
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
    }, { noControls: true });
});

test('one observer discovers late players and late native controls', async () => {
    for (const noControls of [false, true]) {
        await fixture(async page => {
            assert.equal(await page.locator(control).count(), 0);
            await page.evaluate(lateControls => {
                if (lateControls) document.querySelector('#movie_player').append(window.makeControls());
                else window.makePlayer();
            }, noControls);
            await enabled(page);
            assert.equal(await page.locator(control).count(), 1);
            assert.equal(await page.evaluate(() => window.observerCreations), 1);
        }, { noPlayer: !noControls, noControls });
    }
});

test('the main video is preferred and an ordinary video is a valid fallback', async () => {
    for (const main of [false, true]) {
        await fixture(async page => {
            await page.evaluate(preferMain => {
                const player = document.querySelector('#movie_player');
                if (preferMain) player.prepend(window.makeVideo('other-video', false));
                else player.querySelector('video').classList.remove('html5-main-video');
            }, main);
            await click(page);
            assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        });
    }
});

test('invalid video state disables entry and metadata can enable it', async () => {
    for (const videoFlags of [{ readyState: 0 }, { videoWidth: 0 }, { error: { code: 3 } }]) {
        await fixture(async page => {
            assert.equal(await page.locator(control).isDisabled(), true);
            await click(page);
            assert.deepEqual(await page.evaluate(() => window.requests), []);
            await page.evaluate(() => {
                const video = document.querySelector('video');
                Object.assign(video.fixtureState, { readyState: 1, videoWidth: 640, error: null });
                video.dispatchEvent(new Event('loadedmetadata'));
            });
            await enabled(page);
        }, { videoFlags });
    }
});

test('restriction changes disable entry while the owning PiP video remains exit-capable', async () => {
    await fixture(async page => {
        await page.evaluate(() => document.querySelector('video').setAttribute('disablepictureinpicture', ''));
        await page.waitForFunction(() => document.querySelector('#custom-inline-pip')?.disabled === true);
        await page.evaluate(() => {
            const video = document.querySelector('video');
            window.pipVideo = video;
            video.dispatchEvent(new Event('enterpictureinpicture'));
        });
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
        await click(page);
        assert.equal(await page.evaluate(() => window.exits), 1);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'false');
        assert.equal(await page.locator(control).isDisabled(), true);
        await page.evaluate(() => document.querySelector('video').removeAttribute('disablepictureinpicture'));
        await enabled(page);
    });
});

test('PiP owned by another video is not exited by this control', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.pipVideo = window.makeVideo('foreign-video', false);
        });
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.evaluate(() => window.exits), 0);
    });
});

test('pending requests resist repeated clicks and recover from sanitized rejection', async () => {
    await fixture(async (page, warnings) => {
        await page.evaluate(() => { window.requestMode = 'pending'; });
        await click(page);
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.locator(control).isDisabled(), true);
        await page.evaluate(() => window.rejectRequest());
        await enabled(page);
        assert.ok(warnings.length > 0);
        assert.ok(warnings.every(message => !message.includes('fixture-sensitive-error-details')));
        await page.evaluate(() => { window.requestMode = 'success'; });
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video', 'main-video']);
    });
});

test('a pending request survives player and navigation replacement without a parallel operation', async () => {
    for (const navigate of [false, true]) await fixture(async page => {
        await page.evaluate(() => { window.requestMode = 'pending'; });
        await click(page);
        await page.evaluate(navigation => {
            window.oldButton = document.querySelector('#custom-inline-pip');
            if (navigation) document.dispatchEvent(new Event('yt-navigate-start'));
            document.querySelector('#movie_player').remove();
            window.makePlayer('replacement-video');
            if (navigation) document.dispatchEvent(new Event('yt-navigate-finish'));
        }, navigate);
        await page.waitForFunction(() => document.querySelector('#custom-inline-pip') && document.querySelector('#custom-inline-pip') !== window.oldButton);
        assert.equal(await page.locator(control).isDisabled(), true);
        await click(page);
        await page.evaluate(() => window.oldButton.click());
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        await page.evaluate(() => window.resolveRequest());
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'false', 'Old completion cannot mark the replacement video as owning PiP.');
        await page.evaluate(() => { window.requestMode = 'success'; });
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video', 'replacement-video']);
        assert.equal(await page.evaluate(() => window.exits), 0);
    });
});

test('video and controls replacement refresh ownership and keep one button', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            document.querySelector('video').replaceWith(window.makeVideo('new-video'));
            document.querySelector('.ytp-right-controls').replaceWith(window.makeControls());
        });
        await enabled(page);
        assert.equal(await page.locator(control).count(), 1);
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['new-video']);
    });
});

test('keyboard Enter and Space toggle only the owned video and reflect native events', async () => {
    await fixture(async page => {
        await page.locator(control).focus();
        await page.keyboard.press('Enter');
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Space');
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'false');
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.evaluate(() => window.exits), 1);
    });
});

test('P toggles PiP on and off and ignores typing, modifiers, and held keys', async () => {
    await fixture(async page => {
        await page.keyboard.press('p');
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Shift+P');
        await page.keyboard.press('p');
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'false');
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.evaluate(() => window.exits), 1);

        await page.evaluate(() => {
            const fields = document.createElement('div');
            fields.innerHTML = '<input id="field"><textarea id="area"></textarea>' +
                '<div id="rich" contenteditable="true"></div>';
            document.body.append(fields);
        });
        for (const selector of ['#field', '#area', '#rich']) {
            await page.locator(selector).focus();
            await page.keyboard.press('p');
        }
        await page.evaluate(() => {
            for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
                document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true, ...modifier }));
            }
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', repeat: true, bubbles: true }));
        });
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.evaluate(() => window.exits), 1);

        await page.evaluate(() => document.querySelector('#rich').blur());
        await page.keyboard.press('p');
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video', 'main-video']);
    });
});

test('P is left to the page when PiP cannot start', async () => {
    for (const options of [{ videoFlags: { readyState: 0 } }, { noControls: true }, { noPlayer: true }]) {
        await fixture(async page => {
            const prevented = await page.evaluate(() => {
                const event = new KeyboardEvent('keydown', { key: 'p', bubbles: true, cancelable: true });
                document.body.dispatchEvent(event);
                return event.defaultPrevented;
            });
            assert.equal(prevented, false);
            assert.deepEqual(await page.evaluate(() => window.requests), []);
        }, options);
    }
});

test('P respects a pending request and does not start a second one', async () => {
    await fixture(async page => {
        await page.evaluate(() => { window.requestMode = 'pending'; });
        await page.locator(control).focus();
        await page.keyboard.press('p');
        await page.keyboard.press('p');
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.locator(control).isDisabled(), true);
        await page.evaluate(() => window.resolveRequest());
        await enabled(page);
        assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'custom-inline-pip');
        await page.keyboard.press('p');
        await enabled(page);
        assert.equal(await page.evaluate(() => window.exits), 1);
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'custom-inline-pip');
    });
});

test('pending keyboard operations preserve focus moved to an external control', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.requestMode = 'pending';
            const other = document.createElement('button');
            other.id = 'other-control';
            other.textContent = 'Other control';
            document.body.prepend(other);
        });
        await page.locator(control).focus();
        await page.keyboard.press('Enter');
        await page.locator('#other-control').click();
        await page.evaluate(() => window.resolveRequest());
        await enabled(page);
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'other-control');
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
    });
});

test('navigation and pagehide detach controls without exiting PiP and resume late discovery', async () => {
    for (const hide of [false, true]) {
        await fixture(async page => {
            await click(page);
            await enabled(page);
            await page.evaluate(pageHide => {
                window.oldButton = document.querySelector('#custom-inline-pip');
                if (pageHide) window.dispatchEvent(new PageTransitionEvent('pagehide'));
                else document.dispatchEvent(new Event('yt-navigate-start'));
            }, hide);
            assert.equal(await page.locator(control).count(), 0);
            await page.evaluate(() => window.oldButton.click());
            assert.equal(await page.evaluate(() => window.exits), 0);
            await page.evaluate(() => {
                document.querySelector('#movie_player').remove();
                window.makePlayer('next-video');
            });
            await page.waitForTimeout(30);
            assert.equal(await page.locator(control).count(), 0);
            await page.evaluate(pageHide => {
                if (pageHide) window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                else document.dispatchEvent(new Event('yt-navigate-finish'));
            }, hide);
            await enabled(page);
            assert.equal(await page.locator(control).count(), 1);
            assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'false');
            assert.equal(await page.evaluate(() => window.exits), 0);
        });
    }
});

test('duplicate injection retains one control and one native action', async () => {
    await fixture(async page => {
        await page.addScriptTag({ content: source });
        assert.equal(await page.locator(control).count(), 1);
        await click(page);
        assert.deepEqual(await page.evaluate(() => window.requests), ['main-video']);
        assert.equal(await page.evaluate(() => window.observerCreations), 1);
    });
});
