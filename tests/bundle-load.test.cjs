const Module = require('module');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const releaseMain = path.resolve(__dirname, '../release/research-reader/main.js');
const localVaultFixtures = path.resolve(__dirname, '../../Fondation Models Research/_library/Papers');
const fixtureRoot = process.env.RESEARCH_READER_FIXTURE_ROOT || (fs.existsSync(localVaultFixtures) ? localVaultFixtures : '');
const originalLoad = Module._load;

class Base {}
class Plugin extends Base {
  async loadData() { return this.__loadedData ?? null; }
  async saveData(data) { this.__savedData = data; }
}
class ItemView extends Base {}
class Modal extends Base {}
class Notice extends Base {}
class PluginSettingTab extends Base {}
class Setting extends Base {}
class TFile extends Base {}
class WorkspaceLeaf extends Base {}

const obsidian = {
  App: Base,
  ItemView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  normalizePath: (value) => value,
  requestUrl: async () => ({ status: 200, json: {}, text: '' }),
  loadPdfJs: async () => { throw new Error('PDF.js test adapter was not initialized.'); },
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'obsidian') return obsidian;
  if (request.startsWith('./scholar-')) {
    throw new Error(`Bundled release leaked a local runtime require: ${request}`);
  }
  return originalLoad.apply(this, arguments);
};

(async () => {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    obsidian.loadPdfJs = async () => pdfjs;
    delete require.cache[releaseMain];
    const PluginExport = require(releaseMain);
    if (typeof PluginExport !== 'function') throw new Error('Release main.js did not export the plugin class.');
    assert.match(fs.readFileSync(releaseMain, 'utf8'), /3\.1\.2/);

    const plugin = new PluginExport();
    plugin.__loadedData = {
      settings: {},
      cache: {},
      fileResolutions: {
        'hu.pdf': { paperId: 'wrong-hu', resolvedAt: 1, manual: false },
        'manual.pdf': { paperId: 'user-choice', resolvedAt: 2, manual: true },
      },
    };
    await plugin.loadState();
    assert.deepEqual(plugin.fileResolutions, {
      'manual.pdf': { paperId: 'user-choice', resolvedAt: 2, manual: true },
    });
    assert.equal(plugin.__savedData.identityResolverVersion, 3);

    const fixtureFile = (filename, vaultPath, basename) => {
      const fixturePath = path.join(fixtureRoot, filename);
      const stat = fs.statSync(fixturePath);
      return { path: vaultPath, basename, extension: 'pdf', stat: { mtime: stat.mtimeMs, size: stat.size }, fixturePath };
    };
    if (fixtureRoot) {
      plugin.app = {
      workspace: {
        getLeavesOfType: () => [],
        getMostRecentLeaf: () => null,
        getActiveFile: () => null,
      },
      vault: {
        readBinary: async (file) => {
          const bytes = fs.readFileSync(file.fixturePath);
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      },
      };

    const hu = {
      paperId: '7114785273eb81a09daa128fba66ec8910149bc4',
      title: 'Teacher-Student Architecture for Knowledge Distillation: A Survey',
      authors: [{ name: 'Chengming Hu' }],
      year: 2023,
      externalIds: { ArXiv: '2308.04268' },
    };
    const wrongHu = {
      paperId: 'ac470012ddf0738a1f2c330d18156411ff825b41',
      title: 'Student-Oriented Teacher Knowledge Refinement for Knowledge Distillation',
      authors: [{ name: 'Chaomin Shen' }],
      year: 2024,
      externalIds: { ArXiv: '2409.18785' },
    };
    plugin.fileResolutions = { 'hu.pdf': { paperId: wrongHu.paperId, resolvedAt: 1, manual: false } };
    plugin.getArxivMetadata = async () => hu;
    plugin.getSemanticScholarPaper = async (id) => String(id).startsWith('ARXIV:') ? hu : wrongHu;
    plugin.bundleForPaper = async (paper) => ({ paper, references: [] });
    plugin.rememberAutomaticResolution = () => {};
    plugin.canonicalReferencesForFile = async (file, references, force, snapshot) => {
      assert.ok(snapshot, `${file.path} must carry PDF evidence into reference preparation`);
      return {
        references,
        bibliographyMethod: snapshot.bibliography?.source ?? 'none',
        pdfBibliographyCount: snapshot.bibliography?.entries?.length,
      };
    };
    plugin.persistScholarRecord = async () => {};
    const huFile = fixtureFile(
      'hu-2023-teacher-student-architecture-knowledge-distillation-survey.pdf',
      '01_Inbox/Papers/00042.pdf',
      '00042',
    );
    const preparedHu = await plugin.prepareFileData(huFile, true);
    assert.equal(preparedHu.paper.paperId, hu.paperId);
    assert.equal(plugin.pdfSnapshotCache.get(huFile.path).arxiv, '2308.04268v1');
    assert.match(plugin.pdfSnapshotCache.get(huFile.path).title, /Teacher-Student Architecture for Knowledge Distillation/i);

    const weng = {
      paperId: 'correct-weng',
      title: 'Enhancing Multimodal Sentiment Analysis for Missing Modality through Self-Distillation and Unified Modality Cross-Attention',
      authors: [{ name: 'Yuzhe Weng' }],
      year: 2025,
      externalIds: { DOI: '10.1109/ICASSP49660.2025.10889029' },
    };
    plugin.fileResolutions = { 'weng.pdf': { paperId: 'wrong-weng', resolvedAt: 1, manual: false } };
    plugin.getCrossrefMetadata = async () => weng;
    plugin.getSemanticScholarPaper = async (id) => String(id).startsWith('DOI:') ? weng : {
      paperId: 'wrong-weng',
      title: 'MissModal: Increasing Robustness to Missing Modality in Multimodal Sentiment Analysis',
    };
    const wengFile = fixtureFile(
      'weng-2025-multimodal-sentiment-analysis-missing-modality.pdf',
      '01_Inbox/Papers/download (17).pdf',
      'download (17)',
    );
    const preparedWeng = await plugin.prepareFileData(wengFile, true);
    assert.equal(preparedWeng.paper.title, weng.title);
    assert.equal(plugin.pdfSnapshotCache.get(wengFile.path).doi.toLowerCase(), weng.externalIds.DOI.toLowerCase());
    assert.match(plugin.pdfSnapshotCache.get(wengFile.path).title, /Enhancing Multimodal Sentiment Analysis/i);
    } else {
      console.log('bundle-load fixture integration: SKIP (set RESEARCH_READER_FIXTURE_ROOT)');
    }

    global.DOMParser = class {
      parseFromString(input) {
        return {
          body: { textContent: String(input).replace(/<[^>]*>/g, '') },
          querySelectorAll: () => [],
        };
      }
    };
    const correctAbstract = 'This work presents a method for compressing large, complex ensembles into smaller, faster models, usually without significant loss in performance. Often the best supervised models are large ensembles.';
    const modelCompression = {
      paperId: '30c9bb327b7f2b9f1d1e5b69b9d0c97b410948d9',
      title: 'Model compression',
      authors: [{ name: 'Cristian Bucila' }, { name: 'Rich Caruana' }],
      year: 2006,
      externalIds: { DOI: '10.1145/1150402.1150464' },
      url: 'https://www.semanticscholar.org/paper/30c9bb327b7f2b9f1d1e5b69b9d0c97b410948d9',
      pdfReference: true,
    };
    plugin.cache = {};
    plugin.getSemanticScholarPaper = async () => modelCompression;
    plugin.getCrossrefMetadata = async () => ({ ...modelCompression, paperId: undefined, url: 'https://doi.org/10.1145/1150402.1150464' });
    plugin.getOpenAlexMetadata = async () => ({ ...modelCompression, abstract: correctAbstract, source: 'openalex' });
    plugin.searchArxivByTitle = async () => ({
      title: 'Model Compression',
      authors: [{ name: 'Arhum Ishtiaq' }],
      year: 2021,
      abstract: 'This is the wrong abstract from the unrelated 2021 arXiv homonym and must never be attached to the 2006 paper.',
      externalIds: { ArXiv: '2105.10059' },
    });
    plugin.getUnpaywallLandingPage = async () => undefined;
    plugin.getLandingPageAbstract = async () => undefined;
    plugin.saveState = async () => {};
    const enriched = await plugin.enrichReferenceMetadata(modelCompression);
    assert.equal(enriched.abstract, correctAbstract);
    assert.equal(enriched.externalIds.ArXiv, undefined);

    console.log('bundle-load.test: PASS');
  } finally {
    Module._load = originalLoad;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
