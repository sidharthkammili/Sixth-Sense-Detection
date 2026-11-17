import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const directory = resolve(import.meta.dirname, '../../dist/tests');
const files = existsSync(directory)
  ? readdirSync(directory).filter(name => name.endsWith('.test.mjs')).sort().map(name => resolve(directory, name))
  : [];
if (!files.length) {
  console.error('No compiled test files found. Build the backend and provide at least one .test.mjs test.');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
