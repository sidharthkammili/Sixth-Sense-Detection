// Used to modify Express's types for use with our middleware

import type { Request } from 'express'
import type { User, Cluster } from '@ssd/contracts'

declare global {
    namespace Express {
        interface Request {
            user: User | null;
            csrf: string | null;
            cluster: Cluster | null;
        }
    }
}