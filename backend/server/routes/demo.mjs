import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { insertReading, now } from '../store.mjs';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();
router.post('/demo/step', (req, res) => {
  const db = req.app.locals.db, user = req.user;
  requireValue(req.app.locals.demoEnabled, 'Demo mode is disabled.', 403);
  const building = db.prepare('SELECT id FROM buildings WHERE id=? AND client_id=?').get(req.body?.building_id, user.client_id);
  requireValue(building, 'Building not found.', 404);
  const steps = req.app.locals.demoSteps;
  const step = (steps.get(building.id) ?? 0) + 1;
  steps.set(building.id, step);
  const rooms = db.prepare('SELECT rooms.*,sensors.id AS sensor_id FROM rooms LEFT JOIN sensors ON sensors.room_id=rooms.id WHERE rooms.building_id=? GROUP BY rooms.id').all(building.id);
  const restrictedRoom = rooms.find(r => r.restricted && r.sensor_id);
  for (const [i, room] of rooms.entries()) {
    if (!room.sensor_id) continue;
    const count = room.restricted ? (step % 6 === 2 && room.id === restrictedRoom?.id ? 1 : 0) : Math.max(0, Math.min(room.capacity, Math.round(room.capacity * (0.24 + 0.15 * Math.sin(step * 0.7 + i)))));
    const positions = Array.from({ length: count }, (_, n) => ({ x: 0.18 + ((n * 0.13 + step * 0.014) % 0.65), y: 0.24 + ((n * 0.19) % 0.58) }));
    insertReading(db, user.client_id, { event_id: randomUUID(), room_id: room.id, sensor_id: room.sensor_id, source: 'demo', captured_at: now(), present: count > 0, count, confidence: 0.82, calibrated: false, lower_count: Math.max(0, count - 2), upper_count: count + 2, positions, duration_seconds: 5, event_type: 'reading' });
  }
  res.json({ advanced: true });
});
export default router;
