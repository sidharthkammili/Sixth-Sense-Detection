import test from 'node:test';
import assert from 'node:assert/strict';
import { BuildingsResponseSchema } from '@ssd/contracts';
import { workspace } from './helpers/workspace.mjs';

test('new-building responses with no uploaded plan match their public schema', async t => {
  const w = await workspace(t);
  const r = await w.request('/api/buildings');
  assert.equal(r.body.buildings[0].plan_type, null);
  assert.ok(BuildingsResponseSchema.safeParse(r.body).success);
});
