import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  PLANS,
  PLATFORM_TOTAL_DAILY_TOKENS,
  PLATFORM_USER_DAILY_TOKENS,
} from '../src/config';
import type {
  AiPrivateDoc,
  AiPublicDoc,
  UpdateAiLimitsResponse,
  UsageSummaryResponse,
} from '../src/types';
import { errorHandler, AppError } from './lib/errors';
import { createAiRouter, type AiStore } from './routes/aiRoutes';
import { callModel, type GatewayDeps, type GatewayStore } from './lib/gateway';
import { validateUpdateAiLimitsInput } from './lib/usageLimits';

function makeAuthMiddleware(uid = 'uid_owner'): express.RequestHandler {
  return (req, _res, next) => {
    const r = req as express.Request & {
      uid?: string;
      user?: { uid: string; email: string | null; name: string | null; emailVerified: boolean };
    };
    r.uid = uid;
    r.user = { uid, email: 'owner@hai.test', name: 'Owner', emailVerified: true };
    next();
  };
}

async function startTestServer(app: express.Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test('POST /api/ais/:id/limits updates dailyLimit + warnAtPercent and enforces plan_limit', async () => {
  let savedLimit = 50;
  let savedWarn = 80;
  const dismissedIds: string[] = [];

  const mockStore = {
    async updateAiLimits({
      uid,
      aiId,
      body,
    }: {
      uid: string;
      aiId: string;
      body: unknown;
      nowMs: number;
    }): Promise<UpdateAiLimitsResponse> {
      if (uid !== 'uid_owner') {
        throw new AppError('forbidden', 'Not owner', 403);
      }
      const validated = validateUpdateAiLimitsInput(body, 'free');
      savedLimit = validated.dailyLimit;
      if (validated.warnAtPercent !== undefined) savedWarn = validated.warnAtPercent;
      return {
        ai: {
          id: aiId,
          ownerId: uid,
          name: 'Orbit',
          role: 'Assistant',
          about: 'Helps with planning',
          avatarSeed: 'orbit',
          listed: false,
          provider: 'hai',
          model: 'gemini-3.5-flash-lite',
          personalityId: 'friendly',
          personalityName: 'Friendly',
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: savedLimit,
          warnAtPercent: savedWarn,
          keyId: null,
          privateChatId: 'chat_ai_orbit',
          usedToday: 12,
          tokensInToday: 1200,
          tokensOutToday: 400,
          costEstimateToday: 0.01,
          costIsEstimate: true,
          status: 'ok',
          resets: 'in 5h (00:00)',
          resetsAt: '2026-06-16T00:00:00.000Z',
          error: null,
          alwaysApprovedUids: [],
          chatsCount: 1,
        },
      };
    },
    async getUsageSummary(): Promise<UsageSummaryResponse> {
      return {
        month: '202606',
        tz: 'Europe/Berlin',
        daysScanned: 15,
        cached: false,
        computedAt: '2026-06-15T20:00:00.000Z',
        costIsEstimate: true,
        totals: {
          messages: 145,
          tokensIn: 60_000,
          tokensOut: 22_000,
          tokensTotal: 82_000,
          costEstimate: 1.42,
        },
        ais: [
          {
            aiId: 'ai_orbit',
            aiName: 'Orbit',
            provider: 'hai',
            model: 'gemini-3.5-flash-lite',
            messages: 145,
            tokensIn: 60_000,
            tokensOut: 22_000,
            tokensTotal: 82_000,
            costEstimate: 1.42,
            costIsEstimate: true,
          },
        ],
      };
    },
    async dismissNotice({ noticeId, nowMs }: { uid: string; noticeId: string; nowMs: number }) {
      dismissedIds.push(noticeId);
      return { noticeId, readAt: new Date(nowMs).toISOString() };
    },
  } as unknown as AiStore;

  const app = express();
  app.use(express.json());
  app.use('/api', createAiRouter({ store: mockStore, authMiddleware: makeAuthMiddleware('uid_owner') }));
  app.use(errorHandler);

  const srv = await startTestServer(app);
  try {
    // 1. Valid update within free plan limit
    const okRes = await fetch(`${srv.baseUrl}/api/ais/ai_orbit/limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyLimit: 40, warnAtPercent: 75 }),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { ok: boolean; data: UpdateAiLimitsResponse };
    assert.equal(okJson.ok, true);
    assert.equal(okJson.data.ai.dailyLimit, 40);
    assert.equal(okJson.data.ai.warnAtPercent, 75);
    assert.equal(savedLimit, 40);
    assert.equal(savedWarn, 75);

    // 2. Exceeding plan limit returns 403 with code 'plan_limit'
    const overRes = await fetch(`${srv.baseUrl}/api/ais/ai_orbit/limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyLimit: PLANS.free.messagesPerDay + 50, warnAtPercent: 80 }),
    });
    assert.equal(overRes.status, 403);
    const overJson = (await overRes.json()) as { ok: boolean; code: string };
    assert.equal(overJson.ok, false);
    assert.equal(overJson.code, 'plan_limit');

    // 3. GET /api/usage/summary returns monthly estimate payload
    const sumRes = await fetch(`${srv.baseUrl}/api/usage/summary`);
    assert.equal(sumRes.status, 200);
    const sumJson = (await sumRes.json()) as { ok: boolean; data: UsageSummaryResponse };
    assert.equal(sumJson.ok, true);
    assert.equal(sumJson.data.costIsEstimate, true);
    assert.equal(sumJson.data.totals.messages, 145);
    assert.equal(sumJson.data.ais.length, 1);

    // 4. POST /api/notices/:id/dismiss marks notice dismissed
    const disRes = await fetch(`${srv.baseUrl}/api/notices/limit_ai_orbit_20260615/dismiss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(disRes.status, 200);
    assert.deepEqual(dismissedIds, ['limit_ai_orbit_20260615']);
  } finally {
    await srv.close();
  }
});

test("callModel refuses 'hai' calls with 'platform_limit' and writes 'HAI AIs are paused for today' notice when quota reached", async () => {
  let providerCalled = false;
  let platformLimitRecorded: { aiId: string; ownerId: string; noticeTitle: string } | null = null;

  const mockGatewayStore: GatewayStore = {
    async loadAiContext(aiId) {
      return {
        aiId,
        aiPublic: {
          ownerId: 'uid_owner',
          name: 'Orbit',
          provider: 'hai',
          model: 'gemini-3.5-flash-lite',
        } as AiPublicDoc,
        aiPrivate: {
          ownerId: 'uid_owner',
          provider: 'hai',
          model: 'gemini-3.5-flash-lite',
          keyId: null,
          maxTokens: 256,
          dailyLimit: 200,
          warnAtPercent: 80,
          status: 'ok',
          error: null,
        } as unknown as AiPrivateDoc,
        keyMeta: null,
        ownerTz: 'Europe/Berlin',
      };
    },
    async checkPlatformQuota() {
      return {
        globalTokensToday: 5000,
        userTokensToday: PLATFORM_USER_DAILY_TOKENS, // user cap hit!
      };
    },
    async recordPlatformLimitPause(params) {
      platformLimitRecorded = {
        aiId: params.aiId,
        ownerId: params.ownerId,
        noticeTitle: params.notice.title,
      };
    },
    async recordAuthFailure() {},
    async recordKeyFailure() {
      return { failures: 1, breakerUntilMs: null };
    },
    async resetKeyBreaker() {},
    async recordUsageSuccess() {},
  };

  const deps: Partial<GatewayDeps> = {
    store: mockGatewayStore,
    env: { GEMINI_API_KEY: 'fake-test-gemini-key' },
    adapters: {
      google: async () => {
        providerCalled = true;
        return { text: 'should not run', tokensIn: 1, tokensOut: 1 };
      },
      openai: async () => ({ text: '', tokensIn: 0, tokensOut: 0 }),
      anthropic: async () => ({ text: '', tokensIn: 0, tokensOut: 0 }),
    },
    nowFn: () => Date.parse('2026-06-15T20:00:00Z'),
    logFn: () => {},
  };

  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_orbit',
          system: 'Be concise.',
          messages: [{ role: 'user', text: 'Hello' }],
          maxTokens: 120,
          purpose: 'reply',
          chatId: 'chat_flat4b',
        },
        deps
      ),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, 'platform_limit');
      assert.equal(err.status, 429);
      assert.match(err.message, /HAI AIs are paused for today/);
      return true;
    }
  );

  assert.equal(providerCalled, false, 'Provider adapter must NOT be called when platform quota is hit');
  assert.deepEqual(platformLimitRecorded, {
    aiId: 'ai_orbit',
    ownerId: 'uid_owner',
    noticeTitle: 'HAI AIs are paused for today',
  });

  // Also verify global cap triggers platform_limit
  const globalDeps: Partial<GatewayDeps> = {
    ...deps,
    store: {
      ...mockGatewayStore,
      async checkPlatformQuota() {
        return {
          globalTokensToday: PLATFORM_TOTAL_DAILY_TOKENS,
          userTokensToday: 100,
        };
      },
    },
  };
  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_orbit',
          system: 'Be concise.',
          messages: [{ role: 'user', text: 'Hello' }],
          maxTokens: 120,
          purpose: 'reply',
        },
        globalDeps
      ),
    (err: unknown) => err instanceof AppError && err.code === 'platform_limit'
  );
});
