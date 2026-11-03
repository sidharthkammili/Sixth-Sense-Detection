import { z } from "zod";


//*User Schema is used multiple times so create a seperate object
export const SessionUserSchema = z.object({
        id: z.string(),
        name: z.string(),
        email: z.string(),
        //! password_hash in table??
        //? is it not included because this is only defining the public schema??
});


//* router.get('/session', optionalAuthenticate, (req, res)
export const SessionResponseSchema = z.object({
    user: SessionUserSchema.nullable(),
    csrf: z.string().nullable(),
    setup_required: z.boolean(),
    demo_enabled: z.boolean(),
    //! expires at type??
    //! token_hash??
});

export type SessionResponse = z.infer<typeof SessionResponseSchema>;



//* router.post('/setup', (req, res, next)
// Request
export const SetupPostRequestSchema = z.object({
    password: z.string(), // do we implement the min/max?
    email: z.string(),//here as well??
    name: z.string(),
    building_name: z.string().optional(),
});

export type SetupPostRequest = z.infer<typeof SetupPostRequestSchema>;

// Response
export const SetupPostResponseSchema = z.object({
    user: SessionUserSchema,
    csrf: z.string(),
});

export type SetupPostResponse = z.infer<typeof SetupPostResponseSchema>;



//* router.post('/login', async (req, res)
//Request
export const LoginPostRequestSchema = z.object({
    email: z.string(),
    password: z.string(),

});

export type LoginPostRequest = z.infer<typeof LoginPostRequestSchema>;


// Response - same as for Setup
export const LoginPostResponseSchema = SetupPostResponseSchema;

export type LoginPostResponse = z.infer<typeof LoginPostResponseSchema>;



//* router.post('/logout', authenticate, (req, res)
//Request
export const LogoutPostRequestSchema = z.object({
    // ?is there anything that needs to go in here?
});

export type LogoutPostRequest = z.infer<typeof LogoutPostRequestSchema>;

//Response 
export const LogoutPostResponseSchema = z.object({
    signed_out: z.literal(true),
});

export type LogoutPostResponse = z.infer<typeof LogoutPostResponseSchema>;



