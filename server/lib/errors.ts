import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

interface HttpBodyError {
  status?: number;
  type?: string;
}

/**
 * Single final Express error handler.
 * Never returns stack traces, keys, secrets, or internal paths.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({
      ok: false,
      code: err.code,
      message: err.message,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      ok: false,
      code: 'validation_error',
      message: err.issues[0]?.message || 'Request validation failed.',
    });
    return;
  }

  const bodyErr = err as HttpBodyError | null;
  if (bodyErr && bodyErr.type === 'entity.too.large') {
    res.status(413).json({
      ok: false,
      code: 'payload_too_large',
      message: 'Request body exceeds the 100 KB limit.',
    });
    return;
  }

  if (err instanceof SyntaxError && bodyErr?.status === 400) {
    res.status(400).json({
      ok: false,
      code: 'invalid_json',
      message: 'Malformed JSON request body.',
    });
    return;
  }

  const grpcCode =
    err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined;
  const errName = err instanceof Error ? err.name : typeof err;

  if (grpcCode === 8 || grpcCode === 'resource-exhausted') {
    res.status(503).json({
      ok: false,
      code: 'quota_exceeded',
      message: 'Database quota temporarily exceeded. Please try again later.',
    });
    return;
  }

  console.error(
    JSON.stringify({
      event: 'unhandled_api_error',
      errorName: errName,
      grpcCode: typeof grpcCode === 'number' || typeof grpcCode === 'string' ? grpcCode : null,
    })
  );

  res.status(500).json({
    ok: false,
    code: 'ERR_SYNC_503',
    message: 'Unexpected server error.',
  });
}
