import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { requireValue, text, geometry } from '../services/requireValue.mjs';

const router = Router();
function buildingFor(db, id, user) {
  const row = db.prepare('SELECT id,name,plan_type FROM buildings WHERE id=? AND client_id=?').get(id, user.client_id);
  requireValue(row, 'Building not found.', 404);
  return row;
}
function roomFor(db, id, user) {
  const row = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON buildings.id=rooms.building_id WHERE rooms.id=? AND buildings.client_id=?').get(id, user.client_id);
  requireValue(row, 'Room not found.', 404);
  return row;
}
function details(body) {
  requireValue(Number.isInteger(body.capacity) && body.capacity >= 1 && body.capacity <= 100_000 && typeof body.restricted === 'boolean', 'Supply a positive capacity and a restriction setting.');
  return { name: text(body.name, 'name'), ...geometry(body) };
}
router.get('/rooms', (req, res) => {
  const db = req.app.locals.db;
  const building = buildingFor(db, req.query.building_id, req.user);
  const rooms = db.prepare('SELECT * FROM rooms WHERE building_id=?').all(building.id).map(room => ({
    ...room, restricted: Boolean(room.restricted),
    sensors: db.prepare('SELECT * FROM sensors WHERE room_id=?').all(room.id),
  }));
  res.json({ rooms });
});
router.post('/rooms', (req, res) => {
  const db = req.app.locals.db, body = req.body ?? {};
  const building = buildingFor(db, body.building_id, req.user), d = details(body);
  const id = randomUUID();
  db.prepare('INSERT INTO rooms VALUES (?,?,?,?,?,?,?,?,?)').run(id, building.id, d.name, body.capacity, Number(body.restricted), d.x, d.y, d.width, d.height);
  res.status(201).json({ room: { ...db.prepare('SELECT * FROM rooms WHERE id=?').get(id), restricted: body.restricted, sensors: [] } });
});
router.patch('/rooms/:id', (req, res) => {
  const db = req.app.locals.db, body = req.body ?? {};
  const room = roomFor(db, req.params.id, req.user), d = details(body);
  db.prepare('UPDATE rooms SET name=?,capacity=?,restricted=?,x=?,y=?,width=?,height=? WHERE id=?').run(d.name, body.capacity, Number(body.restricted), d.x, d.y, d.width, d.height, room.id);
  res.json({ saved: true });
});
export default router;
