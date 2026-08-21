# Upgrade to Research Reader 0.2.0

## Install

1. Disable **Research Reader** in Obsidian or close Obsidian.
2. Copy these files from `release/research-reader/` into:
   `<vault>/.obsidian/plugins/research-reader/`
3. Replace the existing files:
   - `main.js`
   - `manifest.json`
   - `styles.css`
4. Reload Obsidian and enable **Research Reader** again.

Your existing plugin `data.json` is preserved and automatically receives defaults for the new settings.

## New in 0.2.0

- Reference cards in the sidebar now display `[1]`, `[2]`, ... reference numbers.
- Hovering a clickable PDF bibliography citation attempts to open a Research Reader paper card.
- Clicking a recognized citation opens the same card instead of immediately jumping to the bibliography.
- The citation card contains title, authors, year/venue, abstract, identifiers, citation count, vault status, View/Download/Paper Card/Open PDF actions, and a **Go to bibliography** fallback.
- Citation resolution uses multiple signals:
  - visible citation number when detectable;
  - Semantic Scholar citation contexts;
  - PDF internal destination IDs (for example `cite.*`).
- Citation hover and click handling can be disabled independently in plugin settings.

## Current limitation

Citation popovers work only for citations that are actual internal links in the PDF (the kind that currently jump to the bibliography when clicked). Plain text citations without a PDF link annotation are not intercepted yet.

Reference numbering currently follows the order returned by the Semantic Scholar references endpoint. Citation-context matching is used for the popup to reduce dependence on that ordering, but some unusual PDFs/reference graphs can still be ambiguous.
