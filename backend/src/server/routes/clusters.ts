import { Router } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';

import { hash } from '../store.js';
import { requireValue } from '../services/requireValue.mjs';
import { authenticate } from '../middleware/auth.mjs';
import { DatabaseSync } from 'node:sqlite';

import type { UUID } from 'node:crypto';
import type { BuildingRole } from '../types/building.js';
import type { Sensor } from '@ssd/contracts';
import { SensorType } from '../types/sensor.js';
const router = Router();

const EDIT_ROLES = new Set(['owner', 'admin']);
const SENSOR_TYPES = ['mmwave', 'husky', 'thermal'];

interface EditableRoomRow {
    id: UUID,
    building_id: UUID,
    role: BuildingRole
};

interface ClusterSensorRow {
    id: UUID,
    type: SensorType
}

interface ClusterRow {
    id: UUID,
    cluster_identifier: string,
    room_id: UUID,
    building_id: UUID
}

/**
 * Verify that a room exists and the user has permission to manage
 * clusters in its building.
 */
function getEditableRoom(db: DatabaseSync, roomId: UUID, userId: UUID) {
    const room = db.prepare(`
        SELECT
            r.id,
            r.building_id,
            ub.role
        FROM rooms AS r
        JOIN user_buildings AS ub
          ON ub.building_id = r.building_id
        WHERE r.id = ?
          AND ub.user_id = ?
    `).get(roomId, userId) as unknown as EditableRoomRow | undefined;
    // TODO: fix requirevalue

    requireValue(
        room,
        'Room not found or you do not have access to its building.',
        404
    );

    requireValue(
        EDIT_ROLES.has(room.role),
        'You do not have permission to manage clusters in this building.',
        403
    );

    return room;
}

/**
 * Validate and normalize a sensor_types array.
 */
function validateSensors(sensors: Sensor[]) {
    requireValue(
        sensors.length > 0,
        'A cluster must have at least one sensor.'
    );

    requireValue(
        sensors.every(sensor =>
            sensor !== null &&
            typeof sensor === 'object' &&
            !Array.isArray(sensor)
        ),
        'Each sensor must be an object.'
    );

    const seenTypes = new Set();

    for (const sensor of sensors) {
        requireValue(
            typeof sensor.type === 'string' &&
            SENSOR_TYPES.includes(sensor.type),
            `Sensor type must be one of: ${SENSOR_TYPES.join(', ')}.`
        );

        requireValue(
            !seenTypes.has(sensor.type),
            `Duplicate sensor type '${sensor.type}'.`
        );

        seenTypes.add(sensor.type);

        requireValue(
            typeof sensor.x === 'number' &&
            Number.isFinite(sensor.x) &&
            sensor.x >= 0 && sensor.x <= 1,
            `Sensor '${sensor.type}' must have a finite x coordinate between 0 and 1.`
        );

        requireValue(
            typeof sensor.y === 'number' &&
            Number.isFinite(sensor.y) &&
            sensor.y >= 0 && sensor.y <= 1,
            `Sensor '${sensor.type}' must have a finite y coordinate between 0 and 1.`
        );

        requireValue(
            typeof sensor.rotation === 'number' &&
            Number.isFinite(sensor.rotation) &&
            sensor.rotation >= 0 &&
            sensor.rotation < 360,
            `Sensor '${sensor.type}' rotation must be between 0 and 359.999... degrees.`
        );
    }

    return sensors;

}

function syncSensors(db: DatabaseSync, clusterId: UUID, sensors: Sensor[]) {
    const desiredTypes = new Set(sensors.map(sensor => sensor.type));

    const existingSensors = db.prepare(`
        SELECT id, type
        FROM sensors
        WHERE cluster_id = ?
    `).all(clusterId) as unknown as ClusterSensorRow[] | undefined;

    const existingTypes = new Set(
        existingSensors.map(sensor => sensor.type)
    );

    const disableSensor = db.prepare(`
        UPDATE sensors
        SET enabled = 0
        WHERE cluster_id = ?
        AND type = ?
    `);

    const upsertSensor = db.prepare(`
        INSERT INTO sensors (
            id,
            cluster_id,
            name,
            type,
            x,
            y,
            rotation,
            enabled
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(cluster_id, type)
        DO UPDATE SET
            x = excluded.x,
            y = excluded.y,
            rotation = excluded.rotation,
            enabled = 1
    `);

    // Disable sensor types omitted from the new configuration.
    for (const existing of existingSensors) {
        if (!desiredTypes.has(existing.type)) {
            disableSensor.run(clusterId, existing.type);
        }
    }

    // Create missing sensors or update existing sensor configurations.
    for (const sensor of sensors) {
        upsertSensor.run(
            randomUUID(),
            clusterId,
            `${sensor.type} sensor`,
            sensor.type,
            sensor.x,
            sensor.y,
            sensor.rotation
        );
    }

}

/**
 * Create a sensor record for a sensor type that does not yet have
 * a record associated with the cluster.
 *
 * The initial position and rotation are defaults. The frontend can
 * update them through the sensor-management endpoint later.
 */
function createSensor(db: DatabaseSync, clusterId: UUID, type: SensorType) {
    const sensorId = randomUUID();

    db.prepare(`
        INSERT INTO sensors (
            id,
            cluster_id,
            name,
            type,
            x,
            y,
            rotation,
            enabled
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
        sensorId,
        clusterId,
        `${type} sensor`,
        type,
        0,
        0,
        0
    );
}

/**
 * Synchronize the cluster's registered sensor types.
 *
 * Existing sensor records are preserved. Types that are no longer
 * selected are disabled, and selected types are enabled or created.
 */
function syncSensorTypes(db: DatabaseSync, clusterId: UUID, sensorTypes: SensorType[]) {
    const desiredTypes = new Set(sensorTypes);

    const existingSensors = db.prepare(`
        SELECT id, type
        FROM sensors
        WHERE cluster_id = ?
    `).all(clusterId) as unknown as ClusterSensorRow[] | undefined;

    const existingTypes = new Set(
        existingSensors.map(sensor => sensor.type)
    );

    const disableSensor = db.prepare(`
        UPDATE sensors
        SET enabled = 0
        WHERE cluster_id = ?
          AND type = ?
    `);

    const enableSensor = db.prepare(`
        UPDATE sensors
        SET enabled = 1
        WHERE cluster_id = ?
          AND type = ?
    `);

    for (const sensor of existingSensors) {
        if (!desiredTypes.has(sensor.type)) {
            disableSensor.run(clusterId, sensor.type);
        }
    }

    for (const type of desiredTypes) {
        if (existingTypes.has(type)) {
            enableSensor.run(clusterId, type);
        } else {
            createSensor(db, clusterId, type);
        }
    }
}

/**
 * Return the cluster's current configuration.
 */
function getClusterDetails(db: DatabaseSync, clusterId: UUID) {
    const cluster = db.prepare(`
        SELECT
            id,
            cluster_identifier,
            room_id,
            enabled
        FROM clusters
        WHERE id = ?
    `).get(clusterId);

    if (!cluster) {
        return null;
    }

    const sensors = db.prepare(`
        SELECT id, type, name, x, y, rotation
        FROM sensors
        WHERE cluster_id = ?
        AND enabled = 1
        ORDER BY type
    `).all(clusterId);

    return {
        ...cluster,
        sensors
    };
}

/**
 * Execute a synchronous SQLite transaction and roll it back on failure.
 */
function transaction(db: DatabaseSync, callback) {
    db.exec('BEGIN IMMEDIATE');

    try {
        const result = callback();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

/**
 * POST /clusters
 *
 * Create a cluster, associate it with a room, and register its sensors.
 */
router.post('/clusters', authenticate, (req, res, next) => {
    try {
        const db = req.app.locals.db;
        const userId = req.user.id;

        const {
            cluster_identifier: clusterIdentifier,
            room_id: roomId,
            sensors: requestedSensors
        } = req.body ?? {};

        requireValue(
            typeof clusterIdentifier === 'string' &&
            clusterIdentifier.trim().length > 0 &&
            clusterIdentifier.trim().length <= 100,
            'cluster_identifier must be a nonempty string of at most 100 characters.'
        );

        requireValue(
            typeof roomId === 'string' &&
            roomId.trim().length > 0,
            'room_id must be a nonempty string.'
        );

        const normalizedIdentifier = clusterIdentifier.trim();
        const normalizedRoomId = roomId.trim();
        const sensors = validateSensors(requestedSensors);

        // Check the target room and user's permissions.
        getEditableRoom(db, normalizedRoomId, userId);

        // Give each cluster a unique, unpredictable hardware credential.
        const clusterId = randomUUID();
        const credential = randomBytes(32).toString('base64url');
        const credentialHash = hash(credential);

        transaction(db, () => {
            const existing = db.prepare(`
                SELECT id
                FROM clusters
                WHERE cluster_identifier = ?
            `).get(normalizedIdentifier);

            requireValue(
                !existing,
                'A cluster with this cluster_identifier already exists.',
                409
            );

            db.prepare(`
                INSERT INTO clusters (
                    id,
                    cluster_identifier,
                    room_id,
                    credential_hash,
                    enabled
                )
                VALUES (?, ?, ?, ?, 1)
            `).run(
                clusterId,
                normalizedIdentifier,
                normalizedRoomId,
                credentialHash
            );

            syncSensors(db, clusterId, sensors);
        });

        const cluster = getClusterDetails(db, clusterId);

        return res.status(201).json({
            ...cluster,
            // This is the only time the plaintext credential is returned.
            credential
        });
    } catch (error) {
        return next(error);
    }
});

/**
 * PATCH /clusters/:id
 *
 * Update the room, sensor types, or both.
 */
router.patch('/clusters/:id', authenticate, (req, res, next) => {
    try {
        const db = req.app.locals.db;
        const userId = req.user.id;
        const clusterId = req.params.id;
        const body = req.body ?? {};

        const allowedFields = new Set(['room_id', 'sensors']);

        requireValue(
            Object.keys(body).every(key => allowedFields.has(key)),
            'Only room_id and sensors may be updated.'
        );

        requireValue(
            Object.hasOwn(body, 'sensors'),
            'Provide the complete sensors array, including every sensor to keep.'
        );

        const currentCluster = db.prepare(`
            SELECT
                c.id,
                c.cluster_identifier,
                c.room_id,
                r.building_id
            FROM clusters AS c
            JOIN rooms AS r
              ON r.id = c.room_id
            WHERE c.id = ?
        `).get(clusterId);

        requireValue(
            currentCluster,
            'Cluster not found.',
            404
        );

        // A user must be authorized to manage the cluster in its current
        // building, even if the request moves it to another building.
        getEditableRoom(db, currentCluster.room_id, userId);

        let targetRoomId = currentCluster.room_id;

        if (Object.hasOwn(body, 'room_id')) {
            requireValue(
                typeof body.room_id === 'string' &&
                body.room_id.trim().length > 0,
                'room_id must be a nonempty string.'
            );

            targetRoomId = body.room_id.trim();

            // This also checks permissions if the target room is in
            // a different building.
            getEditableRoom(db, targetRoomId, userId);
        }

        let sensors: Sensor[];

        if (Object.hasOwn(body, 'sensors')) {
            sensors = validateSensors(body.sensors);
        }

        transaction(db, () => {
            if (targetRoomId !== currentCluster.room_id) {
                db.prepare(`
                    UPDATE clusters
                    SET room_id = ?
                    WHERE id = ?
                `).run(targetRoomId, clusterId);
            }

            if (sensors !== undefined) {
                syncSensors(db, clusterId, sensors);
            }
        });

        const updatedCluster = getClusterDetails(db, clusterId);

        return res.status(200).json(updatedCluster);
    } catch (error) {
        return next(error);
    }
});

router.get('/clusters', authenticate, (req, res, next) => {
  const db = req.app.locals.db;

  try {
    requireValue(typeof req.query.building_id === 'string' && req.query.building_id.length > 0, 'building_id is required.');
    const membership = db.prepare('SELECT building_id FROM user_buildings WHERE building_id = ? AND user_id = ?').get(req.query.building_id, req.user.id);
    requireValue(membership, 'Building not found.', 404);
    const clusters = db.prepare(`
      SELECT
        c.id,
        c.cluster_identifier,
        c.room_id,
        c.enabled
      FROM clusters c
      JOIN rooms r ON r.id = c.room_id
      JOIN user_buildings ub ON ub.building_id = r.building_id
      WHERE r.building_id = ? AND ub.user_id = ?
      ORDER BY c.cluster_identifier
    `).all(req.query.building_id, req.user.id);

    const result = clusters.map(cluster => ({
      ...cluster,
      sensors: db.prepare(`
        SELECT
          id,
          type,
          name,
          x,
          y,
          rotation
        FROM sensors
        WHERE cluster_id = ?
          AND enabled = 1
        ORDER BY type
      `).all(cluster.id)
    }));

    return res.json({ clusters: result });
  } catch (err) {
    return next(err);
  }
});

export default router;