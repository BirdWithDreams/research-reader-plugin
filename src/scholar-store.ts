import type { App, TFile } from 'obsidian';
import {
  SCHOLAR_INDEX_PATH,
  SCHOLAR_PAPERS_DIR,
  SCHOLAR_ROOT,
  SCHOLAR_SCHEMA_VERSION,
  type ScholarBibliography,
  type ScholarIndex,
  type ScholarPaperData,
  type ScholarPaperManifest,
  type ScholarPdfFile,
  type ScholarUpsertInput,
  normalizeScholarIdentifiers,
  normalizeScholarTitle,
} from './scholar-schema';

function nowIso(): string {
  return new Date().toISOString();
}

function appendLookup(map: Record<string, string[]>, key: string | undefined, recordId: string): void {
  if (!key) return;
  const existing = map[key] ?? [];
  if (!existing.includes(recordId)) map[key] = [...existing, recordId].sort();
}

function paperManifestPath(recordId: string): string {
  return `${SCHOLAR_PAPERS_DIR}/${recordId}.json`;
}

function newRecordId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined;
  if (cryptoApi?.randomUUID) return `rr_${cryptoApi.randomUUID().replace(/-/g, '')}`;
  const random = Math.random().toString(36).slice(2, 14);
  return `rr_${Date.now().toString(36)}${random}`;
}

function mergeAuthors<T extends { name: string }>(preferred: T[] = [], fallback: T[] = []): T[] {
  const source = preferred.length ? preferred : fallback;
  const seen = new Set<string>();
  return source.filter((author) => {
    const key = author.name.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergePaperData(preferred: ScholarPaperData, fallback?: ScholarPaperData): ScholarPaperData {
  if (!fallback) {
    return { ...preferred, identifiers: normalizeScholarIdentifiers(preferred.identifiers) };
  }
  return {
    title: preferred.title || fallback.title,
    authors: mergeAuthors(preferred.authors, fallback.authors),
    year: preferred.year ?? fallback.year,
    venue: preferred.venue || fallback.venue,
    abstract: preferred.abstract || fallback.abstract,
    identifiers: normalizeScholarIdentifiers({ ...(fallback.identifiers ?? {}), ...(preferred.identifiers ?? {}) }),
    urls: {
      ...(fallback.urls ?? {}),
      ...(preferred.urls ?? {}),
    },
  };
}

function bibliographyQuality(bibliography: ScholarBibliography): number {
  if (!bibliography) return 0;
  const numberedBonus = bibliography.numbered ? 100000 : 0;
  return numberedBonus + bibliography.total * 10 + bibliography.resolved;
}

function bibliographyEquivalent(a: ScholarBibliography | undefined, b: ScholarBibliography | undefined): boolean {
  if (!a || !b) return a === b;
  const normalize = (value: ScholarBibliography) => ({
    ...value,
    indexed_at: '',
  });
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

function durableManifestPayload(manifest: ScholarPaperManifest) {
  return {
    paper: manifest.paper,
    pdf_files: manifest.source.pdf_files,
    bibliography: manifest.bibliography,
  };
}

function shouldReplaceBibliography(
  existing: ScholarBibliography | undefined,
  next: ScholarBibliography,
  fileChanged: boolean,
  explicitRefresh = false,
): boolean {
  if (!existing || !existing.references.length) return true;
  if (!next.references.length) return false;
  if (explicitRefresh) return true;
  if (next.numbered && !existing.numbered) return true;
  if (!next.numbered && existing.numbered) return false;
  if (fileChanged) return true;

  // Protect durable data from transient parser/API regressions. A refresh of the same PDF
  // must not silently replace a mostly complete bibliography with a much smaller one.
  if (existing.numbered && next.numbered && next.total < Math.max(3, Math.floor(existing.total * 0.8))) {
    return false;
  }
  return bibliographyQuality(next) >= bibliographyQuality(existing);
}

function mergePdfFiles(existing: ScholarPdfFile[] = [], current?: ScholarPdfFile): ScholarPdfFile[] {
  const byPath = new Map(existing.map((file) => [file.path, file]));
  if (current) byPath.set(current.path, current);
  return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
}

function mergeManifests(primary: ScholarPaperManifest, secondary: ScholarPaperManifest): ScholarPaperManifest {
  const chooseSecondaryBibliography = bibliographyQuality(secondary.bibliography) > bibliographyQuality(primary.bibliography);
  return {
    ...primary,
    previous_record_ids: Array.from(new Set([
      ...(primary.previous_record_ids ?? []),
      secondary.record_id,
      ...(secondary.previous_record_ids ?? []),
    ])).filter((id) => id && id !== primary.record_id).sort(),
    paper: mergePaperData(primary.paper, secondary.paper),
    source: {
      pdf_files: mergePdfFiles([...primary.source.pdf_files, ...secondary.source.pdf_files]),
      created_at: [primary.source.created_at, secondary.source.created_at].filter(Boolean).sort()[0] ?? nowIso(),
      updated_at: [primary.source.updated_at, secondary.source.updated_at].filter(Boolean).sort().at(-1) ?? nowIso(),
    },
    bibliography: chooseSecondaryBibliography ? secondary.bibliography : primary.bibliography,
  };
}

type ScholarIdentifierKind = 'doi' | 'arxiv' | 'semantic_scholar';

interface IdentifierBinding {
  kind: ScholarIdentifierKind;
  value: string;
  record_id: string;
}

function identifierBindings(index: ScholarIndex, paper: ScholarPaperData): IdentifierBinding[] {
  const ids = normalizeScholarIdentifiers(paper.identifiers);
  const bindings: IdentifierBinding[] = [];
  if (ids.doi && index.lookup.doi[ids.doi]) bindings.push({ kind: 'doi', value: ids.doi, record_id: index.lookup.doi[ids.doi] });
  if (ids.arxiv && index.lookup.arxiv[ids.arxiv]) bindings.push({ kind: 'arxiv', value: ids.arxiv, record_id: index.lookup.arxiv[ids.arxiv] });
  if (ids.semantic_scholar && index.lookup.semantic_scholar[ids.semantic_scholar]) {
    bindings.push({ kind: 'semantic_scholar', value: ids.semantic_scholar, record_id: index.lookup.semantic_scholar[ids.semantic_scholar] });
  }
  return bindings;
}

function identifiersConflict(a: ScholarPaperData, b: ScholarPaperData): boolean {
  const A = normalizeScholarIdentifiers(a.identifiers);
  const B = normalizeScholarIdentifiers(b.identifiers);
  for (const key of ['doi', 'arxiv', 'semantic_scholar'] as const) {
    if (A[key] && B[key] && A[key] !== B[key]) return true;
  }
  return false;
}

function safeTitleMerge(a: ScholarPaperData, b: ScholarPaperData): boolean {
  if (identifiersConflict(a, b)) return false;
  if (normalizeScholarTitle(a.title) !== normalizeScholarTitle(b.title)) return false;
  if (a.year != null && b.year != null && a.year !== b.year) return false;
  return true;
}

function safeVersionBridge(a: ScholarPaperData, b: ScholarPaperData, incoming: ScholarPaperData): boolean {
  const title = normalizeScholarTitle(incoming.title);
  if (!title || normalizeScholarTitle(a.title) !== title || normalizeScholarTitle(b.title) !== title) return false;

  const aAuthor = firstAuthorKey(a);
  const bAuthor = firstAuthorKey(b);
  const incomingAuthor = firstAuthorKey(incoming);
  const authors = [aAuthor, bAuthor, incomingAuthor].filter(Boolean);
  if (authors.length >= 2 && new Set(authors).size !== 1) return false;

  const years = [a.year, b.year, incoming.year].filter((year): year is number => year != null);
  if (years.length >= 2 && Math.max(...years) - Math.min(...years) > 2) return false;

  // Different DOI or arXiv identifiers normally describe different scholarly works/versions
  // and must not be collapsed. Semantic Scholar may assign separate graph IDs to a preprint
  // and its publication, so an S2-only conflict is not by itself a blocker when DOI/arXiv
  // bridge evidence and bibliographic identity agree.
  const A = normalizeScholarIdentifiers(a.identifiers);
  const B = normalizeScholarIdentifiers(b.identifiers);
  if (A.doi && B.doi && A.doi !== B.doi) return false;
  if (A.arxiv && B.arxiv && A.arxiv !== B.arxiv) return false;
  return true;
}

function firstAuthorKey(paper: ScholarPaperData): string {
  const name = paper.authors?.[0]?.name ?? '';
  const parts = normalizeScholarTitle(name).split(' ').filter(Boolean);
  return parts.at(-1) ?? '';
}

function titleFallbackCandidate(index: ScholarIndex, paper: ScholarPaperData, records: Map<string, ScholarPaperManifest>): string | null {
  const titleKey = normalizeScholarTitle(paper.title);
  if (!titleKey) return null;
  const candidates = index.lookup.title[titleKey] ?? [];
  if (candidates.length !== 1) return null;
  const entry = index.papers[candidates[0]];
  if (!entry) return null;
  if (paper.year != null && entry.year != null && paper.year !== entry.year) return null;
  const incoming = normalizeScholarIdentifiers(paper.identifiers);
  const existing = normalizeScholarIdentifiers(entry.identifiers);
  for (const key of ['doi', 'arxiv', 'semantic_scholar'] as const) {
    if (incoming[key] && existing[key] && incoming[key] !== existing[key]) return null;
  }
  const existingManifest = records.get(candidates[0]);
  const incomingAuthor = firstAuthorKey(paper);
  const existingAuthor = existingManifest ? firstAuthorKey(existingManifest.paper) : '';
  if (incomingAuthor && existingAuthor && incomingAuthor !== existingAuthor) return null;
  return candidates[0];
}

export class ScholarStore {
  private records = new Map<string, ScholarPaperManifest>();
  private index: ScholarIndex = this.emptyIndex();
  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly app: App) {}

  private emptyIndex(): ScholarIndex {
    return {
      schema_version: SCHOLAR_SCHEMA_VERSION,
      generated_at: nowIso(),
      papers: {},
      record_aliases: {},
      lookup: { doi: {}, arxiv: {}, semantic_scholar: {}, pdf_path: {}, title: {} },
      reference_lookup: { doi: {}, arxiv: {}, semantic_scholar: {} },
    };
  }

  private async ensureDir(path: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(path))) await adapter.mkdir(path);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.ensureDir(SCHOLAR_ROOT);
    await this.ensureDir(SCHOLAR_PAPERS_DIR);
    await this.reloadManifests();
    await this.rebuildIndex();
    this.initialized = true;
  }

  async reloadManifests(): Promise<void> {
    const adapter = this.app.vault.adapter;
    this.records.clear();
    const listing = await adapter.list(SCHOLAR_PAPERS_DIR);
    for (const path of listing.files.filter((file: string) => file.endsWith('.json'))) {
      try {
        const parsed = JSON.parse(await adapter.read(path)) as ScholarPaperManifest;
        if (parsed?.schema_version !== SCHOLAR_SCHEMA_VERSION || !parsed.record_id || !parsed.paper?.title) continue;
        parsed.previous_record_ids = Array.isArray(parsed.previous_record_ids) ? parsed.previous_record_ids : [];
        this.records.set(parsed.record_id, parsed);
      } catch (error) {
        console.warn(`Research Reader: ignoring invalid scholar manifest ${path}`, error);
      }
    }
  }

  private buildIndex(): ScholarIndex {
    const index = this.emptyIndex();
    const manifests = Array.from(this.records.values()).sort((a, b) => a.record_id.localeCompare(b.record_id));

    for (const manifest of manifests) {
      const ids = normalizeScholarIdentifiers(manifest.paper.identifiers);
      const titleKey = normalizeScholarTitle(manifest.paper.title);
      index.papers[manifest.record_id] = {
        data_file: `papers/${manifest.record_id}.json`,
        title: manifest.paper.title,
        ...(manifest.paper.year != null ? { year: manifest.paper.year } : {}),
        identifiers: ids,
        pdf_paths: manifest.source.pdf_files.map((file) => file.path),
        references: {
          total: manifest.bibliography.total,
          resolved: manifest.bibliography.resolved,
          numbered: manifest.bibliography.numbered,
        },
      };
      for (const previousId of manifest.previous_record_ids ?? []) {
        if (previousId && previousId !== manifest.record_id) index.record_aliases[previousId] = manifest.record_id;
      }

      if (ids.doi) index.lookup.doi[ids.doi] = manifest.record_id;
      if (ids.arxiv) index.lookup.arxiv[ids.arxiv] = manifest.record_id;
      if (ids.semantic_scholar) index.lookup.semantic_scholar[ids.semantic_scholar] = manifest.record_id;
      for (const pdf of manifest.source.pdf_files) index.lookup.pdf_path[pdf.path] = manifest.record_id;
      appendLookup(index.lookup.title, titleKey, manifest.record_id);

      for (const reference of manifest.bibliography.references) {
        const rawIds = normalizeScholarIdentifiers(reference.raw.identifiers ?? {});
        const resolvedIds = normalizeScholarIdentifiers(reference.resolved.identifiers ?? {});
        // Exact identifiers printed in the source bibliography outrank external enrichment.
        // If a resolver disagrees with a source DOI/arXiv ID, never let it overwrite the
        // source-grounded identifier in the reverse lookup index.
        const refDoi = rawIds.doi || resolvedIds.doi;
        const refArxiv = rawIds.arxiv || resolvedIds.arxiv;
        const refS2 = resolvedIds.semantic_scholar;
        appendLookup(index.reference_lookup.doi, refDoi, manifest.record_id);
        appendLookup(index.reference_lookup.arxiv, refArxiv, manifest.record_id);
        appendLookup(index.reference_lookup.semantic_scholar, refS2, manifest.record_id);
      }
    }
    index.generated_at = nowIso();
    return index;
  }

  async rebuildIndex(): Promise<ScholarIndex> {
    const next = this.buildIndex();
    try {
      if (await this.app.vault.adapter.exists(SCHOLAR_INDEX_PATH)) {
        const existing = JSON.parse(await this.app.vault.adapter.read(SCHOLAR_INDEX_PATH)) as ScholarIndex;
        const comparable = (value: ScholarIndex) => JSON.stringify({ ...value, generated_at: '' });
        if (existing?.schema_version === SCHOLAR_SCHEMA_VERSION && comparable(existing) === comparable(next)) {
          this.index = { ...next, generated_at: existing.generated_at || next.generated_at };
          return this.index;
        }
      }
    } catch (_) {
      // Invalid/missing index is disposable; rewrite it from authoritative manifests.
    }
    this.index = next;
    await this.app.vault.adapter.write(SCHOLAR_INDEX_PATH, `${JSON.stringify(this.index, null, 2)}\n`);
    return this.index;
  }

  getIndex(): ScholarIndex {
    return this.index;
  }

  private async saveManifest(manifest: ScholarPaperManifest): Promise<void> {
    await this.app.vault.adapter.write(paperManifestPath(manifest.record_id), `${JSON.stringify(manifest, null, 2)}\n`);
    this.records.set(manifest.record_id, manifest);
  }

  private async removeManifest(recordId: string): Promise<void> {
    const path = paperManifestPath(recordId);
    if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
    this.records.delete(recordId);
  }

  private currentPdfChanged(existing: ScholarPaperManifest | undefined, file: ScholarPdfFile): boolean {
    const previous = existing?.source.pdf_files.find((pdf) => pdf.path === file.path);
    return !!previous && (previous.mtime !== file.mtime || previous.size !== file.size);
  }

  async upsert(input: ScholarUpsertInput): Promise<ScholarPaperManifest> {
    await this.initialize();
    let output!: ScholarPaperManifest;
    this.writeQueue = this.writeQueue.then(async () => {
      // Exact scholarly identifiers are stronger than historical PDF-path bindings.
      // A stale path binding must never merge two different papers merely because an older
      // resolver version attached the wrong record to this filename.
      this.index = this.buildIndex();
      const bindings = identifierBindings(this.index, input.paper);
      const pathCandidate = this.index.lookup.pdf_path[input.file.path];
      let recordId = bindings[0]?.record_id; // DOI -> arXiv -> Semantic Scholar priority.
      const mergeCandidates = new Set<string>();
      let effectivePaper = input.paper;
      let detachPathFrom: string | null = null;

      if (recordId) {
        const anchor = this.records.get(recordId);
        const effectiveIds = normalizeScholarIdentifiers(input.paper.identifiers);
        for (const binding of bindings.slice(1)) {
          if (binding.record_id === recordId) continue;
          const other = this.records.get(binding.record_id);
          if (anchor && other && safeVersionBridge(anchor.paper, other.paper, input.paper)) {
            mergeCandidates.add(binding.record_id);
          } else {
            // Conflicting exact IDs from different known records are a resolver inconsistency,
            // not evidence that the records should be merged. Keep the anchor identity and omit
            // the conflicting incoming identifier from durable state until a later resolution
            // can bridge the records safely.
            delete effectiveIds[binding.kind];
          }
        }
        effectivePaper = { ...input.paper, identifiers: effectiveIds };
      }

      if (recordId) {
        if (pathCandidate && pathCandidate !== recordId) {
          const pathManifest = this.records.get(pathCandidate);
          if (pathManifest && safeTitleMerge(pathManifest.paper, effectivePaper)) mergeCandidates.add(pathCandidate);
          else detachPathFrom = pathCandidate;
        }
      } else if (pathCandidate) {
        const pathManifest = this.records.get(pathCandidate);
        if (pathManifest && !identifiersConflict(pathManifest.paper, effectivePaper)) recordId = pathCandidate;
        else detachPathFrom = pathCandidate;
      }

      if (!recordId) {
        const titleCandidate = titleFallbackCandidate(this.index, effectivePaper, this.records);
        if (titleCandidate) recordId = titleCandidate;
      }
      if (!recordId) recordId = newRecordId();

      let existing = this.records.get(recordId);
      const extraCandidates = Array.from(mergeCandidates).filter((id) => id !== recordId);
      for (const duplicateId of extraCandidates) {
        const duplicate = this.records.get(duplicateId);
        if (!duplicate) continue;
        existing = existing ? mergeManifests(existing, duplicate) : duplicate;
      }

      const timestamp = nowIso();
      const normalizedPaper = mergePaperData(effectivePaper, existing?.paper);
      const fileChanged = this.currentPdfChanged(existing, input.file);
      let bibliography = shouldReplaceBibliography(existing?.bibliography, input.bibliography, fileChanged, input.replaceBibliography)
        ? input.bibliography
        : existing!.bibliography;
      if (existing?.bibliography && bibliographyEquivalent(existing.bibliography, bibliography)) {
        bibliography = existing.bibliography;
      }

      const candidate: ScholarPaperManifest = {
        schema_version: SCHOLAR_SCHEMA_VERSION,
        record_id: recordId,
        previous_record_ids: existing?.previous_record_ids ?? [],
        paper: normalizedPaper,
        source: {
          pdf_files: mergePdfFiles(existing?.source.pdf_files ?? [], input.file),
          created_at: existing?.source.created_at ?? timestamp,
          updated_at: existing?.source.updated_at ?? timestamp,
        },
        bibliography,
      };
      const substantiveChange = !existing || JSON.stringify(durableManifestPayload(existing)) !== JSON.stringify(durableManifestPayload(candidate));
      if (substantiveChange) candidate.source.updated_at = timestamp;
      output = candidate;

      if (substantiveChange || extraCandidates.length) await this.saveManifest(output);
      // Only remove exact-identity/safe-title duplicates after the canonical manifest is written.
      for (const duplicateId of extraCandidates) await this.removeManifest(duplicateId);
      if (detachPathFrom && detachPathFrom !== recordId) {
        const stale = this.records.get(detachPathFrom);
        if (stale) {
          const before = stale.source.pdf_files.length;
          stale.source.pdf_files = stale.source.pdf_files.filter((pdf) => pdf.path !== input.file.path);
          if (stale.source.pdf_files.length !== before) {
            stale.source.updated_at = timestamp;
            await this.saveManifest(stale);
          }
        }
      }
      if (substantiveChange || extraCandidates.length || detachPathFrom) await this.rebuildIndex();
    });
    await this.writeQueue;
    return output;
  }

  async updatePdfPath(oldPath: string, file: TFile): Promise<void> {
    await this.initialize();
    this.writeQueue = this.writeQueue.then(async () => {
      const recordId = this.index.lookup.pdf_path[oldPath];
      if (!recordId) return;
      const manifest = this.records.get(recordId);
      if (!manifest) return;
      manifest.source.pdf_files = mergePdfFiles(
        manifest.source.pdf_files.filter((pdf) => pdf.path !== oldPath),
        { path: file.path, mtime: file.stat.mtime, size: file.stat.size },
      );
      manifest.source.updated_at = nowIso();
      await this.saveManifest(manifest);
      await this.rebuildIndex();
    });
    await this.writeQueue;
  }

  async removePdfPath(path: string): Promise<void> {
    await this.initialize();
    this.writeQueue = this.writeQueue.then(async () => {
      const recordId = this.index.lookup.pdf_path[path];
      if (!recordId) return;
      const manifest = this.records.get(recordId);
      if (!manifest) return;
      manifest.source.pdf_files = manifest.source.pdf_files.filter((pdf) => pdf.path !== path);
      manifest.source.updated_at = nowIso();
      await this.saveManifest(manifest);
      await this.rebuildIndex();
    });
    await this.writeQueue;
  }
}
