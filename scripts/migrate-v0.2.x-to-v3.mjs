#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const SCHEMA_VERSION = 1;
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const vaultArg = args.find((arg) => !arg.startsWith('--'));
if (!vaultArg) {
  console.error('Usage: node scripts/migrate-v0.2.x-to-v3.mjs <vault-path> [--dry-run]');
  process.exit(2);
}

const vault = path.resolve(vaultArg);
const legacyPath = path.join(vault, '.obsidian', 'plugins', 'research-reader', 'data.json');
const scholarRoot = path.join(vault, '.scholar');
const papersDir = path.join(scholarRoot, 'papers');
const indexPath = path.join(scholarRoot, 'index.json');

function canonicalDoi(value = '') {
  return String(value).trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/i, '');
}
function canonicalArxiv(value = '') {
  return String(value).trim().toLowerCase().replace(/^arxiv:\s*/i, '').replace(/v\d+$/i, '');
}
function normalizeTitle(value = '') {
  return String(value).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function idsFromPaper(paper = {}) {
  const ext = paper.externalIds ?? {};
  const doi = canonicalDoi(ext.DOI);
  const arxiv = canonicalArxiv(ext.ArXiv);
  const s2 = String(paper.paperId ?? '').trim();
  return {
    ...(doi ? { doi } : {}),
    ...(arxiv ? { arxiv } : {}),
    ...(s2 ? { semantic_scholar: s2 } : {}),
  };
}
function paperData(paper = {}) {
  return {
    title: paper.title || 'Untitled paper',
    authors: Array.isArray(paper.authors) ? paper.authors.filter((a) => a?.name).map((a) => ({ name: a.name, ...(a.authorId ? { semantic_scholar_id: String(a.authorId) } : {}) })) : [],
    ...(paper.year != null ? { year: paper.year } : {}),
    ...(paper.venue ? { venue: paper.venue } : {}),
    ...(paper.abstract ? { abstract: paper.abstract } : {}),
    identifiers: idsFromPaper(paper),
    urls: {
      ...(paper.url ? { canonical: paper.url } : {}),
      ...(paper.openAccessPdf?.url ? { pdf: paper.openAccessPdf.url } : {}),
    },
  };
}
function refData(ref = {}) {
  const pdata = paperData(ref);
  const resolved = !!(pdata.identifiers.doi || pdata.identifiers.arxiv || pdata.identifiers.semantic_scholar || ref.paperId || ref.source);
  return {
    raw: {},
    resolved: {
      status: resolved ? 'resolved' : (ref.title ? 'partial' : 'unresolved'),
      method: 'legacy-semantic-scholar-cache',
      ...pdata,
    },
  };
}
function newRecordId() { return `rr_${randomUUID().replace(/-/g, '')}`; }
function nowIso() { return new Date().toISOString(); }
function addArray(map, key, value) {
  if (!key) return;
  const current = map[key] ?? [];
  if (!current.includes(value)) map[key] = [...current, value].sort();
}
function emptyIndex() {
  return {
    schema_version: SCHEMA_VERSION,
    generated_at: nowIso(),
    papers: {},
    record_aliases: {},
    lookup: { doi: {}, arxiv: {}, semantic_scholar: {}, pdf_path: {}, title: {} },
    reference_lookup: { doi: {}, arxiv: {}, semantic_scholar: {} },
  };
}
function buildIndex(manifests) {
  const index = emptyIndex();
  for (const manifest of manifests.values()) {
    const ids = manifest.paper.identifiers ?? {};
    index.papers[manifest.record_id] = {
      data_file: `papers/${manifest.record_id}.json`,
      title: manifest.paper.title,
      ...(manifest.paper.year != null ? { year: manifest.paper.year } : {}),
      identifiers: ids,
      pdf_paths: manifest.source.pdf_files.map((f) => f.path),
      references: { total: manifest.bibliography.total, resolved: manifest.bibliography.resolved, numbered: manifest.bibliography.numbered },
    };
    for (const previousId of manifest.previous_record_ids ?? []) {
      if (previousId && previousId !== manifest.record_id) index.record_aliases[previousId] = manifest.record_id;
    }
    if (ids.doi) index.lookup.doi[ids.doi] = manifest.record_id;
    if (ids.arxiv) index.lookup.arxiv[ids.arxiv] = manifest.record_id;
    if (ids.semantic_scholar) index.lookup.semantic_scholar[ids.semantic_scholar] = manifest.record_id;
    for (const file of manifest.source.pdf_files) index.lookup.pdf_path[file.path] = manifest.record_id;
    addArray(index.lookup.title, normalizeTitle(manifest.paper.title), manifest.record_id);
    for (const ref of manifest.bibliography.references) {
      const rawIds = ref.raw?.identifiers ?? {};
      const resolvedIds = ref.resolved?.identifiers ?? {};
      const doi = rawIds.doi || resolvedIds.doi;
      const arxiv = rawIds.arxiv || resolvedIds.arxiv;
      const s2 = resolvedIds.semantic_scholar;
      if (doi) addArray(index.reference_lookup.doi, canonicalDoi(doi), manifest.record_id);
      if (arxiv) addArray(index.reference_lookup.arxiv, canonicalArxiv(arxiv), manifest.record_id);
      if (s2) addArray(index.reference_lookup.semantic_scholar, String(s2), manifest.record_id);
    }
  }
  return index;
}

async function readJson(file, fallback = null) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

const legacy = await readJson(legacyPath);
if (!legacy) {
  console.error(`Legacy Research Reader data not found: ${legacyPath}`);
  process.exit(1);
}

if (!dryRun) await mkdir(papersDir, { recursive: true });
const manifests = new Map();
let existingManifestNames = [];
try { existingManifestNames = await readdir(papersDir); } catch {}
for (const name of existingManifestNames) {
  if (!name.endsWith('.json')) continue;
  const manifest = await readJson(path.join(papersDir, name));
  if (manifest?.record_id && manifest?.schema_version === SCHEMA_VERSION) manifests.set(manifest.record_id, manifest);
}
let index = buildIndex(manifests);

const cacheEntries = Object.values(legacy.cache ?? {});
function bestCacheForResolution(resolution) {
  const query = String(resolution?.query ?? '');
  const qdoi = query.match(/10\.\d{4,9}\/[A-Z0-9._;()/:+-]+/i)?.[0];
  const qarxiv = query.match(/(?:arxiv[:\s_-]*)?(\d{4}\.\d{4,5})(?:v\d+)?/i)?.[1];
  const normalizedQuery = normalizeTitle(query);
  const ranked = [];
  for (const entry of cacheEntries) {
    if (!entry?.paper?.title) continue;
    let score = 0;
    if (resolution?.paperId && entry.paper.paperId === resolution.paperId) score += 100;
    const ids = idsFromPaper(entry.paper);
    if (qdoi && ids.doi === canonicalDoi(qdoi)) score += 80;
    if (qarxiv && ids.arxiv === canonicalArxiv(qarxiv)) score += 80;
    if (normalizedQuery && normalizeTitle(entry.paper.title) === normalizedQuery) score += 50;
    score += Math.min(20, Array.isArray(entry.references) ? entry.references.length / 10 : 0);
    if (score > 0) ranked.push({ entry, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked[0]?.entry ?? null;
}

let migrated = 0;
let skipped = 0;
const warnings = [];
for (const [pdfPath, resolution] of Object.entries(legacy.fileResolutions ?? {})) {
  const cache = bestCacheForResolution(resolution);
  if (!cache?.paper?.title) {
    skipped += 1;
    warnings.push(`Skipped ${pdfPath}: no usable cached paper metadata.`);
    continue;
  }
  const pdata = paperData(cache.paper);
  const ids = pdata.identifiers;
  const candidates = new Set();
  if (index.lookup.pdf_path[pdfPath]) candidates.add(index.lookup.pdf_path[pdfPath]);
  if (ids.doi && index.lookup.doi[ids.doi]) candidates.add(index.lookup.doi[ids.doi]);
  if (ids.arxiv && index.lookup.arxiv[ids.arxiv]) candidates.add(index.lookup.arxiv[ids.arxiv]);
  if (ids.semantic_scholar && index.lookup.semantic_scholar[ids.semantic_scholar]) candidates.add(index.lookup.semantic_scholar[ids.semantic_scholar]);
  const recordId = [...candidates][0] ?? newRecordId();
  const previous = manifests.get(recordId);
  let fileStat = { mtime: 0, size: 0 };
  try {
    const s = await stat(path.join(vault, ...pdfPath.split('/')));
    fileStat = { mtime: Math.trunc(s.mtimeMs), size: s.size };
  } catch {}
  const references = Array.isArray(cache.references) ? cache.references.filter((ref) => ref?.title).map(refData) : [];
  const timestamp = resolution?.resolvedAt ? new Date(resolution.resolvedAt).toISOString() : nowIso();
  const legacyBibliography = {
    method: 'legacy-semantic-scholar-cache',
    numbered: false,
    indexed_at: timestamp,
    total: references.length,
    resolved: references.filter((r) => r.resolved.status === 'resolved').length,
    references,
  };
  const keepPreviousBibliography = previous?.bibliography?.numbered || (previous?.bibliography?.total ?? 0) > legacyBibliography.total;
  const manifest = {
    schema_version: SCHEMA_VERSION,
    record_id: recordId,
    previous_record_ids: previous?.previous_record_ids ?? [],
    paper: {
      ...previous?.paper,
      ...pdata,
      identifiers: { ...(previous?.paper?.identifiers ?? {}), ...pdata.identifiers },
    },
    source: {
      pdf_files: [
        ...(previous?.source?.pdf_files ?? []).filter((f) => f.path !== pdfPath),
        { path: pdfPath, ...fileStat },
      ],
      created_at: previous?.source?.created_at ?? timestamp,
      updated_at: nowIso(),
    },
    bibliography: keepPreviousBibliography ? previous.bibliography : legacyBibliography,
  };
  manifests.set(recordId, manifest);
  index = buildIndex(manifests);
  if (!dryRun) await writeFile(path.join(papersDir, `${recordId}.json`), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  migrated += 1;
}

index = buildIndex(manifests);
if (!dryRun) await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');

console.log(`${dryRun ? '[dry-run] ' : ''}Migrated/updated ${migrated} local paper records; skipped ${skipped}.`);
console.log(`Resulting .scholar index contains ${Object.keys(index.papers).length} papers.`);
if (warnings.length) {
  console.log('\nWarnings:');
  for (const warning of warnings.slice(0, 25)) console.log(`- ${warning}`);
  if (warnings.length > 25) console.log(`- ... ${warnings.length - 25} more`);
}
console.log('\nImportant: legacy v0.2.x data did not persist PDF-native bibliography numbering. Migrated references are graph-only. Open/refresh each paper in Research Reader 3.0 to replace legacy graph data with the canonical PDF/structured bibliography when available.');
