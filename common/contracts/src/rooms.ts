import { z } from "zod"

export const RoomSchema = z.object({
    id: z.string(),
    name: z.string(),
    x: z.number(),
    y: z.number(),
    z: z.number(),
    width: z.number(),
    height: z.number(),
    capacity: z.number(),
    restricted: z.boolean()
})

export type Room = z.infer<typeof RoomSchema>;

export const FloorPlanPostRequestSchema = RoomSchema.omit({id: true});

export type FloorPlanPostRequest = z.infer<typeof FloorPlanPostRequestSchema>;

export const FloorPlanPatchRequestSchema = RoomSchema.omit({id: true}).partial();

export type FloorPlanPatchRequest = z.infer<typeof FloorPlanPatchRequestSchema>;

// TODO router.get('/floor-plan', (req, res)
// response
export const FloorPlanGetResponseSchema = z.object({
    // TODO fill in response body for this endpoint
});

export type FloorPlanGetResponse = z.infer<typeof FloorPlanGetResponseSchema>;

// response
export const FloorPlanPostResponseSchema = z.object({
    // TODO fill in response body for this endpoint
});

export type FloorPlanPostResponse = z.infer<typeof FloorPlanPostResponseSchema>;
