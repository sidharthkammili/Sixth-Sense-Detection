import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { SensorsPatchResponseSchema } from '@ssd/contracts';
import { workspace, pose } from './helpers/workspace.mjs';

async function sensorWorkspace(t, options) {
  const w = await workspace(t, options);
  const room = await w.room();
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'pose-test', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  return { ...w, sensor: created.body.sensors[0], cluster: created.body };
}

for (const existingSchema of [false, true]) test(`partial poses preserve identity on ${existingSchema ? 'existing NOT NULL name' : 'fresh'} schemas`, async t => {
  const w = await sensorWorkspace(t, existingSchema ? { prepareStore(directory) {
    const db = new DatabaseSync(join(directory, 'sixth-sense.sqlite'));
    db.exec('CREATE TABLE sensors(id TEXT PRIMARY KEY,cluster_id TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,x REAL NOT NULL,y REAL NOT NULL,z REAL NOT NULL,pitch REAL NOT NULL,rotation REAL NOT NULL,UNIQUE(cluster_id,type));');
    db.close();
  } } : {});
  const before = w.db.prepare('SELECT * FROM sensors WHERE id=?').get(w.sensor.id);
  const r = await w.request(`/api/sensors/${w.sensor.id}`, 'PATCH', { x: 0.7 });
  assert.equal(r.status, 200);
  const after = w.db.prepare('SELECT * FROM sensors WHERE id=?').get(w.sensor.id);
  assert.equal(after.x, 0.7);
  for (const field of ['id', 'cluster_id', 'name', 'type', 'y', 'z', 'pitch', 'rotation', 'enabled']) assert.equal(after[field], before[field]);
  assert.ok(SensorsPatchResponseSchema.safeParse(r.body).success);
});

test('sensor metadata and cluster moves update the same row and reject conflicting types', async t => {
  const w = await sensorWorkspace(t);
  const path = `/api/sensors/${w.sensor.id}`;
  let r = await w.request(path, 'PATCH', { name: 'Renamed', type: 'husky' });
  assert.equal(r.status, 200);
  const row = w.db.prepare('SELECT * FROM sensors WHERE id=?').get(w.sensor.id);
  assert.equal(row.name, 'Renamed');
  assert.equal(row.type, 'husky');
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM sensors').get().n, 1);
  const room = await w.room({ name: 'Destination', x: 1, y: 0.1 });
  const target = await w.request('/api/clusters', 'POST', { cluster_identifier: 'destination', room_id: room.id, sensors: [pose('thermal')] });
  assert.equal(target.status, 201);
  r = await w.request(path, 'PATCH', { cluster_id: target.body.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.sensor.id, w.sensor.id);
  assert.equal(r.body.sensor.cluster_id, target.body.id);
  assert.equal(w.db.prepare('SELECT cluster_id FROM sensors WHERE id=?').get(w.sensor.id).cluster_id, target.body.id);
  assert.equal((await w.request(path, 'PATCH', { type: 'thermal' })).status, 409);
  assert.equal((await w.request(path, 'PATCH', {})).status, 400);
  assert.equal((await w.request(path, 'PATCH', { id: w.sensor.id })).status, 400);
});

test('sensor pose writes require CSRF, reject invalid headings and preserve omitted values', async t => {
  const w = await sensorWorkspace(t);
  const path = `/api/sensors/${w.sensor.id}`;
  assert.equal((await w.request(path, 'PATCH', { rotation: 0 }, { cookie: w.auth.cookie })).status, 403);
  for (const angle of [0, 90, 359.999]) {
    const r = await w.request(path, 'PATCH', { rotation: angle });
    assert.equal(r.status, 200);
    assert.equal(r.body.sensor.rotation, angle);
  }
  for (const rotation of [-1, 360, '90', null, true]) assert.equal((await w.request(path, 'PATCH', { rotation })).status, 400);
  const r = await w.request(path, 'PATCH', { y: 0.8 });
  assert.equal(r.body.sensor.rotation, 359.999);
});
