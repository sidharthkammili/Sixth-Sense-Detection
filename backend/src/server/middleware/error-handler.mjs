export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (err instanceof ZodError) {
      return res.status(400).json({
          error: 'Invalid request body.',
          issues: err.issues.map(issue => ({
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