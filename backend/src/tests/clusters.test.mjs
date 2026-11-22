import test from 'node:test';
import assert from 'node:assert/strict';
import { ClusterPostResponseSchema, ClusterGetResponseSchema, ClusterPatchResponseSchema } from '@ssd/contracts';
import { workspace, pose } from './helpers/workspace.mjs';

test('cluster responses retain parent room and sensor cluster identities through shared parsing', async t => {
  const w = await workspace(t);
  const room = await w.room();
  const r = await w.request('/api/clusters', 'POST', { cluster_identifier: 'cluster-wire', room_id: room.id, sensors: [pose()] });
  assert.equal(r.status, 201);
  const parsed = ClusterPostResponseSchema.safeParse(r.body);
  assert.ok(parsed.success);
  assert.equal(parsed.data.room_id, room.id);
  assert.equal(parsed.data.sensors[0].cluster_id, r.body.id);
  const listed = await w.request(`/api/clusters?building_id=${w.building.id}`);
  assert.ok(ClusterGetResponseSchema.safeParse(listed.body).success);
  assert.equal(Object.hasOwn(listed.body.clusters[0], 'credential'), false);
  assert.equal(Object.hasOwn(listed.body.clusters[0], 'credential_hash'), false);
});

test('cluster edits preserve IDs, apply shared pose and move authorized rooms', async t => {
  const w = await workspace(t);
  const first = await w.room();
  const second = await w.room({ name: 'Destination', x: 1, y: 0.1 });
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'roster-wire', room_id: first.id, sensors: [pose('thermal'), pose('husky')] });
  assert.equal(created.status, 201);
  const cluster = created.body, huskyId = cluster.sensors.find(s => s.type === 'husky').id;
  const path = `/api/clusters/${cluster.id}`;
  const config = (type, rotation) => ({ ...pose(type, rotation), cluster_id: cluster.id });
  assert.equal((await w.request(path, 'PATCH', { sensors: [pose()] })).status, 400);
  let r = await w.request(path, 'PATCH', { sensors: [config('thermal', 180)] });
  assert.equal(r.status, 200);
  assert.equal(w.db.prepare('SELECT enabled FROM sensors WHERE id=?').get(huskyId).enabled, 0);
  r = await w.request(path, 'PATCH', { room_id: second.id, sensors: [config('thermal', 135), config('husky', 135)] });
  assert.equal(r.status, 200);
  assert.equal(r.body.room_id, second.id);
  assert.equal(w.db.prepare('SELECT room_id FROM clusters WHERE id=?').get(cluster.id).room_id, second.id);
  assert.equal(r.body.sensors.find(s => s.type === 'husky').id, huskyId);
  assert.ok(r.body.sensors.every(sensor => sensor.rotation === 135 && sensor.z === 0.3 && sensor.pitch === 10));
  assert.ok(ClusterPatchResponseSchema.safeParse(r.body).success);
  // The merged backend intentionally supports room-only PATCH. Keep that policy.
  r = await w.request(path, 'PATCH', { room_id: first.id });
  assert.equal(r.status, 200);
  assert.equal(w.db.prepare('SELECT room_id FROM clusters WHERE id=?').get(cluster.id).room_id, first.id);
  assert.equal(r.body.sensors.length, 2);
  assert.equal((await w.request(path, 'PATCH', { room_id: 'inaccessible' })).status, 404);
  assert.equal((await w.request(path, 'PATCH', { sensors: [config('unsupported')] })).status, 400);
  assert.equal((await w.request(path, 'PATCH', { sensors: [config()] }, { cookie: w.auth.cookie })).status, 403);
  r = await w.request(path, 'PATCH', { sensors: [] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sensors, []);
});
