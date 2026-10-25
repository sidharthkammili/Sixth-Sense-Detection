import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '../..');

if (!existsSync(resolve(root, 'backend')) ||
    !existsSync(resolve(root, 'frontend'))) {
  throw new Error(`Invalid project root: ${root}`);
}

let failed = false;
for (const dir of ['backend/server', 'frontend/public', 'backend/scripts', 'backend/tests']) {
  for (const file of readdirSync(resolve(root, dir)).filter(f => f.endsWith('.mjs'))) {
    const result = spawnSync(process.execPath, ['--check', resolve(root, dir, file)], { encoding: 'utf8' });
    if (result.status) { console.error(result.stderr); failed = true; }
  }
}
const html = readFileSync(resolve(root, 'frontend/public/index.html'), 'utf8');
for (const asset of ['styles.css', 'app.mjs', 'favicon.svg']) if (!html.includes(asset)) { console.error(`Missing asset reference: ${asset}`); failed = true; }
if (failed) process.exit(1);
console.log('JavaScript syntax and entry-point assets checked.');
