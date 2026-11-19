import { z } from "zod";

export const SensorSchema = z.object({
  id: z.uuid(),
  cluster_id: z.uuid(),
  type: z.enum(['mmwave', 'husky', 'thermal']),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  z: z.number().min(0).max(1),
  pitch: z.number().min(0).lt(360),
  rotation: z.number().min(0).lt(360)
})

export type Sensor = z.infer<typeof SensorSchema>;

export const ClusterSensorConfigSchema = SensorSchema.omit({id: true, cluster_id: true});

export type ClusterSensorConfig = z.infer<typeof ClusterSensorConfigSchema>;

export const ClusterPostRequestSchema = z.object({
    cluster_identifier: z.string()
        .trim()
        .min(1)
        .max(100),

    room_id: z.string()
        .trim()
        .min(1),

    sensors: z.array(ClusterSensorConfigSchema)
        .min(1)
        .superRefine((sensors, ctx) => {
            const seen = new Set<string>();

            sensors.forEach((sensor, index) => {
                if (seen.has(sensor.type)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [index, 'type'],
                        message: `Duplicate sensor type '${sensor.type}'.`
                    });
                }

                seen.add(sensor.type);
            });
        })
}).strict();

export const ClusterSchema = z.object({
  id: z.string(),
  cluster_identifier: z.string(),
  room_id: z.string(),
  enabled: z.boolean(),
  sensors: z.array(SensorSchema),
})

export type Cluster = z.infer<typeof ClusterSchema>

export const SensorRequestSchema = SensorSchema.omit({id: true});

export const SensorResponseSchema = SensorSchema;

export const ClusterResponseSchema = ClusterSchema;

//* router.post('/clusters', authenticate, (req, res, next)
// request
    
export type ClusterPostRequest = z.infer<typeof ClusterPostRequestSchema>;

// response
export const ClusterPostResponseSchema = ClusterResponseSchema.extend({
  credential: z.string(),
});

export type ClustersPostResponse = z.infer<typeof ClusterPostResponseSchema>;

export const ClusterParamsSchema = z.object({
    id: z.string()
});

export type ClusterParams = z.infer<typeof ClusterParamsSchema>;

//* router.patch('/clusters/:id', authenticate, (req, res, next)
//request
export const ClusterPatchRequestSchema = z.object({
  room_id: z.string().optional(),
  // If sensors are provided, omitted sensors will be removed
  // Empty Sensor roster accepted, will remove all sensors from a cluster, omitting the sensors field entirely will leave them unchanged
  sensors: z.array(SensorRequestSchema).optional(),
});

export type ClustersPatchRequest = z.infer<typeof ClusterPatchRequestSchema>;

//response
export const ClusterPatchResponseSchema = ClusterResponseSchema;

export type ClusterPatchResponse = z.infer<typeof ClusterPatchResponseSchema>;



//* router.get('/clusters', authenticate, (req, res, next)
// response
export const ClusterGetResponseSchema = z.object({
  clusters: z.array(ClusterResponseSchema),
});

export type ClustersGetResponse = z.infer<typeof ClusterGetResponseSchema>;
