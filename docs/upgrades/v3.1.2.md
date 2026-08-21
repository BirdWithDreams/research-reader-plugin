# Upgrade to Research Reader 3.1.2

1. Disable Research Reader in Obsidian (or close Obsidian).
2. Copy `release/research-reader/main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/research-reader/`.
3. Reload Obsidian and enable Research Reader.
4. Confirm the sidebar subtitle says `v3.1.2`.
5. Open Hu 2023 and Weng 2025 and click Refresh once on each.

On first load, 3.1.2 re-evaluates automatic file resolutions using evidence extracted from the PDF bytes. Manual “Change match” choices are preserved. The API cache/settings in `data.json` and generated `.scholar/` data are not deleted.
