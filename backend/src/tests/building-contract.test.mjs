import test from 'node:test';
import assert from 'node:assert/strict';
import { BuildingPatchResponseSchema, BuildingsResponseSchema } from '@ssd/contracts';
import { workspace } from './helpers/workspace.mjs';

test('new-building responses with no uploaded plan match their public schema', async t => {
  const w = await workspace(t);
  const r = await w.request('/api/buildings');
  assert.equal(r.body.buildings[0].plan_type, null);
  assert.ok(BuildingsResponseSchema.safeParse(r.body).success);
});

test('building settings update the owned building and enforce its edit role', async t => {
  const w = await workspace(t);
  const path = `/api/buildings/${w.building.id}`;
  const body = { name: 'Updated building', width: 32, length: 18 };
  const updated = await w.request(path, 'PATCH', body);
  assert.equal(updated.status, 200);
  assert.deepEqual(BuildingPatchResponseSchema.parse(updated.body).building, { ...w.building, ...body });
  assert.deepEqual((await w.request('/api/buildings')).body.buildings[0], updated.body.building);
  assert.equal((await w.request(path, 'PATCH', { width: 20 }, { cookie: w.auth.cookie })).status, 403);
  w.db.prepare("UPDATE user_buildings SET role = 'viewer' WHERE building_id = ?").run(w.building.id);
  assert.equal((await w.request(path, 'PATCH', { width: 20 })).status, 403);
  w.db.prepare('DELETE FROM user_buildings WHERE building_id = ?').run(w.building.id);
  assert.equal((await w.request(path, 'PATCH', { width: 20 })).status, 404);
});
