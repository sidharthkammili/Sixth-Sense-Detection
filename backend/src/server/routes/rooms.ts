import { Router } from 'express';
import { randomUUID } from 'node:crypto';
// should proably try to use zod for validation, but for now, just use requireValue and throw errors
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


//*Important to note that rooms.ts does not handle rooms with heights non-positive heights
// For a room like a basement, it will not be happy with a height of 0 or negative, and will throw an error.


// Room is defined as having all values from the room table
// enriched room adds the building name and the role of the user in that building
interface enrichedRoomRow extends Room {
    building_name: string;
    role: BuildingRole;
    building_id: string;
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
    enabled: boolean,
    pitch: number,
}

// x, y is center of room
interface RoomGeometry {
  x: number,
  y: number,
  width: number,
  length: number,
  // height: number,
  // building_id: string
}

function roomFor(db: DatabaseSync, roomId: string, userId: string) {
  const row = db.prepare(`
    SELECT
      rooms.*,
      buildings.name AS building_name,
      buildings.id AS building_id,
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

function checkRoomFitsFloorplan(db: DatabaseSync, geometry: RoomGeometry, building_id: string): boolean {
  // I want to pull the dimensions of the room

  // we also have the table user_buildings, but I think we don't need to check that here, because the buildingFor function already checks that the user has access to the building, and if they don't, it will throw an error before we get here.
  // center of a building is always (0,0)
  const building = db.prepare(`
    SELECT buildings.width, buildings.length
    FROM buildings
    WHERE id = ?
  `).get(building_id) as unknown as { width: number, length: number} | undefined;

  // check if building exists
  if (!building) {
    return false;
  }

  // create building bounds
  const building_lower = { x: -building.width / 2, y: -building.length / 2 };
  const building_upper = { x: building.width / 2, y: building.length / 2 };

  // create room bounds
  const room_lower = { x: geometry.x - geometry.width / 2, y: geometry.y - geometry.length / 2 };
  const room_upper = { x: geometry.x + geometry.width / 2, y: geometry.y + geometry.length / 2 };
  

  // compare the room boundaries to the building boundaries
  if (room_lower.x < building_lower.x || room_lower.y < building_lower.y ||
      room_upper.x > building_upper.x || room_upper.y > building_upper.y) {
    return false;
  }

  return true;
}

function checkRoomGeometryConflict(db: DatabaseSync, geometry: RoomGeometry, building_id: string, roomToIgnore?: string): boolean {

  // pull all rooms from the building 
  const existingRooms = db.prepare(`
    SELECT x, y, width, length
    FROM rooms
    WHERE building_id = ?
      AND (? IS NULL OR id != ?)
  `).all(building_id, roomToIgnore ?? null, roomToIgnore ?? null) as unknown as RoomGeometry[] | undefined;

  // ensure rooms exist for the building, if not, throw an error
  requireValue(existingRooms, 'No rooms found for this building.', 404);

  // check if the new room overlaps with any existing rooms
  for (const room of existingRooms) {
    if (roomsOverlap(room, geometry)) {
      return false;
    }
  }

  return true;
}

function roomsOverlap(a: RoomGeometry, b: RoomGeometry): boolean {
  // Calculate the boundaries of both rooms
  const aLeft = a.x - a.width / 2;
  const aRight = a.x + a.width / 2;
  const aBottom = a.y - a.length / 2;
  const aTop = a.y + a.length / 2;

  const bLeft = b.x - b.width / 2;
  const bRight = b.x + b.width / 2;
  const bBottom = b.y - b.length / 2;
  const bTop = b.y + b.length / 2;


  // Check if the rooms are separated along the x or y axis
  const separated =
    aRight <= bLeft || // a is to the left of b
    aLeft >= bRight || // a is to the right of b
    aTop <= bBottom || // a is below b
    aBottom >= bTop;   // a is above b

  // return true if the rooms overlap (i.e., they are not separated)
  return !separated;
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

    const geometry = {x: b.x, y: b.y, width: b.width, length: b.length};

    requireValue(checkRoomFitsFloorplan(db, geometry, b.building_id), "Room must fit within floorplan", 409);

    requireValue(checkRoomGeometryConflict(db, geometry, b.building_id), "Room dimensions conflict with existing room", 409);
    
    requireValue(b.height > 0, "Room height must be positive", 409); // check that the room's height is positive

    requireRole(building.role, ['owner', 'admin']);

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

router.delete('/rooms/:id', (req,res) =>{
  const db = req.app.locals.db;

  requireValue(req.user, "Not authenticated", 401);

  const room = roomFor(
    db,
    req.params.id,
    req.user.id
  );

  requireRole(room.role, ['owner', 'admin']);

  db.prepare(`
    DELETE FROM rooms
    WHERE id = ?
    `).run(room.id);

  res.status(204).json();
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

    const proposed = {
      x: b.x ?? room.x,
      y: b.y ?? room.y,
      width: b.width ?? room.width,
      length: b.length ?? room.length,
    };

    requireValue(
      checkRoomFitsFloorplan(db, proposed, room.building_id),
      'Room dimensions must be positive and fit within the building.',
      409
    );

    requireValue(
      checkRoomGeometryConflict(db, proposed, room.building_id, room.id),
      'Room dimensions conflict with existing room.',
      409
    );
    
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
      if ((!Number.isFinite(b.height) || b.height <= 0)) {
        throw new HttpError(409, 'Room height must be positive.');
      }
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
