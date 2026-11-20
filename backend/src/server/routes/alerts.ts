import { Router, Request, Response } from 'express';
import { now } from '../store.js';
import { requireValue } from '../services/requireValue.js';

import type { UUID } from 'node:crypto';
import { AlertsPatchRequest, AlertsPatchResponse } from '@ssd/contracts';

const router = Router();


//TODO

/*
Need to create a function to handle the size of sensors. To make sure that sensors can fit without a room.
Also make sure that the sensor exists within a room
Same with rooms, we need to make sure that the room exists within a building. and when we add dimensions to the room, we need to make sure
that it will fit within the building. This would mean we need to pull all of the rooms and their dimensions and make sure that the new room will fit within the building.
Clusters post, and patch, sensors patch
*/

//TODO our buildings and rooms will have min/max for x/y that will give us the dimensions of each of them.
//TODO check that a sensor exists within a building., perhaps it's not necessasry to check if it's with a room
//* how difficult would it be for the frontend to change the room a sensors is in? 
//* check the parent room of the sensor to check if it exists within a room.
//* if we drag a sensor to a new room, the frontend will need to update both the original parent and the new room at the same time.


interface AlertRow {
    id: UUID
};


router.patch('/alerts/:id', (req: Request<AlertsPatchRequest>, res: Response<AlertsPatchResponse>) => {
  requireValue(req.user, "Not authenticated", 403);
  const db = req.app.locals.db;
  const alert = db.prepare(`
  SELECT alerts.id
  FROM alerts
  WHERE alerts.id = ?
    AND EXISTS (
        SELECT 1
        FROM rooms
        JOIN user_buildings AS ub
          ON ub.building_id = rooms.building_id
        WHERE rooms.id = alerts.room_id
          AND ub.user_id = ?
    )
`).get(req.params.id, req.user.id) as AlertRow | undefined;

  requireValue(alert, 'Alert not found.', 404);

  db.prepare(`
    UPDATE alerts
    SET acknowledged_at = COALESCE(acknowledged_at, ?)
    WHERE id = ?
  `).run(now(), alert.id);

  return res.status(200).json({ acknowledged: true });
});

export default router;