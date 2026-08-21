# Upgrade to Research Reader 3.1.1

1. Disable Research Reader in Obsidian (or close Obsidian).
2. Copy `release/research-reader/main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/research-reader/`.
3. Reload Obsidian and enable Research Reader.
4. Confirm the sidebar subtitle says `v3.1.1`.
5. Open Hu 2023, Weng 2025, and Park 2019 and click Refresh once on each.

On first load, 3.1.1 discards historical **automatic** file bindings so they are resolved again from the DOI/arXiv ID and title printed by each PDF. Manual “Change match” choices are preserved. Explicit Refresh replaces stale durable bibliography data for that paper.

The API cache and settings remain in `.obsidian/plugins/research-reader/data.json`. The generated `.scholar/` directory is not deleted.
