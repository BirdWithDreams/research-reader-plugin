# Free scholarly APIs considered for Research Reader

## Active hot path

- **Semantic Scholar Academic Graph** — paper identity, abstracts, citation counts, references/citation contexts.
- **Crossref** — authoritative DOI/publication metadata and title resolution.
- **arXiv** — preprint metadata, abstracts, identifiers, and direct open PDFs.
- **Unpaywall** — legal open-access landing/PDF locations for DOI records.
- **OpenAlex** — exact-DOI abstract fallback when the upstream record is correct but its abstract is elided. The position-indexed abstract is reconstructed verbatim and requests are cached.

## New fallbacks in v0.2.3

- **DBLP** — late metadata fallback for computer-science publications. It is not queried on the normal successful path because it usually does not add abstracts and DBLP asks automated clients to keep request rates modest.
- **OpenCitations** — citation/reference-count fallback when a DOI exists but Semantic Scholar graph enrichment is unavailable. It is deliberately not queried per reference because doing that would create many unnecessary requests.

## Evaluated, not placed on the hot path yet

- **OpenAIRE Graph API** — useful public metadata/open-access/funding graph. Potential future fallback for OA discovery or research-product metadata.

## Design rule

Adding another API must improve either identity resolution, source availability, or citation/reference coverage without making every paper open significantly slower. Prefer cascade fallbacks and cached/in-flight-deduplicated requests over querying every provider for every paper.
