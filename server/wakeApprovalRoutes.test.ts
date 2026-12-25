import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import { ONLINE_WINDOW_SECONDS } from '../src/config';
import type {
  AiApprovalPolicy,
  AiScheduleConfig,
  ApprovalItemDoc,
  ChatAiTriggerModeStrict,
  ProfileDoc,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import {
  createWakeApprovalRouter,
  type WakeApprovalStore,
} from './routes/wakeApprovalRoutes';

interface FakeChatAiState {
  ownerId: string;
  triggerMode: ChatAiTriggerModeStrict;
  keywords: string[];
  schedule: AiScheduleConfig | null;
  approvalPolicy: AiApprovalPolicy;
  approvedUids: string[];
  botModeOn: boolean;
}

interface FakeState {
  nowMs: number;
  profiles: Map<string, ProfileDoc>;
  chatAis: Map<string, FakeChatAiState>;
  alwaysApproved: Map<string, { ownerId: string; uids: string[] }>;
  approvals: Map<
    string,
    {
      ownerUid: string;
      doc: Omit<ApprovalItemDoc, 'createdAt' | 'decidedAt' | 'expiresAt'> & {
        expiresAtMs: number;
      };
    }
  >;
  ownerLastActiveMs: Map<string, number>;
  aiUsedToday: Map<string, { used: number; limit: number }>;
  consentCalls: Array<{ chatId: string; aiId: string; uid: string; answer: 'yes' | 'no' }>;
  replyApprovedCalls: Array<{ chatId: string; messageId: string | null; aiId: string }>;
}

function createFakeWakeStore(state: FakeState): WakeApprovalStore {
  return {
    async getProfile(uid) {
      return state.profiles.get(uid) ?? null;
    },

    async updateChatAiSettings({ chatId, aiId, callerUid, patch }) {
      const key = `${chatId}:${aiId}`;
      const existing = state.chatAis.get(key);
      if (!existing) {
        throw new AppError('not_found', 'AI is not in this chat.', 404);
      }
      if (existing.ownerId !== callerUid) {
        throw new AppError('forbidden', 'Only the AI owner can change chat AI settings.', 403);
      }
      if (patch.triggerMode === 'every' && !existing.botModeOn) {
        throw new AppError(
          'needs_bot_mode',
          'Trigger mode "every" requires bot mode to be enabled.',
          400
        );
      }

      if (patch.triggerMode !== undefined) existing.triggerMode = patch.triggerMode;
      if (patch.keywords !== undefined) existing.keywords = patch.keywords;
      if (patch.schedule !== undefined) existing.schedule = patch.schedule;
      if (patch.approvalPolicy !== undefined) existing.approvalPolicy = patch.approvalPolicy;

      return {
        chatId,
        aiId,
        triggerMode: existing.triggerMode,
        keywords: existing.keywords,
        schedule: existing.schedule,
        approvalPolicy: existing.approvalPolicy,
        approvedUids: [...existing.approvedUids],
      };
    },

    async decideApproval({ uid, id, decision, nowMs }) {
      const entry = state.approvals.get(`${uid}:${id}`);
      if (!entry) {
        throw new AppError('not_found', 'Approval item not found.', 404);
      }
      if (entry.doc.status !== 'pending') {
        throw new AppError('already_decided', 'Approval has already been decided.', 409);
      }
      if (entry.doc.expiresAtMs <= nowMs) {
        entry.doc.status = 'expired';
        throw new AppError('expired', 'Approval item has expired.', 410);
      }

      if (entry.doc.kind === 'consent') {
        const answer: 'yes' | 'no' = decision === 'dismiss' ? 'no' : 'yes';
        entry.doc.status = decision === 'dismiss' ? 'dismissed' : 'approved';
        state.consentCalls.push({
          chatId: entry.doc.chatId,
          aiId: entry.doc.aiId,
          uid,
          answer,
        });
        return {
          id,
          kind: 'consent',
          decision,
          status: entry.doc.status,
          chatId: entry.doc.chatId,
          aiId: entry.doc.aiId,
        };
      }

      if (decision === 'dismiss') {
        entry.doc.status = 'dismissed';
        return {
          id,
          kind: 'reply',
          decision,
          status: 'dismissed',
          chatId: entry.doc.chatId,
          aiId: entry.doc.aiId,
          replyScheduled: false,
          addedToApprovedUids: false,
        };
      }

      entry.doc.status = decision === 'always' ? 'always' : 'approved';
      const chatAi = state.chatAis.get(`${entry.doc.chatId}:${entry.doc.aiId}`);
      let addedToApprovedUids = false;
      if (decision === 'always' && chatAi && !chatAi.approvedUids.includes(entry.doc.requesterUid)) {
        chatAi.approvedUids.push(entry.doc.requesterUid);
        addedToApprovedUids = true;
      }

      const lastActive = state.ownerLastActiveMs.get(uid) ?? 0;
      const ownerActive = nowMs - lastActive <= ONLINE_WINDOW_SECONDS * 1000;
      const usage = state.aiUsedToday.get(entry.doc.aiId) ?? { used: 0, limit: 50 };
      const underLimit = usage.used < usage.limit;
      const replyScheduled = ownerActive && underLimit;

      if (replyScheduled) {
        state.replyApprovedCalls.push({
          chatId: entry.doc.chatId,
          messageId: entry.doc.messageId,
          aiId: entry.doc.aiId,
        });
      }

      return {
        id,
        kind: 'reply',
        decision,
        status: entry.doc.status,
        chatId: entry.doc.chatId,
        aiId: entry.doc.aiId,
        replyScheduled,
        addedToApprovedUids,
      };
    },

    async updateAlwaysApproved({ aiId, callerUid, targetUid, action }) {
      const entry = state.alwaysApproved.get(aiId);
      if (!entry) throw new AppError('not_found', 'AI not found.', 404);
      if (entry.ownerId !== callerUid) {
        throw new AppError('forbidden', 'Only the AI owner can manage Always approved.', 403);
      }
      if (action === 'add') {
        if (!entry.uids.includes(targetUid)) entry.uids.push(targetUid);
      } else {
        entry.uids = entry.uids.filter((u) => u !== targetUid);
      }
      return { aiId, alwaysApprovedUids: [...entry.uids] };
    },
  };
}

async function startTestServer(store: WakeApprovalStore, nowMs: () => number) {
  const app = express();
  app.use(express.json());
  const fakeAuth: RequestHandler = (req, _res, next) => {
    const uid = String(req.header('x-test-uid') || 'u_owner');
    (req as AuthenticatedRequest).uid = uid;
    next();
  };
  app.use('/api', createWakeApprovalRouter({ store, authMiddleware: fakeAuth, now: nowMs }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function postJson(baseUrl: string, path: string, uid: string, body: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-uid': uid },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('POST /api/chats/:id/ais/:aiId/settings enforces owner-only, needs_bot_mode, keywords, and schedule validation', async () => {
  const nowMs = Date.UTC(2026, 4, 10, 12, 0, 0);
  const state: FakeState = {
    nowMs,
    profiles: new Map(),
    chatAis: new Map([
      [
        'chat_1:ai_atlas',
        {
          ownerId: 'u_lena',
          triggerMode: 'mention',
          keywords: [],
          schedule: null,
          approvalPolicy: 'unapproved',
          approvedUids: [],
          botModeOn: false,
        },
      ],
    ]),
    alwaysApproved: new Map(),
    approvals: new Map(),
    ownerLastActiveMs: new Map([['u_lena', nowMs - 10_000]]),
    aiUsedToday: new Map(),
    consentCalls: [],
    replyApprovedCalls: [],
  };

  const srv = await startTestServer(createFakeWakeStore(state), () => state.nowMs);
  try {
    // Non-owner is refused with 403
    const nonOwner = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_maya', {
      triggerMode: 'reply',
    });
    assert.equal(nonOwner.status, 403);
    assert.equal(nonOwner.json.code, 'forbidden');

    // 'every' without bot mode is refused with 'needs_bot_mode'
    const needsBot = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'every',
    });
    assert.equal(needsBot.status, 400);
    assert.equal(needsBot.json.code, 'needs_bot_mode');

    // Too many keywords (>10) or keyword too short (<2 chars) fails validation
    const tooManyKw = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'keywords',
      keywords: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10', 'k11'],
    });
    assert.equal(tooManyKw.status, 400);
    assert.equal(tooManyKw.json.code, 'validation_error');

    const shortKw = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'keywords',
      keywords: ['a'],
    });
    assert.equal(shortKw.status, 400);

    // Invalid schedule time rejected
    const badSched = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'schedule',
      schedule: { days: [1, 3], time: '25:99', tz: 'UTC' },
    });
    assert.equal(badSched.status, 400);

    // Valid keywords + approvalPolicy succeeds
    const valid = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'keywords',
      keywords: ['budget', 'invoice'],
      approvalPolicy: 'everyone',
      schedule: { days: [1, 2, 3, 4, 5], time: '09:30', tz: 'UTC' },
    });
    assert.equal(valid.status, 200);
    assert.equal(valid.json.ok, true);
    assert.equal(valid.json.data.triggerMode, 'keywords');
    assert.deepEqual(valid.json.data.keywords, ['budget', 'invoice']);
    assert.equal(valid.json.data.approvalPolicy, 'everyone');

    // Turning botModeOn allows triggerMode: 'every'
    state.chatAis.get('chat_1:ai_atlas')!.botModeOn = true;
    const everyOk = await postJson(srv.baseUrl, '/api/chats/chat_1/ais/ai_atlas/settings', 'u_lena', {
      triggerMode: 'every',
    });
    assert.equal(everyOk.status, 200);
    assert.equal(everyOk.json.data.triggerMode, 'every');
  } finally {
    await srv.close();
  }
});

test('POST /api/approvals/decide handles approve, always (updating approvedUids), dismiss, consent delegation, and expiry', async () => {
  const nowMs = Date.UTC(2026, 4, 10, 12, 0, 0);
  const state: FakeState = {
    nowMs,
    profiles: new Map([
      [
        'u_lena',
        {
          displayName: 'Lena',
          username: 'lena',
          photoUrl: null,
          bio: '',
          searchable: true,
          deleted: false,
        },
      ],
    ]),
    chatAis: new Map([
      [
        'chat_1:ai_atlas',
        {
          ownerId: 'u_lena',
          triggerMode: 'mention',
          keywords: [],
          schedule: null,
          approvalPolicy: 'unapproved',
          approvedUids: [],
          botModeOn: false,
        },
      ],
    ]),
    alwaysApproved: new Map([['ai_atlas', { ownerId: 'u_lena', uids: [] }]]),
    approvals: new Map([
      [
        'u_lena:apr_always',
        {
          ownerUid: 'u_lena',
          doc: {
            kind: 'reply',
            requesterUid: 'u_maya',
            aiId: 'ai_atlas',
            chatId: 'chat_1',
            messageId: 'msg_1',
            snippet: '@Atlas compare quotes',
            status: 'pending',
            expiresAtMs: nowMs + 3_600_000,
          },
        },
      ],
      [
        'u_lena:apr_dismiss',
        {
          ownerUid: 'u_lena',
          doc: {
            kind: 'reply',
            requesterUid: 'u_sam',
            aiId: 'ai_atlas',
            chatId: 'chat_1',
            messageId: 'msg_2',
            snippet: '@Atlas help',
            status: 'pending',
            expiresAtMs: nowMs + 3_600_000,
          },
        },
      ],
      [
        'u_lena:apr_consent',
        {
          ownerUid: 'u_lena',
          doc: {
            kind: 'consent',
            requesterUid: 'u_maya',
            aiId: 'ai_sage',
            chatId: 'chat_2',
            messageId: null,
            snippet: 'Maya wants to add Sage',
            status: 'pending',
            expiresAtMs: nowMs + 3_600_000,
          },
        },
      ],
      [
        'u_lena:apr_expired',
        {
          ownerUid: 'u_lena',
          doc: {
            kind: 'reply',
            requesterUid: 'u_sam',
            aiId: 'ai_atlas',
            chatId: 'chat_1',
            messageId: 'msg_3',
            snippet: 'old',
            status: 'pending',
            expiresAtMs: nowMs - 1000,
          },
        },
      ],
    ]),
    ownerLastActiveMs: new Map([['u_lena', nowMs - 30_000]]),
    aiUsedToday: new Map([['ai_atlas', { used: 3, limit: 50 }]]),
    consentCalls: [],
    replyApprovedCalls: [],
  };

  const srv = await startTestServer(createFakeWakeStore(state), () => state.nowMs);
  try {
    // 'always' approves, schedules reply hook, and adds requesterUid to approvedUids
    const alwaysRes = await postJson(srv.baseUrl, '/api/approvals/decide', 'u_lena', {
      id: 'apr_always',
      decision: 'always',
    });
    assert.equal(alwaysRes.status, 200);
    assert.equal(alwaysRes.json.data.status, 'always');
    assert.equal(alwaysRes.json.data.replyScheduled, true);
    assert.equal(alwaysRes.json.data.addedToApprovedUids, true);
    assert.deepEqual(state.chatAis.get('chat_1:ai_atlas')!.approvedUids, ['u_maya']);
    assert.equal(state.replyApprovedCalls.length, 1);

    // 'dismiss' closes without scheduling reply
    const dismissRes = await postJson(srv.baseUrl, '/api/approvals/decide', 'u_lena', {
      id: 'apr_dismiss',
      decision: 'dismiss',
    });
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.json.data.status, 'dismissed');
    assert.equal(state.replyApprovedCalls.length, 1);

    // 'consent' delegates to Task 12 consent handler
    const consentRes = await postJson(srv.baseUrl, '/api/approvals/decide', 'u_lena', {
      id: 'apr_consent',
      decision: 'approve',
    });
    assert.equal(consentRes.status, 200);
    assert.equal(consentRes.json.data.kind, 'consent');
    assert.equal(state.consentCalls.length, 1);
    assert.deepEqual(state.consentCalls[0], {
      chatId: 'chat_2',
      aiId: 'ai_sage',
      uid: 'u_lena',
      answer: 'yes',
    });

    // Expired item returns 410
    const expRes = await postJson(srv.baseUrl, '/api/approvals/decide', 'u_lena', {
      id: 'apr_expired',
      decision: 'approve',
    });
    assert.equal(expRes.status, 410);
    assert.equal(expRes.json.code, 'expired');

    // Another user cannot decide u_lena's approval
    const wrongUser = await postJson(srv.baseUrl, '/api/approvals/decide', 'u_maya', {
      id: 'apr_always',
      decision: 'approve',
    });
    assert.equal(wrongUser.status, 404);

    // POST /api/ais/:id/always-approved adds and removes uids (owner only)
    const addAlways = await postJson(srv.baseUrl, '/api/ais/ai_atlas/always-approved', 'u_lena', {
      uid: 'u_dev',
      action: 'add',
    });
    assert.equal(addAlways.status, 200);
    assert.deepEqual(addAlways.json.data.alwaysApprovedUids, ['u_dev']);

    const remAlways = await postJson(srv.baseUrl, '/api/ais/ai_atlas/always-approved', 'u_lena', {
      uid: 'u_dev',
      action: 'remove',
    });
    assert.equal(remAlways.status, 200);
    assert.deepEqual(remAlways.json.data.alwaysApprovedUids, []);
  } finally {
    await srv.close();
  }
});
