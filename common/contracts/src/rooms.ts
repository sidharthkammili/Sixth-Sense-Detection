import { z } from "zod"
import { SensorSchema } from "./clusters.js";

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

export const RoomResponseSchema = z.array(RoomSchema.extend(z.array(SensorSchema)));

export type RoomGetResponse = z.infer<typeof RoomResponseSchema>;

export type RoomPostResponse = z.infer<typeof RoomResponseSchema>;