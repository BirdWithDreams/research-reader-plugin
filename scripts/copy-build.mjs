import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const release = path.join(root, 'release', 'research-reader');
await mkdir(release, { recursive: true });
for (const name of ['main.js', 'manifest.json', 'styles.css']) {
  await copyFile(path.join(root, name), path.join(release, name));
}
console.log('Copied bundled three-file Obsidian release.');
