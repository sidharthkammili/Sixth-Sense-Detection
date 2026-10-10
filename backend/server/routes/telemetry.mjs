import { Router } from 'express';
import { hash, insertReading } from '../store.mjs';
import { validateReading } from '../services/telemetry.mjs';

const router = Router();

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