# Upgrade to Research Reader 0.2.4

## What this release fixes

- PDF bibliography numbering is now the source of truth.
- Semantic Scholar graph order is no longer treated as bibliography order.
- Complete Semantic Scholar reference sets are fetched (up to 1000 per page, with pagination when needed) instead of silently truncating at the old user limit.
- Explicit arXiv/DOI identifiers in the PDF filename override stale historical graph bindings.
- Citation popovers resolve `[N]` directly to bibliography entry `N`.
- The sidebar uses the same canonical bibliography mapping as citation popovers.
- If scholarly graph enrichment fails, locally extracted bibliography entries are still shown rather than disappearing.
- arXiv papers have an additional free ar5iv bibliography fallback when the native PDF.js document cannot be accessed.

## Upgrade

1. Disable **Research Reader** in Obsidian.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `release/research-reader/` into:
   `<vault>/.obsidian/plugins/research-reader/`
3. Replace the previous files.
4. Keep your existing `data.json`.
5. Reload Obsidian and enable the plugin.
6. Open the problematic PDF and click **Refresh** once.

The new build intentionally bypasses old truncated reference caches.
