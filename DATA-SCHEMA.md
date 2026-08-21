# Research Reader `.scholar` data contract

Version: **schema 1** (Research Reader 3.0.0)

This document defines the durable, machine-readable interface produced by Research Reader. It is intentionally independent of the plugin UI and API cache so that agent skills, scripts, and other tools can consume it without understanding Research Reader internals.

## 1. Scope

`.scholar` stores two things only:

1. canonical identity/metadata for PDFs Research Reader has indexed;
2. each indexed paper's bibliography, preserving the source citation separately from resolved scholarly metadata.

It does **not** store:

- Paper Card links;
- user-highlighted relationships;
- acquisition/discovery provenance;
- research relevance;
- concepts or evidence;
- raw API responses, rate-limit state, retry data, or UI settings.

Those concerns belong elsewhere.

## 2. Folder layout

```text
.scholar/
├── index.json
└── papers/
    ├── rr_<stable-id>.json
    ├── rr_<stable-id>.json
    └── ...
```

`.scholar/papers/*.json` are the durable source of truth.

`.scholar/index.json` is a **derived index**. It can be deleted and rebuilt from the paper manifests without losing scholarly data.

## 3. Stable local paper identity

Every indexed paper receives a stable local `record_id` such as:

```text
rr_7f4381d8d5a8499e93dc9ba0ac18a889
```

Do not use DOI, arXiv ID, Semantic Scholar ID, filename, or PDF path as the primary local key. These identifiers can appear later, change across publication versions, or be absent at first indexing.

The same `record_id` should survive:

- moving a PDF from `01_Inbox/Papers/` to `_library/Papers/`;
- renaming the PDF;
- discovering a DOI after the paper was originally title-only;
- discovering an arXiv or Semantic Scholar identity later.

A provisional record ID can be **retired only when two existing records are safely deduplicated as the same work/version family**. The surviving manifest keeps the retired IDs in `previous_record_ids`, and `index.record_aliases` maps each retired ID to the current record. Consumers that persist an `rr_*` handle should resolve it through `record_aliases` before use.

Exact identifiers are strong lookup keys, but an incoming resolver response is **not** automatically allowed to merge two existing records merely because it contains identifiers from both. Research Reader requires compatible bibliographic identity before performing a cross-record version merge; otherwise the conflicting incoming identifier is withheld from durable state.

## 4. `index.json`

Shape:

```json
{
  "schema_version": 1,
  "generated_at": "2026-08-19T10:00:00.000Z",
  "papers": {},
  "record_aliases": {},
  "lookup": {
    "doi": {},
    "arxiv": {},
    "semantic_scholar": {},
    "pdf_path": {},
    "title": {}
  },
  "reference_lookup": {
    "doi": {},
    "arxiv": {},
    "semantic_scholar": {}
  }
}
```

### 4.1 `papers`

A lightweight listing of locally indexed papers:

```json
"rr_abc": {
  "data_file": "papers/rr_abc.json",
  "title": "Relational Knowledge Distillation",
  "year": 2019,
  "identifiers": {
    "arxiv": "1904.05068",
    "semantic_scholar": "..."
  },
  "pdf_paths": [
    "_library/Papers/park-2019-relational-knowledge-distillation.pdf"
  ],
  "references": {
    "total": 47,
    "resolved": 45,
    "numbered": true
  }
}
```

The index intentionally does not duplicate abstracts or full bibliography content.


### 4.2 `record_aliases`

A derived redirect table for local IDs retired by a safe deduplication/version merge:

```json
"record_aliases": {
  "rr_old": "rr_current"
}
```

Most consumers should resolve DOI/arXiv/Semantic Scholar identifiers through `lookup`. If a consumer has persisted an `rr_*` record ID, first apply `record_aliases[id] ?? id`. Alias data is derived from `previous_record_ids` stored in the surviving manifest, so rebuilding `index.json` preserves redirects.

### 4.3 `lookup`

Exact local-paper lookup tables.

Examples:

```json
"lookup": {
  "doi": {
    "10.1145/3503161.3548238": "rr_abc"
  },
  "arxiv": {
    "1904.05068": "rr_def"
  },
  "semantic_scholar": {
    "S2_PAPER_ID": "rr_xyz"
  },
  "pdf_path": {
    "_library/Papers/paper.pdf": "rr_abc"
  },
  "title": {
    "relational knowledge distillation": ["rr_def"]
  }
}
```

DOI and arXiv keys are canonicalized to lowercase; arXiv version suffixes are removed.

`lookup.title` maps to an array because titles are not guaranteed to be unique. Title matching is a fallback and should be verified against year/authors when exact identifiers are unavailable.

For references, source-printed DOI/arXiv identifiers have precedence over conflicting external enrichment when `reference_lookup` is generated. This prevents an incorrect resolver match from replacing an identifier that is explicitly present in the bibliography.

### 4.4 `reference_lookup`

A derived reverse index from **cited identity -> indexed source papers that contain that reference**.

Example:

```json
"reference_lookup": {
  "doi": {
    "10.1000/target": ["rr_source_a", "rr_source_c"]
  },
  "arxiv": {
    "1503.02531": ["rr_source_b"]
  },
  "semantic_scholar": {}
}
```

This is an index of bibliography data, **not** a Paper Card/link graph. It exists so consumers can efficiently find stored papers whose bibliographies cite a given **exact scholarly identifier**. Title-only reverse lookup is intentionally omitted to keep the index compact and to avoid encouraging false citation links; a consumer that must handle identifier-less references can inspect manifests and validate title + authors + year explicitly.

## 5. Per-paper manifest

Path:

```text
.scholar/papers/<record_id>.json
```

Top-level shape:

```json
{
  "schema_version": 1,
  "record_id": "rr_abc",
  "previous_record_ids": [],
  "paper": {},
  "source": {},
  "bibliography": {}
}
```

## 6. `paper`

```json
"paper": {
  "title": "Relational Knowledge Distillation",
  "authors": [
    {
      "name": "Wonpyo Park",
      "semantic_scholar_id": "optional"
    }
  ],
  "year": 2019,
  "venue": "CVPR",
  "abstract": "...",
  "identifiers": {
    "doi": "optional canonical DOI",
    "arxiv": "1904.05068",
    "semantic_scholar": "optional S2 paper ID"
  },
  "urls": {
    "canonical": "optional metadata/source URL",
    "pdf": "optional legal OA PDF URL"
  }
}
```

Fields other than `title`, `authors`, and `identifiers` may be absent when unavailable.

## 7. `source`

```json
"source": {
  "pdf_files": [
    {
      "path": "_library/Papers/paper.pdf",
      "mtime": 1787130000000,
      "size": 1234567
    }
  ],
  "created_at": "2026-08-19T10:00:00.000Z",
  "updated_at": "2026-08-19T10:30:00.000Z"
}
```

A paper may have more than one PDF representation. Paths are properties of the paper record, not its identity.

Research Reader updates tracked paths on Obsidian PDF rename/move events. Removing the last tracked PDF does not delete the scholarly manifest.

## 8. `bibliography`

```json
"bibliography": {
  "method": "pdfjs",
  "numbered": true,
  "indexed_at": "2026-08-19T10:30:00.000Z",
  "total": 47,
  "resolved": 43,
  "references": []
}
```

Supported methods in schema 1:

- `arxiv-html`
- `ar5iv`
- `pdfjs`
- `rendered-dom`
- `semantic-scholar-graph`
- `legacy-semantic-scholar-cache`

`numbered=true` means the bibliography numbers come from a paper-native/structured bibliography rather than graph ordering.

The PDF/structured bibliography is preferred over Semantic Scholar graph ordering because graph result position is not guaranteed to equal the paper's printed bibliography number.

## 9. Reference entry

```json
{
  "number": 11,
  "raw_citation": "G. Hinton, O. Vinyals, and J. Dean. Distilling the knowledge in a neural network. arXiv:1503.02531, 2015.",
  "raw": {
    "title": "Distilling the knowledge in a neural network",
    "authors": [
      { "name": "G. Hinton" },
      { "name": "O. Vinyals" },
      { "name": "J. Dean" }
    ],
    "year": 2015,
    "identifiers": {
      "arxiv": "1503.02531"
    }
  },
  "resolved": {
    "status": "resolved",
    "method": "pdf-bibliography-to-semantic-scholar",
    "title": "Distilling the Knowledge in a Neural Network",
    "authors": [
      { "name": "Geoffrey Hinton" },
      { "name": "Oriol Vinyals" },
      { "name": "Jeff Dean" }
    ],
    "year": 2015,
    "venue": "arXiv.org",
    "abstract": "...",
    "identifiers": {
      "arxiv": "1503.02531",
      "semantic_scholar": "..."
    },
    "urls": {
      "canonical": "...",
      "pdf": "..."
    }
  }
}
```

### 9.1 `raw` vs `resolved`

This separation is an invariant.

`raw` represents what Research Reader can derive from the paper's own bibliography entry.

`resolved` represents the external scholarly entity the plugin believes corresponds to that citation.

External enrichment must never destroy or overwrite `raw_citation`/`raw`.

This makes resolver mistakes recoverable and lets consumers decide how much trust to place in external matching.

For `partial`/`unresolved` entries, resolved metadata fields such as `title`, `authors`, `venue`, or `abstract` may be absent. `resolved.identifiers` remains an object and may be empty. Placeholder UI labels such as `Reference 5` are not persisted as canonical resolved titles.

### 9.2 Resolution states

`resolved.status` is one of:

- `resolved` — sufficiently enriched/canonicalized for normal identifier-based matching;
- `partial` — useful metadata exists, but canonical identity is incomplete;
- `unresolved` — no useful external identity could be established.

Consumers should prefer exact DOI/arXiv/Semantic Scholar identifiers. Do not automatically create a strong scholarly link from a title-only match without checking authors/year.

## 10. Consumer queries

### Find the manifest for the currently processed PDF

```text
record_id = index.lookup.pdf_path[pdf_path]
manifest = .scholar/index.json -> papers[record_id].data_file
```

### Find a local indexed paper by identifier

Preferred order:

```text
lookup.doi[canonical_doi]
lookup.arxiv[canonical_arxiv]
lookup.semantic_scholar[s2_id]
```

Use `lookup.title[normalized_title]` only as fallback.

### Find outgoing references that are already locally indexed

For each entry in the current manifest's `bibliography.references`:

1. prefer exact DOI/arXiv identifiers from `raw.identifiers` because they are printed in the source bibliography; use `resolved.identifiers` for missing identifier types (especially Semantic Scholar ID);
2. query `index.lookup`;
3. if an exact local record exists, the cited work is already indexed locally.

### Find existing indexed papers whose bibliography cites the current paper

For each exact identifier of the current paper:

```text
index.reference_lookup.doi[current_doi]
index.reference_lookup.arxiv[current_arxiv]
index.reference_lookup.semantic_scholar[current_s2_id]
```

Union the returned source record IDs.

If no exact identifier is available, title lookup is a fallback candidate set and must be validated against the source reference's authors/year.

## 11. Update policy

Research Reader writes/updates a manifest after it has resolved an opened PDF and built the best currently available canonical reference list.

Replacement is conservative:

- a numbered PDF/structured bibliography is preferred to graph-only data;
- a temporary empty API response does not erase an existing bibliography;
- a much smaller bibliography parsed from an unchanged PDF does not silently replace a stronger stored bibliography;
- a changed PDF file (`mtime`/size) may legitimately replace its prior bibliography;
- newly discovered identifiers/abstract/venue enrich an existing stable record instead of changing its `record_id`.

## 12. Index consistency

The per-paper manifests are authoritative. `index.json` is rebuildable.

If `index.json` is missing or corrupted, Research Reader can regenerate it by scanning `.scholar/papers/*.json`.

Research Reader 3.0 includes the command:

```text
Research Reader: Rebuild local scholarly data index
```

## 13. Cache separation

Do not consume `.obsidian/plugins/research-reader/data.json` as a stable scholarly API.

That file remains implementation state and may contain:

- API cache entries;
- rate-limit/retry related state;
- settings;
- historical file-resolution hints.

Only `.scholar/` is the stable durable interface introduced by v3.

## 14. Migration from v0.2.x

Use:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs <path-to-vault>
```

Optional preview:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs <path-to-vault> --dry-run
```

The migration is non-destructive: it does not modify or delete the old plugin `data.json`.

Important limitation: v0.2.x persisted Semantic Scholar reference cache but did **not** persist the canonical PDF-native bibliography. Therefore migrated references are marked:

```text
method = legacy-semantic-scholar-cache
numbered = false
```

Open or refresh migrated PDFs in Research Reader 3.0 to replace that legacy graph-only data with canonical PDF/structured bibliography data when available.
