//get method means we only need a response Schema
//post & patch - need to define requests and responses
import z from "zod";
import { SensorSchema } from "./clusters.js";

export const SensorsPatchRequestSchema = SensorSchema.partial();

export type SensorsPatchRequest = z.infer<typeof SensorsPatchRequestSchema>;

export const SensorsPatchResponseSchema = z.object({
    sensor: SensorSchema
});

export type SensorsPatchResponse = z.infer<typeof SensorsPatchResponseSchema>;