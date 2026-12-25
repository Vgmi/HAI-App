import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLANS,
  PLATFORM_TOTAL_DAILY_TOKENS,
  PLATFORM_USER_DAILY_TOKENS,
  USAGE_SUMMARY_CACHE_MS,
  USAGE_SUMMARY_MAX_DAYS,
} from '../../src/config';
import {
  buildAiUsageDocId,
  buildMonthDateKeysInTz,
  buildPlatformLimitNotice,
  buildPlatformUsageDocIds,
  checkPlatformTokenQuota,
  computeAiRuntimeStateInTz,
  evaluateUsageNoticesForDay,
  formatDateKeyInTz,
  formatMonthKeyInTz,
  formatResetCountdownWithClock,
  isMonthlyStatsCacheFresh,
  nextMidnightInTzMs,
  normalizeTimeZone,
  validateUpdateAiLimitsInput,
} from './usageLimits';

test('normalizeTimeZone accepts valid IANA zones and falls back to UTC on invalid input', () => {
  assert.equal(normalizeTimeZone('America/Los_Angeles'), 'America/Los_Angeles');
  assert.equal(normalizeTimeZone('Europe/Berlin'), 'Europe/Berlin');
  assert.equal(normalizeTimeZone('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(normalizeTimeZone('Not/A_Zone'), 'UTC');
  assert.equal(normalizeTimeZone(''), 'UTC');
  assert.equal(normalizeTimeZone(null), 'UTC');
});

test('ai_usage date keys respect the owner timezone midnight boundary', () => {
  // 2026-06-15T23:30:00Z is already 2026-06-16 01:30 in Europe/Berlin (UTC+2)
  // and still 2026-06-15 16:30 in America/Los_Angeles (UTC-7).
  const ts = Date.parse('2026-06-15T23:30:00Z');
  assert.equal(formatDateKeyInTz(ts, 'UTC'), '20260615');
  assert.equal(formatDateKeyInTz(ts, 'Europe/Berlin'), '20260616');
  assert.equal(formatDateKeyInTz(ts, 'America/Los_Angeles'), '20260615');
  assert.equal(buildAiUsageDocId('ai_orbit', ts, 'Europe/Berlin'), 'ai_orbit_20260616');
  assert.equal(formatMonthKeyInTz(ts, 'Europe/Berlin'), '202606');
});

test('nextMidnightInTzMs computes exact next local midnight and countdown string', () => {
  // 2026-06-15 20:40:00 UTC -> 3h 20m until 2026-06-16 00:00:00 UTC
  const nowMs = Date.parse('2026-06-15T20:40:00Z');
  const midnightMs = nextMidnightInTzMs(nowMs, 'UTC');
  assert.equal(midnightMs, Date.parse('2026-06-16T00:00:00Z'));
  assert.equal(formatResetCountdownWithClock(midnightMs, nowMs, 'UTC'), 'in 3h 20m (00:00)');

  // In Europe/Berlin (UTC+2), 2026-06-15T20:40:00Z is 22:40 local -> 1h 20m until local 00:00
  const berlinMidnight = nextMidnightInTzMs(nowMs, 'Europe/Berlin');
  assert.equal(berlinMidnight, Date.parse('2026-06-15T22:00:00Z'));
  assert.equal(
    formatResetCountdownWithClock(berlinMidnight, nowMs, 'Europe/Berlin'),
    'in 1h 20m (00:00)'
  );
});

test('computeAiRuntimeStateInTz transitions between ok, limit, and error and resets after midnight', () => {
  const nowMs = Date.parse('2026-06-16T00:05:00Z');
  const yesterdayMidnight = Date.parse('2026-06-16T00:00:00Z');

  // Yesterday's limit expired at midnight; today's usage is 0 -> status is 'ok'
  const afterReset = computeAiRuntimeStateInTz(
    { dailyLimit: 50, status: 'limit', error: null, resetsAt: yesterdayMidnight as unknown as never },
    { messages: 0 },
    nowMs,
    'UTC'
  );
  assert.equal(afterReset.status, 'ok');
  assert.equal(afterReset.usedToday, 0);

  // Active usage at dailyLimit -> 'limit' with resetsAt = next midnight
  const atLimit = computeAiRuntimeStateInTz(
    { dailyLimit: 50, status: 'ok', error: null, resetsAt: null },
    { messages: 50 },
    nowMs,
    'UTC'
  );
  assert.equal(atLimit.status, 'limit');
  assert.equal(atLimit.resetsAtMs, Date.parse('2026-06-17T00:00:00Z'));

  // Active error always yields 'error'
  const errState = computeAiRuntimeStateInTz(
    { dailyLimit: 50, status: 'error', error: 'API key was rejected', resetsAt: null },
    { messages: 5 },
    nowMs,
    'UTC'
  );
  assert.equal(errState.status, 'error');
  assert.equal(errState.error, 'API key was rejected');
});

test('evaluateUsageNoticesForDay emits one warning at warnAtPercent and one Daily limit reached notice at limit', () => {
  const nowMs = Date.parse('2026-06-15T14:40:00Z');
  const resetsAtMs = Date.parse('2026-06-15T18:00:00Z');

  // Below custom 70% threshold (139 / 200) -> no notices
  const below = evaluateUsageNoticesForDay({
    aiId: 'ai_orbit',
    aiName: 'Orbit',
    chatId: 'chat_1',
    dateKey: '20260615',
    usedAfter: 139,
    dailyLimit: 200,
    warnAtPercent: 70,
    resetsAtMs,
    nowMs,
    ownerTz: 'UTC',
  });
  assert.equal(below.length, 0);

  // At custom 70% threshold (140 / 200) -> one deterministic warning notice
  const warned = evaluateUsageNoticesForDay({
    aiId: 'ai_orbit',
    aiName: 'Orbit',
    chatId: 'chat_1',
    dateKey: '20260615',
    usedAfter: 140,
    dailyLimit: 200,
    warnAtPercent: 70,
    resetsAtMs,
    nowMs,
    ownerTz: 'UTC',
  });
  assert.equal(warned.length, 1);
  assert.equal(warned[0].id, 'warn_ai_orbit_20260615');
  assert.equal(warned[0].kind, 'limit_warning');
  assert.equal(warned[0].action, 'raise-limit');

  // At daily limit (200 / 200) -> one deterministic 'Daily limit reached' notice with 'See plans'
  const limited = evaluateUsageNoticesForDay({
    aiId: 'ai_orbit',
    aiName: 'Orbit',
    chatId: 'chat_1',
    dateKey: '20260615',
    usedAfter: 200,
    dailyLimit: 200,
    warnAtPercent: 70,
    resetsAtMs,
    nowMs,
    ownerTz: 'UTC',
  });
  assert.equal(limited.length, 1);
  assert.equal(limited[0].id, 'limit_ai_orbit_20260615');
  assert.equal(limited[0].kind, 'daily_limit_reached');
  assert.equal(limited[0].title, 'Daily limit reached');
  assert.equal(
    limited[0].body,
    'Orbit used all 200 messages for today. It will answer again in 3h 20m (18:00).'
  );
  assert.equal(limited[0].action, 'see-plans');
});

test('buildPlatformLimitNotice & checkPlatformTokenQuota enforce daily platform caps', () => {
  const nowMs = Date.parse('2026-06-15T20:00:00Z');
  const ids = buildPlatformUsageDocIds('uid_maya', nowMs);
  assert.equal(ids.globalDocId, '20260615');
  assert.equal(ids.userDocId, '20260615_uid_maya');

  assert.deepEqual(
    checkPlatformTokenQuota({
      globalTokensToday: PLATFORM_TOTAL_DAILY_TOKENS - 1,
      userTokensToday: PLATFORM_USER_DAILY_TOKENS - 1,
    }),
    { allowed: true }
  );

  assert.deepEqual(
    checkPlatformTokenQuota({
      globalTokensToday: 1000,
      userTokensToday: PLATFORM_USER_DAILY_TOKENS,
    }),
    { allowed: false, reason: 'platform_user_limit' }
  );

  assert.deepEqual(
    checkPlatformTokenQuota({
      globalTokensToday: PLATFORM_TOTAL_DAILY_TOKENS,
      userTokensToday: 100,
    }),
    { allowed: false, reason: 'platform_total_limit' }
  );

  const notice = buildPlatformLimitNotice({
    aiId: 'ai_orbit',
    aiName: 'Orbit',
    chatId: 'chat_1',
    dateKey: '20260615',
    resetsAtMs: Date.parse('2026-06-16T00:00:00Z'),
    nowMs,
    ownerTz: 'UTC',
  });
  assert.equal(notice.id, 'platform_ai_orbit_20260615');
  assert.equal(notice.title, 'HAI AIs are paused for today');
  assert.equal(notice.action, 'see-plans');
});

test('validateUpdateAiLimitsInput enforces PLANS[plan].messagesPerDay with plan_limit error', () => {
  const ok = validateUpdateAiLimitsInput({ dailyLimit: 50, warnAtPercent: 75 }, 'free');
  assert.deepEqual(ok, { dailyLimit: 50, warnAtPercent: 75 });

  assert.throws(
    () => validateUpdateAiLimitsInput({ dailyLimit: PLANS.free.messagesPerDay + 1 }, 'free'),
    (err: unknown) => {
      assert.ok(err && typeof err === 'object' && 'code' in err);
      assert.equal((err as { code: string }).code, 'plan_limit');
      return true;
    }
  );

  const plusOk = validateUpdateAiLimitsInput({ dailyLimit: PLANS.plus.messagesPerDay }, 'plus');
  assert.equal(plusOk.dailyLimit, PLANS.plus.messagesPerDay);

  assert.throws(
    () => validateUpdateAiLimitsInput({ dailyLimit: 20, warnAtPercent: 5 }, 'free'),
    (err: unknown) => {
      assert.ok(err && typeof err === 'object' && 'code' in err);
      assert.equal((err as { code: string }).code, 'validation_error');
      return true;
    }
  );
});

test('buildMonthDateKeysInTz caps at 31 days and isMonthlyStatsCacheFresh enforces 10-minute TTL', () => {
  const keys = buildMonthDateKeysInTz(Date.parse('2026-07-31T12:00:00Z'), 'UTC');
  assert.equal(keys.length, USAGE_SUMMARY_MAX_DAYS);
  assert.equal(keys[0], '20260701');
  assert.equal(keys[keys.length - 1], '20260731');

  const nowMs = Date.parse('2026-07-31T12:15:00Z');
  assert.equal(
    isMonthlyStatsCacheFresh(
      { month: '202607', computedAtMs: nowMs - (USAGE_SUMMARY_CACHE_MS - 1000) },
      '202607',
      nowMs
    ),
    true
  );
  assert.equal(
    isMonthlyStatsCacheFresh(
      { month: '202607', computedAtMs: nowMs - USAGE_SUMMARY_CACHE_MS },
      '202607',
      nowMs
    ),
    false
  );
  assert.equal(
    isMonthlyStatsCacheFresh(
      { month: '202606', computedAtMs: nowMs - 1000 },
      '202607',
      nowMs
    ),
    false
  );
});
