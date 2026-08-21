import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ScholarStore } from '../dist/scholar-store.js';

class FsAdapter {
  constructor(root) { this.root = root; }
  p(rel) { return path.join(this.root, ...rel.split('/')); }
  async exists(rel) { try { await stat(this.p(rel)); return true; } catch { return false; } }
  async mkdir(rel) { await mkdir(this.p(rel), { recursive: true }); }
  async read(rel) { return await readFile(this.p(rel), 'utf8'); }
  async write(rel, data) { await mkdir(path.dirname(this.p(rel)), { recursive: true }); await writeFile(this.p(rel), data, 'utf8'); }
  async remove(rel) { await unlink(this.p(rel)); }
  async list(rel) {
    await mkdir(this.p(rel), { recursive: true });
    const entries = await readdir(this.p(rel), { withFileTypes: true });
    return {
      files: entries.filter(e => e.isFile()).map(e => `${rel}/${e.name}`),
      folders: entries.filter(e => e.isDirectory()).map(e => `${rel}/${e.name}`),
    };
  }
}

const tmp = await mkdtemp(path.join(os.tmpdir(), 'research-reader-v3-test-'));
try {
  const app = { vault: { adapter: new FsAdapter(tmp) } };
  const store = new ScholarStore(app);
  await store.initialize();

  const paper = {
    title: 'Paper A', authors: [{ name: 'Alice Author' }], year: 2024, venue: 'TestConf',
    identifiers: { doi: '10.1000/A' }, urls: {},
  };
  const bibliography = {
    method: 'pdfjs', numbered: true, indexed_at: new Date().toISOString(), total: 2, resolved: 1,
    references: [
      {
        number: 1, raw_citation: 'B. Author. Paper B. 2020.',
        raw: { title: 'Paper B', year: 2020, identifiers: { doi: '10.1000/B' } },
        resolved: { status: 'resolved', method: 'doi', title: 'Paper B', authors: [{ name: 'Bob Author' }], year: 2020, identifiers: { doi: '10.1000/B' }, urls: {} },
      },
      {
        number: 2, raw_citation: 'C. Author. Paper C. 2019.',
        raw: { title: 'Paper C', year: 2019, identifiers: {} },
        resolved: { status: 'partial', method: 'pdf-bibliography', title: 'Paper C', authors: [{ name: 'C Author' }], year: 2019, identifiers: {}, urls: {} },
      },
    ],
  };

  const first = await store.upsert({ file: { path: '01_Inbox/Papers/a.pdf', mtime: 1, size: 100 }, paper, bibliography });
  assert.ok(first.record_id.startsWith('rr_'));
  let index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.doi['10.1000/a'], first.record_id);
  assert.deepEqual(index.reference_lookup.doi['10.1000/b'], [first.record_id]);
  assert.equal(index.papers[first.record_id].references.total, 2);

  const firstManifestPath = `.scholar/papers/${first.record_id}.json`;
  const firstManifestSnapshot = JSON.parse(await app.vault.adapter.read(firstManifestPath));
  const firstIndexSnapshot = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  // Re-indexing identical durable content should not churn timestamps/Git diffs.
  await store.upsert({ file: { path: '01_Inbox/Papers/a.pdf', mtime: 1, size: 100 }, paper, bibliography: { ...bibliography, indexed_at: new Date(Date.now() + 1000).toISOString() } });
  const unchangedManifest = JSON.parse(await app.vault.adapter.read(firstManifestPath));
  const unchangedIndex = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(unchangedManifest.source.updated_at, firstManifestSnapshot.source.updated_at);
  assert.equal(unchangedManifest.bibliography.indexed_at, firstManifestSnapshot.bibliography.indexed_at);
  assert.equal(unchangedIndex.generated_at, firstIndexSnapshot.generated_at);

  // A transient empty graph/API response must not erase a good persisted bibliography.
  const second = await store.upsert({
    file: { path: '01_Inbox/Papers/a.pdf', mtime: 1, size: 100 },
    paper: { ...paper, identifiers: { doi: '10.1000/A', arxiv: '2401.12345' } },
    bibliography: { method: 'semantic-scholar-graph', numbered: false, indexed_at: new Date().toISOString(), total: 0, resolved: 0, references: [] },
  });
  assert.equal(second.record_id, first.record_id);
  assert.equal(second.bibliography.total, 2);
  assert.equal(second.paper.identifiers.arxiv, '2401.12345');

  // Explicit Refresh is a canonical rebuild request and may replace historically corrupt
  // data even when the corrected bibliography is smaller.
  const correctedBibliography = {
    ...bibliography,
    indexed_at: new Date().toISOString(),
    total: 1,
    resolved: 1,
    references: bibliography.references.slice(0, 1),
  };
  const corrected = await store.upsert({
    file: { path: '01_Inbox/Papers/a.pdf', mtime: 1, size: 100 },
    paper,
    bibliography: correctedBibliography,
    replaceBibliography: true,
  });
  assert.equal(corrected.bibliography.total, 1);
  await store.upsert({
    file: { path: '01_Inbox/Papers/a.pdf', mtime: 1, size: 100 },
    paper,
    bibliography,
    replaceBibliography: true,
  });

  // Renaming/moving a PDF updates the durable path without creating a new paper identity.
  const fakeFile = { path: '_library/Papers/a-canonical.pdf', stat: { mtime: 2, size: 101 } };
  await store.updatePdfPath('01_Inbox/Papers/a.pdf', fakeFile);
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.pdf_path['_library/Papers/a-canonical.pdf'], first.record_id);
  assert.equal(index.lookup.pdf_path['01_Inbox/Papers/a.pdf'], undefined);

  // The index is derived: deleting it and rebuilding from manifests restores lookups.
  await app.vault.adapter.remove('.scholar/index.json');
  await store.reloadManifests();
  await store.rebuildIndex();
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.arxiv['2401.12345'], first.record_id);


  // A stale PDF-path binding must not merge papers with conflicting exact identifiers.
  const paperX = { title: 'Wrong Historical Match', authors: [{ name: 'X Author' }], year: 2022, identifiers: { doi: '10.1000/X' }, urls: {} };
  const emptyBib = { method: 'semantic-scholar-graph', numbered: false, indexed_at: new Date().toISOString(), total: 0, resolved: 0, references: [] };
  const x = await store.upsert({ file: { path: '01_Inbox/Papers/conflict.pdf', mtime: 3, size: 120 }, paper: paperX, bibliography: emptyBib });
  const paperY = { title: 'Correct Paper Y', authors: [{ name: 'Y Author' }], year: 2023, identifiers: { doi: '10.1000/Y' }, urls: {} };
  const y = await store.upsert({ file: { path: '01_Inbox/Papers/conflict.pdf', mtime: 3, size: 120 }, paper: paperY, bibliography: emptyBib });
  assert.notEqual(y.record_id, x.record_id);
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.doi['10.1000/x'], x.record_id);
  assert.equal(index.lookup.doi['10.1000/y'], y.record_id);
  assert.equal(index.lookup.pdf_path['01_Inbox/Papers/conflict.pdf'], y.record_id);
  assert.equal(index.papers[x.record_id].pdf_paths.includes('01_Inbox/Papers/conflict.pdf'), false);


  // Separate preprint/publication records converge once a later resolution exposes both IDs.
  const pre = await store.upsert({
    file: { path: '01_Inbox/Papers/preprint.pdf', mtime: 4, size: 130 },
    paper: { title: 'Versioned Work', authors: [{ name: 'V Author' }], year: 2023, identifiers: { arxiv: '2301.00001' }, urls: {} },
    bibliography: emptyBib,
  });
  const pub = await store.upsert({
    file: { path: '01_Inbox/Papers/publication.pdf', mtime: 5, size: 140 },
    paper: { title: 'Versioned Work', authors: [{ name: 'V Author' }], year: 2024, identifiers: { doi: '10.1000/VERSIONED' }, urls: {} },
    bibliography: emptyBib,
  });
  assert.notEqual(pre.record_id, pub.record_id);
  const merged = await store.upsert({
    file: { path: '01_Inbox/Papers/publication.pdf', mtime: 5, size: 140 },
    paper: { title: 'Versioned Work', authors: [{ name: 'V Author' }], year: 2024, identifiers: { doi: '10.1000/VERSIONED', arxiv: '2301.00001' }, urls: {} },
    bibliography: emptyBib,
  });
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.doi['10.1000/versioned'], merged.record_id);
  assert.equal(index.lookup.arxiv['2301.00001'], merged.record_id);
  assert.equal(Object.values(index.papers).filter((entry) => entry.title === 'Versioned Work').length, 1);
  const retiredVersionId = pre.record_id === merged.record_id ? pub.record_id : pre.record_id;
  assert.equal(index.record_aliases[retiredVersionId], merged.record_id);
  assert.ok(merged.previous_record_ids.includes(retiredVersionId));


  // A resolver response that accidentally combines exact IDs belonging to unrelated known
  // papers must not collapse those records or steal the conflicting identifier.
  const left = await store.upsert({
    file: { path: '01_Inbox/Papers/left.pdf', mtime: 7, size: 160 },
    paper: { title: 'Left Work', authors: [{ name: 'Left Author' }], year: 2024, identifiers: { doi: '10.1000/LEFT' }, urls: {} },
    bibliography: emptyBib,
  });
  const right = await store.upsert({
    file: { path: '01_Inbox/Papers/right.pdf', mtime: 8, size: 170 },
    paper: { title: 'Right Work', authors: [{ name: 'Right Author' }], year: 2024, identifiers: { arxiv: '2401.99999' }, urls: {} },
    bibliography: emptyBib,
  });
  const mixed = await store.upsert({
    file: { path: '01_Inbox/Papers/left.pdf', mtime: 7, size: 160 },
    paper: { title: 'Left Work', authors: [{ name: 'Left Author' }], year: 2024, identifiers: { doi: '10.1000/LEFT', arxiv: '2401.99999' }, urls: {} },
    bibliography: emptyBib,
  });
  assert.equal(mixed.record_id, left.record_id);
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.equal(index.lookup.doi['10.1000/left'], left.record_id);
  assert.equal(index.lookup.arxiv['2401.99999'], right.record_id);
  assert.equal(index.papers[left.record_id].identifiers.arxiv, undefined);
  assert.ok(index.papers[right.record_id]);


  // Source-printed identifiers must outrank a conflicting external resolver identifier.
  const conflictRefBib = {
    method: 'pdfjs', numbered: true, indexed_at: new Date().toISOString(), total: 1, resolved: 1,
    references: [{
      number: 1,
      raw_citation: 'R. Author. Target paper. doi:10.1000/RAW.',
      raw: { title: 'Target paper', identifiers: { doi: '10.1000/RAW' } },
      resolved: { status: 'resolved', method: 'external-test', title: 'Wrong target', authors: [{ name: 'Resolver Author' }], identifiers: { doi: '10.1000/WRONG' }, urls: {} },
    }],
  };
  const sourceTruth = await store.upsert({
    file: { path: '01_Inbox/Papers/source-truth.pdf', mtime: 6, size: 150 },
    paper: { title: 'Source Truth Paper', authors: [{ name: 'S Author' }], year: 2025, identifiers: { doi: '10.1000/SOURCE' }, urls: {} },
    bibliography: conflictRefBib,
  });
  index = JSON.parse(await app.vault.adapter.read('.scholar/index.json'));
  assert.deepEqual(index.reference_lookup.doi['10.1000/raw'], [sourceTruth.record_id]);
  assert.equal(index.reference_lookup.doi['10.1000/wrong'], undefined);

  console.log('scholar-store tests: OK');
} finally {
  await rm(tmp, { recursive: true, force: true });
}
