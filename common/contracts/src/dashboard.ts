import { z } from "zod";
import { BuildingSchema } from "./buildings.js";
import { DataSourceSchema, SensorReadingSchema } from "./telemetry.js";
import { RoomSchema } from "./rooms.js";
import { AlertSchema } from "./alerts.js";

// export const fileSchema = z.object({
//   plan: z.instanceof(File),
//   plan_type: z.enum(['image/png', 'image/jpeg'])
// });

// export type fileShape = z.infer<typeof fileSchema>;

//TODO z.instanceoffile, .refine to replace checksum size and type validation

// Reusable positive integer query parameter.
export const LimitQuerySchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().positive());

// Reusable ISO datetime query parameter.
export const DateTimeQuerySchema = z.iso.datetime({
  offset: true,
});

export const BuildingHeatmapQuerySchema = z.object({
  building_id: z.uuid(),
  source: DataSourceSchema.default('demo'),

  start: DateTimeQuerySchema,
  end: DateTimeQuerySchema,
}).refine(
  data => Date.parse(data.start) < Date.parse(data.end),
  {
    message: 'start must be earlier than end',
    path: ['end'],
  }
);

export type BuildingHeatmapQuery = z.input<
  typeof BuildingHeatmapQuerySchema
>;

export const HeatmapCellSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),

  // Accumulated occupancy attributed to this cell.
  occupancy: z.number().nonnegative(),
});

export type HeatmapCell = z.infer<
  typeof HeatmapCellSchema
>;

export const BuildingHeatmapResponseSchema = z.object({
  building_id: z.uuid(),
  width: z.number().positive(),
  length: z.number().positive(),

  source: DataSourceSchema,
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),

  cells: z.array(HeatmapCellSchema),

  updated_at: z.number().int(),
});

export type BuildingHeatmapResponse = z.infer<
  typeof BuildingHeatmapResponseSchema
>;



export const ReadingHistorySchema = z.object({
  captured_at: z.iso.datetime(),
  count: z.number().int().nullable(),
  positions: SensorReadingSchema.shape.positions,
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

export const RoomHistoryQuerySchema = z.object({
  source: DataSourceSchema.default('demo'),

  start: DateTimeQuerySchema.optional(),
  end: DateTimeQuerySchema.optional(),

  limit: LimitQuerySchema.default(1000),
}).refine(
  data =>
    !data.start ||
    !data.end ||
    Date.parse(data.start) < Date.parse(data.end),
  {
    message: 'start must be earlier than end',
    path: ['end'],
  }
);

export type RoomHistoryQuery = z.input<
  typeof RoomHistoryQuerySchema
>;

export const RoomHistoryResponseSchema = z.object({
  room_id: z.uuid(),
  source: DataSourceSchema,

  history: z.array(ReadingHistorySchema),
  forecast: ForecastSchema,

  updated_at: z.number().int(),
});

export type RoomHistoryResponse = z.infer<
  typeof RoomHistoryResponseSchema
>;

export const HeatmapSchema = z.object({
  occupied_minutes: z.number(),
  observed_minutes: z.number(),
  occupied_fraction: z.number().min(0).max(1).nullable(),
  entry_events: z.number().int().nonnegative(),
});

export type Heatmap = z.infer<typeof HeatmapSchema>;


export const RoomHistoryParamsSchema = z.object({
  id: z.uuid(),
});

export type RoomHistoryParams = z.input<
  typeof RoomHistoryParamsSchema
>;

export const BuildingAlertsQuerySchema = z.object({
  building_id: z.uuid(),

  // Omit source to retrieve alerts from all sources.
  source: DataSourceSchema.optional(),

  limit: LimitQuerySchema.default(100),
});

export type BuildingAlertsQuery = z.input<
  typeof BuildingAlertsQuerySchema
>;

export const BuildingAlertSchema = AlertSchema;

export const BuildingAlertsResponseSchema = z.object({
  building_id: z.uuid(),
  alerts: z.array(BuildingAlertSchema),
  updated_at: z.number().int(),
});

export type BuildingAlertsResponse = z.infer<
  typeof BuildingAlertsResponseSchema
>;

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

export type DashboardQuery = z.input<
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

export type FloorPlanQuery = z.input<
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

export type FloorPlanUpload = z.input<
  typeof FloorPlanUploadSchema
>;

export const FloorPlanUploadResponseSchema = z.object({
  uploaded: z.literal(true),
});

export type FloorPlanUploadResponse = z.infer<
  typeof FloorPlanUploadResponseSchema
>;
