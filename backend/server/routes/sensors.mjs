import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();

const SENSOR_TYPES = ['presence', 'thermal', 'optical', 'fused'];

// Find a room belonging to the authenticated user's client.
function roomFor(db, id, user) {
    const row = db.prepare(`
        SELECT rooms.*
        FROM rooms
        JOIN buildings ON buildings.id = rooms.building_id
        WHERE rooms.id = ?
          AND buildings.client_id = ?
    `).get(id, user.client_id);

    requireValue(row, 'Room not found.', 404);

    return row;
}

// Validate normalized coordinates.
function normalized(value, name) {
    requireValue(
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1,
        `${name} must be a number between 0 and 1.`
    );

    return value;
}

// Validate rotation in degrees.
function rotation(value) {
    requireValue(
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value < 360,
        'rotation must be a number between 0 and 360 degrees.'
    );

    return value;
}

// Validate and normalize the sensor name.
function sensorName(value) {
    requireValue(
        typeof value === 'string',
        'name must be a string.'
    );

    const name = value.trim();

    requireValue(
        name.length > 0 && name.length <= 100,
        'name must contain between 1 and 100 characters.'
    );

    return name;
}

// Validate sensor type.
function sensorType(value) {
    requireValue(
        SENSOR_TYPES.includes(value),
        'Select a supported sensor type.'
    );

    return value;
}

// Find a sensor belonging to the authenticated user's client.
function sensorFor(db, id, user) {
    const sensor = db.prepare(`
        SELECT sensors.*
        FROM sensors
        JOIN rooms ON rooms.id = sensors.room_id
        JOIN buildings ON buildings.id = rooms.building_id
        WHERE sensors.id = ?
          AND buildings.client_id = ?
    `).get(id, user.client_id);

    requireValue(sensor, 'Sensor not found.', 404);

    return sensor;
}

// Create a sensor.
router.post('/sensors', (req, res) => {
    const db = req.app.locals.db;
    const user = req.user;
    const b = req.body;

    requireValue(
        b && typeof b === 'object' && !Array.isArray(b),
        'Request body must be an object.'
    );

    const room = roomFor(db, b.room_id, user);

    const id = randomUUID();
    const name = sensorName(b.name);
    const type = sensorType(b.type);
    const x = normalized(b.x, 'x');
    const y = normalized(b.y, 'y');
    const angle = rotation(b.rotation);

    db.prepare(`
        INSERT INTO sensors (
            id,
            room_id,
            name,
            type,
            x,
            y,
            rotation
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
        id,
        room.id,
        name,
        type,
        x,
        y,
        angle
    );

    const sensor = db.prepare(`
        SELECT * FROM sensors WHERE id = ?
    `).get(id);

    res.status(201).json({ sensor });
});

// Partially update a sensor.
router.patch('/sensors/:id', (req, res) => {
    const db = req.app.locals.db;
    const user = req.user;
    const b = req.body;

    requireValue(
        b && typeof b === 'object' && !Array.isArray(b),
        'Request body must be an object.'
    );

    // Check ownership before allowing any changes.
    const sensor = sensorFor(db, req.params.id, user);

    // Map API fields to database columns and validators.
    const fields = {
        room_id: value => roomFor(db, value, user).id,
        name: sensorName,
        type: sensorType,
        x: value => normalized(value, 'x'),
        y: value => normalized(value, 'y'),
        rotation
    };

    const updates = [];
    const values = [];

    for (const [field, validate] of Object.entries(fields)) {
        if (Object.hasOwn(b, field)) {
            const value = validate(b[field]);

            updates.push(`${field} = ?`);
            values.push(value);
        }
    }

    requireValue(
        updates.length > 0,
        'At least one sensor field must be provided.'
    );

    values.push(sensor.id);

    db.prepare(`
        UPDATE sensors
        SET ${updates.join(', ')}
        WHERE id = ?
    `).run(...values);

    const updatedSensor = db.prepare(`
        SELECT * FROM sensors WHERE id = ?
    `).get(sensor.id);

    res.status(200).json({ sensor: updatedSensor });
});

export default router;