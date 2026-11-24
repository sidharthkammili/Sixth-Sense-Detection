import { BuildingPatchRequestSchema, BuildingResponse } from '@ssd/contracts';
import { Router, Response, Request } from 'express';
import { requireValue } from '../services/requireValue.js';
import { HttpError } from '../../types/errors/http-error.js';

const router = Router();

router.get('/buildings', (req, res: Response<BuildingResponse>) => {
    const db = req.app.locals.db;
    requireValue(req.user, "Not authenticated", 401);

    const buildings = db.prepare(`
        SELECT b.id, b.name, b.plan_type, b.width, b.length
        FROM buildings AS b
        JOIN user_buildings AS ub
            ON ub.building_id = b.id
        WHERE ub.user_id = ?
    `).all(req.user.id);

    return res.status(200).json( { buildings: buildings});
});

router.patch('/buildings/:id', (req, res) => {
    const db = req.app.locals.db;
    requireValue(req.user, "Not authenticated", 401);
    requireValue(req.params.id, "Must provide id as query param", 400);

    const id = req.params.id;

    const parsedBody = BuildingPatchRequestSchema.safeParse(req.body);

    if(!parsedBody.success){
        throw new HttpError(400, "Invalid data shape");
    }

    const building = db.prepare(`
        SELECT b.id, b.name, b.plan_type, b.width, b.length, ub.role
        FROM buildings AS b
        JOIN user_buildings AS ub
            ON ub.building_id = b.id
        WHERE ub.user_id = ? AND b.id = ?
    `).all(req.user.id, id);

    const body = parsedBody.data;

    const fields = ['name', 'width', 'length'] as const;
    const updates: string[] = [];
    const values: (string | number)[] = [];
    for (const field of fields) {
        if (body[field] !== undefined) {
            updates.push(`${field} = ?`);
            values.push(body[field]);
        }
    }
    db.prepare(`UPDATE buildings SET ${updates.join(', ')} WHERE id = ?`).run(...values, id);

    const updatedBuilding = db.prepare(`
        SELECT
            id,
            name,
            plan_type,
            width,
            length
        FROM buildings
        WHERE id = ?
    `).get(id);

    res.status(200).json({building: updatedBuilding});
    });

export default router