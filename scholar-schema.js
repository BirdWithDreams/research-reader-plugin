"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCHOLAR_PAPERS_DIR = exports.SCHOLAR_INDEX_PATH = exports.SCHOLAR_ROOT = exports.SCHOLAR_SCHEMA_VERSION = void 0;
exports.canonicalScholarDoi = canonicalScholarDoi;
exports.canonicalScholarArxiv = canonicalScholarArxiv;
exports.normalizeScholarTitle = normalizeScholarTitle;
exports.normalizeScholarIdentifiers = normalizeScholarIdentifiers;
exports.SCHOLAR_SCHEMA_VERSION = 1;
exports.SCHOLAR_ROOT = '.scholar';
exports.SCHOLAR_INDEX_PATH = `${exports.SCHOLAR_ROOT}/index.json`;
exports.SCHOLAR_PAPERS_DIR = `${exports.SCHOLAR_ROOT}/papers`;
function canonicalScholarDoi(value) {
    return (value ?? '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '')
        .replace(/^doi:\s*/i, '');
}
function canonicalScholarArxiv(value) {
    return (value ?? '')
        .trim()
        .toLowerCase()
        .replace(/^arxiv:\s*/i, '')
        .replace(/v\d+$/i, '');
}
function normalizeScholarTitle(value) {
    return (value ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}
function normalizeScholarIdentifiers(ids = {}) {
    const doi = canonicalScholarDoi(ids.doi);
    const arxiv = canonicalScholarArxiv(ids.arxiv);
    const semanticScholar = String(ids.semantic_scholar ?? '').trim();
    return {
        ...(doi ? { doi } : {}),
        ...(arxiv ? { arxiv } : {}),
        ...(semanticScholar ? { semantic_scholar: semanticScholar } : {}),
    };
}
