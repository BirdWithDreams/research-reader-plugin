# Installing Research Reader in Obsidian

## Manual installation

Download the current release assets (`main.js`, `manifest.json`, and `styles.css`) from the [GitHub Releases page](https://github.com/BirdWithDreams/research-reader-plugin/releases). Node.js/npm are not required for normal installation.

1. Disable/close Research Reader if an older version is installed.
2. Open your vault folder.
3. Open/create:

   ```text
   .obsidian/plugins/research-reader/
   ```

4. Copy the three downloaded release assets into that plugin directory.

Research Reader 3.1 ships as a bundled three-file plugin. The final folder must include only:

```text
.obsidian/plugins/research-reader/
├── main.js
├── manifest.json
└── styles.css
```

Local TypeScript modules are embedded in `main.js`.

5. Reload Obsidian.
6. Enable **Research Reader** under **Settings → Community plugins**.
7. Verify paths under **Settings → Research Reader**.
8. Optional: add a free Semantic Scholar API key.
9. Add an email for Unpaywall if you want DOI-based OA lookup.

## First v3 test

1. Open a research PDF.
2. Open Research Reader from the ribbon/command palette.
3. Wait for paper/reference resolution.
4. Confirm that metadata/references appear.
5. Check your vault root. Research Reader should create:

   ```text
   .scholar/
   ├── index.json
   └── papers/
   ```

6. Open `.scholar/index.json` externally or with an agent/script and verify the PDF path appears under `lookup.pdf_path`.

## Upgrade from an older version

See the [version-specific upgrade notes](docs/upgrades/).

You may keep the old:

```text
.obsidian/plugins/research-reader/data.json
```

It still contains your settings/API cache.

## Optional legacy-data migration

From a source checkout:

```bash
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>" --dry-run
node scripts/migrate-v0.2.x-to-v3.mjs "<path-to-vault>"
```

After migration, reload Research Reader or run:

```text
Research Reader: Rebuild local scholarly data index
```

## Development installation

Requirements: Node.js + npm.

```bash
npm install
npm run build
npm run test:schema
```

Then copy all files from:

```text
release/research-reader/
```

to the vault plugin directory.

## Uninstall

Disable the plugin and remove:

```text
.obsidian/plugins/research-reader/
```

Research Reader intentionally does **not** automatically delete:

- PDFs downloaded to your inbox;
- `.scholar/` durable scholarly data.

Delete `.scholar/` separately only if you intentionally want to remove the generated paper/reference manifests.
