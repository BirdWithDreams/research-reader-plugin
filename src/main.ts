// @ts-nocheck
import {
  App,
  ItemView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  loadPdfJs,
  normalizePath,
  requestUrl,
} from 'obsidian';
import { ScholarStore } from './scholar-store';
import {
  type ScholarBibliography,
  type ScholarBibliographyMethod,
  type ScholarPaperData,
  type ScholarReference,
  type ScholarResolutionStatus,
  canonicalScholarArxiv,
  canonicalScholarDoi,
} from './scholar-schema';
import {
  abstractFromInvertedIndex,
  arxivFilenameHint,
  collectJsonLdAbstractCandidates,
  extractVersionedArxivId,
  identityTitleSimilarity,
  inferPdfTitleFromFirstPage,
  isValidReferenceTitle,
  matchBibliographyDestination,
  maximumWeightAssignment,
  migrateAutomaticFileResolutions,
  paperIdentityCompatible,
  parseCitationNumbers,
  reconstructPdfBibliography,
  scholarlyIdentifierMatches,
  type BibliographyMarkerLocation,
  type PdfTextPageSnapshot,
} from './reference-core';

const VIEW_TYPE = 'research-reader-view';
const PLUGIN_VERSION = '3.1.2';
const IDENTITY_RESOLVER_VERSION = 3;

interface ResearchReaderSettings {
  semanticScholarApiKey: string;
  unpaywallEmail: string;
  inboxFolder: string;
  libraryFolder: string;
  paperCardsFolder: string;
  cacheHours: number;
  autoRefreshOnPdfOpen: boolean;
  autoIndexNewPdfs: boolean;
  citationHoverEnabled: boolean;
  citationClickEnabled: boolean;
  citationHoverDelayMs: number;
}

interface Author {
  authorId?: string;
  name: string;
}

interface ExternalIds {
  DOI?: string;
  ArXiv?: string;
  CorpusId?: number | string;
  [key: string]: unknown;
}

interface OpenAccessPdf {
  url?: string;
  status?: string;
}

interface PaperRecord {
  paperId?: string;
  title: string;
  authors: Author[];
  year?: number;
  venue?: string;
  abstract?: string;
  externalIds?: ExternalIds;
  url?: string;
  openAccessPdf?: OpenAccessPdf | null;
  citationCount?: number;
  referenceCount?: number;
  source?: 'semantic-scholar' | 'arxiv' | 'crossref' | 'dblp' | 'opencitations' | 'openalex';
}

interface ReferenceRecord extends PaperRecord {
  vaultMatch?: VaultMatch;
  referenceNumber?: number;
  graphPosition?: number;
  rawCitation?: string;
  pdfReference?: boolean;
  matchConfidence?: number;
  contexts?: string[];
  intents?: string[];
  isInfluential?: boolean;
  bibliographyMarker?: BibliographyMarkerLocation;
}

interface PdfBibliographyEntry {
  referenceNumber: number;
  rawCitation: string;
  titleGuess?: string;
  doi?: string;
  arxiv?: string;
  year?: number;
  marker?: BibliographyMarkerLocation;
}

interface PdfBibliographyResult {
  entries: PdfBibliographyEntry[];
  source: 'pdfjs' | 'rendered-dom' | 'arxiv-html' | 'ar5iv';
}

interface PdfLocalSnapshot {
  filePath: string;
  mtime: number;
  size: number;
  title: string | null;
  firstPageText: string;
  doi?: string;
  arxiv?: string;
  bibliography: PdfBibliographyResult | null;
}

interface VaultMatch {
  inVault: boolean;
  paperCard?: TFile;
  pdf?: TFile;
  reason?: string;
}

interface CacheEntry {
  fetchedAt: number;
  paper: PaperRecord;
  references: PaperRecord[];
  referenceError?: string;
}

interface PluginData {
  settings: ResearchReaderSettings;
  cache: Record<string, CacheEntry>;
  fileResolutions: Record<string, { paperId?: string; query?: string; resolvedAt: number; manual?: boolean }>;
  identityResolverVersion?: number;
}

const DEFAULT_SETTINGS: ResearchReaderSettings = {
  semanticScholarApiKey: '',
  unpaywallEmail: '',
  inboxFolder: '01_Inbox/Papers',
  libraryFolder: '_library/Papers',
  paperCardsFolder: '02_Paper_Cards',
  cacheHours: 168,
  autoRefreshOnPdfOpen: true,
  autoIndexNewPdfs: true,
  citationHoverEnabled: true,
  citationClickEnabled: true,
  citationHoverDelayMs: 300,
};

const S2_FIELDS = [
  'title',
  'authors',
  'year',
  'venue',
  'abstract',
  'externalIds',
  'url',
  'openAccessPdf',
  'citationCount',
  'referenceCount',
].join(',');

const S2_REFERENCE_FIELDS = [
  'title',
  'authors',
  'year',
  'venue',
  'abstract',
  'externalIds',
  'url',
  'openAccessPdf',
  'citationCount',
  'contexts',
  'intents',
  'isInfluential',
].join(',');

function normalizeText(text: string | undefined | null): string {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokenize(text: string): Set<string> {
  return new Set(normalizeText(text).split(' ').filter((x) => x.length > 2));
}

function titleSimilarity(a: string, b: string): number {
  const A = tokenize(a);
  const B = tokenize(b);
  if (!A.size || !B.size) return 0;
  let intersection = 0;
  for (const token of A) if (B.has(token)) intersection += 1;
  return intersection / Math.max(A.size, B.size);
}

function cleanTitleFromFilename(basename: string): string {
  let text = basename;
  text = text.replace(/\b(?:arxiv[-_ ]?)?\d{4}\.\d{4,5}(?:v\d+)?\b/gi, ' ');
  text = text.replace(/^[a-zA-ZÀ-ÿ'`-]+[-_ ]+(?:19|20)\d{2}[-_ ]+/, '');
  text = text.replace(/\b(?:19|20)\d{2}\b/g, ' ');
  text = text.replace(/[_-]+/g, ' ');
  text = text.replace(/\b(?:paper|article|download|main|final|camera ready|preprint)\b/gi, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

function extractArxivId(text: string): string | null {
  return extractVersionedArxivId(text)?.replace(/v\d+$/i, '') ?? null;
}

function usefulTitleQuery(text: string): boolean {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length < 12) return false;
  const words = normalized.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{2,}/g) ?? [];
  return words.length >= 3;
}

function extractDoi(text: string): string | null {
  // Citations often contain literal percentages (for example, accuracy values).
  // A malformed URI escape in one bibliography entry must not invalidate the
  // complete PDF snapshot and erase otherwise exact first-page identifiers.
  let decoded = text;
  try { decoded = decodeURIComponent(text); } catch (_) {}
  const match = decoded.match(/10\.\d{4,9}\/[A-Z0-9._;()/:+-]+/i);
  return match ? match[0].replace(/[.,;)]$/, '') : null;
}

function shortAuthors(authors: Author[] = []): string {
  if (!authors.length) return 'Unknown authors';
  if (authors.length <= 3) return authors.map((a) => a.name).join(', ');
  return `${authors.slice(0, 3).map((a) => a.name).join(', ')} et al.`;
}

function canonicalDoi(doi?: string): string {
  return (doi ?? '').trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
}

function canonicalArxiv(id?: string): string {
  return (id ?? '').trim().toLowerCase().replace(/^arxiv:/, '').replace(/v\d+$/, '');
}

function paperMatchesRequestedIdentifier(paper: PaperRecord | null | undefined, request: string): boolean {
  return scholarlyIdentifierMatches(request, paper ? {
    paperId: paper.paperId,
    doi: String(paper.externalIds?.DOI ?? ''),
    arxiv: String(paper.externalIds?.ArXiv ?? ''),
  } : null);
}

function paperAgreesWithPdfTitle(paper: PaperRecord | null | undefined, pdfTitle: string | null | undefined, threshold = 0.72): boolean {
  return !pdfTitle || !usefulTitleQuery(pdfTitle) || !!paper?.title && identityTitleSimilarity(pdfTitle, paper.title) >= threshold;
}

function safeFilenamePart(text: string, maxLength = 90): string {
  const result = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, maxLength);
  return result || 'paper';
}

function isPdfBytes(buffer: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 5) return false;
  const bytes = new Uint8Array(buffer.slice(0, 5));
  return String.fromCharCode(...bytes) === '%PDF-';
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c] ?? c));
}


function decodeHtmlText(text: string): string {
  if (!text) return '';
  const doc = new DOMParser().parseFromString(`<body>${text}</body>`, 'text/html');
  return (doc.body.textContent ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*abstract\s*[:.—-]?\s*/i, '')
    .trim();
}

function usableAbstract(text: string | undefined | null): string | undefined {
  const cleaned = decodeHtmlText(text ?? '');
  if (cleaned.length < 70) return undefined;
  const lower = cleaned.toLowerCase();
  const obviousBoilerplate = [
    'javascript is disabled',
    'enable javascript',
    'access denied',
    'checking your browser',
    'document is available',
    'cookie policy',
  ];
  if (obviousBoilerplate.some((needle) => lower.includes(needle))) return undefined;
  return cleaned;
}

function mergePaperRecords<T extends PaperRecord>(base: T, extra: PaperRecord | null | undefined): T {
  if (!extra) return base;
  return {
    ...base,
    paperId: base.paperId ?? extra.paperId,
    title: base.title || extra.title,
    authors: base.authors?.length ? base.authors : extra.authors,
    year: base.year ?? extra.year,
    venue: base.venue || extra.venue,
    abstract: usableAbstract(base.abstract) ?? usableAbstract(extra.abstract),
    externalIds: { ...(extra.externalIds ?? {}), ...(base.externalIds ?? {}) },
    url: base.url || extra.url,
    openAccessPdf: base.openAccessPdf ?? extra.openAccessPdf,
    citationCount: base.citationCount ?? extra.citationCount,
    referenceCount: base.referenceCount ?? extra.referenceCount,
    source: base.source ?? extra.source,
  } as T;
}

function renderPublicationMeta(container: HTMLElement, paper: PaperRecord, context: 'reference' | 'citation') {
  const authors = container.createDiv({ cls: `research-reader-authors research-reader-${context}-authors` });
  authors.setText(shortAuthors(paper.authors));

  const publication = container.createDiv({ cls: `research-reader-publication research-reader-${context}-publication` });
  if (paper.year != null) {
    publication.createSpan({ text: String(paper.year), cls: 'research-reader-publication-year' });
  }
  if (paper.venue) {
    publication.createSpan({ text: paper.venue, cls: 'research-reader-publication-venue' });
  }
}

async function copyIdentifier(value: string, el: HTMLElement, normalText: string) {
  try {
    await navigator.clipboard.writeText(value);
    el.addClass('is-copied');
    el.setText('Copied');
    window.setTimeout(() => {
      if (!el.isConnected) return;
      el.removeClass('is-copied');
      el.setText(normalText);
    }, 900);
  } catch (_) {
    new Notice(`Research Reader: could not copy ${value}`);
  }
}

function renderCopyIdentifier(container: HTMLElement, text: string, value: string, cls: string, title: string) {
  const el = container.createEl('button', { text, cls: `${cls} research-reader-copy-id`, attr: { title, 'aria-label': title } });
  el.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void copyIdentifier(value, el, text);
  });
  return el;
}

function renderSourceStats(container: HTMLElement, paper: PaperRecord) {
  const row = container.createDiv({ cls: 'research-reader-source-stats' });
  if (paper.externalIds?.ArXiv) {
    const value = String(paper.externalIds.ArXiv);
    renderCopyIdentifier(row, `arXiv:${value}`, value, 'research-reader-source-label is-arxiv', 'Copy arXiv ID');
  }
  if (paper.externalIds?.DOI) {
    const value = String(paper.externalIds.DOI);
    renderCopyIdentifier(row, 'DOI', value, 'research-reader-source-label is-doi', `Copy DOI: ${value}`);
  }
  if (paper.citationCount != null) {
    row.createSpan({
      text: `${paper.citationCount.toLocaleString()} citations`,
      cls: 'research-reader-citation-count is-citations',
    });
  }
  if ((paper as any).vaultMatch?.inVault) {
    row.createSpan({ text: 'In vault', cls: 'research-reader-vault-state is-vault' });
  }
}


function toScholarAuthors(authors: Author[] = []) {
  return authors
    .filter((author) => !!author?.name?.trim())
    .map((author) => ({
      name: author.name.trim(),
      ...(author.authorId ? { semantic_scholar_id: String(author.authorId) } : {}),
    }));
}

function toScholarIdentifiers(paper: PaperRecord) {
  const doi = canonicalScholarDoi(String(paper.externalIds?.DOI ?? ''));
  const arxiv = canonicalScholarArxiv(String(paper.externalIds?.ArXiv ?? ''));
  const semanticScholar = String(paper.paperId ?? '').trim();
  return {
    ...(doi ? { doi } : {}),
    ...(arxiv ? { arxiv } : {}),
    ...(semanticScholar ? { semantic_scholar: semanticScholar } : {}),
  };
}

function toScholarPaperData(paper: PaperRecord): ScholarPaperData {
  const abstract = usableAbstract(paper.abstract);
  return {
    title: paper.title || 'Untitled paper',
    authors: toScholarAuthors(paper.authors),
    ...(paper.year != null ? { year: paper.year } : {}),
    ...(paper.venue ? { venue: paper.venue } : {}),
    ...(abstract ? { abstract } : {}),
    identifiers: toScholarIdentifiers(paper),
    urls: {
      ...(paper.url ? { canonical: paper.url } : {}),
      ...(paper.openAccessPdf?.url ? { pdf: paper.openAccessPdf.url } : {}),
    },
  };
}

function scholarReferenceStatus(reference: ReferenceRecord): ScholarResolutionStatus {
  const title = reference.title?.trim() ?? '';
  const placeholder = /^Reference\s+\d+$/i.test(title);
  const ids = toScholarIdentifiers(reference);
  const hasId = !!(ids.doi || ids.arxiv || ids.semantic_scholar);
  const enriched = !!(reference.paperId || reference.source || reference.matchConfidence);
  if (!placeholder && enriched && (hasId || reference.authors?.length || reference.venue)) return 'resolved';
  if (!placeholder && (hasId || reference.authors?.length || title)) return 'partial';
  return 'unresolved';
}

function toScholarReference(reference: ReferenceRecord): ScholarReference {
  const rawCitation = reference.rawCitation?.trim() || undefined;
  const rawTitle = rawCitation ? citationTitleGuess(rawCitation) : undefined;
  const rawAuthors = rawCitation ? citationAuthorsGuess(rawCitation, rawTitle) : [];
  const rawDoi = rawCitation ? extractDoi(rawCitation) ?? undefined : undefined;
  const rawArxiv = rawCitation ? extractArxivId(rawCitation) ?? undefined : undefined;
  const rawYear = rawCitation ? citationYear(rawCitation) : undefined;
  const resolvedPaper = toScholarPaperData(reference);
  const placeholderTitle = /^Reference\s+\d+$/i.test(resolvedPaper.title);
  const method = reference.matchConfidence != null
    ? 'pdf-bibliography-to-semantic-scholar'
    : reference.source ?? (reference.pdfReference ? 'pdf-bibliography' : 'semantic-scholar-graph');

  return {
    ...(reference.referenceNumber != null ? { number: reference.referenceNumber } : {}),
    ...(rawCitation ? { raw_citation: rawCitation } : {}),
    raw: {
      ...(rawTitle ? { title: rawTitle } : {}),
      ...(rawAuthors.length ? { authors: toScholarAuthors(rawAuthors) } : {}),
      ...(rawYear != null ? { year: rawYear } : {}),
      identifiers: {
        ...(rawDoi ? { doi: canonicalScholarDoi(rawDoi) } : {}),
        ...(rawArxiv ? { arxiv: canonicalScholarArxiv(rawArxiv) } : {}),
      },
    },
    resolved: {
      status: scholarReferenceStatus(reference),
      method,
      ...(!placeholderTitle ? { title: resolvedPaper.title } : {}),
      ...(resolvedPaper.authors.length ? { authors: resolvedPaper.authors } : {}),
      ...(resolvedPaper.year != null ? { year: resolvedPaper.year } : {}),
      ...(resolvedPaper.venue ? { venue: resolvedPaper.venue } : {}),
      ...(resolvedPaper.abstract ? { abstract: resolvedPaper.abstract } : {}),
      identifiers: resolvedPaper.identifiers,
      ...(resolvedPaper.urls ? { urls: resolvedPaper.urls } : {}),
    },
  };
}

function toScholarBibliography(
  references: ReferenceRecord[],
  method: ScholarBibliographyMethod,
): ScholarBibliography {
  const converted = references.map(toScholarReference);
  return {
    method,
    numbered: converted.some((reference) => reference.number != null),
    indexed_at: new Date().toISOString(),
    total: converted.length,
    resolved: converted.filter((reference) => reference.resolved.status === 'resolved').length,
    references: converted,
  };
}


function rectsIntersect(a: DOMRect, b: DOMRect, padding = 1): boolean {
  return !(
    a.right < b.left - padding ||
    a.left > b.right + padding ||
    a.bottom < b.top - padding ||
    a.top > b.bottom + padding
  );
}

function numericCitationFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const bracketed = parseCitationNumbers(text);
  if (bracketed.length === 1) return bracketed[0];
  const plain = text.trim().match(/^(\d{1,3})$/);
  if (plain) return Number(plain[1]);
  const bib = text.match(/(?:bib|ref(?:erence)?)[._:-]?(\d{1,3})/i);
  return bib ? Number(bib[1]) : null;
}

function contextSimilarity(a: string, b: string): number {
  const A = tokenize(a);
  const B = tokenize(b);
  if (!A.size || !B.size) return 0;
  let intersection = 0;
  for (const token of A) if (B.has(token)) intersection += 1;
  const containment = intersection / Math.min(A.size, B.size);
  const jaccard = intersection / (A.size + B.size - intersection);
  return 0.7 * containment + 0.3 * jaccard;
}

function destinationSimilarity(destination: string, paper: ReferenceRecord): number {
  const dest = normalizeText(destination.replace(/^#/, '').replace(/^cite[._:-]?/i, '').replace(/^bib[._:-]?/i, ''));
  if (!dest) return 0;
  const authorText = paper.authors.map((a) => a.name.split(/\s+/).at(-1) ?? a.name).join(' ');
  const paperText = `${paper.title} ${authorText} ${paper.year ?? ''}`;
  return titleSimilarity(dest, paperText);
}

function citationYear(text: string): number | undefined {
  const years = Array.from(text.matchAll(/\b(?:19|20)\d{2}\b/g)).map((m) => Number(m[0]));
  return years.length ? years[years.length - 1] : undefined;
}

function citationSentenceBoundaries(text: string): number[] {
  const positions: number[] = [];
  for (const match of text.matchAll(/\.\s+(?=[A-Z0-9“"'])/g)) {
    const dot = match.index ?? -1;
    if (dot < 0) continue;
    const before = text.slice(0, dot).match(/([A-Za-z][A-Za-z'’-]*)$/);
    const token = before?.[1] ?? '';
    // Initials such as "W." or "J." are not sentence boundaries in author lists.
    if (token.length === 1) continue;
    positions.push(dot + match[0].length);
  }
  return positions;
}

function citationTitleGuess(text: string): string | undefined {
  const cleaned = text
    .replace(/^\s*\[?\d{1,4}\]?\s*[.)]?\s*/, '')
    .replace(/[\u00ad\u200b]/g, '')
    .replace(/([A-Za-z])-\s+(?=[a-z])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;

  // Quoted titles are the most reliable form (IEEE/ACM and many conference styles).
  const quotedPatterns = [
    /[“"]([^”"]{8,300})[”"]/u,
    /[‘']([^’']{8,300})[’']/u,
  ];
  for (const pattern of quotedPatterns) {
    const match = cleaned.match(pattern);
    const candidate = match?.[1]?.replace(/\s+/g, ' ').trim();
    if (isValidReferenceTitle(candidate)) return candidate;
  }

  // Common style: Authors. Title. Venue ...  The author list itself contains initials,
  // therefore use the first sentence boundary whose suffix still looks like a title.
  const boundaries = citationSentenceBoundaries(cleaned);
  for (const start of boundaries) {
    const rest = cleaned.slice(start).trim();
    if (!rest) continue;
    const venueBoundary = rest.search(/(?:\.\s+|,\s+)(?=(?:In\s+)?(?:Proceedings|Proc\.|IEEE|ACM|International|European|Computer Vision|Pattern Recognition|Journal|Transactions|Conference|Workshop|Advances|NeurIPS|NIPS|ICML|CVPR|ECCV|ICLR|AAAI|arXiv)\b)/i);
    const candidate = (venueBoundary > 0 ? rest.slice(0, venueBoundary) : rest.split(/\.\s+(?=[A-Z])/)[0])
      .replace(/^[“"']|[”"']$/g, '')
      .replace(/[,.;:]$/, '')
      .trim();
    if (isValidReferenceTitle(candidate)) return candidate;
  }

  return undefined;
}

function citationAuthorsGuess(text: string, titleGuess?: string): Author[] {
  let cleaned = text
    .replace(/^\s*\[?\d{1,4}\]?\s*[.)]?\s*/, '')
    .replace(/[\u00ad\u200b]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];

  let prefix = '';
  if (titleGuess) {
    const idx = normalizeText(cleaned).indexOf(normalizeText(titleGuess));
    if (idx > 0) {
      // normalized indexes are not byte-compatible, so use a conservative sentence split below
      const firstBoundary = citationSentenceBoundaries(cleaned)[0];
      if (firstBoundary != null) prefix = cleaned.slice(0, firstBoundary).trim();
    }
  }
  if (!prefix) {
    const quoted = cleaned.search(/[“"']/);
    if (quoted > 0) prefix = cleaned.slice(0, quoted);
  }
  if (!prefix) {
    const firstBoundary = citationSentenceBoundaries(cleaned)[0];
    if (firstBoundary != null) prefix = cleaned.slice(0, firstBoundary).trim();
  }
  prefix = prefix.replace(/[.;:]$/, '').replace(/\s+(?:and|&)\s+/gi, ', ').trim();
  if (!prefix || prefix.length > 300) return [];

  const parts = prefix.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length || parts.length > 16) return [];
  return parts.map((name) => ({ name }));
}

function localReferenceRecord(entry: PdfBibliographyEntry): ReferenceRecord {
  return {
    title: entry.titleGuess || `Reference ${entry.referenceNumber}`,
    authors: citationAuthorsGuess(entry.rawCitation, entry.titleGuess),
    year: entry.year,
    externalIds: {
      ...(entry.doi ? { DOI: entry.doi } : {}),
      ...(entry.arxiv ? { ArXiv: entry.arxiv } : {}),
    },
    referenceNumber: entry.referenceNumber,
    rawCitation: entry.rawCitation,
    pdfReference: true,
    bibliographyMarker: entry.marker,
    source: undefined,
  };
}

function scoreBibliographyMatch(entry: PdfBibliographyEntry, paper: ReferenceRecord): number {
  const doi = canonicalDoi(entry.doi);
  const paperDoi = canonicalDoi(paper.externalIds?.DOI);
  if (doi && paperDoi && doi === paperDoi) return 100;
  if (doi && paperDoi && doi !== paperDoi) return 0;

  const arxiv = canonicalArxiv(entry.arxiv);
  const paperArxiv = canonicalArxiv(paper.externalIds?.ArXiv);
  if (arxiv && paperArxiv && arxiv === paperArxiv) return 100;
  if (arxiv && paperArxiv && arxiv !== paperArxiv) return 0;

  const raw = normalizeText(entry.rawCitation);
  const title = normalizeText(paper.title);
  if (!raw || !title) return 0;

  const titleScore = entry.titleGuess
    ? identityTitleSimilarity(entry.titleGuess, paper.title)
    : raw.includes(title) ? 0.96 : 0;
  if (titleScore < 0.78) return 0;

  const yearCompatible = !entry.year || !paper.year || Math.abs(entry.year - paper.year) <= 1;
  if (!yearCompatible) return 0;
  const surname = paper.authors?.[0]?.name?.split(/\s+/).at(-1);
  const authorConsistent = !!surname && raw.includes(normalizeText(surname));

  // Title alone must be almost exact. For ordinary fuzzy matches require both compatible
  // year and first-author evidence from the source citation.
  if (titleScore < 0.93 && !(entry.year && paper.year && authorConsistent)) return 0;
  return titleScore * 10 + (entry.year && paper.year ? 1 : 0) + (authorConsistent ? 1 : 0);
}

class ResolvePaperModal extends Modal {
  plugin: ResearchReaderPlugin;
  initialValue: string;

  constructor(app: App, plugin: ResearchReaderPlugin, initialValue: string) {
    super(app);
    this.plugin = plugin;
    this.initialValue = initialValue;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('research-reader-modal');
    contentEl.createEl('h3', { text: 'Resolve active PDF' });
    contentEl.createEl('p', {
      text: 'Enter a title, DOI, or arXiv ID. The plugin uses only free scholarly services.',
      cls: 'research-reader-muted',
    });

    const input = contentEl.createEl('input', {
      type: 'text',
      value: this.initialValue,
      placeholder: 'Paper title, DOI, or arXiv ID',
      cls: 'research-reader-resolve-input',
    });

    const actions = contentEl.createDiv({ cls: 'research-reader-modal-actions' });
    const cancel = actions.createEl('button', { text: 'Cancel' });
    const resolve = actions.createEl('button', { text: 'Resolve', cls: 'mod-cta' });

    const submit = async () => {
      const query = input.value.trim();
      if (!query) return;
      resolve.disabled = true;
      resolve.setText('Resolving…');
      try {
        await this.plugin.resolveActivePdfManually(query);
        this.close();
      } catch (error) {
        new Notice(`Research Reader: ${this.plugin.errorMessage(error)}`);
        resolve.disabled = false;
        resolve.setText('Resolve');
      }
    };

    resolve.addEventListener('click', () => void submit());
    cancel.addEventListener('click', () => this.close());
    input.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') void submit();
    });
    setTimeout(() => input.focus(), 30);
  }

  onClose() {
    this.contentEl.empty();
  }
}


class CitationPopover {
  plugin: ResearchReaderPlugin;
  el: HTMLDivElement | null = null;
  anchor: HTMLAnchorElement | null = null;
  closeTimer: number | null = null;
  pinned = false;
  private generation = 0;

  constructor(plugin: ResearchReaderPlugin) {
    this.plugin = plugin;
  }

  clearCloseTimer() {
    if (this.closeTimer != null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  }

  scheduleClose(delay = 260) {
    if (this.pinned) return;
    this.clearCloseTimer();
    this.closeTimer = window.setTimeout(() => this.close(), delay);
  }

  close(invalidate = true) {
    if (invalidate) this.generation += 1;
    this.clearCloseTimer();
    this.el?.remove();
    this.el = null;
    this.anchor = null;
    this.pinned = false;
  }

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  showLoading(anchor: HTMLAnchorElement, pinned = false): number {
    this.close(false);
    this.generation += 1;
    const generation = this.generation;
    this.pinned = pinned;
    this.anchor = anchor;
    const el = document.body.createDiv({ cls: `research-reader-citation-popover${pinned ? ' is-pinned' : ''}` });
    const loading = el.createDiv({ cls: 'research-reader-popover-loading-row' });
    loading.createDiv({ text: 'Resolving citation…', cls: 'research-reader-loading' });
    if (pinned) {
      const close = loading.createEl('button', { text: '×', title: 'Close citation card', cls: 'research-reader-popover-close' });
      close.addEventListener('click', () => this.close());
    }
    el.addEventListener('mouseenter', () => this.clearCloseTimer());
    el.addEventListener('mouseleave', () => this.scheduleClose());
    this.el = el;
    this.position(anchor);
    return generation;
  }

  position(anchor: HTMLAnchorElement) {
    if (!this.el) return;
    const rect = anchor.getBoundingClientRect();
    const margin = 10;
    const width = Math.min(480, Math.max(340, window.innerWidth - 24));
    this.el.style.width = `${width}px`;
    this.el.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    this.el.style.top = `${Math.min(window.innerHeight - 180, rect.bottom + margin)}px`;
    requestAnimationFrame(() => {
      if (!this.el) return;
      const popRect = this.el.getBoundingClientRect();
      if (popRect.bottom > window.innerHeight - 10) {
        const top = Math.max(10, rect.top - popRect.height - margin);
        this.el.style.top = `${top}px`;
      }
    });
  }

  renderReference(anchor: HTMLAnchorElement, paper: ReferenceRecord, detectedNumber?: number | null, pinned = this.pinned, generation?: number) {
    if (generation != null && !this.isCurrent(generation)) return;
    this.close(false);
    this.pinned = pinned;
    this.anchor = anchor;
    const el = document.body.createDiv({ cls: `research-reader-citation-popover${pinned ? ' is-pinned' : ''}` });
    el.addEventListener('mouseenter', () => this.clearCloseTimer());
    el.addEventListener('mouseleave', () => this.scheduleClose());

    const header = el.createDiv({ cls: 'research-reader-citation-header' });
    const number = detectedNumber ?? paper.referenceNumber;
    if (number != null) header.createSpan({ text: String(number), cls: 'research-reader-reference-number' });
    const headingText = header.createDiv({ cls: 'research-reader-citation-heading-text' });
    headingText.createEl('div', { text: paper.title || 'Unknown title', cls: 'research-reader-citation-title' });
    renderPublicationMeta(headingText, paper, 'citation');
    const close = header.createEl('button', { text: '×', title: 'Close citation card', cls: 'research-reader-popover-close' });
    close.addEventListener('click', () => this.close());

    renderSourceStats(headingText, paper);

    if (paper.abstract) {
      const abstract = el.createDiv({ cls: 'research-reader-citation-abstract' });
      abstract.createEl('strong', { text: 'Abstract' });
      abstract.createEl('p', { text: paper.abstract });
    } else {
      el.createDiv({ text: 'Abstract unavailable from the current free metadata sources.', cls: 'research-reader-empty-abstract' });
    }

    const actions = el.createDiv({ cls: 'research-reader-actions' });
    if (paper.vaultMatch?.paperCard) {
      const btn = actions.createEl('button', { text: 'Paper Card' });
      btn.addEventListener('click', () => void this.plugin.app.workspace.getLeaf(false).openFile(paper.vaultMatch!.paperCard!));
    }
    if (paper.vaultMatch?.pdf) {
      const btn = actions.createEl('button', { text: 'Open PDF' });
      btn.addEventListener('click', () => void this.plugin.app.workspace.getLeaf(false).openFile(paper.vaultMatch!.pdf!));
    }
    if (paper.url) {
      const btn = actions.createEl('button', { text: 'View' });
      btn.addEventListener('click', () => this.plugin.openExternal(paper.url!));
    }
    if (!paper.vaultMatch?.inVault) {
      const btn = actions.createEl('button', { text: 'Download', cls: 'mod-cta' });
      btn.addEventListener('click', async () => {
        const actionGeneration = this.generation;
        btn.disabled = true;
        btn.setText('Downloading…');
        try {
          const result = await this.plugin.downloadReference(paper);
          if (!this.isCurrent(actionGeneration)) return;
          if (result.file) {
            new Notice(`Downloaded to ${result.file.path}`);
            paper.vaultMatch = await this.plugin.findVaultMatch(paper);
            if (!this.isCurrent(actionGeneration)) return;
            this.renderReference(anchor, paper, detectedNumber, pinned, actionGeneration);
          } else if (result.openedUrl) {
            new Notice('Opened the available free-access page.');
            btn.disabled = false;
            btn.setText('Download');
          }
        } catch (error) {
          if (!this.isCurrent(actionGeneration)) return;
          new Notice(`Research Reader: ${this.plugin.errorMessage(error)}`);
          btn.disabled = false;
          btn.setText('Download');
        }
      });
    }

    const original = actions.createEl('button', { text: 'Go to bibliography', cls: 'research-reader-button-quiet' });
    original.addEventListener('click', () => {
      this.close();
      this.plugin.followOriginalPdfLink(anchor);
    });

    this.el = el;
    this.position(anchor);
  }

  renderUnresolved(anchor: HTMLAnchorElement, message: string, pinned = this.pinned, generation?: number) {
    if (generation != null && !this.isCurrent(generation)) return;
    this.close(false);
    this.pinned = pinned;
    this.anchor = anchor;
    const el = document.body.createDiv({ cls: `research-reader-citation-popover${pinned ? ' is-pinned' : ''}` });
    el.addEventListener('mouseenter', () => this.clearCloseTimer());
    el.addEventListener('mouseleave', () => this.scheduleClose());
    const unresolvedHeader = el.createDiv({ cls: 'research-reader-citation-header' });
    unresolvedHeader.createEl('strong', { text: 'Citation could not be resolved', cls: 'research-reader-citation-title' });
    const close = unresolvedHeader.createEl('button', { text: '×', title: 'Close citation card', cls: 'research-reader-popover-close' });
    close.addEventListener('click', () => this.close());
    el.createEl('p', { text: message, cls: 'research-reader-muted' });
    const actions = el.createDiv({ cls: 'research-reader-actions' });
    const original = actions.createEl('button', { text: 'Go to bibliography', cls: 'research-reader-button-quiet' });
    original.addEventListener('click', () => {
      this.close();
      this.plugin.followOriginalPdfLink(anchor);
    });
    this.el = el;
    this.position(anchor);
  }
}

class ResearchReaderView extends ItemView {
  plugin: ResearchReaderPlugin;
  currentFile: TFile | null = null;
  currentPaper: PaperRecord | null = null;
  references: ReferenceRecord[] = [];
  loading = false;
  error: string | null = null;
  referenceFilter = '';
  referenceError: string | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ResearchReaderPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Research Reader';
  }

  getIcon(): string {
    return 'book-open';
  }

  async onOpen() {
    this.currentFile = this.app.workspace.getActiveFile();
    await this.refresh(false);
  }

  async refresh(force = false) {
    const active = this.app.workspace.getActiveFile();
    if (active?.extension === 'pdf') this.currentFile = active;

    this.error = null;
    this.referenceError = null;
    if (!this.currentFile || this.currentFile.extension !== 'pdf') {
      this.currentPaper = null;
      this.references = [];
      this.render();
      return;
    }

    this.loading = true;
    this.render();
    try {
      const prepared = await this.plugin.prepareFileData(this.currentFile, force);
      this.currentPaper = prepared?.paper ?? null;
      this.references = prepared ? await this.plugin.attachVaultMatches(prepared.references) : [];
      this.referenceError = prepared?.warning ?? prepared?.referenceError ?? null;
    } catch (error) {
      this.currentPaper = null;
      this.references = [];
      this.error = this.plugin.errorMessage(error);
    } finally {
      this.loading = false;
      this.render();
    }
  }

  render() {
    const container = this.contentEl;
    container.empty();
    container.addClass('research-reader');

    const header = container.createDiv({ cls: 'research-reader-header' });
    const titleWrap = header.createDiv();
    titleWrap.createEl('div', { text: 'Research Reader', cls: 'research-reader-title' });
    titleWrap.createEl('div', { text: `Free-only scholarly companion · v${PLUGIN_VERSION}`, cls: 'research-reader-subtitle' });

    const refreshButton = header.createEl('button', { text: '↻', title: 'Refresh metadata' });
    refreshButton.addClass('research-reader-icon-button');
    refreshButton.disabled = this.loading;
    refreshButton.addEventListener('click', () => void this.refresh(true));

    const badge = container.createDiv({ cls: 'research-reader-free-badge' });
    badge.setText('FREE-ONLY · Semantic Scholar · arXiv · Crossref · OpenAlex · Unpaywall');

    if (!this.currentFile || this.currentFile.extension !== 'pdf') {
      const empty = container.createDiv({ cls: 'research-reader-empty' });
      empty.createEl('p', { text: 'Open a PDF to inspect its scholarly metadata and references.' });
      return;
    }

    container.createEl('div', {
      text: this.currentFile.path,
      cls: 'research-reader-file-path',
      title: this.currentFile.path,
    });

    if (this.loading) {
      container.createDiv({ text: 'Resolving paper and references…', cls: 'research-reader-loading' });
      return;
    }

    if (this.error) {
      const errorEl = container.createDiv({ cls: 'research-reader-error' });
      errorEl.createEl('strong', { text: 'Could not resolve this PDF automatically.' });
      errorEl.createEl('div', { text: this.error });
      this.renderResolveButton(errorEl);
      return;
    }

    if (!this.currentPaper) {
      const unresolved = container.createDiv({ cls: 'research-reader-empty' });
      unresolved.createEl('p', { text: 'This PDF has not been resolved to a scholarly record yet.' });
      this.renderResolveButton(unresolved);
      return;
    }

    this.renderPaperCard(container, this.currentPaper);
    this.renderReferences(container);
  }

  renderResolveButton(parent: HTMLElement) {
    const button = parent.createEl('button', { text: 'Resolve by title / DOI / arXiv' });
    button.addEventListener('click', () => {
      const initial = this.currentFile ? cleanTitleFromFilename(this.currentFile.basename) : '';
      new ResolvePaperModal(this.app, this.plugin, initial).open();
    });
  }

  renderPaperCard(container: HTMLElement, paper: PaperRecord) {
    const card = container.createDiv({ cls: 'research-reader-paper-card' });
    const top = card.createDiv({ cls: 'research-reader-paper-top' });
    const heading = top.createDiv();
    heading.createEl('div', { text: paper.title || 'Untitled paper', cls: 'research-reader-paper-title' });
    renderPublicationMeta(heading, paper, 'reference');

    const identifiers = card.createDiv({ cls: 'research-reader-identifiers' });
    const arxiv = paper.externalIds?.ArXiv;
    const doi = paper.externalIds?.DOI;
    if (arxiv) renderCopyIdentifier(identifiers, `arXiv:${arxiv}`, String(arxiv), 'research-reader-chip is-arxiv', 'Copy arXiv ID');
    if (doi) renderCopyIdentifier(identifiers, `DOI:${doi}`, String(doi), 'research-reader-chip is-doi', `Copy DOI: ${doi}`);
    if (paper.citationCount != null) identifiers.createSpan({ text: `${paper.citationCount} citations`, cls: 'research-reader-chip is-citations' });

    if (paper.abstract) {
      const details = card.createEl('details', { cls: 'research-reader-abstract' });
      details.open = true;
      details.createEl('summary', { text: 'Abstract' });
      details.createEl('p', { text: paper.abstract });
    }

    const actions = card.createDiv({ cls: 'research-reader-actions' });
    if (paper.url) this.externalButton(actions, 'Open source', paper.url);
    const s2Url = paper.paperId ? `https://www.semanticscholar.org/paper/${paper.paperId}` : null;
    if (s2Url && paper.url !== s2Url) this.externalButton(actions, 'Semantic Scholar', s2Url);

    const resolve = actions.createEl('button', { text: 'Change match' });
    resolve.addEventListener('click', () => {
      new ResolvePaperModal(this.app, this.plugin, paper.title).open();
    });

    void this.plugin.findVaultMatch(paper).then((match) => {
      if (match.paperCard) {
        const btn = actions.createEl('button', { text: 'Open Paper Card' });
        btn.addEventListener('click', () => void this.app.workspace.getLeaf(false).openFile(match.paperCard!));
      }
    });
  }

  renderReferences(container: HTMLElement) {
    const section = container.createDiv({ cls: 'research-reader-references' });
    const headingRow = section.createDiv({ cls: 'research-reader-section-heading' });
    const pdfReferenceNumbers = this.references
      .filter((ref) => ref.pdfReference && ref.referenceNumber != null)
      .map((ref) => ref.referenceNumber as number);
    const pdfReferenceCount = pdfReferenceNumbers.length ? Math.max(...pdfReferenceNumbers) : 0;
    const displayedReferenceCount = pdfReferenceCount || this.references.length;
    headingRow.createEl('div', {
      // When the PDF bibliography is available it is authoritative; do not append a
      // conflicting Semantic Scholar graph count.
      text: `References (${displayedReferenceCount})`,
      cls: 'research-reader-section-title',
    });

    if (this.referenceError) {
      const warning = section.createDiv({ cls: 'research-reader-warning' });
      warning.createEl('strong', { text: 'Reference enrichment notice' });
      warning.createEl('div', { text: this.referenceError });
      if (this.references.length) {
        warning.createEl('div', { text: 'The PDF bibliography remains the source of truth; available graph metadata is used only for enrichment.', cls: 'research-reader-muted' });
      }
    }

    if (!this.references.length) {
      section.createDiv({ text: 'No references were returned.', cls: 'research-reader-muted' });
      return;
    }

    const filter = section.createEl('input', {
      type: 'search',
      placeholder: 'Filter references…',
      value: this.referenceFilter,
      cls: 'research-reader-filter',
    });
    filter.addEventListener('input', () => {
      this.referenceFilter = filter.value;
      this.renderReferencesList(list, this.filteredReferences());
    });

    const list = section.createDiv({ cls: 'research-reader-reference-list' });
    this.renderReferencesList(list, this.filteredReferences());
  }

  filteredReferences(): ReferenceRecord[] {
    const q = normalizeText(this.referenceFilter);
    if (!q) return this.references;
    return this.references.filter((ref) => {
      const hay = normalizeText(`${ref.title} ${shortAuthors(ref.authors)} ${ref.year ?? ''} ${ref.venue ?? ''} ${ref.rawCitation ?? ''}`);
      return hay.includes(q);
    });
  }

  renderReferencesList(list: HTMLElement, refs: ReferenceRecord[]) {
    list.empty();
    refs.forEach((paper, index) => {
      const item = list.createDiv({ cls: `research-reader-reference${paper.vaultMatch?.inVault ? ' is-in-vault' : ''}` });
      const heading = item.createDiv({ cls: 'research-reader-reference-heading' });
      if (paper.referenceNumber != null) {
        heading.createSpan({ text: String(paper.referenceNumber), cls: 'research-reader-reference-number' });
      } else {
        heading.createSpan({ text: 'S2', title: 'Semantic Scholar graph reference; PDF bibliography number unavailable', cls: 'research-reader-reference-number is-graph-only' });
      }
      const headingText = heading.createDiv({ cls: 'research-reader-reference-heading-text' });
      const title = headingText.createEl('div', { text: paper.title || 'Unknown title', cls: 'research-reader-reference-title' });
      if (paper.url) {
        title.addClass('is-clickable');
        title.addEventListener('click', () => this.plugin.openExternal(paper.url!));
      }

      renderPublicationMeta(headingText, paper, 'reference');
      renderSourceStats(headingText, paper);
      if (paper.rawCitation && (!paper.paperId || paper.matchConfidence == null)) {
        headingText.createDiv({ text: paper.rawCitation, cls: 'research-reader-raw-citation' });
      }

      if (paper.abstract) {
        const details = item.createEl('details', { cls: 'research-reader-reference-abstract' });
        details.createEl('summary', { text: 'Abstract' });
        details.createEl('p', { text: paper.abstract });
      } else {
        const missing = item.createDiv({ cls: 'research-reader-reference-abstract-missing' });
        missing.createSpan({ text: 'Abstract not loaded', cls: 'research-reader-empty-abstract' });
        const lookup = missing.createEl('button', { text: 'Find abstract', cls: 'research-reader-inline-action' });
        lookup.addEventListener('click', async () => {
          lookup.disabled = true;
          lookup.setText('Looking up…');
          try {
            const enriched = await this.plugin.enrichReferenceMetadata(paper);
            Object.assign(paper, enriched);
            if (this.currentFile) void this.plugin.persistReferenceEnrichment(this.currentFile, paper);
            if (!paper.abstract) new Notice('Research Reader: no abstract was found in the available free metadata sources.');
            this.renderReferencesList(list, this.filteredReferences());
          } catch (error) {
            new Notice(`Research Reader: ${this.plugin.errorMessage(error)}`);
            lookup.disabled = false;
            lookup.setText('Retry');
          }
        });
      }

      const actions = item.createDiv({ cls: 'research-reader-actions research-reader-reference-actions' });
      if (paper.vaultMatch?.paperCard) {
        const openCard = actions.createEl('button', { text: 'Paper Card' });
        openCard.addEventListener('click', () => void this.app.workspace.getLeaf(false).openFile(paper.vaultMatch!.paperCard!));
      }
      if (paper.vaultMatch?.pdf) {
        const openPdf = actions.createEl('button', { text: 'Open PDF' });
        openPdf.addEventListener('click', () => void this.app.workspace.getLeaf(false).openFile(paper.vaultMatch!.pdf!));
      }
      if (paper.url) this.externalButton(actions, 'Open', paper.url);

      if (!paper.vaultMatch?.inVault) {
        const download = actions.createEl('button', { text: 'Download', cls: 'mod-cta' });
        download.addEventListener('click', async () => {
          download.disabled = true;
          download.setText('Downloading…');
          try {
            const result = await this.plugin.downloadReference(paper);
            if (result.file) {
              new Notice(`Downloaded to ${result.file.path}`);
              paper.vaultMatch = await this.plugin.findVaultMatch(paper);
              this.renderReferencesList(list, this.filteredReferences());
            } else if (result.openedUrl) {
              new Notice('No direct PDF was available; opened the free-access page instead.');
            }
          } catch (error) {
            new Notice(`Research Reader: ${this.plugin.errorMessage(error)}`);
            download.disabled = false;
            download.setText('Download');
          }
        });
      }

      if (paper.referenceNumber != null) item.setAttr('data-reference-index', String(paper.referenceNumber));
    });
  }

  externalButton(parent: HTMLElement, label: string, url: string) {
    const button = parent.createEl('button', { text: label });
    button.addEventListener('click', () => this.plugin.openExternal(url));
  }
}

class ResearchReaderSettingTab extends PluginSettingTab {
  plugin: ResearchReaderPlugin;

  constructor(app: App, plugin: ResearchReaderPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Semantic Scholar API key')
      .setDesc('Optional and free. Recommended for a dedicated rate limit. Leave blank to use public unauthenticated access.')
      .addText((text) =>
        text
          .setPlaceholder('Optional API key')
          .setValue(this.plugin.settings.semanticScholarApiKey)
          .onChange(async (value) => {
            this.plugin.settings.semanticScholarApiKey = value.trim();
            await this.plugin.saveState();
          }),
      );

    new Setting(containerEl)
      .setName('Unpaywall email')
      .setDesc('Required only for Unpaywall DOI lookups. Unpaywall is free and requires an email parameter, not an account or payment.')
      .addText((text) =>
        text
          .setPlaceholder('you@example.com')
          .setValue(this.plugin.settings.unpaywallEmail)
          .onChange(async (value) => {
            this.plugin.settings.unpaywallEmail = value.trim();
            await this.plugin.saveState();
          }),
      );

    new Setting(containerEl)
      .setName('Inbox folder')
      .setDesc('Free PDFs downloaded by Research Reader are placed here for later normalization by your paper-processing workflow.')
      .addText((text) =>
        text.setValue(this.plugin.settings.inboxFolder).onChange(async (value) => {
          this.plugin.settings.inboxFolder = normalizePath(value.trim() || DEFAULT_SETTINGS.inboxFolder);
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Canonical library folder')
      .setDesc('Used only to detect whether referenced PDFs are already in your vault. Research Reader does not write directly here.')
      .addText((text) =>
        text.setValue(this.plugin.settings.libraryFolder).onChange(async (value) => {
          this.plugin.settings.libraryFolder = normalizePath(value.trim() || DEFAULT_SETTINGS.libraryFolder);
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Paper Cards folder')
      .setDesc('Used to detect existing processed papers from Paper Card frontmatter.')
      .addText((text) =>
        text.setValue(this.plugin.settings.paperCardsFolder).onChange(async (value) => {
          this.plugin.settings.paperCardsFolder = normalizePath(value.trim() || DEFAULT_SETTINGS.paperCardsFolder);
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Reference graph coverage')
      .setDesc('Research Reader now loads the complete Semantic Scholar reference set (up to 1000 per API page) so PDF bibliography matching is not silently truncated. This value is managed automatically.')
      .addText((text) => text.setValue('Complete').setDisabled(true));

    new Setting(containerEl)
      .setName('Cache lifetime')
      .setDesc('Hours to keep resolved metadata and reference lists before refreshing them.')
      .addSlider((slider) =>
        slider
          .setLimits(1, 336, 1)
          .setDynamicTooltip()
          .setValue(this.plugin.settings.cacheHours)
          .onChange(async (value) => {
            this.plugin.settings.cacheHours = value;
            await this.plugin.saveState();
          }),
      );

    new Setting(containerEl)
      .setName('Refresh when a PDF is opened')
      .setDesc('Automatically update the Research Reader side panel when you switch to another PDF.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoRefreshOnPdfOpen).onChange(async (value) => {
          this.plugin.settings.autoRefreshOnPdfOpen = value;
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Automatically index managed PDFs')
      .setDesc('When a PDF is added or opened under the configured Inbox/canonical library, queue a best-effort scholarly lookup and durable .scholar update. Opaque unopened PDFs are retried when opened.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoIndexNewPdfs).onChange(async (value) => {
          this.plugin.settings.autoIndexNewPdfs = value;
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Citation hover popovers')
      .setDesc('Show a Research Reader card when hovering clickable bibliography citations inside the PDF viewer.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.citationHoverEnabled).onChange(async (value) => {
          this.plugin.settings.citationHoverEnabled = value;
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Intercept citation clicks')
      .setDesc('Clicking a recognized PDF bibliography citation opens the Research Reader card instead of immediately jumping to the bibliography. The popover includes a “Go to bibliography” fallback.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.citationClickEnabled).onChange(async (value) => {
          this.plugin.settings.citationClickEnabled = value;
          await this.plugin.saveState();
        }),
      );

    new Setting(containerEl)
      .setName('Citation hover delay')
      .setDesc('Delay in milliseconds before a citation hover card appears.')
      .addSlider((slider) =>
        slider
          .setLimits(100, 800, 50)
          .setDynamicTooltip()
          .setValue(this.plugin.settings.citationHoverDelayMs)
          .onChange(async (value) => {
            this.plugin.settings.citationHoverDelayMs = value;
            await this.plugin.saveState();
          }),
      );

    const freeOnly = containerEl.createDiv({ cls: 'research-reader-settings-note' });
    freeOnly.createEl('strong', { text: 'Free-only invariant' });
    freeOnly.createEl('p', {
      text: 'This MVP does not contain paid API integrations. It uses Semantic Scholar, arXiv, Crossref public access, Unpaywall, DBLP, and OpenCitations fallbacks. Downloads are limited to arXiv or open-access locations returned by these services.',
    });

    const durable = containerEl.createDiv({ cls: 'research-reader-settings-note' });
    durable.createEl('strong', { text: 'Durable scholarly data' });
    durable.createEl('p', {
      text: 'Research Reader 3.0 writes normalized paper and bibliography manifests to .scholar/. This folder is a stable machine-readable interface for other tools; API cache/settings remain under .obsidian/plugins/research-reader/.',
    });
  }
}

class ResearchReaderPlugin extends Plugin {
  settings: ResearchReaderSettings = { ...DEFAULT_SETTINGS };
  cache: Record<string, CacheEntry> = {};
  fileResolutions: Record<string, { paperId?: string; query?: string; resolvedAt: number; manual?: boolean }> = {};
  private s2Queue: Promise<void> = Promise.resolve();
  private s2NextRequestAt = 0;
  private inflightRequests = new Map<string, Promise<any>>();
  private indexingQueue: Promise<void> = Promise.resolve();
  private bibliographyCache = new Map<string, { mtime: number; result: PdfBibliographyResult | null }>();
  private pdfSnapshotCache = new Map<string, PdfLocalSnapshot>();
  private citationPopover = new CitationPopover(this);
  private citationHoverTimer: number | null = null;
  private citationBypassAnchor: HTMLAnchorElement | null = null;
  private citationHoveredAnchor: HTMLAnchorElement | null = null;
  private scholarStore!: ScholarStore;

  async onload() {
    await this.loadState();
    this.scholarStore = new ScholarStore(this.app);
    try {
      await this.scholarStore.initialize();
    } catch (error) {
      console.error('Research Reader: could not initialize .scholar data store', error);
      new Notice('Research Reader: could not initialize .scholar durable data store. Reader UI will still work, but reference manifests will not be written.');
    }

    this.registerView(VIEW_TYPE, (leaf) => new ResearchReaderView(leaf, this));

    this.addRibbonIcon('book-open', 'Open Research Reader', () => void this.activateView());

    this.addCommand({
      id: 'open-research-reader',
      name: 'Open Research Reader',
      callback: () => void this.activateView(),
    });

    this.addCommand({
      id: 'refresh-active-paper',
      name: 'Refresh active PDF metadata',
      callback: () => void this.refreshActivePdf(),
    });

    this.addCommand({
      id: 'rebuild-scholar-index',
      name: 'Rebuild local scholarly data index',
      callback: () => void this.rebuildScholarIndex(),
    });

    this.addCommand({
      id: 'resolve-active-pdf',
      name: 'Resolve active PDF by title, DOI, or arXiv ID',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available = !!file && file.extension === 'pdf';
        if (available && !checking) {
          new ResolvePaperModal(this.app, this, cleanTitleFromFilename(file!.basename)).open();
        }
        return available;
      },
    });

    this.addSettingTab(new ResearchReaderSettingTab(this.app, this));

    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        if (file?.extension !== 'pdf') return;
        if (this.settings.autoIndexNewPdfs && this.isManagedResearchPdf(file.path)) void this.queuePdfIndex(file, false);
        if (this.settings.autoRefreshOnPdfOpen) void this.refreshVisibleViews(false, file);
      }),
    );

    this.registerEvent(
      this.app.vault.on('create', (file) => {
        if (this.settings.autoIndexNewPdfs && file instanceof TFile && file.extension === 'pdf' && this.isManagedResearchPdf(file.path)) {
          // Delay slightly so browser/copy operations finish writing the file before metadata lookup.
          window.setTimeout(() => void this.queuePdfIndex(file, false), 800);
        }
      }),
    );

    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        if (!/\.pdf$/i.test(oldPath)) return;
        this.pdfSnapshotCache.delete(oldPath);
        this.bibliographyCache.delete(oldPath);
        if (file instanceof TFile && file.extension.toLowerCase() === 'pdf') void this.scholarStore.updatePdfPath(oldPath, file);
        else void this.scholarStore.removePdfPath(oldPath);
      }),
    );

    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        if (file instanceof TFile && file.extension === 'pdf') {
          this.pdfSnapshotCache.delete(file.path);
          this.bibliographyCache.delete(file.path);
          void this.scholarStore.removePdfPath(file.path);
        }
      }),
    );

    this.app.workspace.onLayoutReady(() => {
      const file = this.app.workspace.getActiveFile();
      if (file?.extension === 'pdf') {
        if (this.settings.autoIndexNewPdfs && this.isManagedResearchPdf(file.path)) void this.queuePdfIndex(file, false);
        if (this.settings.autoRefreshOnPdfOpen) void this.refreshVisibleViews(false, file);
      }
    });


    this.registerDomEvent(document, 'mouseover', (event: MouseEvent) => this.handleCitationMouseOver(event), true);
    this.registerDomEvent(document, 'mouseout', (event: MouseEvent) => this.handleCitationMouseOut(event), true);
    this.registerDomEvent(document, 'click', (event: MouseEvent) => this.handleCitationClick(event), true);
    this.registerDomEvent(document, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape') this.citationPopover.close();
    }, true);
  }

  onunload() {
    this.citationPopover.close();
    if (this.citationHoverTimer != null) window.clearTimeout(this.citationHoverTimer);
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async loadState() {
    const stored = (await this.loadData()) as PluginData | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(stored?.settings ?? {}) };
    this.cache = stored?.cache ?? {};
    this.fileResolutions = migrateAutomaticFileResolutions(
      stored?.fileResolutions,
      stored?.identityResolverVersion,
      IDENTITY_RESOLVER_VERSION,
    );
    if (stored && stored.identityResolverVersion !== IDENTITY_RESOLVER_VERSION) await this.saveState();
  }

  async saveState() {
    await this.saveData({
      settings: this.settings,
      cache: this.cache,
      fileResolutions: this.fileResolutions,
      identityResolverVersion: IDENTITY_RESOLVER_VERSION,
    } satisfies PluginData);
  }

  async rebuildScholarIndex() {
    try {
      await this.scholarStore.reloadManifests();
      const index = await this.scholarStore.rebuildIndex();
      new Notice(`Research Reader: rebuilt .scholar index for ${Object.keys(index.papers).length} papers.`);
    } catch (error) {
      console.error('Research Reader: scholar index rebuild failed', error);
      new Notice(`Research Reader: could not rebuild .scholar index: ${this.errorMessage(error)}`);
    }
  }

  async persistScholarRecord(
    file: TFile,
    paper: PaperRecord,
    references: ReferenceRecord[],
    bibliographyMethod: ScholarBibliographyMethod,
    explicitRefresh = false,
  ) {
    try {
      await this.scholarStore.upsert({
        file: { path: file.path, mtime: file.stat.mtime, size: file.stat.size },
        paper: toScholarPaperData(paper),
        bibliography: toScholarBibliography(references, bibliographyMethod),
        replaceBibliography: explicitRefresh,
      });
    } catch (error) {
      // Durable export should never make the reader UI unusable. Surface the failure in the
      // developer console while keeping metadata/reference browsing functional.
      console.error(`Research Reader: failed to persist .scholar manifest for ${file.path}`, error);
    }
  }

  isManagedResearchPdf(path: string): boolean {
    const normalized = normalizePath(path);
    const inbox = normalizePath(this.settings.inboxFolder).replace(/\/$/, '');
    const library = normalizePath(this.settings.libraryFolder).replace(/\/$/, '');
    return normalized === inbox || normalized.startsWith(`${inbox}/`) || normalized === library || normalized.startsWith(`${library}/`);
  }

  async prepareFileData(
    file: TFile,
    force = false,
    suppliedSnapshot?: PdfLocalSnapshot | null,
  ): Promise<{ paper: PaperRecord; references: ReferenceRecord[]; bibliographyMethod: ScholarBibliographyMethod; referenceError?: string; warning?: string } | null> {
    const key = `prepare-file:${file.path}:${force ? 'force' : 'normal'}`;
    return await this.withInflight(key, async () => {
      const snapshot = suppliedSnapshot ?? await this.capturePdfSnapshot(file, force);
      const bundle = await this.resolveFile(file, force, snapshot);
      if (!bundle) return null;
      const canonical = await this.canonicalReferencesForFile(
        file,
        bundle.references ?? [],
        force,
        snapshot,
        String(bundle.paper.externalIds?.ArXiv ?? ''),
      );
      const paper = canonical.pdfBibliographyCount != null
        ? { ...bundle.paper, referenceCount: canonical.pdfBibliographyCount }
        : bundle.paper;
      await this.persistScholarRecord(file, paper, canonical.references, canonical.bibliographyMethod, force);
      return {
        paper,
        references: canonical.references,
        bibliographyMethod: canonical.bibliographyMethod,
        referenceError: bundle.referenceError,
        warning: canonical.warning,
      };
    });
  }

  async persistReferenceEnrichment(file: TFile, enriched: ReferenceRecord): Promise<void> {
    try {
      const prepared = await this.prepareFileData(file, false);
      if (!prepared) return;
      const enrichedDoi = canonicalDoi(enriched.externalIds?.DOI);
      const enrichedArxiv = canonicalArxiv(enriched.externalIds?.ArXiv);
      const refs = prepared.references.map((reference) => {
        const sameNumber = enriched.referenceNumber != null && reference.referenceNumber === enriched.referenceNumber;
        const sameDoi = !!enrichedDoi && canonicalDoi(reference.externalIds?.DOI) === enrichedDoi;
        const sameArxiv = !!enrichedArxiv && canonicalArxiv(reference.externalIds?.ArXiv) === enrichedArxiv;
        const sameS2 = !!enriched.paperId && reference.paperId === enriched.paperId;
        const sameTitle = !!enriched.title && !!reference.title && titleSimilarity(enriched.title, reference.title) >= 0.96;
        if (!(sameNumber || sameDoi || sameArxiv || sameS2 || sameTitle)) return reference;
        const merged = mergePaperRecords(reference, enriched) as ReferenceRecord;
        return {
          ...merged,
          referenceNumber: reference.referenceNumber ?? enriched.referenceNumber,
          rawCitation: reference.rawCitation ?? enriched.rawCitation,
          pdfReference: reference.pdfReference ?? enriched.pdfReference,
          matchConfidence: reference.matchConfidence ?? enriched.matchConfidence,
          bibliographyMarker: reference.bibliographyMarker ?? enriched.bibliographyMarker,
        };
      });
      await this.persistScholarRecord(file, prepared.paper, refs, prepared.bibliographyMethod);
    } catch (error) {
      console.debug('Research Reader: could not persist lazy reference enrichment', error);
    }
  }

  queuePdfIndex(file: TFile, force = false): Promise<void> {
    // Start capturing the exact file's PDF.js data immediately. Network resolution waits in
    // the queue, but tab switches cannot replace the title/bibliography snapshot underneath it.
    const snapshotPromise = this.capturePdfSnapshot(file, force);
    this.indexingQueue = this.indexingQueue.then(async () => {
      try {
        await this.prepareFileData(file, force, await snapshotPromise);
      } catch (error) {
        // Background indexing is opportunistic. PDF bytes are loaded through public Obsidian
        // APIs, so unopened files and opaque filenames use the same document evidence.
        console.debug(`Research Reader: background indexing skipped/failed for ${file.path}`, error);
      }
    });
    return this.indexingQueue;
  }

  async withInflight<T>(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inflightRequests.get(key);
    if (existing) return await existing as T;
    const promise = task();
    this.inflightRequests.set(key, promise as Promise<any>);
    try {
      return await promise;
    } finally {
      if (this.inflightRequests.get(key) === promise) this.inflightRequests.delete(key);
    }
  }

  rememberAutomaticResolution(file: TFile, paper: PaperRecord, query?: string) {
    if (!paper.paperId) return;
    const previous = this.fileResolutions[file.path];
    if (previous?.paperId === paper.paperId && (!query || previous.query === query)) return;
    this.fileResolutions[file.path] = { paperId: paper.paperId, query, resolvedAt: Date.now(), manual: false };
    void this.saveState();
  }

  async refreshActivePdf() {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'pdf') {
      new Notice('Research Reader: open a PDF first.');
      return;
    }
    await this.prepareFileData(file, true);
    await this.refreshVisibleViews(false, file);
  }

  async activateView() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) {
        new Notice('Research Reader: could not create a sidebar view.');
        return;
      }
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
    const view = leaf.view;
    if (view instanceof ResearchReaderView) await view.refresh(false);
  }

  async refreshVisibleViews(force = false, file?: TFile) {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof ResearchReaderView) {
        if (file) view.currentFile = file;
        await view.refresh(force);
      }
    }
  }

  async resolveActivePdfManually(query: string) {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'pdf') throw new Error('Open a PDF first.');

    const paper = await this.resolveQuery(query);
    if (!paper) throw new Error('No matching scholarly record found.');

    if (paper.paperId) {
      this.fileResolutions[file.path] = { paperId: paper.paperId, query, resolvedAt: Date.now(), manual: true };
    } else {
      this.fileResolutions[file.path] = { query, resolvedAt: Date.now(), manual: true };
    }
    await this.saveState();
    await this.prepareFileData(file, true);
    await this.refreshVisibleViews(false, file);
  }

  private bestIdentityCandidate(title: string | null, candidates: Array<PaperRecord | null | undefined>, minimum = 0.72): PaperRecord | null {
    const available = candidates.filter(Boolean) as PaperRecord[];
    if (!available.length) return null;
    if (!title || !usefulTitleQuery(title)) return available[0];
    const ranked = available
      .map((paper, index) => ({ paper, index, score: identityTitleSimilarity(title, paper.title) }))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    return ranked[0].score >= minimum ? ranked[0].paper : null;
  }

  async resolveFile(
    file: TFile,
    force = false,
    snapshot?: PdfLocalSnapshot | null,
  ): Promise<{ paper: PaperRecord; references: PaperRecord[]; referenceError?: string } | null> {
    const pdfTitle = snapshot?.title ?? null;
    const stored = this.fileResolutions[file.path];

    // An explicit manual match is user-owned. Refresh its metadata, but do not silently
    // override it with automatic heuristics.
    if (stored?.manual && (stored.paperId || stored.query)) {
      try {
        const resolved = stored.paperId
          ? await this.getSemanticScholarPaper(stored.paperId, force)
          : await this.resolveQuery(stored.query!, force);
        if (resolved) return await this.bundleForPaper(resolved, force, !extractDoi(stored.query ?? '') && !extractArxivId(stored.query ?? ''));
      } catch (_) {
        // Continue to automatic recovery when the manually selected provider disappeared.
      }
    }

    // Identifiers printed by the paper itself are the strongest automatic evidence. Query
    // independent providers and require their returned identity to agree with both the ID
    // and the actual PDF title.
    const exactAttempts: Array<Promise<PaperRecord | null>> = [];
    const exactQueryLabels: string[] = [];
    if (snapshot?.doi) {
      const doi = canonicalDoi(snapshot.doi);
      exactAttempts.push(this.getCrossrefMetadata(doi, force));
      exactQueryLabels.push(`DOI:${doi}`);
      exactAttempts.push(this.getSemanticScholarPaper(`DOI:${doi}`, force).catch(() => null));
      exactQueryLabels.push(`DOI:${doi}`);
    }
    if (snapshot?.arxiv) {
      const arxiv = snapshot.arxiv;
      exactAttempts.push(this.getArxivMetadata(arxiv, force));
      exactQueryLabels.push(`arXiv:${arxiv}`);
      exactAttempts.push(this.getSemanticScholarPaper(`ARXIV:${canonicalArxiv(arxiv)}`, force).catch(() => null));
      exactQueryLabels.push(`arXiv:${arxiv}`);
    }
    if (exactAttempts.length) {
      const exactResults = await Promise.all(exactAttempts);
      const valid = exactResults.map((paper, index) => {
        if (!paper || !paperMatchesRequestedIdentifier(paper, exactQueryLabels[index])) return null;
        return paperAgreesWithPdfTitle(paper, pdfTitle, 0.62) ? paper : null;
      });
      const exact = this.bestIdentityCandidate(pdfTitle, valid, 0.62);
      if (exact) {
        const bundle = await this.bundleForPaper(exact, force, false);
        this.rememberAutomaticResolution(file, bundle.paper, exactQueryLabels[valid.indexOf(exact)]);
        return bundle;
      }
    }

    // Historical automatic file bindings are usable only when they still agree with the
    // current paper. Explicit Refresh bypasses their cached bundle.
    if (stored?.paperId && !stored.manual) {
      try {
        const cachedBundle = await this.getSemanticScholarBundle(stored.paperId, force);
        if (cachedBundle.paper.paperId === stored.paperId && paperAgreesWithPdfTitle(cachedBundle.paper, pdfTitle, 0.72)) return cachedBundle;
        delete this.fileResolutions[file.path];
        void this.saveState();
      } catch (_) {
        // A stale graph binding must not make the reader unusable.
      }
    }

    // The title extracted from the PDF precedes any human-readable filename fallback.
    const filenameQuery = cleanTitleFromFilename(file.basename);
    const queries: string[] = [];
    if (pdfTitle && usefulTitleQuery(pdfTitle)) queries.push(pdfTitle);
    if (usefulTitleQuery(filenameQuery) && !/^(paper|download|article|main|final)$/i.test(filenameQuery) &&
        !queries.some((query) => identityTitleSimilarity(query, filenameQuery) >= 0.94)) queries.push(filenameQuery);
    if (stored?.query && !stored.manual && usefulTitleQuery(stored.query) &&
        !queries.some((query) => identityTitleSimilarity(query, stored.query!) >= 0.94)) queries.push(stored.query);

    for (const query of queries) {
      const [crossrefResult, semanticResult] = await Promise.allSettled([
        this.searchCrossrefByTitle(query, force),
        this.searchSemanticScholar(query, force),
      ]);
      const firstRound = this.bestIdentityCandidate(query, [
        crossrefResult.status === 'fulfilled' ? crossrefResult.value : null,
        semanticResult.status === 'fulfilled' ? semanticResult.value : null,
      ]);
      if (firstRound) {
        const bundle = await this.bundleForPaper(firstRound, force, true);
        this.rememberAutomaticResolution(file, bundle.paper, query);
        return bundle;
      }

      const arxivPaper = await this.searchArxivByTitle(query, force);
      if (this.bestIdentityCandidate(query, [arxivPaper])) {
        const bundle = await this.bundleForPaper(arxivPaper!, force, false);
        this.rememberAutomaticResolution(file, bundle.paper, query);
        return bundle;
      }
      const dblpPaper = await this.searchDblpByTitle(query, force);
      if (this.bestIdentityCandidate(query, [dblpPaper])) {
        const bundle = await this.bundleForPaper(dblpPaper!, force, true);
        this.rememberAutomaticResolution(file, bundle.paper, query);
        return bundle;
      }
    }

    // Filename-only arXiv detection is deliberately last. `arxiv-2307.10184.pdf` is a
    // strong hint; bare `2307.10184.pdf` is accepted only after title verification.
    const filenameArxiv = arxivFilenameHint(file.basename);
    if (filenameArxiv) {
      const paper = await this.getArxivMetadata(filenameArxiv.id, force);
      const threshold = filenameArxiv.strength === 'strong' ? 0.62 : 0.72;
      if (paper && paperMatchesRequestedIdentifier(paper, `ARXIV:${filenameArxiv.id}`) && paperAgreesWithPdfTitle(paper, pdfTitle, threshold)) {
        const bundle = await this.bundleForPaper(paper, force, false);
        this.rememberAutomaticResolution(file, bundle.paper, `arXiv:${filenameArxiv.id}`);
        return bundle;
      }
    }
    return null;
  }

  async resolveSemanticScholarGraphPaper(paper: PaperRecord, preferTitle = false, force = false): Promise<PaperRecord | null> {
    if (paper.paperId) return paper;

    const doi = canonicalDoi(paper.externalIds?.DOI);
    const arxiv = canonicalArxiv(paper.externalIds?.ArXiv);
    const attempts: Array<() => Promise<PaperRecord | null>> = [];

    const titleAttempt = async () => paper.title ? await this.searchSemanticScholar(paper.title, force) : null;
    const doiAttempt = async () => doi ? await this.getSemanticScholarPaper(`DOI:${doi}`, force) : null;
    const arxivAttempt = async () => arxiv ? await this.getSemanticScholarPaper(`ARXIV:${arxiv}`, force) : null;

    if (preferTitle) attempts.push(titleAttempt, arxivAttempt, doiAttempt);
    else attempts.push(arxivAttempt, doiAttempt, titleAttempt);

    for (const attempt of attempts) {
      try {
        const candidate = await attempt();
        if (!candidate?.paperId) continue;
        if (paper.title && candidate.title && identityTitleSimilarity(paper.title, candidate.title) < 0.72) continue;
        return candidate;
      } catch (_) {
        // Identifier/version mismatches are common; continue through the resolver cascade.
      }
    }

    // Last bridge: discover an arXiv version from the title, then address S2 directly by arXiv ID.
    if (!arxiv && paper.title) {
      const arxivPaper = await this.searchArxivByTitle(paper.title, force);
      const discoveredArxiv = canonicalArxiv(arxivPaper?.externalIds?.ArXiv);
      if (discoveredArxiv) {
        try {
          const candidate = await this.getSemanticScholarPaper(`ARXIV:${discoveredArxiv}`, force);
          if (!paper.title || identityTitleSimilarity(paper.title, candidate.title) >= 0.72) return candidate;
        } catch (_) {
          // Non-fatal: the metadata record is still useful without the graph.
        }
      }
    }
    return null;
  }

  async bundleForPaper(paper: PaperRecord, force = false, preferTitleGraphLookup = false): Promise<{ paper: PaperRecord; references: PaperRecord[]; referenceError?: string }> {
    const graphPaper = await this.resolveSemanticScholarGraphPaper(paper, preferTitleGraphLookup, force);

    if (!graphPaper?.paperId) {
      const doi = canonicalDoi(paper.externalIds?.DOI);
      if (doi && paper.citationCount == null) {
        const counts = await this.getOpenCitationsCounts(doi);
        if (counts?.citationCount != null) paper = { ...paper, citationCount: counts.citationCount, referenceCount: counts.referenceCount ?? paper.referenceCount };
      }
      return { paper, references: [], referenceError: 'Semantic Scholar is unavailable or this paper could not be matched to its graph.' };
    }

    // Keep authoritative publication metadata (e.g. IEEE DOI/year/venue) while enriching it
    // with S2 graph identifiers such as arXiv and the S2 paperId.
    const merged: PaperRecord = {
      ...graphPaper,
      ...paper,
      paperId: graphPaper.paperId,
      title: paper.title || graphPaper.title,
      authors: paper.authors?.length ? paper.authors : graphPaper.authors,
      abstract: usableAbstract(graphPaper.abstract) ?? usableAbstract(paper.abstract),
      year: paper.year ?? graphPaper.year,
      venue: paper.venue || graphPaper.venue,
      externalIds: { ...(graphPaper.externalIds ?? {}), ...(paper.externalIds ?? {}) },
      openAccessPdf: graphPaper.openAccessPdf ?? paper.openAccessPdf,
      url: graphPaper.url || paper.url,
      citationCount: graphPaper.citationCount ?? paper.citationCount,
      referenceCount: graphPaper.referenceCount ?? paper.referenceCount,
      source: graphPaper.source ?? paper.source,
    };

    try {
      let bundle = await this.getSemanticScholarBundle(graphPaper.paperId, force, merged);

      // Some published and preprint versions are separate S2 graph nodes. If the first node has
      // no graph edges, retry by title and keep the richer node.
      if (!bundle.references.length && merged.title) {
        try {
          const alternate = await this.searchSemanticScholar(merged.title, force);
          if (alternate?.paperId && alternate.paperId !== graphPaper.paperId && identityTitleSimilarity(merged.title, alternate.title) >= 0.78) {
            const alternateMerged = { ...merged, ...alternate, externalIds: { ...(alternate.externalIds ?? {}), ...(merged.externalIds ?? {}) } };
            const alternateBundle = await this.getSemanticScholarBundle(alternate.paperId, force, alternateMerged);
            if (alternateBundle.references.length > bundle.references.length) bundle = alternateBundle;
          }
        } catch (_) {
          // Keep the original matched record.
        }
      }
      return bundle;
    } catch (error) {
      return { paper: merged, references: [], referenceError: this.errorMessage(error) };
    }
  }

  async resolveQuery(query: string, force = false): Promise<PaperRecord | null> {
    const arxivId = extractArxivId(query);
    if (arxivId && normalizeText(query).replace(normalizeText(arxivId), '').replace('arxiv', '').trim().length < 8) {
      const arxivPaper = await this.getArxivMetadata(arxivId, force);
      if (arxivPaper) return arxivPaper;
      try {
        return await this.getSemanticScholarPaper(`ARXIV:${arxivId}`, force);
      } catch (_) {
        return null;
      }
    }

    const doi = extractDoi(query);
    if (doi) {
      const crossref = await this.getCrossrefMetadata(doi, force);
      if (crossref) return crossref;
      try {
        return await this.getSemanticScholarPaper(`DOI:${doi}`, force);
      } catch (_) {
        return null;
      }
    }

    const [crossrefResult, semanticResult] = await Promise.allSettled([
      this.searchCrossrefByTitle(query, force),
      this.searchSemanticScholar(query, force),
    ]);
    const first = this.bestIdentityCandidate(query, [
      crossrefResult.status === 'fulfilled' ? crossrefResult.value : null,
      semanticResult.status === 'fulfilled' ? semanticResult.value : null,
    ]);
    if (first) return first;

    const arxiv = await this.searchArxivByTitle(query, force);
    if (this.bestIdentityCandidate(query, [arxiv])) return arxiv;
    return await this.searchDblpByTitle(query, force);
  }

  async getSemanticScholarBundle(paperId: string, force = false, fallbackPaper?: PaperRecord): Promise<{ paper: PaperRecord; references: PaperRecord[]; referenceError?: string }> {
    const key = `s2:v4:${paperId}:refs:complete`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs &&
        cached.paper.paperId === paperId && paperAgreesWithPdfTitle(cached.paper, fallbackPaper?.title, 0.72)) {
      return { paper: cached.paper, references: cached.references, referenceError: cached.referenceError };
    }

    let paper = fallbackPaper;
    if (!paper || !paper.paperId) paper = await this.getSemanticScholarPaper(paperId);

    let references: PaperRecord[] = [];
    let referenceError: string | undefined;
    try {
      references = await this.getSemanticScholarReferences(paper.paperId ?? paperId);
    } catch (error) {
      referenceError = this.errorMessage(error);
    }

    this.cache[key] = { fetchedAt: Date.now(), paper, references, referenceError };
    this.pruneCache();
    await this.saveState();
    return { paper, references, referenceError };
  }

  pruneCache() {
    const entries = Object.entries(this.cache).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt);
    this.cache = Object.fromEntries(entries.slice(0, 200));
  }

  s2Headers(): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.settings.semanticScholarApiKey) headers['x-api-key'] = this.settings.semanticScholarApiKey;
    return headers;
  }

  async requestJson(url: string, headers: Record<string, string> = {}): Promise<any> {
    const response = await requestUrl({ url, headers, throw: false });
    if (response.status === 429) throw new Error('A scholarly API rate limit was reached. Wait briefly and retry.');
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Request failed (${response.status}) for ${new URL(url).hostname}`);
    }
    return response.json;
  }

  async semanticScholarRequestJson(url: string): Promise<any> {
    const task = async () => {
      const now = Date.now();
      const waitMs = Math.max(0, this.s2NextRequestAt - now);
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));

      // Stay below the free individual-key guidance and be gentle to the shared anonymous pool.
      const spacingMs = this.settings.semanticScholarApiKey ? 1100 : 1600;
      this.s2NextRequestAt = Date.now() + spacingMs;

      let lastError: Error | null = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const response = await requestUrl({ url, headers: this.s2Headers(), throw: false });
        if (response.status >= 200 && response.status < 300) return response.json;

        if (response.status !== 429) {
          throw new Error(`Request failed (${response.status}) for api.semanticscholar.org`);
        }

        const retryHeader = response.headers?.['retry-after'] ?? response.headers?.['Retry-After'];
        const retrySeconds = retryHeader ? Number.parseFloat(String(retryHeader)) : Number.NaN;
        const backoffMs = Number.isFinite(retrySeconds)
          ? Math.max(1000, retrySeconds * 1000)
          : Math.min(12000, 1500 * Math.pow(2, attempt));
        lastError = new Error(`Semantic Scholar rate-limited the request; retried after ${Math.round(backoffMs / 100) / 10}s.`);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        this.s2NextRequestAt = Date.now() + spacingMs;
      }
      throw lastError ?? new Error('Semantic Scholar rate limit persisted after retries.');
    };

    const resultPromise = this.s2Queue.then(task, task);
    this.s2Queue = resultPromise.then(() => undefined, () => undefined);
    return await resultPromise;
  }

  normalizeS2Paper(raw: any): PaperRecord {
    return {
      paperId: raw?.paperId ?? undefined,
      title: raw?.title ?? 'Untitled paper',
      authors: Array.isArray(raw?.authors) ? raw.authors.map((a: any) => ({ authorId: a?.authorId, name: a?.name ?? 'Unknown' })) : [],
      year: raw?.year ?? undefined,
      venue: raw?.venue ?? undefined,
      abstract: raw?.abstract ?? undefined,
      externalIds: raw?.externalIds ?? undefined,
      url: raw?.url ?? undefined,
      openAccessPdf: raw?.openAccessPdf ?? undefined,
      citationCount: raw?.citationCount ?? undefined,
      referenceCount: raw?.referenceCount ?? undefined,
      source: 'semantic-scholar',
    };
  }

  async getSemanticScholarPaper(id: string, force = false): Promise<PaperRecord> {
    const key = `s2-paper:${normalizeText(id)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && paperMatchesRequestedIdentifier(cached.paper, id)) return cached.paper;

    return await this.withInflight(key, async () => {
      const fresh = this.cache[key];
      if (!force && fresh && Date.now() - fresh.fetchedAt < ttlMs && paperMatchesRequestedIdentifier(fresh.paper, id)) return fresh.paper;
      const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}?fields=${encodeURIComponent(S2_FIELDS)}`;
      const data = await this.semanticScholarRequestJson(url);
      const paper = this.normalizeS2Paper(data);
      if (!paperMatchesRequestedIdentifier(paper, id)) throw new Error(`Semantic Scholar returned an identity that does not match ${id}.`);
      this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
      return paper;
    });
  }

  async searchSemanticScholar(query: string, force = false): Promise<PaperRecord | null> {
    const key = `s2-search:${normalizeText(query)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && identityTitleSimilarity(query, cached.paper.title) >= 0.72) return cached.paper;

    return await this.withInflight(key, async () => {
      const fresh = this.cache[key];
      if (!force && fresh && Date.now() - fresh.fetchedAt < ttlMs && identityTitleSimilarity(query, fresh.paper.title) >= 0.72) return fresh.paper;
      const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=5&fields=${encodeURIComponent(S2_FIELDS)}`;
      const data = await this.semanticScholarRequestJson(url);
      const papers: PaperRecord[] = (data?.data ?? []).map((x: any) => this.normalizeS2Paper(x));
      if (!papers.length) return null;

      const ranked = papers
        .map((paper, index) => ({ paper, index, score: identityTitleSimilarity(query, paper.title) }))
        .sort((a, b) => b.score - a.score || a.index - b.index);
      if (ranked[0].score < 0.72) return null;
      const paper = ranked[0].paper;
      this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
      return paper;
    });
  }

  async getSemanticScholarReferences(paperId: string): Promise<ReferenceRecord[]> {
    const requestKey = `s2-refs-complete:v3:${paperId}`;
    return await this.withInflight(requestKey, async () => {
      const results: ReferenceRecord[] = [];
      let offset = 0;
      const pageLimit = 1000;
      let safety = 0;

      while (safety < 20) {
        const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(paperId)}/references?offset=${offset}&limit=${pageLimit}&fields=${encodeURIComponent(S2_REFERENCE_FIELDS)}`;
        const data = await this.semanticScholarRequestJson(url);
        const page = (data?.data ?? [])
          .map((entry: any, index: number) => {
            const cited = entry?.citedPaper ?? entry;
            if (!cited?.title) return null;
            return {
              ...this.normalizeS2Paper(cited),
              // Semantic Scholar's list order is graph order, NOT the PDF bibliography number.
              graphPosition: offset + index + 1,
              contexts: Array.isArray(entry?.contexts) ? entry.contexts.filter(Boolean) : [],
              intents: Array.isArray(entry?.intents) ? entry.intents.filter(Boolean) : [],
              isInfluential: entry?.isInfluential ?? false,
            } as ReferenceRecord;
          })
          .filter(Boolean) as ReferenceRecord[];
        results.push(...page);

        const next = Number(data?.next);
        if (!page.length || !Number.isFinite(next) || next <= offset) break;
        offset = next;
        safety += 1;
      }
      return results;
    });
  }

  async searchDblpByTitle(query: string, force = false): Promise<PaperRecord | null> {
    const key = `dblp-title:${normalizeText(query)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && identityTitleSimilarity(query, cached.paper.title) >= 0.72) return cached.paper;

    return await this.withInflight(key, async () => {
      try {
        const params = new URLSearchParams({ q: query, format: 'json', h: '8', c: '0' });
        const data = await this.requestJson(`https://dblp.org/search/publ/api?${params.toString()}`, { Accept: 'application/json' });
        const rawHits = data?.result?.hits?.hit;
        const hits = Array.isArray(rawHits) ? rawHits : rawHits ? [rawHits] : [];
        const papers: PaperRecord[] = hits.map((hit: any) => {
          const info = hit?.info ?? {};
          const rawAuthors = info?.authors?.author;
          const authorList = Array.isArray(rawAuthors) ? rawAuthors : rawAuthors ? [rawAuthors] : [];
          const authors = authorList.map((a: any) => ({ name: typeof a === 'string' ? a : (a?.text ?? a?.['#text'] ?? 'Unknown') }));
          const doi = canonicalDoi(info?.doi);
          const ee = Array.isArray(info?.ee) ? info.ee[0] : info?.ee;
          const arxiv = extractArxivId(String(ee ?? info?.url ?? '')) ?? undefined;
          return {
            title: decodeHtmlText(String(info?.title ?? '')).replace(/\.$/, ''),
            authors,
            year: info?.year ? Number(info.year) : undefined,
            venue: info?.venue || undefined,
            externalIds: { ...(doi ? { DOI: doi } : {}), ...(arxiv ? { ArXiv: arxiv } : {}) },
            url: ee || info?.url || undefined,
            source: 'dblp',
          } as PaperRecord;
        }).filter((paper: PaperRecord) => paper.title);
        if (!papers.length) return null;
        const ranked = papers
          .map((paper, index) => ({ paper, index, score: identityTitleSimilarity(query, paper.title) }))
          .sort((a, b) => b.score - a.score || a.index - b.index);
        if (ranked[0].score < 0.72) return null;
        this.cache[key] = { fetchedAt: Date.now(), paper: ranked[0].paper, references: [] };
        return ranked[0].paper;
      } catch (_) {
        return null;
      }
    });
  }

  async getOpenCitationsCounts(doi: string): Promise<{ citationCount?: number; referenceCount?: number } | null> {
    const canonical = canonicalDoi(doi);
    if (!canonical) return null;
    const key = `opencitations-counts:${canonical}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (cached && Date.now() - cached.fetchedAt < ttlMs) {
      return { citationCount: cached.paper.citationCount, referenceCount: cached.paper.referenceCount };
    }

    return await this.withInflight(key, async () => {
      try {
        const id = encodeURIComponent(`doi:${canonical}`);
        const [citations, references] = await Promise.all([
          this.requestJson(`https://api.opencitations.net/index/v2/citation-count/${id}`, { Accept: 'application/json' }),
          this.requestJson(`https://api.opencitations.net/index/v2/reference-count/${id}`, { Accept: 'application/json' }),
        ]);
        const citationCount = Number.parseInt(String(citations?.[0]?.count ?? ''), 10);
        const referenceCount = Number.parseInt(String(references?.[0]?.count ?? ''), 10);
        const paper: PaperRecord = {
          title: canonical,
          authors: [],
          externalIds: { DOI: canonical },
          citationCount: Number.isFinite(citationCount) ? citationCount : undefined,
          referenceCount: Number.isFinite(referenceCount) ? referenceCount : undefined,
          source: 'opencitations',
        };
        this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
        return { citationCount: paper.citationCount, referenceCount: paper.referenceCount };
      } catch (_) {
        return null;
      }
    });
  }

  async getArxivMetadata(arxivId: string, force = false): Promise<PaperRecord | null> {
    const retrievalId = extractVersionedArxivId(arxivId) ?? canonicalArxiv(arxivId);
    const key = `arxiv:${retrievalId.toLowerCase()}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && paperMatchesRequestedIdentifier(cached.paper, `ARXIV:${retrievalId}`)) return cached.paper;

    const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(retrievalId)}`;
    const response = await requestUrl({ url, throw: false });
    if (response.status < 200 || response.status >= 300) return null;

    const doc = new DOMParser().parseFromString(response.text, 'application/xml');
    const entry = doc.querySelector('entry');
    if (!entry) return null;

    const title = entry.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim() || `arXiv:${arxivId}`;
    const abstract = entry.querySelector('summary')?.textContent?.replace(/\s+/g, ' ').trim() || undefined;
    const authors = Array.from(entry.querySelectorAll('author > name')).map((node) => ({ name: node.textContent?.trim() || 'Unknown' }));
    const published = entry.querySelector('published')?.textContent;
    const year = published ? new Date(published).getUTCFullYear() : undefined;
    const doiNode = Array.from(entry.getElementsByTagName('*')).find((n: any) => n.localName === 'doi');
    const doi = doiNode?.textContent?.trim();

    const paper: PaperRecord = {
      title,
      authors,
      year,
      venue: 'arXiv',
      abstract,
      externalIds: { ArXiv: retrievalId, ...(doi ? { DOI: doi } : {}) },
      url: `https://arxiv.org/abs/${retrievalId}`,
      openAccessPdf: { url: `https://arxiv.org/pdf/${retrievalId}`, status: 'ARXIV' },
      source: 'arxiv',
    };
    this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
    return paper;
  }

  normalizeCrossrefMessage(msg: any, fallbackDoi?: string): PaperRecord | null {
    if (!msg) return null;
    const doi = canonicalDoi(msg.DOI || fallbackDoi);
    const dateParts = msg?.published?.['date-parts']?.[0] ?? msg?.['published-print']?.['date-parts']?.[0] ?? msg?.['published-online']?.['date-parts']?.[0] ?? msg?.issued?.['date-parts']?.[0];
    const title = Array.isArray(msg.title) ? msg.title[0] : msg.title;
    if (!title) return null;
    return {
      title,
      authors: Array.isArray(msg.author)
        ? msg.author.map((a: any) => ({ name: [a.given, a.family].filter(Boolean).join(' ') || 'Unknown' }))
        : [],
      year: dateParts?.[0],
      venue: Array.isArray(msg['container-title']) ? msg['container-title'][0] : msg['container-title'],
      abstract: msg.abstract ? String(msg.abstract).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : undefined,
      externalIds: doi ? { DOI: doi } : undefined,
      url: msg.URL || (doi ? `https://doi.org/${doi}` : undefined),
      source: 'crossref',
    };
  }

  crossrefHeaders(): Record<string, string> {
    return {
      Accept: 'application/json',
      'User-Agent': `ResearchReader/${PLUGIN_VERSION} (mailto:${this.settings.unpaywallEmail || 'not-provided'})`,
    };
  }

  crossrefMailto(separator = '?'): string {
    return this.settings.unpaywallEmail ? `${separator}mailto=${encodeURIComponent(this.settings.unpaywallEmail)}` : '';
  }

  async getCrossrefMetadata(doi: string, force = false): Promise<PaperRecord | null> {
    const canonical = canonicalDoi(doi);
    const key = `crossref-doi:${canonical}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && paperMatchesRequestedIdentifier(cached.paper, `DOI:${canonical}`)) return cached.paper;

    const url = `https://api.crossref.org/works/${encodeURIComponent(canonical)}${this.crossrefMailto('?')}`;
    try {
      const data = await this.requestJson(url, this.crossrefHeaders());
      const paper = this.normalizeCrossrefMessage(data?.message, canonical);
      if (paper) this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
      return paper;
    } catch (_) {
      return null;
    }
  }

  async getOpenAlexMetadata(doi: string, force = false): Promise<PaperRecord | null> {
    const canonical = canonicalDoi(doi);
    if (!canonical) return null;
    const key = `openalex-doi:v1:${canonical}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && paperMatchesRequestedIdentifier(cached.paper, `DOI:${canonical}`)) return cached.paper;

    try {
      const params = new URLSearchParams({
        select: 'id,doi,title,publication_year,authorships,primary_location,best_oa_location,abstract_inverted_index,cited_by_count',
      });
      if (this.settings.unpaywallEmail) params.set('mailto', this.settings.unpaywallEmail);
      const data = await this.requestJson(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(canonical)}?${params.toString()}`,
        { Accept: 'application/json', 'User-Agent': `ResearchReader/${PLUGIN_VERSION}` },
      );
      const bestLocation = data?.best_oa_location;
      const primaryLocation = data?.primary_location;
      const pdfUrl = bestLocation?.pdf_url || undefined;
      const paper: PaperRecord = {
        title: String(data?.title ?? ''),
        authors: Array.isArray(data?.authorships)
          ? data.authorships.map((entry: any) => ({ name: entry?.raw_author_name || entry?.author?.display_name || 'Unknown' }))
          : [],
        year: data?.publication_year ? Number(data.publication_year) : undefined,
        abstract: abstractFromInvertedIndex(data?.abstract_inverted_index),
        externalIds: { DOI: canonical },
        url: primaryLocation?.landing_page_url || data?.doi || data?.id || `https://doi.org/${canonical}`,
        openAccessPdf: pdfUrl ? { url: pdfUrl, status: bestLocation?.version || 'OPEN' } : undefined,
        citationCount: Number.isFinite(Number(data?.cited_by_count)) ? Number(data.cited_by_count) : undefined,
        source: 'openalex',
      };
      if (!paper.title) return null;
      this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
      return paper;
    } catch (_) {
      return null;
    }
  }

  async searchCrossrefByTitle(query: string, force = false): Promise<PaperRecord | null> {
    const key = `crossref-title:${normalizeText(query)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && identityTitleSimilarity(query, cached.paper.title) >= 0.72) return cached.paper;

    const params = new URLSearchParams({
      'query.title': query,
      rows: '5',
      select: 'DOI,title,author,published,published-print,published-online,issued,container-title,URL,abstract',
    });
    if (this.settings.unpaywallEmail) params.set('mailto', this.settings.unpaywallEmail);

    try {
      const data = await this.requestJson(`https://api.crossref.org/works?${params.toString()}`, this.crossrefHeaders());
      const candidates = (data?.message?.items ?? [])
        .map((msg: any) => this.normalizeCrossrefMessage(msg))
        .filter(Boolean) as PaperRecord[];
      if (!candidates.length) return null;

      const ranked = candidates
        .map((paper, index) => ({ paper, index, score: identityTitleSimilarity(query, paper.title) }))
        .sort((a, b) => b.score - a.score || a.index - b.index);

      // Avoid silently binding a clearly bad fuzzy match.
      if (ranked[0].score < 0.72) return null;
      const paper = ranked[0].paper;
      this.cache[key] = { fetchedAt: Date.now(), paper, references: [] };
      return paper;
    } catch (_) {
      return null;
    }
  }

  async searchArxivByTitle(query: string, force = false): Promise<PaperRecord | null> {
    const key = `arxiv-title:${normalizeText(query)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (!force && cached && Date.now() - cached.fetchedAt < ttlMs && identityTitleSimilarity(query, cached.paper.title) >= 0.72) return cached.paper;

    const escaped = query.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
    const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`ti:\"${escaped}\"`)}&start=0&max_results=5`;
    try {
      const response = await requestUrl({ url, throw: false });
      if (response.status < 200 || response.status >= 300) return null;
      const doc = new DOMParser().parseFromString(response.text, 'application/xml');
      const candidates: PaperRecord[] = Array.from(doc.querySelectorAll('entry')).map((entry) => {
        const title = entry.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim() || '';
        const abstract = entry.querySelector('summary')?.textContent?.replace(/\s+/g, ' ').trim() || undefined;
        const authors = Array.from(entry.querySelectorAll('author > name')).map((node) => ({ name: node.textContent?.trim() || 'Unknown' }));
        const published = entry.querySelector('published')?.textContent;
        const year = published ? new Date(published).getUTCFullYear() : undefined;
        const idUrl = entry.querySelector('id')?.textContent?.trim() || '';
        const arxiv = extractArxivId(idUrl) ?? undefined;
        const doiNode = Array.from(entry.getElementsByTagName('*')).find((n: any) => n.localName === 'doi');
        const doi = doiNode?.textContent?.trim();
        return {
          title,
          authors,
          year,
          venue: 'arXiv',
          abstract,
          externalIds: { ...(arxiv ? { ArXiv: arxiv } : {}), ...(doi ? { DOI: doi } : {}) },
          url: arxiv ? `https://arxiv.org/abs/${arxiv}` : idUrl || undefined,
          openAccessPdf: arxiv ? { url: `https://arxiv.org/pdf/${arxiv}`, status: 'ARXIV' } : undefined,
          source: 'arxiv',
        };
      }).filter((candidate) => candidate.title);

      if (!candidates.length) return null;
      const ranked = candidates
        .map((paper, index) => ({ paper, index, score: identityTitleSimilarity(query, paper.title) }))
        .sort((a, b) => b.score - a.score || a.index - b.index);
      if (ranked[0].score < 0.72) return null;
      this.cache[key] = { fetchedAt: Date.now(), paper: ranked[0].paper, references: [] };
      return ranked[0].paper;
    } catch (_) {
      return null;
    }
  }

  extractAbstractFromHtml(html: string): string | undefined {
    if (!html) return undefined;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const metaCandidates: string[] = [];
    for (const meta of Array.from(doc.querySelectorAll('meta'))) {
      const key = (meta.getAttribute('name') || meta.getAttribute('property') || '').toLowerCase();
      if (['citation_abstract', 'dc.description', 'description', 'og:description', 'twitter:description'].includes(key)) {
        const content = meta.getAttribute('content');
        if (content) metaCandidates.push(content);
      }
    }

    for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const parsed = JSON.parse(script.textContent || 'null');
        metaCandidates.push(...collectJsonLdAbstractCandidates(parsed));
      } catch (_) {
        // Ignore malformed publisher JSON-LD.
      }
    }

    const usable = metaCandidates.map((candidate) => usableAbstract(candidate)).filter(Boolean) as string[];
    return usable.sort((a, b) => b.length - a.length)[0];
  }

  async getLandingPageAbstract(url: string): Promise<string | undefined> {
    if (!url) return undefined;
    try {
      const response = await requestUrl({
        url,
        throw: false,
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'User-Agent': `ResearchReader/${PLUGIN_VERSION}`,
        },
      });
      if (response.status < 200 || response.status >= 300) return undefined;
      return this.extractAbstractFromHtml(response.text);
    } catch (_) {
      return undefined;
    }
  }

  landingPageCandidates(paper: PaperRecord): string[] {
    const urls = new Set<string>();
    if (paper.url && /^https:\/\/(?:www\.)?semanticscholar\.org\/paper\//i.test(paper.url)) urls.add(paper.url);
    else if (paper.paperId) urls.add(`https://www.semanticscholar.org/paper/${paper.paperId}`);
    const oa = paper.openAccessPdf?.url;
    if (oa && !/arxiv\.org/i.test(oa)) {
      if (/openaccess\.thecvf\.com|cv-foundation\.org\/openaccess/i.test(oa)) {
        urls.add(oa.replace('/papers/', '/html/').replace(/\.pdf(?:[?#].*)?$/i, '.html'));
      }
      if (!/\.pdf(?:$|[?#])/i.test(oa)) urls.add(oa);
    }
    if (paper.url && !/semanticscholar\.org|arxiv\.org/i.test(paper.url)) urls.add(paper.url);
    return Array.from(urls);
  }

  async getUnpaywallLandingPage(doi: string): Promise<string | undefined> {
    if (!doi || !this.settings.unpaywallEmail) return undefined;
    try {
      const data = await this.requestJson(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(this.settings.unpaywallEmail)}`);
      const location = data?.best_oa_location;
      return location?.url_for_landing_page || location?.url || undefined;
    } catch (_) {
      return undefined;
    }
  }

  async searchCrossrefBibliographic(entry: PdfBibliographyEntry): Promise<PaperRecord | null> {
    if (!entry.rawCitation) return null;
    const key = `crossref-biblio:v1:${normalizeText(entry.rawCitation).slice(0, 220)}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (cached && Date.now() - cached.fetchedAt < ttlMs) return cached.paper;

    return await this.withInflight(key, async () => {
      try {
        const params = new URLSearchParams({
          'query.bibliographic': entry.rawCitation.slice(0, 900),
          rows: '8',
        });
        if (this.settings.unpaywallEmail) params.set('mailto', this.settings.unpaywallEmail);
        const data = await this.requestJson(`https://api.crossref.org/works?${params.toString()}`, this.crossrefHeaders());
        const candidates = (data?.message?.items ?? [])
          .map((msg: any) => this.normalizeCrossrefMessage(msg))
          .filter(Boolean) as PaperRecord[];
        const ranked = candidates
          .map((paper) => ({ paper, score: scoreBibliographyMatch(entry, paper as ReferenceRecord) }))
          .sort((a, b) => b.score - a.score);
        if (!ranked.length || ranked[0].score < 9.3) return null;
        const second = ranked[1]?.score ?? 0;
        if (ranked[0].score < 100 && ranked[0].score - second < 0.8) return null;
        this.cache[key] = { fetchedAt: Date.now(), paper: ranked[0].paper, references: [] };
        return ranked[0].paper;
      } catch (_) {
        return null;
      }
    });
  }

  async enrichReferenceMetadata(paper: ReferenceRecord): Promise<ReferenceRecord> {
    if (usableAbstract(paper.abstract)) return paper;

    const identity = paper.paperId || canonicalDoi(paper.externalIds?.DOI) || canonicalArxiv(paper.externalIds?.ArXiv) || normalizeText(paper.title);
    const key = `reference-details:v3:${identity}`;
    const cached = this.cache[key];
    const ttlMs = this.settings.cacheHours * 60 * 60 * 1000;
    if (cached && Date.now() - cached.fetchedAt < ttlMs && paperIdentityCompatible(paper, cached.paper)) {
      return mergePaperRecords(paper, cached.paper) as ReferenceRecord;
    }

    let enriched: ReferenceRecord = { ...paper };

    // A PDF-native bibliography entry may not have been present in (or matched to) the
    // Semantic Scholar graph. Resolve it lazily from its own identifier/title instead of
    // substituting another graph entry by position.
    if (enriched.pdfReference && !enriched.paperId) {
      try {
        const doi = canonicalDoi(enriched.externalIds?.DOI);
        const arxiv = canonicalArxiv(enriched.externalIds?.ArXiv);
        let resolved: PaperRecord | null = null;
        if (arxiv) resolved = await this.getArxivMetadata(arxiv);
        if (!resolved && doi) resolved = await this.getCrossrefMetadata(doi);
        if (!resolved && enriched.title && !/^Reference \d+$/i.test(enriched.title)) {
          resolved = await this.resolveQuery(enriched.title);
        }
        if (!resolved && enriched.rawCitation) {
          resolved = await this.searchCrossrefBibliographic({
            referenceNumber: enriched.referenceNumber ?? 0,
            rawCitation: enriched.rawCitation,
            titleGuess: !/^Reference \d+$/i.test(enriched.title) ? enriched.title : citationTitleGuess(enriched.rawCitation),
            doi: canonicalDoi(enriched.externalIds?.DOI) || undefined,
            arxiv: canonicalArxiv(enriched.externalIds?.ArXiv) || undefined,
            year: enriched.year ?? citationYear(enriched.rawCitation),
          });
        }
        if (resolved) {
          enriched = {
            ...mergePaperRecords(resolved as ReferenceRecord, enriched),
            referenceNumber: enriched.referenceNumber,
            rawCitation: enriched.rawCitation,
            pdfReference: true,
            bibliographyMarker: enriched.bibliographyMarker,
          };
        }
      } catch (_) {
        // Keep the exact local citation even when enrichment fails.
      }
    }

    if (!enriched.abstract && enriched.paperId) {
      try {
        const candidate = await this.getSemanticScholarPaper(enriched.paperId);
        if (paperIdentityCompatible(enriched, candidate)) enriched = mergePaperRecords(enriched, candidate);
      } catch (_) {
        // Continue through free fallbacks.
      }
    }

    const arxiv = canonicalArxiv(enriched.externalIds?.ArXiv);
    if (!enriched.abstract && arxiv) {
      const candidate = await this.getArxivMetadata(arxiv);
      if (paperIdentityCompatible(enriched, candidate)) enriched = mergePaperRecords(enriched, candidate);
    }

    const doi = canonicalDoi(enriched.externalIds?.DOI);
    if (!enriched.abstract && doi) {
      const candidate = await this.getCrossrefMetadata(doi);
      if (paperIdentityCompatible(enriched, candidate)) enriched = mergePaperRecords(enriched, candidate);
    }

    if (!enriched.abstract && doi) {
      const candidate = await this.getOpenAlexMetadata(doi);
      if (paperIdentityCompatible(enriched, candidate)) enriched = mergePaperRecords(enriched, candidate);
    }

    if (!enriched.abstract && enriched.title) {
      const candidate = await this.searchArxivByTitle(enriched.title);
      if (paperIdentityCompatible(enriched, candidate)) enriched = mergePaperRecords(enriched, candidate);
    }

    if (!enriched.abstract) {
      for (const candidate of this.landingPageCandidates(enriched)) {
        const abstract = await this.getLandingPageAbstract(candidate);
        if (abstract) {
          enriched = { ...enriched, abstract };
          break;
        }
      }
    }

    if (!enriched.abstract && doi) {
      const oaLanding = await this.getUnpaywallLandingPage(doi);
      if (oaLanding) {
        const abstract = await this.getLandingPageAbstract(oaLanding);
        if (abstract) enriched = { ...enriched, abstract };
      }
    }

    if (!enriched.abstract && doi) {
      const abstract = await this.getLandingPageAbstract(`https://doi.org/${doi}`);
      if (abstract) enriched = { ...enriched, abstract };
    }

    enriched.abstract = usableAbstract(enriched.abstract);
    const cachePaper: PaperRecord = { ...enriched };
    delete (cachePaper as any).vaultMatch;
    delete (cachePaper as any).referenceNumber;
    delete (cachePaper as any).contexts;
    delete (cachePaper as any).intents;
    delete (cachePaper as any).isInfluential;
    this.cache[key] = { fetchedAt: Date.now(), paper: cachePaper, references: [] };
    this.pruneCache();
    await this.saveState();
    return enriched;
  }

  buildVaultIndex() {
    const cards = this.app.vault
      .getMarkdownFiles()
      .filter((file) => file.path === `${this.settings.paperCardsFolder}.md` || file.path.startsWith(`${normalizePath(this.settings.paperCardsFolder)}/`))
      .map((file) => {
        const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        return {
          file,
          doi: canonicalDoi(fm.doi),
          arxiv: canonicalArxiv(fm.arxiv),
          title: String(fm.title ?? file.basename),
        };
      });

    const libraryPrefix = `${normalizePath(this.settings.libraryFolder)}/`;
    const pdfs = this.app.vault
      .getFiles()
      .filter((file) => file.extension === 'pdf' && file.path.startsWith(libraryPrefix))
      .map((file) => ({
        file,
        arxiv: canonicalArxiv(extractArxivId(file.basename) ?? undefined),
        title: cleanTitleFromFilename(file.basename),
      }));
    return { cards, pdfs };
  }

  findVaultMatchInIndex(paper: PaperRecord, index: ReturnType<ResearchReaderPlugin['buildVaultIndex']>): VaultMatch {
    const doi = canonicalDoi(paper.externalIds?.DOI);
    const arxiv = canonicalArxiv(paper.externalIds?.ArXiv);
    const normalizedTitle = normalizeText(paper.title);

    let bestTitleCard: { file: TFile; score: number } | null = null;
    for (const card of index.cards) {
      if (doi && card.doi && doi === card.doi) return { inVault: true, paperCard: card.file, reason: 'DOI' };
      if (arxiv && card.arxiv && arxiv === card.arxiv) return { inVault: true, paperCard: card.file, reason: 'arXiv' };
      const score = titleSimilarity(normalizedTitle, card.title);
      if (score >= 0.88 && (!bestTitleCard || score > bestTitleCard.score)) bestTitleCard = { file: card.file, score };
    }
    if (bestTitleCard) return { inVault: true, paperCard: bestTitleCard.file, reason: 'title' };

    let bestPdf: { file: TFile; score: number } | null = null;
    for (const candidate of index.pdfs) {
      if (arxiv && candidate.arxiv && arxiv === candidate.arxiv) return { inVault: true, pdf: candidate.file, reason: 'arXiv PDF' };
      const score = titleSimilarity(normalizedTitle, candidate.title);
      if (score >= 0.86 && (!bestPdf || score > bestPdf.score)) bestPdf = { file: candidate.file, score };
    }
    if (bestPdf) return { inVault: true, pdf: bestPdf.file, reason: 'PDF title' };
    return { inVault: false };
  }

  async attachVaultMatches(refs: PaperRecord[]): Promise<ReferenceRecord[]> {
    const index = this.buildVaultIndex();
    return refs.map((ref) => ({ ...ref, vaultMatch: this.findVaultMatchInIndex(ref, index) }));
  }

  async findVaultMatch(paper: PaperRecord): Promise<VaultMatch> {
    return this.findVaultMatchInIndex(paper, this.buildVaultIndex());
  }

  async downloadReference(paper: PaperRecord): Promise<{ file?: TFile; openedUrl?: string }> {
    await this.ensureFolder(this.settings.inboxFolder);

    const source = await this.findFreePdfSource(paper);
    if (!source) throw new Error('No free open-access source was found for this paper.');

    if (!source.directPdf) {
      this.openExternal(source.url);
      return { openedUrl: source.url };
    }

    const response = await requestUrl({ url: source.url, throw: false, headers: { Accept: 'application/pdf,*/*;q=0.8' } });
    if (response.status < 200 || response.status >= 300) throw new Error(`PDF download failed with HTTP ${response.status}.`);

    if (!isPdfBytes(response.arrayBuffer)) {
      this.openExternal(source.url);
      return { openedUrl: source.url };
    }

    const arxiv = canonicalArxiv(paper.externalIds?.ArXiv);
    const filename = arxiv
      ? `arxiv-${safeFilenamePart(arxiv, 40)}.pdf`
      : `${safeFilenamePart(paper.title, 100)}.pdf`;
    const path = normalizePath(`${this.settings.inboxFolder}/${filename}`);

    const existing = this.app.vault.getFileByPath(path);
    if (existing) return { file: existing };

    const file = await this.app.vault.createBinary(path, response.arrayBuffer);
    return { file };
  }

  async findFreePdfSource(paper: PaperRecord): Promise<{ url: string; directPdf: boolean; provider: string } | null> {
    const arxiv = canonicalArxiv(paper.externalIds?.ArXiv);
    if (arxiv) return { url: `https://arxiv.org/pdf/${arxiv}`, directPdf: true, provider: 'arXiv' };

    const doi = canonicalDoi(paper.externalIds?.DOI);
    if (doi && this.settings.unpaywallEmail) {
      try {
        const data = await this.requestJson(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(this.settings.unpaywallEmail)}`);
        const location = data?.best_oa_location;
        if (location?.url_for_pdf) return { url: location.url_for_pdf, directPdf: true, provider: 'Unpaywall' };
        if (location?.url) return { url: location.url, directPdf: false, provider: 'Unpaywall' };
      } catch (_) {
        // fall through to Semantic Scholar OA URL
      }
    }

    if (paper.openAccessPdf?.url) {
      return { url: paper.openAccessPdf.url, directPdf: /\.pdf(?:$|[?#])/i.test(paper.openAccessPdf.url), provider: 'Semantic Scholar OA' };
    }

    return null;
  }

  async ensureFolder(path: string) {
    const normalized = normalizePath(path);
    if (!normalized) return;
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getFolderByPath(current)) {
        try {
          await this.app.vault.createFolder(current);
        } catch (_) {
          // Another operation may have created it concurrently.
        }
      }
    }
  }


  private pdfDocumentFromObject(root: any): any | null {
    if (!root || typeof root !== 'object') return null;
    const seen = new Set<any>();
    const queue: Array<{ value: any; depth: number }> = [{ value: root, depth: 0 }];
    const keys = ['pdfDocument', 'pdfViewer', 'viewer', 'child', 'component', 'pdfViewerComponent', 'pdfViewerChild', 'viewerComponent', 'embeddedViewer'];
    while (queue.length) {
      const { value, depth } = queue.shift()!;
      if (!value || (typeof value !== 'object' && typeof value !== 'function') || seen.has(value)) continue;
      seen.add(value);
      if (typeof value.getPage === 'function' && Number.isFinite(value.numPages)) return value;
      if (depth >= 5) continue;
      for (const key of keys) {
        try {
          const child = value[key];
          if (child) queue.push({ value: child, depth: depth + 1 });
        } catch (_) {
          // Private Obsidian PDF objects can expose getters that throw while uninitialized.
        }
      }
    }
    return null;
  }

  getPdfDocumentForFile(file: TFile): any | null {
    // Resolve the leaf that owns this exact file first. PDF++'s global helper can lag behind
    // rapid tab switches and previously returned the document from the preceding tab.
    const leaves: any[] = [];
    try {
      for (const leaf of this.app.workspace.getLeavesOfType('pdf') ?? []) if (!leaves.includes(leaf)) leaves.push(leaf);
    } catch (_) {}
    try {
      const recent = this.app.workspace.getMostRecentLeaf?.();
      if (recent && !leaves.includes(recent)) leaves.push(recent);
    } catch (_) {}

    for (const leaf of leaves) {
      const view: any = leaf?.view;
      const viewFile = view?.file ?? view?.viewer?.file ?? view?.viewer?.child?.file;
      if (viewFile?.path !== file.path) continue;
      const doc = this.pdfDocumentFromObject(view);
      if (doc) return doc;
    }

    // PDF++ remains a useful fallback, but only for the currently active PDF. This avoids
    // ever attaching a global document to a background job for another file.
    try {
      if (this.app.workspace.getActiveFile()?.path === file.path) {
        const pdfPlus = (window as any).pdfPlus;
        const doc = pdfPlus?.lib?.getPDFDocument?.();
        if (doc && typeof doc.getPage === 'function' && Number.isFinite(doc.numPages)) return doc;
      }
    } catch (_) {
      // PDF++ is optional.
    }
    return null;
  }

  private async snapshotPdfPages(doc: any): Promise<PdfTextPageSnapshot[]> {
    const count = Number(doc?.numPages ?? 0);
    if (!count) return [];
    const pages: Array<PdfTextPageSnapshot | undefined> = Array(count);
    let cursor = 1;
    const worker = async () => {
      while (cursor <= count) {
        const pageNumber = cursor;
        cursor += 1;
        const page = await doc.getPage(pageNumber);
        const [content, viewport] = await Promise.all([
          page.getTextContent({ includeMarkedContent: false }),
          Promise.resolve(page.getViewport({ scale: 1 })),
        ]);
        pages[pageNumber - 1] = {
          pageNumber,
          width: Number(viewport?.width ?? 0),
          height: Number(viewport?.height ?? 0),
          items: content?.items ?? [],
        };
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, count) }, () => worker()));
    return pages.filter(Boolean) as PdfTextPageSnapshot[];
  }

  private titleFromFirstPage(page: PdfTextPageSnapshot | undefined): string | null {
    return inferPdfTitleFromFirstPage(page);
  }

  /**
   * Load a PDF through Obsidian's public APIs. This is the reliable path for
   * background indexing and for PDFs whose viewer internals are not available.
   * Identity extraction must come from the document bytes, never from a
   * normalized filename convention.
   */
  private async loadPdfDocumentFromVault(file: TFile): Promise<{ doc: any; loadingTask: any }> {
    const [pdfjs, binary] = await Promise.all([
      loadPdfJs(),
      this.app.vault.readBinary(file),
    ]);
    if (!pdfjs?.getDocument) throw new Error('Obsidian PDF.js is unavailable.');
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(binary) });
    try {
      return { doc: await loadingTask.promise, loadingTask };
    } catch (error) {
      try { await loadingTask.destroy?.(); } catch (_) {}
      throw error;
    }
  }

  private async snapshotFromPdfDocument(file: TFile, doc: any): Promise<PdfLocalSnapshot> {
    const [metadata, pages] = await Promise.all([
      Promise.resolve(doc.getMetadata?.()).catch(() => null),
      this.snapshotPdfPages(doc),
    ]);
    const metadataTitle = String(metadata?.info?.Title ?? metadata?.metadata?.get?.('dc:title') ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const firstPageTitle = this.titleFromFirstPage(pages[0]);
    const usableMetadataTitle = usefulTitleQuery(metadataTitle) && !/^(untitled|microsoft word|latex|arxiv)$/i.test(metadataTitle)
      ? metadataTitle
      : null;
    const title = usableMetadataTitle && (!firstPageTitle || identityTitleSimilarity(usableMetadataTitle, firstPageTitle) >= 0.62)
      ? usableMetadataTitle
      : firstPageTitle ?? usableMetadataTitle;
    const firstPageText = (pages[0]?.items ?? []).map((item: any) => String(item?.str ?? '')).join(' ').replace(/\s+/g, ' ').trim();
    const rawEntries = reconstructPdfBibliography(pages);
    const bibliography = rawEntries.length
      ? {
          source: 'pdfjs' as const,
          entries: rawEntries.map((entry) => ({
            ...entry,
            titleGuess: citationTitleGuess(entry.rawCitation),
            doi: extractDoi(entry.rawCitation) ?? undefined,
            arxiv: extractArxivId(entry.rawCitation) ?? undefined,
            year: citationYear(entry.rawCitation),
          })),
        }
      : null;
    return {
      filePath: file.path,
      mtime: file.stat.mtime,
      size: file.stat.size,
      title,
      firstPageText,
      doi: extractDoi(firstPageText) ?? undefined,
      arxiv: extractVersionedArxivId(firstPageText) ?? undefined,
      bibliography,
    };
  }

  async capturePdfSnapshot(file: TFile, force = false): Promise<PdfLocalSnapshot | null> {
    const saved = this.pdfSnapshotCache.get(file.path);
    if (!force && saved && saved.mtime === file.stat.mtime && saved.size === file.stat.size) return saved;
    const cached = this.bibliographyCache.get(file.path);
    const viewerDoc = this.getPdfDocumentForFile(file);
    let owned: { doc: any; loadingTask: any } | null = null;
    try {
      let snapshot: PdfLocalSnapshot;
      if (viewerDoc) {
        try {
          snapshot = await this.snapshotFromPdfDocument(file, viewerDoc);
        } catch (_) {
          owned = await this.loadPdfDocumentFromVault(file);
          snapshot = await this.snapshotFromPdfDocument(file, owned.doc);
        }
      } else {
        owned = await this.loadPdfDocumentFromVault(file);
        snapshot = await this.snapshotFromPdfDocument(file, owned.doc);
      }
      const bibliography = snapshot.bibliography;
      this.bibliographyCache.set(file.path, { mtime: file.stat.mtime, result: bibliography });
      this.pdfSnapshotCache.set(file.path, snapshot);
      return snapshot;
    } catch (error) {
      if (force) console.debug(`Research Reader: could not snapshot ${file.path}`, error);
      if (cached && cached.mtime === file.stat.mtime) {
        return {
          filePath: file.path,
          mtime: file.stat.mtime,
          size: file.stat.size,
          title: null,
          firstPageText: '',
          bibliography: cached.result,
        };
      }
      return null;
    } finally {
      if (owned) {
        try { await owned.loadingTask.destroy?.(); } catch (_) {}
      }
    }
  }

  async extractPdfTitle(file: TFile): Promise<string | null> {
    return (await this.capturePdfSnapshot(file, false))?.title ?? null;
  }

  async getStructuredArxivBibliography(arxivId: string): Promise<PdfBibliographyResult | null> {
    const retrievalId = extractVersionedArxivId(arxivId) ?? canonicalArxiv(arxivId);
    if (!retrievalId) return null;
    const sources = [
      { url: `https://arxiv.org/html/${encodeURIComponent(retrievalId)}`, source: 'arxiv-html' as const },
      { url: `https://ar5iv.labs.arxiv.org/html/${encodeURIComponent(retrievalId)}`, source: 'ar5iv' as const },
      { url: `https://ar5iv.org/html/${encodeURIComponent(retrievalId)}`, source: 'ar5iv' as const },
    ];
    for (const candidate of sources) {
      try {
        const response = await requestUrl({
          url: candidate.url,
          throw: false,
          headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': `ResearchReader/${PLUGIN_VERSION}` },
        });
        if (response.status < 200 || response.status >= 300 || !response.text) continue;
        const doc = new DOMParser().parseFromString(response.text, 'text/html');
        const items = Array.from(doc.querySelectorAll('li.ltx_bibitem, .ltx_bibitem, .ltx_biblist > li, [id^="bib."]')) as HTMLElement[];
        const citationTargets = new Map<string, number>();
        for (const anchor of Array.from(doc.querySelectorAll('a[href^="#"]')) as HTMLAnchorElement[]) {
          if (anchor.closest('li.ltx_bibitem, .ltx_bibitem, .ltx_biblist > li, [id^="bib."]')) continue;
          const target = decodeURIComponent((anchor.getAttribute('href') ?? '').slice(1));
          const numbers = parseCitationNumbers(anchor.textContent);
          if (target && numbers.length === 1 && !citationTargets.has(target)) citationTargets.set(target, numbers[0]);
        }
        const seen = new Set<number>();
        const entries: PdfBibliographyEntry[] = [];
        for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
          const item = items[itemIndex];
          const tag = item.querySelector('.ltx_tag_bibitem, .ltx_tag')?.textContent || item.getAttribute('data-number') || item.id;
          // In-text anchor -> bibliography destination is the strongest numbering source.
          // Author-year labels such as "Hinton et al. [2015]" must never become #2015.
          let number = citationTargets.get(item.id) ?? null;
          if (number == null) {
            const tagNumbers = parseCitationNumbers(tag);
            if (tagNumbers.length === 1) number = tagNumbers[0];
          }
          if (number == null) {
            const trailing = String(item.id || '').match(/(?:bib|ref)[._:-]?(?:bib)?(\d{1,3})$/i) || String(item.id || '').match(/(\d{1,3})$/);
            if (trailing) number = Number(trailing[1]);
          }
          if (number == null) number = itemIndex + 1;
          if (number <= 0 || number > 999 || seen.has(number)) continue;

          let rawCitation = (item.textContent ?? '').replace(/[\u00ad\u200b]/g, '').replace(/\s+/g, ' ').trim();
          rawCitation = rawCitation.replace(/^\s*\[?\s*\d{1,4}\s*\]?\s*/, '').trim();
          if (!rawCitation) continue;

          const titleNode = item.querySelector('.ltx_bib_title, [class*="bib_title"]') as HTMLElement | null;
          const structuredTitle = (titleNode?.textContent ?? '').replace(/[“”"']/g, '').replace(/\s+/g, ' ').trim();
          const titleGuess = isValidReferenceTitle(structuredTitle) ? structuredTitle : citationTitleGuess(rawCitation);
          const links = Array.from(item.querySelectorAll('a[href]')) as HTMLAnchorElement[];
          const doiHref = links.map((a) => a.getAttribute('href') ?? '').find((href) => /doi\.org\//i.test(href));
          const arxivHref = links.map((a) => a.getAttribute('href') ?? '').find((href) => /arxiv\.org\/(?:abs|pdf)\//i.test(href));

          seen.add(number);
          entries.push({
            referenceNumber: number,
            rawCitation,
            titleGuess: titleGuess || undefined,
            doi: (doiHref ? extractDoi(doiHref) : null) ?? extractDoi(rawCitation) ?? undefined,
            arxiv: (arxivHref ? extractArxivId(arxivHref) : null) ?? extractArxivId(rawCitation) ?? undefined,
            year: citationYear(rawCitation),
          });
        }
        entries.sort((a, b) => a.referenceNumber - b.referenceNumber);
        if (entries.length >= 3) {
          const max = entries.at(-1)?.referenceNumber ?? 0;
          const coverage = entries.length / Math.max(1, max);
          if (entries[0].referenceNumber === 1 && (max < 10 || coverage >= 0.8)) return { entries, source: candidate.source };
        }
      } catch (_) {
        // Structured HTML is a best-effort free source; continue to the next source.
      }
    }
    return null;
  }

  async getAr5ivBibliography(arxivId: string): Promise<PdfBibliographyResult | null> {
    // Compatibility wrapper for older call sites.
    return await this.getStructuredArxivBibliography(arxivId);
  }

  async extractPdfBibliography(
    file: TFile,
    force = false,
    snapshot?: PdfLocalSnapshot | null,
    resolvedArxivId?: string,
  ): Promise<PdfBibliographyResult | null> {
    const cached = this.bibliographyCache.get(file.path);
    if (!force && cached && cached.mtime === file.stat.mtime) return cached.result;

    const local = snapshot ?? await this.capturePdfSnapshot(file, force);
    if (local?.bibliography?.entries?.length) {
      this.bibliographyCache.set(file.path, { mtime: file.stat.mtime, result: local.bibliography });
      return local.bibliography;
    }

    // Structured LaTeXML is a fallback for the already-resolved current paper identity.
    // A numeric filename must never select another paper's bibliography.
    const arxivId = resolvedArxivId || local?.arxiv;
    if (arxivId) {
      const structured = await this.getStructuredArxivBibliography(arxivId);
      if (structured?.entries?.length) {
        this.bibliographyCache.set(file.path, { mtime: file.stat.mtime, result: structured });
        return structured;
      }
    }
    this.bibliographyCache.set(file.path, { mtime: file.stat.mtime, result: null });
    return null;
  }

  async canonicalReferencesForFile(
    file: TFile,
    graphReferences: ReferenceRecord[],
    force = false,
    snapshot?: PdfLocalSnapshot | null,
    resolvedArxivId?: string,
  ): Promise<{ references: ReferenceRecord[]; pdfBibliographyCount?: number; bibliographyMethod: ScholarBibliographyMethod; warning?: string }> {
    const bibliography = await this.extractPdfBibliography(file, force, snapshot, resolvedArxivId);
    if (!bibliography?.entries?.length) {
      // Never pretend Semantic Scholar graph position is the PDF bibliography number.
      const graphOnly = graphReferences.map((ref) => ({ ...ref, referenceNumber: undefined, pdfReference: false }));
      return {
        references: graphOnly,
        bibliographyMethod: 'semantic-scholar-graph',
        warning: graphOnly.length
          ? 'PDF bibliography numbering could not be read. Showing Semantic Scholar graph references without bibliography numbers; citation popovers will not guess by graph position.'
          : undefined,
      };
    }

    // Providers can return duplicate graph nodes. Collapse exact identities before the
    // global assignment so one paper cannot enrich multiple bibliography numbers.
    const graphByIdentity = new Map<string, ReferenceRecord>();
    for (const reference of graphReferences) {
      const identity = reference.paperId || canonicalDoi(reference.externalIds?.DOI) ||
        canonicalArxiv(reference.externalIds?.ArXiv) || `${normalizeText(reference.title)}:${reference.year ?? ''}`;
      if (!identity || graphByIdentity.has(identity)) continue;
      graphByIdentity.set(identity, reference);
    }
    const uniqueGraph = Array.from(graphByIdentity.values());
    const weights = bibliography.entries.map((entry) => {
      const scores = uniqueGraph.map((reference) => scoreBibliographyMatch(entry, reference));
      const ranked = [...scores].sort((a, b) => b - a);
      const best = ranked[0] ?? 0;
      const second = ranked[1] ?? 0;
      const exact = best >= 100;
      const strongUnique = exact || (best >= 9.3 && best - second >= 0.8);
      return strongUnique ? scores.map((score) => score >= 9.3 ? score : 0) : scores.map(() => 0);
    });
    const assignment = maximumWeightAssignment(weights);
    const canonical: ReferenceRecord[] = bibliography.entries.map((entry, index) => {
      const graphIndex = assignment[index];
      const score = graphIndex != null ? weights[index]?.[graphIndex] ?? 0 : 0;
      if (graphIndex != null && score > 0) {
        return {
          ...uniqueGraph[graphIndex],
          referenceNumber: entry.referenceNumber,
          rawCitation: entry.rawCitation,
          pdfReference: true,
          matchConfidence: score,
          bibliographyMarker: entry.marker,
        };
      }
      return localReferenceRecord(entry);
    });

    const mismatch = graphReferences.length && graphReferences.length !== canonical.length;
    return {
      references: canonical,
      pdfBibliographyCount: canonical.length,
      bibliographyMethod: bibliography.source,
      warning: mismatch
        ? `Using ${canonical.length} references extracted from the PDF as the source of truth; the scholarly graph contains ${graphReferences.length}. Graph records are used only to enrich matching bibliography entries.`
        : undefined,
    };
  }


  findPdfCitationAnchor(target: EventTarget | null): HTMLAnchorElement | null {
    const element = target instanceof Element ? target : null;
    const anchor = element?.closest('a') as HTMLAnchorElement | null;
    if (!anchor) return null;
    if (!anchor.closest('.annotationLayer')) return null;
    const href = anchor.getAttribute('href') ?? '';
    if (!href.startsWith('#')) return null;

    const destination = decodeURIComponent(href.slice(1));
    const explicitCitation = /^(?:cite[._:-]|bib(?:liography)?[._:-]?|ref(?:erence)?[._:-]?)/i.test(destination);
    const visibleText = [anchor.textContent, anchor.getAttribute('aria-label'), this.extractTextUnderPdfLink(anchor)]
      .filter(Boolean)
      .join(' ');
    const bracketCitation = parseCitationNumbers(visibleText).length > 0;
    return explicitCitation || bracketCitation ? anchor : null;
  }

  extractCitationNumber(anchor: HTMLAnchorElement): number | null {
    const href = decodeURIComponent(anchor.getAttribute('href') ?? '');

    // Explicit numeric destination is strongest because it is independent of text-layer
    // grouping. Semantic destinations such as cite.Hinton2015 intentionally fall through.
    const hrefNumber = numericCitationFromText(href);
    if (hrefNumber != null) return hrefNumber;

    const directCandidates = [
      anchor.textContent,
      anchor.getAttribute('aria-label'),
      anchor.getAttribute('title'),
      anchor.getAttribute('data-contents'),
    ];
    for (const candidate of directCandidates) {
      const number = numericCitationFromText(candidate);
      if (number != null) return number;
    }

    // PDF.js often stores an entire multi-citation such as "[3, 4, 11]" in one text span
    // while each link annotation covers just one number. Recover the clicked number by the
    // annotation's x-position within that span instead of arbitrarily choosing another cite.
    const geometric = this.citationNumberFromGeometry(anchor);
    if (geometric != null) return geometric;

    return numericCitationFromText(this.extractTextUnderPdfLink(anchor));
  }

  citationNumberFromGeometry(anchor: HTMLAnchorElement): number | null {
    const page = anchor.closest('.page');
    if (!page) return null;
    const anchorRect = anchor.getBoundingClientRect();
    const anchorX = (anchorRect.left + anchorRect.right) / 2;
    const anchorY = (anchorRect.top + anchorRect.bottom) / 2;
    const spans = Array.from(page.querySelectorAll('.textLayer span')) as HTMLElement[];
    let best: { number: number; distance: number } | null = null;

    for (const span of spans) {
      const rect = span.getBoundingClientRect();
      if (Math.abs((rect.top + rect.bottom) / 2 - anchorY) > Math.max(10, anchorRect.height * 1.8)) continue;
      if (anchorX < rect.left - 10 || anchorX > rect.right + 10) continue;
      const text = span.textContent ?? '';
      if (!/\d/.test(text)) continue;
      const matches = Array.from(text.matchAll(/\b(\d{1,3})\b/g));
      if (!matches.length) continue;

      for (const match of matches) {
        const number = Number(match[1]);
        if (number <= 0 || number > 9999) continue;
        const charCenter = (match.index ?? 0) + match[0].length / 2;
        const ratio = text.length > 0 ? charCenter / text.length : 0.5;
        const estimatedX = rect.left + Math.max(0, Math.min(1, ratio)) * rect.width;
        const distance = Math.abs(estimatedX - anchorX);
        if (!best || distance < best.distance) best = { number, distance };
      }
    }
    return best && best.distance <= Math.max(18, anchorRect.width * 2.5) ? best.number : null;
  }

  extractTextUnderPdfLink(anchor: HTMLAnchorElement): string {
    const page = anchor.closest('.page');
    if (!page) return '';
    const rect = anchor.getBoundingClientRect();
    const spans = Array.from(page.querySelectorAll('.textLayer span')) as HTMLElement[];
    return spans
      .filter((span) => rectsIntersect(rect, span.getBoundingClientRect(), 2))
      .sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs(ra.top - rb.top) > 3 ? ra.top - rb.top : ra.left - rb.left;
      })
      .map((span) => span.textContent ?? '')
      .join(' ')
      .trim();
  }

  extractCitationContext(anchor: HTMLAnchorElement): string {
    const page = anchor.closest('.page');
    if (!page) return '';
    const rect = anchor.getBoundingClientRect();
    const centerY = (rect.top + rect.bottom) / 2;
    const spans = Array.from(page.querySelectorAll('.textLayer span')) as HTMLElement[];
    const nearby = spans
      .map((span) => ({ span, rect: span.getBoundingClientRect() }))
      .filter(({ rect: r }) => Math.abs((r.top + r.bottom) / 2 - centerY) < Math.max(28, rect.height * 2.5))
      .sort((a, b) => Math.abs(a.rect.top - b.rect.top) > 3 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left)
      .map(({ span }) => span.textContent ?? '')
      .filter(Boolean);
    const text = nearby.join(' ').replace(/\s+/g, ' ').trim();
    return text.length > 900 ? text.slice(0, 900) : text;
  }

  async citationReferencesForActiveFile(): Promise<{ file: TFile; references: ReferenceRecord[] } | null> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'pdf') return null;

    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof ResearchReaderView && view.currentFile?.path === file.path && view.references.length) {
        return { file, references: view.references };
      }
    }

    const prepared = await this.prepareFileData(file, false);
    if (!prepared) return { file, references: [] };
    return { file, references: await this.attachVaultMatches(prepared.references) };
  }

  async citationNumberFromPdfDestination(
    anchor: HTMLAnchorElement,
    file: TFile,
    references: ReferenceRecord[],
  ): Promise<number | null> {
    const href = decodeURIComponent(anchor.getAttribute('href') ?? '');
    const destinationName = href.startsWith('#') ? href.slice(1) : '';
    if (!destinationName || numericCitationFromText(destinationName) != null) return null;
    const doc = this.getPdfDocumentForFile(file);
    if (!doc?.getDestination || !doc?.getPageIndex) return null;
    try {
      const destination = await doc.getDestination(destinationName);
      if (!Array.isArray(destination) || !destination.length) return null;
      const pageIndex = await doc.getPageIndex(destination[0]);
      const pageNumber = Number(pageIndex) + 1;
      const kind = String(destination[1]?.name ?? destination[1] ?? '').toUpperCase();
      let x: number | null = null;
      let y: number | null = null;
      if (kind === 'XYZ') {
        if (destination[2] != null && Number.isFinite(Number(destination[2]))) x = Number(destination[2]);
        if (destination[3] != null && Number.isFinite(Number(destination[3]))) y = Number(destination[3]);
      } else if (kind === 'FITH' || kind === 'FITBH') {
        if (destination[2] != null && Number.isFinite(Number(destination[2]))) y = Number(destination[2]);
      } else if (kind === 'FITV' || kind === 'FITBV') {
        if (destination[2] != null && Number.isFinite(Number(destination[2]))) x = Number(destination[2]);
      }
      if (x == null && y == null) return null;

      const markers = references
        .filter((reference) => reference.referenceNumber != null && reference.bibliographyMarker?.pageNumber === pageNumber)
        .map((reference) => ({ number: reference.referenceNumber!, marker: reference.bibliographyMarker! }));
      return matchBibliographyDestination(markers, { pageNumber, x, y });
    } catch (_) {
      // Not every internal PDF destination is exposed through PDF.js.
    }
    return null;
  }

  scoreCitationReference(anchor: HTMLAnchorElement, reference: ReferenceRecord, detectedNumber: number | null, context: string): number {
    let score = 0;
    const href = decodeURIComponent(anchor.getAttribute('href') ?? '');

    if (detectedNumber != null && reference.referenceNumber === detectedNumber) score += 0.75;

    if (context && reference.contexts?.length) {
      const contextScore = Math.max(...reference.contexts.map((candidate) => contextSimilarity(context, candidate)), 0);
      score += contextScore * 3.5;
    }

    const destScore = destinationSimilarity(href, reference);
    score += destScore * 1.4;

    return score;
  }

  async resolveCitationAnchor(anchor: HTMLAnchorElement): Promise<{ paper: ReferenceRecord; number: number | null } | null> {
    const bundle = await this.citationReferencesForActiveFile();
    if (!bundle?.references.length) return null;

    const destinationNumber = await this.citationNumberFromPdfDestination(anchor, bundle.file, bundle.references);
    const detectedNumber = destinationNumber ?? this.extractCitationNumber(anchor);

    // PDF bibliography numbering is authoritative. Never let Semantic Scholar ordering or
    // fuzzy context matching override an explicit [N] printed in the source PDF.
    if (detectedNumber != null) {
      const direct = bundle.references.find((ref) => ref.referenceNumber === detectedNumber);
      return direct ? { paper: direct, number: detectedNumber } : null;
    }

    // Some internal bibliography links have semantic destinations but no visible numeric
    // label. In that case only, use destination/context similarity among the canonical PDF
    // bibliography entries.
    const context = this.extractCitationContext(anchor);
    const ranked = bundle.references
      .map((reference) => ({ reference, score: this.scoreCitationReference(anchor, reference, null, context) }))
      .sort((a, b) => b.score - a.score);
    if (!ranked.length) return null;
    const best = ranked[0];
    const second = ranked[1]?.score ?? 0;
    if (best.score >= 0.9 && (best.score - second >= 0.12 || best.score >= 1.5)) {
      return { paper: best.reference, number: best.reference.referenceNumber ?? null };
    }
    return null;
  }

  handleCitationMouseOver(event: MouseEvent) {
    if (!this.settings.citationHoverEnabled) return;
    const anchor = this.findPdfCitationAnchor(event.target);
    if (!anchor) return;
    if (event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget)) return;

    this.citationHoveredAnchor = anchor;
    if (this.citationHoverTimer != null) window.clearTimeout(this.citationHoverTimer);
    this.citationPopover.clearCloseTimer();
    this.citationHoverTimer = window.setTimeout(async () => {
      const generation = this.citationPopover.showLoading(anchor, false);
      try {
        const resolved = await this.resolveCitationAnchor(anchor);
        if (this.citationHoveredAnchor !== anchor || !this.citationPopover.isCurrent(generation)) return;
        if (resolved) {
          const paper = resolved.paper.abstract ? resolved.paper : await this.enrichReferenceMetadata(resolved.paper);
          Object.assign(resolved.paper, paper);
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile?.extension === 'pdf') void this.persistReferenceEnrichment(activeFile, resolved.paper);
          if (this.citationHoveredAnchor !== anchor || !this.citationPopover.isCurrent(generation)) return;
          this.citationPopover.renderReference(anchor, paper, resolved.number, false, generation);
        } else this.citationPopover.renderUnresolved(anchor, 'The citation link was detected, but it could not be matched confidently to the current reference graph.', false, generation);
      } catch (error) {
        if (this.citationHoveredAnchor === anchor && this.citationPopover.isCurrent(generation)) this.citationPopover.renderUnresolved(anchor, this.errorMessage(error), false, generation);
      }
    }, this.settings.citationHoverDelayMs);
  }

  handleCitationMouseOut(event: MouseEvent) {
    const anchor = this.findPdfCitationAnchor(event.target);
    if (!anchor) return;
    if (this.citationHoverTimer != null) {
      window.clearTimeout(this.citationHoverTimer);
      this.citationHoverTimer = null;
    }
    const related = event.relatedTarget as Node | null;
    if (related && this.citationPopover.el?.contains(related)) return;
    if (this.citationHoveredAnchor === anchor) this.citationHoveredAnchor = null;
    this.citationPopover.scheduleClose();
  }

  handleCitationClick(event: MouseEvent) {
    const target = event.target as Node | null;
    const anchor = this.findPdfCitationAnchor(event.target);

    // Pinned/nonmodal citation cards follow normal desktop popover behavior:
    // clicking anywhere outside the card dismisses it.
    if (this.citationPopover.el && target && !this.citationPopover.el.contains(target) && !anchor) {
      this.citationPopover.close();
    }

    if (!this.settings.citationClickEnabled) return;
    if (!anchor) return;
    if (this.citationBypassAnchor === anchor) {
      this.citationBypassAnchor = null;
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (this.citationHoverTimer != null) window.clearTimeout(this.citationHoverTimer);

    const generation = this.citationPopover.showLoading(anchor, true);
    void this.resolveCitationAnchor(anchor)
      .then(async (resolved) => {
        if (!this.citationPopover.isCurrent(generation)) return;
        if (resolved) {
          const paper = resolved.paper.abstract ? resolved.paper : await this.enrichReferenceMetadata(resolved.paper);
          Object.assign(resolved.paper, paper);
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile?.extension === 'pdf') void this.persistReferenceEnrichment(activeFile, resolved.paper);
          if (!this.citationPopover.isCurrent(generation)) return;
          this.citationPopover.renderReference(anchor, paper, resolved.number, true, generation);
        } else this.citationPopover.renderUnresolved(anchor, 'The citation link was detected, but it could not be matched confidently. You can still jump to the original bibliography entry.', true, generation);
      })
      .catch((error) => {
        if (this.citationPopover.isCurrent(generation)) this.citationPopover.renderUnresolved(anchor, this.errorMessage(error), true, generation);
      });
  }

  followOriginalPdfLink(anchor: HTMLAnchorElement) {
    this.citationBypassAnchor = anchor;
    anchor.click();
    window.setTimeout(() => {
      if (this.citationBypassAnchor === anchor) this.citationBypassAnchor = null;
    }, 0);
  }

  openExternal(url: string) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }
}

export = ResearchReaderPlugin;
