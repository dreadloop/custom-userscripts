# Custom userscripts

Personal Tampermonkey scripts for YouTube and HTML5 video, built around my preferences. Each one installs on its own, so take only what's useful to you.

YouTube changes often and can break these. I fix them when I get to it.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/). In Chrome, Edge, or Brave, also turn on "Allow User Scripts" in the browser's settings for the extension, or developer mode if that setting is missing.
2. Click **Install** under a script below, then confirm in Tampermonkey.

The YouTube scripts run on `www.youtube.com` only, not on the mobile site, YouTube Music, or embedded players.

## Scripts

### [HTML5 video speed hotkeys](scripts/html5-video-speed-hotkeys.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/html5-video-speed-hotkeys.user.js)**

Press `U` to speed a video up and `H` to slow it down, in steps of 0.25x between 0.25x and 16x. An indicator shows the new speed for half a second.

- Runs on every site, including embedded players. It cannot see a player that a site keeps inside a shadow DOM.
- Ignores the keys while you type in a field or hold a modifier.
- With several videos on a page, it picks the fullscreen or focused player, then a visible playing video, then the largest visible video.

### [YouTube Not interested button](scripts/youtube-not-interested.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/youtube-not-interested.user.js)**

Adds a button beside each video's menu that runs YouTube's own Not interested action in one click.

- Works only with YouTube's interface set to English.
- Appears only on cards whose menu has the action. If the button is missing, use the video's menu.

### [YouTube inline PiP button](scripts/youtube-inline-pip.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/youtube-inline-pip.user.js)**

Adds a picture-in-picture button beside the player's settings button. Click it, or press Enter or Space on it, to enter or leave PiP. Press `P` anywhere on the page to do the same thing.

- Needs a browser that supports the Picture-in-Picture API. Without it, the button does not appear.
- The button is disabled until the video is ready, and while a video blocks PiP.
- The `P` shortcut ignores typing, held modifier keys, and held-down repeats. It is left to the page when PiP cannot change.
- Navigating within YouTube leaves an open PiP window open.

### [YouTube transcript button and copy](scripts/youtube-native-transcript.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/youtube-native-transcript.user.js)**

Adds a Transcript button between Like/Dislike and Share that opens YouTube's transcript panel, and a Copy button beside the panel's Close button.

- Copy writes the whole transcript as plain text without timestamps.
- Clear the panel's search box before copying. A search can leave only the matching lines loaded.
- Copy reports a failure when the transcript is still loading or incomplete. It never copies a partial transcript.
- The script reads YouTube's page data through `unsafeWindow` and writes the clipboard through `GM_setClipboard`. It makes no network requests and never reads the clipboard.

### [YouTube scroll preview guard](scripts/youtube-scroll-preview-guard.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/youtube-scroll-preview-guard.user.js)**

Stops thumbnails from playing a preview because the page scrolled under a resting pointer. Scrolling closes any open preview, and previews stay off until you move the pointer.

- Leaves YouTube's inline playback setting unchanged.
- Depends on YouTube's internal preview events. After a YouTube redesign, check previews on the home feed and in watch-page recommendations.

### [YouTube home feed extender](scripts/youtube-home-feed-extender.user.js)

**[Install](https://raw.githubusercontent.com/dreadloop/custom-userscripts/main/scripts/youtube-home-feed-extender.user.js)**

When the home feed runs out of videos, keeps it going with a mix of videos from the topic chips at the top of the page, and leaves out videos the feed already showed.

- Skips the All, Custom feed, Watched, and Posts chips. It recognizes them only with YouTube's interface set to English.
- The feed still ends once every topic is used up.
- Picking a topic shows only that topic, even where YouTube would add videos from the topic you just left. Returning to All resumes the longer feed where it stopped.
- The script intercepts YouTube's feed requests and repeats them for more videos, at most six extra requests per batch. It goes over six only when the feed would otherwise end with topics unused. It contacts only YouTube.

## Develop

### Run scripts from a checkout

To have edits take effect on the next page reload, Tampermonkey can run each script from a local checkout through a stub. A stub is the script's header plus one `@require` line that points at the file in `scripts/`:

```js
// @require      file:///path/to/custom%20userscripts/scripts/youtube-inline-pip.user.js
```

Set it up once:

1. In your browser's extension settings for Tampermonkey, turn on "Allow access to file URLs".
2. Run `npm run stubs`. It writes one stub per script into `work/stubs/`.
3. For each stub, create a new script in Tampermonkey's dashboard, replace the editor contents with the stub, and save. If you already installed the script from its link, paste the stub over it so you keep one installed copy.

Stubs contain your local path, so `work/` keeps them out of Git.

### Change a script

1. Edit the file in `scripts/`.
2. Bump its `@version` if the change affects behavior or the header.
3. Run `npm test`.
4. Reload the target page and check the behavior in the browser. Tampermonkey reads the file again on each page load.

If a change does not appear, set Externals > Update Interval to Always in Tampermonkey's settings.

Tampermonkey takes `@name`, `@match`, `@run-at`, `@noframes`, and `@grant` from the stub and ignores the header inside the required file. After you change one of those fields, run `npm run stubs` and paste the new stub over the installed one. A version bump alone needs no new stub, though the dashboard shows the stub's version until you replace it.

### Add a script

1. Put the file in `scripts/` with a descriptive name that ends in `.user.js`.
2. Give it a header in this order: `@name`, `@namespace`, `@version`, `@description`, `@match`, `@run-at`, optional `@noframes`, `@grant`, `@license`.
3. Add `tests/<same name>.test.cjs` if the script has logic worth testing.
4. Describe it under Scripts above.
5. Run `npm run stubs` and install the new stub.

Header conventions:

- Use the namespace `custom-userscripts`.
- Give each script its own three-part version.
- Use `@run-at document-idle` unless the script must run earlier.
- Match only the sites the script needs, and request only the grants it uses.
- Add `@noframes` when the script should run only in the top page.
- Leave out update URLs and any value that identifies you.

Keep the attribution and license notice of a script adapted from someone else's.

### Tests

The tests need Node.js 20 or newer. Install Playwright and its headless Chromium once:

```sh
npm install
npx playwright install --only-shell chromium
```

Run every test file, or one:

```sh
npm test
node --test tests/youtube-inline-pip.test.cjs
```

Run the `npx playwright install` command again after a Playwright upgrade, because each version needs its own browser build.

Each test loads a script into a hand-built page that imitates the parts of the site the script touches, with network requests blocked. A passing run shows that the script's logic holds against that imitation. It cannot show that YouTube still matches it, so check changes in the browser too.

### Layout

- `scripts/`: the userscripts.
- `tests/`: one Playwright test file per script.
- `tools/make-stubs.cjs`: the stub generator behind `npm run stubs`.
- `LICENSE`: the MIT license.
- `AGENTS.md`: instructions for coding agents.
- `work/`: Git-ignored scratch files and the generated stubs.

### Privacy

Keep credentials, personal identifiers, local paths, browser state, and Tampermonkey exports out of the repository. Before a push, review everything it will send, including commit messages and author identities.

## AI use

This project was written entirely by AI. I made most of the product and design calls, but I haven't read or written a single line in this repo... except this one.

## Contributing

Bug reports and fixes are welcome, especially when a YouTube change breaks a script. Search open and closed issues and pull requests first, and say which script, browser, and userscript manager you used.

I'm not taking feature requests or new scripts. These are built around my own preferences, but they're MIT-licensed, so you're welcome to fork them.

## License

[MIT](LICENSE)
