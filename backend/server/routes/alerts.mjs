import { Router } from 'express';
import { now } from '../store.mjs';
import { requireValue } from '../services/requireValue.mjs';

const router = Router();

router.patch('/alerts/:id', (req, res) => {
    const db = req.app.locals.db;
    const alert = db.prepare(`
    SELECT alerts.id
    FROM alerts
    JOIN rooms ON rooms.id = alerts.room_id
    JOIN buildings ON buildings.id = rooms.building_id
    WHERE alerts.id = ?
      AND buildings.client_id = ?
  `).get(req.params.id, req.user.client_id);

  requireValue(alert, 'Alert not found.', 404);

  db.prepare(`
    UPDATE alerts
    SET acknowledged_at = COALESCE(acknowledged_at, ?)
    WHERE id = ?
  `).run(now(), alert.id);

  return res.status(200).json({ acknowledged: true });
})

export default router