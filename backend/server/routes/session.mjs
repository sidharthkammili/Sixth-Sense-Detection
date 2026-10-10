import { Router } from 'express';
import { authenticate } from '../middleware/auth.mjs';

const router = Router();

router.get('/session', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.post('/setup', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.post('/login', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

// Require authentication middleware on this endpoint because session must exist to log out
router.post('/logout', authenticate, (req, res) => { 
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router