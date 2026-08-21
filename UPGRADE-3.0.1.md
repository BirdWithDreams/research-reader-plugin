# Upgrade to Research Reader 3.0.1

3.0.1 is a load-fix release for 3.0.0.

## What was wrong

3.0.0 compiled `src/main.ts`, `src/scholar-store.ts`, and `src/scholar-schema.ts` as separate CommonJS files. Its `main.js` therefore contained runtime calls such as `require("./scholar-store")`.

Obsidian community plugins are expected to ship a bundled `main.js`; the standard manual release consists of `main.js`, `manifest.json`, and `styles.css`. Depending on Obsidian's plugin loader, those relative runtime requires cannot be resolved and the plugin fails during startup.

## Fix

3.0.1 bundles the local ScholarStore and schema modules into `main.js`. Only Obsidian/external runtime modules remain external.

The project build configuration now follows the standard Obsidian esbuild pattern so future builds remain single-file bundles.

## Install

Disable Research Reader and replace these files in:

`<vault>/.obsidian/plugins/research-reader/`

with the files from `release/research-reader/`:

- `main.js`
- `manifest.json`
- `styles.css`

You may delete the old `scholar-store.js` and `scholar-schema.js` files left by 3.0.0; 3.0.1 does not use them.

Keep `data.json` and `.scholar/` unchanged.
