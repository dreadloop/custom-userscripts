# Custom userscripts

Personal Tampermonkey scripts, maintained as independently installable `.user.js` files.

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

## Remote and sharing

Once a private remote is connected, its `main` branch is the accepted source of truth. The local checkout is the working copy; Tampermonkey holds the installed copy. Changes reach the remote only after review, commit, and push.

Keep credentials, personal identifiers, private URLs, browser state, and manager exports out of the repository. Before any upload, review all outgoing contents and Git metadata, including history. Ignoring a file does not remove it from existing history.

For later sharing, review the selected scripts, permissions, attribution, and license terms before publishing. Configure automatic update URLs only when an intended distribution location exists.
