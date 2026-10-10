import { Router } from 'express';

const router = Router();

router.get('/dashboard', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.get('/floor-plan', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.post('/floor-plan', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router