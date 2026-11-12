import { z } from "zod"

export const RoomSchema = z.object({
    room_id: z.number(), // ! the value is just called id in the database, did we want to be consistent with all names?
    building_id: z.number(),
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

export const FloorPlanPostRequestSchema = RoomSchema.omit({room_id: true});

export type FloorPlanPostRequest = z.infer<typeof FloorPlanPostRequestSchema>;

export const FloorPlanPatchRequestSchema = RoomSchema.omit({room_id: true}).partial();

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
