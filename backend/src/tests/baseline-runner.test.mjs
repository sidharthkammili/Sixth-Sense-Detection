import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { spawnSync } from 'node:child_process';

test('test discovery fails with zero source tests even when stale compiled tests exist', () => {
  const root = resolve(tmpdir()), dir = mkdtempSync(join(root, 'ssd-runner-'));
  try {
    mkdirSync(join(dir, 'backend/src/scripts'), { recursive: true });
    mkdirSync(join(dir, 'backend/src/tests'));
    mkdirSync(join(dir, 'backend/dist/tests'), { recursive: true });
    const script = join(dir, 'backend/src/scripts/test.mjs');
    writeFileSync(script, readFileSync(new URL('../scripts/test.mjs', import.meta.url)));
    writeFileSync(join(dir, 'backend/dist/tests/orphan.test.mjs'), 'process.exit(0);');
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No source test files/);
  } finally {
    const target = resolve(dir);
    if (target.startsWith(root + '/') || target.startsWith(root + '\\')) {
      if (basename(target).startsWith('ssd-runner-')) rmSync(target, { recursive: true, force: true });
    }
  }
});
