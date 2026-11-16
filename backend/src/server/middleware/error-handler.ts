import { ZodError } from 'zod'
import { Request, Response, NextFunction } from 'express';
import { HttpError } from '../../types/errors/http-error.js';

export function errorHandler(error: Error, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof ZodError) {
      return res.status(400).json({
          error: 'Invalid request body.',
          issues: error.issues.map(issue => ({
              path: issue.path.join('.'),
              message: issue.message
          }))
      });
  }

  if (!(error instanceof HttpError)) {
    console.error('Server Error: ', error.message);
    return res.status(500).json({error: 'The request could not be completed'});
  }

  if (error.status === 500) {
    console.error('Request failed:', error.message);
  }

  res.status(error.status).json({
    error: error.status === 500
      ? 'The request could not be completed.'
      : error.message
  });
}