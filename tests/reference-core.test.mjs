import assert from 'node:assert/strict';
import {
  abstractFromInvertedIndex,
  arxivFilenameHint,
  collectJsonLdAbstractCandidates,
  identityTitleSimilarity,
  isValidReferenceTitle,
  matchBibliographyDestination,
  maximumWeightAssignment,
  migrateAutomaticFileResolutions,
  paperIdentityCompatible,
  parseCitationNumbers,
  reconstructPdfBibliography,
  scholarlyIdentifierMatches,
} from '../dist/reference-core.js';

assert.ok(identityTitleSimilarity(
  'Teacher-Student Architecture for Knowledge Distillation: A Survey',
  'Teacher-Student Architecture for Knowledge Distillation: A Survey',
) > 0.99);
assert.ok(identityTitleSimilarity(
  'Teacher-Student Architecture for Knowledge Distillation: A Survey',
  'Student-Oriented Teacher Knowledge Refinement for Knowledge Distillation',
) < 0.62);
assert.ok(identityTitleSimilarity(
  'Enhancing Multimodal Sentiment Analysis for Missing Modality through Self-Distillation and Unified Modality Cross-Attention',
  'MissModal: Increasing Robustness to Missing Modality in Multimodal Sentiment Analysis',
) < 0.72);
assert.equal(isValidReferenceTitle('URL http://arxiv.org/abs/2401.00001'), false);
assert.equal(isValidReferenceTitle('A real paper title about robust representations'), true);

assert.deepEqual(parseCitationNumbers('[3, 4, 11]'), [3, 4, 11]);
assert.deepEqual(parseCitationNumbers('[15-19]'), [15, 16, 17, 18, 19]);
assert.deepEqual(parseCitationNumbers('[1]–[4]'), [1, 2, 3, 4]);
assert.deepEqual(parseCitationNumbers('Hinton et al. [2015]'), []);

assert.deepEqual(arxivFilenameHint('arxiv-2307.10184.pdf'), { id: '2307.10184', strength: 'strong' });
assert.deepEqual(arxivFilenameHint('2307.10184.pdf'), { id: '2307.10184', strength: 'weak' });
assert.equal(scholarlyIdentifierMatches('ARXIV:2412.11276', { arxiv: '2412.11276v2' }), true);
assert.equal(scholarlyIdentifierMatches('ARXIV:2412.11276', { arxiv: '1707.01219' }), false);
assert.equal(scholarlyIdentifierMatches('DOI:10.1000/CORRECT', { doi: '10.1000/wrong' }), false);

const modelCompression2006 = {
  title: 'Model compression',
  authors: [{ name: 'Cristian Bucila' }, { name: 'Rich Caruana' }],
  year: 2006,
};
assert.equal(paperIdentityCompatible(modelCompression2006, {
  title: 'Model Compression',
  authors: [{ name: 'Arhum Ishtiaq' }, { name: 'Sara Mahmood' }],
  year: 2021,
}), false);
assert.equal(paperIdentityCompatible(modelCompression2006, {
  title: 'Model compression',
  authors: [{ name: 'C. Buciluǎ' }, { name: 'R. Caruana' }],
  year: 2006,
}), true);

const semanticScholarJsonLd = {
  '@graph': [
    { '@type': 'BreadcrumbList' },
    [{ '@type': 'Article', abstract: 'This is the full Model compression abstract text and it is deliberately long enough to be usable by the reader.' }],
  ],
};
assert.deepEqual(collectJsonLdAbstractCandidates(semanticScholarJsonLd), [
  'This is the full Model compression abstract text and it is deliberately long enough to be usable by the reader.',
]);
assert.equal(abstractFromInvertedIndex({
  Often: [0],
  the: [1, 4],
  best: [2],
  models: [3],
  work: [5],
}), 'Often the best models the work');

const storedResolutions = {
  'wrong-auto.pdf': { paperId: 'wrong', resolvedAt: 1, manual: false },
  'chosen-manually.pdf': { paperId: 'chosen', resolvedAt: 2, manual: true },
};
assert.deepEqual(migrateAutomaticFileResolutions(storedResolutions, 1, 2), {
  'chosen-manually.pdf': storedResolutions['chosen-manually.pdf'],
});
assert.deepEqual(migrateAutomaticFileResolutions(storedResolutions, 2, 2), storedResolutions);

// A row-wise greedy matcher would assign row 0 -> col 0 and strand row 1. The global
// assignment instead finds the larger total score.
assert.deepEqual(maximumWeightAssignment([[9, 8], [8, 0]]), [1, 0]);

const item = (str, x, y, width = 20, height = 10) => ({ str, transform: [height, 0, 0, height, x, y], width, height });
const synthetic = [{
  pageNumber: 1,
  width: 600,
  height: 800,
  items: [
    item('References', 50, 740, 70),
    item('[1]', 50, 700), item('First citation.', 75, 700, 120),
    item('[2]', 50, 680), item('Second citation.', 75, 680, 120),
    item('[3]', 50, 660), item('Third citation.', 75, 660, 120),
    item('[4]', 320, 700), item('Fourth citation.', 345, 700, 120),
    item('[5]', 320, 680), item('Fifth citation.', 345, 680, 120),
    item('[6]', 320, 660), item('Sixth citation.', 345, 660, 120),
  ],
}];
const reconstructed = reconstructPdfBibliography(synthetic);
assert.deepEqual(reconstructed.map((entry) => entry.referenceNumber), [1, 2, 3, 4, 5, 6]);
assert.ok(reconstructed[3].marker.x > 300);

const sharedRowMarkers = [
  { number: 20, marker: { pageNumber: 9, x: 50, y: 400, pageWidth: 600, pageHeight: 800 } },
  { number: 38, marker: { pageNumber: 9, x: 310, y: 400, pageWidth: 600, pageHeight: 800 } },
];
assert.equal(matchBibliographyDestination(sharedRowMarkers, { pageNumber: 9, x: 309, y: 400 }), 38);
assert.equal(matchBibliographyDestination(sharedRowMarkers, { pageNumber: 9, y: 400 }), null);

console.log('reference-core tests: OK');
