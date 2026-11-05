import { z } from "zod";

export const BuildingsResponseSchema = z.object({
    buildings: z.array(z.object({
        id: z.number(),
        name: z.string(),
        plan_type: z.string()
    }))
})

export type BuildingResponse = z.infer<typeof BuildingsResponseSchema>;