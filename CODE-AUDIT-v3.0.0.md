# Research Reader 3.0.0 code audit

Audit scope: v0.2.6 -> v3.0.0 architecture, reference pipeline, persistence, identity handling, and release packaging.

## High-priority findings addressed

### 1. Durable research data was mixed with disposable plugin cache

**Risk:** API cache TTL/pruning could remove information needed by downstream research workflows.

**Fix:** introduced `.scholar/` manifests and a rebuildable index. Plugin cache remains separate.

### 2. PDF path could be mistaken for paper identity

**Risk:** renamed/moved PDFs or historical wrong resolutions could create duplicates or merge the wrong papers.

**Fix:** stable local record IDs; exact scholarly identifiers outrank paths; conflicting path bindings are detached rather than blindly merged.

### 3. Identifier-derived record names would be unstable

**Risk:** discovering DOI/arXiv later would require renaming data files and updating references.

**Fix:** stable random `rr_*` local IDs. External identifiers are mutable properties; safe deduplication preserves redirects for retired provisional IDs.

### 4. Index and manifest consistency

**Risk:** maintaining multiple authoritative lookup structures creates synchronization bugs.

**Fix:** per-paper manifests are authoritative; `index.json` is derived and rebuilt from manifests at startup or via command.

### 5. Transient parser/API regression could overwrite good bibliography data

**Risk:** a temporary empty/partial result would permanently degrade local research data.

**Fix:** conservative replacement policy. Numbered bibliographies outrank graph-only data; empty/suspiciously smaller results from an unchanged PDF do not replace stronger stored data.

### 6. Resolver enrichment could erase source citation evidence

**Risk:** a wrong Semantic Scholar/Crossref match would make it impossible to recover what the paper actually cited.

**Fix:** every reference stores `raw_citation`/`raw` separately from `resolved` metadata.

### 7. Hidden 500-reference local parser ceiling

**Risk:** long surveys/reviews could silently lose references above 500.

**Fix:** local citation/bibliography safety ceiling raised to 9999.

### 8. Multi-file build packaging

**Risk:** adding modules while distributing only `main.js` would break runtime `require()` calls.

**Fix:** build/release now includes `main.js`, `scholar-store.js`, and `scholar-schema.js`.

### 9. Durable-data Git churn

**Risk:** rewriting `updated_at`, bibliography timestamps, and `index.generated_at` every time a paper is opened would make a Git-backed vault perpetually dirty even when scholarly data had not changed.

**Fix:** manifests are only rewritten on substantive durable-data changes; equivalent bibliography refreshes preserve their original `indexed_at`; an unchanged derived index preserves `generated_at` and is not rewritten.

### 10. Legacy wrong file-resolution bindings could become durable

**Risk:** v0.2.x stored `PDF path -> Semantic Scholar paperId` hints. A historically wrong binding could be reused before inspecting the current PDF and then be persisted into `.scholar`.

**Fix:** when a PDF title is available, v3 verifies a stored graph binding against that title before accepting it. A mismatch invalidates the legacy binding and falls through to the normal DOI/arXiv/title resolver.

### 11. One resolver response could accidentally bridge unrelated exact identifiers

**Risk:** an external resolver can occasionally return a DOI/arXiv/Semantic Scholar combination that is internally inconsistent. If different identifiers already belong to different local records, blindly treating the incoming bundle as proof of equivalence could destructively merge unrelated papers.

**Fix:** DOI/arXiv/S2 bindings are checked against existing records. Cross-record merging requires matching normalized title, compatible first author, a narrow publication-year window, and no conflicting DOI/arXiv identities. Incompatible incoming identifiers are omitted from durable state instead of stealing an existing lookup.

### 12. Deduplication could invalidate a supposedly stable local record ID

**Risk:** preprint/publication convergence can remove one provisional manifest. A downstream consumer that cached the removed `rr_*` ID would otherwise have a dangling handle.

**Fix:** the surviving manifest stores `previous_record_ids`; the rebuildable index exposes `record_aliases` redirects. No separate alias database is required.

## Code-quality improvements

- Durable schema definitions moved into `src/scholar-schema.ts`.
- Persistence/index logic moved into `src/scholar-store.ts` rather than expanding the existing 3k-line `main.ts` further.
- Added deterministic store tests covering creation, exact/reverse lookups, source-vs-resolver identifier precedence, conservative overwrite, stale path conflicts, preprint/publication convergence, PDF moves, Git-churn prevention, and index rebuilding.
- Added standalone migration script and schema documentation.

## Remaining technical debt / known limitations

### `src/main.ts` remains a large `@ts-nocheck` module

This is inherited from the prototype lineage. It makes broad refactors riskier and reduces compile-time protection in the UI/API resolver code.

The v3 durable data modules are separated so further refactoring can proceed incrementally without destabilizing the storage contract. A future release should split API clients, PDF extraction, citation UI, and vault matching into modules and remove `@ts-nocheck` progressively.

### Paper-native bibliography extraction still depends on PDF/HTML variability

No parser can guarantee perfect extraction across all publisher PDFs. v3's storage model reduces the damage of parse failures by preserving older stronger data and raw citations, but extraction correctness still requires real-paper regression testing.

### Background indexing of unopened arbitrary PDFs is not guaranteed

Research Reader reliably persists `.scholar` data when a PDF is opened/resolved and its references are built. Arbitrary browser-downloaded PDFs with opaque filenames may still require opening/resolving before a complete manifest can be produced, because the plugin deliberately does not bundle a second full PDF parser solely for background indexing.

### External edits while the plugin is running

The plugin keeps manifests in memory after startup. If another process modifies `.scholar/papers/*.json` while Obsidian remains open, use **Research Reader: Rebuild local scholarly data index** or reload the plugin. Normal downstream consumers are expected to read, not mutate, `.scholar` manifests.

### Crash-atomic manifest writes

Obsidian's adapter write is used for small JSON files. Cross-file transactions are intentionally avoided. Because `index.json` is derived, index-write failures are recoverable. A crash during a per-paper manifest write could still damage that single manifest; Git/versioned vault backups remain advisable for research data.

## Audit tests performed

- TypeScript syntax transpilation for all source modules.
- Node syntax checks on compiled modules.
- Mocked Obsidian runtime module-load check.
- Scholar store behavior tests:
  - create manifest;
  - exact DOI lookup;
  - reverse reference DOI lookup;
  - source-printed DOI precedence over conflicting external enrichment;
  - preserve strong bibliography against empty refresh;
  - preserve timestamps/index generation when durable content is unchanged;
  - enrich an existing record with a newly discovered arXiv ID;
  - detach a stale path binding instead of merging conflicting paper identities;
  - converge separate preprint/publication records when a later resolution exposes both exact IDs and preserve a redirect from the retired local ID;
  - reject an inconsistent resolver bundle that combines identifiers already owned by unrelated records;
  - update PDF path after move/rename;
  - delete/rebuild `index.json` from manifests.
- Migration script syntax check and synthetic-vault migration test, including verification that `--dry-run` does not create `.scholar/`.
- Release archive integrity check.
