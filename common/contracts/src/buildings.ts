import { z } from "zod";


export const BuildingSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    plan_type: z.string().nullable(), 
    width: z.number(),
    length: z.number(),
});

export type Building = z.infer<typeof BuildingSchema>;

export const BuildingsResponseSchema = z.object({
    buildings: z.array(BuildingSchema)
});

export const BuildingPatchRequestSchema = BuildingSchema.omit({id: true, plan_type: true}).partial()
    .refine(body => Object.keys(body).length > 0, 'Provide at least one editable building field.');

export type BuildingPatchRequest = z.input<typeof BuildingPatchRequestSchema>;
export const BuildingPatchResponseSchema = z.object({ building: BuildingSchema });

export type BuildingResponse = z.infer<typeof BuildingsResponseSchema>;
