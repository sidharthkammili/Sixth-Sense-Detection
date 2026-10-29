import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../server/store.mjs';
import { clusterPayload, clusterVersion, roomsWithClusters } from '../../frontend/public/clusters.mjs';

test('frontend creates numeric complete rosters and rejects duplicates/out-of-room poses', () => {
  assert.deepEqual(clusterPayload('room', [{ type: 'thermal', x: '0.5', y: '0.2', rotation: '90' }], ' unit-1 '), { room_id: 'room', cluster_identifier: 'unit-1', sensors: [{ type: 'thermal', x: 0.5, y: 0.2, rotation: 90 }] });
  const sensor = { type: 'thermal', x: 0, y: 1, rotation: 359.999 };
  assert.throws(() => clusterPayload('room', [sensor, sensor]), /once/);
  assert.throws(() => clusterPayload('room', []), /at least one/);
  for (const bad of [{ x: 1.1 }, { y: -1 }, { rotation: 360 }, { rotation: '' }, { x: '' }]) assert.throws(() => clusterPayload('room', [{ ...sensor, ...bad }]));
});
test('frontend maps sensors through their cluster room and detects stale rosters', () => {
  const cluster = { id: 'cluster', room_id: 'b', sensors: [{ id: 'sensor', type: 'thermal', x: 0.5, y: 0.2, rotation: 90 }] };
  const rooms = roomsWithClusters([{ id: 'a', sensors: [{ id: 'old' }] }, { id: 'b' }], [cluster]);
  assert.deepEqual(rooms[0].sensors, []); assert.equal(rooms[1].sensors[0].cluster_id, 'cluster');
  assert.notEqual(clusterVersion(cluster), clusterVersion({ ...cluster, sensors: [...cluster.sensors, { id: 'other', type: 'husky', x: 0, y: 0, rotation: 0 }] }));
});
test('frontend uses cluster creation and retains sensor PATCH without calling demo or POST sensors', () => {
  const source = readFileSync(new URL('../../frontend/public/app.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes("mutation('/api/clusters', payload)"));
  assert.ok(source.includes('`/api/clusters/${editing.id}`'));
  assert.ok(source.includes('`/api/sensors/${sensor.id}`'));
  assert.ok(!source.includes("mutation('/api/sensors',"));
  assert.ok(!source.includes("mutation('/api/demo/step'"));
  assert.ok(!source.includes('client_id'));
});
test('additive cluster API columns preserve existing cluster records and reopen safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ssd-schema-'));
  let db;
  try {
    db = new DatabaseSync(join(dir, 'sixth-sense.sqlite'));
    db.exec("CREATE TABLE clusters (id TEXT PRIMARY KEY, cluster_identifier TEXT UNIQUE NOT NULL, room_id TEXT NOT NULL); INSERT INTO clusters VALUES ('old','old-device','old-room'); CREATE TABLE sensors (id TEXT PRIMARY KEY, cluster_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, rotation REAL NOT NULL, UNIQUE(cluster_id,type)); INSERT INTO sensors VALUES ('sensor','old','Thermal','thermal',0.2,0.3,90);");
    db.close(); db = openStore(dir);
    assert.equal(db.prepare('SELECT enabled FROM clusters WHERE id=?').get('old').enabled, 1);
    assert.equal(db.prepare('SELECT enabled,rotation FROM sensors WHERE id=?').get('sensor').rotation, 90);
    db.close(); db = openStore(dir);
    assert.equal(db.prepare('PRAGMA table_info(clusters)').all().filter(c => c.name === 'enabled').length, 1);
  } finally { db?.close(); rmSync(dir, { recursive: true, force: true }); }
});
