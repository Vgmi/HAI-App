import { z } from 'zod';
import {
  DEVICE_UPSERT_INTERVAL_SECONDS,
  HEARTBEAT_SECONDS,
  ONLINE_WINDOW_SECONDS,
  PRESENCE_SEEN_MAX_UIDS,
  TICK_LOCK_SECONDS,
  TICK_MIN_SECONDS,
  TICK_TIME_BUDGET_MS,
} from '../../src/config';
import type { PresenceSeenStatus } from '../../src/types';
import { isValidEntityId } from './chatValidation';
import { AppError } from './errors';

const SAFE_DEVICE_ID_RE = /^[a-zA-Z0-9_\-]{4,128}$/;

function stripControlChars(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

const heartbeatSchema = z
  .object({
    deviceId: z
      .string()
      .trim()
      .regex(SAFE_DEVICE_ID_RE, 'deviceId must be 4–128 alphanumeric, dash, or underscore characters.'),
    label: z.string().max(120).optional(),
  })
  .strict();

export function validateHeartbeatInput(body: unknown): {
  deviceId: string;
  label: string;
} {
  const parsed = heartbeatSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid presence heartbeat payload.',
      400
    );
  }
  const cleanedLabel = stripControlChars(parsed.data.label ?? '').slice(0, 80);
  return {
    deviceId: parsed.data.deviceId,
    label: cleanedLabel || 'Web browser',
  };
}

export function inferPlatformFromUserAgent(ua: string | undefined): string {
  const s = typeof ua === 'string' ? ua : '';
  if (/iPhone|iPad|iPod/i.test(s)) return 'iOS';
  if (/Android/i.test(s)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(s)) return 'macOS';
  if (/Windows/i.test(s)) return 'Windows';
  if (/Linux|CrOS/i.test(s)) return 'Linux';
  return 'Web';
}

/**
 * Pure write-throttling decision for POST /api/presence/heartbeat:
 * - Writes users.lastActiveAt ONLY if stored value is older than HEARTBEAT_SECONDS.
 * - Upserts devices/{uid}/items/{deviceId} at most once every 10 minutes (DEVICE_UPSERT_INTERVAL_SECONDS).
 * - Otherwise writes nothing.
 */
export function evaluateHeartbeatWrites(params: {
  existingUserLastActiveMs: number | null;
  existingDeviceLastActiveMs: number | null;
  nowMs: number;
}): {
  shouldWriteUser: boolean;
  shouldWriteDevice: boolean;
} {
  const { existingUserLastActiveMs, existingDeviceLastActiveMs, nowMs } = params;
  const userAgeMs =
    existingUserLastActiveMs !== null ? nowMs - existingUserLastActiveMs : Number.POSITIVE_INFINITY;
  const deviceAgeMs =
    existingDeviceLastActiveMs !== null
      ? nowMs - existingDeviceLastActiveMs
      : Number.POSITIVE_INFINITY;

  return {
    shouldWriteUser: userAgeMs >= HEARTBEAT_SECONDS * 1000,
    shouldWriteDevice: deviceAgeMs >= DEVICE_UPSERT_INTERVAL_SECONDS * 1000,
  };
}

const seenBodySchema = z
  .object({
    uids: z
      .array(z.string().trim().min(1).max(128))
      .min(1, 'Provide at least one uid.')
      .max(PRESENCE_SEEN_MAX_UIDS, `At most ${PRESENCE_SEEN_MAX_UIDS} uids per request.`),
  })
  .strict();

export function validateSeenRequest(body: unknown): string[] {
  const parsed = seenBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid presence seen request.',
      400
    );
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const uid of parsed.data.uids) {
    if (!isValidEntityId(uid)) {
      throw new AppError('validation_error', 'Invalid uid in presence request.', 400);
    }
    if (!seen.has(uid)) {
      seen.add(uid);
      unique.push(uid);
    }
  }
  return unique;
}

/**
 * Formats a user's presence string respecting their privacy.lastSeen setting:
 * - 'online' when heartbeat is within ONLINE_WINDOW_SECONDS
 * - 'last seen recently' when within 1 hour
 * - approximate age ('last seen 2h ago', 'last seen 3d ago', 'last seen a while ago')
 * - hidden (label: null) when privacy disallows or user has never been active
 */
export function formatPresenceLabel(params: {
  lastActiveAtMs: number | null;
  allowed: boolean;
  nowMs: number;
}): {
  status: PresenceSeenStatus;
  label: string | null;
} {
  if (!params.allowed || params.lastActiveAtMs === null || !Number.isFinite(params.lastActiveAtMs)) {
    return { status: 'hidden', label: null };
  }

  const ageSec = Math.max(0, Math.floor((params.nowMs - params.lastActiveAtMs) / 1000));
  if (ageSec <= ONLINE_WINDOW_SECONDS) {
    return { status: 'online', label: 'online' };
  }
  if (ageSec < 3600) {
    return { status: 'recent', label: 'last seen recently' };
  }
  if (ageSec < 86400) {
    const hours = Math.max(1, Math.floor(ageSec / 3600));
    return { status: 'approximate', label: `last seen ${hours}h ago` };
  }
  if (ageSec < 7 * 86400) {
    const days = Math.max(1, Math.floor(ageSec / 86400));
    return { status: 'approximate', label: `last seen ${days}d ago` };
  }
  return { status: 'approximate', label: 'last seen a while ago' };
}

/**
 * Pure lock & minimum-interval evaluator for POST /api/tick (tick_state/main).
 */
export function evaluateTickLock(params: {
  existingLockUntilMs: number | null;
  existingLastRunAtMs: number | null;
  nowMs: number;
}):
  | { canRun: true; nextLockUntilMs: number }
  | { canRun: false; reason: 'locked' | 'too_soon' } {
  const { existingLockUntilMs, existingLastRunAtMs, nowMs } = params;

  if (existingLockUntilMs !== null && existingLockUntilMs > nowMs) {
    return { canRun: false, reason: 'locked' };
  }

  if (
    existingLastRunAtMs !== null &&
    nowMs - existingLastRunAtMs < TICK_MIN_SECONDS * 1000
  ) {
    return { canRun: false, reason: 'too_soon' };
  }

  return {
    canRun: true,
    nextLockUntilMs: nowMs + TICK_LOCK_SECONDS * 1000,
  };
}

export function hasTickBudgetRemaining(
  startedAtMs: number,
  nowMs: number,
  budgetMs: number = TICK_TIME_BUDGET_MS
): boolean {
  return nowMs - startedAtMs < budgetMs;
}
