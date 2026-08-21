# Upgrade to Research Reader 3.1.0

## Install

Replace the plugin directory with the three files from `release/research-reader/`:

- `main.js`
- `manifest.json`
- `styles.css`

Reload Obsidian or disable and re-enable Research Reader.

## Rebuild affected papers

The `.scholar` schema is still version 1; no bulk migration is required. For a PDF whose identity, reference count, numbering, or citation popup was wrong in 3.0.1:

1. Open that PDF.
2. Open Research Reader.
3. Click **Refresh metadata** once.

Explicit Refresh is now a canonical rebuild request and can replace corrupted historical bibliography data. Background indexing remains conservative.

## Expected regression fixtures

- Weng 2025: 37 references
- Hu 2023 survey: 207 references
- Park 2019 RKD: 48 references
- Thoker 2019: 28 references
