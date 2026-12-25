import type { NextFunction, Response } from 'express';
import type { SessionData, UserDoc } from '../../src/types';
import { constantTimeSecretEquals } from '../crypto';
import { AppError } from './errors';
import { adminAuth, db } from './firebaseAdmin';
import type { LoggedRequest } from './log';

export interface AuthenticatedRequest extends LoggedRequest {
  uid?: string;
  user?: SessionData;
  tickCaller?: 'secret' | 'user';
}

export interface UserAuthState {
  banned: boolean;
  deleted: boolean;
  tokensRevokedAtMs: number | null;
}

export interface AuthDeps {
  verifyIdToken?: (token: string) => Promise<{
    uid: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    auth_time?: number;
    iat?: number;
  }>;
  isUserBanned?: (uid: string) => Promise<boolean>;
  loadUserAuthState?: (uid: string) => Promise<UserAuthState>;
}

async function defaultLoadUserAuthState(uid: string): Promise<UserAuthState> {
  try {
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) {
      return { banned: false, deleted: false, tokensRevokedAtMs: null };
    }
    const data = snap.data() as (Partial<UserDoc> & { tokensRevokedAtMs?: unknown }) | undefined;
    const revokedMs =
      typeof data?.tokensRevokedAtMs === 'number' && Number.isFinite(data.tokensRevokedAtMs)
        ? data.tokensRevokedAtMs
        : null;
    return {
      banned: Boolean(data?.banned === true || data?.status === 'banned'),
      deleted: data?.status === 'deleted',
      tokensRevokedAtMs: revokedMs,
    };
  } catch {
    // Do not lock out users on transient Firestore read glitches; auth still enforces verified token
    return { banned: false, deleted: false, tokensRevokedAtMs: null };
  }
}

/**
 * Factory for requireAuth middleware so tests can verify token + banned/revoked/deleted checks cleanly.
 */
export function createRequireAuth(deps: AuthDeps = {}) {
  // Use verifyIdToken(token) without checkRevoked=true so verification uses public keys locally
  // and never fails on environments without roles/firebaseauth.viewer IAM permission.
  // Session revocation (sign-out-all, bans, deletions) is enforced via users/{uid} below.
  const verifyToken =
    deps.verifyIdToken ?? ((token: string) => adminAuth.verifyIdToken(token));

  const loadAuthState =
    deps.loadUserAuthState ??
    (deps.isUserBanned
      ? async (uid: string): Promise<UserAuthState> => ({
          banned: await deps.isUserBanned!(uid),
          deleted: false,
          tokensRevokedAtMs: null,
        })
      : defaultLoadUserAuthState);

  return async function requireAuthMiddleware(
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new AppError('unauthenticated', 'Missing Authorization Bearer token.', 401));
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new AppError('unauthenticated', 'Missing Firebase ID token.', 401));
      return;
    }

    let decoded: {
      uid: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
      auth_time?: number;
      iat?: number;
    };
    try {
      decoded = await verifyToken(token);
    } catch {
      next(new AppError('unauthenticated', 'Invalid or expired Firebase ID token.', 401));
      return;
    }

    if (!decoded.email_verified) {
      next(new AppError('unauthenticated', 'A verified Google account email is required.', 401));
      return;
    }

    const authState = await loadAuthState(decoded.uid);

    // Task 22: Banned users immediately receive 'account_suspended' on every request
    if (authState.banned) {
      next(new AppError('account_suspended', 'This account has been suspended.', 403));
      return;
    }

    // Task 23: Finalized deleted accounts cannot access protected routes
    if (authState.deleted) {
      next(new AppError('account_deleted', 'This account has been deleted.', 403));
      return;
    }

    // Enforce sign-out-all revocation recorded in Firestore
    if (authState.tokensRevokedAtMs !== null) {
      const tokenIssuedSec =
        typeof decoded.auth_time === 'number'
          ? decoded.auth_time
          : typeof decoded.iat === 'number'
            ? decoded.iat
            : null;
      if (tokenIssuedSec !== null && tokenIssuedSec * 1000 < authState.tokensRevokedAtMs - 1000) {
        next(
          new AppError(
            'unauthenticated',
            'Your session was signed out. Please sign in again.',
            401
          )
        );
        return;
      }
    }

    req.uid = decoded.uid;
    req.user = {
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : null,
      picture: typeof decoded.picture === 'string' ? decoded.picture : null,
    };
    next();
  };
}

/**
 * Reads Authorization: Bearer <Firebase ID token>, verifies it with Firebase Admin Auth,
 * enforces Task 22 users.banned ('account_suspended'), Task 23 users.status === 'deleted',
 * and Firestore-backed token revocation, then attaches req.uid and req.user.
 */
export const requireAuth = createRequireAuth();

export function requireTickSecret(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  const expected = process.env.TICK_SECRET;
  const provided = req.header('x-tick-secret');
  if (!expected || expected.startsWith('CHANGE_ME_')) {
    next(
      new AppError(
        'ERR_SYNC_503',
        'TICK_SECRET is not configured in Settings > Secrets.',
        503
      )
    );
    return;
  }
  if (!constantTimeSecretEquals(provided, expected)) {
    next(new AppError('unauthenticated', 'Invalid tick secret.', 401));
    return;
  }
  req.tickCaller = 'secret';
  next();
}

/**
 * Task 18: POST /api/tick is callable either by an outside caller providing
 * header x-tick-secret == TICK_SECRET OR by a signed-in verified user (lazy tick).
 */
export async function requireAuthOrTickSecret(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const providedSecret = req.header('x-tick-secret');
  if (typeof providedSecret === 'string' && providedSecret.length > 0) {
    requireTickSecret(req, res, next);
    return;
  }

  await requireAuth(req, res, (err?: unknown) => {
    if (err) {
      next(err);
      return;
    }
    req.tickCaller = 'user';
    next();
  });
}
