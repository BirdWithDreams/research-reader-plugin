# Upgrade to Research Reader 0.1.1

1. Close Obsidian or disable **Research Reader**.
2. From this archive, open `release/research-reader/`.
3. Copy `main.js`, `manifest.json`, and `styles.css` into:
   `<vault>/.obsidian/plugins/research-reader/`
4. Replace the existing files when prompted.
5. Reopen/reload Obsidian and enable the plugin again.

Your existing plugin `data.json` settings/cache are left untouched.

## What changed

- Crossref is now the primary resolver for title/DOI metadata.
- arXiv IDs resolve directly through arXiv first.
- Semantic Scholar is used primarily for graph enrichment (references/citations).
- Semantic Scholar requests are serialized and rate-limited locally.
- HTTP 429 responses are retried with `Retry-After`/exponential backoff.
- Metadata remains usable even if the Semantic Scholar reference graph is temporarily unavailable.
- Resolution results are cached persistently to avoid repeated requests.
