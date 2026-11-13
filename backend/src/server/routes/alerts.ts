import { Router, Request, Response } from 'express';
import { now } from '../store.js';
import { requireValue } from '../services/requireValue.js';

import type { UUID } from 'node:crypto';
import { AlertsPatchRequest, AlertsPatchResponse } from '@ssd/contracts';

const router = Router();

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