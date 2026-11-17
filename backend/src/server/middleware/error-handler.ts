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

  // Express's parser and the remaining .mjs validators attach status to
  // ordinary Errors. Preserve valid HTTP statuses without exposing 500 details.
  const suppliedStatus = error instanceof HttpError
    ? error.status : (error as Error & { status?: unknown }).status;
  const status = typeof suppliedStatus === 'number' && Number.isInteger(suppliedStatus)
    && suppliedStatus >= 400 && suppliedStatus <= 599 ? suppliedStatus : 500;

  if (status === 500) {
    console.error('Request failed:', error.message);
  }

  res.status(status).json({
    error: status === 500
      ? 'The request could not be completed.'
      : error.message
  });
}
