import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace, pose } from './helpers/workspace.mjs';

test('sensors created through clusters keep the existing partial sensor PATCH contract', async t => {
  const w = await workspace(); t.after(() => w.close());
  const room = await w.room();
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'rotation-cluster', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  const sensorId = created.data.sensors[0].id, path = `/api/sensors/${sensorId}`;
  for (const angle of [0, 90, 359.999]) await t.test(`PATCH saves numeric rotation ${angle}`, async () => {
    const result = await w.request(path, 'PATCH', { x: 0.65, y: 0.35, rotation: angle });
    assert.equal(result.status, 200); assert.equal(result.data.sensor.rotation, angle);
  });
  for (const value of [-0.1, 360, 361, '90', null]) await t.test(`PATCH rejects invalid rotation ${JSON.stringify(value)} without changing pose`, async () => {
    const before = { ...w.db.prepare('SELECT * FROM sensors WHERE id=?').get(sensorId) };
    assert.equal((await w.request(path, 'PATCH', { x: 0.2, rotation: value })).status, 422);
    assert.deepEqual({ ...w.db.prepare('SELECT * FROM sensors WHERE id=?').get(sensorId) }, before);
  });
  await t.test('omitting rotation preserves the saved angle for a partial PATCH', async () => {
    const result = await w.request(path, 'PATCH', { x: 0.8, y: 0.2 });
    assert.equal(result.status, 200); assert.equal(result.data.sensor.rotation, 359.999);
  });
  await t.test('rotation-only PATCH and unauthenticated writes', async () => {
    assert.equal((await w.request(path, 'PATCH', { rotation: 180 })).status, 200);
    assert.equal((await w.request(path, 'PATCH', { rotation: 0 }, {})).status, 401);
  });
  await t.test('sensor pose persists after server restart', async () => {
    await w.restart();
    const clusters = (await w.request(`/api/clusters?building_id=${w.building.id}`)).data.clusters;
    assert.equal(clusters[0].sensors[0].rotation, 180); assert.equal(clusters[0].sensors[0].x, 0.8);
  });
});
