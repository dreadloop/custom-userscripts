const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright');

const source = readFileSync(join(__dirname, '../scripts/youtube-not-interested.user.js'), 'utf8');
const shortcut = '.yt-quick-not-interested';
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function fixture(run, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.setContent(`<!doctype html><style>
            ytd-rich-item-renderer,ytd-menu-renderer,button-view-model,yt-button-view-model,
            yt-icon-button,ytd-popup-container,ytd-menu-popup-renderer,yt-list-view-model,
            yt-list-item-view-model,ytd-menu-service-item-renderer,yt-sheet-view-model { display:block; }
            ytd-rich-item-renderer { width:400px; height:180px; margin:12px; }
            button { width:40px; height:40px; }
            ytd-menu-popup-renderer,yt-list-view-model { padding:12px; background:#eee; }
        </style><button id="external">Other control</button><ytd-popup-container></ytd-popup-container>`);
        await page.evaluate(config => {
            window.opens = 0;
            window.actions = 0;
            window.popupOptions = {};

            window.command = token => ({ feedbackEndpoint: { feedbackToken: token } });
            window.entry = (variant, token, label = 'Not interested', rendererContext = false) => {
                if (variant === 'legacy') return {
                    text: { simpleText: label }, serviceEndpoint: window.command(token)
                };
                const model = { title: { content: label } };
                const tap = { innertubeCommand: window.command(token) };
                if (rendererContext) model.rendererContext = { commandContext: { onTap: tap } };
                else model.onTap = tap;
                return model;
            };
            window.cardModel = (variant, token, label = 'Not interested', rendererContext = false) => {
                const item = window.entry(variant, token, label, rendererContext);
                if (variant === 'legacy') return { items: [{ menuServiceItemRenderer: item }] };
                return { onTap: { innertubeCommand: { showSheetCommand: {
                    panelLoadingStrategy: { inlineContent: { sheetViewModel: { content: {
                        listViewModel: { listItems: [{ listItemViewModel: item }] }
                    } } } }
                } } } };
            };
            window.setModel = (card, model, controller = false) => {
                const owner = card.querySelector(config.variant === 'modern' ? 'button-view-model' : 'ytd-menu-renderer');
                if (controller) owner.polymerController = { data: model };
                else owner.data = model;
            };
            window.createSheetPopup = settings => {
                const sheet = document.createElement('yt-sheet-view-model');
                sheet.isWebComponentWrapper = true;
                sheet.data = Symbol('fixture sheet sentinel');
                sheet.positionTarget = document.querySelector(settings.otherOpener
                    ? '#second button-view-model' : '#first button-view-model');
                const popup = document.createElement('yt-list-view-model');
                popup.setAttribute('role', 'menu');
                const rows = settings.rows || [{ label: 'Not interested', token: settings.token ?? config.token }];
                const listItems = rows.map(row => ({ [row.download ? 'downloadListItemViewModel' : 'listItemViewModel']: {
                    ...window.entry('modern', row.token, row.label), ...(row.disabledModel || {})
                } }));
                if (settings.reverseModels) listItems.reverse();
                const sheetModel = { content: { listViewModel: { listItems } } };
                let hydrated = !settings.hydrateDelay;
                sheet.componentProps = { data: () => hydrated ? sheetModel : undefined };
                if (settings.hydrateDelay) setTimeout(() => { hydrated = true; }, settings.hydrateDelay);
                for (const row of rows) {
                    const holder = document.createElement(row.download ? 'yt-download-list-item-view-model' : 'yt-list-item-view-model');
                    if (row.download) {
                        // Livestreams retain an empty download holder in the sheet.
                        if (row.renderDownload) holder.innerHTML = '<yt-list-item-view-model><span>Download</span></yt-list-item-view-model>';
                        popup.append(holder);
                        continue;
                    }
                    holder.isWebComponentWrapper = true;
                    holder.data = Symbol('fixture item sentinel');
                    holder.rawProps = {};
                    let action = holder;
                    if (!settings.noButton) {
                        action = document.createElement('button');
                        action.className = 'ytListItemViewModelButtonOrAnchor';
                        if (!settings.unroled) action.setAttribute('role', 'menuitem');
                        holder.append(action);
                    }
                    const title = document.createElement('span');
                    title.className = 'ytListItemViewModelTitle';
                    title.textContent = row.label;
                    action.append(title);
                    action.addEventListener('click', () => { window.actions++; sheet.remove(); });
                    popup.append(holder);
                }
                sheet.append(popup);
                document.querySelector('ytd-popup-container').append(sheet);
                return popup;
            };
            window.createPopup = (settings = window.popupOptions) => {
                if (settings.sheet) return window.createSheetPopup(settings);
                const variant = settings.variant || config.variant;
                const popup = document.createElement(variant === 'legacy' ? 'ytd-menu-popup-renderer' : 'yt-list-view-model');
                if (variant === 'modern') popup.setAttribute('role', settings.role || 'menu');
                const tokens = settings.tokens || [settings.token ?? config.token];
                for (const token of tokens) {
                    const holder = document.createElement(variant === 'legacy' ? 'ytd-menu-service-item-renderer' : 'yt-list-item-view-model');
                    const model = window.entry(variant, token, settings.label || 'Not interested', settings.rendererContext);
                    if (settings.disabledModel) Object.assign(model, settings.disabledModel);
                    holder.data = settings.unknownModel ? {} : settings.wrapper
                        ? { [variant === 'legacy' ? 'menuServiceItemRenderer' : 'listItemViewModel']: model } : model;
                    if (settings.controllerToken) holder.polymerController = {
                        data: window.entry(variant, settings.controllerToken, settings.label || 'Not interested', settings.rendererContext)
                    };
                    let action = holder;
                    if (variant === 'modern') {
                        action = document.createElement('button');
                        action.setAttribute('role', settings.role === 'listbox' ? 'option' : 'menuitem');
                        holder.append(action);
                    }
                    if (settings.disabledOwnModel) action.data = {
                        ...window.entry(variant, token, settings.label || 'Not interested', settings.rendererContext),
                        ...settings.disabledOwnModel
                    };
                    if (settings.disabledDOM) {
                        if (variant === 'modern') action.disabled = true;
                        else action.setAttribute('aria-disabled', 'true');
                    }
                    action.textContent = settings.label || 'Not interested';
                    action.addEventListener('click', () => {
                        window.actions++;
                        if (!settings.keepOpen) popup.remove();
                    });
                    popup.append(holder);
                }
                document.querySelector('ytd-popup-container').append(popup);
                if (settings.focusPopup) (popup.querySelector('button') || popup).focus();
                return popup;
            };
            window.makeCard = (id, token = config.token) => {
                const card = document.createElement('ytd-rich-item-renderer');
                card.id = id;
                card.innerHTML = `<a href="/watch?v=${id}">Fixture video</a><ytd-menu-renderer>
                    <button-view-model><yt-icon-button><button class="native-menu">Menu</button></yt-icon-button></button-view-model>
                    </ytd-menu-renderer>`;
                const model = config.initialMalformed && id === 'first' ? { items: [null] }
                    : window.cardModel(config.variant, token, config.label, config.rendererContext);
                if (config.disabledMenuEntry) {
                    const entry = config.variant === 'legacy' ? model.items[0].menuServiceItemRenderer
                        : model.onTap.innertubeCommand.showSheetCommand.panelLoadingStrategy
                            .inlineContent.sheetViewModel.content.listViewModel.listItems[0].listItemViewModel;
                    Object.assign(entry, config.disabledMenuEntry);
                }
                if (config.disabledMenuModel) Object.assign(model, config.disabledMenuModel);
                window.setModel(card, model, config.controller);
                if (config.enabledController) {
                    const owner = card.querySelector(config.variant === 'modern' ? 'button-view-model' : 'ytd-menu-renderer');
                    owner.polymerController = { data: window.cardModel(config.variant, token, config.label, config.rendererContext) };
                }
                if (config.throwingData) {
                    const owner = card.querySelector(config.variant === 'modern' ? 'button-view-model' : 'ytd-menu-renderer');
                    owner.polymerController = { data: model };
                    Object.defineProperty(owner, 'data', { get: () => { throw new Error('Fixture getter failure'); } });
                }
                if (config.disabledMenuDOM) card.querySelector('.native-menu').disabled = true;
                card.querySelector('.native-menu').addEventListener('click', () => {
                    window.opens++;
                    if (window.beforePopup) window.beforePopup(card);
                    if (window.popupOptions.delay) setTimeout(() => window.createPopup(), window.popupOptions.delay);
                    else if (!window.popupOptions.noPopup) window.createPopup();
                });
                document.body.append(card);
                return card;
            };
            window.makeCard('first');
        }, {
            variant: 'legacy', token: 'fixture-token-a', label: 'Not interested', ...options
        });
        await page.addScriptTag({ content: source });
        await run(page);
        assert.deepEqual(errors, [], 'Malformed or changing native models must not cause uncaught errors.');
    } finally {
        await context.close();
    }
}

async function clickShortcut(page, focus = false) {
    await page.evaluate(shouldFocus => {
        const button = document.querySelector('.yt-quick-not-interested');
        if (shouldFocus) button.focus();
        button.click();
    }, focus);
}

async function settled(page) {
    await page.waitForFunction(() => !document.documentElement.classList.contains('yt-quick-not-interested-quiet')
        && !document.querySelector('.yt-quick-not-interested:disabled'));
}

async function state(page) {
    return page.evaluate(() => ({
        opens: window.opens, actions: window.actions,
        quiet: document.documentElement.classList.contains('yt-quick-not-interested-quiet'),
        popups: document.querySelectorAll('ytd-menu-popup-renderer,yt-list-view-model[role]').length,
        active: document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName
    }));
}

async function lateCardModel(page, { newCard = false, delay = 180 } = {}) {
    await page.evaluate(({ fresh, hydrationDelay }) => {
        document.dispatchEvent(new Event('yt-navigate-start'));
        const card = document.querySelector('#first');
        if (fresh) {
            card.remove();
            document.dispatchEvent(new Event('yt-navigate-finish'));
        }
        const target = fresh ? window.makeCard('late') : card;
        const owner = target.querySelector('button-view-model');
        const model = window.cardModel('modern', 'fixture-token-a');
        owner.isWebComponentWrapper = true;
        owner.data = Symbol('fixture menu sentinel');
        window.hydratedModel = undefined;
        window.modelReads = 0;
        owner.componentProps = { data: () => { window.modelReads++; return window.hydratedModel; } };
        // Cached cards are already connected. Their new model must be absent
        // when the navigation's decoration pass runs, just like new late cards.
        if (!fresh) document.dispatchEvent(new Event('yt-navigate-finish'));
        if (hydrationDelay !== null) setTimeout(() => { window.hydratedModel = model; }, hydrationDelay);
    }, { fresh: newCard, hydrationDelay: delay });
}

test('recognized legacy and modern models invoke exactly their matching native action', async () => {
    for (const options of [
        { variant: 'legacy' }, { variant: 'legacy', controller: true },
        { variant: 'legacy', throwingData: true },
        { variant: 'modern' }, { variant: 'modern', rendererContext: true },
        { variant: 'modern', throwingData: true }
    ]) {
        await fixture(async page => {
            assert.equal(await page.locator(shortcut).count(), 1);
            await clickShortcut(page);
            await page.waitForFunction(() => window.actions === 1);
            await settled(page);
            const result = await state(page);
            assert.equal(result.opens, 1);
            assert.equal(result.actions, 1);
            assert.equal(result.popups, 0);
        }, options);
    }
});

test('a lockup nested in a rich item is one card with one working shortcut', async () => {
    await fixture(async page => {
        const reads = await page.evaluate(async () => {
            const counts = { flat: 0, nested: 0 };
            for (const id of ['flat', 'nested']) {
                const card = window.makeCard(id);
                const owner = card.querySelector('ytd-menu-renderer');
                const model = owner.data;
                Object.defineProperty(owner, 'data', { get: () => { counts[id]++; return model; } });
                if (id === 'nested') {
                    const lockup = document.createElement('yt-lockup-view-model');
                    lockup.append(...card.childNodes);
                    card.append(lockup);
                }
            }
            await new Promise(resolve => setTimeout(resolve, 300));
            return counts;
        });
        assert.equal(await page.locator('#nested .yt-quick-not-interested').count(), 1);
        assert.ok(reads.flat > 0);
        assert.equal(reads.nested, reads.flat, 'A nested lockup must not be decorated a second time.');
        await page.evaluate(() => document.querySelector('#nested .yt-quick-not-interested').click());
        await page.waitForFunction(() => window.actions === 1);
        await settled(page);
    });
});

test('eligibility requires an exact English label and a nonempty feedback token', async () => {
    for (const options of [
        { token: '' }, { token: '   ' }, { token: null },
        { label: 'No me interesa' }, { label: 'Not interested in this channel' }
    ]) {
        await fixture(async page => {
            assert.equal(await page.locator(shortcut).count(), 0, JSON.stringify(options));
        }, options);
    }
    await fixture(async page => {
        assert.equal(await page.locator(shortcut).count(), 1);
    }, { label: '  NOT   INTERESTED  ' });
});

test('unknown, mismatched, or ambiguous popup models never invoke feedback', async () => {
    for (const popupOptions of [
        { token: 'fixture-token-b' }, { unknownModel: true },
        { tokens: ['fixture-token-a', 'fixture-token-b'] },
        { tokens: ['fixture-token-a', 'fixture-token-a'] },
        { controllerToken: 'fixture-token-b' }
    ]) {
        await fixture(async page => {
            await page.evaluate(settings => { window.popupOptions = settings; }, popupOptions);
            await clickShortcut(page);
            await settled(page);
            const result = await state(page);
            assert.equal(result.actions, 0, JSON.stringify(popupOptions));
            assert.equal(result.opens, 1);
            assert.equal(result.popups, 1, 'The native menu remains available for manual use.');
            assert.equal(result.quiet, false);
            assert.equal(await page.locator(shortcut).isDisabled(), false);
        });
    }
});

test('wrapped popup models and modern option commands remain supported', async () => {
    for (const settings of [
        { variant: 'legacy', wrapper: true },
        { variant: 'legacy', unknownModel: true, controllerToken: 'fixture-token-a' },
        { variant: 'modern', wrapper: true, role: 'listbox', rendererContext: true }
    ]) {
        await fixture(async page => {
            await page.evaluate(options => { window.popupOptions = options; }, settings);
            await clickShortcut(page);
            await page.waitForFunction(() => window.actions === 1);
            await settled(page);
            assert.equal((await state(page)).actions, 1);
        }, { variant: settings.variant });
    }
});

test('sheet-root models own modern actions even when leaf data is a Symbol sentinel', async () => {
    for (const settings of [{}, { unroled: true }, { noButton: true }]) {
        await fixture(async page => {
            await page.evaluate(options => { window.popupOptions = { sheet: true, ...options }; }, settings);
            await clickShortcut(page);
            await settled(page);
            const result = await state(page);
            assert.equal(result.opens, 1);
            assert.equal(result.actions, 1, JSON.stringify(settings));
            assert.equal(result.popups, 0);
        }, { variant: 'modern' });
    }
});

test('livestream sheets preserve action ownership across empty and nested download rows', async () => {
    for (const renderDownload of [false, true]) {
        for (const settings of [
            { token: 'fixture-token-a' }, { token: 'fixture-token-b' },
            { token: 'fixture-token-a', reverseModels: true }
        ]) {
            await fixture(async page => {
                await page.clock.install();
                await page.evaluate(settings => {
                    window.popupOptions = { sheet: true, reverseModels: settings.reverseModels, rows: [
                        { label: 'Share', token: 'fixture-share' },
                        { download: true, renderDownload: settings.renderDownload },
                        { label: 'Not interested', token: settings.token }
                    ] };
                }, { renderDownload, ...settings });
                await clickShortcut(page);
                await page.clock.runFor(150);
                const result = await state(page);
                assert.equal(result.opens, 1);
                const owned = settings.token === 'fixture-token-a' && !settings.reverseModels;
                assert.equal(result.actions, owned ? 1 : 0);
                assert.equal(result.popups, owned ? 0 : 1);
                assert.equal(result.quiet, false, 'A readable livestream sheet must settle without the fallback timeout.');
            }, { variant: 'modern' });
        }
    }
});

test('sheet ownership rejects another opener, mismatched tokens, disabled rows, and ambiguous mapping', async () => {
    for (const settings of [
        { otherOpener: true },
        { token: 'fixture-token-b' },
        { rows: [{ label: 'Not interested', token: 'fixture-token-a', disabledModel: { isDisabled: true } }] },
        { rows: [{ label: 'Share', token: 'fixture-share' }, { label: 'Not interested', token: 'fixture-token-a' }], reverseModels: true },
        { rows: [{ label: 'Not interested', token: 'fixture-token-a' }, { label: 'Not interested', token: 'fixture-token-a' }] }
    ]) {
        await fixture(async page => {
            await page.evaluate(options => {
                window.makeCard('second', 'fixture-token-a');
                window.popupOptions = { sheet: true, ...options };
            }, settings);
            await clickShortcut(page);
            await settled(page);
            const result = await state(page);
            assert.equal(result.actions, 0, JSON.stringify(settings));
            assert.equal(result.opens, 1);
            assert.equal(result.popups, 1, 'Unowned or unsafe native sheets remain available.');
            assert.equal(result.quiet, false);
        }, { variant: 'modern' });
    }
});

test('a sheet whose root model hydrates after opening can still invoke the matching action', async () => {
    await fixture(async page => {
        await page.evaluate(() => { window.popupOptions = { sheet: true, hydrateDelay: 180 }; });
        await clickShortcut(page);
        await page.waitForTimeout(250);
        await settled(page);
        const result = await state(page);
        assert.equal(result.opens, 1);
        assert.equal(result.actions, 1);
        assert.equal(result.popups, 0);
    }, { variant: 'modern' });
});

test('a disabled popup model cannot be masked by an enabled controller or parent model', async () => {
    for (const settings of [
        { variant: 'legacy', disabledModel: { isDisabled: true }, controllerToken: 'fixture-token-a' },
        { variant: 'modern', disabledModel: { enabled: false }, controllerToken: 'fixture-token-a' },
        { variant: 'modern', disabledModel: { state: 'BUTTON_VIEW_MODEL_STATE_DISABLED' }, controllerToken: 'fixture-token-a' },
        { variant: 'modern', disabledOwnModel: { isDisabled: true } },
        { variant: 'legacy', disabledDOM: true },
        { variant: 'modern', disabledDOM: true }
    ]) {
        await fixture(async page => {
            await page.evaluate(options => { window.popupOptions = options; }, settings);
            await clickShortcut(page);
            await settled(page);
            const result = await state(page);
            assert.equal(result.actions, 0, JSON.stringify(settings));
            assert.equal(result.opens, 1);
            assert.equal(result.popups, 1);
            assert.equal(await page.locator(shortcut).isDisabled(), false);
        }, { variant: settings.variant });
    }
});

test('disabled native action entries and button models cannot gain shortcuts through an enabled controller', async () => {
    for (const options of [
        { variant: 'legacy', disabledMenuEntry: { isDisabled: true } },
        { variant: 'modern', disabledMenuEntry: { enabled: false } },
        { variant: 'modern', disabledMenuEntry: { state: 'BUTTON_VIEW_MODEL_STATE_DISABLED' } },
        { variant: 'modern', disabledMenuModel: { isDisabled: true } },
        { variant: 'legacy', disabledMenuDOM: true },
        { variant: 'modern', disabledMenuDOM: true }
    ]) {
        await fixture(async page => {
            assert.equal(await page.locator(shortcut).count(), 0, JSON.stringify(options));
            assert.equal((await state(page)).opens, 0);
        }, { ...options, enabledController: true });
    }
});

test('changing the native token while opening the menu cancels the captured action', async () => {
    for (const mutateInPlace of [false, true]) {
        await fixture(async page => {
            await page.evaluate(inPlace => {
                window.beforePopup = card => {
                    if (inPlace) card.querySelector('ytd-menu-renderer').data.items[0]
                        .menuServiceItemRenderer.serviceEndpoint.feedbackEndpoint.feedbackToken = 'fixture-token-b';
                    else window.setModel(card, window.cardModel('legacy', 'fixture-token-b'));
                };
            }, mutateInPlace);
            await clickShortcut(page);
            await settled(page);
            assert.equal((await state(page)).actions, 0);
            assert.equal((await state(page)).popups, 1);
        });
    }
});

test('navigation stop suspends activation and finish resumes exactly one shortcut', async () => {
    await fixture(async page => {
        await page.evaluate(() => document.dispatchEvent(new Event('yt-navigate-start')));
        await clickShortcut(page);
        await page.waitForTimeout(100);
        assert.equal((await state(page)).opens, 0);
        await page.evaluate(() => document.dispatchEvent(new Event('yt-navigate-finish')));
        assert.equal(await page.locator(shortcut).count(), 1);
        await clickShortcut(page);
        await page.waitForFunction(() => window.actions === 1);
        assert.equal((await state(page)).opens, 1);
    });
});

test('cached and newly inserted cards gain shortcuts after late menu-model hydration without hover', async () => {
    for (const newCard of [false, true]) {
        for (const delay of [180, 600]) {
            await fixture(async page => {
                await page.clock.install();
                await lateCardModel(page, { newCard, delay });
                await page.clock.runFor(1300);
                assert.equal(await page.locator(shortcut).count(), 1, JSON.stringify({ newCard, delay }));
                assert.equal((await state(page)).opens, 0, 'Hydration discovery must not open native menus.');
                assert.equal((await state(page)).actions, 0);
            }, { variant: 'modern' });
        }
    }
});

test('navigation and pagehide suspend pending hydration retries until the page resumes', async () => {
    for (const pageHide of [false, true]) {
        await fixture(async page => {
            await page.clock.install();
            await lateCardModel(page, { delay: 600 });
            await page.clock.runFor(100);
            await page.evaluate(hide => {
                if (hide) window.dispatchEvent(new PageTransitionEvent('pagehide'));
                else document.dispatchEvent(new Event('yt-navigate-start'));
            }, pageHide);
            const reads = await page.evaluate(() => window.modelReads);
            await page.clock.runFor(1500);
            assert.equal(await page.locator(shortcut).count(), 0);
            assert.equal(await page.evaluate(() => window.modelReads), reads, 'Suspended pages must stop checking native data.');
            await page.evaluate(hide => {
                if (hide) window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                else document.dispatchEvent(new Event('yt-navigate-finish'));
            }, pageHide);
            assert.equal(await page.locator(shortcut).count(), 1);
        }, { variant: 'modern' });
    }
});

test('permanently unavailable native data does not cause endless hydration polling', async () => {
    await fixture(async page => {
        await page.clock.install();
        await lateCardModel(page, { delay: null });
        await page.clock.runFor(10000);
        const reads = await page.evaluate(() => window.modelReads);
        assert.ok(reads > 0);
        await page.clock.runFor(5000);
        assert.equal(await page.evaluate(() => window.modelReads), reads, 'Hydration polling must have a finite lifetime.');
        assert.equal(await page.locator(shortcut).count(), 0);
        assert.equal((await state(page)).opens, 0);
        await page.evaluate(() => { window.hydratedModel = window.cardModel('modern', 'fixture-token-a'); });
        await page.clock.runFor(1000);
        assert.equal(await page.locator(shortcut).count(), 0, 'Expired retries must not resume merely because data eventually appears.');
    }, { variant: 'modern' });
});

test('native rendering completion discovers models that hydrate after the retry deadline', async () => {
    for (const type of ['yt-renderidom-finished', 'yt-rendererstamper-finished']) {
        await fixture(async page => {
            await page.clock.install();
            await lateCardModel(page, { delay: 2500 });
            await page.clock.runFor(3000);
            assert.equal(await page.locator(shortcut).count(), 0, 'Late data alone does not restart expired retries.');
            await page.evaluate(eventType => {
                document.querySelector('#first button-view-model').dispatchEvent(new Event(eventType, { bubbles: true }));
            }, type);
            await page.clock.runFor(200);
            assert.equal(await page.locator(shortcut).count(), 1, type);
            assert.equal((await state(page)).opens, 0);
            assert.equal((await state(page)).actions, 0);
        }, { variant: 'modern' });
    }
});

test('a container rendering event leaves cards that already have a shortcut alone', async () => {
    await fixture(async page => {
        const reads = await page.evaluate(async () => {
            const counts = { decorated: 0, bare: 0 };
            const decorated = window.makeCard('decorated');
            await new Promise(resolve => setTimeout(resolve, 300));
            const bare = window.makeCard('bare', '');
            await new Promise(resolve => setTimeout(resolve, 2500));
            for (const [name, card] of [['decorated', decorated], ['bare', bare]]) {
                const owner = card.querySelector('ytd-menu-renderer');
                const model = owner.data;
                Object.defineProperty(owner, 'data', { get: () => { counts[name]++; return model; } });
            }
            decorated.parentElement.dispatchEvent(new Event('yt-rendererstamper-finished', { bubbles: true }));
            await new Promise(resolve => setTimeout(resolve, 300));
            return counts;
        });
        assert.equal(await page.locator('#decorated .yt-quick-not-interested').count(), 1);
        assert.equal(reads.decorated, 0, 'A decorated card must not be inspected again.');
        assert.ok(reads.bare > 0, 'A card without a shortcut must still be retried.');
    });
});

test('native menu replacement and removal reconcile stale shortcut hosts', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const card = document.querySelector('#first');
            const oldHost = card.querySelector('button-view-model');
            const replacement = oldHost.cloneNode(true);
            replacement.querySelector('.yt-quick-not-interested')?.remove();
            oldHost.replaceWith(replacement);
            window.setModel(card, window.cardModel('legacy', 'fixture-token-a'));
        });
        await page.waitForTimeout(250);
        assert.equal(await page.locator(shortcut).count(), 1);
        assert.equal(await page.locator('.yt-quick-not-interested-host').count(), 1);
        await page.evaluate(() => document.querySelector('#first .native-menu').remove());
        await page.waitForTimeout(250);
        assert.equal(await page.locator(shortcut).count(), 0);
        assert.equal(await page.locator('.yt-quick-not-interested-host').count(), 0);
    });
});

test('moving the same native menu removes the old shortcut and refreshes its binding', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const menu = document.querySelector('#first .native-menu');
            const oldHost = menu.parentElement;
            oldHost.id = 'old-host';
            const newHost = document.createElement('yt-icon-button');
            newHost.id = 'new-host';
            oldHost.parentElement.append(newHost);
            newHost.append(menu);
        });
        await page.waitForTimeout(250);
        assert.equal(await page.locator(shortcut).count(), 1);
        assert.equal(await page.locator('#old-host ' + shortcut).count(), 0);
        assert.equal(await page.locator('#old-host').evaluate(host => host.classList.contains('yt-quick-not-interested-host')), false);
        assert.equal(await page.locator('#new-host ' + shortcut).count(), 1);
        await clickShortcut(page);
        await page.waitForFunction(() => window.actions === 1);
        await settled(page);
        assert.equal((await state(page)).opens, 1);
    });
});

test('a watch-sidebar lockup with its menu moved to the bottom right keeps its full text width', async () => {
    await fixture(async page => {
        const layout = await page.evaluate(async () => {
            // Mirrors the live watch sidebar: the metadata element carries the
            // move-to-bottom-right class and the menu is absolute below the text.
            const lockup = document.createElement('yt-lockup-view-model');
            lockup.id = 'sidebar';
            lockup.style.cssText = 'display:block; width:420px;';
            lockup.innerHTML = `<div style="display:flex; position:relative; height:150px;">
                <a href="/watch?v=sidebar" style="display:block; width:260px; flex:none;">Thumbnail</a>
                <div style="position:relative; flex:1; min-width:0;">
                    <yt-lockup-metadata-view-model style="display:flex;" class="ytLockupMetadataViewModelHost
                        ytLockupMetadataViewModelHorizontal ytLockupMetadataViewModelCompact
                        ytLockupMetadataViewModelMoveLockupOverflowMenuToBottomRight ytLockupMetadataViewModelHasMenuButton">
                        <div class="ytLockupMetadataViewModelTextContainer" style="flex:1; min-width:0;"><h3 id="sidebar-title">Sidebar title</h3></div>
                        <div class="ytLockupMetadataViewModelMenuButton" style="position:absolute; right:0; bottom:0;">
                            <button-view-model><button class="native-menu">Menu</button></button-view-model>
                        </div>
                    </yt-lockup-metadata-view-model>
                </div>
            </div>`;
            lockup.querySelector('button-view-model').data = window.cardModel('modern', 'fixture-token-b');
            const text = lockup.querySelector('.ytLockupMetadataViewModelTextContainer');
            const title = lockup.querySelector('#sidebar-title');
            document.body.append(lockup);
            const before = title.getBoundingClientRect().width;
            await new Promise(resolve => setTimeout(resolve, 300));
            const button = lockup.querySelector('.yt-quick-not-interested');
            const textBox = text.getBoundingClientRect();
            const buttonBox = button?.getBoundingClientRect();
            const menuBox = lockup.querySelector('.native-menu').getBoundingClientRect();
            return {
                before, after: title.getBoundingClientRect().width, decorated: Boolean(button),
                beside: buttonBox && buttonBox.right <= menuBox.left && buttonBox.top >= textBox.bottom
            };
        });
        assert.ok(layout.decorated);
        assert.equal(layout.after, layout.before, 'The shortcut must not narrow the sidebar title.');
        assert.ok(layout.beside, 'The shortcut sits left of the menu, below the text.');
    });
});

test('a malformed card does not prevent another valid card from being decorated', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            const first = document.querySelector('#first');
            window.setModel(first, { items: [{ menuServiceItemRenderer: { text: { runs: [null] } } }] });
            first.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
            window.makeCard('second', 'fixture-token-b');
        });
        await page.waitForTimeout(250);
        assert.equal(await page.locator('#first ' + shortcut).count(), 0);
        assert.equal(await page.locator('#second ' + shortcut).count(), 1);
    });
});

test('a null native item during startup does not disable later card observation', async () => {
    await fixture(async page => {
        assert.equal(await page.locator(shortcut).count(), 0);
        await page.evaluate(() => window.makeCard('second', 'fixture-token-b'));
        await page.waitForTimeout(250);
        assert.equal(await page.locator('#first ' + shortcut).count(), 0);
        assert.equal(await page.locator('#second ' + shortcut).count(), 1);
    }, { initialMalformed: true });
});

test('the deadline prevents actions from late popups and delayed polling callbacks', async () => {
    for (const latePopup of [false, true]) {
        await fixture(async page => {
            await page.clock.install();
            await page.evaluate(late => { window.popupOptions = late ? { delay: 1900 } : {}; }, latePopup);
            await clickShortcut(page);
            if (latePopup) await page.clock.runFor(2100);
            else await page.clock.fastForward(1900);
            const result = await state(page);
            assert.equal(result.actions, 0);
            assert.equal(result.opens, 1);
            assert.equal(result.popups, 1);
            assert.equal(result.quiet, false);
            assert.equal(await page.locator(shortcut).isDisabled(), false);
        });
    }
});

test('keyboard activation restores focus after a successful native action', async () => {
    for (const variant of ['legacy', 'modern']) {
        await fixture(async page => {
            await page.evaluate(() => { window.popupOptions = { focusPopup: true }; });
            await page.locator(shortcut).focus();
            await page.keyboard.press('Enter');
            await page.waitForFunction(() => window.actions === 1);
            await settled(page);
            assert.equal((await state(page)).active, 'yt-quick-not-interested');
        }, { variant });
    }
});

test('a no-popup timeout restores focus after trusted keyboard activation', async () => {
    await fixture(async page => {
        await page.clock.install();
        await page.evaluate(() => { window.popupOptions = { noPopup: true }; });
        await page.locator(shortcut).focus();
        await page.keyboard.press('Enter');
        await page.clock.fastForward(1900);
        const result = await state(page);
        assert.equal(result.opens, 1);
        assert.equal(result.actions, 0);
        assert.equal(result.quiet, false);
        assert.equal(result.active, 'yt-quick-not-interested');
    });
});

test('trusted pointer and keyboard cancellation preserve the chosen focus', async () => {
    for (const pointer of [false, true]) {
        await fixture(async page => {
            await page.evaluate(() => { window.popupOptions = { noPopup: true }; });
            await page.locator(shortcut).focus();
            await page.keyboard.press('Enter');
            if (pointer) await page.locator('#external').click();
            else {
                await page.locator('#external').focus();
                await page.keyboard.press('Escape');
            }
            await settled(page);
            const result = await state(page);
            assert.equal(result.opens, 1);
            assert.equal(result.actions, 0);
            assert.equal(result.active, 'external');
        });
    }
});

test('page lifecycle suspends work and duplicate injection retains one shortcut handler', async () => {
    await fixture(async page => {
        await page.addScriptTag({ content: source });
        assert.equal(await page.locator(shortcut).count(), 1);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
        await clickShortcut(page);
        await page.waitForTimeout(100);
        assert.equal((await state(page)).opens, 0);
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        assert.equal(await page.locator(shortcut).count(), 1);
        await clickShortcut(page);
        await page.waitForFunction(() => window.actions === 1);
        await settled(page);
        assert.equal((await state(page)).opens, 1);
        assert.equal((await state(page)).actions, 1);
    });
});

test('completion preserves focus moved to another control or native menu', async () => {
    for (const native of [false, true]) {
        await fixture(async page => {
            await page.evaluate(nativeFocus => {
                window.beforePopup = card => (nativeFocus ? card.querySelector('.native-menu') : document.querySelector('#external')).focus();
            }, native);
            await clickShortcut(page, true);
            await page.waitForFunction(() => window.actions === 1);
            await settled(page);
            assert.equal((await state(page)).active, native ? 'native-menu' : 'external');
        });
    }
});

test('cancellation does not steal focus or act on a recycled card', async () => {
    await fixture(async page => {
        await page.evaluate(() => {
            window.beforePopup = card => {
                card.querySelector('a').href = '/watch?v=recycled';
                document.querySelector('#external').focus();
            };
        });
        await clickShortcut(page, true);
        await settled(page);
        const result = await state(page);
        assert.equal(result.actions, 0);
        assert.equal(result.active, 'external');
        assert.equal(result.popups, 1);
    });
});
