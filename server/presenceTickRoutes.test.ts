import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express, { type RequestHandler } from 'express';
import {
  DEVICE_UPSERT_INTERVAL_SECONDS,
  HEARTBEAT_SECONDS,
  ONLINE_WINDOW_SECONDS,
  TICK_MIN_SECONDS,
} from '../src/config';
import type { PresenceSeenEntry, UserPrivacySettings } from '../src/types';
import {
  evaluateHeartbeatWrites,
  evaluateTickLock,
  formatPresenceLabel,
} from './lib/presenceAndTick';
import { allowsByPrivacySetting } from './lib/contacts';
import { errorHandler } from './lib/errors';
import { requireTickSecret, type AuthenticatedRequest } from './lib/auth';
import {
  createPresenceTickRouter,
  type PresenceTickStore,
} from './routes/presenceTickRoutes';

interface MockUserRecord {
  lastActiveAtMs: number | null;
  lastSeen: UserPrivacySettings['lastSeen'];
  deleted?: boolean;
}

function createInMemoryPresenceTickStore(initialNowMs: number) {
  let nowMs = initialNowMs;
  const users = new Map<string, MockUserRecord>([
    ['u_caller', { lastActiveAtMs: null, lastSeen: 'everyone' }],
    ['u_online', { lastActiveAtMs: nowMs - 30_000, lastSeen: 'everyone' }],
    ['u_recent_contact', { lastActiveAtMs: nowMs - (ONLINE_WINDOW_SECONDS + 120) * 1000, lastSeen: 'contacts' }],
    ['u_stranger_contacts', { lastActiveAtMs: nowMs - 10_000, lastSeen: 'contacts' }],
    ['u_nobody', { lastActiveAtMs: nowMs - 10_000, lastSeen: 'nobody' }],
    ['u_hours', { lastActiveAtMs: nowMs - 3 * 3600 * 1000 - 10_000, lastSeen: 'everyone' }],
  ]);
  const contacts = new Set<string>(['u_caller:u_recent_contact', 'u_recent_contact:u_caller']);
  const devices = new Map<string, { label: string; platform: string; lastActiveAtMs: number }>();
  const revokedUids: string[] = [];

  let tickLockUntilMs: number | null = null;
  let tickLastRunAtMs: number | null = null;
  let stepAdvanceMs = 0;

  const store: PresenceTickStore = {
    async recordHeartbeat({ uid, deviceId, label, platform, nowMs: ts }) {
      const user = users.get(uid) ?? { lastActiveAtMs: null, lastSeen: 'contacts' };
      const devKey = `${uid}:${deviceId}`;
      const existingDev = devices.get(devKey) ?? null;

      const decision = evaluateHeartbeatWrites({
        existingUserLastActiveMs: user.lastActiveAtMs,
        existingDeviceLastActiveMs: existingDev?.lastActiveAtMs ?? null,
        nowMs: ts,
      });

      if (decision.shouldWriteUser) {
        user.lastActiveAtMs = ts;
        users.set(uid, user);
      }
      if (decision.shouldWriteDevice) {
        devices.set(devKey, { label, platform, lastActiveAtMs: ts });
      }

      return {
        userUpdated: decision.shouldWriteUser,
        deviceUpdated: decision.shouldWriteDevice,
        lastActiveAt: user.lastActiveAtMs ? new Date(user.lastActiveAtMs).toISOString() : null,
      };
    },

    async getPresenceSeen({ callerUid, uids, nowMs: ts }) {
      const seen: Record<string, PresenceSeenEntry> = {};
      for (const uid of uids) {
        const rec = users.get(uid);
        if (!rec || rec.deleted) {
          seen[uid] = { uid, status: 'hidden', label: null };
          continue;
        }
        const allowed = await allowsByPrivacySetting(
          rec.lastSeen,
          uid,
          callerUid,
          async (a, b) => contacts.has(`${a}:${b}`)
        );
        const formatted = formatPresenceLabel({
          lastActiveAtMs: rec.lastActiveAtMs,
          allowed,
          nowMs: ts,
        });
        seen[uid] = { uid, status: formatted.status, label: formatted.label };
      }
      return { seen };
    },

    async signOutAllDevices({ uid, nowMs: ts }) {
      revokedUids.push(uid);
      for (const key of Array.from(devices.keys())) {
        if (key.startsWith(`${uid}:`)) devices.delete(key);
      }
      return {
        revoked: true,
        revokedAt: new Date(ts).toISOString(),
      };
    },

    async acquireTickLock(ts) {
      const decision = evaluateTickLock({
        existingLockUntilMs: tickLockUntilMs,
        existingLastRunAtMs: tickLastRunAtMs,
        nowMs: ts,
      });
      if (!decision.canRun) {
        return { acquired: false, reason: decision.reason };
      }
      tickLockUntilMs = decision.nextLockUntilMs;
      return { acquired: true };
    },

    async finishTickLock(ts) {
      tickLastRunAtMs = ts;
      tickLockUntilMs = null;
    },

    async runWakeSweep() {
      nowMs += stepAdvanceMs;
      return 3;
    },

    async expirePendingApprovalsAndConsents() {
      nowMs += stepAdvanceMs;
      return { expiredApprovals: 2, expiredConsents: 1 };
    },

    async runScheduledJobs() {
      nowMs += stepAdvanceMs;
      return {
        summariesRun: 1,
        remindersPosted: 2,
        remindersLate: 1,
        botStartersPosted: 1,
        unaddressedReplies: 0,
      };
    },

    async cleanupInvitesAndRateLimits() {
      nowMs += stepAdvanceMs;
      return { deletedInvites: 4, deletedRateLimits: 5 };
    },

    async finalizeDeletedAccounts() {
      nowMs += stepAdvanceMs;
      return 1;
    },

    async runFightsHook() {
      return 0;
    },

    async runGamesHook() {
      return 0;
    },

    async runPublicGroupsHook() {
      return 0;
    },
  };

  return {
    store,
    devices,
    revokedUids,
    getNow: () => nowMs,
    setNow: (next: number) => {
      nowMs = next;
    },
    setStepAdvanceMs: (ms: number) => {
      stepAdvanceMs = ms;
    },
    forceLockUntil: (until: number | null) => {
      tickLockUntilMs = until;
    },
    getLockUntil: () => tickLockUntilMs,
  };
}

async function startTestServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function buildTestApp(
  ctx: ReturnType<typeof createInMemoryPresenceTickStore>,
  options?: { budgetMs?: number }
) {
  const fakeAuth: RequestHandler = (req, res, next) => {
    const auth = req.header('authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, code: 'unauthenticated', message: 'No token' });
      return;
    }
    const uid = auth.slice('Bearer '.length).trim();
    (req as AuthenticatedRequest).uid = uid;
    next();
  };

  const fakeTickAuth: RequestHandler = (req, res, next) => {
    const secret = req.header('x-tick-secret');
    if (typeof secret === 'string' && secret.length > 0) {
      requireTickSecret(req as AuthenticatedRequest, res, next);
      return;
    }
    fakeAuth(req, res, next);
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createPresenceTickRouter({
      store: ctx.store,
      authMiddleware: fakeAuth,
      tickAuthMiddleware: fakeTickAuth,
      nowFn: ctx.getNow,
      budgetMs: options?.budgetMs,
    })
  );
  app.use(errorHandler);
  return app;
}

test('POST /api/presence/heartbeat throttles user writes to HEARTBEAT_SECONDS and device upserts to 10 minutes', async () => {
  const start = Date.UTC(2026, 6, 1, 12, 0, 0);
  const ctx = createInMemoryPresenceTickStore(start);
  const { baseUrl, close } = await startTestServer(buildTestApp(ctx));

  try {
    // 1. First heartbeat updates both user and device
    const r1 = await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      },
      body: JSON.stringify({ deviceId: 'dev_abc123', label: 'Chrome on macOS' }),
    });
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as { ok: boolean; data: { userUpdated: boolean; deviceUpdated: boolean } };
    assert.equal(j1.data.userUpdated, true);
    assert.equal(j1.data.deviceUpdated, true);
    assert.equal(ctx.devices.get('u_caller:dev_abc123')?.platform, 'macOS');

    // 2. Call 20s later writes NOTHING
    ctx.setNow(start + 20_000);
    const r2 = await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: 'dev_abc123', label: 'Chrome on macOS' }),
    });
    const j2 = (await r2.json()) as { ok: boolean; data: { userUpdated: boolean; deviceUpdated: boolean } };
    assert.equal(j2.data.userUpdated, false);
    assert.equal(j2.data.deviceUpdated, false);

    // 3. Call after HEARTBEAT_SECONDS updates user only
    ctx.setNow(start + (HEARTBEAT_SECONDS + 5) * 1000);
    const r3 = await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: 'dev_abc123' }),
    });
    const j3 = (await r3.json()) as { ok: boolean; data: { userUpdated: boolean; deviceUpdated: boolean } };
    assert.equal(j3.data.userUpdated, true);
    assert.equal(j3.data.deviceUpdated, false);

    // 4. Call after 10 minutes updates both user and device
    ctx.setNow(start + (DEVICE_UPSERT_INTERVAL_SECONDS + 10) * 1000);
    const r4 = await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: 'dev_abc123', label: 'Chrome on macOS' }),
    });
    const j4 = (await r4.json()) as { ok: boolean; data: { userUpdated: boolean; deviceUpdated: boolean } };
    assert.equal(j4.data.userUpdated, true);
    assert.equal(j4.data.deviceUpdated, true);

    // 5. Invalid deviceId returns 400
    const bad = await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: '../bad' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    await close();
  }
});

test('POST /api/presence/seen respects privacy.lastSeen (everyone, contacts, nobody) and caps at 30 uids', async () => {
  const start = Date.UTC(2026, 6, 1, 12, 0, 0);
  const ctx = createInMemoryPresenceTickStore(start);
  const { baseUrl, close } = await startTestServer(buildTestApp(ctx));

  try {
    const res = await fetch(`${baseUrl}/api/presence/seen`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        uids: ['u_online', 'u_recent_contact', 'u_stranger_contacts', 'u_nobody', 'u_hours'],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      data: { seen: Record<string, PresenceSeenEntry & { lastActiveAt?: unknown }> };
    };

    assert.equal(body.data.seen.u_online.status, 'online');
    assert.equal(body.data.seen.u_online.label, 'online');
    assert.equal(body.data.seen.u_online.lastActiveAt, undefined);

    assert.equal(body.data.seen.u_recent_contact.status, 'recent');
    assert.equal(body.data.seen.u_recent_contact.label, 'last seen recently');

    assert.equal(body.data.seen.u_stranger_contacts.status, 'hidden');
    assert.equal(body.data.seen.u_stranger_contacts.label, null);

    assert.equal(body.data.seen.u_nobody.status, 'hidden');
    assert.equal(body.data.seen.u_nobody.label, null);

    assert.equal(body.data.seen.u_hours.status, 'approximate');
    assert.equal(body.data.seen.u_hours.label, 'last seen 3h ago');

    // Over 30 UIDs rejected
    const tooMany = await fetch(`${baseUrl}/api/presence/seen`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        uids: Array.from({ length: 31 }, (_, i) => `u_${i}`),
      }),
    });
    assert.equal(tooMany.status, 400);
  } finally {
    await close();
  }
});

test('POST /api/devices/sign-out-all revokes refresh tokens and clears devices', async () => {
  const start = Date.UTC(2026, 6, 1, 12, 0, 0);
  const ctx = createInMemoryPresenceTickStore(start);
  const { baseUrl, close } = await startTestServer(buildTestApp(ctx));

  try {
    await fetch(`${baseUrl}/api/presence/heartbeat`, {
      method: 'POST',
      headers: { authorization: 'Bearer u_caller', 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev_0001' }),
    });
    assert.equal(ctx.devices.size, 1);

    const res = await fetch(`${baseUrl}/api/devices/sign-out-all`, {
      method: 'POST',
      headers: { authorization: 'Bearer u_caller' },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; data: { revoked: boolean; revokedAt: string } };
    assert.equal(body.data.revoked, true);
    assert.deepEqual(ctx.revokedUids, ['u_caller']);
    assert.equal(ctx.devices.size, 0);
  } finally {
    await close();
  }
});

test('POST /api/tick supports x-tick-secret and signed-in lazy tick, enforces lock & TICK_MIN_SECONDS, and respects 20s budget', async () => {
  const prevSecret = process.env.TICK_SECRET;
  process.env.TICK_SECRET = 'super_secret_tick_token_test_123';

  const start = Date.UTC(2026, 6, 1, 12, 0, 0);
  const ctx = createInMemoryPresenceTickStore(start);
  const { baseUrl, close } = await startTestServer(buildTestApp(ctx, { budgetMs: 20_000 }));

  try {
    // 1. Unauthenticated caller rejected
    const unauth = await fetch(`${baseUrl}/api/tick`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    // 2. Bad x-tick-secret rejected even if Bearer is present
    const badSecret = await fetch(`${baseUrl}/api/tick`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer u_caller',
        'x-tick-secret': 'wrong_secret',
      },
    });
    assert.equal(badSecret.status, 401);

    // 3. Valid x-tick-secret runs all sub-tasks (a)-(f)
    const run1 = await fetch(`${baseUrl}/api/tick`, {
      method: 'POST',
      headers: { 'x-tick-secret': 'super_secret_tick_token_test_123' },
    });
    assert.equal(run1.status, 200);
    const j1 = (await run1.json()) as { ok: boolean; data: Record<string, unknown> };
    assert.equal(j1.data.ran, true);
    assert.equal(j1.data.wakeSweep, 3);
    assert.equal(j1.data.expiredApprovals, 2);
    assert.equal(j1.data.expiredConsents, 1);
    assert.equal(j1.data.summariesRun, 1);
    assert.equal(j1.data.remindersPosted, 2);
    assert.equal(j1.data.deletedInvites, 4);
    assert.equal(j1.data.deletedRateLimits, 5);
    assert.equal(j1.data.deletedAccounts, 1);
    assert.equal(j1.data.fightsChecked, 0);
    assert.equal(j1.data.gamesChecked, 0);
    assert.equal(j1.data.publicGroupsScanned, 0);
    assert.equal(ctx.getLockUntil(), null);

    // 4. Signed-in caller within TICK_MIN_SECONDS gets { ran: false, reason: 'too_soon' }
    ctx.setNow(start + 30_000);
    const tooSoon = await fetch(`${baseUrl}/api/tick`, {
      method: 'POST',
      headers: { authorization: 'Bearer u_caller' },
    });
    const jSoon = (await tooSoon.json()) as { ok: boolean; data: { ran: boolean; reason?: string } };
    assert.equal(jSoon.data.ran, false);
    assert.equal(jSoon.data.reason, 'too_soon');

    // 5. While locked, returns { ran: false, reason: 'locked' }
    ctx.setNow(start + (TICK_MIN_SECONDS + 10) * 1000);
    ctx.forceLockUntil(ctx.getNow() + 45_000);
    const locked = await fetch(`${baseUrl}/api/tick`, {
      method: 'POST',
      headers: { authorization: 'Bearer u_caller' },
    });
    const jLocked = (await locked.json()) as { ok: boolean; data: { ran: boolean; reason?: string } };
    assert.equal(jLocked.data.ran, false);
    assert.equal(jLocked.data.reason, 'locked');

    // 6. After lock clears & cooldown passed, signed-in lazy tick runs and honors 20s budget
    ctx.forceLockUntil(null);
    ctx.setStepAdvanceMs(12_000); // Each step advances 12s -> 2 steps hit 24s > 20s budget
    const budgeted = await fetch(`${baseUrl}/api/tick`, {
      method: 'POST',
      headers: { authorization: 'Bearer u_caller' },
    });
    const jBudget = (await budgeted.json()) as {
      ok: boolean;
      data: { ran: boolean; budgetExceeded: boolean; wakeSweep: number; deletedAccounts: number };
    };
    assert.equal(jBudget.data.ran, true);
    assert.equal(jBudget.data.budgetExceeded, true);
    assert.equal(jBudget.data.wakeSweep, 3);
    assert.equal(jBudget.data.deletedAccounts, 0);
    assert.equal(ctx.getLockUntil(), null);
  } finally {
    await close();
    if (prevSecret === undefined) {
      delete process.env.TICK_SECRET;
    } else {
      process.env.TICK_SECRET = prevSecret;
    }
  }
});
