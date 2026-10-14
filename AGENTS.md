# Project guidance

## Scope and structure

- This is a personal collection of custom Tampermonkey scripts, not a userscript-manager backup.
- Maintain the files in `scripts/` as the source for installed scripts. Preserve complete userscript headers and independent installation.
- Import scripts without changing their behavior or metadata unless the task also authorizes remediation.
- Keep changes limited to the requested script and relevant supporting files. Preserve attribution and license notices.
- Use standalone JavaScript unless a concrete need justifies tooling or shared code. Ask before adding production dependencies.
- Put scratch files, temporary exports, and one-off reports in `work/`. Keep durable guidance in maintained documentation.

## Editing and verification

- Inspect Git status before editing and preserve existing changes. When a remote exists, check its status before integrating changes; do not overwrite local work.
- Keep site matches, grants, and network permissions limited to what the script needs. Explain any permission expansion.
- Preserve the script's name and namespace when updating it unless an identity change is requested. Check update URLs on adapted scripts so upstream updates do not silently replace custom changes.
- For new scripts or explicitly authorized header normalization, use the neutral namespace `custom-userscripts` and the metadata order in `README.md`. Declare execution timing explicitly and keep matches, grants, and frame restrictions specific to each script. Preserve imported headers until normalization is authorized.
- Update the affected script's version for an accepted behavior or metadata change. Use independent three-part versions without resetting existing versions.
- Run checks appropriate to the change. Add focused regression tests for meaningful logic when practical; do not introduce a test framework just for trivial checks.
- For DOM or interaction changes, verify relevant behavior in Tampermonkey when authorized browser access is available. Use disposable fixtures or isolated state for automated tests. Distinguish automated checks from live browser verification and report limits.
- When scripts attach listeners, observers, or timers, account for repeated initialization, page navigation, and cleanup.
- Update installation or maintenance documentation when the workflow changes.

## Git and privacy

- Commit, push, publish, and change installed Tampermonkey scripts only when the user authorizes the action.
- Tampermonkey runs `scripts/` directly through local stubs, so a saved edit takes effect in the browser on the next page reload. Leave a script in a working state whenever you stop.
- Before a requested commit, review the diff and stage only the intended files. Before a transfer, inspect the exact outgoing contents and metadata, including reachable history and commit identities.
- Exclude secrets, personal identifiers, private URLs, local identifying paths, and browser or manager state. Report sensitive findings by category and location without repeating their values. A private destination does not waive this review.
