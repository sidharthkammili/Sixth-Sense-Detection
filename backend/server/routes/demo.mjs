import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { insertReading, now } from '../store.mjs';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();
router.post('/demo/step', (req, res) => {
    res.status(501).json({ error: "Demo not updated to new database"});

    // const db = req.app.locals.db;
    // const user = req.user;

    // requireValue(demoEnabled, 'Demo mode is disabled.', 403);
    // const b = req.json(), building = buildingFor(db, b.building_id, user);
    // const rooms = db.prepare('SELECT rooms.*,sensors.id AS sensor_id FROM rooms LEFT JOIN sensors ON sensors.room_id=rooms.id WHERE rooms.building_id=? GROUP BY rooms.id').all(building.id);
    // const restrictedRoom = rooms.find(r => r.restricted && r.sensor_id);
    // for (const [i, room] of rooms.entries()) {
    //     if (!room.sensor_id) continue;
    //     const count = room.restricted ? (step % 6 === 2 && room.id === restrictedRoom?.id ? 1 : 0) : Math.max(0, Math.min(room.capacity, Math.round(room.capacity * (0.24 + 0.15 * Math.sin(step * 0.7 + i)))));
    //     const positions = Array.from({ length: count }, (_, n) => ({ x: 0.18 + ((n * 0.13 + step * 0.014) % 0.65), y: 0.24 + ((n * 0.19) % 0.58) }));
    //     insertReading(db, user.client_id, { event_id: randomUUID(), room_id: room.id, sensor_id: room.sensor_id, source: 'demo', captured_at: now(), present: count > 0, count, confidence: 0.82, calibrated: false, lower_count: Math.max(0, count - 2), upper_count: count + 2, positions, duration_seconds: 5, event_type: 'reading' });
    // }

    // res.status = 200;
    // res.json({ advanced: true });
})

export default router;
