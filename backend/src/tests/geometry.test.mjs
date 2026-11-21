import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace } from './helpers/workspace.mjs';

test('room creation and partial edits keep centered geometry inside the building', async t => {
  const w = await workspace(t);
  const room = await w.room();
  const body = { ...room, building_id: w.building.id, x: w.building.width / 2 };
  assert.equal((await w.request('/api/rooms', 'POST', body)).status, 409);
  const path = `/api/rooms/${room.id}`;
  assert.equal((await w.request(path, 'PATCH', { x: body.x })).status, 409);
  assert.equal((await w.request(path, 'PATCH', { y: -w.building.length / 2 })).status, 409);
  assert.equal((await w.request(path, 'PATCH', { height: 0 })).status, 409);
  const saved = w.db.prepare('SELECT * FROM rooms WHERE id=?').get(room.id);
  assert.equal(saved.x, room.x);
  assert.equal((await w.request(path, 'PATCH', { width: 2, length: 4, height: 3, x: -24, y: 23 })).status, 200);
  assert.equal((await w.request(path, 'PATCH', { capacity: 1.5 })).status, 400);
  assert.equal((await w.request(path, 'PATCH', { name: 'Changed name only' })).status, 200);
  const after = w.db.prepare('SELECT * FROM rooms WHERE id=?').get(room.id);
  assert.equal(after.width, 2);
  assert.equal(after.length, 4);
  assert.equal(after.height, 3);
  assert.equal(after.x, -24);
});
