import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ClusterGetResponseSchema, DashboardResponseSchema, RoomResponseSchema } from '@ssd/contracts';
import { insertReading } from '../server/store.js';
import { workspace, pose } from './helpers/workspace.mjs';

test('demo setup seeds centered rooms, supported sensors and displayable forecasts', async t => {
  const w = await workspace(t, { demoEnabled: true });
  const query = `building_id=${w.building.id}`;
  const rooms = RoomResponseSchema.parse((await w.request(`/api/rooms?${query}`)).body).rooms;
  assert.equal(rooms.length, 6);
  assert.ok(rooms.some(room => room.x < 0 && room.length > 0 && room.height > 0));
  const clusters = ClusterGetResponseSchema.parse((await w.request(`/api/clusters?${query}`)).body).clusters;
  assert.equal(clusters.length, rooms.length);
  assert.equal(clusters[0].sensors[0].x, rooms.find(room => room.id === clusters[0].room_id).x);
  const dashboard = DashboardResponseSchema.parse((await w.request(`/api/dashboard?${query}&source=demo`)).body);
  assert.ok(dashboard.forecast.slots.some(slot => slot.expected !== null));
});

test('synthetic normalized fixtures retain stale semantics, decoded positions and source-separated alerts', async t => {
  const w = await workspace(t);
  const room = await w.room({ restricted: true });
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'normalized-fixture', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  // Direct normalized fixtures verify stored-state presentation only. They do
  // not demonstrate working ingestion, fusion or physical/simulator accuracy.
  for (const source of ['physical', 'isaacsim']) {
    insertReading(w.db, { event_id: randomUUID(), room_id: room.id, cluster_id: created.body.id,
      sensor_id: created.body.sensors[0].id, source, captured_at: new Date(Date.now() - 70_000).toISOString(),
      recorded_at: new Date().toISOString(), present: 1, count: 2, confidence: 0.8,
      lower_count: 1, upper_count: 3, positions: [[0.2, 0.3]], duration_seconds: 60, event_type: 'entry' });
    const r = await w.request(`/api/dashboard?building_id=${w.building.id}&source=${source}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.rooms[0].latest.stale, true);
    assert.deepEqual(r.body.rooms[0].latest.positions, [[0.2, 0.3]]);
    assert.equal(r.body.rooms[0].heatmap.observed_minutes, 1);
    assert.ok(r.body.forecast.slots.every(slot => slot.expected === null));
    assert.equal(r.body.alerts.length, 1);
    const parsed = DashboardResponseSchema.safeParse(r.body);
    assert.ok(parsed.success, parsed.success ? '' : 'Response schema paths: ' + parsed.error.issues.map(issue => issue.path.join('.')).join(', '));
    const path = `/api/alerts/${r.body.alerts[0].id}`;
    assert.equal((await w.request(path, 'PATCH', {})).status, 200);
    const at = w.db.prepare('SELECT acknowledged_at FROM alerts WHERE id=?').get(r.body.alerts[0].id).acknowledged_at;
    assert.ok(at);
    assert.equal((await w.request(path, 'PATCH', {})).status, 200);
    assert.equal(w.db.prepare('SELECT acknowledged_at FROM alerts WHERE id=?').get(r.body.alerts[0].id).acknowledged_at, at);
  }
});
