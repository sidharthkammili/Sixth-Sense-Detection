import { z } from "zod"

export const FloorPlanPostRequestSchema = z.object({
    building_id: z.number(),
    name: z.string(),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    capacity: z.number(),
    restricted: z.boolean()
});

export type FloorPlanPostRequest = z.infer<typeof FloorPlanPostRequestSchema>;

export const FloorPlanPatchRequestSchema = z.object({
    building_id: z.number().optional(),
    name: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    capacity: z.number().optional(),
    restricted: z.boolean().optional()
});

export type FloorPlanPatchRequest = z.infer<typeof FloorPlanPatchRequestSchema>;