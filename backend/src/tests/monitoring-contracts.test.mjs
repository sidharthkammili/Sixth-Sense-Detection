import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  AlertsPatchResponseSchema,
  BuildingAlertsResponseSchema,
  BuildingHeatmapResponseSchema,
  ClusterGetResponseSchema,
  ClusterPostResponseSchema,
  RoomHistoryResponseSchema,
  RoomResponseSchema,
} from '@ssd/contracts';
import { insertReading } from '../server/store.js';
import { workspace, pose } from './helpers/workspace.mjs';

test('demo setup seeds centered rooms, supported sensors and displayable forecasts', async t => {
  const w = await workspace(t, { demoEnabled: true });
  const query = `building_id=${w.building.id}`;
  const roomsResponse = await w.request(`/api/rooms?${query}`);
  assert.equal(roomsResponse.status, 200);
  const { rooms } = RoomResponseSchema.parse(roomsResponse.body);
  assert.equal(rooms.length, 6);
  assert.ok(rooms.some(room => room.x < 0 && room.length > 0 && room.height > 0));
  const clustersResponse = await w.request(`/api/clusters?${query}`);
  assert.equal(clustersResponse.status, 200);
  const { clusters } = ClusterGetResponseSchema.parse(clustersResponse.body);
  assert.equal(clusters.length, rooms.length);
  for (const room of rooms) {
    const roomClusters = clusters.filter(cluster => cluster.room_id === room.id);
    assert.equal(roomClusters.length, 1);
    const { sensors } = roomClusters[0];
    assert.equal(sensors.length, 1);
    assert.deepEqual([sensors[0].type, sensors[0].x, sensors[0].y], ['mmwave', room.x, room.y]);
  }

  const room = rooms.find(room => !room.restricted);
  assert.ok(room);
  const historyResponse = await w.request(`/api/dashboard/history/${room.id}?source=demo`);
  assert.equal(historyResponse.status, 200);
  const history = RoomHistoryResponseSchema.parse(historyResponse.body);
  assert.equal(history.room_id, room.id);
  assert.equal(history.source, 'demo');
  assert.ok(history.forecast.slots.some(slot => slot.expected > 0));
});

test('synthetic normalized fixtures retain the age of readings, decoded positions and source-separated alerts', async t => {
  const w = await workspace(t);
  const room = await w.room({ restricted: true });
  const created = await w.request('/api/clusters', 'POST', { cluster_identifier: 'normalized-fixture', room_id: room.id, sensors: [pose()] });
  assert.equal(created.status, 201);
  const cluster = ClusterPostResponseSchema.parse(created.body);
  const start = '2025-01-01T00:00:00.000Z';
  const end = '2025-01-02T00:00:00.000Z';
  const fixtures = [
    { source: 'physical', captured_at: '2025-01-01T12:00:00.000Z', count: 2, position: [-0.05, 0.3], cell: { x: 24, y: 25, occupancy: 75 } },
    { source: 'isaacsim', captured_at: '2025-01-01T13:00:00.000Z', count: 1, position: [0.2, -0.1], cell: { x: 25, y: 24, occupancy: 60 } },
  ];
  // Seed both sources through normalized storage before checking the filters.
  for (const { source, captured_at, count, position } of fixtures) {
    insertReading(w.db, {
      event_id: randomUUID(), room_id: room.id, cluster_id: cluster.id,
      sensor_id: cluster.sensors[0].id, source, captured_at, recorded_at: end,
      present: 1, count, confidence: 0.8, lower_count: count - 1, upper_count: count + 1,
      positions: [position], duration_seconds: 60, event_type: 'entry',
    });
  }

  const storedAlert = w.db.prepare('SELECT type, message, acknowledged_at FROM alerts WHERE id=?');
  for (const { source, captured_at, count, position, cell } of fixtures) {
    const historyResponse = await w.request(`/api/dashboard/history/${room.id}?source=${source}&start=${start}&end=${end}`);
    assert.equal(historyResponse.status, 200);
    const history = RoomHistoryResponseSchema.parse(historyResponse.body);
    assert.equal(history.room_id, room.id);
    assert.equal(history.source, source);
    assert.deepEqual(history.history, [{ captured_at, count, positions: [position] }]);
    // The frontend determines staleness from these two timestamps.
    assert.ok(Math.floor((history.updated_at - Date.parse(history.history[0].captured_at)) / 1000) > 60);
    assert.ok(history.forecast.slots.every(slot => slot.expected === null));

    const query = `building_id=${w.building.id}&source=${source}`;
    const heatmapResponse = await w.request(`/api/dashboard/heatmap?${query}&start=${start}&end=${end}`);
    assert.equal(heatmapResponse.status, 200);
    const heatmap = BuildingHeatmapResponseSchema.parse(heatmapResponse.body);
    assert.equal(heatmap.source, source);
    // A decoded position contributes 60 person-seconds to its cell. The
    // physical reading's second person is spread across four room cells.
    assert.deepEqual(heatmap.cells.find(({ x, y }) => x === cell.x && y === cell.y), cell);
    assert.equal(heatmap.cells.reduce((total, entry) => total + entry.occupancy, 0), count * 60);

    const alertsResponse = await w.request(`/api/dashboard/alerts?${query}`);
    assert.equal(alertsResponse.status, 200);
    const alerts = BuildingAlertsResponseSchema.parse(alertsResponse.body);
    assert.equal(alerts.building_id, w.building.id);
    assert.equal(alerts.alerts.length, 1);
    const [alert] = alerts.alerts;
    assert.equal(alert.source, source);
    assert.equal(alert.room_id, room.id);
    assert.equal(alert.room_name, room.name);
    assert.equal(alert.captured_at, captured_at);
    assert.equal(alert.acknowledged_at, null);
    const stored = storedAlert.get(alert.id);
    assert.equal(stored.type, 'restricted');
    assert.equal(stored.message, 'Occupancy detected in a restricted room');

    const path = `/api/alerts/${alert.id}`;
    const acknowledged = await w.request(path, 'PATCH', {});
    assert.equal(acknowledged.status, 200);
    AlertsPatchResponseSchema.parse(acknowledged.body);
    const at = storedAlert.get(alert.id).acknowledged_at;
    assert.ok(at);
    assert.equal((await w.request(path, 'PATCH', {})).status, 200);
    assert.equal(storedAlert.get(alert.id).acknowledged_at, at);
  }
});

test('a reading over room capacity stores the capacity alert type and message', async t => {
  const w = await workspace(t);
  const room = await w.room({ capacity: 1 });
  const captured_at = '2025-01-01T12:00:00.000Z';
  insertReading(w.db, {
    event_id: randomUUID(), room_id: room.id, source: 'physical',
    captured_at, recorded_at: captured_at, present: 1, count: 2, positions: [],
  });

  const alerts = w.db.prepare('SELECT type, message FROM alerts WHERE room_id=?').all(room.id);
  assert.equal(alerts.length, 1);
  const [alert] = alerts;
  assert.equal(alert.type, 'capacity');
  assert.equal(alert.message, 'Occupancy detected greater than capacity of room');
});
