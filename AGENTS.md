# Project guidance

A personal collection of Tampermonkey userscripts. `README.md` describes each script and the install workflow. This file covers how to change the code.

## Layout

- `scripts/<name>.user.js`: one complete userscript per file. These files are the source of truth.
- `tests/<name>.test.cjs`: the Playwright tests for the script of the same name.
- `tools/make-stubs.cjs`: writes the Tampermonkey stubs into `work/stubs/`.
- `work/`: Git-ignored. Put scratch files, probes, exports, and one-off reports here, and delete them when the task ends.

## Commands

```sh
npm install                                    # once
npx playwright install --only-shell chromium   # once, and after a Playwright upgrade
npm test                                       # every test file, about 25 seconds
node --test tests/<name>.test.cjs              # one script
node --test --test-name-pattern="<text>" tests/<name>.test.cjs
npm run stubs                                  # regenerate work/stubs/
```

## Saved edits are live

Tampermonkey loads `scripts/` through local stubs, so a saved edit runs in the user's browser on the next page reload. Leave every script in a working state whenever you stop, including when you stop to ask a question.

## Changing a script

1. Inspect Git status first and preserve existing changes.
2. Read the script and its test file. Change only the requested script and its supporting files.
3. Add or update a test for any meaningful change in behavior. For a bug fix, write the test first and confirm it fails without the fix.
4. Bump the script's `@version` for a change to behavior or to the header. Each script has its own three-part version. A change to formatting or comments needs no bump.
5. Run that script's tests, then `npm test` before you report.
6. If you changed `@name`, `@match`, `@run-at`, `@noframes`, or `@grant`, run `npm run stubs` and tell the user which stub to paste into Tampermonkey again. Tampermonkey reads those fields from the stub and ignores the header in the required file.
7. Update `README.md` when a script's user-visible behavior, limits, or permissions change, or when the workflow changes.

## Script conventions

- Standalone JavaScript. No build step, no imports, no code shared between scripts. Ask before adding tooling or a dependency.
- Wrap each script in one function with `'use strict'`. Indent with 4 spaces.
- Header order: `@name`, `@namespace`, `@version`, `@description`, `@match`, `@run-at`, optional `@noframes`, `@grant`, `@license`. Use the namespace `custom-userscripts` and declare `@run-at` explicitly.
- Keep matches, grants, and frame access as narrow as the script needs. Explain any expansion to the user before making it.
- Keep a script's `@name` and `@namespace` unless the user asks for a change. Add no update or download URLs.
- Give every id, class, attribute, and global that a script adds to a page a name specific to that script, so it cannot collide with the site's own names. Keep the existing names, because the tests and the user's installed state refer to them.
- A script can run twice, and the page can enter and leave the back-forward cache. Guard against a second instance, and stop observers, timers, and listeners when the page hides.
- YouTube changes pages without reloading. Handle `yt-navigate-start` and `yt-navigate-finish`, and expect elements to arrive late or be replaced.
- Prefer one observer or one delegated listener over per-element listeners and polling. Give every retry loop a limit.
- Fail safe. When the script cannot confirm what it is about to act on, it does nothing and tells the user, rather than guessing.
- Use comments for site quirks and constraints the code cannot show. Do not narrate the code.
- When importing a script written elsewhere, keep its behavior, header, attribution, and license unchanged unless the task also asks for changes.

## Tests

- Each test file builds a page by hand that imitates the parts of the site the script uses, blocks all network requests, then injects the script source into it. Tampermonkey APIs such as `GM_setClipboard` are stubbed in the page.
- For behavior that depends on a timer, control time with `page.clock` instead of waiting in real time.
- Assert what a user would observe: which controls exist, what they do when activated, and what feedback appears. Avoid asserting on private function names or call order.
- Do not weaken or delete a test to get a passing run. When a change removes behavior on purpose, remove its tests in the same change and say so.

## What the tests cannot show

The fixtures encode what YouTube's markup and data looked like when someone last checked. A passing run does not prove that the script works on the live site.

- You can probe public, signed-out YouTube from a disposable headless profile to check selectors, events, and data shapes. Keep probe scripts and their output in `work/`.
- Signed out, YouTube does not load transcripts, and its feeds differ from a signed-in account's. Some behavior can only be checked in the user's browser.
- Ask before using the user's browser profile, accounts, or personal files.
- In every report, separate what you read in the source, what the tests showed, what a live probe showed, and what nobody has verified.

## Git and privacy

- Commit, push, and publish only when the user asks for that action. A request to change code authorizes none of them.
- Before a commit, review the diff and stage only the intended files. Add no AI or agent attribution to commits.
- Before a push, inspect every commit it will send, including messages and author and committer identities.
- Keep secrets, personal identifiers, private URLs, local paths, browser state, and Tampermonkey exports out of the repository. The generated stubs contain a local path and must stay in `work/`.
- Report a sensitive finding by category and location without repeating its value. This review applies to every push, whether the repository is public or private.
