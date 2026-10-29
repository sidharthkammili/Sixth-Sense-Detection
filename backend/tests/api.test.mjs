import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createUser, insertReading } from '../server/store.mjs';
import { workspace, pose } from './helpers/workspace.mjs';

test('cluster API uses complete rosters, one sensor per type, and room ownership', async t => {
  const w = await workspace();
  t.after(() => w.close());
  const room = await w.room(), otherRoom = await w.room('Destination');
  const url = `/api/clusters?building_id=${w.building.id}`;
  let cluster;
  await t.test('setup, sessions and cluster reads require appropriate authentication', async () => {
    assert.equal((await w.request('/api/setup', 'POST', { name: 'Again', email: 'again@example.com', password: 'another-long-password' })).status, 409);
    const session = await w.request('/api/session'); assert.ok(session.data.user.id); assert.equal(session.data.setup_required, false);
    assert.equal((await w.request(url, 'GET', undefined, {})).status, 401);
    assert.equal((await w.request('/api/clusters')).status, 422);
    assert.equal((await w.request(url)).status, 200);
    assert.deepEqual((await w.request(url)).data.clusters, []);
  });
  await t.test('POST creates all selected sensors in one cluster and room', async () => {
    const result = await w.request('/api/clusters', 'POST', { cluster_identifier: 'cluster-001', room_id: room.id, sensors: [pose('mmwave'), pose('husky', 90), pose('thermal', 359.999)] });
    assert.equal(result.status, 201, JSON.stringify(result.data)); cluster = result.data;
    assert.ok(cluster.credential); assert.equal(cluster.sensors.length, 3);
    assert.equal(new Set(cluster.sensors.map(s => s.id)).size, 3);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE cluster_id=?').get(cluster.id).n, 3);
    const listed = (await w.request(url)).data.clusters[0];
    assert.equal(listed.room_id, room.id); assert.equal(listed.credential, undefined); assert.equal(listed.credential_hash, undefined);
  });
  await t.test('duplicate identifiers and types are rejected atomically', async () => {
    assert.equal((await w.request('/api/clusters', 'POST', { cluster_identifier: 'cluster-001', room_id: room.id, sensors: [pose()] })).status, 409);
    assert.equal((await w.request('/api/clusters', 'POST', { cluster_identifier: 'invalid', room_id: room.id, sensors: [pose(), pose()] })).status, 422);
    assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM clusters').get().n, 1);
  });
  await t.test('coordinates remain inside the room and rotation uses [0,360)', async () => {
    for (const bad of [{ x: 1.01 }, { y: -0.01 }, { x: '0.5' }, { rotation: 360 }, { rotation: -1 }, { rotation: '90' }, { rotation: null }, { type: 'presence' }]) {
      const result = await w.request('/api/clusters', 'POST', { cluster_identifier: 'invalid', room_id: room.id, sensors: [{ ...pose(), ...bad }] });
      assert.equal(result.status, 422, JSON.stringify(bad));
    }
  });
  await t.test('CSRF and cross-origin cluster writes fail', async () => {
    const body = { room_id: room.id, sensors: [pose()] };
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', body, { cookie: w.auth.cookie })).status, 403);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', body, w.auth, { Origin: 'https://unrelated.invalid' })).status, 403);
  });
  const thermalId = cluster.sensors.find(s => s.type === 'thermal').id;
  await t.test('PATCH requires a complete roster, preserves IDs and disables omissions', async () => {
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: room.id })).status, 422);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { sensors: [] })).status, 422);
    const saved = await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { sensors: [pose('thermal', 180)] });
    assert.equal(saved.status, 200); assert.equal(saved.data.sensors.length, 1);
    assert.equal(saved.data.sensors[0].id, thermalId);
    assert.equal(w.db.prepare('SELECT enabled FROM sensors WHERE cluster_id=? AND type=?').get(cluster.id, 'husky').enabled, 0);
    assert.equal((await w.request(url)).data.clusters[0].sensors.length, 1);
  });
  await t.test('PATCH restores omitted types using their original IDs and moves every sensor together', async () => {
    const saved = await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: otherRoom.id, sensors: [pose('thermal', 270), pose('husky', 90)] });
    assert.equal(saved.status, 200); assert.equal(saved.data.room_id, otherRoom.id);
    assert.equal(saved.data.sensors.find(s => s.type === 'husky').id, cluster.sensors.find(s => s.type === 'husky').id);
    const rooms = (await w.request(`/api/rooms?building_id=${w.building.id}`)).data.rooms;
    assert.equal(rooms.find(r => r.id === room.id).sensors.length, 0);
    assert.equal(rooms.find(r => r.id === otherRoom.id).sensors.filter(s => s.enabled).length, 2);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: 'missing', sensors: [pose()] })).status, 404);
    assert.equal((await w.request(url)).data.clusters[0].room_id, otherRoom.id);
  });
  await t.test('other users cannot list, change, or move a cluster to an inaccessible room', async () => {
    const { userId } = createUser(w.db, { name: 'Other', email: 'other@example.com', password: 'another-test-password' });
    const buildingId = randomUUID(), roomId = randomUUID();
    w.db.prepare('INSERT INTO buildings (id,name) VALUES (?,?)').run(buildingId, 'Other building');
    w.db.prepare('INSERT INTO user_buildings VALUES (?,?,?)').run(userId, buildingId, 'owner');
    w.db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?,?)').run(roomId, buildingId, 'Other room', 5, 0, 0, 0, 0.5, 0.5);
    const login = await w.request('/api/login', 'POST', { email: 'other@example.com', password: 'another-test-password' });
    const auth = { cookie: login.cookie, csrf: login.data.csrf };
    assert.equal((await w.request(url, 'GET', undefined, auth)).status, 404);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { sensors: [pose()] }, auth)).status, 404);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { room_id: roomId, sensors: [pose()] })).status, 404);
    w.db.prepare('INSERT INTO user_buildings VALUES (?,?,?)').run(userId, w.building.id, 'viewer');
    assert.equal((await w.request(url, 'GET', undefined, auth)).status, 200);
    assert.equal((await w.request(`/api/clusters/${cluster.id}`, 'PATCH', { sensors: [pose()] }, auth)).status, 403);
    assert.equal((await w.request(`/api/sensors/${thermalId}`, 'PATCH', { rotation: 0 }, auth)).status, 403);
  });
  await t.test('room readings, alerts, heatmap and floor-plan uploads work with the new hierarchy', async () => {
    w.db.prepare('UPDATE rooms SET restricted=1 WHERE id=?').run(otherRoom.id);
    const reading = { event_id: 'new-reading', cluster_id: cluster.id, room_id: otherRoom.id, sensor_id: thermalId, source: 'physical', captured_at: new Date().toISOString(), present: true, count: 2, confidence: 0.8, lower_count: 1, upper_count: 3, duration_seconds: 60, positions: [] };
    assert.equal(insertReading(w.db, reading).duplicate, false);
    assert.equal(insertReading(w.db, reading).duplicate, true);
    assert.throws(() => insertReading(w.db, { ...reading, event_id: 'wrong-room', room_id: room.id }), /specified room/);
    const dashboard = await w.request(`/api/dashboard?building_id=${w.building.id}&source=physical&room_id=${otherRoom.id}`);
    assert.equal(dashboard.status, 200); const current = dashboard.data.rooms.find(r => r.id === otherRoom.id);
    assert.equal(current.latest.count, 2); assert.equal(current.heatmap.occupied_minutes, 1); assert.equal(dashboard.data.alerts.length, 1);
    const png = Buffer.from([137,80,78,71,13,10,26,10,0]);
    assert.equal((await w.request('/api/floor-plan', 'POST', { building_id: w.building.id, type: 'image/png', data: png.toString('base64') })).status, 200);
    assert.deepEqual((await w.request(`/api/floor-plan?building_id=${w.building.id}`)).data, png);
    assert.equal((await w.request('/api/demo/step', 'POST', { building_id: w.building.id })).status, 501);
  });
  await t.test('cluster roster, poses and room survive restart', async () => {
    const before = (await w.request(url)).data;
    await w.restart(); assert.deepEqual((await w.request(url)).data, before);
    assert.equal((await w.request('/api/logout', 'POST', {})).status, 200);
    assert.equal((await w.request(url)).status, 401);
  });
});
