import { z } from "zod";
import { DataSourceSchema } from "./telemetry.js"

export const AlertSchema = z.object({
  id: z.uuid(),
  room_id: z.uuid(),
  source: DataSourceSchema,
  detected_at: z.iso.datetime(),
  captured_at: z.iso.datetime(),
  acknowledged_at: z.iso.datetime().nullable(),
  message: z.string(),
  room_name: z.string(),
});

export type Alert = z.infer<typeof AlertSchema>;

//*router.patch('/alerts/:id', (req, res)
// request
export const AlertsPatchRequestSchema = z.object({
    //alerts request has no attributes
});

export type AlertsPatchRequest = z.infer<typeof AlertsPatchRequestSchema>;

//response
export const AlertsPatchResponseSchema = z.object({
    acknowledged: z.literal(true),
});

export type AlertsPatchResponse = z.infer<typeof AlertsPatchResponseSchema>;