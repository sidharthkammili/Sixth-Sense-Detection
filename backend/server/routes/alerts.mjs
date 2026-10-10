import { Router } from 'express';

const router = Router();

router.patch('/alerts/:id', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router