import { z } from "zod"

export const RoomSchema = z.object({
    room_id: z.number(),
    building_id: z.number(),
    name: z.string(),
    x: z.number(),
    y: z.number(),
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