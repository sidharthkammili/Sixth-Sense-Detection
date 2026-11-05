import { z } from "zod";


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