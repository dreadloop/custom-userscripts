// ==UserScript==
// @name         YouTube Native Transcript Button + Copy
// @namespace    local.youtube.native-transcript
// @version      1.2.2
// @description  Adds a Transcript button between Like and Share and a Copy button to YouTube's native transcript panel.
// @match        https://www.youtube.com/*
// @grant        GM_setClipboard
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const ACTION_ID = 'yt-native-transcript-action';
  const ACTION_WRAPPER_ATTR = 'data-yt-native-transcript-action';
  const COPY_ID = 'yt-native-transcript-copy';
  const COPY_SLOT_ATTR = 'data-yt-native-transcript-copy-slot';

  const PANEL_IDS = [
    'engagement-panel-searchable-transcript',
    'PAmodern_transcript_view'
  ];

  const uw = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  let copying = false;

  const isWatchPage = () =>
    location.pathname === '/watch' &&
    new URLSearchParams(location.search).has('v');

  const clean = value =>
    String(value || '')
      .replace(/\u200b/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const isVisible = el =>
    !!el &&
    el.isConnected &&
    getComputedStyle(el).display !== 'none' &&
    getComputedStyle(el).visibility !== 'hidden' &&
    el.getClientRects().length > 0;

  function makeSvg(path) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const p = document.createElementNS(ns, 'path');

    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'display:block;fill:currentColor';

    p.setAttribute('d', path);
    svg.appendChild(p);

    return svg;
  }

  const icons = {
    transcript: () =>
      makeSvg(
        'M4 5h16v2H4V5zm0 4h16v2H4V9zm0 4h10v2H4v-2zm0 4h10v2H4v-2zm12-4 5 3-5 3v-6z'
      ),

    copy: () =>
      makeSvg(
        'M8 7V4h12v12h-3v4H4V7h4zm2-1v1h7v7h1V6h-8zM6 9v9h9V9H6z'
      ),

    ok: () =>
      makeSvg(
        'M9.1 16.2 4.9 12l1.4-1.4 2.8 2.8 8.6-8.6 1.4 1.4-10 10z'
      ),

    error: () =>
      makeSvg(
        'M11 5h2v9h-2V5zm0 11h2v2h-2v-2z'
      )
  };

  function stripIds(root) {
    root.removeAttribute?.('id');

    root
      .querySelectorAll?.('[id]')
      .forEach(el => el.removeAttribute('id'));
  }

  function makeFallbackIconHost() {
    const host = document.createElement('div');

    host.className =
  'ytSpecButtonShapeNextIcon ytSpecButtonShapeNextElevatedContent';
    host.setAttribute('aria-hidden', 'true');

    return host;
  }

  function makeFallbackTextHost() {
    const host = document.createElement('div');

   host.className =
  'ytSpecButtonShapeNextButtonTextContent';

    return host;
  }

  function cloneYouTubeButton(
    source,
    {
      id,
      label,
      icon,
      iconOnly = false
    }
  ) {
    const button = source.cloneNode(true);

    stripIds(button);

    // Keep the native content wrappers, decorative layers, and touch
    // feedback in their original positions. Elevated buttons rely on this
    // structure for their border, gradient, and foreground stacking.
    let iconHost = button.querySelector(
      '.ytSpecButtonShapeNextIcon, ' +
      '.yt-spec-button-shape-next__icon, ' +
      '.yt-spec-button-shape-next__icon-leading'
    );
    const textHost = button.querySelector(
      '.ytSpecButtonShapeNextButtonTextContent, ' +
      '.yt-spec-button-shape-next__button-text-content'
    );

    if (!iconHost) {
      iconHost = makeFallbackIconHost();
      if (textHost) {
        textHost.before(iconHost);
      } else {
        button.prepend(iconHost);
      }
    }

    iconHost.dataset.ytNativeTranscriptIcon = '1';
    iconHost.setAttribute('aria-hidden', 'true');
    iconHost.replaceChildren(icon);

    if (iconOnly) {
      textHost?.remove();
    } else if (textHost) {
      // Preserve nested typography/elevation wrappers as well.
      const walker = document.createTreeWalker(textHost, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      const labelNode = textNodes.find(node => node.textContent.trim());
      if (labelNode) {
        labelNode.textContent = label;
        for (const node of textNodes) {
          if (node !== labelNode) node.textContent = '';
        }
      } else {
        textHost.append(label);
      }
    } else {
      const fallbackText = makeFallbackTextHost();
      fallbackText.textContent = label;
      iconHost.after(fallbackText);
    }

    // A cloned node does not inherit JS listeners. Remove source-specific
    // accessibility references and inline handlers, retaining native CSS.
    for (const element of [button, ...button.querySelectorAll('*')]) {
      for (const attribute of [...element.attributes]) {
        if (/^on/i.test(attribute.name) ||
            ['aria-labelledby', 'aria-describedby'].includes(attribute.name)) {
          element.removeAttribute(attribute.name);
        }
      }
    }

    button.id = id;
    button.type = 'button';

    button.setAttribute(
      'aria-label',
      label
    );

    button.setAttribute(
      'title',
      label
    );

    for (const attr of [
      'href',
      'aria-pressed',
      'aria-expanded',
      'aria-haspopup',
      'aria-controls',
      'command',
      'commandfor',
      'data-command'
    ]) {
      button.removeAttribute(attr);
    }

    return button;
  }

  function setManagedIcon(button, icon) {
    button
      .querySelector(
        '[data-yt-native-transcript-icon="1"]'
      )
      ?.replaceChildren(icon);
  }

  function actionRow() {
    return (
      document.querySelector(
        'ytd-watch-metadata #actions #top-level-buttons-computed'
      ) ||
      document.querySelector(
        'ytd-watch-metadata #top-level-buttons-computed'
      ) ||
      document.querySelector(
        'ytd-video-primary-info-renderer #top-level-buttons-computed'
      )
    );
  }

  function directChildUnder(node, ancestor) {
    let current = node;

    while (
      current?.parentElement &&
      current.parentElement !== ancestor
    ) {
      current = current.parentElement;
    }

    return current?.parentElement === ancestor
      ? current
      : null;
  }

  function shareButton(row) {
    return (
      [...row.querySelectorAll('button')]
        .find(button => {
          const label = clean(
            `${
              button.getAttribute('aria-label') || ''
            } ${
              button.textContent || ''
            }`
          );

          return /\bshare\b/i.test(label);
        }) ||
      null
    );
  }

  function ensureActionButton() {
    const existingWrapper =
      document.querySelector(
        `[${ACTION_WRAPPER_ATTR}="1"]`
      );

    if (!isWatchPage()) {
      existingWrapper?.remove();
      return;
    }

    const row = actionRow();

    const share =
      row &&
      shareButton(row);

    const shareItem =
      share &&
      directChildUnder(
        share,
        row
      );

    if (
      !row ||
      !share ||
      !shareItem
    ) {
      return;
    }

    if (existingWrapper) {
      if (
        existingWrapper.parentElement !== row
      ) {
        existingWrapper.remove();
      } else {
        if (
          existingWrapper.nextElementSibling !==
          shareItem
        ) {
          row.insertBefore(
            existingWrapper,
            shareItem
          );
        }

        return;
      }
    }

const button =
  cloneYouTubeButton(
    share,
    {
      id: ACTION_ID,
      label: 'Transcript',
      icon: icons.transcript()
    }
  );

button.addEventListener(
  'click',
  async event => {
    event.preventDefault();
    event.stopPropagation();

    installCopyAfterOpen();
    await openTranscript();
  },
  true
);

const wrapper =
  document.createElement('span');

wrapper.setAttribute(
  ACTION_WRAPPER_ATTR,
  '1'
);

wrapper.style.cssText =
  'display:flex;align-items:center;flex:0 0 auto;margin-inline-start:8px';

wrapper.appendChild(button);

    // Like/Dislike → Transcript → Share
    row.insertBefore(
      wrapper,
      shareItem
    );
  }

  function transcriptPanels() {
    return [
      ...document.querySelectorAll(
        'ytd-engagement-panel-section-list-renderer'
      )
    ].filter(panel => {
      const controller =
        panel.polymerController ||
        panel.inst;

      const id =
        panel.getAttribute('target-id') ||
        panel.getAttribute('data-target-id') ||
        controller?.data?.panelIdentifier ||
        controller?.data?.targetId ||
        '';

      return (
        PANEL_IDS.includes(id) ||
        /transcript/i.test(id) ||
        !!panel.querySelector(
          [
            'ytd-transcript-renderer',
            'ytd-transcript-search-panel-renderer',
            'transcript-segment-view-model',
            'ytd-transcript-segment-renderer'
          ].join(', ')
        )
      );
    });
  }

  const openTranscriptPanel = () =>
    transcriptPanels()
      .find(isVisible) ||
    null;

  function panelId(panel) {
    const controller =
      panel?.polymerController ||
      panel?.inst;

    return (
      panel?.getAttribute('target-id') ||
      panel?.getAttribute('data-target-id') ||
      controller?.data?.panelIdentifier ||
      controller?.data?.targetId ||
      ''
    );
  }

  function hasSegments(panel) {
    return (
      !!panel &&
      !!panel.querySelector(
        [
          'ytd-transcript-segment-renderer',
          'transcript-segment-view-model'
        ].join(', ')
      )
    );
  }

  async function waitForVisiblePanel(
    timeout = 1000
  ) {
    const end =
      performance.now() +
      timeout;

    while (
      performance.now() <
      end
    ) {
      const panel =
        openTranscriptPanel();

      if (panel) {
        return panel;
      }

      await sleep(50);
    }

    return null;
  }

  async function waitForPopulatedPanel(
    timeout = 4000
  ) {
    const end =
      performance.now() +
      timeout;

    while (
      performance.now() <
      end
    ) {
      const panel =
        openTranscriptPanel();

      if (
        panel &&
        hasSegments(panel)
      ) {
        return panel;
      }

      await sleep(50);
    }

    return null;
  }

  function nativeShowTranscriptControl() {
    const scope =
      document.querySelector(
        'ytd-watch-metadata'
      ) ||
      document;

    /*
     * First choice: YouTube's actual transcript
     * section in the description.
     *
     * This avoids accidentally matching
     * "Close transcript".
     */
    const native =
      scope.querySelector(
        'ytd-video-description-transcript-section-renderer button'
      ) ||
      scope.querySelector(
        'ytd-video-description-transcript-section-renderer [role="button"]'
      );

    if (native) {
      return native;
    }

    /*
     * A/B fallback for layouts where the
     * renderer name differs.
     *
     * Explicitly reject Close/Hide controls.
     */
    return (
      [
        ...scope.querySelectorAll(
          'button, [role="button"]'
        )
      ].find(el => {
        if (
          el.id === ACTION_ID ||
          el.closest?.(
            `#${ACTION_ID}`
          )
        ) {
          return false;
        }

        const label = clean(
          [
            el.getAttribute(
              'aria-label'
            ) || '',
            el.getAttribute(
              'title'
            ) || '',
            el.textContent || ''
          ].join(' ')
        );

        if (
          /\b(?:close|hide)\s+transcript\b/i
            .test(label)
        ) {
          return false;
        }

        return (
          /\bshow\s+transcript\b/i
            .test(label) ||
          /^transcript$/i
            .test(label)
        );
      }) ||
      null
    );
  }

  async function clickNativeTranscriptControl() {
    const control =
      nativeShowTranscriptControl();

    if (!control) {
      return null;
    }

    const button =
      control.closest(
        'button, [role="button"]'
      ) ||
      control;

    button.click();

    const panel =
      await waitForVisiblePanel(
        1000
      );

    if (!panel) {
      return null;
    }

    return hasSegments(panel)
      ? panel
      : await waitForPopulatedPanel(
          4000
        );
  }

  async function descriptionFallback() {
    const metadata =
      document.querySelector(
        'ytd-watch-metadata'
      );

    const expander =
      metadata?.querySelector(
        [
          '#description-inline-expander',
          'ytd-text-inline-expander'
        ].join(', ')
      ) ||
      document.querySelector(
        [
          '#description-inline-expander',
          'ytd-text-inline-expander'
        ].join(', ')
      );

    if (!expander) {
      return null;
    }

    const more =
      expander.querySelector(
        '#expand'
      ) ||
      expander.querySelector(
        'button[aria-label*="more" i]'
      );

    const less =
      expander.querySelector(
        '#collapse'
      ) ||
      expander.querySelector(
        'button[aria-label*="less" i]'
      );

    const alreadyExpanded =
      !!less &&
      isVisible(less);

    const x = scrollX;
    const y = scrollY;

    try {
      if (!alreadyExpanded) {
        if (!more) {
          return null;
        }

        more.click();

        await sleep(100);

        scrollTo(
          x,
          y
        );
      }

      return await clickNativeTranscriptControl();
    } finally {
      if (!alreadyExpanded) {
        const collapse =
          expander.querySelector(
            '#collapse'
          ) ||
          expander.querySelector(
            'button[aria-label*="less" i]'
          );

        collapse?.click();

        scrollTo(
          x,
          y
        );
      }
    }
  }

  function revealAlreadyPopulatedPanel(
    panel
  ) {
    if (
      !panel ||
      !hasSegments(panel)
    ) {
      return false;
    }

    const id =
      panelId(panel);

    const flexy =
      document.querySelector(
        'ytd-watch-flexy'
      );

    const controller =
      flexy?.polymerController ||
      flexy?.inst ||
      flexy;

    if (
      !id ||
      typeof controller
        ?.resolveCommand !==
        'function'
    ) {
      return false;
    }

    try {
      controller.resolveCommand(
        {
          signalServiceEndpoint: {
            signal:
              'CLIENT_SIGNAL',

            actions: [
              {
                showEngagementPanelEndpoint: {
                  panelIdentifier:
                    id
                }
              }
            ]
          }
        },
        {},
        false
      );

      return true;
    } catch {
      return false;
    }
  }

  async function openTranscript() {
    let panel =
      openTranscriptPanel();

    /*
     * An empty pre-rendered shell is not
     * a successful transcript.
     */
    if (
      panel &&
      hasSegments(panel)
    ) {
      ensureCopyButton(
        panel
      );

      return panel;
    }

    /*
     * Preferred path:
     *
     * Genuine click on YouTube's own
     * Show transcript control so YouTube
     * performs its normal transcript fetch.
     */
    panel =
      await clickNativeTranscriptControl();

    /*
     * Some layouts do not instantiate that
     * control until the description is expanded.
     *
     * Expand invisibly, click, then restore.
     */
    if (!panel) {
      panel =
        await descriptionFallback();
    }

    /*
     * Last resort:
     *
     * Only reveal a panel synthetically if it
     * is already populated.
     *
     * Synthetic show-panel commands do not
     * fetch transcript data, so they must never
     * be used on an empty placeholder.
     */
    if (!panel) {
      for (
        const candidate
        of transcriptPanels()
      ) {
        if (
          !hasSegments(candidate)
        ) {
          continue;
        }

        if (
          !revealAlreadyPopulatedPanel(
            candidate
          )
        ) {
          continue;
        }

        const shown =
          await waitForVisiblePanel(
            700
          );

        if (
          shown &&
          hasSegments(shown)
        ) {
          panel = shown;
          break;
        }
      }
    }

    if (panel) {
      ensureCopyButton(
        panel
      );
    }

    return panel;
  }

  function transcriptHeader(panel) {
    return (
      panel?.querySelector(
        'ytd-engagement-panel-title-header-renderer'
      ) ||
      panel?.querySelector(
        '#header, #title-header'
      ) ||
      null
    );
  }

  function closeButton(panel) {
    const header =
      transcriptHeader(panel);

    if (!header) {
      return null;
    }

    return (
      header.querySelector(
        '#visibility-button button[aria-label*="close" i]'
      ) ||
      header.querySelector(
        '#visibility-button button'
      ) ||
      [
        ...header.querySelectorAll(
          'button'
        )
      ].find(button =>
        /\bclose\b/i.test(
          `${
            button.getAttribute(
              'aria-label'
            ) || ''
          } ${
            button.getAttribute(
              'title'
            ) || ''
          }`
        )
      ) ||
      null
    );
  }

  function ensureCopyButton(
    panel = openTranscriptPanel()
  ) {
    if (!panel) {
      return;
    }

    const header =
      transcriptHeader(panel);

    const close =
      closeButton(panel);

    if (
      !header ||
      !close
    ) {
      return;
    }

    const visibilitySlot =
      header.querySelector(
        '#visibility-button'
      ) ||
      close.closest(
        '#visibility-button'
      );

    if (
      !visibilitySlot
        ?.parentElement
    ) {
      return;
    }

    const parent =
      visibilitySlot.parentElement;

    let slot =
      header.querySelector(
        `[${COPY_SLOT_ATTR}="1"]`
      );

    if (slot) {
      if (
        slot.parentElement !==
        parent
      ) {
        slot.remove();
        slot = null;
      } else {
        if (
          slot.nextElementSibling !==
          visibilitySlot
        ) {
          parent.insertBefore(
            slot,
            visibilitySlot
          );
        }

        return;
      }
    }

    /*
     * Clone the actual native Close button for
     * its current YouTube classes/interaction
     * styling, then replace its icon for the
     * icon-only Copy button.
     *
     * The original X remains untouched.
     */
    const copyButton =
      cloneYouTubeButton(
        close,
        {
          id: COPY_ID,
          label:
            'Copy transcript',
          icon:
            icons.copy(),
          iconOnly: true
        }
      );

    copyButton.addEventListener(
      'click',
      async event => {
        event.preventDefault();
        event.stopPropagation();

        await copyTranscript(
          copyButton
        );
      },
      true
    );

    /*
     * This is a peer of YouTube's visibility/
     * Close slot, inserted immediately before it.
     *
     * It is never inserted inside the Close
     * renderer.
     */
    slot =
        visibilitySlot.cloneNode(false);

        stripIds(slot);

        slot.setAttribute(
            COPY_SLOT_ATTR,
            '1'
        );

        slot.removeAttribute('aria-label');
        slot.removeAttribute('title');
        slot.removeAttribute('hidden');

        slot.style.cssText = [
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'flex:0 0 auto'
        ].join(';');

        slot.appendChild(
            copyButton
        );

    parent.insertBefore(
      slot,
      visibilitySlot
    );
  }

  function runsText(value) {
    if (!value) {
      return '';
    }

    if (
      typeof value ===
      'string'
    ) {
      return value;
    }

    if (
      typeof value.simpleText ===
      'string'
    ) {
      return value.simpleText;
    }

    if (
      typeof value.content ===
      'string'
    ) {
      return value.content;
    }

    if (
      Array.isArray(
        value.runs
      )
    ) {
      return value.runs
        .map(
          run =>
            run?.text ||
            run?.content ||
            ''
        )
        .join('');
    }

    return '';
  }

  function finalize(lines) {
    const out = [];

    for (
      const raw
      of lines
    ) {
      const line =
        clean(raw);

      if (
        !line ||
        /^\d{1,2}:\d{2}(?::\d{2})?$/
          .test(line)
      ) {
        continue;
      }

      if (
        line !== out.at(-1)
      ) {
        out.push(line);
      }
    }

    return out
      .join('\n')
      .trim();
  }

  function walk(root, visit) {
    if (
      !root ||
      typeof root !== 'object'
    ) {
      return;
    }

    const seen =
      new WeakSet();

    const stack =
      [root];

    while (
      stack.length
    ) {
      const value =
        stack.pop();

      if (
        !value ||
        typeof value !==
          'object' ||
        seen.has(value)
      ) {
        continue;
      }

      seen.add(value);

      visit(value);

      const children =
        Array.isArray(value)
          ? value
          : Object.values(
              value
            );

      for (
        let i =
          children.length - 1;
        i >= 0;
        i--
      ) {
        stack.push(
          children[i]
        );
      }
    }
  }

  function transcriptFromPanelModel(
    panel
  ) {
    const roots = [
      panel?.polymerController
        ?.data,
      panel?.inst?.data,
      panel?.data
    ].filter(Boolean);

    for (
      const root
      of roots
    ) {
      const lines = [];

      walk(
        root,
        value => {
          const legacy =
            value
              .transcriptSegmentRenderer;

          const modern =
            value
              .transcriptSegmentViewModel;

          if (legacy) {
            lines.push(
              runsText(
                legacy.snippet
              ) ||
              runsText(
                legacy.text
              )
            );
          }

          if (modern) {
            lines.push(
              runsText(
                modern.snippet
              ) ||
              runsText(
                modern.text
              ) ||
              runsText(
                modern.content
              )
            );
          }
        }
      );

      const text =
        finalize(lines);

      if (
        text.length >=
        20
      ) {
        return text;
      }
    }

    return '';
  }

  function currentVideoId() {
    return (
      new URLSearchParams(
        location.search
      ).get('v') ||
      ''
    );
  }

  function validPlayerResponse(
    response,
    videoId
  ) {
    return (
      response &&
      typeof response ===
        'object' &&
      response
        .videoDetails
        ?.videoId ===
        videoId
    );
  }

  function getPlayerResponse(
    videoId
  ) {
    const candidates = [];

    try {
      candidates.push(
        document
          .querySelector(
            '#movie_player'
          )
          ?.getPlayerResponse?.()
      );
    } catch {}

    try {
      candidates.push(
        uw.ytInitialPlayerResponse
      );
    } catch {}

    try {
      const raw =
        uw.ytplayer
          ?.config
          ?.args
          ?.player_response;

      candidates.push(
        typeof raw ===
          'string'
          ? JSON.parse(raw)
          : raw
      );
    } catch {}

    return (
      candidates.find(
        response =>
          validPlayerResponse(
            response,
            videoId
          )
      ) ||
      null
    );
  }

  function preferredCaptionTrack(
    panel,
    tracks
  ) {
    if (
      tracks.length < 2 ||
      !panel
    ) {
      return (
        tracks[0] ||
        null
      );
    }

    const selectedText = [
      ...panel.querySelectorAll(
        [
          '[aria-selected="true"]',
          '[aria-checked="true"]',
          '[selected]',
          'button'
        ].join(', ')
      )
    ]
      .map(el =>
        clean(
          `${
            el.getAttribute(
              'aria-label'
            ) || ''
          } ${
            el.textContent || ''
          }`
        ).toLowerCase()
      )
      .join(' | ');

    const match =
      tracks.find(
        track => {
          const name =
            clean(
              runsText(
                track.name
              )
            ).toLowerCase();

          return (
            name &&
            selectedText
              .includes(name)
          );
        }
      );

    return (
      match ||
      tracks[0]
    );
  }

  async function fetchCaptionTrack(
    track
  ) {
    const url =
      new URL(
        track.baseUrl,
        location.href
      );

    url.searchParams.set(
      'fmt',
      'json3'
    );

    const response =
      await fetch(
        url,
        {
          credentials:
            'include'
        }
      );

    if (!response.ok) {
      throw new Error(
        `caption HTTP ${response.status}`
      );
    }

    const json =
      await response.json();

    return finalize(
      (
        json.events ||
        []
      ).map(
        event =>
          Array.isArray(
            event.segs
          )
            ? event.segs
                .map(
                  seg =>
                    seg?.utf8 ||
                    ''
                )
                .join('')
            : ''
      )
    );
  }

  function deepFind(
    root,
    test
  ) {
    let result = null;

    walk(
      root,
      value => {
        if (
          result == null
        ) {
          result =
            test(value) ||
            null;
        }
      }
    );

    return result;
  }

  async function fetchTranscriptApi() {
    let initialData =
      null;

    try {
      initialData =
        uw.ytInitialData;
    } catch {}

    const params =
      deepFind(
        initialData,
        value =>
          value
            .getTranscriptEndpoint
            ?.params
      );

    const apiKey =
      uw.ytcfg
        ?.get?.(
          'INNERTUBE_API_KEY'
        ) ||
      uw.ytcfg
        ?.data_
        ?.INNERTUBE_API_KEY;

    const context =
      uw.ytcfg
        ?.get?.(
          'INNERTUBE_CONTEXT'
        ) ||
      uw.ytcfg
        ?.data_
        ?.INNERTUBE_CONTEXT;

    if (
      !params ||
      !apiKey ||
      !context
    ) {
      return '';
    }

    const response =
      await fetch(
        `/youtubei/v1/get_transcript?key=${encodeURIComponent(
          apiKey
        )}&prettyPrint=false`,
        {
          method: 'POST',
          credentials:
            'include',
          headers: {
            'content-type':
              'application/json'
          },
          body:
            JSON.stringify({
              context,
              params
            })
        }
      );

    if (!response.ok) {
      return '';
    }

    const data =
      await response.json();

    const lines = [];

    walk(
      data,
      value => {
        const legacy =
          value
            .transcriptSegmentRenderer;

        const modern =
          value
            .transcriptSegmentViewModel;

        if (legacy) {
          lines.push(
            runsText(
              legacy.snippet
            ) ||
            runsText(
              legacy.text
            )
          );
        }

        if (modern) {
          lines.push(
            runsText(
              modern.snippet
            ) ||
            runsText(
              modern.text
            ) ||
            runsText(
              modern.content
            )
          );
        }
      }
    );

    return finalize(
      lines
    );
  }

  function transcriptFromDom(
    panel
  ) {
    if (!panel) {
      return '';
    }

    return finalize(
      [
        ...panel.querySelectorAll(
          [
            'ytd-transcript-segment-renderer .segment-text',
            'ytd-transcript-segment-renderer #segment-text',
            'transcript-segment-view-model .yt-core-attributed-string',
            'transcript-segment-view-model [role="text"]'
          ].join(', ')
        )
      ].map(
        el =>
          el.textContent
      )
    );
  }

  async function getWholeTranscript() {
    const panel =
      openTranscriptPanel();

    const playerResponse =
      getPlayerResponse(
        currentVideoId()
      );

    const tracks =
      playerResponse
        ?.captions
        ?.playerCaptionsTracklistRenderer
        ?.captionTracks ||
      [];

    /*
     * Preferred copy path:
     *
     * Fetch the actual caption track directly.
     *
     * This is independent of transcript-row
     * rendering/virtualization.
     */
    if (tracks.length) {
      const preferred =
        preferredCaptionTrack(
          panel,
          tracks
        );

      const ordered = [
        preferred,
        ...tracks.filter(
          track =>
            track !==
            preferred
        )
      ].filter(Boolean);

      for (
        const track
        of ordered
      ) {
        try {
          const text =
            await fetchCaptionTrack(
              track
            );

          if (
            text.length >=
            20
          ) {
            return text;
          }
        } catch {}
      }
    }

    /*
     * Secondary path:
     * YouTube's transcript endpoint.
     */
    try {
      const apiText =
        await fetchTranscriptApi();

      if (
        apiText.length >=
        20
      ) {
        return apiText;
      }
    } catch {}

    /*
     * Tertiary path:
     * native panel backing model.
     */
    const modelText =
      transcriptFromPanelModel(
        panel
      );

    if (
      modelText.length >=
      20
    ) {
      return modelText;
    }

    /*
     * Last resort:
     * rendered rows.
     *
     * These may be virtualized/incomplete,
     * which is why this stays last.
     */
    const domText =
      transcriptFromDom(
        panel
      );

    if (
      domText.length >=
      20
    ) {
      return domText;
    }

    throw new Error(
      'Transcript unavailable'
    );
  }

  function setCopyState(
    button,
    state
  ) {
    const label =
      state === 'ok'
        ? 'Transcript copied'
        : state === 'error'
          ? 'Copy failed'
          : 'Copy transcript';

    setManagedIcon(
      button,
      state === 'ok'
        ? icons.ok()
        : state === 'error'
          ? icons.error()
          : icons.copy()
    );

    button.setAttribute(
      'aria-label',
      label
    );

    button.setAttribute(
      'title',
      label
    );
  }

  async function copyTranscript(
    button
  ) {
    if (copying) {
      return;
    }

    copying = true;

    try {
      const text =
        await getWholeTranscript();

      if (
        typeof GM_setClipboard ===
        'function'
      ) {
        GM_setClipboard(
          text,
          'text'
        );
      } else {
        await navigator
          .clipboard
          .writeText(text);
      }

      setCopyState(
        button,
        'ok'
      );
    } catch (error) {
      console.error(
        '[YouTube Native Transcript]',
        error
      );

      setCopyState(
        button,
        'error'
      );
    } finally {
      setTimeout(
        () =>
          setCopyState(
            button,
            'idle'
          ),
        1400
      );

      copying = false;
    }
  }

  // No permanent DOM observers: YouTube continuously updates metadata and
  // transcript rows during playback. Maintenance must never follow that churn.
  let actionTimer = null;
  let copyTimer = null;
  let navigationPending = false;

  function cancelMaintenance() {
    clearTimeout(actionTimer);
    clearTimeout(copyTimer);
    actionTimer = null;
    copyTimer = null;
  }

  function installAfterNavigation() {
    navigationPending = false;
    clearTimeout(actionTimer);
    actionTimer = null;
    let attempts = 0;

    const tryInstall = () => {
      actionTimer = null;
      ensureActionButton();
      if (!isWatchPage()) return;

      // Keep a short settling window even if an old button still exists:
      // YouTube may replace its action row after the navigation event.
      if (++attempts < 12) {
        actionTimer = setTimeout(tryInstall, 250);
      }
    };
    tryInstall();
  }

  function installCopyAfterOpen() {
    if (navigationPending || !isWatchPage()) return;
    clearTimeout(copyTimer);
    let attempts = 0;
    const videoId = currentVideoId();

    const tryInstall = () => {
      copyTimer = null;
      if (navigationPending || !isWatchPage() || currentVideoId() !== videoId) return;
      const panel = openTranscriptPanel();
      if (panel) {
        ensureCopyButton(panel);
        if (panel.querySelector(`#${COPY_ID}`)) return;
      }
      // Native transcript content/header can arrive asynchronously. Stop
      // after six seconds, including when no transcript is available.
      if (++attempts < 24) {
        copyTimer = setTimeout(tryInstall, 250);
      }
    };
    copyTimer = setTimeout(tryInstall, 0);
  }

  // Also support opening through YouTube's own description control, including
  // keyboard activation (which dispatches click). Inspect only the clicked
  // control, never scan the page on ordinary pointer/scroll activity.
  document.addEventListener('click', event => {
    if (!isWatchPage()) return;
    const control = event.target?.closest?.('button, [role="button"]');
    if (!control || control.id === ACTION_ID || control.id === COPY_ID) return;
    const label = clean([
      control.getAttribute('aria-label'),
      control.getAttribute('title'),
      control.textContent
    ].filter(Boolean).join(' '));
    if (/\b(?:close|hide)\s+transcript\b/i.test(label)) return;
    if (control.closest('ytd-video-description-transcript-section-renderer') ||
        /\bshow\s+transcript\b/i.test(label) || /^transcript$/i.test(label)) {
      installCopyAfterOpen();
    }
  }, true);

  window.addEventListener('yt-navigate-start', () => {
    navigationPending = true;
    cancelMaintenance();
  }, true);
  window.addEventListener('yt-navigate-finish', installAfterNavigation, true);
  window.addEventListener('yt-page-data-updated', () => {
    if (!navigationPending) installAfterNavigation();
  }, true);
  window.addEventListener('pagehide', cancelMaintenance, true);
  window.addEventListener('pageshow', installAfterNavigation, true);

  installAfterNavigation();
})();