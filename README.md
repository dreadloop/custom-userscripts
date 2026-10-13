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

The transcript shortcut opens YouTube's native transcript through its description control. Copy writes plain text without timestamps to the clipboard, preserving repeated lines. It uses the loaded transcript data or the selected caption track. It reports failure if the complete transcript or selected language cannot be identified, rather than copying only visible rows or switching languages. Searching the panel uses the full caption track when available.

The transcript script reads YouTube's page data through `unsafeWindow` and writes the clipboard through `GM_setClipboard`. It does not read the clipboard or store transcripts. Caption fallback requests run only after Copy is pressed, stay on `www.youtube.com/api/timedtext`, use existing YouTube cookies, and reject redirects. Navigating cancels pending work before a clipboard write is issued; a write already submitted to the browser or Tampermonkey cannot be recalled.

The scroll preview guard blocks pending thumbnail previews and closes ongoing previews when scrolling starts. Previews stay blocked after scrolling stops until the pointer moves. Movement during scrolling does not re-enable them; scrolling must have been quiet for 150 milliseconds before another movement can start the normal hover delay. Clicks, wheel events, keyboard events, and hover controls keep their native handlers. The script also handles YouTube navigation and new cards without polling or per-card listeners.

The guard runs early on desktop YouTube and intercepts its native `yt-open-video-preview-action` through the `yt-action` event. It leaves the inline playback setting unchanged. Cards can use an animated image instead, including watch-page recommendations. The script hides both legacy and modern image-preview overlays while blocked, without preventing YouTube from loading their images. YouTube can change these internal events and card layouts, so check both inline playback and watch-page recommendations after site changes.

## Layout

- `scripts/`: one file per script, with a descriptive filename and its complete userscript header.
- `AGENTS.md`: guidance for agent-assisted maintenance.
- `work/`: ignored scratch files, temporary exports, and local review reports.

Drop custom scripts into `scripts/`. Preserve their current contents and metadata when importing them; review and remediation are separate work. Keep attribution and license notices for adapted scripts.

Add per-script folders or tests when a script needs supporting files. No build step is required for standalone scripts.

## Metadata

Reviewed collection scripts use the neutral namespace `custom-userscripts`. Order header fields as `@name`, `@namespace`, `@version`, `@description`, `@match`, `@run-at`, optional `@noframes`, and `@grant`.

Use independent three-part versions and explicit `@run-at document-idle` unless a script needs earlier execution. Limit matches and grants to the script's needs. Use `@noframes` only when execution should be limited to the main page; the video speed script also runs inside matching embedded frames.

Add optional metadata only when needed. Avoid identity-bearing values and unnecessary external URLs. Preserve attribution for adapted scripts and resolve identifying attribution before sharing.

## Maintenance

Edit the repository files, then install the reviewed version into Tampermonkey. If you make a quick fix in Tampermonkey, copy it back here before further work.

For each change, inspect the diff, run relevant checks, and verify affected behavior in Tampermonkey. Update that script's `@version` for an accepted change to its behavior or metadata. Each script has its own version.

To install a script, create a new script in Tampermonkey's dashboard, replace the editor contents with the complete `.user.js` file, and save. To update an installed script, replace its existing editor contents and save. Reload the target page, confirm the intended script is enabled, and test it.

Update through the existing editor even when a script's name or namespace changes, so you retain one installed copy.

## Checks

Browser regression tests require Node.js and Playwright with its Chromium browser. With Playwright available to Node, run:

```sh
node --test tests/*.test.cjs
```

Tests use disposable browser profiles and block page network requests. They check DOM behavior and browser APIs; live Tampermonkey and website checks remain separate.

## Remote and sharing

Once a private remote is connected, its `main` branch is the accepted source of truth. The local checkout is the working copy; Tampermonkey holds the installed copy. Changes reach the remote only after review, commit, and push.

Keep credentials, personal identifiers, private URLs, browser state, and manager exports out of the repository. Before any upload, review all outgoing contents and Git metadata, including history. Ignoring a file does not remove it from existing history.

For later sharing, review the selected scripts, permissions, attribution, and license terms before publishing. Configure automatic update URLs only when an intended distribution location exists.
