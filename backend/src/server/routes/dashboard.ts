import { Router } from 'express';
import { requireValue } from '../services/requireValue.js';
import { forecast } from '../prediction.mjs';

//Typescript imports
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import type { User, Building, Room, Reading, ReadingHistory, Alert } from '@ssd/contracts';
import { DataSourceSchema, ForecastSchema, FloorPlanUpload, FloorPlanUploadResponse, FloorPlanResponseSchema, ReadingRowSchema, RoomHistoryParamsSchema, RoomHistoryQuerySchema, RoomHistoryResponseSchema, BuildingAlertsQuerySchema, BuildingAlertsResponseSchema, BuildingHeatmapQuerySchema, BuildingHeatmapResponseSchema } from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';

import type { Response, Request, NextFunction } from 'express';
import {DashboardResponse} from '@ssd/contracts';
import { HttpError } from '../../types/errors/http-error.js';
import { buildingFor, requireRole } from '../services/buildingFor.js';
import { generateBuildingHeatmap } from '../services/generateHeatmap.js';
import { parseReadingPositions } from '../services/readingPositions.js';



const router = Router();

interface heatmapRow {
    occupied_seconds: number,
    observed_seconds: number,
    entries: number
}

interface enrichedAlert extends Alert {
    room_name: string
}

interface floorPlanRow {
  plan: Uint8Array;
  plan_type: 'image/png' | 'image/jpeg';
}

router.get('/dashboard', (req : Request, res : Response<DashboardResponse>) => {
    const db = req.app.locals.db;
    const demoEnabled = req.app.locals.demoEnabled;

    // Validate query parameters 
    requireValue(req.query.building_id && typeof req.query.building_id === 'string', 'Missing building_id query parameter.');

    // Validate user authentication
    requireValue(req.user, 'User not authenticated.', 401);

    // Validate source query parameter
    requireValue(req.query.source && typeof req.query.source === 'string', 'Missing source query parameter.');

    // TODO now we need to use building.role to determine if the user has permission to view the dashboard for this building. If not, return a 403 error.
    const building = buildingFor(db, req.query.building_id, req.user.id);
    requireRole(building.role, ['owner', 'admin']);

    const parsedSource = DataSourceSchema.safeParse(req.query.source);

    if (!parsedSource.success) {
        throw new HttpError(400, 'Invalid source query parameter.');
    }

    const source = parsedSource.data;

    const rooms = db.prepare(`
        SELECT * 
        FROM rooms 
        WHERE building_id=?`)
        .all(building.id) as unknown as Room[] | undefined;


    requireValue(rooms, 'No rooms found for this building.', 404);
    
    const enriched = rooms.map(room => {

        const row = db.prepare(`
          SELECT *
          FROM readings
          WHERE room_id=? AND source=?
          ORDER BY captured_at DESC,id DESC
          LIMIT 1
        `).get(room.id, source);

          const latest = row
            ? ReadingRowSchema.parse(row)
            : undefined;

        const heat = db.prepare(`
            SELECT 
            COALESCE(SUM(CASE WHEN present THEN duration_seconds ELSE 0 END),0) AS occupied_seconds, 
            COALESCE(SUM(duration_seconds),0) AS observed_seconds,
            COALESCE(SUM(CASE WHEN event_type='entry' THEN 1 ELSE 0 END),0) AS entries 
            FROM readings 
            WHERE room_id=? AND source=? AND captured_at>=?`
        ).get(room.id, source, new Date(Date.now() - 86_400_000).toISOString()) as unknown as heatmapRow | undefined;

        requireValue(heat, 'Heatmap data not found.', 404);

        

        const age = latest ? Math.max(0, Math.floor((Date.now() - Date.parse(latest.captured_at)) / 1000)) : null;


        return { ...room, restricted: Boolean(room.restricted), latest: latest && age !== null ? { ...latest, present: Boolean(latest.present), positions: JSON.parse(latest.positions), age_seconds: age, stale: age > 60 } : null, heatmap: { occupied_minutes: heat.occupied_seconds / 60, observed_minutes: heat.observed_seconds / 60, occupied_fraction: heat.observed_seconds ? heat.occupied_seconds / heat.observed_seconds : null, entry_events: heat.entries } };
    })
    

    const selected = req.query.room_id || rooms[0]?.id || null;
    if (selected) {
        requireValue(rooms.some(r => r.id === selected), 'Room not found.', 404)
    };

    // Does selected need to be a string?
    requireValue(typeof selected === 'string' || selected === null, 'No rooms found for this building.', 404);

    const history = selected ? db.prepare(`
        SELECT captured_at,count 
        FROM readings 
        WHERE room_id=? 
        AND source=? 
        ORDER BY captured_at DESC,id DESC 
        LIMIT 50000`)
        .all(selected, source).reverse() as unknown as ReadingHistory[] | undefined : [];
    
    const alerts = db.prepare(`
        SELECT alerts.*,rooms.name AS room_name 
        FROM alerts 
        JOIN rooms ON rooms.id=alerts.room_id 
        WHERE rooms.building_id=? 
        AND alerts.source=? 
        ORDER BY detected_at DESC 
        LIMIT 100`)
        .all(building.id, source) as unknown as enrichedAlert[] | undefined;
        
    requireValue(alerts, 'Alerts not found.', 404);



    //* validate forcast(history) utilzing a zod validation schema
    const parsedForecast = ForecastSchema.safeParse(forecast(history));
    requireValue(parsedForecast.success, 'Invalid forecast data.', 500);

    return res.status(200).json({ building, source: source, rooms: enriched, selected_room_id: selected || null, forecast: parsedForecast.data, alerts, updated_at: Date.now() })
});

// Get the history for a single room based on id parameter
router.get('/dashboard/history/:id', (req, res) => {
  const db = req.app.locals.db;
  requireValue(req.user, "Not authenticated", 401);

  const parsedParams = RoomHistoryParamsSchema.safeParse(req.params);
  const parsedQuery = RoomHistoryQuerySchema.safeParse(req.query);

  if (!parsedParams.success || !parsedQuery.success) {
    throw new HttpError(400, 'Invalid room history request.');
  }

  const { id } = parsedParams.data;
  const { source, start, end, limit } = parsedQuery.data;

  const room = db.prepare(`
  SELECT id, building_id
  FROM rooms
  WHERE id = ?
`).get(id) as { id: string; building_id: string } | undefined;

  requireValue(room, 'Room not found.', 404);

  const building = buildingFor(
    db,
    room.building_id,
    req.user.id
  );

  requireRole(building.role, ['owner', 'admin', 'viewer']);

  const conditions = [
  'room_id = ?',
  'source = ?'
];

const params: (string | number)[] = [
  id,
  source
];

if (start) {
  conditions.push('captured_at >= ?');
  params.push(start);
}

if (end) {
  conditions.push('captured_at <= ?');
  params.push(end);
}

const rows = db.prepare(`
  SELECT captured_at, count, positions
  FROM readings
  WHERE ${conditions.join(' AND ')}
  ORDER BY captured_at DESC, id DESC
  LIMIT ?
`).all(...params, limit).reverse() as unknown as (Pick<ReadingHistory, 'captured_at' | 'count'> & { positions: string })[];
const history = rows.map(({ positions, ...reading }): ReadingHistory => {
  try {
    return { ...reading, positions: parseReadingPositions(positions) };
  } catch {
    // Older rows with invalid position data still provide timestamps and counts.
    return { ...reading, positions: [] };
  }
});

  const parsedForecast = ForecastSchema.safeParse(
  forecast(history)
);

requireValue(
  parsedForecast.success,
  'Invalid forecast data.',
  500
);

const response = RoomHistoryResponseSchema.parse({
  room_id: id,
  source,
  history,
  forecast: parsedForecast.data,
  updated_at: Date.now()
});

return res.status(200).json(response);
});

router.get('/dashboard/alerts', (req, res) => {
  const db = req.app.locals.db;
  requireValue(req.user, "Not authenticated", 401);

  const parsedQuery = BuildingAlertsQuerySchema.safeParse(req.query);

  if(!parsedQuery.success){
    throw new HttpError(400, "Invalid query shape");
  }

  const {building_id: buildingId, source, limit} = parsedQuery.data;

  const building = buildingFor(db, buildingId, req.user.id);

  const conditions = ['rooms.building_id = ?'];
  const params: (string | number)[] = [building.id];

  if (source !== undefined) {
    conditions.push('alerts.source = ?');
    params.push(source);
  }

  const alerts = db.prepare(`
    SELECT
      alerts.*,
      rooms.name AS room_name
    FROM alerts
    JOIN rooms ON rooms.id = alerts.room_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY alerts.detected_at DESC
    LIMIT ?
  `).all(...params, limit) as unknown as Alert[];

  const response = BuildingAlertsResponseSchema.parse({building_id: building.id, alerts, updated_at: Date.now()})

  res.status(200).json(response);
})

router.get('/dashboard/heatmap', (req, res) => {
  const db = req.app.locals.db;
  requireValue(req.user, "Not authenticated", 401);

  const parsed = BuildingHeatmapQuerySchema.safeParse(req.query);

  if(!parsed.success){
    throw new HttpError(400, "Invalid Query Shape");
  }

  const query = parsed.data;

  const building = buildingFor(
    db,
    query.building_id,
    req.user.id
  );

  requireRole(building.role, ['owner', 'admin', 'viewer']);

  const buildingDimensions = {width: building.width, length: building.length};

  const start = new Date(query.start).toISOString();
  const end = new Date(query.end).toISOString();

  const rooms = db.prepare(`
    SELECT
      id,
      x,
      y,
      width,
      length
    FROM rooms
    WHERE building_id = ?
  `).all(query.building_id) as {
    id: string;
    x: number;
    y: number;
    width: number;
    length: number;
  }[];

  const readings = db.prepare(`
    SELECT
      readings.room_id,
      readings.count,
      readings.positions,
      readings.duration_seconds
    FROM readings
    JOIN rooms ON rooms.id = readings.room_id
    WHERE
      rooms.building_id = ?
      AND readings.source = ?
      AND readings.captured_at >= ?
      AND readings.captured_at < ?
  `).all(
    query.building_id,
    query.source,
    query.start,
    query.end
  ) as {
    room_id: string;
    count: number | null;
    positions: string;
    duration_seconds: number;
  }[];

  // generate heatmap needs building dimensions, room positions/dimensions, and readings

  // Generate the occupancy heatmap.
  const cells = generateBuildingHeatmap(
    buildingDimensions,
    rooms,
    readings
  );

  const result = {
    building_id: query.building_id,
    ...buildingDimensions,
    source: query.source,
    start,
    end,
    cells,
    updated_at: Date.now()
  };

  const response = BuildingHeatmapResponseSchema.parse(result);

  return res.status(200).json(response);
})

// old GET /dashboard removed, alerts functionality moved to /dashboard/alerts, history functionality moved to /dashboard/:id/history, heatmap functionality to be moved to /dashboard/heatmap


router.get('/floor-plan', (req : Request, res : Response<Buffer> ) => {
  const db = req.app.locals.db;
  // Validate query parameters
  requireValue(req.query.building_id && typeof req.query.building_id === 'string', 'Missing building_id query parameter.');
  // Validate user authentication
  requireValue(req.user, 'User not authenticated.', 401);

   // TODO now we need to use building.role to determine if the user has permission to view the dashboard for this building. If not, return a 403 error.
  const building = buildingFor(
    db,
    req.query.building_id,
    req.user.id
  );

  requireRole(building.role, ['owner', 'admin']);

  const file = db.prepare(
    'SELECT plan, plan_type FROM buildings WHERE id = ?'
  ).get(building.id) as unknown as floorPlanRow | undefined;

  requireValue(file?.plan != null && file.plan_type != null, 'No floor plan uploaded.', 404);

  // requireValue(file?.plan_type, 'No floor plan type found.', 404);
  const parsedFile = FloorPlanResponseSchema.parse(file);

  return res
    .status(200)
    .set({
      'Content-Type': parsedFile.plan_type,
      'Cache-Control': 'no-store',
    })
    .send(Buffer.from(parsedFile.plan));
});

router.post('/floor-plan', (req : Request<FloorPlanUpload>, res : Response<FloorPlanUploadResponse>) => {
  const db = req.app.locals.db;
  const b = req.body ?? {};

  // Validate user authentication
  requireValue(req.user, 'You must be logged in to upload a floor plan.', 401);
  
  const building = buildingFor(db, b.building_id, req.user.id);

  requireRole(building.role, ['owner', 'admin']);

  requireValue(
    typeof b.data === 'string' &&
      ['image/png', 'image/jpeg'].includes(b.type),
    'Upload a PNG or JPG floor plan.'
  );

  const file = Buffer.from(b.data, 'base64');

  requireValue(
    file.length > 0 && file.length <= 5_000_000,
    'Floor plans must be under 5 MB.'
  );

  const valid =
    b.type === 'image/png'
      ? file.subarray(0, 8).equals(
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        )
      : file[0] === 255 &&
        file[1] === 216 &&
        file[2] === 255;

  requireValue(
    valid,
    'The file contents do not match the image type.'
  );

  db.prepare(`
    UPDATE buildings
    SET plan = ?, plan_type = ?
    WHERE id = ?
  `).run(file, b.type, building.id);

  return res.status(200).json({ uploaded: true });
});

export default router
