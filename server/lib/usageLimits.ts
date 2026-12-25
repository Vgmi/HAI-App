import { z } from 'zod';
import {
  AI_USAGE_DEFAULT_DAYS,
  AI_USAGE_MAX_DAYS,
  PLATFORM_TOTAL_DAILY_TOKENS,
  PLATFORM_USER_DAILY_TOKENS,
  USAGE_SUMMARY_CACHE_MS,
  USAGE_SUMMARY_MAX_DAYS,
  WARN_AT_PERCENT,
  WARN_AT_PERCENT_MAX,
  WARN_AT_PERCENT_MIN,
} from '../../src/config';
import type {
  AiPrivateDoc,
  AiPrivateHealthStatus,
  AiUsageDoc,
  UserMonthlyStatsDoc,
  UserPlan,
} from '../../src/types';
import { getPlanLimits } from './aiValidation';
import { AppError } from './errors';

export const DEFAULT_TIME_ZONE = 'UTC';

/**
 * Validates and normalizes an IANA time zone string (e.g. 'America/Los_Angeles', 'Europe/Berlin').
 * Falls back safely to 'UTC' when absent or unrecognized.
 */
export function normalizeTimeZone(raw?: string | null): string {
  if (typeof raw !== 'string') return DEFAULT_TIME_ZONE;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return DEFAULT_TIME_ZONE;
  try {
    // Intl.DateTimeFormat throws RangeError for invalid IANA names
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getZonedParts(ms: number, tz: string): ZonedParts {
  const safeTz = normalizeTimeZone(tz);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(ms));
  const lookup = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value ?? '0';
    return Number.parseInt(found, 10) || 0;
  };
  let hour = lookup('hour');
  if (hour === 24) hour = 0;
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour,
    minute: lookup('minute'),
    second: lookup('second'),
  };
}

/**
 * Formats epoch ms as 'YYYYMMDD' in the owner's time zone.
 */
export function formatDateKeyInTz(nowMs: number, tz?: string | null): string {
  const p = getZonedParts(nowMs, normalizeTimeZone(tz));
  return `${p.year}${String(p.month).padStart(2, '0')}${String(p.day).padStart(2, '0')}`;
}

/**
 * Formats epoch ms as 'YYYY-MM-DD' in the owner's time zone (for display / legacy doc read fallback).
 */
export function formatIsoDateInTz(nowMs: number, tz?: string | null): string {
  const p = getZonedParts(nowMs, normalizeTimeZone(tz));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Formats epoch ms as 'YYYYMM' in the owner's time zone (for monthly stats caching).
 */
export function formatMonthKeyInTz(nowMs: number, tz?: string | null): string {
  const p = getZonedParts(nowMs, normalizeTimeZone(tz));
  return `${p.year}${String(p.month).padStart(2, '0')}`;
}

/**
 * Canonical Task 17 ai_usage document ID: `{aiId}_{yyyymmdd}` in the owner's timezone.
 */
export function buildAiUsageDocId(aiId: string, nowMs: number, tz?: string | null): string {
  return `${aiId}_${formatDateKeyInTz(nowMs, tz)}`;
}

/**
 * Legacy pre-Task-17 hyphenated ai_usage document ID (`{aiId}_{yyyy-mm-dd}`) used ONLY for
 * backwards-compatible read fallback so existing usage counts are preserved across migration.
 */
export function buildLegacyAiUsageDocId(aiId: string, nowMs: number, tz?: string | null): string {
  return `${aiId}_${formatIsoDateInTz(nowMs, tz)}`;
}

/**
 * Converts a target wall-clock date/time in `tz` into UTC epoch ms via iterative offset refinement
 * (handles DST transitions accurately without external timezone libraries).
 */
function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  tz: string
): number {
  const safeTz = normalizeTimeZone(tz);
  const desiredUtcWall = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  let guess = desiredUtcWall;
  for (let i = 0; i < 4; i++) {
    const actual = getZonedParts(guess, safeTz);
    const actualUtcWall = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
      0
    );
    const diff = desiredUtcWall - actualUtcWall;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/**
 * Returns the exact epoch milliseconds of the next local midnight (00:00:00) in the owner's time zone.
 */
export function nextMidnightInTzMs(nowMs: number, tz?: string | null): number {
  const safeTz = normalizeTimeZone(tz);
  const p = getZonedParts(nowMs, safeTz);
  // Advance calendar date by 1 day using UTC date arithmetic to handle month/year rollovers cleanly
  const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + 1, 0, 0, 0, 0));
  const candidate = zonedWallClockToUtcMs(
    nextCal.getUTCFullYear(),
    nextCal.getUTCMonth() + 1,
    nextCal.getUTCDate(),
    0,
    0,
    0,
    safeTz
  );
  if (candidate <= nowMs) {
    // Guard against unusual DST gap at midnight
    return candidate + 60 * 60 * 1000;
  }
  return candidate;
}

/**
 * Formats epoch ms as 24-hour 'HH:MM' in the specified time zone.
 */
export function formatTimeInTzHHMM(ms: number, tz?: string | null): string {
  const p = getZonedParts(ms, normalizeTimeZone(tz));
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/**
 * Formats a human-readable reset countdown including clock time in the owner's timezone,
 * e.g. 'in 3h 20m (00:00)' or 'in 45m (00:00)'.
 */
export function formatResetCountdownWithClock(
  resetsAtMs: number,
  nowMs: number,
  tz?: string | null
): string {
  const diffMs = Math.max(0, resetsAtMs - nowMs);
  const totalMins = Math.ceil(diffMs / 60_000);
  const clock = formatTimeInTzHHMM(resetsAtMs, tz);
  if (totalMins <= 1) return `in <1m (${clock})`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours <= 0) return `in ${mins}m (${clock})`;
  if (mins === 0) return `in ${hours}h (${clock})`;
  return `in ${hours}h ${mins}m (${clock})`;
}

/**
 * Builds the list of YYYYMMDD date keys from day 1 of the current month up to today
 * in the owner's timezone (always at most USAGE_SUMMARY_MAX_DAYS = 31).
 */
export function buildMonthDateKeysInTz(nowMs: number, tz?: string | null): string[] {
  const safeTz = normalizeTimeZone(tz);
  const p = getZonedParts(nowMs, safeTz);
  const maxDay = Math.min(p.day, USAGE_SUMMARY_MAX_DAYS);
  const monthPrefix = `${p.year}${String(p.month).padStart(2, '0')}`;
  const keys: string[] = [];
  for (let d = 1; d <= maxDay; d++) {
    keys.push(`${monthPrefix}${String(d).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Builds the last `days` usage buckets in the owner's timezone (for GET /api/ais/:id/usage?days=7).
 */
export function buildUsageDayRangeInTz(
  days: number,
  nowMs: number,
  tz?: string | null
): Array<{ dateKey: string; isoDate: string; label: string }> {
  const safeTz = normalizeTimeZone(tz);
  const clamped = Math.max(
    1,
    Math.min(AI_USAGE_MAX_DAYS, Math.floor(days || AI_USAGE_DEFAULT_DAYS))
  );
  const p = getZonedParts(nowMs, safeTz);
  const out: Array<{ dateKey: string; isoDate: string; label: string }> = [];

  for (let i = clamped - 1; i >= 0; i--) {
    const cal = new Date(Date.UTC(p.year, p.month - 1, p.day - i, 12, 0, 0, 0));
    const y = cal.getUTCFullYear();
    const m = String(cal.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cal.getUTCDate()).padStart(2, '0');
    const isoDate = `${y}-${m}-${d}`;
    const dateKey = `${y}${m}${d}`;
    const label = cal.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    out.push({ dateKey, isoDate, label });
  }
  return out;
}

/**
 * Checks whether a cached users/{uid}/stats/month_yyyymm document is still fresh (< 10 minutes).
 */
export function isMonthlyStatsCacheFresh(
  cached: Pick<UserMonthlyStatsDoc, 'month' | 'computedAtMs'> | null | undefined,
  expectedMonth: string,
  nowMs: number
): boolean {
  if (!cached) return false;
  if (cached.month !== expectedMonth) return false;
  if (typeof cached.computedAtMs !== 'number' || !Number.isFinite(cached.computedAtMs)) return false;
  return nowMs >= cached.computedAtMs && nowMs - cached.computedAtMs < USAGE_SUMMARY_CACHE_MS;
}

/* ============================================================================
 * Runtime Status Computation ('ok' | 'limit' | 'error')
 * ============================================================================ */

function timestampToMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof val === 'object') {
    if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  return null;
}

export function computeAiRuntimeStateInTz(
  aiPrivate: Pick<AiPrivateDoc, 'dailyLimit' | 'status' | 'error' | 'resetsAt'>,
  todayUsage: Pick<AiUsageDoc, 'messages'> | null | undefined,
  nowMs: number,
  ownerTz?: string | null
): {
  status: AiPrivateHealthStatus;
  error: string | null;
  usedToday: number;
  resets: string;
  resetsAtMs: number;
  resetsAtIso: string;
} {
  const safeTz = normalizeTimeZone(ownerTz);
  const usedToday = Math.max(0, Number(todayUsage?.messages ?? 0) || 0);
  const nextMidnightMs = nextMidnightInTzMs(nowMs, safeTz);
  const storedResetMs = timestampToMs(aiPrivate.resetsAt);
  const effectiveResetMs =
    aiPrivate.status === 'limit' && storedResetMs && storedResetMs > nowMs
      ? storedResetMs
      : nextMidnightMs;
  const resets = formatResetCountdownWithClock(effectiveResetMs, nowMs, safeTz);
  const resetsAtIso = new Date(effectiveResetMs).toISOString();

  if (aiPrivate.status === 'error' || Boolean(aiPrivate.error)) {
    return {
      status: 'error',
      error: aiPrivate.error || 'Provider key or connection needs attention.',
      usedToday,
      resets,
      resetsAtMs: effectiveResetMs,
      resetsAtIso,
    };
  }

  const dailyLimitReached = usedToday >= Math.max(1, aiPrivate.dailyLimit);
  const activePlatformPause =
    aiPrivate.status === 'limit' && storedResetMs !== null && storedResetMs > nowMs;

  if (dailyLimitReached || activePlatformPause) {
    return {
      status: 'limit',
      error: null,
      usedToday,
      resets,
      resetsAtMs: effectiveResetMs,
      resetsAtIso,
    };
  }

  return {
    status: 'ok',
    error: null,
    usedToday,
    resets,
    resetsAtMs: effectiveResetMs,
    resetsAtIso,
  };
}

/* ============================================================================
 * Owner-Only Notice Threshold Builders (written to notices/{ownerUid}/items)
 * Deterministic doc IDs guarantee at most ONE warning & ONE limit notice/day.
 * ============================================================================ */

export interface OwnerNoticeDraft {
  id: string;
  kind: 'limit_warning' | 'daily_limit_reached' | 'platform_limit';
  tone: 'warn' | 'danger';
  title: string;
  body: string;
  action: 'see-plans' | 'raise-limit' | 'fix-key' | null;
  aiId: string;
  chatId: string | null;
}

export function evaluateUsageNoticesForDay(params: {
  aiId: string;
  aiName: string;
  chatId?: string | null;
  dateKey: string;
  usedAfter: number;
  dailyLimit: number;
  warnAtPercent?: number | null;
  resetsAtMs: number;
  nowMs: number;
  ownerTz?: string | null;
}): OwnerNoticeDraft[] {
  const safeLimit = Math.max(1, Math.floor(params.dailyLimit));
  const safeWarnPct = Math.max(
    WARN_AT_PERCENT_MIN,
    Math.min(WARN_AT_PERCENT_MAX, Math.floor(params.warnAtPercent ?? WARN_AT_PERCENT))
  );
  const used = Math.max(0, Math.floor(params.usedAfter));
  const resetLabel = formatResetCountdownWithClock(params.resetsAtMs, params.nowMs, params.ownerTz);
  const notices: OwnerNoticeDraft[] = [];

  if (used >= safeLimit) {
    notices.push({
      id: `limit_${params.aiId}_${params.dateKey}`,
      kind: 'daily_limit_reached',
      tone: 'warn',
      title: 'Daily limit reached',
      body: `${params.aiName} used all ${safeLimit} messages for today. It will answer again ${resetLabel}.`,
      action: 'see-plans',
      aiId: params.aiId,
      chatId: params.chatId ?? null,
    });
    return notices;
  }

  const warnThreshold = Math.max(1, Math.ceil((safeLimit * safeWarnPct) / 100));
  if (used >= warnThreshold) {
    const pct = Math.min(99, Math.round((used / safeLimit) * 100));
    notices.push({
      id: `warn_${params.aiId}_${params.dateKey}`,
      kind: 'limit_warning',
      tone: 'warn',
      title: `${params.aiName} is near today’s limit`,
      body: `${params.aiName} used ${used} of ${safeLimit} messages (${pct}%) for today. Resets ${resetLabel}.`,
      action: 'raise-limit',
      aiId: params.aiId,
      chatId: params.chatId ?? null,
    });
  }

  return notices;
}

export function buildPlatformLimitNotice(params: {
  aiId: string;
  aiName: string;
  chatId?: string | null;
  dateKey: string;
  resetsAtMs: number;
  nowMs: number;
  ownerTz?: string | null;
}): OwnerNoticeDraft {
  const resetLabel = formatResetCountdownWithClock(params.resetsAtMs, params.nowMs, params.ownerTz);
  return {
    id: `platform_${params.aiId}_${params.dateKey}`,
    kind: 'platform_limit',
    tone: 'warn',
    title: 'HAI AIs are paused for today',
    body: `${params.aiName} is paused for today because HAI’s daily platform quota was reached. It will answer again ${resetLabel}.`,
    action: 'see-plans',
    aiId: params.aiId,
    chatId: params.chatId ?? null,
  };
}

/* ============================================================================
 * Platform Quota Guard for provider 'hai'
 * ============================================================================ */

export function buildPlatformUsageDocIds(
  ownerUid: string,
  nowMs: number
): {
  dateKey: string;
  globalDocId: string;
  userDocId: string;
} {
  // Platform-wide quota resets at UTC midnight so all users share one consistent daily bucket
  const dateKey = formatDateKeyInTz(nowMs, 'UTC');
  return {
    dateKey,
    globalDocId: dateKey,
    userDocId: `${dateKey}_${ownerUid}`,
  };
}

export function checkPlatformTokenQuota(params: {
  globalTokensToday: number;
  userTokensToday: number;
  totalCap?: number;
  userCap?: number;
}): { allowed: boolean; reason?: 'platform_total_limit' | 'platform_user_limit' } {
  const totalCap = params.totalCap ?? PLATFORM_TOTAL_DAILY_TOKENS;
  const userCap = params.userCap ?? PLATFORM_USER_DAILY_TOKENS;
  if (params.globalTokensToday >= totalCap) {
    return { allowed: false, reason: 'platform_total_limit' };
  }
  if (params.userTokensToday >= userCap) {
    return { allowed: false, reason: 'platform_user_limit' };
  }
  return { allowed: true };
}

/* ============================================================================
 * Validation for POST /api/ais/:id/limits { dailyLimit, warnAtPercent }
 * ============================================================================ */

const updateAiLimitsBodySchema = z
  .object({
    dailyLimit: z.number().finite().int().min(1),
    warnAtPercent: z
      .number()
      .finite()
      .int()
      .min(WARN_AT_PERCENT_MIN)
      .max(WARN_AT_PERCENT_MAX)
      .optional(),
  })
  .strict();

export function validateUpdateAiLimitsInput(
  body: unknown,
  plan: UserPlan
): { dailyLimit: number; warnAtPercent?: number } {
  const parsed = updateAiLimitsBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid AI limits payload.',
      400
    );
  }
  const maxPerDay = getPlanLimits(plan).messagesPerDay;
  if (parsed.data.dailyLimit > maxPerDay) {
    throw new AppError(
      'plan_limit',
      `Your ${plan} plan allows at most ${maxPerDay} messages per day per AI.`,
      403
    );
  }
  return {
    dailyLimit: parsed.data.dailyLimit,
    ...(parsed.data.warnAtPercent !== undefined
      ? { warnAtPercent: parsed.data.warnAtPercent }
      : {}),
  };
}
