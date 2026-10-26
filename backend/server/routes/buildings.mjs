import { Router } from 'express';

const router = Router();

router.get('/buildings', (req, res) => {
    const db = req.app.locals.db;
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