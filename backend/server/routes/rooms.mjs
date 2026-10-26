import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { requireValue, text, geometry } from '../services/requireValue.mjs';

const router = Router();

function buildingFor(db, id, userId) {
  const row = db.prepare(`
    SELECT b.id, b.name, b.plan_type, ub.role
    FROM buildings AS b
    JOIN user_buildings AS ub
      ON ub.building_id = b.id
    WHERE b.id = ?
      AND ub.user_id = ?
  `).get(id, userId);

  requireValue(row, 'Building not found.', 404); // 404 error returned to avoid identifying existing buildings to unauthorized users
  return row;
}

function requireRole(building, allowedRoles) {
  requireValue(
    allowedRoles.includes(building.role),
    'You do not have permission to modify this building.',
    403
  );
}

function roomFor(db, roomId, userId) {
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
  `).get(roomId, userId);

  requireValue(row, 'Room not found.', 404);
  return row;
}

function geometry(body) {
  const x = normalized(body.x, 'x'), y = normalized(body.y, 'y');
  const width = normalized(body.width, 'width'), height = normalized(body.height, 'height');
  requireValue(width >= 0.05 && height >= 0.05 && x + width <= 1.000001 && y + height <= 1.000001, 'The room must fit within the floor plan and be at least 5% wide and tall.');
  return { x, y, width, height };
}
router.get('/rooms', (req, res) => {
  const db = req.app.locals.db;

  const building = buildingFor(
    db,
    req.query.building_id,
    req.user.id
  );

  const rooms = db.prepare(`
    SELECT *
    FROM rooms
    WHERE building_id = ?
  `).all(building.id).map(room => ({
    ...room,
    restricted: Boolean(room.restricted),
    sensors: db.prepare(`
      SELECT sensors.*, cluster_id
      FROM sensors
      JOIN clusters
        ON clusters.id = sensors.cluster_id
      WHERE clusters.room_id = ?
    `).all(room.id)
  }));

  return res.json({ rooms });
});

router.post('/rooms', (req, res, next) => {
  try {
    const db = req.app.locals.db;
    const b = req.body;

    const building = buildingFor(
      db,
      b.building_id,
      req.user.id
    );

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

    const room = roomFor(
      db,
      req.params.id,
      req.user.id
    );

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
