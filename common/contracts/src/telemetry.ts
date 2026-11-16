
import { z } from "zod";

export const SensorReadingSchema = z.object({
  event_id: z.uuid(),
  room_id: z.uuid(),
  cluster_id: z.uuid(),
  source: z.string(),
  sensor_id: z.uuid(),
  temperature: z.number().optional(),
  present: z.number(),
  count: z.number().optional(),
  confidence: z.number().optional(),
  calibrated: z.number().optional(),
  lower_count: z.number().optional(),
  upper_count: z.number().optional(),
  positions: z.array(z.tuple([z.number(), z.number()])),
  duration_seconds: z.number().optional(),
  event_type: z.string().optional(),
  captured_at: z.iso.datetime(),
  recorded_at: z.iso.datetime(),
});

export type SensorReading =
  z.infer<typeof SensorReadingSchema>;

export const CreateSensorReadingSchema =
  SensorReadingSchema.omit({
    recorded_at: true,
  });

export type CreateSensorReading =
  z.infer<typeof CreateSensorReadingSchema>;

  export const TelemetrySchema = z.object({
    id: z.number(),
    captured_at: z.number(),
    received_at: z.number(),
    awake: z.number(),
    payload: z.string()
  })

  export const DataSourceSchema = z.enum(['physical', 'isaacsim', 'demo'])

  // export type DataSource = z.infer<typeof DataSourceSchema>;