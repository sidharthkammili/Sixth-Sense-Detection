import { Router } from 'express';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();

function roomFor(db, id, user) {
    const row = db.prepare('SELECT rooms.* FROM rooms JOIN buildings ON buildings.id=rooms.building_id WHERE rooms.id=? AND buildings.client_id=?').get(id, user.client_id);
    requireValue(row, 'Room not found.', 404);
    return row;
}

function normalized(value, name) {
    requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1, `${name} must be between 0 and 1.`);
    return value;
}

function rotation(value) {
    requireValue(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 360, `rotation must be between 0 and 360 degrees.`);
}

router.post('/sensors', (req, res) => {
    const db = req.app.locals.db;
    const user = req.user;
    const b = req.json();
    const room = roomFor(db, b.room_id, user);

    // Check sensor type
    requireValue(['presence', 'thermal', 'optical', 'fused'].includes(b.type), 'Select a supported sensor type.');
    rotation(b.rotation);

    const id = randomUUID();
    db.prepare(`
        INSERT INTO sensors 
        VALUES (?,?,?,?,?,?,?)`)
        .run(id, 
            room.id, 
            text(b.name, 'name'), 
            b.type, 
            normalized(b.x, 'x'), 
            normalized(b.y, 'y'),
            b.rotation);
    
    res.status = 201;
    res.json( { sensor: db.prepare('SELECT * FROM sensors WHERE id=?').get(id) });
})

router.patch('/sensors/:id', (req, res) => {
    const db = req.app.locals.db;
    const user = req.user;
    const b = req.json();
    const sensor = db.prepare('SELECT sensors.* FROM sensors JOIN rooms ON rooms.id=sensors.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE sensors.id=? AND buildings.client_id=?').get(path.split('/').pop(), user.client_id);
    requireValue(sensor, 'Sensor not found.', 404);
    db.prepare('UPDATE sensors SET x=?,y=?,rotation=? WHERE id=?').run(normalized(b.x, 'x'), normalized(b.y, 'y'), b.rotation, sensor.id);

    res.status = 200;
    res.json({ saved: true });
})

export default router