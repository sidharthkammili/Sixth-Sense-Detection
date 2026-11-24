//get method means we only need a response Schema
//post & patch - need to define requests and responses
import z from "zod";
import { SensorSchema } from "./clusters.js";

export const SensorsPatchRequestSchema = SensorSchema.omit({ id: true }).partial()
    .extend({ name: z.string().trim().min(1).max(100).optional() })
    .strict()
    .refine(body => Object.keys(body).length > 0, 'Provide at least one editable sensor field.');

export type SensorsPatchRequest = z.input<typeof SensorsPatchRequestSchema>;

export const SensorsPatchResponseSchema = z.object({
    sensor: SensorSchema
});

export type SensorsPatchResponse = z.infer<typeof SensorsPatchResponseSchema>;
