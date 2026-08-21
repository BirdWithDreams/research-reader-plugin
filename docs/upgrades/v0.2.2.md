# Upgrade to Research Reader 0.2.2

1. Disable **Research Reader** in Obsidian.
2. Open `release/research-reader/` from this archive.
3. Copy `main.js`, `manifest.json`, and `styles.css` into:
   `<vault>/.obsidian/plugins/research-reader/`
4. Replace the existing files when prompted.
5. Reload Obsidian and enable **Research Reader** again.

Keep your existing `data.json`; settings and metadata cache remain compatible.

## Changes

- Citation popovers now close when you click anywhere outside them.
- Missing abstracts can be enriched lazily from multiple free sources.
- Popup abstract lookup now tries Semantic Scholar, arXiv, Crossref, legal OA landing pages through Unpaywall, and public DOI landing-page metadata.
- Sidebar references with a missing abstract now expose a **Find abstract** recovery action.
- Authors, year, and venue use separate visual hierarchy instead of one compressed metadata line.
- arXiv/DOI/citation-count metadata is smaller and quieter.
- Reference cards and citation popovers use a less noisy, more contemporary card hierarchy with subtler borders, surfaces, spacing, and shadows.
