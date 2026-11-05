import { z } from "zod";

export const SensorRequestSchema = z.object({
  type: z.string(),
  x: z.number(),
  y: z.number(),
  rotation: z.number(),
});

export const SensorResponseSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  rotation: z.number(),
});

export const ClusterResponseSchema = z.object({
  id: z.string(),
  cluster_identifier: z.string(),
  room_id: z.string(),
  enabled: z.boolean(),
  sensors: z.array(SensorResponseSchema),
});

//* router.post('/clusters', authenticate, (req, res, next)
// request
export const ClustersPostRequestSchema = z.object({
  cluster_identifier: z.string(),
  room_id: z.string(),
  sensors: z.array(SensorRequestSchema),
});
    
export type ClustersPostRequest = z.infer<typeof ClustersPostRequestSchema>;

// response
export const ClustersPostResponseSchema = ClusterResponseSchema.extend({
  credential: z.string(),
});

export type ClustersPostResponse = z.infer<typeof ClustersPostResponseSchema>;


//* router.patch('/clusters/:id', authenticate, (req, res, next)
//request
export const ClustersPatchRequestSchema = z.object({
  room_id: z.string().optional(),
  sensors: z.array(SensorRequestSchema),
});

export type ClustersPatchRequest = z.infer<typeof ClustersPatchRequestSchema>;

//response
export const ClustersPatchResponseSchema = ClusterResponseSchema;

export type ClustersPatchResponse = z.infer<typeof ClustersPatchResponseSchema>;



//* router.get('/clusters', authenticate, (req, res, next)
// response
export const ClustersGetResponseSchema = z.object({
  clusters: z.array(ClusterResponseSchema),
});

export type ClustersGetResponse = z.infer<typeof ClustersGetResponseSchema>;