# Research Reader 3.1.2 corrective audit

## Reproduced failure

Hu 2023 and Weng 2025 became unresolved after 3.1.1 correctly removed their historical wrong automatic bindings. The records were available from free providers, but the plugin did not reliably reach the exact-ID lookup:

- PDF evidence capture depended on finding an already initialized PDF document inside the active viewer.
- If that private viewer object was unavailable, resolution fell through to filename/title search.
- A malformed percent escape in Hu bibliography text could also make DOI extraction throw, discarding the complete snapshot even though page 1 contained a valid arXiv ID.

The filename fallback was not a valid systematic repair because Inbox filenames may be opaque or publisher-generated.

## Corrective design

- Keep a matching in-memory viewer document as an optional fast path.
- Otherwise read the PDF through public Obsidian APIs: `Vault.readBinary(file)` and `loadPdfJs()`.
- Extract DOI, arXiv ID, title, and bibliography from the document bytes before provider resolution.
- Treat malformed citation URI text as ordinary text rather than failing the entire snapshot.
- Continue to use exact DOI/arXiv resolution before validated title search.

## Verification

The built release is tested against the real Hu and Weng PDFs while exposing them to the plugin as `00042.pdf` and `download (17).pdf`. The test verifies that the public byte-loading path extracts `2308.04268v1` for Hu and `10.1109/ICASSP49660.2025.10889029` for Weng, then resolves the intended records. The normal PDF.js suite also verifies Weng 37/37, Hu 207/207, Park 48/48, and Thoker 28/28 bibliography numbering.
