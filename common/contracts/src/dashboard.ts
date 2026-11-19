import { z } from "zod";
import { BuildingSchema } from "./buildings.js";
import { DataSourceSchema } from "./telemetry.js";
import { RoomSchema } from "./rooms.js";
import { AlertSchema } from "./alerts.js";

// export const fileSchema = z.object({
//   plan: z.instanceof(File),
//   plan_type: z.enum(['image/png', 'image/jpeg'])
// });

// export type fileShape = z.infer<typeof fileSchema>;

//TODO z.instanceoffile, .refine to replace checksum size and type validation



export const ReadingHistorySchema = z.object({
  captured_at: z.iso.datetime(),
  count: z.number().int().nullable(),
});

export type ReadingHistory = z.infer<
  typeof ReadingHistorySchema
>;

export const ReadingSchema = z.object({
  id: z.number().int(),
  cluster_id: z.string().nullable(),
  event_id: z.string(),
  room_id: z.string(),
  sensor_id: z.string().nullable(),

  source: DataSourceSchema,

  captured_at: z.iso.datetime(),
  received_at: z.iso.datetime(),

  present: z.boolean(),
  count: z.number().int().nullable(),
  confidence: z.number().nullable(),
  lower_count: z.number().int().nullable(),
  upper_count: z.number().int().nullable(),

  positions: z.string(),
  duration_seconds: z.number().int(),
  event_type: z.string(),
});

export type Reading = z.infer<typeof ReadingSchema>;

export const ReadingRowSchema = ReadingSchema.extend({
    present: z.union([z.literal(0), z.literal(1)])
        .transform(value => value === 1),
});

export type ReadingRow = z.input<typeof ReadingRowSchema>;

export const ForecastSlotSchema = z.object({
  hour: z.number().int().min(0).max(23),
  expected: z.number().nonnegative().nullable(),
  lower: z.number().nonnegative().nullable(),
  upper: z.number().nonnegative().nullable(),
  samples: z.number().int().nonnegative(),
});

export type ForecastSlot = z.infer<
  typeof ForecastSlotSchema
>;

export const ForecastSchema = z.object({
  slots: z.array(ForecastSlotSchema).length(24),
  target_date: z.iso.date(),
  time_zone: z.literal('UTC'),
  interval_level: z.literal(0.95),
  model: z.literal('Hourly linear regression'),
  evaluated_samples: z.number().int().nonnegative(),
  holdout_mae: z.number().nonnegative().nullable(),
  interval_coverage: z.number().min(0).max(1).nullable(),
});

export type Forecast = z.infer<typeof ForecastSchema>;

export const HeatmapSchema = z.object({
  occupied_minutes: z.number(),
  observed_minutes: z.number(),
  occupied_fraction: z.number().min(0).max(1).nullable(),
  entry_events: z.number().int().nonnegative(),
});

export type Heatmap = z.infer<typeof HeatmapSchema>;


export const LatestReadingSchema = ReadingSchema.extend({
  // HTTP snapshots decode the stored JSON. Coordinate element semantics remain
  // an adapter concern; this schema does not invent a spatial representation.
  positions: z.array(z.unknown()),
  age_seconds: z.number().int().nonnegative(),
  stale: z.boolean(),
});

export type LatestReading = z.infer<
  typeof LatestReadingSchema
>;

export const DashboardRoomSchema = RoomSchema.extend({
  latest: LatestReadingSchema.nullable(),
  heatmap: HeatmapSchema,
});

export type DashboardRoom = z.infer<
  typeof DashboardRoomSchema
>;

export const DashboardQuerySchema = z.object({
  building_id: z.uuid(),
  source: DataSourceSchema.default('demo'),
  room_id: z.uuid().optional(),
});

export type DashboardQuery = z.infer<
  typeof DashboardQuerySchema
>;

//* router.get('/dashboard', (req, res)
export const DashboardResponseSchema = z.object({
  building: BuildingSchema,
  source: DataSourceSchema,
  rooms: z.array(
    RoomSchema.extend({
      latest: LatestReadingSchema.nullable(),
      heatmap: HeatmapSchema,
    })
  ),
  selected_room_id: z.string().nullable(),
  forecast: ForecastSchema,
  alerts: z.array(AlertSchema),
  updated_at: z.number().int(),
});

export type DashboardResponse = z.infer<
  typeof DashboardResponseSchema
>;

export const FloorPlanQuerySchema = z.object({
  building_id: z.uuid(),
});

export type FloorPlanQuery = z.infer<
  typeof FloorPlanQuerySchema
>;

export const ImageMimeTypeSchema = z.enum([
  'image/png',
  'image/jpeg',
]);

export const FloorPlanBytesSchema = z.instanceof(Uint8Array);


//* router.get('/floor-plan', (req, res)`
export const FloorPlanResponseSchema = z.object({
  plan: FloorPlanBytesSchema,
  plan_type: ImageMimeTypeSchema,
});

//* router.post('/floor-plan', (req, res)
export const FloorPlanUploadSchema = z.object({
  building_id: z.string().uuid(),
  data: z.string().min(1),
  type: ImageMimeTypeSchema,
});

export type FloorPlanUpload = z.infer<
  typeof FloorPlanUploadSchema
>;

export const FloorPlanUploadResponseSchema = z.object({
  uploaded: z.literal(true),
});

export type FloorPlanUploadResponse = z.infer<
  typeof FloorPlanUploadResponseSchema
>;
