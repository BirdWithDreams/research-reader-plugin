# Upgrade to Research Reader 0.2.5

1. Disable **Research Reader** in Obsidian.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `release/research-reader/` into `<vault>/.obsidian/plugins/research-reader/`.
3. Replace the existing files, keep your existing `data.json`, reload Obsidian, and enable the plugin again.
4. For papers that were misparsed in 0.2.4, click **Refresh** once to rebuild the local bibliography mapping.

## Main fixes

- Correct reference count/title extraction, especially for arXiv papers.
- More robust fallback parsing for non-arXiv PDFs.
- Fixed multi-citation mapping such as `[3, 4, 11]`.
- Better recovery for unresolved bibliography records.
- Click arXiv/DOI badges to copy the identifier.
