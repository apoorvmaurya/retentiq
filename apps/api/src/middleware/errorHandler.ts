import { Request, Response, NextFunction } from 'express';

/**
 * Global error handler middleware.
 * Returns structured JSON `{ error, code, requestId }`.
 * Never leaks stack traces in production (NODE_ENV check).
 */
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  let statusCode = err.statusCode || err.status || 500;
  if (err.code === 'LIMIT_FILE_SIZE') {
    statusCode = 413;
  } else if (err.name === 'MulterError') {
    statusCode = 400;
  }

  const requestId = (req as any).requestId || 'unknown';
  const startTime = (req as any).startTime || Date.now();
  const duration_ms = Date.now() - startTime;
  const isProd = process.env.NODE_ENV === 'production';

  const payload: Record<string, any> = {
    error:
      statusCode >= 500 && isProd
        ? 'Internal Server Error'
        : err.message || 'Internal Server Error',
    code: err.code || 'INTERNAL_ERROR',
    requestId,
  };

  if (!isProd && err.stack) {
    payload.stack = err.stack;
  }

  // Structured JSON logging to stdout
  const logObj = {
    level: statusCode >= 500 ? 'error' : 'warn',
    requestId,
    method: req.method,
    path: req.path,
    status: statusCode,
    duration_ms,
    error: err.message || 'Internal Server Error',
  };

  console.log(JSON.stringify(logObj));

  res.status(statusCode).json(payload);
}
