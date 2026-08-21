# Research Reader 3.1.1 corrective audit

## Why the previous green result was invalid

The earlier real-PDF script transformed `pdftotext -bbox-layout` word boxes into PDF-like items. That did not prove behavior against PDF.js `getTextContent()` items, and `npm test` did not invoke the PDF script at all. The installed files were also copied after the running Obsidian process started, so their hash/version did not prove that Obsidian had loaded them.

## Reproduced live state

- `data.json` retained automatic Hu and Weng bindings to the wrong Semantic Scholar IDs.
- The Hu and Weng bindings were written before the corrected bundle was copied.
- Park reference 4 had the correct Semantic Scholar paper ID and DOI, but title-only arXiv enrichment merged the abstract and arXiv ID of an unrelated 2021 paper with the same short title.
- `.scholar` consequently persisted the same wrong paper identities/reference enrichment.

## Corrective design

- Treat PDF-printed DOI/arXiv identifiers and the PDF title as identity evidence.
- Version automatic bindings and re-evaluate them when identity logic changes; preserve manual matches.
- Apply title, year, and author compatibility to every enrichment merge, not only top-level resolution.
- Prefer exact-DOI abstract providers before title-only fallbacks.
- Expose the running version in the sidebar.

## Verification contract

`npm test` now covers:

- build and three-file release copy;
- schema/store behavior including explicit bibliography replacement;
- identity, citation, geometry, state-migration, JSON-LD, and inverted-abstract unit tests;
- real PDFs loaded by `pdfjs-dist` using `getTextContent()`:
  - Weng: 37 references and the correct title;
  - Hu: 207 references and the correct title;
  - Park: 48 references;
  - Thoker: 28 references;
- the built release class resolving Hu/Weng despite stale automatic bindings;
- the built release class rejecting the wrong 2021 “Model Compression” enrichment and accepting the exact 2006 DOI abstract.

The sidebar version is the runtime check. A copied manifest or matching disk hash alone is not treated as proof that a running Obsidian process loaded the new code.
