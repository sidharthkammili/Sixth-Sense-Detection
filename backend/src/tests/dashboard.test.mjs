import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  BuildingAlertsResponseSchema,
  BuildingHeatmapResponseSchema,
  RoomHistoryResponseSchema,
} from '@ssd/contracts';
import { workspace } from './helpers/workspace.mjs';

test('an empty building returns no alerts and a zero-activity heatmap', async t => {
  const w = await workspace(t);
  const query = `building_id=${w.building.id}&source=physical`;
  const start = '2025-01-01T00:00:00.000Z';
  const end = '2025-01-02T00:00:00.000Z';

  const alertsResponse = await w.request(`/api/dashboard/alerts?${query}`);
  assert.equal(alertsResponse.status, 200);
  const alerts = BuildingAlertsResponseSchema.parse(alertsResponse.body);
  assert.equal(alerts.building_id, w.building.id);
  assert.deepEqual(alerts.alerts, []);

  const heatmapResponse = await w.request(`/api/dashboard/heatmap?${query}&start=${start}&end=${end}`);
  assert.equal(heatmapResponse.status, 200);
  const heatmap = BuildingHeatmapResponseSchema.parse(heatmapResponse.body);
  assert.deepEqual(
    [heatmap.building_id, heatmap.source, heatmap.start, heatmap.end],
    [w.building.id, 'physical', start, end],
  );
  assert.equal(heatmap.width, w.building.width);
  assert.equal(heatmap.length, w.building.length);
  assert.equal(heatmap.cells.length, Math.ceil(w.building.width) * Math.ceil(w.building.length));
  assert.ok(heatmap.cells.every(cell => cell.occupancy === 0));
  assert.equal((await w.request(`/api/dashboard/heatmap?${query}&start=${end}&end=${start}`)).status, 400);
});

test('rooms without readings return empty history and unavailable forecasts for both sensor sources', async t => {
  const w = await workspace(t);
  const room = await w.room();
  const path = `/api/dashboard/history/${room.id}`;
  for (const source of ['physical', 'isaacsim']) {
    const response = await w.request(`${path}?source=${source}`);
    assert.equal(response.status, 200);
    const history = RoomHistoryResponseSchema.parse(response.body);
    assert.equal(history.room_id, room.id);
    assert.equal(history.source, source);
    assert.deepEqual(history.history, []);
    assert.ok(history.forecast.slots.every(slot => slot.expected === null && slot.samples === 0));
    assert.equal(history.forecast.holdout_mae, null);
  }
  assert.equal((await w.request(`/api/dashboard/history/${randomUUID()}?source=physical`)).status, 404);
  assert.equal((await w.request('/api/dashboard/history/missing?source=physical')).status, 400);
  assert.equal((await w.request(`${path}?source=unsupported`)).status, 400);
});
