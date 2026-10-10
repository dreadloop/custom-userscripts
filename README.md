# Custom userscripts

Personal Tampermonkey scripts, maintained as independently installable `.user.js` files.

## Scripts

- [HTML5 video speed hotkeys](scripts/html5-video-speed-hotkeys.user.js): press `U` to increase speed or `H` to decrease it in steps of 0.25x, with an on-screen speed indicator.

Use unmodified keys outside editable fields. Speed is bounded between 0.25x and 16x. The script prefers a fullscreen or focused player, then a visible playing video, then the largest visible video. The indicator uses the classic YouTube popup appearance and disappears after 500 milliseconds.

## Layout

- `scripts/`: one file per script, with a descriptive filename and its complete userscript header.
- `AGENTS.md`: guidance for agent-assisted maintenance.
- `work/`: ignored scratch files, temporary exports, and local review reports.

Drop custom scripts into `scripts/`. Preserve their current contents and metadata when importing them; review and remediation are separate work. Keep attribution and license notices for adapted scripts.

Add per-script folders or tests when a script needs supporting files. No build step is required for standalone scripts.

## Maintenance

Edit the repository files, then install the reviewed version into Tampermonkey. If you make a quick fix in Tampermonkey, copy it back here before further work.

For each change, inspect the diff, run relevant checks, and verify affected behavior in Tampermonkey. Update that script's `@version` for an accepted change to its behavior or metadata. Each script has its own version.

To install a script, create a new script in Tampermonkey's dashboard, replace the editor contents with the complete `.user.js` file, and save. To update an installed script, replace its existing editor contents and save. Confirm the intended script is enabled and test it on its target site.

Update through the existing editor even when a script's name changes, so you retain one installed copy.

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
