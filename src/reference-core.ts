export interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

export interface PdfTextPageSnapshot {
  pageNumber: number;
  width: number;
  height: number;
  items: PdfTextItemLike[];
}

export interface BibliographyMarkerLocation {
  pageNumber: number;
  x: number;
  y: number;
  pageWidth: number;
  pageHeight: number;
}

export interface ReconstructedBibliographyEntry {
  referenceNumber: number;
  rawCitation: string;
  marker: BibliographyMarkerLocation;
}

export interface NumberedBibliographyMarker {
  number: number;
  marker: BibliographyMarkerLocation;
}

interface PositionedText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfLine {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  column: 'full' | 'left' | 'right';
  text: string;
  x: number;
  y: number;
  height: number;
}

interface PageLines {
  page: PdfTextPageSnapshot;
  full: PdfLine[];
  left: PdfLine[];
  right: PdfLine[];
}

function normalizedWords(value: string): string[] {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Deliberately stricter than the loose relevance similarity used by the UI.
 * Scholarly identity needs both vocabulary agreement and compatible token order.
 */
export function identityTitleSimilarity(a: string | undefined | null, b: string | undefined | null): number {
  const A = normalizedWords(a ?? '');
  const B = normalizedWords(b ?? '');
  if (!A.length || !B.length) return 0;
  if (A.join(' ') === B.join(' ')) return 1;

  const setA = new Set(A);
  const setB = new Set(B);
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  const union = setA.size + setB.size - intersection;
  const jaccard = union ? intersection / union : 0;
  const longerCoverage = intersection / Math.max(setA.size, setB.size);

  const bigrams = (tokens: string[]) => {
    const result = new Set<string>();
    for (let i = 0; i + 1 < tokens.length; i += 1) result.add(`${tokens[i]}\u0000${tokens[i + 1]}`);
    return result;
  };
  const bigramsA = bigrams(A);
  const bigramsB = bigrams(B);
  let sharedBigrams = 0;
  for (const pair of bigramsA) if (bigramsB.has(pair)) sharedBigrams += 1;
  const bigramDice = bigramsA.size + bigramsB.size
    ? (2 * sharedBigrams) / (bigramsA.size + bigramsB.size)
    : 0;

  return 0.5 * jaccard + 0.3 * longerCoverage + 0.2 * bigramDice;
}

export interface PaperIdentityLike {
  title?: string;
  authors?: Array<{ name?: string }>;
  year?: number;
}

function authorSurname(name: string | undefined): string {
  const parts = normalizedWords(name ?? '').filter((part) => !/^(?:jr|sr|ii|iii|iv)$/.test(part));
  return parts.at(-1) ?? '';
}

/** Guards metadata enrichment from exact-title homonyms with different authors/years. */
export function paperIdentityCompatible(
  paper: PaperIdentityLike | null | undefined,
  candidate: PaperIdentityLike | null | undefined,
  minimumTitleSimilarity = 0.72,
): boolean {
  if (!paper || !candidate) return false;
  if (identityTitleSimilarity(paper.title, candidate.title) < minimumTitleSimilarity) return false;
  if (paper.year != null && candidate.year != null && Math.abs(paper.year - candidate.year) > 1) return false;

  const paperAuthors = new Set((paper.authors ?? []).map((author) => authorSurname(author.name)).filter(Boolean));
  const candidateAuthors = new Set((candidate.authors ?? []).map((author) => authorSurname(author.name)).filter(Boolean));
  if (paperAuthors.size && candidateAuthors.size) {
    let shared = false;
    for (const surname of paperAuthors) if (candidateAuthors.has(surname)) { shared = true; break; }
    if (!shared) return false;
  }
  return true;
}

/** Recursively reads JSON-LD because Semantic Scholar nests Article nodes in @graph arrays. */
export function collectJsonLdAbstractCandidates(value: unknown): string[] {
  const result: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if ((key === 'abstract' || key === 'description') && typeof child === 'string') result.push(child);
      else if (typeof child === 'object' && child != null) visit(child);
    }
  };
  visit(value);
  return result;
}

/** Reconstructs OpenAlex's position-indexed abstract without inventing or summarizing text. */
export function abstractFromInvertedIndex(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const positioned: Array<{ word: string; position: number }> = [];
  for (const [word, rawPositions] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(rawPositions)) continue;
    for (const rawPosition of rawPositions) {
      const position = Number(rawPosition);
      if (word && Number.isInteger(position) && position >= 0 && position <= 100_000) positioned.push({ word, position });
    }
  }
  if (!positioned.length) return undefined;
  positioned.sort((a, b) => a.position - b.position);
  return positioned.map((entry) => entry.word).join(' ').replace(/\s+/g, ' ').trim() || undefined;
}

export interface StoredFileResolutionLike {
  paperId?: string;
  query?: string;
  resolvedAt: number;
  manual?: boolean;
}

/** New identity algorithms re-check automatic bindings while preserving explicit user choices. */
export function migrateAutomaticFileResolutions<T extends StoredFileResolutionLike>(
  resolutions: Record<string, T> | null | undefined,
  storedVersion: number | null | undefined,
  currentVersion: number,
): Record<string, T> {
  const entries = Object.entries(resolutions ?? {});
  if (storedVersion === currentVersion) return Object.fromEntries(entries);
  return Object.fromEntries(entries.filter(([, resolution]) => resolution.manual === true));
}

export function isValidReferenceTitle(value: string | undefined | null): boolean {
  const title = (value ?? '').replace(/\s+/g, ' ').trim();
  if (title.length < 8 || title.length > 300 || !/[A-Za-z]{3}/.test(title)) return false;
  if (/^(?:url\b|https?:\/\/|www\.|doi\b|arxiv\b|pmid\b|isbn\b|issn\b)/i.test(title)) return false;
  if (/^(?:available|retrieved|accessed)\s+(?:at|from)\b/i.test(title)) return false;
  return true;
}

export function extractVersionedArxivId(text: string): string | null {
  let decoded = text;
  try { decoded = decodeURIComponent(text); } catch (_) {}
  const modern = Array.from(decoded.matchAll(/(?:^|[^0-9])(?:arxiv[:\s_-]*)?(\d{4}\.\d{4,5}(?:v\d+)?)(?=$|[^0-9])/gi));
  for (const match of modern) {
    const base = match[1].replace(/v\d+$/i, '');
    const parts = base.match(/^(\d{2})(\d{2})\.(\d{4,5})$/);
    if (!parts) continue;
    const year = Number(parts[1]);
    const month = Number(parts[2]);
    if (month < 1 || month > 12 || (year === 7 && month < 4) || year < 7 || year > 99) continue;
    return match[1];
  }
  const legacy = decoded.match(/(?:^|[^A-Za-z0-9])(?:arxiv[:\s_-]*)?([a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)(?=$|[^0-9])/i);
  return legacy?.[1] ?? null;
}

export function arxivFilenameHint(basename: string): { id: string; strength: 'strong' | 'weak' } | null {
  const versioned = extractVersionedArxivId(basename);
  if (!versioned) return null;
  const escaped = versioned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const strong = new RegExp(`(?:^|[-_\\s])arxiv[-_\\s:]*${escaped}(?=$|[-_\\s.]|\\.pdf$)`, 'i').test(basename);
  return { id: versioned, strength: strong ? 'strong' : 'weak' };
}

export function scholarlyIdentifierMatches(
  request: string,
  paper: { paperId?: string; doi?: string; arxiv?: string } | null | undefined,
): boolean {
  if (!paper) return false;
  const canonicalDoi = (value?: string) => (value ?? '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/i, '');
  const canonicalArxiv = (value?: string) => (value ?? '').trim().toLowerCase().replace(/^arxiv:\s*/i, '').replace(/v\d+$/i, '');
  const separator = request.indexOf(':');
  const kind = separator >= 0 ? request.slice(0, separator) : '';
  const value = separator >= 0 ? request.slice(separator + 1) : request;
  if (/^arxiv$/i.test(kind)) return canonicalArxiv(paper.arxiv) === canonicalArxiv(value);
  if (/^doi$/i.test(kind)) return canonicalDoi(paper.doi) === canonicalDoi(value);
  if (/^[0-9a-f]{40}$/i.test(request)) return paper.paperId === request;
  return true;
}

export function parseCitationNumbers(text: string | undefined | null): number[] {
  if (!text) return [];
  const normalized = text.replace(/\]\s*[\u2012\u2013\u2014-]\s*\[/g, '-');
  const result: number[] = [];
  const seen = new Set<number>();
  for (const bracket of normalized.matchAll(/\[\s*([^\]]{1,100})\s*\]/g)) {
    for (const part of bracket[1].split(/\s*[,;]\s*/)) {
      const range = part.match(/^(\d{1,3})\s*[\u2012\u2013\u2014-]\s*(\d{1,3})$/);
      if (range) {
        const start = Number(range[1]);
        const end = Number(range[2]);
        if (start > 0 && end >= start && end - start <= 100) {
          for (let number = start; number <= end; number += 1) {
            if (!seen.has(number)) { seen.add(number); result.push(number); }
          }
        }
        continue;
      }
      const single = part.match(/^(\d{1,3})$/);
      const number = single ? Number(single[1]) : 0;
      if (number > 0 && !seen.has(number)) { seen.add(number); result.push(number); }
    }
  }
  return result;
}

function positionItems(page: PdfTextPageSnapshot): PositionedText[] {
  return (page.items ?? [])
    .filter((item) => typeof item?.str === 'string' && item.str!.trim() && Array.isArray(item.transform))
    .map((item) => ({
      text: String(item.str).replace(/\s+/g, ' ').trim(),
      x: Number(item.transform?.[4] ?? 0),
      y: Number(item.transform?.[5] ?? 0),
      width: Math.max(0, Number(item.width ?? 0)),
      height: Math.max(1, Math.abs(Number(item.height ?? item.transform?.[3] ?? 8))),
    }));
}

export function inferPdfTitleFromFirstPage(page: PdfTextPageSnapshot | undefined): string | null {
  if (!page) return null;
  const items = positionItems(page).filter((item) => item.text.length >= 2 && (!page.height || item.y >= page.height * 0.48));
  if (!items.length) return null;
  const rows: Array<{ y: number; height: number; items: PositionedText[] }> = [];
  for (const item of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
    let row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= Math.max(2.5, item.height * 0.35));
    if (!row) { row = { y: item.y, height: item.height, items: [] }; rows.push(row); }
    row.items.push(item);
    row.height = Math.max(row.height ?? 0, item.height);
  }
  const rowData = rows
    .sort((a, b) => b.y - a.y)
    .map((row) => {
      const heights = row.items.map((item) => item.height).sort((a, b) => a - b);
      const medianHeight = heights[Math.floor(heights.length / 2)] ?? row.height;
      const text = row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(' ')
        .replace(/10\.\d{4,9}\/[A-Z0-9._;()/:+-]+/gi, ' ')
        .replace(/\b97[89][-\d]+(?:\/\d+)?(?:\/\$[\d.]+)?\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return { y: row.y, height: medianHeight, text };
    });

  const candidates: Array<{ text: string; score: number; y: number }> = [];
  for (let start = 0; start < rowData.length; start += 1) {
    for (let count = 1; count <= 3 && start + count <= rowData.length; count += 1) {
      const selected = rowData.slice(start, start + count);
      const largest = Math.max(...selected.map((row) => row.height));
      const smallest = Math.min(...selected.map((row) => row.height));
      if (smallest < largest * 0.68) continue;
      const text = selected.map((row) => row.text).join(' ').replace(/\s+/g, ' ').trim();
      const alphabeticWords = normalizedWords(text).filter((word) => /^[a-z]{3,}$/.test(word));
      if (alphabeticWords.length < 3 || text.length < 12 || text.length > 300) continue;
      if (/\b(?:doi|isbn|issn|copyright|all rights reserved|authorized licensed|downloaded on)\b/i.test(text)) continue;
      if (/^(?:abstract|arxiv|proceedings|ieee|acm)\b/i.test(text) || /[@{}]/.test(text)) continue;
      const averageSize = selected.reduce((sum, row) => sum + row.height, 0) / selected.length;
      const uppercaseSingleLineBonus = count === 1 && /[A-Z]{3}/.test(text) && text === text.toUpperCase() ? 2 : 0;
      candidates.push({ text, score: averageSize + count * 0.18 + uppercaseSingleLineBonus, y: selected[0].y });
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.y - a.y || b.text.length - a.text.length);
  return candidates[0]?.text ?? null;
}

function makeLines(page: PdfTextPageSnapshot, items: PositionedText[], column: PdfLine['column']): PdfLine[] {
  const rows: Array<{ y: number; height: number; items: PositionedText[] }> = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const tolerance = Math.max(1.8, Math.min(4.8, item.height * 0.5));
    let row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (!row) {
      row = { y: item.y, height: item.height, items: [] };
      rows.push(row);
    }
    row.items.push(item);
    row.y = (row.y * (row.items.length - 1) + item.y) / row.items.length;
    row.height = Math.max(row.height, item.height);
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => {
      const sorted = row.items.sort((a, b) => a.x - b.x);
      return {
        pageNumber: page.pageNumber,
        pageWidth: page.width,
        pageHeight: page.height,
        column,
        text: sorted.map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim(),
        x: Math.min(...sorted.map((item) => item.x)),
        y: row.y,
        height: row.height,
      } satisfies PdfLine;
    })
    .filter((line) => !!line.text);
}

function pageLines(page: PdfTextPageSnapshot): PageLines {
  const items = positionItems(page);
  const center = page.width / 2;
  // Assign by item centre. A bibliography marker and its citation text stay in their
  // physical column even when the opposite column has only one final reference.
  const left = items.filter((item) => item.x + item.width / 2 < center);
  const right = items.filter((item) => item.x + item.width / 2 >= center);
  return {
    page,
    full: makeLines(page, items, 'full'),
    left: makeLines(page, left, 'left'),
    right: makeLines(page, right, 'right'),
  };
}

function markerNumber(line: string): number | null {
  const match = line.match(/^\s*(?:\[\s*(\d{1,3})\s*\]|(\d{1,3})[.)])(?:\s+|$)/);
  const number = match ? Number(match[1] ?? match[2]) : 0;
  return number > 0 && number <= 999 ? number : null;
}

function withoutMarker(line: string): string {
  return line.replace(/^\s*(?:\[\s*\d{1,3}\s*\]|\d{1,3}[.)])\s*/, '').trim();
}

function isBibliographyHeading(line: string): boolean {
  const compact = line
    .replace(/^\s*(?:\d+|[ivxlcdm]+)[.):.\s-]*/i, '')
    .replace(/[^A-Za-z]/g, '')
    .toLowerCase();
  return compact === 'references' || compact === 'bibliography';
}

function isBibliographyFurniture(line: string): boolean {
  const text = line.trim();
  return !text ||
    /^(?:references|bibliography|acknowledg(?:e)?ments?)$/i.test(text) ||
    /^authorized licensed use limited to:/i.test(text) ||
    /^downloaded on .* restrictions apply/i.test(text) ||
    /^\d{1,3}$/.test(text);
}

function isBiographyStart(line: string): boolean {
  return /\b(?:is currently (?:a|an)|is a ph\.?d\.? candidate|received (?:the|his|her) [bms]\.?[a-z]*\.? degree|research interests include)\b/i.test(line);
}

function appendCitationPart(parts: string[], line: string): void {
  const cleaned = line.replace(/[\u00ad\u200b]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || /^\d+$/.test(cleaned) || isBibliographyFurniture(cleaned)) return;
  const previous = parts.at(-1) ?? '';
  if (previous.endsWith('-') && /^[a-z]/.test(cleaned)) parts[parts.length - 1] = previous.slice(0, -1) + cleaned;
  else parts.push(cleaned);
}

/** Reconstructs bibliography order from page geometry, keeping marker coordinates. */
export function reconstructPdfBibliography(pages: PdfTextPageSnapshot[]): ReconstructedBibliographyEntry[] {
  if (!pages.length) return [];
  const layouts = [...pages].sort((a, b) => a.pageNumber - b.pageNumber).map(pageLines);

  let heading: PdfLine | null = null;
  for (const layout of layouts) {
    for (const line of [...layout.full, ...layout.left, ...layout.right]) {
      if (!isBibliographyHeading(line.text)) continue;
      if (!heading || line.pageNumber > heading.pageNumber || (line.pageNumber === heading.pageNumber && line.y < heading.y)) heading = line;
    }
  }

  const startPage = heading?.pageNumber ?? Math.max(1, layouts.at(-1)!.page.pageNumber - 11);
  const relevant = layouts.filter((layout) => layout.page.pageNumber >= startPage);
  const hasTwoColumns = relevant.some((layout) =>
    layout.left.some((line) => markerNumber(line.text) != null) &&
    layout.right.some((line) => markerNumber(line.text) != null),
  );

  const ordered: PdfLine[] = [];
  for (const layout of relevant) {
    if (hasTwoColumns) {
      const left = heading && layout.page.pageNumber === heading.pageNumber
        ? layout.left.filter((line) => line.y < heading!.y - Math.max(2, heading!.height * 0.3))
        : layout.left;
      // The right column can start above a left-column References heading. In reading
      // order it still follows the complete left column, so retain all of it.
      ordered.push(...left, ...layout.right);
    } else {
      const lines = heading && layout.page.pageNumber === heading.pageNumber
        ? layout.full.filter((line) => line.y < heading!.y - Math.max(2, heading!.height * 0.3))
        : layout.full;
      ordered.push(...lines);
    }
  }

  type Block = { number: number; parts: string[]; marker: BibliographyMarkerLocation };
  const blocks: Block[] = [];
  let current: Block | null = null;
  for (const line of ordered) {
    if (current && isBiographyStart(line.text)) break;
    const number = markerNumber(line.text);
    if (number != null) {
      if (current) blocks.push(current);
      current = {
        number,
        parts: [],
        marker: {
          pageNumber: line.pageNumber,
          x: line.x,
          y: line.y,
          pageWidth: line.pageWidth,
          pageHeight: line.pageHeight,
        },
      };
      appendCitationPart(current.parts, withoutMarker(line.text));
    } else if (current) {
      appendCitationPart(current.parts, line.text);
    }
  }
  if (current) blocks.push(current);
  if (!blocks.length) return [];

  const candidates: Block[][] = [];
  for (let start = 0; start < blocks.length; start += 1) {
    if (blocks[start].number !== 1) continue;
    const run: Block[] = [];
    const seen = new Set<number>();
    let last = 0;
    for (let index = start; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (seen.has(block.number)) continue;
      if (!run.length || (block.number > last && block.number - last <= 5)) {
        run.push(block);
        seen.add(block.number);
        last = block.number;
      } else if (block.number <= 3 && run.length >= 3) break;
    }
    if (run.length >= 3) candidates.push(run);
  }
  if (!candidates.length) return [];
  candidates.sort((a, b) => {
    const aMax = a.at(-1)?.number ?? 0;
    const bMax = b.at(-1)?.number ?? 0;
    const aCoverage = a.length / Math.max(1, aMax);
    const bCoverage = b.length / Math.max(1, bMax);
    return (b.length + bCoverage * 8 + bMax * 0.02) - (a.length + aCoverage * 8 + aMax * 0.02);
  });
  const best = candidates[0];
  const maxNumber = best.at(-1)?.number ?? 0;
  const coverage = best.length / Math.max(1, maxNumber);
  if (best[0]?.number !== 1 || best.length < 3 || (maxNumber >= 10 && coverage < 0.72)) return [];

  const byNumber = new Map(best.map((block) => [block.number, block]));
  const fallbackMarker = best[0].marker;
  const result: ReconstructedBibliographyEntry[] = [];
  for (let number = 1; number <= maxNumber; number += 1) {
    const block = byNumber.get(number);
    result.push({
      referenceNumber: number,
      rawCitation: block?.parts.join(' ').replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').trim() ?? '',
      marker: block?.marker ?? fallbackMarker,
    });
  }
  return result;
}

export function matchBibliographyDestination(
  markers: NumberedBibliographyMarker[],
  destination: { pageNumber: number; x?: number | null; y?: number | null },
): number | null {
  const x = destination.x ?? null;
  const y = destination.y ?? null;
  if (x == null && y == null) return null;
  const candidates = markers
    .filter((candidate) => candidate.marker.pageNumber === destination.pageNumber)
    .map((candidate) => {
      const marker = candidate.marker;
      const rawX = x == null ? 0 : Math.abs(marker.x - x);
      const rawY = y == null ? 0 : Math.abs(marker.y - y);
      const dx = rawX / Math.max(1, marker.pageWidth);
      const dy = rawY / Math.max(1, marker.pageHeight);
      return { candidate, distance: Math.hypot(dx, dy), rawX, rawY };
    })
    .sort((a, b) => a.distance - b.distance);
  if (!candidates.length) return null;
  const best = candidates[0];
  const second = candidates[1];
  if (x != null && y != null) {
    if (best.rawX <= 45 && best.rawY <= 28 && (!second || second.distance - best.distance >= 0.008)) return best.candidate.number;
  } else if (y != null) {
    if (best.rawY <= 14 && (!second || second.rawY - best.rawY >= 8)) return best.candidate.number;
  } else if (x != null && best.rawX <= 30 && (!second || second.rawX - best.rawX >= 15)) {
    return best.candidate.number;
  }
  return null;
}

/** Maximum-weight one-to-one row/column assignment (Hungarian algorithm). */
export function maximumWeightAssignment(weights: number[][]): Array<number | null> {
  const rows = weights.length;
  const columns = Math.max(0, ...weights.map((row) => row.length));
  if (!rows || !columns) return Array(rows).fill(null);
  const size = Math.max(rows, columns);
  const maxWeight = Math.max(0, ...weights.flat());
  const cost = Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) => maxWeight - (weights[row]?.[column] ?? 0)),
  );

  const u = Array(size + 1).fill(0);
  const v = Array(size + 1).fill(0);
  const p = Array(size + 1).fill(0);
  const way = Array(size + 1).fill(0);
  for (let i = 1; i <= size; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(size + 1).fill(Number.POSITIVE_INFINITY);
    const used = Array(size + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= size; j += 1) {
        if (used[j]) continue;
        const current = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (current < minv[j]) { minv[j] = current; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= size; j += 1) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignment: Array<number | null> = Array(rows).fill(null);
  for (let column = 1; column <= size; column += 1) {
    const row = p[column] - 1;
    const target = column - 1;
    if (row >= 0 && row < rows && target < columns && (weights[row]?.[target] ?? 0) > 0) assignment[row] = target;
  }
  return assignment;
}
