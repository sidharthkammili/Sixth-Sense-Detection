import { z } from "zod"
import { SensorSchema } from "./clusters.js";

export const RoomSchema = z.object({
    id: z.string(),
    name: z.string().trim().min(1).max(100),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    length: z.number(),
    height: z.number(), //make this positive if we ever use zod schema validation for rooms
    capacity: z.number().int().min(1).max(100_000),
    restricted: z.boolean()
})

export type Room = z.infer<typeof RoomSchema>;

export const RoomPostRequestSchema = RoomSchema.extend({building_id: z.uuid()}).omit({id: true})

export type RoomPostRequest = z.input<typeof RoomPostRequestSchema>;

export const RoomPatchRequestSchema = RoomSchema.omit({id: true}).partial();

export type RoomPatchRequest = z.input<typeof RoomPatchRequestSchema>;

const RoomWithSensorsSchema = RoomSchema.extend({ building_id: z.uuid(), sensors: z.array(SensorSchema) });

export const RoomResponseSchema = z.object({ rooms: z.array(RoomWithSensorsSchema) });

export type RoomGetResponse = z.infer<typeof RoomResponseSchema>;

export const RoomPostResponseSchema = z.object({ room: RoomWithSensorsSchema });

export type RoomPostResponse = z.infer<typeof RoomPostResponseSchema>;

export const RoomPatchResponseSchema = z.object({ saved: z.literal(true) });
