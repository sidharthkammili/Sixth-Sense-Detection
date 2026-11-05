import { z } from "zod";
import { BuildingSchema } from "./buildings";



//* router.get('/dashboard', (req, res)
export const DashboardGetResponseSchema = z.object({
    building: z.array(BuildingSchema),
    source: z.string(), //? is it a string?
    rooms: z.unknown(), // TODO IDK what enriched means
    selected_room_id: z.number(),
    forecast: z.unknown(), // TODO look at forecase function outputs
    alerts: z.array(z.object({
        id: z.string(),
        room_id: z.number(),
        source: z.string(),
        detected_at: z.iso.datetime(),
        room_name: z.string(),
    })),
    updated_at: z.iso.datetime(),
});



// TODO router.get('/floor-plan', (req, res)
// response
export const FloorPlanGetResponseSchema = z.object({
    // TODO fill in response body for this endpoint
});

export type FloorPlanGetResponse = z.infer<typeof FloorPlanGetResponseSchema>;




// TODO router.post('/floor-plan', (req, res)
// request
export const FloorPlanPostRequestSchema = z.object({
    // TODO fill in request body for this endpoint
});

export type FloorPlanPostRequest = z.infer<typeof FloorPlanPostRequestSchema>;

// response
export const FloorPlanPostResponseSchema = z.object({
    // TODO fill in response body for this endpoint
});

export type FloorPlanPostResponse = z.infer<typeof FloorPlanPostResponseSchema>;
