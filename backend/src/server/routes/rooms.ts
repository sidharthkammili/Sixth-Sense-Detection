import { Router } from 'express';
import { randomUUID } from 'node:crypto';

const router = Router();

//Typescript imports
import { requireValue } from '../services/requireValue.js';
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import { type User, type Room, RoomPostRequestSchema, RoomPatchRequestSchema} from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';
import { buildingFor, requireRole } from '../services/buildingFor.js';
import { HttpError } from '../../types/errors/http-error.js';
import { parse } from 'node:path';


// Room is defined as having all values from the room table
// enriched room adds the building name and the role of the user in that building
interface enrichedRoomRow extends Room {
    building_id: string;
    building_name: string;
    role: BuildingRole;
}

interface SensorRow {
// id,
// cluster_id,
// name,
// type,
// x,
// y,
// z
// rotation,
// enabled,
// pitch
    id: UUID,
    cluster_id: UUID,
    name: string,
    type: string,
    x: number,
    y: number,
    z: number,
    rotation: number,
    enabled: boolean
    pitch: number,
}

interface RoomGeometry {
  x: number,
  y: number,
  width: number,
  length: number,
  height: number,
}

function roomFor(db: DatabaseSync, roomId: string, userId: string) {
  const row = db.prepare(`
    SELECT
      rooms.*,
      buildings.name AS building_name,
      user_buildings.role
    FROM rooms
    JOIN buildings
      ON buildings.id = rooms.building_id
    JOIN user_buildings
      ON user_buildings.building_id = buildings.id
    WHERE rooms.id = ?
      AND user_buildings.user_id = ?
  `).get(roomId, userId) as unknown as enrichedRoomRow | undefined;

  requireValue(row, 'Room not found.', 404);
  return row;
}

function checkRoomFitsFloorplan(building: { width: number; length: number }, geometry: RoomGeometry) {
  return geometry.width > 0 && geometry.length > 0 && geometry.height > 0
    && Math.abs(geometry.x) + geometry.width / 2 <= building.width / 2
    && Math.abs(geometry.y) + geometry.length / 2 <= building.length / 2;
}

function checkRoomGeometryConflict(db: DatabaseSync, geometry: RoomGeometry) {
  //TODO: optionally implement checking overlapping rooms
  return true;
}

router.get('/rooms', (req, res) => {
  const db = req.app.locals.db;

  // make sure user exists before placing it into buildingFor...
  requireValue(req.user, 'You must be logged in to view rooms.', 401);

  // make sure req.query.building_id exists and is a valid UUID
  requireValue(
    req.query.building_id && typeof req.query.building_id === 'string',
    'You must supply a building_id query parameter.',
    400
  );
  const building = buildingFor(
    db,
    req.query.building_id,
    req.user.id
  );

  const rooms = db.prepare(`
    SELECT *
    FROM rooms
    WHERE building_id = ?
  `).all(building.id) as unknown as Room[] | undefined;
  
  requireValue(rooms, 'No rooms found for this building.', 404);
  
  const result = rooms.map(room => ({
    ...room,
    restricted: Boolean(room.restricted),
    // ! it seems redundant to get cluster_id when the sensors table already has a value called cluster_id, so call join but don't add cluster_id to the list of selected columns
    sensors: db.prepare(`
      SELECT sensors.*
      FROM sensors
      JOIN clusters
        ON clusters.id = sensors.cluster_id
      WHERE clusters.room_id = ?
    `).all(room.id) as unknown as SensorRow[] | undefined
  }));

  return res.json({ rooms: result });
});

router.post('/rooms', (req, res, next) => {
  try {
    const db = req.app.locals.db;
    const parsedBody = RoomPostRequestSchema.safeParse(req.body);

    if(!parsedBody.success){
      console.log(parsedBody.error.message);
      throw new HttpError(400, "Invalid Request Shape");
    }

    const b = parsedBody.data;

    requireValue(req.user, 'You must be logged in to create a room.', 401);

    const building = buildingFor(
      db,
      b.building_id,
      req.user.id
    );

    requireRole(building.role, ['owner', 'admin']);

    const geometry = {x: b.x, y: b.y, width: b.width, length: b.length, height: b.height};
    requireValue(checkRoomFitsFloorplan(building, geometry), "Room dimensions must be positive and fit within the building.", 409);

    requireValue(checkRoomGeometryConflict(db, geometry), "Room dimensions conflict with existing room", 409);

    const id = randomUUID();

    db.prepare(`
      INSERT INTO rooms (
        id, building_id, name, capacity, restricted,
        x, y, width, length, height
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      building.id,
      b.name,
      b.capacity,
      Number(b.restricted),
      b.x,
      b.y,
      b.width,
      b.length,
      b.height
    );

    const room = db.prepare(
      'SELECT * FROM rooms WHERE id = ?'
    ).get(id);

    return res.status(201).json({
      room: {
        ...room,
        restricted: Boolean(room.restricted),
        sensors: []
      }
    });
  } catch (error) {
    return next(error);
  }
});

router.patch('/rooms/:id', (req, res, next) => {
  try {
    const db = req.app.locals.db;
    const parsedBody = RoomPatchRequestSchema.safeParse(req.body);

    if(!parsedBody.success){
      throw new HttpError(400, "Invalid Request Shape");
    }

    const b = parsedBody.data;

    requireValue(req.user, 'You must be logged in to update a room.', 401);

    const room = roomFor(
      db,
      req.params.id,
      req.user.id
    );

    requireRole(room.role, ['owner', 'admin']);

    if (b.x !== undefined || b.y !== undefined || b.width !== undefined ||
        b.length !== undefined || b.height !== undefined) {
      const building = buildingFor(db, room.building_id, req.user.id);
      requireValue(checkRoomFitsFloorplan(building, {
        x: b.x ?? room.x,
        y: b.y ?? room.y,
        width: b.width ?? room.width,
        length: b.length ?? room.length,
        height: b.height ?? room.height,
      }), 'Room dimensions must be positive and fit within the building.', 409);
    }
    
    const updates: string[] = [];
    const values: (string | number | null)[] = [];

    if (b.name !== undefined) {
      updates.push('name = ?');
      values.push(b.name);
    }

    if (b.capacity !== undefined) {
      updates.push('capacity = ?');
      values.push(b.capacity);
    }

    if (b.restricted !== undefined) {
      updates.push('restricted = ?');
      values.push(Number(b.restricted));
    }

    if (b.x !== undefined) {
      updates.push('x = ?');
      values.push(b.x);
    }

    if (b.y !== undefined) {
      updates.push('y = ?');
      values.push(b.y);
    }

    if (b.width !== undefined) {
      updates.push('width = ?');
      values.push(b.width);
    }

    if (b.length !== undefined) {
      updates.push('length = ?');
      values.push(b.length);
    }

    if (b.height !== undefined) {
      updates.push('height = ?');
      values.push(b.height);
    }

    if (updates.length === 0) {
      throw new HttpError(400, 'No fields provided to update.');
    }

    values.push(room.id);

    db.prepare(`
      UPDATE rooms
      SET ${updates.join(', ')}
      WHERE id = ?
    `).run(...values);

    return res.status(200).json({ saved: true });
  } catch (error) {
    return next(error);
  }
});

export default router;
