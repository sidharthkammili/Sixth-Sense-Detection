import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { requireValue, text, normalized } from '../services/requireValue.mjs';

const router = Router();
function roomFor(db, id, user) {
  const row = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON buildings.id=rooms.building_id WHERE rooms.id=? AND buildings.client_id=?').get(id, user.client_id);
  requireValue(row, 'Room not found.', 404);
  return row;
}
function rotation(value) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 360, 'rotation must be a finite number greater than or equal to 0 and less than 360 degrees.');
  return value;
}
router.post('/sensors', (req, res) => {
  const db = req.app.locals.db, body = req.body ?? {};
  const room = roomFor(db, body.room_id, req.user);
  requireValue(['presence', 'thermal', 'optical', 'fused'].includes(body.type), 'Select a supported sensor type.');
  const id = randomUUID();
  db.prepare('INSERT INTO sensors (id,room_id,name,type,x,y,rotation) VALUES (?,?,?,?,?,?,?)').run(id, room.id, text(body.name, 'name'), body.type, normalized(body.x, 'x'), normalized(body.y, 'y'), rotation(body.rotation));
  res.status(201).json({ sensor: db.prepare('SELECT * FROM sensors WHERE id=?').get(id) });
});
router.patch('/sensors/:id', (req, res) => {
  const db = req.app.locals.db, body = req.body ?? {};
  const sensor = db.prepare('SELECT sensors.* FROM sensors JOIN rooms ON rooms.id=sensors.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE sensors.id=? AND buildings.client_id=?').get(req.params.id, req.user.client_id);
  requireValue(sensor, 'Sensor not found.', 404);
  db.prepare('UPDATE sensors SET x=?,y=?,rotation=? WHERE id=?').run(normalized(body.x, 'x'), normalized(body.y, 'y'), rotation(body.rotation), sensor.id);
  res.json({ saved: true });
});
export default router;
