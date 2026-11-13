import { Router } from 'express';
import { randomUUID } from 'node:crypto';

//typescript change mjs to js
import { requireValue } from '../services/requireValue.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();

const SENSOR_TYPES = ['mmwave', 'husky', 'thermal'];
const EDIT_ROLES = new Set(['owner', 'admin']);

//Typescript imports
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import type { User } from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';



interface EditableRoomRow {
    id: UUID,
    building_id: UUID,
    role: BuildingRole
};

interface ClusterRow {
    id: UUID,
    cluster_identifier: string,
    room_id: UUID,
    building_id: UUID,
    role: BuildingRole
}

/*
CREATE TABLE IF NOT EXISTS sensors (
      id TEXT PRIMARY KEY,
      cluster_id TEXT NOT NULL REFERENCES clusters(id),
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      z REAL NOT NULL,
      pitch REAL NOT NULL,
      rotation REAL NOT NULL,

      UNIQUE(cluster_id, type)
    );
*/

interface SensorRow {
// id,
// cluster_id,
// name,
// type,
// x,
// y,
// rotation,
// enabled
    id: UUID,
    cluster_id: UUID,
    name: string,
    type: string,
    x: number,
    y: number,
    rotation: number,
    enabled: boolean
    //! z and pitch aren't used
}


//TODO it seems like pitch and z aren't really being used elsewhere
// maybe just remove them from the database??
interface EnrichedSensorRow extends SensorRow {
    //* add z and pitch from the sensors table
    z: number,
    pitch: number,
    //* add room_id, building_id, and role from the clusters and rooms tables
    room_id: UUID,
    building_id: UUID,
    role: BuildingRole
}



// Find a room the user can access and verify they can edit it.
function roomFor(db: DatabaseSync, id: UUID, user: User, requireEdit = true) {
    const room = db.prepare(`
        SELECT
            rooms.id,
            rooms.building_id,
            user_buildings.role
        FROM rooms
        JOIN user_buildings
          ON user_buildings.building_id = rooms.building_id
        WHERE rooms.id = ?
          AND user_buildings.user_id = ?
    `).get(id, user.id) as unknown as EditableRoomRow | undefined;

    requireValue(room, 'Room not found or access denied.', 404);

    if (requireEdit) {
        requireValue(
            EDIT_ROLES.has(room.role),
            'You do not have permission to modify sensors in this building.',
            403
        );
    }

    return room;
}

// Find a cluster the user can access and verify they can edit it.
function clusterFor(db: DatabaseSync, id: UUID, user: User, requireEdit = true) {
    const cluster = db.prepare(`
        SELECT
            clusters.id,
            clusters.cluster_identifier,
            clusters.room_id,
            rooms.building_id,
            user_buildings.role
        FROM clusters
        JOIN rooms
          ON rooms.id = clusters.room_id
        JOIN user_buildings
          ON user_buildings.building_id = rooms.building_id
        WHERE clusters.id = ?
          AND user_buildings.user_id = ?
    `).get(id, user.id) as unknown as ClusterRow | undefined;

    requireValue(cluster, 'Cluster not found or access denied.', 404);

    if (requireEdit) {
        requireValue(
            EDIT_ROLES.has(cluster.role),
            'You do not have permission to modify sensors in this building.',
            403
        );
    }

    return cluster;
}

// Validate normalized coordinates.
function normalized(value: unknown, name: string): number {
    requireValue(
        //TODO do we even need the typeof value check? It should be a number if it passes the normalized check.
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1,
        `${name} must be a number between 0 and 1.`
    );

    return value;
}

// Validate rotation in degrees.
function rotation(value: unknown): number {
    //TODO same as above, do we need the typeof check? 
    requireValue(
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value < 360,
        'rotation must be a number between 0 and 360 degrees.'
    );

    return value;
}

// Validate and normalize the sensor name.
function sensorName(value: unknown): string {
    //Todo same as above, do we need the typeof check?
    requireValue(
        typeof value === 'string',
        'name must be a string.'
    );

    const name = value.trim();

    requireValue(
        name.length > 0 && name.length <= 100,
        'name must contain between 1 and 100 characters.'
    );

    return name;
}

// Validate sensor type.
function sensorType(value: unknown): string {
    requireValue(
        // typeof value === 'string' &&
        typeof value === 'string' &&
        SENSOR_TYPES.includes(value),
        `Sensor type must be one of: ${SENSOR_TYPES.join(', ')}.`
    );

    return value;
}

// Find a sensor belonging to a building the user can access.
function sensorFor(db: DatabaseSync, id: string, user: User, requireEdit = true): EnrichedSensorRow {
    const sensor = db.prepare(`
        SELECT
            sensors.*,
            clusters.room_id,
            rooms.building_id,
            user_buildings.role
        FROM sensors
        JOIN clusters
          ON clusters.id = sensors.cluster_id
        JOIN rooms
          ON rooms.id = clusters.room_id
        JOIN user_buildings
          ON user_buildings.building_id = rooms.building_id
        WHERE sensors.id = ?
          AND user_buildings.user_id = ?
    `).get(id, user.id) as unknown as EnrichedSensorRow | undefined;

    requireValue(sensor, 'Sensor not found or access denied.', 404);

    if (requireEdit) {
        requireValue(
            EDIT_ROLES.has(sensor.role),
            'You do not have permission to modify this sensor.',
            403
        );
    }

    return sensor;
}

// Ensure the cluster does not already have another sensor of this type.
function ensureUniqueSensorType(db: DatabaseSync, clusterId: UUID, type: string, excludeSensorId: UUID | null = null) {
    const existing = db.prepare(`
        SELECT id
        FROM sensors
        WHERE cluster_id = ?
          AND type = ?
          AND (? IS NULL OR id != ?)
    `).get(clusterId, type, excludeSensorId, excludeSensorId) as unknown as { id: UUID } | undefined;

    requireValue(
        !existing,
        `This cluster already has a '${type}' sensor.`,
        409
    );
}

// Create an individual sensor.
//! This is now depricated, use clusters post and patch instead
router.post('/sensors', authenticate, (req, res, next) => {
    try {
        const db = req.app.locals.db;
        const user = req.user;
        const body = req.body;

        requireValue(
            body !== null &&
            typeof body === 'object' &&
            !Array.isArray(body),
            'Request body must be an object.'
        );

        // this is needed to make sure that user is not null
        requireValue(user, 'Not authenticated.', 401);

        const cluster = clusterFor(db, body.cluster_id, user);

        const name = sensorName(body.name);
        const type = sensorType(body.type);
        const x = normalized(body.x, 'x');
        const y = normalized(body.y, 'y');
        const angle = rotation(body.rotation);

        ensureUniqueSensorType(db, cluster.id, type);

        const id = randomUUID();

        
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
            id,
            cluster.id,
            name,
            type,
            x,
            y,
            angle
        );

        //TODO why don't we care about pitch?
        const sensor = db.prepare(`
            SELECT
                id,
                cluster_id,
                name,
                type,
                x,
                y,
                rotation,
                enabled
            FROM sensors
            WHERE id = ?
        `).get(id) as unknown as SensorRow | undefined;

        requireValue(sensor, 'Failed to create sensor.', 500);

        return res.status(201).json({ sensor });
    } catch (error) {
        return next(error);
    }
});

// Partially update an existing sensor.
//TODO Koen will look at to see if it matches our planned implementation
router.patch('/sensors/:id', authenticate, (req, res, next) => {
    try {
        const db = req.app.locals.db;
        const user = req.user;
        const body = req.body;

        requireValue(
            body !== null &&
            typeof body === 'object' &&
            !Array.isArray(body),
            'Request body must be an object.'
        );

        // const sensorId = req.params.id;

        // requireValue(
        //     typeof sensorId === 'string' && isUuid(sensorId),
        //     'Invalid sensor ID.'
        // );

        // Confirm the sensor exists and the user can edit its current building.
        requireValue(
            user !== null && typeof user === 'object',
            'Invalid User'
        );

        // Check if the sensor exists and the user can edit it.
        const sensor = sensorFor(db, req.params.id[0], user);

        // Fields that this endpoint permits users to modify.
        const allowedFields = new Set([
            'cluster_id',
            'name',
            'type',
            'x',
            'y',
            'rotation'
        ]);

        requireValue(
            Object.keys(body).every(field => allowedFields.has(field)),
            'Request contains unsupported sensor fields.'
        );

        const updates = [];
        const values = [];

        // Determine the target cluster, checking its permissions if changed.
        let targetClusterId = sensor.cluster_id;

        if (Object.hasOwn(body, 'cluster_id')) {
            const targetCluster = clusterFor(
                db,
                body.cluster_id,
                user
            );

            targetClusterId = targetCluster.id;

            if (targetClusterId !== sensor.cluster_id) {
                updates.push('cluster_id = ?');
                values.push(targetClusterId);
            }
        }

        const fields = {
            name: sensorName,
            type: sensorType,
            x: (value: unknown) => normalized(value, 'x'),
            y: (value: unknown) => normalized(value, 'y'),
            rotation: (value: unknown) => rotation(value)
        };

        let targetType = sensor.type;

        for (const [field, validate] of Object.entries(fields)) {
            if (Object.hasOwn(body, field)) {
                //TODO it seems to be angry about it not being assignable to type never
                const value = validate(body[field]);

                if (field === 'type') {
                    requireValue(
                        typeof value === 'string',
                        'type must be a string.'
                    );
                    targetType = value;
                }

                updates.push(`${field} = ?`);
                values.push(value);
            }
        }

        requireValue(
            updates.length > 0,
            'At least one sensor field must be provided.'
        );

        // Check uniqueness against the sensor's destination cluster and type.
        if (
            targetClusterId !== sensor.cluster_id ||
            targetType !== sensor.type
        ) {
            ensureUniqueSensorType(
                db,
                targetClusterId,
                targetType,
                sensor.id
            );
        }

        values.push(sensor.id);

        db.prepare(`
            UPDATE sensors
            SET ${updates.join(', ')}
            WHERE id = ?
        `).run(...values);

        const updatedSensor = db.prepare(`
            SELECT
                id,
                cluster_id,
                name,
                type,
                x,
                y,
                rotation,
                enabled
            FROM sensors
            WHERE id = ?
        `).get(sensor.id);

        return res.status(200).json({ sensor: updatedSensor });
    } catch (error) {
        return next(error);
    }
});

export default router;