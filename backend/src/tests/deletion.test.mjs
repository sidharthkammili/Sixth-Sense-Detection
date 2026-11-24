import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/store.js';
import { workspace } from './helpers/workspace.mjs';

const migration = fileURLToPath(new URL('../../migrations/02-repair-delete-cascades.py', import.meta.url));
const python = process.platform === 'win32' ? 'python' : 'python3';
const needsPython = spawnSync(python, ['--version']).status === 0 ? false : 'Python 3 is needed to run the migration';
const instant = '2025-01-01T12:00:00.000Z';
const tables = ['rooms', 'clusters', 'sensors', 'cluster_telemetry', 'readings', 'alerts'];

function seedHierarchy(db, buildingId, hasAlertTypes = true) {
  const keepRoom = randomUUID();
  const deleteRoom = randomUUID();
  const room = db.prepare(`INSERT INTO rooms (id, building_id, name, capacity, restricted, x, y, width, length, height)
    VALUES (?, ?, ?, 10, ?, ?, 0, 4, 4, 3)`);
  room.run(keepRoom, buildingId, 'Keep room', 0, -6);
  room.run(deleteRoom, buildingId, 'Delete room', 1, 6);

  const cluster = db.prepare('INSERT INTO clusters (id, room_id, cluster_identifier, credential_hash) VALUES (?, ?, ?, ?)');
  const sensor = db.prepare(`INSERT INTO sensors (id, cluster_id, name, type, x, y, z, pitch, rotation, enabled)
    VALUES (?, ?, 'Fixture sensor', 'thermal', 0, 0, 2, 0, 90, ?)`);
  const telemetry = db.prepare(`INSERT INTO cluster_telemetry (cluster_id, captured_at, received_at, awake, payload)
    VALUES (?, ?, ?, 1, '{}')`);
  const reading = db.prepare(`INSERT INTO readings (event_id, room_id, cluster_id, sensor_id, source, captured_at, received_at, present, count)
    VALUES (?, ?, ?, ?, 'physical', ?, ?, 1, 2)`);
  const [direct, kept, firstChild, secondChild] = [keepRoom, keepRoom, deleteRoom, deleteRoom].map((roomId, index) => {
    const clusterId = randomUUID();
    const sensorId = randomUUID();
    const eventId = randomUUID();
    cluster.run(clusterId, roomId, `deletion-fixture-${index}`, `hash-${index}`);
    sensor.run(sensorId, clusterId, index === 2 ? 0 : 1);
    telemetry.run(clusterId, instant, instant);
    reading.run(eventId, roomId, clusterId, sensorId, instant, instant);
    return { clusterId, sensorId, eventId };
  });

  const alert = db.prepare(`INSERT INTO alerts (id, room_id, source, detected_at, captured_at, message${hasAlertTypes ? ', type' : ''})
    VALUES (?, ?, 'physical', ?, ?, ?${hasAlertTypes ? ', ?' : ''})`);
  const alertTypes = [
    ['restricted', 'Occupancy detected in a restricted room'],
    ['capacity', 'Occupancy detected greater than capacity of room'],
  ];
  for (const [type, message] of alertTypes) {
    alert.run(randomUUID(), deleteRoom, instant, instant, message, ...(hasAlertTypes ? [type] : []));
  }
  const unrelatedAlert = randomUUID();
  alert.run(unrelatedAlert, keepRoom, instant, instant, 'Unrelated alert', ...(hasAlertTypes ? ['restricted'] : []));
  return { keepRoom, deleteRoom, direct, kept, children: [firstChild, secondChild], unrelatedAlert };
}

async function verifyDeletes(w, data) {
  const { keepRoom, deleteRoom, direct, kept, children, unrelatedAlert } = data;
  const byId = (table, id) => w.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const telemetry = cluster => w.db.prepare('SELECT id FROM cluster_telemetry WHERE cluster_id = ?').get(cluster.clusterId);
  const reading = cluster => w.db.prepare('SELECT * FROM readings WHERE event_id = ?').get(cluster.eventId);
  const clusters = w.db.prepare('SELECT id FROM clusters ORDER BY id');
  const rooms = w.db.prepare('SELECT id FROM rooms WHERE id IN (?, ?) ORDER BY id');

  const clusterDelete = await w.request(`/api/clusters/${direct.clusterId}`, 'DELETE');
  assert.equal(clusterDelete.status, 204);
  assert.equal(clusterDelete.body.length, 0);
  assert.equal(byId('clusters', direct.clusterId), undefined);
  assert.equal(byId('sensors', direct.sensorId), undefined);
  assert.equal(telemetry(direct), undefined);
  assert.equal(reading(direct).cluster_id, null);
  assert.equal(reading(direct).sensor_id, null);
  assert.equal(reading(direct).room_id, keepRoom);
  assert.deepEqual(clusters.all().map(row => row.id), [kept, ...children].map(item => item.clusterId).sort());

  const roomDelete = await w.request(`/api/rooms/${deleteRoom}`, 'DELETE');
  assert.equal(roomDelete.status, 204);
  assert.equal(roomDelete.body.length, 0);
  assert.deepEqual(rooms.all(keepRoom, deleteRoom).map(row => row.id), [keepRoom]);
  for (const child of children) {
    assert.equal(byId('clusters', child.clusterId), undefined);
    assert.equal(byId('sensors', child.sensorId), undefined);
    assert.equal(telemetry(child), undefined);
    assert.equal(reading(child), undefined);
  }
  assert.deepEqual(clusters.all().map(row => row.id), [kept.clusterId]);
  assert.equal(byId('sensors', kept.sensorId).cluster_id, kept.clusterId);
  assert.ok(telemetry(kept));
  assert.equal(reading(kept).sensor_id, kept.sensorId);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS count FROM alerts WHERE room_id = ?').get(deleteRoom).count, 0);
  assert.equal(byId('alerts', unrelatedAlert).message, 'Unrelated alert');
  assert.deepEqual(w.db.prepare('PRAGMA foreign_key_check').all(), []);
}

function tableRows(db) {
  return Object.fromEntries(tables.map(table => [
    table, db.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map(row => ({ ...row })),
  ]));
}

function removeDeleteRules(db, legacyTables) {
  // Reproduce the pre-PR constraints on empty disposable tables.
  db.exec('PRAGMA foreign_keys = OFF');
  for (const table of legacyTables) {
    const entries = db.prepare(`SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND sql IS NOT NULL
      ORDER BY type = 'table' DESC`).all(table);
    db.exec(`DROP TABLE ${table}`);
    for (const { sql } of entries) db.exec(sql.replace(/ ON DELETE (?:CASCADE|SET NULL)/g, ''));
  }
  db.exec('PRAGMA foreign_keys = ON');
}

function migrate(path) {
  return spawnSync(python, [migration, path], { encoding: 'utf8' });
}

test('fresh databases cascade authenticated cluster and room deletes', async t => {
  const w = await workspace(t);
  await verifyDeletes(w, seedHierarchy(w.db, w.building.id));
});

for (const hasAlertTypes of [true, false]) {
  const label = hasAlertTypes ? 'existing alert types and a missing sensor cascade' : 'pre-PR delete rules and no alert type';
  test(`migration repairs ${label} and the API deletes dependent rows`, { skip: needsPython }, async t => {
    const buildingId = randomUUID();
    let data;
    const w = await workspace(t, { prepareStore(directory) {
      const db = openStore(directory);
      const path = join(directory, 'sixth-sense.sqlite');
      const legacyTables = hasAlertTypes ? ['sensors'] : ['clusters', 'sensors', 'cluster_telemetry', 'readings', 'alerts'];
      removeDeleteRules(db, legacyTables);
      if (!hasAlertTypes) db.exec('ALTER TABLE alerts DROP COLUMN type');
      db.exec(`ALTER TABLE sensors ADD COLUMN calibration TEXT NOT NULL DEFAULT 'pending' CHECK(calibration IN ('ready', 'pending'));
        CREATE INDEX idx_test_sensor_pose ON sensors(cluster_id, rotation)`);
      db.prepare("INSERT INTO buildings (id, name, width, length) VALUES (?, 'Existing building', 50, 50)").run(buildingId);
      data = seedHierarchy(db, buildingId, hasAlertTypes);
      db.prepare("UPDATE sensors SET calibration = 'ready' WHERE id = ?").run(data.kept.sensorId);
      const before = tableRows(db);
      const sensorIndexes = db.prepare("SELECT name, \"unique\" FROM pragma_index_list('sensors') ORDER BY name").all();
      db.close();

      const result = migrate(path);
      assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
      assert.match(result.stdout, new RegExp(`Updated delete rules in: ${legacyTables.join(', ')}\\s*$`));
      const migrated = new DatabaseSync(path);
      const expected = {
        ...before,
        alerts: hasAlertTypes ? before.alerts : before.alerts.map(alert => ({ ...alert, type: 'restricted' })),
      };
      assert.deepEqual(tableRows(migrated), expected);
      assert.deepEqual(migrated.prepare("SELECT name, \"unique\" FROM pragma_index_list('sensors') ORDER BY name").all(), sensorIndexes);
      const schemaVersion = migrated.prepare('PRAGMA schema_version').get().schema_version;
      migrated.close();

      const rerun = migrate(path);
      assert.equal(rerun.status, 0, rerun.stderr);
      assert.match(rerun.stdout, /No changes made/);
      const unchanged = new DatabaseSync(path);
      assert.equal(unchanged.prepare('PRAGMA schema_version').get().schema_version, schemaVersion);
      assert.deepEqual(tableRows(unchanged), expected);
      assert.deepEqual(unchanged.prepare('PRAGMA foreign_key_check').all(), []);
      unchanged.close();
    } });
    w.db.prepare("INSERT INTO user_buildings VALUES (?, ?, 'owner')").run(w.setup.body.user.id, buildingId);
    await verifyDeletes(w, data);
  });
}

test('migration rolls back a rebuild when the foreign-key check fails', { skip: needsPython }, async t => {
  await workspace(t, { prepareStore(directory) {
    const db = openStore(directory);
    const path = join(directory, 'sixth-sense.sqlite');
    removeDeleteRules(db, ['sensors']);
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare(`INSERT INTO sensors (id, cluster_id, type, x, y, z, pitch, rotation)
      VALUES ('orphan', 'missing-cluster', 'thermal', 0, 0, 2, 0, 90)`).run();
    const before = tableRows(db);
    const schemaVersion = db.prepare('PRAGMA schema_version').get().schema_version;
    db.close();

    const result = migrate(path);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Foreign-key check failed.*sensors/);
    const unchanged = new DatabaseSync(path);
    assert.equal(unchanged.prepare('PRAGMA schema_version').get().schema_version, schemaVersion);
    assert.deepEqual(tableRows(unchanged), before);
    assert.equal(unchanged.prepare('PRAGMA foreign_key_list(sensors)').get().on_delete, 'NO ACTION');
    unchanged.prepare("DELETE FROM sensors WHERE id = 'orphan'").run();
    unchanged.close();
  } });
});
