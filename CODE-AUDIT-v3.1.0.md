# Research Reader 3.1.0 correctness audit

## Scope

This audit used the restored 3.0.1 source, the installed three-file Obsidian release, the live plugin state in `.obsidian/plugins/research-reader/data.json`, the durable `.scholar` manifests, and four local PDFs. The product remains an acquisition/navigation layer; no LLM summarization or Paper Card mutation was added.

## Reproduced release failures

| Fixture | PDF source of truth | Stored 3.0.1 result |
| --- | ---: | --- |
| Weng 2025 | 37 numbered references | Wrong `MissModal` identity; 45 unnumbered graph entries |
| Hu 2023 survey | 207 numbered references | Wrong `Student-Oriented...` identity; 52 unnumbered graph entries |
| Park 2019 RKD | 48 numbered references | 47 entries; final right-column reference lost |
| Thoker 2019 | 28 numbered references | 28 entries (control fixture) |

The installed `main.js` hash matched the repository/release 3.0.1 bundle, so the failures were not caused by an out-of-date installation.

## Root causes

1. Resolver precedence contradicted the intended contract. Any arXiv-shaped filename was treated as exact evidence before reading the PDF; filename title queries preceded the actual PDF title; Crossref won by response order instead of identity quality.
2. Cached exact-ID responses were reused without verifying that the returned DOI/arXiv/paper ID matched the request. Explicit Refresh still used several stale provider caches.
3. Background jobs did not own immutable PDF data. PDF++'s global PDF document was consulted before the leaf belonging to the requested file, allowing rapid tab changes to substitute another document.
4. Structured arXiv bibliography identity came from the filename, not the resolved current paper. Its generic numeric parser could treat an author-year label such as `[2015]` as bibliography number 2015.
5. PDF column detection was decided independently per page and required at least 18 text items on each side. Park's final page had references 32-47 on the left and only reference 48 on the right, so that page was flattened row-wise and marker 48 disappeared into reference 47.
6. Enrichment was greedy in bibliography order. It did not solve a global one-to-one assignment and did not first collapse duplicate provider graph identities.
7. Citation lookup relied mainly on visible text/Y position. Equal Y positions in two-column bibliographies remained ambiguous, and grouped/ranged citations were incomplete.
8. The durable-store quality guard correctly protected good data from background regressions, but it also blocked an explicit user Refresh from replacing corrupted historical data.

## 3.1.0 design

- A file-specific snapshot captures metadata, first-page text/identifiers, all page text items, bibliography order, and marker coordinates with bounded concurrency before network work.
- Resolver evidence order is: manual user binding; identifiers printed in the PDF; validated automatic binding; actual PDF title with provider comparison; arXiv/DBLP fallback; filename-only arXiv hint last. Bare numeric filenames are weak and require title agreement.
- Identity title scoring combines token Jaccard, longer-title coverage, and ordered bigrams. It is separate from loose UI/filter similarity.
- Provider caches validate requested identifiers or strict title identity before reuse. Force refresh bypasses them.
- `reference-core.ts` reconstructs document-level two-column reading order and retains `(page, x, y)` for every bibliography marker. The PDF bibliography is canonical; APIs only enrich it.
- External graph nodes are deduplicated and matched through a maximum-weight one-to-one assignment. Ambiguous rows stay local/unresolved.
- PDF named destinations resolve to canonical bibliography markers by page plus X/Y. Y-only matches are accepted only when geometrically unambiguous.
- Structured HTML numbering prefers in-text citation anchors mapped to bibliography DOM targets, then an explicit short numeric label, DOM ID, and finally bibliography order.
- Background upserts keep quality protection. An explicit Refresh passes a canonical-rebuild flag to the durable store.

## Verification

- TypeScript no-emit compile and production esbuild bundle.
- ScholarStore tests, including explicit-refresh replacement and previous identity/merge/index invariants.
- Pure reference-core tests for strict identity, URL-title rejection, strong/weak arXiv filenames, grouped/ranged citations, maximum-weight assignment, two-column reconstruction, and X+Y destination mapping.
- Real local PDFs: Weng 37/37, Hu 207/207, Park 48/48, Thoker 28/28, all with sequential numbering and expected first-page titles.
- Bundle-load regression forbids unresolved local `require()` calls.
- Release layout contains only `main.js`, `manifest.json`, and `styles.css`.

## Existing data

The schema remains version 1. Existing manifests are not rewritten blindly. Open an affected PDF and use **Refresh metadata** to rebuild its canonical identity/bibliography. A corrected identity may create a new stable record and detach the PDF path from the stale record; unrelated durable records are preserved.
