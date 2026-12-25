import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_UPSERT_INTERVAL_SECONDS,
  HEARTBEAT_SECONDS,
  ONLINE_WINDOW_SECONDS,
  PRESENCE_SEEN_MAX_UIDS,
  TICK_LOCK_SECONDS,
  TICK_MIN_SECONDS,
  TYPING_FRESH_MS,
  TYPING_WRITE_THROTTLE_MS,
} from '../../src/config';
import {
  canShowTypingForChat,
  detectDeviceLabelAndPlatform,
  formatDeviceLastActive,
  getOrCreateLocalDeviceId,
  isTypingTimestampFresh,
  shouldHideNotificationBadges,
  shouldRunClientTick,
  shouldSendTypingWrite,
} from '../../src/utils/presenceNotifications';
import {
  evaluateHeartbeatWrites,
  evaluateTickLock,
  formatPresenceLabel,
  hasTickBudgetRemaining,
  validateHeartbeatInput,
  validateSeenRequest,
} from './presenceAndTick';

test('evaluateHeartbeatWrites writes nothing when fresh, user only after HEARTBEAT_SECONDS, device after 10m', () => {
  const now = 1_700_000_000_000;

  // Both fresh -> write nothing
  assert.deepEqual(
    evaluateHeartbeatWrites({
      existingUserLastActiveMs: now - (HEARTBEAT_SECONDS - 5) * 1000,
      existingDeviceLastActiveMs: now - 60_000,
      nowMs: now,
    }),
    { shouldWriteUser: false, shouldWriteDevice: false }
  );

  // User stale (>= HEARTBEAT_SECONDS), device still < 10 minutes
  assert.deepEqual(
    evaluateHeartbeatWrites({
      existingUserLastActiveMs: now - HEARTBEAT_SECONDS * 1000,
      existingDeviceLastActiveMs: now - (DEVICE_UPSERT_INTERVAL_SECONDS - 30) * 1000,
      nowMs: now,
    }),
    { shouldWriteUser: true, shouldWriteDevice: false }
  );

  // Both stale (>= 10 minutes)
  assert.deepEqual(
    evaluateHeartbeatWrites({
      existingUserLastActiveMs: now - DEVICE_UPSERT_INTERVAL_SECONDS * 1000,
      existingDeviceLastActiveMs: now - DEVICE_UPSERT_INTERVAL_SECONDS * 1000,
      nowMs: now,
    }),
    { shouldWriteUser: true, shouldWriteDevice: true }
  );
});

test('validateHeartbeatInput & validateSeenRequest enforce bounds and safe IDs', () => {
  const hb = validateHeartbeatInput({ deviceId: 'dev_abc123', label: '  Chrome\u0000 on macOS  ' });
  assert.equal(hb.deviceId, 'dev_abc123');
  assert.equal(hb.label, 'Chrome on macOS');

  assert.throws(() => validateHeartbeatInput({ deviceId: 'bad id with spaces' }));
  assert.throws(() => validateHeartbeatInput({ deviceId: 'dev_1234', extra: true }));

  const uids = validateSeenRequest({ uids: ['u1', 'u2', 'u1'] });
  assert.deepEqual(uids, ['u1', 'u2']);

  const tooMany = Array.from({ length: PRESENCE_SEEN_MAX_UIDS + 1 }, (_, i) => `user_${i}`);
  assert.throws(() => validateSeenRequest({ uids: tooMany }));
});

test('formatPresenceLabel returns online, last seen recently, approximate age, or hidden', () => {
  const now = 1_700_000_000_000;

  assert.deepEqual(
    formatPresenceLabel({ lastActiveAtMs: now - 30_000, allowed: true, nowMs: now }),
    { status: 'online', label: 'online' }
  );
  assert.deepEqual(
    formatPresenceLabel({
      lastActiveAtMs: now - (ONLINE_WINDOW_SECONDS + 10) * 1000,
      allowed: true,
      nowMs: now,
    }),
    { status: 'recent', label: 'last seen recently' }
  );
  assert.deepEqual(
    formatPresenceLabel({ lastActiveAtMs: now - 3 * 3600 * 1000, allowed: true, nowMs: now }),
    { status: 'approximate', label: 'last seen 3h ago' }
  );
  assert.deepEqual(
    formatPresenceLabel({ lastActiveAtMs: now - 2 * 86400 * 1000, allowed: true, nowMs: now }),
    { status: 'approximate', label: 'last seen 2d ago' }
  );
  assert.deepEqual(
    formatPresenceLabel({ lastActiveAtMs: now - 5_000, allowed: false, nowMs: now }),
    { status: 'hidden', label: null }
  );
});

test('typing helpers enforce DM-only default, 3s write throttle, and 6s freshness window', () => {
  assert.equal(canShowTypingForChat('dm', false), true);
  assert.equal(canShowTypingForChat('group', false), false);
  assert.equal(canShowTypingForChat('group', true), true);
  assert.equal(canShowTypingForChat('ai', true), false);

  const now = 1_700_000_000_000;
  assert.equal(isTypingTimestampFresh(now - (TYPING_FRESH_MS - 100), now), true);
  assert.equal(isTypingTimestampFresh(now - TYPING_FRESH_MS, now), false);
  assert.equal(isTypingTimestampFresh(null, now), false);

  assert.equal(shouldSendTypingWrite(null, now), true);
  assert.equal(shouldSendTypingWrite(now - (TYPING_WRITE_THROTTLE_MS - 500), now), false);
  assert.equal(shouldSendTypingWrite(now - TYPING_WRITE_THROTTLE_MS, now), true);
});

test('shouldHideNotificationBadges hides badges when paused or inside quiet hours (including overnight)', () => {
  // Paused always hides
  assert.equal(
    shouldHideNotificationBadges(
      { paused: true, quietHours: { on: false, start: '22:00', end: '07:00' } },
      Date.parse('2026-06-15T12:00:00Z'),
      'UTC'
    ),
    true
  );

  // Overnight quiet hours 22:00 -> 07:00 UTC
  const overnight = { paused: false, quietHours: { on: true, start: '22:00', end: '07:00' } };
  assert.equal(shouldHideNotificationBadges(overnight, Date.parse('2026-06-15T23:30:00Z'), 'UTC'), true);
  assert.equal(shouldHideNotificationBadges(overnight, Date.parse('2026-06-15T06:59:00Z'), 'UTC'), true);
  assert.equal(shouldHideNotificationBadges(overnight, Date.parse('2026-06-15T07:00:00Z'), 'UTC'), false);
  assert.equal(shouldHideNotificationBadges(overnight, Date.parse('2026-06-15T14:00:00Z'), 'UTC'), false);

  // Daytime quiet hours 13:00 -> 15:00 UTC
  const daytime = { paused: false, quietHours: { on: true, start: '13:00', end: '15:00' } };
  assert.equal(shouldHideNotificationBadges(daytime, Date.parse('2026-06-15T13:30:00Z'), 'UTC'), true);
  assert.equal(shouldHideNotificationBadges(daytime, Date.parse('2026-06-15T15:30:00Z'), 'UTC'), false);
});

test('evaluateTickLock enforces 60s lock and TICK_MIN_SECONDS cooldown', () => {
  const now = 1_700_000_000_000;

  assert.deepEqual(
    evaluateTickLock({
      existingLockUntilMs: now + 10_000,
      existingLastRunAtMs: now - 500_000,
      nowMs: now,
    }),
    { canRun: false, reason: 'locked' }
  );

  assert.deepEqual(
    evaluateTickLock({
      existingLockUntilMs: now - 1_000,
      existingLastRunAtMs: now - (TICK_MIN_SECONDS - 10) * 1000,
      nowMs: now,
    }),
    { canRun: false, reason: 'too_soon' }
  );

  assert.deepEqual(
    evaluateTickLock({
      existingLockUntilMs: now - 1_000,
      existingLastRunAtMs: now - TICK_MIN_SECONDS * 1000,
      nowMs: now,
    }),
    { canRun: true, nextLockUntilMs: now + TICK_LOCK_SECONDS * 1000 }
  );

  assert.equal(hasTickBudgetRemaining(now, now + 19_999, 20_000), true);
  assert.equal(hasTickBudgetRemaining(now, now + 20_000, 20_000), false);
});

test('local device ID handles throwing localStorage safely and client tick gating works', () => {
  const throwingStorage = {
    getItem() {
      throw new Error('QuotaExceededError');
    },
    setItem() {
      throw new Error('SecurityError');
    },
  };
  const id1 = getOrCreateLocalDeviceId(throwingStorage);
  assert.match(id1, /^dev_[a-zA-Z0-9_]+$/);

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  const persisted = getOrCreateLocalDeviceId(mockStorage);
  assert.equal(getOrCreateLocalDeviceId(mockStorage), persisted);

  assert.equal(shouldRunClientTick({ ownsAnyAi: false, administersSummaryGroup: false }), false);
  assert.equal(shouldRunClientTick({ ownsAnyAi: true, administersSummaryGroup: false }), true);
  assert.equal(shouldRunClientTick({ ownsAnyAi: false, administersSummaryGroup: true }), true);

  assert.deepEqual(
    detectDeviceLabelAndPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0 Safari/537.36'),
    { label: 'Chrome on macOS', platform: 'macOS' }
  );
  assert.equal(formatDeviceLastActive(null, 1_700_000_000_000, true), 'this session');
});
