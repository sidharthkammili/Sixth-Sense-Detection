import { Router } from 'express';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();

function buildingFor(db, id, user) {
    const row = db.prepare('SELECT id,name,plan_type FROM buildings WHERE id=? AND client_id=?').get(id, user.client_id);
    requireValue(row, 'Building not found.', 404);
    return row;
}

function insertReading(db, clientId, r) {
    const room = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON rooms.building_id=buildings.id WHERE rooms.id=? AND buildings.client_id=?').get(r.room_id, clientId);
    if (!room) throw new Error('Room not found.');
    const previous = db.prepare('SELECT * FROM readings WHERE room_id=? AND source=? ORDER BY captured_at DESC,id DESC LIMIT 1').get(r.room_id, r.source);
    const result = db.prepare('INSERT OR IGNORE INTO readings (client_id,event_id,room_id,sensor_id,source,captured_at,received_at,present,count,confidence,calibrated,lower_count,upper_count,positions,duration_seconds,event_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(clientId, r.event_id, r.room_id, r.sensor_id, r.source, r.captured_at, now(), Number(r.present), r.count ?? null, r.confidence ?? null, Number(r.calibrated ?? false), r.lower_count ?? null, r.upper_count ?? null, JSON.stringify(r.positions ?? []), r.duration_seconds ?? 0, r.event_type ?? 'reading');
    const isNewer = !previous || r.captured_at >= previous.captured_at;
    if (result.changes && isNewer && room.restricted && r.present && (!previous || !previous.present || r.event_type === 'entry')) {
        db.prepare('INSERT INTO alerts (id,room_id,source,detected_at,captured_at,message) VALUES (?,?,?,?,?,?)').run(randomUUID(), room.id, r.source, now(), r.captured_at, 'Occupancy detected in a restricted room');
    }
    return { duplicate: result.changes === 0 };
}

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

export default router