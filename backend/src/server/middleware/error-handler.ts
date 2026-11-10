import { ZodError } from 'zod'
import { Request, Response, NextFunction } from 'express';
import { HttpError } from '../../types/errors/http-error.js';

export function errorHandler(error: ZodError | HttpError, req: Request, res: Response, next: NextFunction) {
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

  const status =
    error.status ||
    (error instanceof URIError ||
     error instanceof SyntaxError ? 400 : 500);

  if (status === 500) {
    console.error('Request failed:', error.message);
  }

  res.status(status).json({
    error: status === 500
      ? 'The request could not be completed.'
      : error.message
  });
}