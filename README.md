# Custom userscripts

Personal Tampermonkey scripts, maintained as independently installable `.user.js` files.

## Scripts

- [HTML5 video speed hotkeys](scripts/html5-video-speed-hotkeys.user.js): press `U` to increase speed or `H` to decrease it in steps of 0.25x, with an on-screen speed indicator.
- [YouTube Not interested button](scripts/youtube-not-interested.user.js): adds a shortcut beside eligible video menus that invokes YouTube's native Not interested action (English interface).
- [YouTube Inline PiP Button](scripts/youtube-inline-pip.user.js): toggles the current player's picture-in-picture mode beside its settings button.
- [YouTube Native Transcript Button + Copy](scripts/youtube-native-transcript.user.js): adds a Transcript shortcut between Like/Dislike and Share and a Copy button beside the native transcript panel's Close button.
- [YouTube Scroll Preview Guard](scripts/youtube-scroll-preview-guard.user.js): keeps thumbnails still after scrolling until you move the pointer.

For video speed hotkeys, use unmodified keys outside editable fields. Speed is bounded between 0.25x and 16x. The script prefers a fullscreen or focused player, then a visible playing video, then the largest visible video. The indicator uses the classic YouTube popup appearance and disappears after 500 milliseconds.

The Not interested shortcut appears only when the native menu exposes a recognizable English action. It checks that the opened action belongs to the selected video before invoking it. If the shortcut is missing or unavailable, use the video's native menu.

The PiP button runs on desktop YouTube (`www.youtube.com`) when the browser's standard Picture-in-Picture API is available. It draws YouTube's own PiP icon and uses the player's control styling. Entry is disabled until the video is ready or while the video blocks PiP; an active session can still be exited. Keyboard activation uses Enter or Space. Navigating within YouTube does not automatically close a PiP session.

The transcript shortcut opens YouTube's native transcript through its description control. Copy writes plain text without timestamps to the clipboard, preserving repeated lines. It reads the transcript data that the panel has loaded and makes no requests of its own. It reports failure if that data is incomplete or the selected language is still loading, rather than copying only visible rows. Clear the panel's search box before copying, because a search can leave only matching lines loaded.

The transcript script reads YouTube's page data through `unsafeWindow` and writes the clipboard through `GM_setClipboard`. It does not read the clipboard or store transcripts. Navigating cancels pending work before a clipboard write is issued; a write already submitted to the browser or Tampermonkey cannot be recalled.

The scroll preview guard blocks pending thumbnail previews and closes ongoing previews when scrolling starts. Previews stay blocked after scrolling stops until the pointer moves. Movement during scrolling does not re-enable them; scrolling must have been quiet for 150 milliseconds before another movement can start the normal hover delay. Clicks, wheel events, keyboard events, and hover controls keep their native handlers. The script also handles YouTube navigation and new cards without polling or per-card listeners.

The guard runs early on desktop YouTube and intercepts its native `yt-open-video-preview-action` through the `yt-action` event. It leaves the inline playback setting unchanged. Cards can use an animated image instead, including watch-page recommendations. The script hides both legacy and modern image-preview overlays while blocked, without preventing YouTube from loading their images. YouTube can change these internal events and card layouts, so check both inline playback and watch-page recommendations after site changes.

## Layout

- `scripts/`: one file per script, with a descriptive filename and its complete userscript header.
- `tests/`: one Playwright test file per script.
- `tools/make-stubs.cjs`: writes the Tampermonkey stubs described under Installation.
- `package.json`: the `test` and `stubs` commands, and Playwright, the only development dependency.
- `AGENTS.md`: guidance for agent-assisted maintenance.
- `work/`: ignored scratch files, temporary exports, local review reports, and the generated stubs in `work/stubs/`.

Drop custom scripts into `scripts/`. Preserve their current contents and metadata when importing them; review and remediation are separate work. Keep attribution and license notices for adapted scripts.

Add a per-script folder when a script needs supporting files. The scripts need no build step.

## Metadata

Reviewed collection scripts use the neutral namespace `custom-userscripts`. Order header fields as `@name`, `@namespace`, `@version`, `@description`, `@match`, `@run-at`, optional `@noframes`, and `@grant`.

Use independent three-part versions and explicit `@run-at document-idle` unless a script needs earlier execution. Limit matches and grants to the script's needs. Use `@noframes` only when execution should be limited to the main page; the video speed script also runs inside matching embedded frames.

Add optional metadata only when needed. Avoid identity-bearing values and unnecessary external URLs. Preserve attribution for adapted scripts and resolve identifying attribution before sharing.

## Installation

Tampermonkey runs each script from this checkout through a stub. A stub is the script's header plus one `@require` line that points at the file in `scripts/`:

```js
// @require      file:///path/to/custom%20userscripts/scripts/youtube-inline-pip.user.js
```

Set it up once:

1. In Brave's extension settings for Tampermonkey, turn on "Allow access to file URLs".
2. Run `npm run stubs`. It writes one stub per script into `work/stubs/`. Stubs hold your local path, so they stay out of Git.
3. For each stub, create a new script in Tampermonkey's dashboard, replace the editor contents with the stub, and save. If a full copy of the script is already installed, replace its contents with the stub so you keep one installed copy.

To install a script without the checkout, paste the complete `.user.js` file instead of a stub.

## Maintenance

Edit the file in `scripts/` and reload the target page. Tampermonkey reads the file again on each page load. If a change does not appear, set Externals > Update Interval to Always in Tampermonkey's settings.

Tampermonkey takes `@match`, `@run-at`, `@noframes`, and `@grant` from the stub and ignores the header inside the required file. After you change one of those fields or add a script, run `npm run stubs` and paste the new stub over the installed one. A version bump alone needs no new stub. The dashboard shows the stub's version until you replace it.

For each change, inspect the diff, run relevant checks, and verify affected behavior in Tampermonkey. Update that script's `@version` for an accepted change to its behavior or metadata. Each script has its own version.

## Checks

Browser regression tests need Node.js. Install Playwright and its headless Chromium once:

```sh
npm install
npx playwright install --only-shell chromium
```

Then run every test file:

```sh
npm test
```

Run the second install command again after a Playwright upgrade, because each version needs its own browser build.

Tests use disposable browser profiles and block page network requests. They check DOM behavior and browser APIs; live Tampermonkey and website checks remain separate.

## Remote and sharing

The remote's `main` branch is the accepted source of truth. The local checkout is the working copy, and Tampermonkey runs it through the stubs. Changes reach the remote only after review, commit, and push.

Keep credentials, personal identifiers, private URLs, browser state, and manager exports out of the repository. Before any upload, review all outgoing contents and Git metadata, including history. Ignoring a file does not remove it from existing history.

For later sharing, review the selected scripts, permissions, attribution, and license terms before publishing. Configure automatic update URLs only when an intended distribution location exists.
