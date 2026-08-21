# Upgrade to Research Reader 0.2.3

1. Disable **Research Reader** in Obsidian.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `release/research-reader/` into `<vault>/.obsidian/plugins/research-reader/`.
3. Replace the existing files. Keep your existing `data.json`.
4. Reload Obsidian and enable Research Reader.
5. Open the affected paper and press the Research Reader refresh button once if its previous session is still visible.

## Highlights

- Published DOI ↔ arXiv/preprint bridging for Semantic Scholar graph lookup.
- Faster request path and deduplicated in-flight requests.
- Citation popovers stay closed after dismissal even if an async lookup completes later.
- DBLP/OpenCitations free fallbacks.
- More semantic color in metadata chips.
