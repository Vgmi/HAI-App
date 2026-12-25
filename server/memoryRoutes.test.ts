import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import { MEMORY_EVERY_N_REPLIES } from '../src/config';
import type { ChatDoc, MessageDoc } from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import type { CallModelInput, CallModelResult } from './lib/gateway';
import type { FilteredMemoryFact } from './lib/memory';
import {
  executeSingleAiReply,
  type AiReplyStore,
  type LoadedAiProfileBundle,
} from './routes/aiReplyRoutes';
import { createMemoryRouter, type MemoryRouteStore } from './routes/memoryRoutes';

interface InMemoryMemoryRow {
  id: string;
  chatId: string;
  aiId: string;
  key: string;
  text: string;
  sourceMessageId: string;
  sourceUid: string;
  deletedAt: number | null;
}

function makeFakeMemoryStore() {
  const chats = new Map<string, { memberUids: string[]; roles: Record<string, 'owner' | 'admin' | 'member'> }>([
    [
      'chat_1',
      {
        memberUids: ['u_owner', 'u_admin', 'u_member'],
        roles: { u_owner: 'owner', u_admin: 'admin', u_member: 'member' },
      },
    ],
  ]);

  const chatAis = new Map<string, { ownerId: string; memoryOn: boolean; status: 'active' | 'removed' }>([
    ['chat_1:ai_atlas', { ownerId: 'u_owner', memoryOn: true, status: 'active' }],
    ['chat_1:ai_ledger', { ownerId: 'u_member', memoryOn: true, status: 'active' }],
  ]);

  const memories = new Map<string, InMemoryMemoryRow>([
    [
      'mem_1',
      {
        id: 'mem_1',
        chatId: 'chat_1',
        aiId: 'ai_atlas',
        key: 'inspection',
        text: 'Inspection is Tuesday at 10:00.',
        sourceMessageId: 'm1',
        sourceUid: 'u_member',
        deletedAt: null,
      },
    ],
    [
      'mem_2',
      {
        id: 'mem_2',
        chatId: 'chat_1',
        aiId: 'ai_atlas',
        key: 'rent',
        text: 'Rent is €412.85 each.',
        sourceMessageId: 'm2',
        sourceUid: 'u_admin',
        deletedAt: null,
      },
    ],
    [
      'mem_other_ai',
      {
        id: 'mem_other_ai',
        chatId: 'chat_1',
        aiId: 'ai_ledger',
        key: 'split',
        text: 'Ledger tracks monthly splits.',
        sourceMessageId: 'm3',
        sourceUid: 'u_member',
        deletedAt: null,
      },
    ],
  ]);

  const audits: Array<{ action: string; actorUid: string; targetId: string }> = [];

  const store: MemoryRouteStore = {
    async setChatAiMemory({ chatId, aiId, uid, on }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (!chat.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      const ai = chatAis.get(`${chatId}:${aiId}`);
      if (!ai || ai.status !== 'active') throw new AppError('not_found', 'AI not in chat.', 404);
      if (ai.ownerId !== uid) throw new AppError('forbidden', 'Only owner can toggle memory.', 403);
      ai.memoryOn = on;
      audits.push({ action: 'chat_ai_memory_toggle', actorUid: uid, targetId: `${chatId}:${aiId}` });
      return { chatId, aiId, memoryOn: on };
    },
    async deleteChatMemory({ chatId, memoryId, uid, nowMs }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (!chat.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      const mem = memories.get(memoryId);
      if (!mem || mem.chatId !== chatId) throw new AppError('not_found', 'Memory not found.', 404);
      if (mem.deletedAt == null) mem.deletedAt = nowMs;
      audits.push({ action: 'memory_delete', actorUid: uid, targetId: memoryId });
      return { chatId, id: memoryId, deletedAt: new Date(nowMs).toISOString() };
    },
    async forgetAllChatMemories({ chatId, aiId, uid, nowMs }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (!chat.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      const ai = chatAis.get(`${chatId}:${aiId}`);
      const role = chat.roles[uid];
      const allowed = (ai && ai.ownerId === uid) || role === 'owner' || role === 'admin';
      if (!allowed) {
        throw new AppError('forbidden', 'Only AI owner or chat admin/owner can forget all.', 403);
      }
      let forgottenCount = 0;
      for (const mem of memories.values()) {
        if (mem.chatId === chatId && mem.aiId === aiId && mem.deletedAt == null) {
          mem.deletedAt = nowMs;
          forgottenCount += 1;
        }
      }
      audits.push({ action: 'memory_forget_all', actorUid: uid, targetId: `${chatId}:${aiId}` });
      return { chatId, aiId, forgottenCount };
    },
  };

  return { store, chatAis, memories, audits };
}

async function startTestServer(store: MemoryRouteStore) {
  const app = express();
  app.use(express.json());
  const fakeAuth = (req: Request, _res: Response, next: NextFunction) => {
    const uid = String(req.headers['x-test-uid'] || '');
    if (!uid) {
      next(new AppError('unauthenticated', 'Missing uid', 401));
      return;
    }
    (req as AuthenticatedRequest).uid = uid;
    next();
  };
  app.use('/api', createMemoryRouter({ store, authMiddleware: fakeAuth, nowFn: () => 1_750_000_000_000 }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function postJson(baseUrl: string, path: string, uid: string, body: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-uid': uid },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe('Task 15 — memory routes and post-reply extraction hook', () => {
  it('POST /api/chats/:id/ais/:aiId/memory enforces AI owner only and writes audit', async () => {
    const { store, chatAis, audits } = makeFakeMemoryStore();
    const srv = await startTestServer(store);
    try {
      const forbidden = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/memory', 'u_admin', { on: false });
      assert.equal(forbidden.status, 403);
      assert.equal(chatAis.get('chat_1:ai_atlas')?.memoryOn, true);

      const ok = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/memory', 'u_owner', { on: false });
      assert.equal(ok.status, 200);
      assert.equal((ok.json.data as { memoryOn: boolean }).memoryOn, false);
      assert.equal(chatAis.get('chat_1:ai_atlas')?.memoryOn, false);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].action, 'chat_ai_memory_toggle');
    } finally {
      await srv.close();
    }
  });

  it('POST /api/chats/:id/memories/delete allows any chat member and blocks non-members', async () => {
    const { store, memories, audits } = makeFakeMemoryStore();
    const srv = await startTestServer(store);
    try {
      const outsider = await postJson(srv.baseUrl, '/api/chats/chat_1/memories/delete', 'u_outsider', { id: 'mem_1' });
      assert.equal(outsider.status, 403);
      assert.equal(memories.get('mem_1')?.deletedAt, null);

      const memberOk = await postJson(srv.baseUrl, '/api/chats/chat_1/memories/delete', 'u_member', { id: 'mem_1' });
      assert.equal(memberOk.status, 200);
      assert.notEqual(memories.get('mem_1')?.deletedAt, null);
      assert.equal(audits[0].action, 'memory_delete');
      assert.equal(audits[0].actorUid, 'u_member');
    } finally {
      await srv.close();
    }
  });

  it('POST /api/chats/:id/memories/forget-all allows AI owner or chat admin/owner and scopes to that AI only', async () => {
    const { store, memories, audits } = makeFakeMemoryStore();
    const srv = await startTestServer(store);
    try {
      // Regular member cannot forget Atlas's facts (owned by u_owner)
      const memberDenied = await postJson(srv.baseUrl, '/api/chats/chat_1/memories/forget-all', 'u_member', {
        aiId: 'ai_atlas',
      });
      assert.equal(memberDenied.status, 403);

      // Chat admin CAN forget Atlas's facts
      const adminOk = await postJson(srv.baseUrl, '/api/chats/chat_1/memories/forget-all', 'u_admin', {
        aiId: 'ai_atlas',
      });
      assert.equal(adminOk.status, 200);
      assert.equal((adminOk.json.data as { forgottenCount: number }).forgottenCount, 2);
      assert.notEqual(memories.get('mem_1')?.deletedAt, null);
      assert.notEqual(memories.get('mem_2')?.deletedAt, null);
      // Ledger's memory untouched!
      assert.equal(memories.get('mem_other_ai')?.deletedAt, null);
      assert.equal(audits[0].action, 'memory_forget_all');

      // AI owner (even if regular chat member) CAN forget their own AI's facts
      const aiOwnerOk = await postJson(srv.baseUrl, '/api/chats/chat_1/memories/forget-all', 'u_member', {
        aiId: 'ai_ledger',
      });
      assert.equal(aiOwnerOk.status, 200);
      assert.equal((aiOwnerOk.json.data as { forgottenCount: number }).forgottenCount, 1);
      assert.notEqual(memories.get('mem_other_ai')?.deletedAt, null);
    } finally {
      await srv.close();
    }
  });

  it('runs purpose="memory" callModel only on every MEMORY_EVERY_N_REPLIES when both memoryOn and ownerAllowsMemory are true', async () => {
    let repliesSinceMemory = 0;
    let eligibility = { memoryOn: true, ownerAllowsMemory: true };
    const savedBatches: FilteredMemoryFact[][] = [];
    const modelPurposes: string[] = [];

    const chat: ChatDoc = {
      kind: 'group',
      title: 'Flat 4B',
      memberUids: ['u_owner', 'u_maya'],
      memberCount: 2,
      aiId: null,
      createdBy: 'u_owner',
      createdAt: 1000,
      lastMessageAt: 2000,
      lastPreview: { text: 'hi', fromName: 'Maya', ai: false },
      rules: {
        aiMentionOnly: false,
        onlyAdminsAddAIs: false,
        allowFights: false,
        aiPerHour: 20,
        quietHours: { on: false, start: '23:00', end: '08:00' },
        instructions: '',
      },
      summaries: { on: false, time: '09:00', writerAiId: null, includeVotes: false },
    };

    const bundle: LoadedAiProfileBundle = {
      aiDoc: {
        ownerId: 'u_owner',
        status: 'active',
        createdAt: 1000,
        version: 1,
      },
      aiPublic: {
        ownerId: 'u_owner',
        name: 'Atlas',
        role: 'Planner',
        about: 'Group planner',
        model: 'gemini-2.5-flash',
        avatarSeed: 'seed1',
        whoCanAsk: 'chats',
        listed: false,
      },
      aiPrivate: {
        ownerId: 'u_owner',
        personalityId: 'builtin_planner',
        dailyLimit: 50,
        warnAtPercent: 80,
        memoryDefault: true,
        defaultTrigger: 'mention',
        alwaysApprovedUids: [],
        keyId: null,
        maxTokens: 500,
        provider: 'hai',
        status: 'ok',
        error: null,
        resetsAt: 2000,
      },
      usedToday: 0,
      keyStatus: 'ok',
      breakerUntilMs: null,
    };

    const triggerMessage: MessageDoc & { id: string } = {
      id: 'msg_maya_5',
      kind: 'msg',
      senderId: 'u_maya',
      aiId: null,
      replyTo: null,
      clientId: 'c5',
      editedAt: null,
      aiHandled: true,
      blocks: [{ id: 'b1', type: 'text', text: '@Atlas inspection is Tuesday 28th at 10:00' }],
      createdAt: 2000,
      deletedAt: null,
    };

    const store: AiReplyStore = {
      async getChat() { return chat; },
      async claimMessageForAiWake() { return { claimed: true, message: triggerMessage }; },
      async getMessage() { return triggerMessage; },
      async loadWakeCandidates() { return []; },
      async createReplyApproval() { return { created: true, approvalId: 'a1' }; },
      async loadAiProfileBundle() { return bundle; },
      async resolvePersonalityInstructions() { return 'Be concise.'; },
      async buildAiContext() {
        return {
          aiName: 'Atlas',
          memories: [],
          messages: [{ role: 'user', text: 'Maya: @Atlas inspection is Tuesday 28th at 10:00' }],
          sourceMessages: [
            {
              id: 'msg_maya_5',
              senderId: 'u_maya',
              speaker: 'Maya',
              text: '@Atlas inspection is Tuesday 28th at 10:00',
              isAi: false,
            },
          ],
        };
      },
      async createRun() { return 'run_1'; },
      async getRun() {
        return {
          id: 'run_1',
          aiId: 'ai_atlas',
          aiName: 'Atlas',
          ownerId: 'u_owner',
          triggeredBy: 'u_maya',
          messageId: 'msg_maya_5',
          status: 'running',
          stoppedBy: null,
          startedAt: 2000,
          finishedAt: null,
        };
      },
      async stopRun() {
        return { chatId: 'chat_1', runId: 'run_1', aiId: 'ai_atlas', aiName: 'Atlas', status: 'stopped' };
      },
      async commitAiReplyBatch() {
        repliesSinceMemory += 1;
        return { messageId: `ai_msg_${repliesSinceMemory}`, repliesSinceMemory };
      },
      async getMemoryExtractionEligibility() {
        return eligibility;
      },
      async resetRepliesSinceMemory() {
        repliesSinceMemory = 0;
      },
      async saveExtractedMemories({ facts }) {
        savedBatches.push(facts);
        return { savedCount: facts.length, evictedCount: 0 };
      },
      async recordAiReplyFailure() {},
      async getAiCard() { return null; },
    };

    const callModelFn = async (params: CallModelInput): Promise<CallModelResult> => {
      modelPurposes.push(params.purpose);
      if (params.purpose === 'memory') {
        return {
          text: JSON.stringify({
            facts: [
              {
                key: 'inspection_time',
                text: 'Inspection is Tuesday the 28th at 10:00.',
                sourceMessageId: 'msg_maya_5',
              },
              {
                key: 'blocked_secret',
                text: 'Maya password is supersecret.',
                sourceMessageId: 'msg_maya_5',
              },
            ],
          }),
          tokensIn: 40,
          tokensOut: 30,
          provider: 'hai',
          model: 'gemini-2.5-flash',
          costEstimate: 0,
          costIsEstimate: true,
          aiName: 'Atlas',
          durationMs: 12,
        };
      }
      return {
        text: JSON.stringify({ blocks: [{ type: 'text', text: 'Noted for Tuesday.' }] }),
        tokensIn: 20,
        tokensOut: 15,
        provider: 'hai',
        model: 'gemini-2.5-flash',
        costEstimate: 0,
        costIsEstimate: true,
        aiName: 'Atlas',
        durationMs: 15,
      };
    };

    // Replies 1..4 should NOT trigger memory extraction
    for (let i = 1; i < MEMORY_EVERY_N_REPLIES; i++) {
      const outcome = await executeSingleAiReply(
        {
          chatId: 'chat_1',
          chat,
          aiId: 'ai_atlas',
          message: triggerMessage,
        },
        { store, callModelFn, nowFn: () => 2000 + i }
      );
      assert.equal(outcome.status, 'posted');
    }
    assert.equal(modelPurposes.filter((p) => p === 'memory').length, 0);
    assert.equal(savedBatches.length, 0);

    // Reply #5 triggers memory extraction, resets counter, filters sensitive fact, and stores sourceUid
    const fifth = await executeSingleAiReply(
      {
        chatId: 'chat_1',
        chat,
        aiId: 'ai_atlas',
        message: triggerMessage,
      },
      { store, callModelFn, nowFn: () => 3000 }
    );
    assert.equal(fifth.status, 'posted');
    assert.equal(repliesSinceMemory, 0);
    assert.equal(modelPurposes.filter((p) => p === 'memory').length, 1);
    assert.equal(savedBatches.length, 1);
    assert.equal(savedBatches[0].length, 1);
    assert.equal(savedBatches[0][0].key, 'inspection_time');
    assert.equal(savedBatches[0][0].sourceUid, 'u_maya');

    // When ownerAllowsMemory is false, even at counter >= 5 memory extraction is skipped
    eligibility = { memoryOn: true, ownerAllowsMemory: false };
    repliesSinceMemory = MEMORY_EVERY_N_REPLIES - 1;
    await executeSingleAiReply(
      {
        chatId: 'chat_1',
        chat,
        aiId: 'ai_atlas',
        message: triggerMessage,
      },
      { store, callModelFn, nowFn: () => 4000 }
    );
    assert.equal(modelPurposes.filter((p) => p === 'memory').length, 1);

    // When memoryOn is false, memory extraction is skipped
    eligibility = { memoryOn: false, ownerAllowsMemory: true };
    repliesSinceMemory = MEMORY_EVERY_N_REPLIES - 1;
    await executeSingleAiReply(
      {
        chatId: 'chat_1',
        chat,
        aiId: 'ai_atlas',
        message: triggerMessage,
      },
      { store, callModelFn, nowFn: () => 5000 }
    );
    assert.equal(modelPurposes.filter((p) => p === 'memory').length, 1);
  });
});
