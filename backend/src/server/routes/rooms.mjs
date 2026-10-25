import { Router } from 'express';
import { requireValue } from '../services/requireValue.mjs';
import { randomUUID } from 'node:crypto';

const router = Router();

function buildingFor(db, id, user) {
  const row = db.prepare(
    'SELECT id,name,plan_type FROM buildings ' +
    'WHERE id=? AND client_id=?'
  ).get(id, user.client_id);

  requireValue(row, 'Building not found.', 404);
  return row;
}

function roomFor(id, user) {
    const row = db.prepare('SELECT rooms.* FROM rooms ' + 
      'JOIN buildings ON buildings.id=rooms.building_id ' + 
      'WHERE rooms.id=? AND buildings.client_id=?'
    ).get(id, user.client_id);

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
  const user = req.user;

  const building = buildingFor(
    db,
    req.query.building_id,
    user
  );

  const rooms = db.prepare(
    'SELECT * FROM rooms WHERE building_id=?'
  ).all(building.id).map(room => ({
    ...room,
    restricted: Boolean(room.restricted),
    sensors: db.prepare(
      'SELECT * FROM sensors WHERE room_id=?'
    ).all(room.id)
  }));

  res.json({ rooms });
});

router.post('/rooms', (req, res) => {
  const db = req.app.locals.db;
  const user = req.user;

  const b = req.json(), building = buildingFor(b.building_id, user), g = geometry(b);
  const name = text(b.name, 'name');

  requireValue(Number.isInteger(b.capacity) 
  && b.capacity >= 1 
  && b.capacity <= 100_000 
  && typeof b.restricted === 'boolean', 
  'Supply a positive capacity and a restriction setting.'
);

  const id = randomUUID();
  db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?,?)').run(id, building.id, name, b.capacity, Number(b.restricted), g.x, g.y, g.width, g.height);
  return response(res, 201, { room: { ...db.prepare('SELECT * FROM rooms WHERE id=?').get(id), restricted: b.restricted, sensors: [] } });
});

router.patch('/rooms', (req, res) => {
  const db = req.app.locals.db;
  const user = req.user;
  const body = req.body;

  const room = roomFor(path.split('/').pop(), user), b = req.json(), g = geometry(b);

  requireValue(Number.isInteger(b.capacity) 
  && b.capacity >= 1 
  && b.capacity <= 100_000 
  && typeof b.restricted === 'boolean', 
  'Supply a positive capacity and a restriction setting.'
);

  db.prepare('UPDATE rooms SET name=?,capacity=?,restricted=?,x=?,y=?,width=?,height=? ' + 
    'WHERE id=?'
  ).run(
    text(b.name, 'name'), 
    b.capacity, 
    Number(b.restricted), 
    g.x, 
    g.y, 
    g.width, 
    g.height, 
    room.id
  );
  
  res.status = 100
  res.json({ saved: true });
})

export default router;
