import { Router } from 'express';

const router = Router();

router.get('/buildings', (req, res) => {
    const db = req.app.locals.db;
    const buildings = db.prepare(`
        SELECT id,name,plan_type 
        FROM buildings 
        WHERE client_id=?
        `).all(req.user.client_id);

    return res.status(200).json( { buildings: buildings});
})

export default router