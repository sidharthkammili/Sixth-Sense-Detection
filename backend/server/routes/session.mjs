import { Router } from 'express';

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

router.get('/logout', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router