import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createUser } from '../server/store.js';
import { workspace, pose } from './helpers/workspace.mjs';

test('configuration and alert writes enforce current and destination building membership', async t => {
  const w = await workspace(t), room = await w.room();
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'owner-a', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  const cluster = created.body, sensor = cluster.sensors[0];
  const password = randomBytes(24).toString('base64url');
  const other = createUser(w.db, 'Other owner', 'other@example.com', password);
  const buildingId = randomUUID(), roomId = randomUUID();
  w.db.prepare('INSERT INTO buildings(id,name,width,length) VALUES (?,?,?,?)').run(buildingId, 'Other building', 50, 50);
  w.db.prepare('INSERT INTO user_buildings VALUES (?,?,?)').run(other.userId, buildingId, 'owner');
  w.db.prepare('INSERT INTO rooms(id,building_id,name,capacity,restricted,x,y,width,length,height) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(roomId, buildingId, 'Other room', 10, 0, 0, 0, 5, 5, 3);
  const login = await w.request('/api/login', 'POST', { email: 'other@example.com', password }, {});
  assert.equal(login.status, 200);
  const auth = { cookie: login.headers.get('set-cookie').split(';')[0], csrf: login.body.csrf };
  const destination = await w.request('/api/clusters', 'POST', { cluster_identifier: 'owner-b', room_id: roomId, sensors: [pose()] }, auth);
  assert.equal(destination.status, 201);
  assert.equal((await w.request(`/api/rooms?building_id=${w.building.id}`, 'GET', undefined, auth)).status, 404);
  assert.equal((await w.request(`/api/clusters?building_id=${buildingId}`)).status, 404);
  const sensors = [{ ...pose(), cluster_id: cluster.id }];
  assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: roomId, sensors }, auth)).status, 404);
  assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: roomId, sensors })).status, 404);
  assert.equal((await w.request(`/api/sensors/${sensor.id}`, 'PATCH', { x: 0.8 }, auth)).status, 404);
  assert.equal((await w.request(`/api/sensors/${sensor.id}`, 'PATCH', { cluster_id: destination.body.id })).status, 404);
  assert.equal(w.db.prepare('SELECT cluster_id FROM sensors WHERE id=?').get(sensor.id).cluster_id, cluster.id);
  const alertId = randomUUID(), instant = new Date().toISOString();
  w.db.prepare('INSERT INTO alerts(id,room_id,source,detected_at,captured_at,message) VALUES (?,?,?,?,?,?)')
    .run(alertId, room.id, 'physical', instant, instant, 'Isolated authorization fixture');
  assert.equal((await w.request(`/api/alerts/${alertId}`, 'PATCH', {}, auth)).status, 404);
  w.db.prepare('INSERT INTO user_buildings VALUES (?,?,?)').run(other.userId, w.building.id, 'viewer');
  assert.equal((await w.request(`/api/clusters?building_id=${w.building.id}`, 'GET', undefined, auth)).status, 200);
  assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { sensors }, auth)).status, 403);
  assert.equal((await w.request(`/api/sensors/${sensor.id}`, 'PATCH', { rotation: 0 }, auth)).status, 403);
});
