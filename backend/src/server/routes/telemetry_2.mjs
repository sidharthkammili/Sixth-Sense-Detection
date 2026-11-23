import { Router } from 'express';
import { hash, insertReading } from '../store.js';
import { requireValue } from '../services/requireValue.mjs';
import { authenticateCluster } from '../middleware/auth.js';
const router = Router();
const SENSOR_TYPES = ['mmwave', 'husky', 'thermal'];
function validateMmwave(payload) {
    // Validate the mmWave radar reading.
    const mmwave = payload;
    requireValue(mmwave && typeof mmwave === 'object' &&
        !Array.isArray(mmwave), 'mmwave must be an object.');
    requireValue(typeof mmwave.motion === 'boolean', 'mmwave.motion must be a boolean.');
    requireValue(Number.isInteger(mmwave.targets) &&
        mmwave.targets >= 0 &&
        mmwave.targets <= 1000, 'mmwave.targets must be a nonnegative integer.');
    requireValue(typeof mmwave.range_m === 'number' &&
        Number.isFinite(mmwave.range_m) &&
        mmwave.range_m >= 0 &&
        mmwave.range_m <= 100, 'mmwave.range_m must be a finite distance in meters.');
    requireValue(Number.isInteger(mmwave.energy) &&
        mmwave.energy >= 0 &&
        mmwave.energy <= 0xFFFFFFFF, 'mmwave.energy must be a nonnegative integer.');
}
function validateThermal(payload) {
    const thermal = payload;
    requireValue(thermal && typeof thermal === 'object' &&
        !Array.isArray(thermal), 'thermal must be an object.');
    requireValue(thermal.width === 32 &&
        thermal.height === 24 &&
        thermal.unit === 'celsius', 'Thermal frame must be 32x24 and use celsius.');
    requireValue(Array.isArray(thermal.values) &&
        thermal.values.length === 768, 'thermal.values must contain exactly 768 values.');
    for (const value of thermal.values) {
        requireValue(typeof value === 'number' &&
            Number.isFinite(value) &&
            value >= -40 &&
            value <= 300, 'Thermal values must be finite temperatures within the accepted range.');
    }
}
function validateHusky(payload) {
    const husky = payload;
    requireValue(husky && typeof husky === 'object' &&
        !Array.isArray(husky), 'husky must be an object.');
    requireValue(Array.isArray(husky.boxes) &&
        husky.boxes.length <= 100, 'husky.boxes must be an array containing at most 100 boxes.');
    requireValue(Number.isInteger(husky.count) &&
        husky.count === husky.boxes.length, 'husky.count must match the number of boxes.');
    for (const box of husky.boxes) {
        requireValue(box && typeof box === 'object' &&
            !Array.isArray(box), 'Each HuskyLens box must be an object.');
        for (const field of ['x', 'y', 'w', 'h', 'id']) {
            requireValue(Number.isInteger(box[field]), `HuskyLens ${field} must be an integer.`);
        }
        requireValue(box.x >= 0 && box.x < 320 &&
            box.y >= 0 && box.y < 240 &&
            box.w > 0 && box.w <= 320 &&
            box.h > 0 && box.h <= 240 &&
            box.id >= 0, 'HuskyLens box contains invalid coordinates, dimensions, or ID.');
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
    requireValue(readings &&
        typeof readings === 'object' &&
        !Array.isArray(readings), 'readings must be an object when the cluster is awake.');
    const suppliedTypes = Object.keys(readings);
    requireValue(suppliedTypes.length > 0, 'At least one sensor reading must be provided.');
    for (const type of suppliedTypes) {
        requireValue(SENSOR_TYPES.includes(type), `Unsupported sensor type: ${type}.`);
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
        const telemetry = validateClusterTelemetry(req.body, cluster);
        // Only accept readings from sensor types registered to this cluster.
        const registeredSensors = new Set(db.prepare(`
            SELECT type
            FROM sensors
            WHERE cluster_id = ?
        `).all(cluster.id).map(sensor => sensor.type));
        for (const type of Object.keys(telemetry.readings)) {
            requireValue(registeredSensors.has(type), `Sensor type '${type}' is not registered to this cluster.`, 400);
        }
        // Optional, explicitly UNCALIBRATED Isaac-simulation occupancy baseline.
    // Never treat this estimate as the simulated ground truth or physical sensor validation.
    const estimate = req.body.occupancy_estimate;
    if (estimate !== undefined) {
        requireValue(
            estimate && typeof estimate === 'object' && !Array.isArray(estimate) &&
            estimate.source === 'isaacsim' &&
            ['uncalibrated_sensor_baseline', 'synthetic_sensor_identity_fusion', 'simulation_ground_truth'].includes(estimate.method) &&
            Number.isInteger(estimate.count) && estimate.count >= 0 && estimate.count <= 1000,
            'Invalid Isaac simulation occupancy estimate.', 400
        );
    }

    // Keep simulation ground truth and synthetic sensor estimates separate.
    // The raw packet remains inspectable independently from normalized readings.
    const metadata = req.body.simulation_metadata;
    if (metadata !== undefined) {
        requireValue(
            metadata && typeof metadata === 'object' && !Array.isArray(metadata) &&
            typeof metadata.room_key === 'string' && metadata.room_key.length <= 100 &&
            Number.isInteger(metadata.ground_truth_count) && metadata.ground_truth_count >= 0 &&
            Number.isInteger(metadata.sensor_fusion_count) && metadata.sensor_fusion_count >= 0,
            'Invalid simulation_metadata.', 400
        );
    }
    const payload = JSON.stringify({
        cluster_id: cluster.cluster_identifier,
        ...telemetry,
        ...(estimate === undefined ? {} : { occupancy_estimate: estimate }),
        ...(metadata === undefined ? {} : { simulation_metadata: metadata })
    });

    // Atomic raw-packet + normalized reading update.
    db.exec('BEGIN IMMEDIATE');
    try {
        db.prepare(`
            INSERT INTO cluster_telemetry (
                cluster_id, captured_at, received_at, awake, payload
            ) VALUES (?, ?, ?, ?, ?)
        `).run(
            cluster.id,
            telemetry.captured_at,
            new Date().toISOString(),
            Number(telemetry.awake),
            payload
        );

        if (estimate !== undefined) {
            const previous = db.prepare(`
                SELECT present FROM readings
                WHERE room_id = ? AND source = 'isaacsim'
                ORDER BY captured_at DESC, id DESC LIMIT 1
            `).get(cluster.room_id);

            insertReading(db, {
                cluster_id: cluster.id,
                room_id: cluster.room_id,
                event_id: hash(`isaacsim:${cluster.room_id}:${telemetry.captured_at}`),
                source: 'isaacsim',
                captured_at: telemetry.captured_at,
                present: estimate.count > 0,
                count: estimate.count,
                confidence: null,
                lower_count: null,
                upper_count: null,
                positions: [],
                duration_seconds: 1,
                event_type: estimate.count > 0 && !previous?.present ? 'entry' : 'reading',
            });
        }
        db.exec('COMMIT');
    } catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }

  return res.status(201).json({
            accepted: true
        });
    }
    catch (error) {
        return next(error);
    }
});
export default router;
