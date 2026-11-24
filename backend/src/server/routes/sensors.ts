import { Router, Request, Response, NextFunction } from 'express';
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
import { SensorsPatchRequest, SensorsPatchRequestSchema, type SensorsPatchResponse, type User } from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';
import { HttpError } from '../../types/errors/http-error.js';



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

interface EnrichedSensorRow extends SensorRow {
    //* add z and pitch from the sensors table
    z: number,
    pitch: number,
    //* add room_id, building_id, and role from the clusters and rooms tables
    room_id: UUID,
    building_id: UUID,
    role: BuildingRole
}

function checkSensorFitsFloorplan(x: number, y: number){
    return true;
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
function clusterFor(db: DatabaseSync, id: string, user: User, requireEdit = true) {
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
    throw new HttpError(501, "POST Sensor is deprecated, use POST or PATCH clusters");
});

// Partially update an existing sensor.
router.patch('/sensors/:id', authenticate, (req: Request<{ id: string }, SensorsPatchResponse, SensorsPatchRequest>, res: Response<SensorsPatchResponse>, next: NextFunction) => {
    try {
        const db = req.app.locals.db;
        const user = req.user;
        const body = SensorsPatchRequestSchema.parse(req.body);

        requireValue(user, "Not authenticated", 401);
        requireValue(req.params.id, "Must provide id as query param", 400);

        // Check if the sensor exists and the user can edit it.
        const sensor = sensorFor(db, req.params.id, user);

        // Determine the target cluster, checking its permissions if changed.
        let targetClusterId = sensor.cluster_id;

        if (body.cluster_id !== undefined) {
            const targetCluster = clusterFor(
                db,
                body.cluster_id,
                user
            );

            targetClusterId = targetCluster.id;

        }
        
        // Check uniqueness against the sensor's destination cluster and type.
        if (
            targetClusterId !== sensor.cluster_id || (body.type !== undefined && body.type !== sensor.type)
        ) {
            ensureUniqueSensorType(
                db,
                targetClusterId,
                body.type ?? sensor.type,
                sensor.id
            );
        }

        //TODO Replace with call to database getting building dimensions
        

        const buildingLimits = {min_x: -999, max_x: 999, min_y: -999, max_y:999};

        if (body['x'] !== undefined){
            if (buildingLimits['min_x'] < body['x'] || buildingLimits['max_x'] > body['x']){
                throw new HttpError(409, "Sensor outside building");
            }
        }
        
        if (body['y'] !== undefined){
            if (buildingLimits['min_y'] < body['y'] || buildingLimits['max_y'] > body['y']){
                throw new HttpError(409, "Sensor outside building");
            }
        } 

        // UPDATE the addressed record; an upsert can create a second sensor
        // without an ID/name when its type or cluster changes.
        const fields = ['cluster_id', 'name', 'type', 'x', 'y', 'z', 'pitch', 'rotation'] as const;
        const updates: string[] = [];
        const values: (string | number)[] = [];
        for (const field of fields) {
            if (body[field] !== undefined) {
                updates.push(`${field} = ?`);
                values.push(body[field]);
            }
        }
        db.prepare(`UPDATE sensors SET ${updates.join(', ')} WHERE id = ?`).run(...values, sensor.id);

        const updatedSensor = db.prepare(`
            SELECT
                id,
                cluster_id,
                name,
                type,
                x,
                y,
                z,
                pitch,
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
