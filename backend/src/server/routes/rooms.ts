// TODO Jose convert to type script

import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { text, geometry } from '../services/requireValue.mjs';

const router = Router();

//Typescript imports
import { requireValue } from '../services/requireValue.js';
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import type { User, Room } from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';

interface buildingRow {
  id: UUID;
  name: string;
  plan_type: string;
  role: BuildingRole;
}

// Room is defined as having all values from the room table
// enriched room adds the building name and the role of the user in that building
interface enrichedRoomRow extends Room {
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




// ? I thought we were going to make most ID's of tpye UUID, but the requests send them as strings. Is there a way to convert them??
function buildingFor(db: DatabaseSync, id: string, userId: string): buildingRow {
  const row = db.prepare(`
    SELECT b.id, b.name, b.plan_type, ub.role
    FROM buildings AS b
    JOIN user_buildings AS ub
      ON ub.building_id = b.id
    WHERE b.id = ?
      AND ub.user_id = ?
  `).get(id, userId) as unknown as buildingRow | undefined;

  requireValue(row, 'Building not found.', 404); // 404 error returned to avoid identifying existing buildings to unauthorized users
  return row;
}



//*I made the type any because it one case it's a building in another it's a room. This may prove to be an issue later, but I think it works for now.
function requireRole(building: any, allowedRoles: string[]) {
  requireValue(
    allowedRoles.includes(building.role),
    'You do not have permission to modify this building.',
    403
  );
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

  return res.json({ rooms });
});

//TODO: add room z value
router.post('/rooms', (req, res, next) => {
  try {
    const db = req.app.locals.db;
    const b = req.body;

    requireValue(req.user, 'You must be logged in to create a room.', 401);

    const building = buildingFor(
      db,
      b.building_id,
      req.user.id
    );
    // ! this takes a building as an input, but the other calls to requireRole take a room as an input
    requireRole(building, ['owner', 'admin']);

    const name = text(b.name, 'name');
    const g = geometry(b);

    requireValue(
      Number.isInteger(b.capacity) &&
      b.capacity >= 1 &&
      b.capacity <= 100_000 &&
      typeof b.restricted === 'boolean',
      'Supply a positive capacity and a restriction setting.'
    );

    const id = randomUUID();

    db.prepare(`
      INSERT INTO rooms (
        id, building_id, name, capacity, restricted,
        x, y, width, height
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      building.id,
      name,
      b.capacity,
      Number(b.restricted),
      g.x,
      g.y,
      g.width,
      g.height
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
    const b = req.body;

    requireValue(req.user, 'You must be logged in to update a room.', 401);

    const room = roomFor(
      db,
      req.params.id,
      req.user.id
    );

    // ! this takes a room as input, but what about a room?
    requireRole(room, ['owner', 'admin']);

    const name = text(b.name, 'name');
    const g = geometry(b);

    requireValue(
      Number.isInteger(b.capacity) &&
      b.capacity >= 1 &&
      b.capacity <= 100_000 &&
      typeof b.restricted === 'boolean',
      'Supply a positive capacity and a restriction setting.'
    );

    db.prepare(`
      UPDATE rooms
      SET name = ?,
          capacity = ?,
          restricted = ?,
          x = ?,
          y = ?,
          width = ?,
          height = ?
      WHERE id = ?
    `).run(
      name,
      b.capacity,
      Number(b.restricted),
      g.x,
      g.y,
      g.width,
      g.height,
      room.id
    );

    return res.status(200).json({ saved: true });
  } catch (error) {
    return next(error);
  }
});

export default router;
