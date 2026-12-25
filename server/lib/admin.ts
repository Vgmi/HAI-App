import { randomBytes } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { ADMIN_UIDS } from '../../src/config';
import type { AuditLogDoc, FirestoreTimestamp } from '../../src/types';
import type { AuthenticatedRequest } from './auth';
import { AppError } from './errors';
import { db } from './firebaseAdmin';

/**
 * Parses comma-separated ADMIN_UIDS from server environment secrets
 * combined with any compile-time ADMIN_UIDS entries in src/config.ts.
 */
export function parseAdminUids(
  env: Record<string, string | undefined> = process.env
): Set<string> {
  const out = new Set<string>();
  for (const uid of ADMIN_UIDS) {
    const trimmed = uid.trim();
    if (trimmed) out.add(trimmed);
  }
  const raw = env.ADMIN_UIDS;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.add(trimmed);
    }
  }
  return out;
}

/**
 * Task 22: Server-side admin check reading ADMIN_UIDS from the Secrets panel.
 * Never exposes the admin list to clients.
 */
export function isAdmin(
  uid: string | undefined | null,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!uid || typeof uid !== 'string') return false;
  const trimmed = uid.trim();
  if (!trimmed) return false;
  return parseAdminUids(env).has(trimmed);
}

/**
 * Express middleware requiring an authenticated user whose UID is in ADMIN_UIDS.
 */
export function requireAdmin(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  if (!req.uid || !isAdmin(req.uid)) {
    next(new AppError('forbidden', 'Admin privileges are required.', 403));
    return;
  }
  next();
}

/**
 * Writes an immutable admin moderation entry to server-only `audit_log/{id}`.
 * Records: who, what, target, time (and optional non-sensitive meta).
 */
export async function writeAuditLog(params: {
  who: string;
  what: string;
  target: string;
  meta?: Record<string, unknown>;
  nowMs?: number;
}): Promise<string> {
  const id = `alog_${randomBytes(8).toString('hex')}`;
  const nowTs = Timestamp.fromMillis(params.nowMs ?? Date.now()) as unknown as FirestoreTimestamp;
  const entry: AuditLogDoc = {
    who: params.who,
    what: params.what,
    target: params.target,
    time: nowTs,
    ...(params.meta ? { meta: params.meta } : {}),
  };
  await db.collection('audit_log').doc(id).set(entry);
  return id;
}
