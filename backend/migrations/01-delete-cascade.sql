-- Foreign keys must be disabled before beginning the transaction.
PRAGMA foreign_keys = OFF;

BEGIN IMMEDIATE;

-- Create replacement tables.

CREATE TABLE rooms_new (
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

CREATE TABLE clusters_new (
    id TEXT PRIMARY KEY,
    cluster_identifier TEXT NOT NULL UNIQUE,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    credential_hash TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);

CREATE TABLE sensors_new (
    id TEXT PRIMARY KEY,
    cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
    name TEXT,
    type TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    pitch REAL NOT NULL,
    rotation REAL NOT NULL DEFAULT 0 CHECK(rotation >= 0 AND rotation < 360),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
    UNIQUE(cluster_id, type)
);

CREATE TABLE cluster_telemetry_new (
    id INTEGER PRIMARY KEY,
    cluster_id TEXT NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
    captured_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    awake INTEGER NOT NULL CHECK(awake IN (0, 1)),
    payload TEXT NOT NULL
);

CREATE TABLE readings_new (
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

CREATE TABLE alerts_new (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    acknowledged_at TEXT,
    message TEXT NOT NULL
);

-- Copy existing data.

INSERT INTO rooms_new SELECT * FROM rooms;
INSERT INTO clusters_new SELECT * FROM clusters;
INSERT INTO sensors_new SELECT * FROM sensors;
INSERT INTO cluster_telemetry_new SELECT * FROM cluster_telemetry;
INSERT INTO readings_new SELECT * FROM readings;
INSERT INTO alerts_new SELECT * FROM alerts;

-- Remove the old tables, children first.

DROP TABLE alerts;
DROP TABLE readings;
DROP TABLE cluster_telemetry;
DROP TABLE sensors;
DROP TABLE clusters;
DROP TABLE rooms;

-- Replace them with the new tables.

ALTER TABLE rooms_new RENAME TO rooms;
ALTER TABLE clusters_new RENAME TO clusters;
ALTER TABLE sensors_new RENAME TO sensors;
ALTER TABLE cluster_telemetry_new RENAME TO cluster_telemetry;
ALTER TABLE readings_new RENAME TO readings;
ALTER TABLE alerts_new RENAME TO alerts;

-- Restore indexes.

CREATE INDEX idx_cluster_telemetry_cluster_time
ON cluster_telemetry(cluster_id, captured_at);

CREATE INDEX idx_readings_room_source_time
ON readings(room_id, source, captured_at);

CREATE INDEX idx_alerts_room_time
ON alerts(room_id, detected_at);

-- Check foreign-key integrity before committing.
PRAGMA foreign_key_check;

COMMIT;

PRAGMA foreign_keys = ON;