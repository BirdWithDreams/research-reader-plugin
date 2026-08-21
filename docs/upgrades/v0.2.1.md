# Upgrade to Research Reader 0.2.1

1. Disable **Research Reader** in Obsidian.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `release/research-reader/` into:
   `<vault>/.obsidian/plugins/research-reader/`
3. Replace the old files.
4. Reload Obsidian and enable the plugin.

Existing `data.json` settings and cache can remain in place.

## UX changes

- Reference cards use stronger contrast and clearer typography.
- Reference numbers are shown as accent badges.
- Download is visually emphasized when a paper is not in the vault.
- Clicking a citation pins its card; hover remains temporary.
- Close pinned cards with the × button or Escape.
