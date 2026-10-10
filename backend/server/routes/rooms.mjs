import { Router } from 'express';

const router = Router();

router.get('/rooms', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.post('/rooms', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.patch('/rooms:id', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router