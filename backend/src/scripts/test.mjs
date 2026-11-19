import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../../..');
const source = resolve(root, 'backend/src/tests');
const directory = resolve(root, 'backend/dist/tests');
const files = existsSync(source)
  ? readdirSync(source).filter(name => name.endsWith('.test.mjs')).sort().map(name => resolve(directory, name))
  : [];
if (!files.length) {
  console.error('No source test files found. Provide at least one .test.mjs test.');
  process.exit(1);
}
if (files.some(file => !existsSync(file))) {
  console.error('A compiled test is missing. Build the backend before running tests.');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
