import { z } from "zod"
import { SensorSchema } from "./clusters.js";

export const RoomSchema = z.object({
    id: z.string(),
    name: z.string().trim().min(1).max(100),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().min(0.05).max(1),
    height: z.number().min(0.05).max(1),
    capacity: z.number().int().min(1).max(100_000),
    restricted: z.boolean()
})

export type Room = z.infer<typeof RoomSchema>;

export const RoomGeometrySchema = RoomSchema.pick({ x: true, y: true, width: true, height: true })
    .refine(room => room.x + room.width <= 1.000001 && room.y + room.height <= 1.000001,
        'The complete room must fit within the floor plan.');

export const RoomPostRequestSchema = RoomSchema.extend({building_id: z.uuid()}).omit({id: true})
    .refine(room => RoomGeometrySchema.safeParse(room).success, 'The room must fit within the floor plan.');

export type RoomPostRequest = z.infer<typeof RoomPostRequestSchema>;

export const RoomPatchRequestSchema = RoomSchema.omit({id: true}).partial();

export type RoomPatchRequest = z.infer<typeof RoomPatchRequestSchema>;

const RoomWithSensorsSchema = RoomSchema.extend({ building_id: z.uuid(), sensors: z.array(SensorSchema) });

export const RoomResponseSchema = z.object({ rooms: z.array(RoomWithSensorsSchema) });

export type RoomGetResponse = z.infer<typeof RoomResponseSchema>;

export const RoomPostResponseSchema = z.object({ room: RoomWithSensorsSchema });

export type RoomPostResponse = z.infer<typeof RoomPostResponseSchema>;
