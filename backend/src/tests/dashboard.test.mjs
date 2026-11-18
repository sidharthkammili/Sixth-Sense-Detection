import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace } from './helpers/workspace.mjs';

test('an empty building returns a usable dashboard without invented occupancy or forecasts', async t => {
  const w = await workspace(t);
  const r = await w.request(`/api/dashboard?building_id=${w.building.id}&source=physical`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.rooms, []);
  assert.equal(r.body.selected_room_id, null);
  assert.ok(r.body.forecast.slots.every(slot => slot.expected === null));
  assert.equal(r.body.forecast.holdout_mae, null);
});

test('rooms without readings return unknown snapshots for each currently supported sensor source', async t => {
  const w = await workspace(t);
  const room = await w.room();
  for (const source of ['physical', 'isaacsim']) {
    const r = await w.request(`/api/dashboard?building_id=${w.building.id}&source=${source}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.selected_room_id, room.id);
    assert.equal(r.body.rooms[0].latest, null);
    assert.equal(r.body.rooms[0].heatmap.occupied_fraction, null);
    assert.equal(r.body.rooms[0].heatmap.observed_minutes, 0);
  }
  assert.equal((await w.request(`/api/dashboard?building_id=${w.building.id}&source=physical&room_id=missing`)).status, 404);
});
