import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomResponseSchema } from '@ssd/contracts';
import { workspace } from './helpers/workspace.mjs';

test('room loading uses the rooms envelope consumed by the existing frontend', async t => {
  const w = await workspace(t);
  const path = `/api/rooms?building_id=${w.building.id}`;
  let result = await w.request(path);
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.rooms), 'Frontend loadClusterRooms needs response.rooms.');
  assert.equal(result.body.rooms.length, 0);
  const room = await w.room({ restricted: true });
  result = await w.request(path);
  assert.equal(result.body.rooms[0].id, room.id);
  assert.equal(result.body.rooms[0].restricted, true);
  assert.deepEqual(result.body.rooms[0].sensors, []);
  assert.ok(RoomResponseSchema.safeParse(result.body).success);
  assert.equal((await w.request(path, 'GET', undefined, {})).status, 401);
});
