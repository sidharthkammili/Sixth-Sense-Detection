import { Router } from 'express';
import { hash, insertReading } from '../store.mjs';
import { requireValue, text, normalized } from '../services/requireValue.mjs';

const router = Router();

function validateReading(body, clientId, db) {
    const r = {
        event_id: text(body.event_id, 'event_id'), 
        room_id: text(body.room_id, 'room_id'), 
        sensor_id: text(body.sensor_id, 'sensor_id'), 
        source: body.source,
        captured_at: body.captured_at,
        present: body.present,
        count: body.count ?? null,
        confidence: body.confidence ?? null,
        calibrated: body.calibrated ?? false,
        lower_count: body.lower_count ?? null,
        upper_count: body.upper_count ?? null,
        positions: body.positions ?? [],
        duration_seconds: body.duration_seconds ?? 0,
        event_type: body.event_type ?? 'reading'
    };

    requireValue(['physical', 'isaac_sim'].includes(r.source), 'source must be physical or isaac_sim.');

    const instant = Date.parse(r.captured_at);
    requireValue(typeof r.captured_at === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(r.captured_at) && Number.isFinite(instant) && instant <= Date.now() + 60_000, 'captured_at must include a time zone and cannot be more than 60 seconds in the future.');
    r.captured_at = new Date(instant).toISOString();
    
    requireValue(typeof r.present === 'boolean', 'present must be a boolean.');
    
    requireValue(r.count === null || (Number.isInteger(r.count) && r.count >= 0 && r.count <= 100_000), 'count must be a nonnegative integer or null.');
    requireValue(r.count === null || r.present === (r.count > 0), 'present and count disagree.');
    
    requireValue(r.confidence === null || (typeof r.confidence === 'number' && Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1), 'confidence must be between 0 and 1 or null.');
    
    requireValue(typeof r.calibrated === 'boolean', 'calibrated must be a boolean.');
    
    requireValue((r.lower_count === null && r.upper_count === null) || (Number.isInteger(r.lower_count) && Number.isInteger(r.upper_count) && r.lower_count >= 0 && r.upper_count >= r.lower_count && (r.count === null || (r.count >= r.lower_count && r.count <= r.upper_count))), 'Supply both count interval bounds in order, containing the estimate.');
    requireValue(Array.isArray(r.positions) && r.positions.length <= 1000, 'positions must be an array with at most 1000 positions.');
    for (const p of r.positions) { requireValue(p && typeof p === 'object' && !Array.isArray(p), 'Each position must be an object.'); normalized(p.x, 'position.x'); normalized(p.y, 'position.y'); }
    
    requireValue(Number.isInteger(r.duration_seconds) && r.duration_seconds >= 0 && r.duration_seconds <= 300, 'duration_seconds must be an integer between 0 and 300.');
    requireValue(['reading', 'entry', 'exit'].includes(r.event_type), 'Invalid event_type.');
    requireValue(r.event_type !== 'entry' || r.present, 'An entry event must indicate presence.');
    
    const sensor = db.prepare('SELECT sensors.id FROM sensors JOIN rooms ON rooms.id=sensors.room_id JOIN buildings ON buildings.id=rooms.building_id WHERE sensors.id=? AND sensors.room_id=? AND buildings.client_id=?').get(r.sensor_id, r.room_id, clientId);
    
    requireValue(sensor, 'Sensor is not registered to this room.', 404);
    
    return r;
}

router.post('/telemetry', (req, res) => {
  const db = req.app.locals.db;
  const key = req.get('x-sensor-key');

  if (typeof key !== 'string' || key.length > 200) {
    const error = new Error('A sensor key is required.');
    error.status = 401;
    throw error;
  }

  // Retrieve associated sensor from DB
  const client = db.prepare(
    'SELECT id FROM clients WHERE sensor_key_hash=?'
  ).get(hash(key));

  // Check if sensor exists
  if (!client) {
    const error = new Error('Invalid sensor key.');
    error.status = 401;
    throw error;
  }

  const reading = validateReading(req.body, client.id, db);
  const result = insertReading(db, client.id, reading);

  res.status(result.duplicate ? 200 : 201).json({
    accepted: true,
    ...result,
  });
});

export default router;