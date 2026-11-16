import { Router } from 'express';
import { requireValue } from '../services/requireValue.js';
import { forecast } from '../prediction.mjs';

//Typescript imports
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import type { User, Building, Room, Reading, ReadingHistory, Alert } from '@ssd/contracts';
import { DataSourceSchema, ForecastSchema, FloorPlanUpload, FloorPlanUploadResponse, FloorPlanResponseSchema, ReadingRowSchema } from '@ssd/contracts';
import { BuildingRole } from '../../types/building.js';
import { userInfo } from 'node:os';

import type { Response, Request, NextFunction } from 'express';
import {DashboardResponse} from '@ssd/contracts';
import { HttpError } from '../../types/errors/http-error.js';
import { buildingFor, requireRole } from '../services/buildingFor.js';



const router = Router();

// imported Building from @ssd/contracts
// function buildingFor(id: string, user: User, db: DatabaseSync): Building {
//     const row = db.prepare(`
//       SELECT b.id, b.name, b.plan_type
//       FROM buildings AS b
//       JOIN user_buildings AS ub
//         ON ub.building_id = b.id
//       WHERE ub.user_id = ?  AND ub.building_id = ?
//       `).get(user.id, id) as unknown as Building | undefined;

//     requireValue(row, 'Building not found.', 404);
//     return row;
// }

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

        requireValue(latest, 'Latest reading not found.', 404);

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


        //! Does age have to be checked for null, it seems it can't be null based on the return below
        requireValue(age !== null, 'Heatmap data not found.', 404);


        return { ...room, restricted: Boolean(room.restricted), latest: latest ? { ...latest, present: Boolean(latest.present), positions: JSON.parse(latest.positions), age_seconds: age, stale: age > 60 } : null, heatmap: { occupied_minutes: heat.occupied_seconds / 60, observed_minutes: heat.observed_seconds / 60, occupied_fraction: heat.observed_seconds ? heat.occupied_seconds / heat.observed_seconds : null, entry_events: heat.entries } };
    })
    

    const selected = req.query.room_id || rooms[0]?.id;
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

  requireValue(file, 'No floor plan uploaded.', 404);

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
  

   // TODO now we need to use building.role to determine if the user has permission to view the dashboard for this building. If not, return a 403 error.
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