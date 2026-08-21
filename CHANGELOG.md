# Changelog

## 3.1.2

- Made PDF identity extraction independent of filename conventions by loading vault bytes through Obsidian's public `loadPdfJs()` and `Vault.readBinary()` APIs whenever no usable viewer document is available.
- Prevented malformed percent escapes in citation text from aborting the complete PDF snapshot and discarding valid first-page DOI/arXiv evidence.
- Added built-release regressions that resolve the real Hu and Weng PDFs after assigning them meaningless inbox-style filenames.
- Versioned automatic resolutions again so records unresolved under 3.1.1 are re-evaluated; manual matches remain untouched.

## 3.1.1

- Replaced the `pdftotext` word-box surrogate with Mozilla PDF.js `getTextContent()` in the local-PDF regression suite and made `npm test` invoke it.
- Added release-bundle integration tests for stale Hu/Weng bindings, resolver-state migration, and the Park reference-4 enrichment cascade.
- Versioned automatic file resolutions so upgrades re-evaluate old automatic matches while preserving explicit manual choices.
- Displayed the running plugin version in the sidebar so copied files cannot be mistaken for code already loaded by Obsidian.
- Added author/year compatibility checks to metadata enrichment, preventing the 2006 “Model compression” record from receiving the unrelated 2021 arXiv homonym’s abstract and identifier.
- Added a cached, exact-DOI OpenAlex abstract fallback. OpenAlex inverted indexes are reconstructed verbatim; Research Reader does not summarize them.
- Added recursive JSON-LD parsing for Semantic Scholar/publisher pages that nest scholarly article records inside arrays.

## 3.1.0

- Rebuilt current-paper resolution around evidence captured from the PDF itself: printed DOI/arXiv identifiers, embedded/first-page title, then validated historical bindings and title providers, with filename-only arXiv detection last.
- Added identifier-aware cache validation and made explicit Refresh bypass stale exact-ID/title/graph entries.
- Added immediate, file-specific PDF snapshots with bounded page capture so background work survives tab changes without reading PDF++'s previous global document.
- Rebuilt PDF bibliography extraction around page geometry and a document-level two-column decision; the final sparse column is no longer flattened into the opposite column.
- Made the local numbered PDF bibliography the canonical reference list and changed external enrichment to conservative global one-to-one matching.
- Added structured-arXiv citation-anchor numbering, author-year protection, URL/identifier title rejection, and versioned arXiv HTML retrieval.
- Added `[3, 4, 11]`, `[15-19]`, and `[1]–[4]` parsing plus PDF destination-to-bibliography marker mapping using both X and Y coordinates.
- Explicit Refresh can replace a historically corrupt bibliography while background indexing retains regression protection.
- Added real-PDF regressions for Weng (37), Hu (207), Park (48), and Thoker (28), plus pure identity, citation, assignment, geometry, store, and release-bundle tests.

## 3.0.1

- Fixed plugin startup failure caused by shipping local TypeScript modules as separate CommonJS runtime dependencies.
- Release `main.js` is now self-contained/bundled; installation returns to the standard Obsidian three-file layout.
- Added an esbuild production build configuration and a bundle-load regression test.
- `.scholar/` schema and migration behavior are unchanged from 3.0.0.

## 3.0.0

- Added durable machine-readable `.scholar/` data layer separate from plugin cache/settings.
- Added per-paper manifests under `.scholar/papers/` and a rebuildable `.scholar/index.json`.
- Added exact lookup indexes for DOI, arXiv, Semantic Scholar ID, PDF path, and normalized title.
- Added reverse reference lookup indexes for efficient incoming-citation discovery by downstream tools.
- Persisted canonical PDF bibliography data after successful paper/reference resolution.
- Preserved raw source citations separately from externally resolved metadata.
- Added stable local record IDs that survive PDF renames and later identifier discovery.
- Added PDF rename/delete synchronization for durable manifests.
- Added protective bibliography replacement rules so transient parser/API regressions do not overwrite a stronger stored bibliography.
- Added a command to rebuild `.scholar/index.json` from per-paper manifests.
- Added standalone migration script for v0.2.x cache/file-resolution data.
- Raised the local bibliography-number safety ceiling from 500 to 9999.
- Split durable data-schema/store code out of the main plugin module.
- Added optional background indexing for PDFs created/opened in the configured Inbox and canonical library, independent of acquisition path.
- Persisted lazy reference enrichment back into the durable manifest instead of leaving it only in UI/API cache.
- Avoided no-op manifest/index rewrites to keep Git-backed vaults clean.
- Added source-printed DOI/arXiv precedence in reverse reference indexes.
- Added conservative cross-identifier merge guards so a resolver response combining IDs from unrelated known papers cannot collapse their durable records.
- Added `previous_record_ids` + derived `record_aliases` redirects so safe deduplication does not leave downstream consumers with dangling local handles.

## 0.2.6

- Fixed false arXiv detection for opaque numeric publisher/article filenames.
- Modern arXiv filename candidates now require numeric boundaries and a plausible YYMM prefix.
- Added automatic PDF-title fallback using embedded metadata and first-page PDF.js text.
- When identifier/filename resolution fails, the plugin retries Crossref, Semantic Scholar, arXiv, and DBLP by the extracted paper title.


## 0.2.5

- Reworked bibliography extraction for arXiv papers: structured arXiv/ar5iv HTML is now preferred over reconstructing two-column PDF text.
- Hardened PDF fallback extraction by locating the References/Bibliography section, accepting marker-only reference numbers, excluding year-like numeric markers, tolerating small extraction gaps, and dehyphenating wrapped lines.
- Fixed multi-citation lookup where a PDF.js text span contains values such as `[3, 4, 11]`: the clicked citation is now inferred from annotation geometry when the link destination is semantic rather than numeric.
- Improved bibliography title and author inference and relaxed only strong, unique graph matches to reduce unresolved local references without reintroducing wrong mappings.
- Added Crossref `query.bibliographic` as a lazy free fallback for unresolved bibliography entries.
- arXiv and DOI badges in the sidebar/popup/current-paper card can now be clicked to copy their identifiers.
- Bumped reference-detail cache generation so stale unresolved metadata from 0.2.4 is not reused.

## 0.2.4

- Made the PDF bibliography the canonical reference-number source.
- Fixed sidebar / popup / PDF citation mismatches caused by treating Semantic Scholar list order as bibliography numbering.
- Removed the effective 40-reference truncation; complete S2 reference pages are now fetched for enrichment.
- Added exact filename identifier precedence over stale cached paper bindings.
- Added local PDF.js bibliography extraction plus an ar5iv fallback for arXiv papers.
- Kept local bibliography entries visible even when graph metadata is incomplete or unavailable.

## 0.2.3

- Fixed published/preprint graph matching: title-resolved Crossref papers now match Semantic Scholar by title before trusting a possibly unlinked publication DOI.
- Added arXiv-title bridging for Semantic Scholar records when the published DOI and preprint are separate graph identities.
- Persist successful automatic Semantic Scholar matches per PDF.
- Run Crossref and Semantic Scholar title resolution concurrently on the common path.
- Deduplicate concurrent Semantic Scholar requests and pre-index the vault once per reference list.
- Fixed async citation popovers reopening after the user closes them while a request is still in flight.
- Added DBLP as a late CS metadata fallback and OpenCitations as a free citation/reference-count fallback.
- Added semantic UI colors: arXiv cyan, DOI blue, citations violet, vault green, publication year amber.


## 0.2.1 — UI contrast and citation-card UX

- Increased reference-card contrast in both light and dark themes.
- Replaced bracket reference labels with high-visibility numbered badges.
- Improved title, metadata, chip, abstract, and action hierarchy in the sidebar.
- Added stronger hover state and an in-vault visual marker.
- Made Download the primary action when a paper is not yet in the vault.
- Citation popovers now use a stronger elevated surface and clearer abstract panel.
- Citation cards opened by click are pinned until explicitly closed.
- Hover cards remain transient.
- Added close buttons and Escape-to-close behavior for citation cards.
- Increased the citation-card width slightly for more readable abstracts.

## 0.1.1

- Resolve title-based PDFs through Crossref before Semantic Scholar.
- Resolve arXiv IDs directly through arXiv before graph enrichment.
- Treat Semantic Scholar as optional graph enrichment instead of a hard dependency for metadata.
- Add persistent per-paper/search caching for Crossref, arXiv, and Semantic Scholar.
- Add a global Semantic Scholar request queue, request spacing, 429 retry/backoff, and Retry-After handling.
- Degrade gracefully when Semantic Scholar references are unavailable: paper metadata stays visible and only the references section reports the temporary limitation.
- Increase cache retention capacity.


## 0.1.0

Initial MVP:

- right-sidebar scholarly metadata view;
- Semantic Scholar paper resolution and reference graph;
- arXiv metadata/PDF support;
- Crossref DOI fallback;
- Unpaywall OA lookup;
- reference abstract expansion;
- Paper Card / library presence detection;
- free PDF downloads to configurable inbox;
- manual title/DOI/arXiv resolver;
- local metadata/reference caching;
- free-only integration policy.

## 0.2.0

- Added numbered sidebar reference cards.
- Added experimental hover/click interception for PDF bibliography links.
- Added rich citation popovers with abstract and paper actions.
- Added context-aware citation-to-reference matching using Semantic Scholar `contexts`.
- Added fallback action to preserve the original PDF bibliography navigation.
- Added citation interaction settings and hover delay.

## 0.2.2

- Added click-outside dismissal for citation popovers.
- Added lazy abstract enrichment for missing reference abstracts using free scholarly/public metadata fallbacks.
- Added manual **Find abstract** action for unresolved sidebar abstracts.
- Separated authors, year, venue, source identifiers, and citation counts into clearer visual roles.
- Reduced visual weight of source/citation metadata and refined reference/popover surfaces and actions.
