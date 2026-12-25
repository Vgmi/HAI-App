import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import { MODEL_ALLOWLIST, PLANS } from '../src/config';
import type {
  AiPrivateDoc,
  AiProvider,
  AiPublicDoc,
  AiUsageDoc,
  AuditDoc,
  KeyMetaDoc,
  PersonalityDoc,
  UserPlan,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import {
  BUILTIN_PERSONALITIES,
  BUILTIN_PERSONALITY_MAP,
  buildUsageDayRange,
  clampDailyLimit,
  computeAiRuntimeState,
  computeEstimatedCostUsd,
  formatUtcDateKey,
  generateAvatarSeed,
  getPlanLimits,
  isAllowedModel,
} from './lib/aiValidation';
import { createAiRouter, type AiStore } from './routes/aiRoutes';

interface FakeChat {
  id: string;
  kind: 'ai' | 'group' | 'dm';
  title: string;
  aiId: string | null;
  aiIds: Set<string>;
  messages: Array<{ id: string; kind: 'msg' | 'system'; aiId: string | null; text: string }>;
  memories: Array<{ id: string; aiId: string; text: string }>;
}

function createFakeAiStore() {
  const users = new Map<string, { plan: UserPlan }>([
    ['uid_alice', { plan: 'free' }],
    ['uid_bob', { plan: 'plus' }],
  ]);
  const ais = new Map<string, { ownerId: string; status: 'active' | 'deleted'; version: number }>();
  const aiPublic = new Map<string, AiPublicDoc>();
  const aiPrivate = new Map<string, AiPrivateDoc>();
  const aiUsage = new Map<string, AiUsageDoc>();
  const keys = new Map<string, KeyMetaDoc & { id: string }>([
    [
      'key_alice_openai',
      {
        id: 'key_alice_openai',
        ownerId: 'uid_alice',
        provider: 'openai',
        last4: '4242',
        status: 'active',
        usedByAiIds: [],
        addedAt: { seconds: 1, nanoseconds: 0 },
        lastError: null,
      },
    ],
    [
      'key_bob_anthropic',
      {
        id: 'key_bob_anthropic',
        ownerId: 'uid_bob',
        provider: 'anthropic',
        last4: '9999',
        status: 'active',
        usedByAiIds: [],
        addedAt: { seconds: 1, nanoseconds: 0 },
        lastError: null,
      },
    ],
  ]);
  const personalities = new Map<string, PersonalityDoc & { id: string }>();
  const chats = new Map<string, FakeChat>();
  const audits: Array<AuditDoc & { id: string }> = [];
  let seq = 1;

  const hydrate = (aiId: string, nowMs: number) => {
    const pub = aiPublic.get(aiId)!;
    const priv = aiPrivate.get(aiId)!;
    const todayKey = formatUtcDateKey(nowMs);
    const usage = aiUsage.get(`${aiId}_${todayKey}`) ?? null;
    const runtime = computeAiRuntimeState(priv, usage, nowMs);
    const pName =
      BUILTIN_PERSONALITY_MAP.get(priv.personalityId)?.name ??
      personalities.get(priv.personalityId)?.name ??
      'Custom';
    let chatsCount = 0;
    for (const c of chats.values()) {
      if (c.aiIds.has(aiId)) chatsCount++;
    }
    return {
      id: aiId,
      ownerId: priv.ownerId,
      status: runtime.status,
      error: runtime.error,
      resets: runtime.resets,
      resetsAt: runtime.resetsAtIso,
      name: pub.name,
      role: pub.role,
      about: pub.about,
      provider: (priv.provider || pub.provider || 'hai') as AiProvider,
      model: pub.model,
      avatarSeed: pub.avatarSeed,
      listed: pub.listed,
      personalityId: priv.personalityId,
      personalityName: pName,
      defaultTrigger: priv.defaultTrigger,
      memoryDefault: priv.memoryDefault,
      whoCanAsk: priv.whoCanAsk ?? 'chats',
      dailyLimit: priv.dailyLimit,
      warnAtPercent: priv.warnAtPercent,
      keyId: priv.keyId,
      privateChatId: priv.privateChatId ?? null,
      usedToday: runtime.usedToday,
      tokensInToday: usage?.tokensIn ?? 0,
      tokensOutToday: usage?.tokensOut ?? 0,
      costEstimateToday: usage?.costEstimate ?? 0,
      costIsEstimate: true as const,
      chatsCount,
    };
  };

  const store: AiStore = {
    async listOwnerAis({ uid, nowMs }) {
      const list = [];
      for (const [id, doc] of ais.entries()) {
        if (doc.ownerId === uid && doc.status === 'active') {
          list.push(hydrate(id, nowMs));
        }
      }
      return {
        ais: list,
        keys: Array.from(keys.values()).filter((k) => k.ownerId === uid && k.status !== 'revoked'),
        platformAiEnabled: true,
      };
    },

    async createAi(params) {
      const plan = users.get(params.uid)?.plan ?? 'free';
      const limits = getPlanLimits(plan);
      if (params.provider === 'hai' && !params.platformAiEnabled) {
        throw new AppError('platform_ai_disabled', 'Platform AI disabled', 503);
      }
      if (!isAllowedModel(params.provider, params.model)) {
        throw new AppError('invalid_model', 'Model not allowed', 400);
      }
      if (!BUILTIN_PERSONALITY_MAP.has(params.personalityId)) {
        const custom = personalities.get(params.personalityId);
        if (!custom) throw new AppError('invalid_personality', 'Not found', 400);
        if (custom.ownerId !== params.uid) throw new AppError('forbidden', 'Forbidden', 403);
      }

      const resolvedKeyId = params.provider === 'hai' ? null : params.keyId;
      if (resolvedKeyId) {
        const key = keys.get(resolvedKeyId);
        if (!key) throw new AppError('invalid_key', 'Key not found', 400);
        if (key.ownerId !== params.uid) throw new AppError('invalid_key', 'Not your key', 403);
        if (key.provider !== params.provider) {
          throw new AppError('invalid_key', 'Provider mismatch', 400);
        }
      }

      const activeCount = Array.from(ais.values()).filter(
        (a) => a.ownerId === params.uid && a.status === 'active'
      ).length;
      if (activeCount >= limits.ais) {
        throw new AppError('plan_limit', 'Plan AI limit reached', 403);
      }

      const aiId = `ai_${seq++}`;
      const chatId = `chat_${seq++}`;
      const clampedLimit = clampDailyLimit(params.dailyLimit, plan);

      ais.set(aiId, { ownerId: params.uid, status: 'active', version: 1 });
      aiPublic.set(aiId, {
        ownerId: params.uid,
        name: params.name,
        role: params.role,
        provider: params.provider,
        model: params.model,
        about: params.about,
        avatarSeed: generateAvatarSeed(),
        whoCanAsk: params.whoCanAsk,
        listed: false,
      });
      aiPrivate.set(aiId, {
        ownerId: params.uid,
        provider: params.provider,
        personalityId: params.personalityId,
        defaultTrigger: params.defaultTrigger,
        memoryDefault: params.memoryDefault,
        whoCanAsk: params.whoCanAsk,
        dailyLimit: clampedLimit,
        warnAtPercent: 85,
        alwaysApprovedUids: [params.uid],
        keyId: resolvedKeyId,
        privateChatId: chatId,
        status: params.provider !== 'hai' && !resolvedKeyId ? 'error' : 'ok',
        error: params.provider !== 'hai' && !resolvedKeyId ? 'Key required' : null,
        resetsAt: null,
      });

      chats.set(chatId, {
        id: chatId,
        kind: 'ai',
        title: params.name,
        aiId,
        aiIds: new Set([aiId]),
        messages: [],
        memories: [],
      });

      return { ai: hydrate(aiId, params.nowMs), privateChatId: chatId };
    },

    async updateAi({ uid, aiId, patch, nowMs }) {
      const doc = ais.get(aiId);
      if (!doc || doc.status === 'deleted') throw new AppError('not_found', 'Not found', 404);
      if (doc.ownerId !== uid) throw new AppError('forbidden', 'Owner only', 403);

      const pub = aiPublic.get(aiId)!;
      const priv = aiPrivate.get(aiId)!;
      const nextProvider = patch.provider ?? priv.provider ?? 'hai';
      const nextModel = patch.model ?? pub.model;
      if (!isAllowedModel(nextProvider, nextModel)) {
        throw new AppError('invalid_model', 'Invalid model', 400);
      }

      const plan = users.get(uid)?.plan ?? 'free';
      const nextLimit =
        patch.dailyLimit !== undefined
          ? clampDailyLimit(patch.dailyLimit, plan)
          : priv.dailyLimit;

      aiPublic.set(aiId, {
        ...pub,
        name: patch.name ?? pub.name,
        role: patch.role ?? pub.role,
        about: patch.about ?? pub.about,
        provider: nextProvider,
        model: nextModel,
        whoCanAsk: patch.whoCanAsk ?? pub.whoCanAsk,
      });
      aiPrivate.set(aiId, {
        ...priv,
        provider: nextProvider,
        personalityId: patch.personalityId ?? priv.personalityId,
        defaultTrigger: patch.defaultTrigger ?? priv.defaultTrigger,
        memoryDefault: patch.memoryDefault ?? priv.memoryDefault,
        whoCanAsk: patch.whoCanAsk ?? priv.whoCanAsk,
        dailyLimit: nextLimit,
        keyId: nextProvider === 'hai' ? null : patch.keyId !== undefined ? patch.keyId : priv.keyId,
      });

      return { ai: hydrate(aiId, nowMs) };
    },

    async deleteAi({ uid, aiId }) {
      const doc = ais.get(aiId);
      if (!doc) throw new AppError('not_found', 'Not found', 404);
      if (doc.ownerId !== uid) throw new AppError('forbidden', 'Owner only', 403);

      doc.status = 'deleted';
      const pub = aiPublic.get(aiId)!;
      pub.listed = false;

      const removedFromChatIds: string[] = [];
      let deletedMemoriesCount = 0;

      for (const chat of chats.values()) {
        if (chat.aiIds.has(aiId)) {
          chat.aiIds.delete(aiId);
          removedFromChatIds.push(chat.id);
          chat.messages.push({
            id: `sys_${seq++}`,
            kind: 'system',
            aiId: null,
            text: `${pub.name} was removed from this chat.`,
          });
        }
        const before = chat.memories.length;
        chat.memories = chat.memories.filter((m) => m.aiId !== aiId);
        deletedMemoriesCount += before - chat.memories.length;
      }

      return { aiId, removedFromChatIds, deletedMemoriesCount };
    },

    async getAiUsage({ uid, aiId, days, nowMs }) {
      const doc = ais.get(aiId);
      if (!doc) throw new AppError('not_found', 'Not found', 404);
      if (doc.ownerId !== uid) throw new AppError('forbidden', 'Owner only', 403);
      const model = aiPublic.get(aiId)?.model ?? '';
      const range = buildUsageDayRange(days, nowMs);
      const series = range.map((d) => {
        const u = aiUsage.get(`${aiId}_${d.date}`);
        const messages = u?.messages ?? 0;
        const tokensIn = u?.tokensIn ?? 0;
        const tokensOut = u?.tokensOut ?? 0;
        const costEstimate = u?.costEstimate ?? computeEstimatedCostUsd(model, tokensIn, tokensOut);
        return { date: d.date, label: d.label, messages, tokensIn, tokensOut, costEstimate };
      });
      return {
        aiId,
        days: range.length,
        series,
        totals: {
          messages: series.reduce((s, r) => s + r.messages, 0),
          tokensIn: series.reduce((s, r) => s + r.tokensIn, 0),
          tokensOut: series.reduce((s, r) => s + r.tokensOut, 0),
          costEstimate: Number(series.reduce((s, r) => s + r.costEstimate, 0).toFixed(6)),
        },
        costIsEstimate: true,
      };
    },

    async listPersonalities({ uid }) {
      const counts = new Map<string, number>();
      for (const [id, doc] of ais.entries()) {
        if (doc.ownerId !== uid || doc.status !== 'active') continue;
        const pid = aiPrivate.get(id)?.personalityId;
        if (pid) counts.set(pid, (counts.get(pid) ?? 0) + 1);
      }
      const builtins = BUILTIN_PERSONALITIES.map((b) => ({
        ...b,
        usedByCount: counts.get(b.id) ?? 0,
        createdAt: null,
      }));
      const customs = Array.from(personalities.values())
        .filter((p) => p.ownerId === uid)
        .map((p) => ({
          id: p.id,
          name: p.name,
          desc: p.desc,
          instructions: p.instructions,
          builtin: false,
          usedByCount: counts.get(p.id) ?? 0,
          createdAt: null,
        }));
      return { personalities: [...builtins, ...customs] };
    },

    async createPersonality({ uid, name, desc, instructions, nowMs }) {
      const id = `pers_${seq++}`;
      personalities.set(id, {
        id,
        ownerId: uid,
        name,
        desc,
        instructions,
        createdAt: { seconds: Math.floor(nowMs / 1000), nanoseconds: 0 },
      });
      return { id, name, desc, instructions, builtin: false, usedByCount: 0, createdAt: null };
    },

    async updatePersonality({ uid, personalityId, patch }) {
      if (BUILTIN_PERSONALITY_MAP.has(personalityId)) {
        throw new AppError('builtin_readonly', 'Built-in readonly', 403);
      }
      const existing = personalities.get(personalityId);
      if (!existing) throw new AppError('not_found', 'Not found', 404);
      if (existing.ownerId !== uid) throw new AppError('forbidden', 'Owner only', 403);
      const next = {
        ...existing,
        name: patch.name ?? existing.name,
        desc: patch.desc ?? existing.desc,
        instructions: patch.instructions ?? existing.instructions,
      };
      personalities.set(personalityId, next);
      return {
        id: next.id,
        name: next.name,
        desc: next.desc,
        instructions: next.instructions,
        builtin: false,
        usedByCount: 0,
      };
    },

    async deletePersonality({ uid, personalityId }) {
      if (BUILTIN_PERSONALITY_MAP.has(personalityId)) {
        throw new AppError('builtin_readonly', 'Built-in readonly', 403);
      }
      const existing = personalities.get(personalityId);
      if (!existing) throw new AppError('not_found', 'Not found', 404);
      if (existing.ownerId !== uid) throw new AppError('forbidden', 'Owner only', 403);

      const inUse = Array.from(ais.entries()).some(
        ([id, doc]) =>
          doc.ownerId === uid &&
          doc.status === 'active' &&
          aiPrivate.get(id)?.personalityId === personalityId
      );
      if (inUse) {
        throw new AppError('personality_in_use', 'Personality is currently in use', 409);
      }
      personalities.delete(personalityId);
      return { personalityId };
    },

    async getPlanStatus({ uid, nowMs }) {
      const plan = users.get(uid)?.plan ?? 'free';
      const limits = getPlanLimits(plan);
      const activeIds = Array.from(ais.entries())
        .filter(([, d]) => d.ownerId === uid && d.status === 'active')
        .map(([id]) => id);
      const todayKey = formatUtcDateKey(nowMs);
      let messagesToday = 0;
      let costEstimateToday = 0;
      for (const id of activeIds) {
        const u = aiUsage.get(`${id}_${todayKey}`);
        if (u) {
          messagesToday += u.messages;
          costEstimateToday += u.costEstimate;
        }
      }
      return {
        plan,
        limits,
        usage: {
          aisUsed: activeIds.length,
          aisLimit: limits.ais,
          messagesToday,
          messagesLimit: limits.messagesPerDay,
          costEstimateToday,
          costIsEstimate: true,
        },
      };
    },

    async adminSetPlan({ actorUid, targetUid, plan, nowMs }) {
      const target = users.get(targetUid);
      if (!target) throw new AppError('not_found', 'User not found', 404);
      const previousPlan = target.plan;
      target.plan = plan;
      const auditId = `aud_${seq++}`;
      audits.push({
        id: auditId,
        uid: actorUid,
        action: 'admin_plan_change',
        targetPath: `users/${targetUid}`,
        meta: { targetUid, fromPlan: previousPlan, toPlan: plan },
        createdAt: { seconds: Math.floor(nowMs / 1000), nanoseconds: 0 },
      });
      return { uid: targetUid, plan, previousPlan, auditId };
    },
  };

  return { store, users, ais, aiPublic, aiPrivate, aiUsage, chats, audits };
}

async function startTestServer(store: AiStore, nowMs: number) {
  const app = express();
  app.use(express.json());

  const fakeAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const uid = req.header('x-test-uid');
    if (!uid) {
      res.status(401).json({ ok: false, code: 'auth_required', message: 'Login required.' });
      return;
    }
    req.user = {
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      name: uid,
      picture: null,
    };
    next();
  };

  app.use(
    '/api',
    createAiRouter({
      store,
      authMiddleware: fakeAuth,
      nowFn: () => nowMs,
      adminUids: new Set(['uid_admin']),
    })
  );
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function callApi(
  baseUrl: string,
  method: 'GET' | 'POST',
  path: string,
  uid: string | null,
  body?: unknown
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (uid) headers['x-test-uid'] = uid;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { ok: boolean; code?: string; data?: any; message?: string };
  return { status: res.status, json };
}

test('Task 9 routes: auth, AI create/clamp/plan_limit/key check, private chat, delete cleanup, usage, personalities, and admin plan', async () => {
  const nowMs = Date.UTC(2026, 4, 10, 15, 0, 0);
  const fake = createFakeAiStore();
  const srv = await startTestServer(fake.store, nowMs);

  try {
    // 1. Auth required
    const unauth = await callApi(srv.baseUrl, 'GET', '/api/ais', null);
    assert.equal(unauth.status, 401);

    // 2. Rejects mismatched model for provider
    const badModel = await callApi(srv.baseUrl, 'POST', '/api/ais', 'uid_alice', {
      name: 'Mismatch',
      role: 'Helper',
      about: '',
      provider: 'openai',
      model: MODEL_ALLOWLIST.hai[0],
      personalityId: 'builtin_concise',
      dailyLimit: 50,
      memoryDefault: true,
      defaultTrigger: 'mention',
      whoCanAsk: 'chats',
    });
    assert.equal(badModel.status, 400);
    assert.equal(badModel.json.code, 'invalid_model');

    // 3. Rejects foreign key or provider-mismatched key
    const foreignKey = await callApi(srv.baseUrl, 'POST', '/api/ais', 'uid_alice', {
      name: 'Sneaky',
      role: 'Helper',
      about: '',
      provider: 'anthropic',
      model: MODEL_ALLOWLIST.anthropic[0],
      keyId: 'key_bob_anthropic',
      personalityId: 'builtin_concise',
      dailyLimit: 50,
      memoryDefault: false,
      defaultTrigger: 'mention',
      whoCanAsk: 'me',
    });
    assert.equal(foreignKey.status, 403);
    assert.equal(foreignKey.json.code, 'invalid_key');

    // 4. Create custom personality and create 2 AIs on free plan (clamping dailyLimit to 100)
    const pCreate = await callApi(srv.baseUrl, 'POST', '/api/personalities', 'uid_alice', {
      name: 'Budget Watch',
      desc: 'Tracks shared expenses',
      instructions: 'Highlight cost impacts clearly.',
    });
    assert.equal(pCreate.status, 201);
    const customPersId = pCreate.json.data.personality.id as string;

    const ai1Res = await callApi(srv.baseUrl, 'POST', '/api/ais', 'uid_alice', {
      name: '  Atlas\tBot ',
      role: 'Planner',
      about: 'Keeps flat tasks tidy',
      provider: 'hai',
      model: MODEL_ALLOWLIST.hai[0],
      personalityId: customPersId,
      dailyLimit: 999, // must clamp to free plan 100
      memoryDefault: true,
      defaultTrigger: 'mention',
      whoCanAsk: 'chats',
    });
    assert.equal(ai1Res.status, 201);
    assert.equal(ai1Res.json.data.ai.name, 'Atlas Bot');
    assert.equal(ai1Res.json.data.ai.dailyLimit, PLANS.free.messagesPerDay);
    assert.ok(ai1Res.json.data.privateChatId);
    const ai1Id = ai1Res.json.data.ai.id as string;
    const ai1Chat = fake.chats.get(ai1Res.json.data.privateChatId)!;
    assert.equal(ai1Chat.kind, 'ai');
    assert.equal(ai1Chat.aiId, ai1Id);

    // 5. Personalities count 'Used by 1 AI' and refuse delete with 'personality_in_use'
    const pList = await callApi(srv.baseUrl, 'GET', '/api/personalities', 'uid_alice');
    assert.equal(pList.status, 200);
    const customEntry = pList.json.data.personalities.find((p: any) => p.id === customPersId);
    assert.equal(customEntry.usedByCount, 1);

    const pDelBusy = await callApi(srv.baseUrl, 'POST', '/api/personalities/delete', 'uid_alice', {
      id: customPersId,
    });
    assert.equal(pDelBusy.status, 409);
    assert.equal(pDelBusy.json.code, 'personality_in_use');

    // 6. Second AI succeeds using Alice's own OpenAI key
    const ai2Res = await callApi(srv.baseUrl, 'POST', '/api/ais', 'uid_alice', {
      name: 'Editor Two',
      role: 'Copy editor',
      about: '',
      provider: 'openai',
      model: MODEL_ALLOWLIST.openai[0],
      keyId: 'key_alice_openai',
      personalityId: 'builtin_editor',
      dailyLimit: 50,
      memoryDefault: false,
      defaultTrigger: 'ask',
      whoCanAsk: 'me',
    });
    assert.equal(ai2Res.status, 201);

    // 7. Third AI refused with 'plan_limit' on free plan (max 2)
    const ai3Res = await callApi(srv.baseUrl, 'POST', '/api/ais', 'uid_alice', {
      name: 'Third One',
      role: 'Extra',
      about: '',
      provider: 'hai',
      model: MODEL_ALLOWLIST.hai[0],
      personalityId: 'builtin_concise',
      dailyLimit: 20,
      memoryDefault: false,
      defaultTrigger: 'mention',
      whoCanAsk: 'me',
    });
    assert.equal(ai3Res.status, 403);
    assert.equal(ai3Res.json.code, 'plan_limit');

    // 8. Usage endpoint returns 7 days with costIsEstimate=true
    const todayKey = formatUtcDateKey(nowMs);
    fake.aiUsage.set(`${ai1Id}_${todayKey}`, {
      ownerId: 'uid_alice',
      messages: 100,
      tokensIn: 10_000,
      tokensOut: 5_000,
      costEstimate: 0.0045,
    });
    const usageRes = await callApi(srv.baseUrl, 'GET', `/api/ais/${ai1Id}/usage?days=7`, 'uid_alice');
    assert.equal(usageRes.status, 200);
    assert.equal(usageRes.json.data.series.length, 7);
    assert.equal(usageRes.json.data.totals.messages, 100);
    assert.equal(usageRes.json.data.costIsEstimate, true);

    // Runtime status reflects 'limit' when usedToday >= dailyLimit
    const listAfterUsage = await callApi(srv.baseUrl, 'GET', '/api/ais', 'uid_alice');
    const hydrated1 = listAfterUsage.json.data.ais.find((a: any) => a.id === ai1Id);
    assert.equal(hydrated1.status, 'limit');

    // 9. Delete AI removes it from group + private chats, posts system msg, deletes memories, preserves old message aiId
    fake.chats.set('chat_group_1', {
      id: 'chat_group_1',
      kind: 'group',
      title: 'Flat 4B',
      aiId: null,
      aiIds: new Set([ai1Id]),
      messages: [{ id: 'old_ai_msg', kind: 'msg', aiId: ai1Id, text: 'Previous AI answer' }],
      memories: [{ id: 'mem_1', aiId: ai1Id, text: 'Trash day is Thursday' }],
    });

    const delRes = await callApi(srv.baseUrl, 'POST', `/api/ais/${ai1Id}/delete`, 'uid_alice', {});
    assert.equal(delRes.status, 200);
    assert.equal(fake.ais.get(ai1Id)?.status, 'deleted');
    assert.equal(fake.aiPublic.get(ai1Id)?.listed, false);
    const groupAfter = fake.chats.get('chat_group_1')!;
    assert.equal(groupAfter.aiIds.has(ai1Id), false);
    assert.equal(groupAfter.memories.length, 0);
    assert.equal(groupAfter.messages[0].aiId, ai1Id); // Old message keeps aiId
    assert.equal(groupAfter.messages[1].kind, 'system'); // System removal notice posted

    // Now custom personality is no longer in use and can be deleted
    const pDelFree = await callApi(srv.baseUrl, 'POST', '/api/personalities/delete', 'uid_alice', {
      id: customPersId,
    });
    assert.equal(pDelFree.status, 200);

    // 10. Plan status & admin plan change
    const planRes = await callApi(srv.baseUrl, 'GET', '/api/plan', 'uid_alice');
    assert.equal(planRes.status, 200);
    assert.equal(planRes.json.data.plan, 'free');
    assert.equal(planRes.json.data.limits.ais, PLANS.free.ais);

    const nonAdminPlan = await callApi(srv.baseUrl, 'POST', '/api/admin/plan', 'uid_alice', {
      uid: 'uid_alice',
      plan: 'plus',
    });
    assert.equal(nonAdminPlan.status, 403);
    assert.equal(nonAdminPlan.json.code, 'forbidden');

    const adminPlan = await callApi(srv.baseUrl, 'POST', '/api/admin/plan', 'uid_admin', {
      uid: 'uid_alice',
      plan: 'plus',
    });
    assert.equal(adminPlan.status, 200);
    assert.equal(adminPlan.json.data.plan, 'plus');
    assert.equal(fake.audits.length, 1);
    assert.equal(fake.audits[0].action, 'admin_plan_change');
    assert.equal(fake.users.get('uid_alice')?.plan, 'plus');
  } finally {
    await srv.close();
  }
});
