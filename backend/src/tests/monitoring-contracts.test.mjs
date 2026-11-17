import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DashboardResponseSchema } from '@ssd/contracts';
import { insertReading } from '../server/store.js';
import { workspace, pose } from './helpers/workspace.mjs';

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
