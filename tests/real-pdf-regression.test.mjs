import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { identityTitleSimilarity, inferPdfTitleFromFirstPage, reconstructPdfBibliography } from '../dist/reference-core.js';

const localVaultFixtures = path.resolve(process.cwd(), '..', 'fondation-models-research', '_library', 'Papers');
const fixtureRoot = process.env.RESEARCH_READER_FIXTURE_ROOT || (fs.existsSync(localVaultFixtures) ? localVaultFixtures : '');
if (!fixtureRoot) {
  console.log('real-PDF.js regression tests: SKIP (set RESEARCH_READER_FIXTURE_ROOT)');
  process.exit(0);
}

async function pdfPages(pdfPath) {
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await getDocument({ data }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const [content, viewport] = await Promise.all([
      page.getTextContent({ includeMarkedContent: false }),
      Promise.resolve(page.getViewport({ scale: 1 })),
    ]);
    pages.push({
      pageNumber,
      width: viewport.width,
      height: viewport.height,
      items: content.items,
    });
  }
  await doc.destroy();
  return pages;
}

const fixtures = [
  ['weng-2025-multimodal-sentiment-analysis-missing-modality.pdf', 37, 'Enhancing Multimodal Sentiment Analysis for Missing Modality through Self-Distillation and Unified Modality Cross-Attention', 'MissModal: Increasing Robustness to Missing Modality in Multimodal Sentiment Analysis'],
  ['hu-2023-teacher-student-architecture-knowledge-distillation-survey.pdf', 207, 'Teacher-Student Architecture for Knowledge Distillation: A Survey', 'Student-Oriented Teacher Knowledge Refinement for Knowledge Distillation'],
  ['park-2019-relational-knowledge-distillation.pdf', 48, 'Relational Knowledge Distillation', null],
  ['thoker-2019-cross-modal-knowledge-distillation-action-recognition.pdf', 28, 'Cross-Modal Knowledge Distillation for Action Recognition', null],
];

for (const [filename, expected, expectedTitle, knownWrongTitle] of fixtures) {
  const pdfPath = path.join(fixtureRoot, filename);
  assert.ok(fs.existsSync(pdfPath), `missing real-PDF fixture: ${pdfPath}`);
  const pages = await pdfPages(pdfPath);
  const inferredTitle = inferPdfTitleFromFirstPage(pages[0]);
  assert.ok(identityTitleSimilarity(inferredTitle, expectedTitle) >= 0.72, `${filename} title: ${inferredTitle}`);
  if (knownWrongTitle) assert.ok(identityTitleSimilarity(inferredTitle, knownWrongTitle) < 0.72, `${filename} rejects known wrong binding`);
  const bibliography = reconstructPdfBibliography(pages);
  assert.equal(bibliography.length, expected, `${filename} reference count`);
  assert.deepEqual(
    bibliography.map((entry) => entry.referenceNumber),
    Array.from({ length: expected }, (_, index) => index + 1),
    `${filename} sequential numbering`,
  );
  if (filename.startsWith('hu-')) assert.doesNotMatch(bibliography.at(-1).rawCitation, /Chengming Hu is currently/i);
  if (filename.startsWith('park-')) {
    assert.ok(bibliography.at(-1).marker.x > bibliography.at(-1).marker.pageWidth / 2);
    assert.match(bibliography.at(-1).rawCitation, /Picking deep filter responses/i);
  }
  console.log(`${filename}: ${bibliography.length}/${expected}`);
}

console.log('real-PDF.js regression tests: OK');
