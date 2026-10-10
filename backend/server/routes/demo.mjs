import { Router } from 'express';

const router = Router();

router.post('/demo/step', (req, res) => {
    const error = Error("Not implemented");
    error.status = 501
    throw error
})

export default router