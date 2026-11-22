import { Router, Request, Response } from 'express';
import { now } from '../store.js';
import { requireValue } from '../services/requireValue.js';

import type { UUID } from 'node:crypto';
import { AlertsPatchRequest, AlertsPatchResponse } from '@ssd/contracts';

const router = Router();


//TODO it is important to note that the current system tries to prevent duplicate alerts from being created and sent to the dashboard. With that being said, it means that if an alert for a specific room is created and not acknowledged, then the system will not create another alert until that first one is acknowledged. Even if the person leaves then comes back. Therefore, do we want the alerts to be more of an incident recording system where we keep track of open alerts and when the occupancy of a room goes to 0, the alert is considered closed(but not resolved), so we could generate another?
// I think it's fine the way it is.



interface AlertRow {
    id: UUID
};


//The rooms patch endpoint is responsible for modifying whether a room is restricted or not. 
//insertreading() in store handles the creation and checking for duplicate alerts.
// The current behavior is to prevent duplicate alerts


//* This patch endpoint allows a user to close an open alert, so ideally this will be called when a user sees the alert and clicks on it to acknowledge it.
// All alerts will still show up on the alerts dashboard because they will still be part of the database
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