import { z } from "zod";


export const BuildingSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    plan_type: z.string().nullable()
});

export type Building = z.infer<typeof BuildingSchema>;

export const BuildingsResponseSchema = z.object({
    buildings: z.array(BuildingSchema)
});

export type BuildingResponse = z.infer<typeof BuildingsResponseSchema>;
