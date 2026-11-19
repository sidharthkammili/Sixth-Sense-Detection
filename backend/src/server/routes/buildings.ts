import { BuildingResponse } from '@ssd/contracts';
import { Router, Response, Request } from 'express';
import { requireValue } from '../services/requireValue.js';

const router = Router();

router.get('/buildings', (req, res: Response<BuildingResponse>) => {
    const db = req.app.locals.db;
    requireValue(req.user, "Not authenticated", 401);
    const buildings = db.prepare(`
        SELECT b.id, b.name, b.plan_type
        FROM buildings AS b
        JOIN user_buildings AS ub
            ON ub.building_id = b.id
        WHERE ub.user_id = ?
    `).all(req.user.id);

    return res.status(200).json( { buildings: buildings});
})

export default router