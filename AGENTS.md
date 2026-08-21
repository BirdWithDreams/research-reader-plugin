# Research Reader Development Notes

Research Reader is intentionally narrow.

## Product contract

The plugin is an acquisition/navigation layer, not an LLM research agent.

It may:
- resolve scholarly metadata;
- show abstracts and references;
- detect vault presence;
- download legal free/open-access PDFs into the configured inbox.

It must not:
- create scientific summaries with an LLM;
- modify Paper Cards or Concepts automatically;
- move downloaded PDFs directly into the canonical `_library/Papers/` folder;
- scrape Google Scholar;
- bypass access controls;
- introduce paid APIs without an explicit product decision.

## API policy

Prefer free/public scholarly services. Current services:
- Semantic Scholar;
- arXiv;
- Crossref public/polite access;
- Unpaywall;
- DBLP (late CS metadata fallback);
- OpenCitations (citation/reference count fallback).
- OpenAlex (DOI-based abstract fallback when publisher or Semantic Scholar metadata is elided).

Cache responses and handle HTTP 429 conservatively.

## Obsidian integration

Prefer public Obsidian APIs. Avoid depending on private PDF.js internals in the MVP.

The plugin should remain compatible with the native PDF viewer and optional PDF++ rather than replacing either.
