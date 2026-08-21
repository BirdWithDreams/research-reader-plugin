import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tag = process.argv[2];
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function fail(message) {
  throw new Error(`Release verification failed: ${message}`);
}

async function readJson(name) {
  return JSON.parse(await readFile(path.join(root, name), 'utf8'));
}

const [pkg, manifest, versions] = await Promise.all([
  readJson('package.json'),
  readJson('manifest.json'),
  readJson('versions.json'),
]);

if (!versionPattern.test(manifest.version)) fail(`manifest version is not semver: ${manifest.version}`);
if (pkg.version !== manifest.version) fail(`package.json (${pkg.version}) and manifest.json (${manifest.version}) differ`);
if (versions[manifest.version] !== manifest.minAppVersion) {
  fail(`versions.json must map ${manifest.version} to ${manifest.minAppVersion}`);
}

if (tag && tag !== `v${manifest.version}`) {
  fail(`tag ${tag} does not match manifest version v${manifest.version}`);
}

for (const name of ['main.js', 'manifest.json', 'styles.css']) {
  const releaseFile = path.join(root, 'release', 'research-reader', name);
  await access(releaseFile);
}

const releaseManifest = JSON.parse(await readFile(path.join(root, 'release', 'research-reader', 'manifest.json'), 'utf8'));
if (releaseManifest.version !== manifest.version) {
  fail(`release manifest version (${releaseManifest.version}) does not match ${manifest.version}`);
}

console.log(`Release ${manifest.version} verified${tag ? ` for ${tag}` : ''}.`);
