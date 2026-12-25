import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface LoggedRequest extends Request {
  requestId?: string;
  uid?: string;
}

/**
 * Structured minimal request logger.
 * Logs ONLY requestId, method, route, uid, status, and durationMs.
 * Never logs request bodies, headers, tokens, keys, or persona text.
 */
export function requestLogger(req: LoggedRequest, res: Response, next: NextFunction): void {
  const requestId = crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const route = req.baseUrl ? `${req.baseUrl}${req.path}` : req.path;
    const entry = {
      requestId,
      method: req.method,
      route,
      uid: req.uid ?? null,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    };
    console.info(JSON.stringify(entry));
  });

  next();
}
