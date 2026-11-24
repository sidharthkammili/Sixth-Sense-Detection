import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import type { User, SensorReading, Password, Room } from '@ssd/contracts';
import { type UUID } from 'node:crypto';
import { type SeedData } from '../types/demo.js';
import { HttpError } from '../types/errors/http-error.js';
import { requireValue } from './services/requireValue.js';

export const now = () => new Date().toISOString();
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password: string, saved: string) {
  const [salt, encoded] = saved.split(':');
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(encoded, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function openStore(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, 'sixth-sense.sqlite'));
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;

    -- Clients and authentication
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_buildings (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      building_id TEXT NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'owner'
          CHECK (role IN ('owner', 'admin', 'viewer')),
      PRIMARY KEY (user_id, building_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      csrf TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    -- Physical building hierarchy
    CREATE TABLE IF NOT EXISTS buildings (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      plan BLOB,
      plan_type TEXT,
      width FLOAT NOT NULL,
      length FLOAT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      building_id TEXT NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      restricted INTEGER NOT NULL DEFAULT 0,
      x REAL NOT NULL,
      y REAL NOT NULL,
      width REAL NOT NULL,
      length REAL NOT NULL,
      height REAL NOT NULL
    );

    CREATE INDEX IF NOT EXISTS
      idx_rooms_building
    ON rooms(building_id);

    -- Physical hardware clusters
    CREATE TABLE IF NOT EXISTS clusters (
      id TEXT PRIMARY KEY,
      cluster_identifier TEXT NOT NULL UNIQUE,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE
    );

    -- Individual sensors installed on each cluster
    CREATE TABLE IF NOT EXISTS sensors (
      id TEXT PRIMARY KEY,
      cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
      name TEXT,
      type TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      z REAL NOT NULL,
      pitch REAL NOT NULL,
      rotation REAL NOT NULL,

      UNIQUE(cluster_id, type)
    );

    -- Raw telemetry snapshots received from clusters
    CREATE TABLE IF NOT EXISTS cluster_telemetry (
      id INTEGER PRIMARY KEY,
      cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
      captured_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      awake INTEGER NOT NULL CHECK (awake IN (0, 1)),
      payload TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS
      idx_cluster_telemetry_cluster_time
    ON cluster_telemetry(cluster_id, captured_at);

    -- Normalized readings and derived events
      CREATE TABLE IF NOT EXISTS readings (
        id INTEGER PRIMARY KEY,
        cluster_id TEXT REFERENCES clusters(id) ON DELETE SET NULL,
        event_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        sensor_id TEXT REFERENCES sensors(id) ON DELETE SET NULL,
        source TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        present INTEGER NOT NULL,
        count INTEGER,
        confidence REAL,
        lower_count INTEGER,
        upper_count INTEGER,
        positions TEXT NOT NULL DEFAULT '[]',
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        event_type TEXT NOT NULL DEFAULT 'reading'
      );

    CREATE INDEX IF NOT EXISTS
      idx_readings_room_source_time
    ON readings(room_id, source, captured_at);

    -- Alerts
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      detected_at TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      acknowledged_at TEXT,
      message TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS
      idx_alerts_room_time
    ON alerts(room_id, detected_at);

    PRAGMA optimize;
  `);
  // CREATE TABLE IF NOT EXISTS does not update an existing database.
  if (!db.prepare('PRAGMA table_info(sensors)').all().some(column => column.name === 'rotation')) {
    db.exec('ALTER TABLE sensors ADD COLUMN rotation REAL NOT NULL DEFAULT 0 CHECK(rotation >= 0 AND rotation < 360)');
  }

  for (const [table, column, definition] of [
    ['clusters', 'credential_hash', 'TEXT'],
    ['clusters', 'enabled', 'INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))'],
    ['sensors', 'enabled', 'INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))'],
    ['alerts', 'type', "TEXT NOT NULL DEFAULT 'restricted'"]
  ]) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
  return db;
}

export function createUser(db: DatabaseSync, name: string, email: string, password: Password) {

  if (typeof name !== 'string' || !name.trim()) {
    throw new HttpError(403, 'Enter a name.');
  }

  email = email.trim().toLowerCase();
  name = name.trim();

  if (db.prepare('SELECT id FROM users WHERE email = ?')
      .get(email)) {
    throw new HttpError(402, 'An account with that email already exists.');
  }

  const userId = randomUUID();
  const savedPasswordHash = passwordHash(password);

  db.prepare(`
    INSERT INTO users (id, name, email, password_hash)
    VALUES (?, ?, ?, ?)
  `).run(userId, name, email, savedPasswordHash);

  return { userId };
}

export function seedBuilding(db: DatabaseSync, buildingId: UUID) {
  const definitions: SeedData[] = [
    ['Open workspace', 24, 0, -12, 10, 17, 16, 3, 8],
    ['Meeting room', 10, 0, 3, 12, 10, 10, 3, 4],
    ['Server room', 4, 1, 14, 12, 8, 10, 3, 0],
    ['Study room', 8, 0, 3, -5, 10, 14, 3, 3],
    ['Lobby', 16, 0, -12, -12, 17, 12, 3, 2],
    ['Storage', 4, 1, 14, -5, 8, 14, 3, 0],
  ];

  const instant = Date.now();

  let seed = 621;

  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const insertRoom = db.prepare(`
    INSERT INTO rooms (
      id,
      building_id,
      name,
      capacity,
      restricted,
      x,
      y,
      width,
      length,
      height
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertCluster = db.prepare(`
    INSERT INTO clusters (
      id,
      cluster_identifier,
      room_id
    ) VALUES (?, ?, ?)
  `);

  const insertSensor = db.prepare(`
    INSERT INTO sensors (
      id,
      cluster_id,
      name,
      type,
      x,
      y,
      z,
      pitch,
      rotation
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const [
    name,
    capacity,
    restricted,
    x,
    y,
    width,
    height,
    initial
  ] of definitions) {
    const roomId = randomUUID();
    const clusterId = randomUUID();
    const sensorId = randomUUID();
    const height = 3.0;

    // Create the room.
    insertRoom.run(
      roomId,
      buildingId,
      name,
      capacity,
      restricted,
      x,
      y,
      width,
      length,
      height
    );

    // Create a cluster associated with the room.
    insertCluster.run(
      clusterId,
      `DEMO_${clusterId}`,
      roomId
    );

    // Create a demo occupancy sensor associated with the cluster.
    insertSensor.run(
      sensorId,
      clusterId,
      `${name} sensor`,
      'mmwave',
      x,
      y,
      2,
      0,
      180
    );

    // Generate 15 days of historical readings.
    for (let day = 15; day >= 1; day--) {
      for (let hour = 0; hour < 24; hour++) {
        const at = new Date(instant - day * 86_400_000);
        at.setUTCHours(hour, 0, 0, 0);

        const activity = Math.max(
          0,
          Math.sin((hour - 6) / 14 * Math.PI)
        );

        const count = restricted
          ? 0
          : Math.max(
              0,
              Math.round(
                capacity * 0.56 * activity +
                (random() - 0.5) * 3
              )
            );

        insertReading(db, {
          cluster_id: clusterId,
          event_id: randomUUID(),
          room_id: roomId,
          sensor_id: sensorId,
          source: 'demo',
          captured_at: at.toISOString(),
          present: (count > 0 ? 1 : 0),
          count,
          confidence: 0.82,
          lower_count: Math.max(0, count - 2),
          upper_count: count + 2,
          duration_seconds: 300,
          event_type:
            hour === 8 && count > 0
              ? 'entry'
              : 'reading',
          positions: [],
          recorded_at:now()
        });
      }
    }

    // Insert the current demo reading.
    insertReading(db, {
      cluster_id: clusterId,
      event_id: randomUUID(),
      room_id: roomId,
      sensor_id: sensorId,
      source: 'demo',
      captured_at: now(),
      present: (initial > 0 ? 1 : 0),
      count: initial,
      confidence: 0.82,
      lower_count: Math.max(0, initial - 2),
      upper_count: initial + 2,
      duration_seconds: 5,
      event_type: 'reading',
      positions: [],
      recorded_at: now()
    });
  }
}

export function insertReading(db: DatabaseSync, r: SensorReading) {
  // Ensure the room exists and obtain its restricted status.
  const room = db.prepare(`
    SELECT *
    FROM rooms
    WHERE id = ?
  `).get(r.room_id) as unknown as Room | undefined;
  requireValue(room, "Rooms table does not match room schema",)

  if (!room) {
    throw new HttpError(404, 'Room not found.');
  }

  // If supplied, ensure the cluster belongs to this room.
  if (r.cluster_id != null) {
    const cluster = db.prepare(`
      SELECT id
      FROM clusters
      WHERE id = ?
        AND room_id = ?
    `).get(r.cluster_id, r.room_id);

    if (!cluster) {
      throw new HttpError(
        404,
        'Cluster not found in the specified room.'
      );
    }
  }

  // If supplied, ensure the sensor belongs to a cluster
  // associated with this room.
  if (r.sensor_id != null) {
    const sensor = db.prepare(`
      SELECT sensors.id
      FROM sensors
      JOIN clusters
        ON clusters.id = sensors.cluster_id
      WHERE sensors.id = ?
        AND clusters.room_id = ?
    `).get(r.sensor_id, r.room_id);

    if (!sensor) {
      throw new HttpError(
        404,
        'Sensor not found in the specified room.'
      );
    }
  }

  // Prevent duplicate events. event_id is not currently
  // declared UNIQUE in the schema.
  const existing = db.prepare(`
    SELECT id
    FROM readings
    WHERE event_id = ?
  `).get(r.event_id);

  if (existing) {
    return { duplicate: true };
  }

  // Find the most recent reading for this room and source.
  const previous = db.prepare(`
    SELECT *
    FROM readings
    WHERE room_id = ?
      AND source = ?
    ORDER BY captured_at DESC, id DESC
    LIMIT 1
  `).get(r.room_id, r.source);

  const receivedAt = now();

  db.prepare(`
    INSERT INTO readings (
      cluster_id,
      event_id,
      room_id,
      sensor_id,
      source,
      captured_at,
      received_at,
      present,
      count,
      confidence,
      lower_count,
      upper_count,
      positions,
      duration_seconds,
      event_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    r.cluster_id ?? null,
    r.event_id,
    r.room_id,
    r.sensor_id ?? null,
    r.source,
    r.captured_at,
    receivedAt,
    Number(r.present),
    r.count ?? null,
    r.confidence ?? null,
    r.lower_count ?? null,
    r.upper_count ?? null,
    JSON.stringify(r.positions ?? []),
    r.duration_seconds ?? 0,
    r.event_type ?? 'reading'
  );

  const isNewer =
    !previous || 
    previous.captured_at === null ||
    r.captured_at >= previous.captured_at;

  // Generate an alert if occupancy is detected in a
  // restricted room and the reading represents a new event.
  
  //* before adding an alert, query for an existing open alert
  const openRestrictedAlert = db.prepare(`
    SELECT 1
    FROM alerts
    WHERE room_id = ?
      AND source = ?
      AND acknowledged_at IS NULL
      AND type = 'restricted'
    LIMIT 1
  `).get(r.room_id, r.source);

  if (
    isNewer &&
    room.restricted &&
    r.present &&
    (
      !previous ||
      !previous.present ||
      r.event_type === 'entry'
    ) && !openRestrictedAlert // check for an open alert before adding a new one
  ) {
    db.prepare(`
      INSERT INTO alerts (
        id,
        room_id,
        source,
        detected_at,
        captured_at,
        type,
        message
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      room.id,
      r.source,
      receivedAt,
      r.captured_at,
      'restricted',
      'Occupancy detected in a restricted room'
    );
  }

  const openCapacityAlert = db.prepare(`
    SELECT 1
    FROM alerts
    WHERE room_id = ?
      AND source = ?
      AND acknowledged_at IS NULL
      AND type = 'capacity'
    LIMIT 1
  `).get(r.room_id, r.source);

  if (
    isNewer &&
    r.count &&
    r.count > room.capacity &&
    !openCapacityAlert // check for an open alert before adding a new one
  ) {
    db.prepare(`
      INSERT INTO alerts (
        id,
        room_id,
        source,
        detected_at,
        captured_at,
        type,
        message
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      room.id,
      r.source,
      receivedAt,
      r.captured_at,
      'capacity',
      'Occupancy detected greater than capacity of room'
    );
  }

  return { duplicate: false };
}

export function createInitialSetup(
  name: string,
  db: DatabaseSync,
  email: string,
  password: Password,
  buildingName: string,
  demo: boolean
) {
  // Prevent two simultaneous setup requests from creating
  // multiple initial accounts.
  db.exec('BEGIN IMMEDIATE');

  try {
    const existingUser = db.prepare(`
      SELECT id
      FROM users
      LIMIT 1
    `).get();

    if (existingUser) {
      throw new HttpError(
        402,
        'Initial setup is already complete.'
      );
    }

    // Create the initial user.
    const { userId } = createUser(db,
      name,
      email,
      password
    );

    // Create the initial building.
    const buildingId = randomUUID();

    db.prepare(`
      INSERT INTO buildings (
        id,
        name,
        plan,
        plan_type,
        width,
        length
      ) VALUES (?, ?, NULL, NULL, 50, 50)
    `).run(
      buildingId,
      buildingName.trim()
    );

    // Associate the user with their building.
    db.prepare(`
      INSERT INTO user_buildings (
        user_id,
        building_id,
        role
      ) VALUES (?, ?, 'owner')
    `).run(
      userId,
      buildingId
    );

    // Optionally create demo rooms, clusters, sensors,
    // and historical occupancy readings.
    if (demo) {
      seedBuilding(db, buildingId);
    }

    db.exec('COMMIT');

    return {
      userId,
      buildingId
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
