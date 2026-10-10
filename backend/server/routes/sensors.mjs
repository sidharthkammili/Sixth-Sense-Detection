import { Router } from 'express';

const router = Router();

router.post('/sensors', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

router.patch('/sensors/:id', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router