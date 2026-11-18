import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace, pose } from './helpers/workspace.mjs';

test('legacy telemetry validation and JSON parser errors keep their HTTP client-error statuses', async t => {
  const w = await workspace(t);
  const room = await w.room();
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'validation-fixture', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  // Exercise the explicitly unfinished identifier-based device authentication,
  // without claiming that the returned hardware credential works.
  const invalid = await w.request('/api/telemetry', 'POST', { cluster_id: created.body.id,
    captured_at: new Date().toISOString(), awake: true, readings: {} }, {}, { 'X-Cluster-Key': created.body.cluster_identifier });
  assert.equal(invalid.status, 422);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM cluster_telemetry').get().n, 0);
  const malformed = await fetch(w.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(malformed.status, 400);
});
