import { z } from "zod";
import { BuildingSchema } from "./buildings.js";



//* router.get('/dashboard', (req, res)
export const DashboardGetResponseSchema = z.object({
    building: z.array(BuildingSchema),
    source: z.string(), //? is it a string?
    rooms: z.unknown(), // TODO IDK what enriched means
    selected_room_id: z.number(),
    forecast: z.unknown(), // TODO look at forecase function outputs
    alerts: z.array(z.object({
        id: z.string(),
        room_id: z.number(),
        source: z.string(),
        detected_at: z.iso.datetime(),
        room_name: z.string(),
    })),
    updated_at: z.iso.datetime(),
});