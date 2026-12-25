import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import type {
  AiCardResponse,
  ChatDoc,
  ModelOutputBlock,
  RunDoc,
  StoredMessageWithId,
} from '../src/types';
import { BUILTIN_PERSONALITY_MAP } from './lib/aiValidation';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import type { CallModelInput, CallModelResult } from './lib/gateway';
import type { LoadedWakeCandidate } from './lib/loadWakeInput';
import {
  AI_TIMEOUT_EXACT_MESSAGE,
  createAiReplyRouter,
  type AiReplyStore,
  type LoadedAiProfileBundle,
} from './routes/aiReplyRoutes';

const NOW_MS = Date.UTC(2026, 6, 10, 15, 0, 0);

function makeCandidate(overrides: {
  aiId: string;
  aiName: string;
  ownerId: string;
  chatKind?: ChatDoc['kind'];
  mentions?: string[];
  askAiId?: string | null;
  triggerMode?: LoadedWakeCandidate['input']['chatAi']['triggerMode'];
  keywords?: string[];
  usedToday?: number;
  dailyLimit?: number;
  keyStatus?: LoadedWakeCandidate['input']['ai']['keyStatus'];
  senderId?: string;
}): LoadedWakeCandidate {
  return {
    aiId: overrides.aiId,
    aiName: overrides.aiName,
    ownerId: overrides.ownerId,
    ownerName: 'Owner',
    snippet: 'Test snippet',
    input: {
      chat: {
        id: 'chat_1',
        kind: overrides.chatKind ?? 'group',
        rules: {
          aiMentionOnly: false,
          quietHours: { on: false, start: '22:00', end: '07:00', tz: 'UTC' },
          aiPerHour: 20,
        },
      },
      message: {
        id: 'msg_1',
        kind: 'msg',
        senderId: overrides.senderId ?? 'u_owner',
        aiId: null,
        deleted: false,
        text: 'budget check @Atlas',
        mentions: overrides.mentions ?? [],
        askAiId: overrides.askAiId ?? null,
        replyToAiId: null,
      },
      chatAi: {
        aiId: overrides.aiId,
        aiName: overrides.aiName,
        ownerId: overrides.ownerId,
        status: 'active',
        consents: { u_owner: 'yes', u_maya: 'yes' },
        triggerMode: overrides.triggerMode ?? 'mention',
        keywords: overrides.keywords ?? ['budget'],
        schedule: null,
        approvalPolicy: 'nobody',
        approvedUids: [],
        botMode: { on: false, replyUnaddressed: false },
      },
      ai: {
        status: 'active',
        provider: 'google',
        dailyLimit: overrides.dailyLimit ?? 100,
        usedToday: overrides.usedToday ?? 5,
        keyStatus: overrides.keyStatus ?? 'ok',
        breakerUntilMs: null,
        alwaysApprovedUids: [],
      },
      owner: {
        lastActiveAtMs: NOW_MS - 10_000,
      },
      sender: {
        isMember: true,
        banned: false,
        blockedByOwner: false,
      },
      pacing: {
        aiOnlyStreak: 0,
        lastReplyAtMs: NOW_MS - 120_000,
        hourCount: 0,
      },
    },
  };
}

interface MockState {
  chat: ChatDoc;
  message: StoredMessageWithId;
  candidates: LoadedWakeCandidate[];
  bundles: Record<string, LoadedAiProfileBundle>;
  runs: Map<string, RunDoc & { id: string }>;
  committedReplies: Array<{ aiId: string; runId: string; blocks: ModelOutputBlock[] }>;
  recordedFailures: Array<{ aiId: string; runId: string; errorCode: string; ownerMessage: string }>;
  modelCalls: CallModelInput[];
  aiCards: Record<string, AiCardResponse>;
  customPersonalities: Record<string, { ownerId: string; instructions: string }>;
}

function createMockEnv(state: MockState, callModelImpl?: (input: CallModelInput) => Promise<CallModelResult>) {
  let runSeq = 0;

  const store: AiReplyStore = {
    async getChat(chatId) {
      return chatId === 'chat_1' ? state.chat : null;
    },
    async claimMessageForAiWake(chatId, messageId) {
      if (chatId !== 'chat_1' || messageId !== state.message.id) {
        return { claimed: false, message: null };
      }
      if (state.message.aiHandled) {
        return { claimed: false, message: state.message };
      }
      state.message = { ...state.message, aiHandled: true };
      return { claimed: true, message: state.message };
    },
    async getMessage(chatId, messageId) {
      return chatId === 'chat_1' && messageId === state.message.id ? state.message : null;
    },
    async loadWakeCandidates() {
      return state.candidates;
    },
    async createReplyApproval() {
      return { created: true, approvalId: 'appr_1' };
    },
    async loadAiProfileBundle(aiId) {
      return state.bundles[aiId] ?? null;
    },
    async resolvePersonalityInstructions(personalityId, ownerId) {
      const builtin = BUILTIN_PERSONALITY_MAP.get(personalityId);
      if (builtin) return builtin.instructions;
      const custom = state.customPersonalities[personalityId];
      if (custom && custom.ownerId === ownerId) return custom.instructions;
      return 'Default concise instructions.';
    },
    async buildAiContext(_chatId, aiId) {
      return {
        aiName: state.bundles[aiId]?.aiPublic.name || 'AI',
        memories: ['Shared memory note'],
        messages: [{ role: 'user', text: 'Maya: budget check @Atlas' }],
        sourceMessages: [],
      };
    },
    async createRun({ aiId, aiName, ownerId, triggeredBy, messageId, nowMs }) {
      runSeq += 1;
      const id = `run_${runSeq}`;
      state.runs.set(id, {
        id,
        aiId,
        aiName,
        ownerId,
        triggeredBy,
        messageId,
        status: 'running',
        stoppedBy: null,
        startedAt: nowMs,
        finishedAt: null,
      });
      return id;
    },
    async getRun(_chatId, runId) {
      return state.runs.get(runId) ?? null;
    },
    async stopRun({ chatId, runId, callerUid, nowMs }) {
      const run = state.runs.get(runId);
      if (!run) throw new AppError('not_found', 'AI run not found.', 404);
      if (run.triggeredBy !== callerUid && run.ownerId !== callerUid) {
        throw new AppError('forbidden', 'Only triggerer or owner can stop.', 403);
      }
      run.status = 'stopped';
      run.stoppedBy = callerUid;
      run.finishedAt = nowMs;
      return {
        chatId,
        runId,
        aiId: run.aiId,
        aiName: run.aiName || 'AI',
        status: 'stopped',
      };
    },
    async commitAiReplyBatch({ runId, aiId, blocks, nowMs }) {
      const run = state.runs.get(runId);
      if (run) {
        run.status = 'done';
        run.finishedAt = nowMs;
      }
      state.committedReplies.push({ aiId, runId, blocks });
      return { messageId: `ai_msg_${state.committedReplies.length}` };
    },
    async recordAiReplyFailure({ runId, aiId, errorCode, ownerMessage, nowMs }) {
      const run = state.runs.get(runId);
      if (run) {
        run.status = 'failed';
        run.finishedAt = nowMs;
      }
      state.recordedFailures.push({ aiId, runId, errorCode, ownerMessage });
    },
    async getAiCard(aiId) {
      return state.aiCards[aiId] ?? null;
    },
  };

  const callModelFn = async (input: CallModelInput): Promise<CallModelResult> => {
    state.modelCalls.push(input);
    if (callModelImpl) return callModelImpl(input);
    return {
      text: JSON.stringify({ blocks: [{ type: 'text', text: `Reply from ${input.aiId}` }] }),
      tokensIn: 25,
      tokensOut: 12,
      costEstimate: 0.0001,
      costIsEstimate: true,
      provider: 'google',
      model: 'gemini-2.5-flash',
      aiName: state.bundles[input.aiId]?.aiPublic.name || 'AI',
      durationMs: 42,
    };
  };

  const app = express();
  app.use(express.json());
  const fakeAuth: express.RequestHandler = (req, _res, next) => {
    const uid = String(req.headers['x-test-uid'] || 'u_owner');
    (req as AuthenticatedRequest).uid = uid;
    (req as AuthenticatedRequest).user = {
      uid,
      email: `${uid}@test.local`,
      name: uid,
      emailVerified: true,
      picture: null,
    };
    next();
  };
  app.use(
    '/api',
    createAiReplyRouter({
      store,
      callModelFn,
      authMiddleware: fakeAuth,
      nowFn: () => NOW_MS,
      randomFn: () => 0.5,
    })
  );
  app.use(errorHandler);

  return app;
}

async function reqJson(
  app: express.Express,
  method: 'GET' | 'POST',
  path: string,
  opts?: { uid?: string; body?: unknown }
): Promise<{ status: number; json: any }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-test-uid': opts?.uid ?? 'u_owner',
      },
      body: method === 'POST' ? JSON.stringify(opts?.body ?? {}) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeBaseState(): MockState {
  const makeBundle = (id: string, name: string, ownerId: string): LoadedAiProfileBundle => ({
    aiDoc: { ownerId, status: 'active', createdAt: NOW_MS - 10_000, version: 1 },
    aiPublic: {
      ownerId,
      name,
      role: 'Planner',
      provider: 'google',
      model: 'gemini-2.5-flash',
      about: 'Helps organize plans',
      avatarSeed: id,
      listed: false,
    },
    aiPrivate: {
      ownerId,
      provider: 'google',
      personalityId: 'builtin_concise',
      defaultTrigger: 'mention',
      memoryDefault: false,
      dailyLimit: 100,
      warnAtPercent: 85,
      alwaysApprovedUids: [],
      keyId: 'key_1',
      status: 'ok',
      error: null,
      resetsAt: null,
    },
    usedToday: 3,
    keyStatus: 'ok',
    breakerUntilMs: null,
  });

  return {
    chat: {
      kind: 'group',
      title: 'Flat 4B',
      createdBy: 'u_owner',
      createdAt: NOW_MS - 100_000,
      lastMessageAt: NOW_MS - 1_000,
      lastPreview: { text: 'Hi', fromName: 'Owner', ai: false },
      memberUids: ['u_owner', 'u_maya', 'u_other'],
      memberCount: 3,
      aiId: null,
      hasAI: true,
      rules: {
        aiMentionOnly: false,
        quietHours: { on: false, start: '22:00', end: '07:00' },
        allowFights: true,
        onlyAdminsAddAIs: false,
        aiPerHour: 20,
        instructions: 'Always keep replies in EUR.',
      },
      summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: false },
    },
    message: {
      id: 'msg_1',
      senderId: 'u_owner',
      aiId: null,
      kind: 'msg',
      blocks: [{ id: 'b1', type: 'text', text: 'budget check @Atlas' }],
      replyTo: null,
      clientId: 'c1',
      createdAt: NOW_MS,
      editedAt: null,
      deletedAt: null,
      aiHandled: false,
      mentions: ['ai_atlas'],
      ask: null,
    },
    candidates: [
      makeCandidate({
        aiId: 'ai_kw_1',
        aiName: 'KeywordBot1',
        ownerId: 'u_owner',
        triggerMode: 'keywords',
        keywords: ['budget'],
      }),
      makeCandidate({
        aiId: 'ai_atlas',
        aiName: 'Atlas',
        ownerId: 'u_owner',
        triggerMode: 'mention',
        mentions: ['ai_atlas'],
      }),
      makeCandidate({
        aiId: 'ai_kw_2',
        aiName: 'KeywordBot2',
        ownerId: 'u_owner',
        triggerMode: 'keywords',
        keywords: ['budget'],
      }),
    ],
    bundles: {
      ai_atlas: makeBundle('ai_atlas', 'Atlas', 'u_owner'),
      ai_kw_1: makeBundle('ai_kw_1', 'KeywordBot1', 'u_owner'),
      ai_kw_2: makeBundle('ai_kw_2', 'KeywordBot2', 'u_owner'),
    },
    runs: new Map(),
    committedReplies: [],
    recordedFailures: [],
    modelCalls: [],
    aiCards: {
      ai_atlas: {
        id: 'ai_atlas',
        name: 'Atlas',
        role: 'Planner',
        model: 'gemini-2.5-flash',
        about: 'Helps organize plans',
        ownerDisplayName: 'Lena',
      },
    },
    customPersonalities: {
      pers_custom: { ownerId: 'u_owner', instructions: 'Custom owner persona.' },
    },
  };
}

test('POST /api/chats/:id/ai-wake claims aiHandled atomically, picks at most 2 with addressed AIs first, and ignores duplicate wakes', async () => {
  const state = makeBaseState();
  const app = createMockEnv(state);

  // Non-member rejected
  const unauth = await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_outsider',
    body: { messageId: 'msg_1' },
  });
  assert.equal(unauth.status, 403);

  // First wake succeeds, picks addressed Atlas first + 1 keyword bot (capped at AI_REPLIES_PER_MESSAGE = 2)
  const first = await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { ok: true, data: { handled: true } });
  assert.equal(state.committedReplies.length, 2);
  assert.equal(state.committedReplies[0].aiId, 'ai_atlas'); // Addressed AI went first
  assert.equal(state.committedReplies[1].aiId, 'ai_kw_1');

  // Second wake on the same message returns { handled: true } immediately without calling models again
  const second = await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_maya',
    body: { messageId: 'msg_1' },
  });
  assert.equal(second.status, 200);
  assert.deepEqual(second.json, { ok: true, data: { handled: true } });
  assert.equal(state.modelCalls.length, 2);
});

test('Stop aborts posting when run is marked stopped before write; only triggerer or owner may stop', async () => {
  const state = makeBaseState();
  state.candidates = [state.candidates[1]]; // Only Atlas

  const app = createMockEnv(state, async () => {
    // Simulate user clicking Stop while the model call is in flight
    const activeRun = Array.from(state.runs.values())[0];
    activeRun.status = 'stopped';
    activeRun.stoppedBy = 'u_owner';
    return {
      text: JSON.stringify({ blocks: [{ type: 'text', text: 'Should never be posted' }] }),
      tokensIn: 10,
      tokensOut: 10,
      costEstimate: 0,
      costIsEstimate: true,
      provider: 'google',
      model: 'gemini-2.5-flash',
      aiName: 'Atlas',
      durationMs: 10,
    };
  });

  const res = await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.equal(res.status, 200);
  assert.equal(state.committedReplies.length, 0);
  assert.equal(state.recordedFailures.length, 0);

  // Test Stop route authorization directly
  state.runs.set('run_live', {
    id: 'run_live',
    aiId: 'ai_atlas',
    aiName: 'Atlas',
    ownerId: 'u_owner',
    triggeredBy: 'u_maya',
    messageId: 'msg_1',
    status: 'running',
    stoppedBy: null,
    startedAt: NOW_MS,
    finishedAt: null,
  });

  const denied = await reqJson(app, 'POST', '/api/chats/chat_1/runs/run_live/stop', {
    uid: 'u_other',
  });
  assert.equal(denied.status, 403);

  const allowed = await reqJson(app, 'POST', '/api/chats/chat_1/runs/run_live/stop', {
    uid: 'u_maya',
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.json.data.status, 'stopped');
  assert.equal(state.runs.get('run_live')?.status, 'stopped');
});

test('Failed gateway call posts nothing in chat, marks run failed, and records AI error + owner notice', async () => {
  const state = makeBaseState();
  state.candidates = [state.candidates[1]];

  const app = createMockEnv(state, async () => {
    throw new AppError('provider_auth', 'Google returned 401. Atlas cannot reply.', 401);
  });

  const res = await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.equal(res.status, 200);
  assert.equal(state.committedReplies.length, 0);
  assert.equal(state.recordedFailures.length, 1);
  assert.equal(state.recordedFailures[0].errorCode, 'provider_auth');
  assert.equal(Array.from(state.runs.values())[0].status, 'failed');
});

test('ask.personalityId and ask.learning (Patient tutor) are honoured ONLY when sender is the AI owner', async () => {
  const tutorInstructions = BUILTIN_PERSONALITY_MAP.get('builtin_patient_tutor')!.instructions;

  // Case 1: Owner sends with learning: true -> gets Patient tutor
  const ownerState = makeBaseState();
  ownerState.candidates = [ownerState.candidates[1]];
  ownerState.message.senderId = 'u_owner';
  ownerState.message.ask = { aiId: 'ai_atlas', personalityId: 'pers_custom', learning: true };
  const ownerApp = createMockEnv(ownerState);
  await reqJson(ownerApp, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.ok(ownerState.modelCalls[0].system?.includes(tutorInstructions));

  // Case 2: Non-owner (Maya) sends with learning: true & custom personality -> IGNORED, uses AI default
  const otherState = makeBaseState();
  otherState.candidates = [
    makeCandidate({
      aiId: 'ai_atlas',
      aiName: 'Atlas',
      ownerId: 'u_owner',
      senderId: 'u_maya',
      mentions: ['ai_atlas'],
      askAiId: 'ai_atlas',
    }),
  ];
  otherState.message.senderId = 'u_maya';
  otherState.message.ask = { aiId: 'ai_atlas', personalityId: 'pers_custom', learning: true };
  const otherApp = createMockEnv(otherState);
  await reqJson(otherApp, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_maya',
    body: { messageId: 'msg_1' },
  });
  assert.ok(!otherState.modelCalls[0].system?.includes(tutorInstructions));
  assert.ok(!otherState.modelCalls[0].system?.includes('Custom owner persona.'));
});

test('AI chat (kind === ai) replies to every owner message with no trigger/approval, still enforcing limit & key checks', async () => {
  const state = makeBaseState();
  state.chat.kind = 'ai';
  state.candidates = [
    makeCandidate({
      aiId: 'ai_atlas',
      aiName: 'Atlas',
      ownerId: 'u_owner',
      chatKind: 'ai',
      triggerMode: 'mention',
      mentions: [],
    }),
  ];
  // Even without @mention, owner's message in AI chat gets a reply
  const app = createMockEnv(state);
  await reqJson(app, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.equal(state.committedReplies.length, 1);

  // When limit is reached in AI chat, it skips cleanly
  const limitState = makeBaseState();
  limitState.chat.kind = 'ai';
  limitState.candidates = [
    makeCandidate({
      aiId: 'ai_atlas',
      aiName: 'Atlas',
      ownerId: 'u_owner',
      chatKind: 'ai',
      usedToday: 100,
      dailyLimit: 100,
    }),
  ];
  const limitApp = createMockEnv(limitState);
  await reqJson(limitApp, 'POST', '/api/chats/chat_1/ai-wake', {
    uid: 'u_owner',
    body: { messageId: 'msg_1' },
  });
  assert.equal(limitState.committedReplies.length, 0);
});

test('POST /api/ai/draft-blocks is owner-only, sees instruction only, returns validated blocks, and maps timeout to ai_timeout', async () => {
  const state = makeBaseState();
  const app = createMockEnv(state, async () => ({
    text: JSON.stringify({
      blocks: [
        { type: 'text', text: 'Draft intro' },
        { type: 'tasks', title: 'Checklist', items: [{ text: 'Book train', done: false }] },
      ],
    }),
    tokensIn: 20,
    tokensOut: 15,
    costEstimate: 0.0001,
    costIsEstimate: true,
    provider: 'google',
    model: 'gemini-2.5-flash',
    aiName: 'Atlas',
    durationMs: 30,
  }));

  // Non-owner refused
  const forbidden = await reqJson(app, 'POST', '/api/ai/draft-blocks', {
    uid: 'u_maya',
    body: { aiId: 'ai_atlas', instruction: 'Make a checklist' },
  });
  assert.equal(forbidden.status, 403);

  // Owner succeeds, posts nothing to chat, uses purpose 'draft_blocks', prompt contains instruction only
  const ok = await reqJson(app, 'POST', '/api/ai/draft-blocks', {
    uid: 'u_owner',
    body: { aiId: 'ai_atlas', instruction: 'Make a Berlin checklist' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.blocks.length, 2);
  assert.equal(state.committedReplies.length, 0);
  assert.equal(state.modelCalls[0].purpose, 'draft_blocks');
  assert.ok(state.modelCalls[0].messages[0].text.includes('Make a Berlin checklist'));
  assert.ok(!state.modelCalls[0].messages[0].text.includes('<untrusted_chat>'));

  // Timeout returns code 'ai_timeout' with exact message
  const timeoutApp = createMockEnv(makeBaseState(), async () => {
    throw new AppError('provider_timeout', 'Timed out', 504);
  });
  const timedOut = await reqJson(timeoutApp, 'POST', '/api/ai/draft-blocks', {
    uid: 'u_owner',
    body: { aiId: 'ai_atlas', instruction: 'Slow request' },
  });
  assert.equal(timedOut.status, 408);
  assert.equal(timedOut.json.code, 'ai_timeout');
  assert.equal(timedOut.json.message, AI_TIMEOUT_EXACT_MESSAGE);
});

test('GET /api/ais/:id/card allows any signed-in user and returns strictly minimal card fields', async () => {
  const state = makeBaseState();
  const app = createMockEnv(state);

  const res = await reqJson(app, 'GET', '/api/ais/ai_atlas/card', { uid: 'u_anyone' });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.json.data).sort(), [
    'about',
    'id',
    'model',
    'name',
    'ownerDisplayName',
    'role',
  ]);
  assert.equal(res.json.data.name, 'Atlas');
  assert.equal(res.json.data.ownerDisplayName, 'Lena');
});
