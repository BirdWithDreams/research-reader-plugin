# Research Reader 3.0

Research Reader is a **free-only scholarly PDF companion for Obsidian**.

It provides an Obsidian-native paper/reference reader while keeping scientific knowledge management separate from the plugin itself.

## Main capabilities

When a PDF is open, Research Reader can:

- resolve the paper through DOI, arXiv, title, Crossref, Semantic Scholar, DBLP, and related free fallbacks;
- show title, authors, year, venue, abstract, identifiers, and citation count;
- reconstruct the paper's bibliography and enrich it with scholarly metadata;
- show numbered references in the sidebar;
- open rich citation hover/click cards for clickable PDF citations;
- recover missing abstracts lazily from free scholarly/public metadata sources;
- detect matching PDFs/Paper Cards already present in the vault;
- download legal open-access PDFs into the configured inbox;
- persist normalized paper/reference data to `.scholar/` for other tools.

The plugin does **not** summarize papers with an LLM, modify Paper Cards, create knowledge-graph links, normalize the canonical PDF library, or bypass publisher access controls.

## Durable `.scholar` interface — new in 3.0

Research Reader now separates disposable plugin cache from durable scholarly data:

```text
.obsidian/plugins/research-reader/data.json
    API cache + plugin settings

.scholar/
    durable normalized paper/reference data
```

Layout:

```text
.scholar/
├── index.json
└── papers/
    └── rr_<stable-id>.json
```

The data contract is documented in [`DATA-SCHEMA.md`](DATA-SCHEMA.md).

Important properties:

- stable local record IDs survive PDF renames/moves and later identifier discovery;
- raw bibliography citations remain separate from externally resolved metadata;
- PDF/structured bibliography numbering is preferred to Semantic Scholar graph ordering;
- `index.json` provides exact paper lookup and reverse reference lookup for efficient downstream use;
- `index.json` is derived/rebuildable; per-paper manifests are authoritative;
- transient parser/API failures do not erase a stronger stored bibliography.

## Free-only data sources

No paid API integration is required:

- **Semantic Scholar Academic Graph API** — reference graph/enrichment; free API key optional;
- **arXiv / ar5iv** — metadata, structured bibliography fallback, and direct PDFs;
- **Crossref REST API** — DOI/title metadata;
- **Unpaywall** — legal OA locations for DOI papers;
- **DBLP** — CS metadata fallback;
- **OpenCitations** — citation/reference-count fallback.

No payment information is requested or stored.

## Expected vault layout

Typical defaults:

```text
01_Inbox/Papers/       newly acquired PDFs
_library/Papers/       canonical normalized PDFs
02_Paper_Cards/        or your configured Paper Card folder
.scholar/              Research Reader durable scholarly data
```

Inbox/library/Paper Card paths are configurable under **Settings → Research Reader**. `.scholar/` is a fixed interface path in schema 1.

## Resolution/reference behavior

Paper identity prefers exact DOI/arXiv/Semantic Scholar identifiers, then conservative title fallback.

For bibliography numbering/content Research Reader prefers:

1. structured arXiv/ar5iv bibliography when available;
2. PDF-native bibliography from the Obsidian/PDF.js viewer;
3. Semantic Scholar graph references only when a paper-native bibliography cannot be recovered.

Semantic Scholar result position is never treated as the printed PDF reference number.

## Citation popovers

When the PDF contains clickable internal bibliography links, hover/click can show a Research Reader card with:

- reference number;
- title/authors/publication;
- abstract;
- DOI/arXiv/citation metadata;
- View/Download actions;
- original **Go to bibliography** fallback.

Plain-text citations without PDF link annotations are still outside this feature.

## Installation

Download the current three-file plugin build from the [GitHub Releases page](https://github.com/BirdWithDreams/research-reader-plugin/releases), then follow [`INSTALL.md`](INSTALL.md).

Version-specific migration notes are kept in [`docs/upgrades/`](docs/upgrades/).

## Migration from v0.2.x

The optional migration script bootstraps `.scholar` from legacy Research Reader cache/file-resolution data:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>"
```

Preview:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>" --dry-run
```

Legacy cached references are graph-only because v0.2.x did not persist PDF-native bibliography numbering. Opening/refreshing papers in v3 replaces those entries with canonical paper-native data when available.

## Development

```bash
npm install
npm run build
npm test
```

`npm test` now runs the local-PDF.js regression suite automatically when the sibling research vault is present. To point it at another fixture folder explicitly:

```powershell
$env:RESEARCH_READER_FIXTURE_ROOT='<vault>\_library\Papers'
npm run test:pdf
```

`npm run release` produces the bundled three-file Obsidian release (`main.js`, `manifest.json`, and `styles.css`) in `release/research-reader/`. Pushing a `v<version>` tag publishes those files as a GitHub Release; see [`docs/releases/`](docs/releases/).

## Audit

See the [current identity/reference audit](docs/audits/v3.1.2.md) for reproduced failures, design changes, release-state checks, and real-PDF.js regression results. Historical audits are indexed in [`docs/audits/`](docs/audits/).

## License

MIT
