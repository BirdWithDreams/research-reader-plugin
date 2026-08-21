# Publishing releases

GitHub Releases are the canonical distribution channel for Research Reader. A published release contains the three files Obsidian installs directly: `main.js`, `manifest.json`, and `styles.css`.

## Release checklist

1. Set the same version in `package.json` and `manifest.json`.
2. Add the release notes to `CHANGELOG.md`. Add an upgrade note in [`../upgrades/`](../upgrades/) only when the release needs version-specific migration or manual steps.
3. Add the version to `versions.json` with its minimum supported Obsidian version.
4. Run `npm test` locally.
5. Commit the release changes, then create and push an annotated `v<version>` tag:

   ```bash
   git tag -a v<version> -m "Research Reader <version>"
   git push origin main --follow-tags
   ```

6. The **Publish release** GitHub Actions workflow verifies the tag/version agreement, runs the test suite, and attaches the generated files to the GitHub Release. Review the automatically generated release notes before announcing the release.

Never upload an archive containing `node_modules`, source files, or the `release/` directory. Obsidian consumes the three individual assets.
