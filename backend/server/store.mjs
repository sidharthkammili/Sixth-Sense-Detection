import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const now = () => new Date().toISOString();
export const hash = value => createHash('sha256').update(value).digest('hex');
export function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password, saved) {
  const [salt, encoded] = saved.split(':');
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(encoded, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'sixth-sense.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS buildings (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        plan BLOB,
        plan_type TEXT
    );

    CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        building_id TEXT NOT NULL REFERENCES buildings(id),
        name TEXT NOT NULL,
        capacity INTEGER NOT NULL,
        restricted INTEGER NOT NULL DEFAULT 0,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clusters (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        name TEXT NOT NULL,
        credential_hash TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1
            CHECK (enabled IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS sensors (
        id TEXT PRIMARY KEY,
        cluster_id TEXT NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL,
        type TEXT NOT NULL
            CHECK (type IN ('mmwave', 'husky', 'thermal')),
        x REAL NOT NULL,
        y REAL NOT NULL,
        rotation REAL NOT NULL,
        UNIQUE (cluster_id, type)
    );

    CREATE TABLE IF NOT EXISTS cluster_telemetry (
        id INTEGER PRIMARY KEY,
        cluster_id TEXT NOT NULL REFERENCES clusters(id),
        captured_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        awake INTEGER NOT NULL CHECK (awake IN (0, 1)),
        payload TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cluster_telemetry_cluster_time
        ON cluster_telemetry(cluster_id, captured_at);

    CREATE TABLE IF NOT EXISTS readings (
        id INTEGER PRIMARY KEY,
        cluster_id TEXT NOT NULL REFERENCES clusters(id),
        room_id TEXT NOT NULL REFERENCES rooms(id),
        sensor_id TEXT NOT NULL REFERENCES sensors(id),
        source TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        present INTEGER NOT NULL,
        count INTEGER,
        confidence REAL,
        calibrated INTEGER NOT NULL DEFAULT 0,
        lower_count INTEGER,
        upper_count INTEGER,
        positions TEXT NOT NULL DEFAULT '[]',
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        event_type TEXT NOT NULL DEFAULT 'reading',
        UNIQUE (cluster_id, source, event_id)
    );

    CREATE INDEX IF NOT EXISTS idx_readings_room_source_time
        ON readings(room_id, source, captured_at);

    CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        source TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        acknowledged_at TEXT,
        message TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_alerts_room_time
        ON alerts(room_id, detected_at);
  `);
  return db;
}

export function createClient(db, { email, password, name, buildingName = 'Sample building', demo = true }) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('Use a password between 12 and 256 characters.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? '')) throw new Error('Enter a valid email address.');
  email = email.trim().toLowerCase();
  if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) throw new Error('An account with that email already exists.');
  const clientId = randomUUID(), userId = randomUUID(), buildingId = randomUUID();
  const key = randomBytes(32).toString('base64url');
  const savedHash = passwordHash(password);
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO clients VALUES (?,?,?)').run(clientId, name, hash(key));
    db.prepare('INSERT INTO users VALUES (?,?,?,?,?)').run(userId, clientId, name, email, savedHash);
    db.prepare('INSERT INTO buildings (id,client_id,name) VALUES (?,?,?)').run(buildingId, clientId, buildingName);
    if (demo) seedBuilding(db, clientId, buildingId);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { userId, clientId, buildingId, sensorKey: key };
}

export function seedBuilding(db, clientId, buildingId) {
  const definitions = [
    ['Open workspace', 24, 0, 0.035, 0.07, 0.445, 0.47, 8],
    ['Meeting room', 10, 0, 0.51, 0.07, 0.265, 0.30, 4],
    ['Server room', 4, 1, 0.805, 0.07, 0.16, 0.30, 0],
    ['Study room', 8, 0, 0.51, 0.425, 0.265, 0.50, 3],
    ['Lobby', 16, 0, 0.035, 0.615, 0.445, 0.31, 2],
    ['Storage', 4, 1, 0.805, 0.425, 0.16, 0.50, 0],
  ];
  const instant = Date.now();
  let seed = 621;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (const [name, capacity, restricted, x, y, width, height, initial] of definitions) {
    const id = randomUUID(), sensorId = randomUUID();
    db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?,?)').run(id, buildingId, name, capacity, restricted, x, y, width, height);
    db.prepare('INSERT INTO sensors VALUES (?,?,?,?,?,?)').run(sensorId, id, `${name} sensor`, 'fused', 0.5, 0.15);
    for (let day = 15; day >= 1; day--) {
      for (let hour = 0; hour < 24; hour++) {
        const at = new Date(instant - day * 86_400_000);
        at.setUTCHours(hour, 0, 0, 0);
        const activity = Math.max(0, Math.sin((hour - 6) / 14 * Math.PI));
        const count = restricted ? 0 : Math.max(0, Math.round(capacity * 0.56 * activity + (random() - 0.5) * 3));
        insertReading(db, clientId, { event_id: randomUUID(), room_id: id, sensor_id: sensorId, source: 'demo', captured_at: at.toISOString(), present: count > 0, count, confidence: 0.82, calibrated: false, lower_count: Math.max(0, count - 2), upper_count: count + 2, duration_seconds: 300, event_type: hour === 8 && count > 0 ? 'entry' : 'reading', positions: [] });
      }
    }
    insertReading(db, clientId, { event_id: randomUUID(), room_id: id, sensor_id: sensorId, source: 'demo', captured_at: now(), present: initial > 0, count: initial, confidence: 0.82, calibrated: false, lower_count: Math.max(0, initial - 2), upper_count: initial + 2, duration_seconds: 5, event_type: 'reading', positions: [] });
  }
}

export function insertReading(db, clientId, r) {
  const room = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON rooms.building_id=buildings.id WHERE rooms.id=? AND buildings.client_id=?').get(r.room_id, clientId);
  if (!room) throw new Error('Room not found.');
  const previous = db.prepare('SELECT * FROM readings WHERE room_id=? AND source=? ORDER BY captured_at DESC,id DESC LIMIT 1').get(r.room_id, r.source);
  const result = db.prepare('INSERT OR IGNORE INTO readings (client_id,event_id,room_id,sensor_id,source,captured_at,received_at,present,count,confidence,calibrated,lower_count,upper_count,positions,duration_seconds,event_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(clientId, r.event_id, r.room_id, r.sensor_id, r.source, r.captured_at, now(), Number(r.present), r.count ?? null, r.confidence ?? null, Number(r.calibrated ?? false), r.lower_count ?? null, r.upper_count ?? null, JSON.stringify(r.positions ?? []), r.duration_seconds ?? 0, r.event_type ?? 'reading');
  const isNewer = !previous || r.captured_at >= previous.captured_at;
  if (result.changes && isNewer && room.restricted && r.present && (!previous || !previous.present || r.event_type === 'entry')) {
    db.prepare('INSERT INTO alerts (id,room_id,source,detected_at,captured_at,message) VALUES (?,?,?,?,?,?)').run(randomUUID(), room.id, r.source, now(), r.captured_at, 'Occupancy detected in a restricted room');
  }
  return { duplicate: result.changes === 0 };
}
