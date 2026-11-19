import { z } from "zod";


//*User Schema is used multiple times so create a seperate object
export const UserSchema = z.object({
        id: z.uuid(),
        name: z.string(),
        email: z.string(),
});

export type User = z.infer<typeof UserSchema>

export const PasswordSchema = z.string().min(12).max(256);

export type Password = z.infer<typeof PasswordSchema>;

//* router.get('/session', optionalAuthenticate, (req, res)
export const SessionResponseSchema = z.object({
    user: UserSchema.nullable(),
    csrf: z.string().nullable(),
    setup_required: z.boolean(),
    demo_enabled: z.boolean(),
    // expires_at: z.iso.datetime(),
    // token: z.base64() // token is 32-bit base64 encoded string
});

export type SessionResponse = z.infer<typeof SessionResponseSchema>;



//* router.post('/setup', (req, res, next)
// Request
export const SetupPostRequestSchema = z.object({
    password: PasswordSchema,
    email: z.string(), // validation in endpoint
    name: z.string(),
    building_name: z.string().optional(),
});

export type SetupPostRequest = z.infer<typeof SetupPostRequestSchema>;

// Response
export const SetupPostResponseSchema = z.object({
    user: UserSchema,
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



