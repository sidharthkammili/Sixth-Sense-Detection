import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace } from './helpers/workspace.mjs';

test('room creation and partial edits keep complete geometry inside the floor plan', async t => {
  const w = await workspace(t);
  const room = await w.room();
  const body = { ...room, building_id: w.building.id, x: 0.9 };
  assert.equal((await w.request('/api/rooms', 'POST', body)).status, 400);
  const path = `/api/rooms/${room.id}`;
  assert.equal((await w.request(path, 'PATCH', { x: 0.9 })).status, 400);
  const saved = w.db.prepare('SELECT * FROM rooms WHERE id=?').get(room.id);
  assert.equal(saved.x, room.x);
  assert.equal((await w.request(path, 'PATCH', { width: 0.05, height: 0.05, x: 0.95, y: 0.95 })).status, 200);
  assert.equal((await w.request(path, 'PATCH', { capacity: 1.5 })).status, 400);
  assert.equal((await w.request(path, 'PATCH', { name: 'Changed name only' })).status, 200);
  const after = w.db.prepare('SELECT * FROM rooms WHERE id=?').get(room.id);
  assert.equal(after.width, 0.05);
  assert.equal(after.x, 0.95);
});
