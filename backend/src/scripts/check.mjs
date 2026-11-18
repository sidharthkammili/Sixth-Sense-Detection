import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '../../..');

if (!existsSync(resolve(root, 'backend')) ||
    !existsSync(resolve(root, 'frontend'))) {
  throw new Error(`Invalid project root: ${root}`);
}

let failed = false;
function checkDirectory(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) checkDirectory(path);
    else if (entry.name.endsWith('.mjs')) {
      const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
      if (result.status !== 0) { console.error(result.stderr || result.error); failed = true; }
    }
  }
}
for (const dir of ['backend/src', 'frontend/src/public']) checkDirectory(resolve(root, dir));
const html = readFileSync(resolve(root, 'frontend/src/public/index.html'), 'utf8');
for (const asset of ['styles.css', 'app.mjs', 'favicon.svg']) if (!html.includes(asset) || !existsSync(resolve(root, 'frontend/src/public', asset))) { console.error(`Missing asset reference or file: ${asset}`); failed = true; }
if (failed) process.exit(1);
console.log('JavaScript syntax and entry-point assets checked.');
