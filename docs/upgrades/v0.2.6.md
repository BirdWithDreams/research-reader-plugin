# Upgrade to Research Reader 0.2.6

## Fixed

- Numeric publisher/article filenames are no longer mistaken for arXiv IDs just because they contain an arXiv-shaped substring.
- Modern arXiv candidates now require proper numeric boundaries and a plausible YYMM prefix.
- If filename/arXiv/DOI resolution fails, Research Reader automatically extracts the title from PDF metadata or the first-page text layer and retries Crossref, Semantic Scholar, arXiv, and DBLP by title.
- Opaque numeric filenames therefore no longer require manual `Resolve by title / DOI / arXiv` in the common case.

## Install

Replace `main.js`, `manifest.json`, and `styles.css` in `.obsidian/plugins/research-reader/` with the files from `release/research-reader/`, then reload Obsidian. Keep your existing `data.json`.
