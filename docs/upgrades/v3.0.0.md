# Upgrade to Research Reader 3.0.0

## Plugin files

Research Reader 3.0 is now a multi-module plugin.

Disable Research Reader, then copy **all** files from:

```text
release/research-reader/
```

into:

```text
<vault>/.obsidian/plugins/research-reader/
```

The release folder contains:

```text
main.js
scholar-store.js
scholar-schema.js
manifest.json
styles.css
```

Do not copy only `main.js`; the new runtime modules are required.

Keep your existing `data.json`. It remains the plugin settings/API cache file.

Reload Obsidian and enable Research Reader.

## New durable data folder

After Research Reader 3.0 indexes a paper it creates:

```text
.scholar/
├── index.json
└── papers/
```

This is intentionally separate from both `_library/` and `.obsidian/plugins/research-reader/`.

See `DATA-SCHEMA.md` for the stable data contract.

## Optional migration of v0.2.x state

From the unpacked source archive:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>"
```

Preview first:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>" --dry-run
```

The migration does not modify/delete old `data.json`.

Legacy v0.2.x did not persist PDF-native bibliography numbering, so migrated reference lists are graph-only until each PDF is opened/refreshed in v3.

After running migration while Obsidian is already open, reload Research Reader or run:

```text
Research Reader: Rebuild local scholarly data index
```
