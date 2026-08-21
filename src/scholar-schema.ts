export const SCHOLAR_SCHEMA_VERSION = 1;
export const SCHOLAR_ROOT = '.scholar';
export const SCHOLAR_INDEX_PATH = `${SCHOLAR_ROOT}/index.json`;
export const SCHOLAR_PAPERS_DIR = `${SCHOLAR_ROOT}/papers`;

export type ScholarResolutionStatus = 'resolved' | 'partial' | 'unresolved';
export type ScholarBibliographyMethod =
  | 'arxiv-html'
  | 'ar5iv'
  | 'pdfjs'
  | 'rendered-dom'
  | 'semantic-scholar-graph'
  | 'legacy-semantic-scholar-cache';

export interface ScholarIdentifiers {
  doi?: string;
  arxiv?: string;
  semantic_scholar?: string;
}

export interface ScholarAuthor {
  name: string;
  semantic_scholar_id?: string;
}

export interface ScholarUrls {
  canonical?: string;
  pdf?: string;
}

export interface ScholarPaperData {
  title: string;
  authors: ScholarAuthor[];
  year?: number;
  venue?: string;
  abstract?: string;
  identifiers: ScholarIdentifiers;
  urls?: ScholarUrls;
}

export interface ScholarPdfFile {
  path: string;
  mtime: number;
  size: number;
}

export interface ScholarRawReference {
  title?: string;
  authors?: ScholarAuthor[];
  year?: number;
  identifiers?: ScholarIdentifiers;
}

export interface ScholarResolvedReference {
  status: ScholarResolutionStatus;
  method?: string;
  title?: string;
  authors?: ScholarAuthor[];
  year?: number;
  venue?: string;
  abstract?: string;
  identifiers: ScholarIdentifiers;
  urls?: ScholarUrls;
}

export interface ScholarReference {
  number?: number;
  raw_citation?: string;
  raw: ScholarRawReference;
  resolved: ScholarResolvedReference;
}

export interface ScholarBibliography {
  method: ScholarBibliographyMethod;
  numbered: boolean;
  indexed_at: string;
  total: number;
  resolved: number;
  references: ScholarReference[];
}

export interface ScholarPaperManifest {
  schema_version: typeof SCHOLAR_SCHEMA_VERSION;
  record_id: string;
  previous_record_ids: string[];
  paper: ScholarPaperData;
  source: {
    pdf_files: ScholarPdfFile[];
    created_at: string;
    updated_at: string;
  };
  bibliography: ScholarBibliography;
}

export interface ScholarPaperIndexEntry {
  data_file: string;
  title: string;
  year?: number;
  identifiers: ScholarIdentifiers;
  pdf_paths: string[];
  references: {
    total: number;
    resolved: number;
    numbered: boolean;
  };
}

export interface ScholarIndex {
  schema_version: typeof SCHOLAR_SCHEMA_VERSION;
  generated_at: string;
  papers: Record<string, ScholarPaperIndexEntry>;
  record_aliases: Record<string, string>;
  lookup: {
    doi: Record<string, string>;
    arxiv: Record<string, string>;
    semantic_scholar: Record<string, string>;
    pdf_path: Record<string, string>;
    title: Record<string, string[]>;
  };
  reference_lookup: {
    doi: Record<string, string[]>;
    arxiv: Record<string, string[]>;
    semantic_scholar: Record<string, string[]>;
  };
}

export interface ScholarUpsertInput {
  file: ScholarPdfFile;
  paper: ScholarPaperData;
  bibliography: ScholarBibliography;
  /** Explicit user refresh: replace stale canonical data even when the new list is smaller. */
  replaceBibliography?: boolean;
}

export function canonicalScholarDoi(value?: string): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
    .replace(/^doi:\s*/i, '');
}

export function canonicalScholarArxiv(value?: string): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^arxiv:\s*/i, '')
    .replace(/v\d+$/i, '');
}

export function normalizeScholarTitle(value?: string): string {
  return (value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizeScholarIdentifiers(ids: ScholarIdentifiers = {}): ScholarIdentifiers {
  const doi = canonicalScholarDoi(ids.doi);
  const arxiv = canonicalScholarArxiv(ids.arxiv);
  const semanticScholar = String(ids.semantic_scholar ?? '').trim();
  return {
    ...(doi ? { doi } : {}),
    ...(arxiv ? { arxiv } : {}),
    ...(semanticScholar ? { semantic_scholar: semanticScholar } : {}),
  };
}
