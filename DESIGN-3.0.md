# Research Reader 3.0 — durable scholarly data design

## Goal

Research Reader remains responsible only for scholarly identification, bibliography extraction/resolution, local browsing, and legal OA acquisition.

Version 3.0 adds one durable responsibility: expose the resolved paper/reference information through a stable file interface that other tools can consume.

It does **not** create or maintain Paper Card relationships.

## Data layers

```text
External APIs / PDF
        │
        ▼
Research Reader
   ├── implementation cache/settings
   │      .obsidian/plugins/research-reader/data.json
   │
   └── durable normalized scholarly data
          .scholar/
```

The two layers deliberately have different lifetimes and contracts.

## Minimal persistent layout

```text
.scholar/
├── index.json
└── papers/
    └── <record-id>.json
```

No separate relation database, provenance store, citation graph file, or cache folder is introduced in v3. The bibliography already defines citation relationships; `index.reference_lookup` is only a derived search acceleration structure.

## Source-of-truth hierarchy

For reference numbering/content:

1. structured arXiv/ar5iv bibliography when it corresponds to the opened arXiv paper;
2. PDF-native bibliography extracted from the viewer/PDF.js;
3. Semantic Scholar graph references when a paper-native bibliography cannot be recovered.

Semantic Scholar graph ordering is never treated as printed bibliography numbering.

For paper identity:

1. exact DOI/arXiv/Semantic Scholar identifiers;
2. existing PDF-path binding when it does not conflict with newly discovered exact identifiers;
3. exact normalized title with compatible year/identifiers as a conservative fallback;
4. create a new stable local record.

A stale PDF path is not sufficient evidence to merge two records with conflicting scholarly identifiers.

## Stable local IDs instead of identifier-derived filenames

Each manifest receives a stable local record ID. This avoids renaming data files when stronger metadata appears later and allows the same record to survive PDF moves/renames.

The one exception is safe deduplication/version convergence: if two provisional records are proven to represent the same work/version family, one local ID is retired. The surviving manifest stores that ID in `previous_record_ids`, and the derived index publishes `record_aliases` redirects. This preserves old local handles without introducing a separate alias database.

## Raw vs resolved references

Every bibliography entry keeps the source citation separately from resolved metadata. This prevents an external resolver error from corrupting the paper-derived record and makes later re-resolution possible.

## Index design

`index.json` deliberately duplicates a small amount of summary/lookup data because it is an interface/performance structure, not a second source of truth.

It contains:

- paper ID -> manifest path/summary;
- exact identifier/PDF path -> paper ID lookups;
- normalized title fallback lookup;
- cited exact identifier -> source paper IDs (`reference_lookup`).

The index is rebuilt from manifests on plugin initialization, making stale/corrupt index state recoverable.

## Conservative update semantics

A transient failure must not destroy better durable data.

Examples:

- empty Semantic Scholar response does not replace a stored bibliography;
- unnumbered graph data does not replace a numbered bibliography;
- a suspiciously much smaller parse of the same unchanged PDF does not replace the old bibliography;
- PDF content changes allow bibliography replacement;
- metadata enrichment merges into the same local record.

## No acquisition provenance

Version 3 deliberately does not store "downloaded from paper X" or "first seen via reference Y". Bibliographic connections can be derived from references regardless of whether a PDF entered the inbox through the plugin, browser, manual copy, or another tool.

## Manual/browser-added PDFs

Research Reader watches the configured Inbox and canonical library for newly created PDFs and queues a best-effort background scholarly lookup. Identifier- or title-like filenames can therefore be indexed without being downloaded through Research Reader. Opaque filenames that require PDF text/title access are retried when the PDF is opened. This keeps the durable data contract independent of acquisition method without bundling a second full PDF engine only for background parsing.

## No Paper Card linkage

The plugin does not know which scholarly relationships should be materialized or highlighted in knowledge notes. It only provides complete normalized reference data and indexes.

## Why one JSON file per indexed paper

Advantages:

- easy incremental updates;
- failures/corruption are localized;
- direct consumption by an agent/script without loading the entire library;
- stable file-level history in Git;
- simple index rebuilding;
- no SQLite/graph-database dependency.

At the expected scale (hundreds to low thousands of papers), this is simpler and more inspectable than a database while still efficient.
