import { Router } from 'express';
import { hash, insertReading } from '../store.js';
import { requireValue } from '../services/requireValue.js';
import { authenticateCluster } from '../middleware/auth.js';

const router = Router();


const SENSOR_TYPES = ['mmwave', 'husky', 'thermal'];

function validateMmwave(payload){
  // Validate the mmWave radar reading.
    const mmwave = payload;

    requireValue(
        mmwave && typeof mmwave === 'object' &&
        !Array.isArray(mmwave),
        'mmwave must be an object.',
        422
    );

    requireValue(
        typeof mmwave.motion === 'boolean',
        'mmwave.motion must be a boolean.',
        422
    );

    requireValue(
        Number.isInteger(mmwave.targets) &&
        mmwave.targets >= 0 &&
        mmwave.targets <= 1000,
        'mmwave.targets must be a nonnegative integer.',
        422
    );

    requireValue(
        typeof mmwave.range_m === 'number' &&
        Number.isFinite(mmwave.range_m) &&
        mmwave.range_m >= 0 &&
        mmwave.range_m <= 100,
        'mmwave.range_m must be a finite distance in meters.',
        422
    );

    requireValue(
        Number.isInteger(mmwave.energy) &&
        mmwave.energy >= 0 &&
        mmwave.energy <= 0xFFFFFFFF,
        'mmwave.energy must be a nonnegative integer.',
        422
    );
}

function validateThermal(payload){
  const thermal = payload;

  requireValue(
    thermal && typeof thermal === 'object' &&
    !Array.isArray(thermal),
    'thermal must be an object.',
    422
  );

  requireValue(
    thermal.width === 32 &&
    thermal.height === 24 &&
    thermal.unit === 'celsius',
    'Thermal frame must be 32x24 and use celsius.',
    422
  );

  requireValue(
    Array.isArray(thermal.values) &&
    thermal.values.length === 768,
    'thermal.values must contain exactly 768 values.',
    422
  );

  for (const value of thermal.values) {
    requireValue(
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= -40 &&
      value <= 300,
      'Thermal values must be finite temperatures within the accepted range.',
      422
    );
  }
}

function validateHusky(payload){
  const husky = payload;

  requireValue(
      husky && typeof husky === 'object' &&
      !Array.isArray(husky),
      'husky must be an object.',
      422
  );

  requireValue(
      Array.isArray(husky.boxes) &&
      husky.boxes.length <= 100,
      'husky.boxes must be an array containing at most 100 boxes.',
      422
  );

  requireValue(
      Number.isInteger(husky.count) &&
      husky.count === husky.boxes.length,
      'husky.count must match the number of boxes.',
      422
  );

  for (const box of husky.boxes) {
      requireValue(
          box && typeof box === 'object' &&
          !Array.isArray(box),
          'Each HuskyLens box must be an object.',
          422
      );

      for (const field of ['x', 'y', 'w', 'h', 'id']) {
          requireValue(
              Number.isInteger(box[field]),
              `HuskyLens ${field} must be an integer.`
          );
      }

      requireValue(
          box.x >= 0 && box.x < 320 &&
          box.y >= 0 && box.y < 240 &&
          box.w > 0 && box.w <= 320 &&
          box.h > 0 && box.h <= 240 &&
          box.id >= 0,
          'HuskyLens box contains invalid coordinates, dimensions, or ID.',
          422
      );
  }
}

function validateClusterTelemetry(body) {
    // Validate cluster_id, captured_at, and awake as before.

    if (!body.awake) {
        return {
            cluster_id: body.cluster_id,
            captured_at: new Date(Date.parse(body.captured_at)).toISOString(),
            awake: false,
            readings: {}
        };
    }

    const readings = body.readings;

    requireValue(
        readings &&
        typeof readings === 'object' &&
        !Array.isArray(readings),
        'readings must be an object when the cluster is awake.',
        422
    );

    const suppliedTypes = Object.keys(readings);

    requireValue(
        suppliedTypes.length > 0,
        'At least one sensor reading must be provided.',
        422
    );

    for (const type of suppliedTypes) {
        requireValue(
            SENSOR_TYPES.includes(type),
            `Unsupported sensor type: ${type}.`,
            422
        );
    }

    if (Object.hasOwn(readings, 'mmwave')) {
        validateMmwave(readings.mmwave);
    }

    if (Object.hasOwn(readings, 'husky')) {
        validateHusky(readings.husky);
    }

    if (Object.hasOwn(readings, 'thermal')) {
        validateThermal(readings.thermal);
    }

    return {
        cluster_id: body.cluster_id,
        captured_at: new Date(Date.parse(body.captured_at)).toISOString(),
        awake: true,
        readings
    };
}

router.post('/telemetry', authenticateCluster, (req, res, next) => {
try {
const db = req.app.locals.db;
const cluster = req.cluster;

    const telemetry = validateClusterTelemetry(
        req.body,
        cluster
    );

    // Only accept readings from sensor types registered to this cluster.
    const registeredSensors = new Set(
        db.prepare(`
            SELECT type
            FROM sensors
            WHERE cluster_id = ?
        `).all(cluster.id).map(sensor => sensor.type)
    );

    for (const type of Object.keys(telemetry.readings)) {
        requireValue(
            registeredSensors.has(type),
            `Sensor type '${type}' is not registered to this cluster.`,
            422
        );
    }

    const payload = JSON.stringify({
        cluster_id: cluster.cluster_identifier,
        ...telemetry
    });

    db.prepare(`
        INSERT INTO cluster_telemetry (
            cluster_id,
            captured_at,
            received_at,
            awake,
            payload
        ) VALUES (?, ?, ?, ?, ?)
    `).run(
        cluster.id,
        telemetry.captured_at,
        new Date().toISOString(),
        Number(telemetry.awake),
        payload
    );

  return res.status(201).json({
      accepted: true  
  });
} catch (error) {
  return next(error);
}

});

router.post('/ml/fused', (req, res, next) => {
  try {
    const db = req.app.locals.db;

    insertReading(db, {
      ...req.body,
      cluster_id: null,
      sensor_id: null,
    });

    return res.status(201).json({ accepted: true });
  } catch (error) {
    return next(error);
  }
});

export default router;