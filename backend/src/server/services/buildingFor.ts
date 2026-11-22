//Typescript imports
import { requireValue } from '../services/requireValue.js';
import { DatabaseSync } from 'node:sqlite';
import type { UUID } from 'node:crypto';
import { BuildingRole } from '../../types/building.js';



export interface buildingRow {
  id: UUID;
  name: string;
  plan_type: string;
  role: BuildingRole;
  width: number;
  length: number;
}


// ? I thought we were going to make most ID's of tpye UUID, but the requests send them as strings. Is there a way to convert them??
export function buildingFor(db: DatabaseSync, id: string, userId: string): buildingRow {
  const row = db.prepare(`
    SELECT b.id, b.name, b.plan_type, b.width, b.length, ub.role
    FROM buildings AS b
    JOIN user_buildings AS ub
      ON ub.building_id = b.id
    WHERE b.id = ?
      AND ub.user_id = ?
  `).get(id, userId) as unknown as buildingRow | undefined;

  requireValue(row, 'Building not found.', 404); // 404 error returned to avoid identifying existing buildings to unauthorized users
  return row;
}

export function requireRole(role: string, allowedRoles: string[]) {
  requireValue(
    allowedRoles.includes(role),
    'You do not have permission to modify this building.',
    403
  );
}