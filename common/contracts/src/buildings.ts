import { z } from "zod";


export const BuildingSchema = z.object({
    id: z.number(),
    name: z.string(),
    plan_type: z.string()
});

export const BuildingsResponseSchema = z.object({
    buildings: z.array(BuildingSchema)
});

export type BuildingResponse = z.infer<typeof BuildingsResponseSchema>;