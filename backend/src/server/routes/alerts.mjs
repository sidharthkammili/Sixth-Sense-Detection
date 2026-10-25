import { Router } from 'express';

const router = Router();

router.patch('/alerts/:id', (req, res) => {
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