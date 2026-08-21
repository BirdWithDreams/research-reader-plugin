# Research Reader 3.0.1 build audit

## Failure found in 3.0.0

The 3.0.0 source was compiled with `tsc` using CommonJS modules and copied directly into the release directory. `main.js` therefore contained runtime imports of local implementation files:

- `require("./scholar-store")`
- `require("./scholar-schema")`

This is not the standard Obsidian community-plugin release model. The plugin release should expose a bundled `main.js` (plus `manifest.json` and optional `styles.css`), while `obsidian` and supported host/runtime modules remain external.

The previous mocked runtime test did not catch this because it executed the plugin in a normal Node module directory where relative CommonJS files were available. That test modeled Node's module loader, not Obsidian's release-loading contract closely enough.

## 3.0.1 fix

- Local ScholarStore/schema code is embedded in the release `main.js`.
- Release directory contains only `main.js`, `manifest.json`, and `styles.css`.
- Project build is switched to an esbuild bundle configuration modeled on the Obsidian sample plugin.
- Added `tests/bundle-load.test.cjs`, which deliberately rejects any native runtime `require("./scholar-...")`. The release must still import and export the plugin class successfully.

## Regression checks

- JavaScript syntax check: pass.
- Bundle-load test with local runtime requires forbidden: pass.
- ScholarStore/schema behavioral test suite: pass.
- Release file-layout check: pass.
- `.scholar` schema version remains 1; no data migration is required between 3.0.0 and 3.0.1.

## Remaining technical debt

Unchanged from the 3.0.0 audit: the inherited `src/main.ts` remains a large `@ts-nocheck` module and should be incrementally decomposed/type-checked in later versions. This does not block plugin loading.
