import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import type {
  AiConsentChoice,
  ApprovalItemDoc,
  ChatAiConsentSummary,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  ChatRulesConfig,
  ConsentDoc,
  ProfileDoc,
  RemoveChatAiResponse,
  TickExpirySummary,
  UserDoc,
} from '../src/types';
import {
  APPROVAL_EXPIRY_MS,
  buildConsentApprovalId,
  canAiReadMessage,
  canRemoveAiFromChat,
  computeChatHasAI,
  computeChatHasPendingAI,
  evaluateInitialConsents,
  formatActiveJoinSystemMessage,
  formatDeclinedJoinSystemMessage,
  formatExpiredJoinSystemMessage,
  formatPendingAddSystemMessage,
  formatWithdrawSystemMessage,
  haveAllMembersConsented,
  isAiNameTakenInChat,
  toMillis,
} from './lib/aiConsent';
import { canManageGroup } from './lib/chatValidation';
import { AppError, errorHandler } from './lib/errors';
import { createAiConsentRouter, type AiConsentStore } from './routes/aiConsentRoutes';
import type { AuthenticatedRequest } from './lib/auth';

interface InMemoryAiRecord {
  id: string;
  ownerId: string;
  name: string;
  role: string;
  model: string;
  status: 'active' | 'deleted';
}

function makeRules(onlyAdminsAddAIs: boolean): ChatRulesConfig {
  return {
    aiMentionOnly: true,
    quietHours: { on: false, start: '22:00', end: '07:00' },
    allowFights: true,
    onlyAdminsAddAIs,
    aiPerHour: 30,
    instructions: '',
  };
}

function makeTestStore() {
  const profiles = new Map<string, ProfileDoc>();
  const users = new Map<string, UserDoc>();
  const ais = new Map<string, InMemoryAiRecord>();
  const chats = new Map<string, ChatDoc>();
  const members = new Map<string, Map<string, ChatMemberDoc>>();
  const chatAis = new Map<string, Map<string, ChatAiDoc>>();
  const dmFavs = new Set<string>(); // `${uid}:${ownerUid}`
  const approvals = new Map<string, Map<string, ApprovalItemDoc>>();
  const consentLedger: ConsentDoc[] = [];
  const systemMessages = new Map<string, string[]>();

  const pushSystem = (chatId: string, text: string) => {
    const arr = systemMessages.get(chatId) ?? [];
    arr.push(text);
    systemMessages.set(chatId, arr);
  };

  const upsertApproval = (uid: string, approvalId: string, doc: ApprovalItemDoc) => {
    let map = approvals.get(uid);
    if (!map) {
      map = new Map();
      approvals.set(uid, map);
    }
    map.set(approvalId, doc);
  };

  const dismissAllApprovals = (chatId: string, aiId: string, memberUids: string[], nowMs: number) => {
    const approvalId = buildConsentApprovalId(chatId, aiId);
    for (const uid of memberUids) {
      const existing = approvals.get(uid)?.get(approvalId);
      if (existing) {
        approvals.get(uid)!.set(approvalId, { ...existing, status: 'dismissed', decidedAt: nowMs });
      }
    }
  };

  const recomputeChatFlags = (chatId: string) => {
    const chat = chats.get(chatId);
    if (!chat) return;
    const list = Array.from(chatAis.get(chatId)?.values() ?? []);
    chat.hasAI = computeChatHasAI(list);
    chat.hasPendingAI = computeChatHasPendingAI(list);
  };

  const toSummary = (chatId: string, aiId: string, doc: ChatAiDoc): ChatAiConsentSummary => {
    const pendingUids = Object.entries(doc.consents)
      .filter(([, v]) => v === 'pending')
      .map(([k]) => k);
    return {
      chatId,
      aiId,
      aiName: doc.aiName || 'AI',
      ownerId: doc.ownerId,
      status: doc.status,
      consents: { ...doc.consents },
      activeSinceMs: doc.activeSince ? toMillis(doc.activeSince) : null,
      expiresAtMs: doc.expiresAt ? toMillis(doc.expiresAt) : null,
      pendingUids,
      hasAI: Boolean(chats.get(chatId)?.hasAI),
    };
  };

  const store: AiConsentStore = {
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },

    async addAiToChat({ chatId, aiId, callerUid, callerName, nowMs }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (chat.kind === 'ai') {
        throw new AppError('invalid_chat_kind', 'Cannot add AI to AI chat.', 400);
      }
      const callerMember = members.get(chatId)?.get(callerUid);
      if (!callerMember || !chat.memberUids.includes(callerUid)) {
        throw new AppError('forbidden', 'Not a member.', 403);
      }
      if (chat.kind === 'group' && chat.rules?.onlyAdminsAddAIs && !canManageGroup(callerMember.role)) {
        throw new AppError('forbidden', 'Only admins can add AIs.', 403);
      }
      const ai = ais.get(aiId);
      if (!ai || ai.status !== 'active') {
        throw new AppError('not_found', 'AI not found.', 404);
      }
      if (ai.ownerId !== callerUid) {
        throw new AppError('forbidden', 'You can only add AIs you own.', 403);
      }

      let cAis = chatAis.get(chatId);
      if (!cAis) {
        cAis = new Map();
        chatAis.set(chatId, cAis);
      }
      const existingEntry = cAis.get(aiId);
      if (existingEntry && (existingEntry.status === 'active' || existingEntry.status === 'pending')) {
        throw new AppError('already_in_chat', 'AI is already in chat.', 409);
      }
      const existingList = Array.from(cAis.entries()).map(([id, d]) => ({
        aiId: id,
        aiName: d.aiName,
        status: d.status,
      }));
      if (isAiNameTakenInChat(ai.name, aiId, existingList)) {
        throw new AppError('name_taken', 'Name already taken in chat.', 409);
      }

      const memberPreferences: Record<
        string,
        { aisJoinMyChats?: UserDoc['privacy']['aisJoinMyChats']; favouritedOwnerDm?: boolean }
      > = {};
      for (const uid of chat.memberUids) {
        if (uid === callerUid) continue;
        memberPreferences[uid] = {
          aisJoinMyChats: users.get(uid)?.privacy?.aisJoinMyChats ?? 'ask',
          favouritedOwnerDm: dmFavs.has(`${uid}:${callerUid}`),
        };
      }

      const evaluated = evaluateInitialConsents({
        chatKind: chat.kind,
        memberUids: chat.memberUids,
        ownerUid: callerUid,
        memberPreferences,
      });

      const status = evaluated.allAgreed ? 'active' : 'pending';
      const expiresAt = evaluated.allAgreed ? null : nowMs + APPROVAL_EXPIRY_MS;
      const doc: ChatAiDoc = {
        aiId,
        aiName: ai.name,
        ownerId: callerUid,
        addedBy: callerUid,
        status,
        consents: evaluated.consents,
        activeSince: evaluated.allAgreed ? nowMs : null,
        requestedAt: nowMs,
        expiresAt,
        declinedReason: null,
        triggerMode: 'mention',
        keywords: [],
        schedule: null,
        approvalPolicy: 'unapproved',
        approvedUids: [callerUid],
        memoryOn: false,
        botMode: {
          on: false,
          startConversations: false,
          createTasks: false,
          reactVotes: false,
          replyUnaddressed: false,
          postsPerDay: 0,
        },
        mutedUids: [],
      };
      cAis.set(aiId, doc);
      recomputeChatFlags(chatId);

      const approvalId = buildConsentApprovalId(chatId, aiId);
      for (const pendingUid of evaluated.pendingUids) {
        upsertApproval(pendingUid, approvalId, {
          kind: 'consent',
          chatId,
          aiId,
          requesterUid: callerUid,
          messageId: null,
          snippet: `${callerName} wants to add ${ai.name}`,
          status: 'pending',
          createdAt: nowMs,
          decidedAt: null,
          expiresAt: expiresAt!,
        });
      }

      pushSystem(
        chatId,
        evaluated.allAgreed
          ? formatActiveJoinSystemMessage(ai.name)
          : formatPendingAddSystemMessage(callerName, ai.name, evaluated.pendingUids.length)
      );

      return toSummary(chatId, aiId, doc);
    },

    async answerConsent({ chatId, aiId, uid, answer, nowMs }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (!chat.memberUids.includes(uid) || !members.get(chatId)?.has(uid)) {
        throw new AppError('forbidden', 'Only chat members may answer consent.', 403);
      }
      const doc = chatAis.get(chatId)?.get(aiId);
      if (!doc) throw new AppError('not_found', 'AI not found in chat.', 404);

      if (doc.status === 'pending' && doc.expiresAt && nowMs >= toMillis(doc.expiresAt)) {
        doc.status = 'declined';
        doc.declinedReason = 'expired';
        dismissAllApprovals(chatId, aiId, chat.memberUids, nowMs);
        recomputeChatFlags(chatId);
        pushSystem(chatId, formatExpiredJoinSystemMessage(doc.aiName || 'AI'));
        throw new AppError('consent_expired', 'Consent request expired.', 410);
      }

      if (doc.status === 'declined' || doc.status === 'removed') {
        throw new AppError('consent_closed', 'Consent request is closed.', 409);
      }

      const nextConsents: Record<string, AiConsentChoice> = { ...doc.consents, [uid]: answer };
      doc.consents = nextConsents;
      consentLedger.push({
        uid,
        type: 'ai_join_chat',
        chatId,
        aiId,
        grantedAt: nowMs,
        revokedAt: answer === 'no' ? nowMs : null,
      });

      const approvalId = buildConsentApprovalId(chatId, aiId);
      const userAppr = approvals.get(uid)?.get(approvalId);
      if (userAppr) {
        approvals.get(uid)!.set(approvalId, {
          ...userAppr,
          status: answer === 'yes' ? 'approved' : 'dismissed',
          decidedAt: nowMs,
        });
      }

      if (doc.status === 'pending') {
        if (answer === 'no') {
          doc.status = 'declined';
          doc.declinedReason = 'declined';
          dismissAllApprovals(chatId, aiId, chat.memberUids, nowMs);
          pushSystem(chatId, formatDeclinedJoinSystemMessage(doc.aiName || 'AI'));
        } else if (haveAllMembersConsented(chat.memberUids, nextConsents)) {
          doc.status = 'active';
          doc.activeSince = nowMs;
          doc.expiresAt = null;
          dismissAllApprovals(chatId, aiId, chat.memberUids, nowMs);
          pushSystem(chatId, formatActiveJoinSystemMessage(doc.aiName || 'AI'));
        }
      }

      recomputeChatFlags(chatId);
      return toSummary(chatId, aiId, doc);
    },

    async withdrawConsent({ chatId, aiId, uid, memberName, nowMs }) {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'Only chat members may withdraw consent.', 403);
      }
      const doc = chatAis.get(chatId)?.get(aiId);
      if (!doc || (doc.status !== 'active' && doc.status !== 'pending')) {
        throw new AppError('not_found', 'AI is not in chat.', 404);
      }
      if (doc.consents[uid] !== 'yes') {
        throw new AppError('not_consented', 'You have not previously consented.', 409);
      }

      doc.consents[uid] = 'no';
      consentLedger.push({
        uid,
        type: 'ai_join_chat_withdraw',
        chatId,
        aiId,
        grantedAt: nowMs,
        revokedAt: nowMs,
      });
      pushSystem(chatId, formatWithdrawSystemMessage(memberName, doc.aiName || 'AI'));
      recomputeChatFlags(chatId);
      return toSummary(chatId, aiId, doc);
    },

    async removeAiFromChat({ chatId, aiId, actorUid, actorName, nowMs }): Promise<RemoveChatAiResponse> {
      const chat = chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      const actorMember = members.get(chatId)?.get(actorUid);
      if (!actorMember || !chat.memberUids.includes(actorUid)) {
        throw new AppError('forbidden', 'Not a member.', 403);
      }
      const doc = chatAis.get(chatId)?.get(aiId);
      if (!doc || doc.status === 'removed') {
        throw new AppError('not_found', 'AI not in chat.', 404);
      }
      if (
        !canRemoveAiFromChat({
          actorUid,
          actorRole: actorMember.role,
          aiOwnerUid: doc.ownerId,
        })
      ) {
        throw new AppError('forbidden', 'Only AI owner or chat admin can remove.', 403);
      }

      doc.status = 'removed';
      doc.removedAt = nowMs;
      doc.removedBy = actorUid;
      dismissAllApprovals(chatId, aiId, chat.memberUids, nowMs);
      recomputeChatFlags(chatId);
      pushSystem(chatId, `${actorName} removed ${doc.aiName || 'AI'} from the chat`);
      return {
        chatId,
        aiId,
        aiName: doc.aiName || 'AI',
        status: 'removed',
        hasAI: Boolean(chat.hasAI),
      };
    },

    async expirePendingConsents(nowMs): Promise<TickExpirySummary> {
      const expiredAis: Array<{ chatId: string; aiId: string }> = [];
      for (const [chatId, chat] of chats.entries()) {
        if (!chat.hasPendingAI) continue;
        const cAis = chatAis.get(chatId);
        if (!cAis) continue;
        for (const [aiId, doc] of cAis.entries()) {
          if (doc.status === 'pending' && doc.expiresAt && nowMs >= toMillis(doc.expiresAt)) {
            doc.status = 'declined';
            doc.declinedReason = 'expired';
            dismissAllApprovals(chatId, aiId, chat.memberUids, nowMs);
            pushSystem(chatId, formatExpiredJoinSystemMessage(doc.aiName || 'AI'));
            expiredAis.push({ chatId, aiId });
          }
        }
        recomputeChatFlags(chatId);
      }
      return { expiredCount: expiredAis.length, expiredAis };
    },
  };

  return {
    store,
    profiles,
    users,
    ais,
    chats,
    members,
    chatAis,
    dmFavs,
    approvals,
    consentLedger,
    systemMessages,
  };
}

function makeUser(aisJoinMyChats: UserDoc['privacy']['aisJoinMyChats'] = 'ask'): UserDoc {
  return {
    createdAt: 1,
    lastActiveAt: 1,
    status: 'active',
    deleteAt: null,
    plan: 'free',
    ageConfirmedAt: 1,
    privacy: {
      lastSeen: 'contacts',
      addToGroups: 'everyone',
      messageMe: 'everyone',
      readReceipts: true,
      aisJoinMyChats,
      aisRememberFacts: true,
    },
    notifications: {
      messages: true,
      privateChats: true,
      aiReplies: true,
      aiOwnerAlerts: true,
      approvals: true,
      limitWarnings: true,
      keyErrors: true,
      quietHours: { on: false, start: '22:00', end: '07:00' },
      paused: false,
    },
  };
}

async function startTestServer(
  store: AiConsentStore,
  clock: { now: number }
): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  app.use(express.json());
  const fakeAuth: express.RequestHandler = (req, _res, next) => {
    const uid = req.header('x-test-uid');
    if (!uid) {
      next(new AppError('unauthenticated', 'Missing uid', 401));
      return;
    }
    (req as AuthenticatedRequest).uid = uid;
    next();
  };
  app.use('/api', createAiConsentRouter({ store, authMiddleware: fakeAuth, now: () => clock.now }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function postJson(baseUrl: string, path: string, uid: string, body: unknown = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-uid': uid },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('Task 12 routes: full add -> consent -> activate -> withdraw -> remove lifecycle', async () => {
  const ctx = makeTestStore();
  const clock = { now: 1_700_000_000_000 };

  ctx.profiles.set('u_maya', { displayName: 'Maya', username: 'maya', photoUrl: null, deleted: false });
  ctx.profiles.set('u_alex', { displayName: 'Alex', username: 'alex', photoUrl: null, deleted: false });
  ctx.profiles.set('u_sam', { displayName: 'Sam', username: 'sam', photoUrl: null, deleted: false });
  ctx.users.set('u_maya', makeUser('ask'));
  ctx.users.set('u_alex', makeUser('auto_favourites'));
  ctx.users.set('u_sam', makeUser('ask'));
  ctx.dmFavs.add('u_alex:u_maya');

  ctx.ais.set('ai_sage', {
    id: 'ai_sage',
    ownerId: 'u_maya',
    name: 'Sage',
    role: 'Research',
    model: 'gemini-2.5-flash',
    status: 'active',
  });
  ctx.ais.set('ai_sage_dup', {
    id: 'ai_sage_dup',
    ownerId: 'u_alex',
    name: 'sage',
    role: 'Helper',
    model: 'gemini-2.5-flash',
    status: 'active',
  });

  ctx.chats.set('chat_grp', {
    kind: 'group',
    title: 'Flat 4B',
    memberUids: ['u_maya', 'u_alex', 'u_sam'],
    memberCount: 3,
    aiId: null,
    createdBy: 'u_maya',
    createdAt: 1,
    lastMessageAt: 1,
    lastPreview: { text: '', fromName: '', ai: false },
    hasAI: false,
    hasPendingAI: false,
    rules: makeRules(false),
    summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
  });
  ctx.members.set(
    'chat_grp',
    new Map([
      ['u_maya', { role: 'owner', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
      ['u_alex', { role: 'admin', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
      ['u_sam', { role: 'member', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
    ])
  );

  const srv = await startTestServer(ctx.store, clock);
  try {
    // 1. Maya adds Sage: Maya=yes, Alex=yes (auto_favourites + fav DM), Sam=pending
    const addRes = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/add', 'u_maya', { aiId: 'ai_sage' });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.json.data.status, 'pending');
    assert.deepEqual(addRes.json.data.pendingUids, ['u_sam']);
    assert.deepEqual(addRes.json.data.consents, { u_maya: 'yes', u_alex: 'yes', u_sam: 'pending' });
    assert.equal(ctx.chats.get('chat_grp')!.hasAI, false);
    assert.equal(ctx.chats.get('chat_grp')!.hasPendingAI, true);
    assert.equal(ctx.approvals.get('u_sam')?.get('consent_chat_grp_ai_sage')?.kind, 'consent');
    assert.equal(ctx.approvals.get('u_alex')?.has('consent_chat_grp_ai_sage') ?? false, false);

    // 2. Name collision ('sage' vs 'Sage') is rejected with 'name_taken'
    const dupRes = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/add', 'u_alex', { aiId: 'ai_sage_dup' });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.json.code, 'name_taken');

    // 3. Sam agrees -> Sage activates, activeSinceMs is set, chats.hasAI becomes true
    clock.now += 10_000;
    const agreeRes = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/ai_sage/consent', 'u_sam', { answer: 'yes' });
    assert.equal(agreeRes.status, 200);
    assert.equal(agreeRes.json.data.status, 'active');
    assert.equal(agreeRes.json.data.activeSinceMs, clock.now);
    assert.equal(ctx.chats.get('chat_grp')!.hasAI, true);
    assert.equal(ctx.chats.get('chat_grp')!.hasPendingAI, false);

    // Read boundary: Sage cannot read messages before activeSince, CAN read Sam's messages at/after activeSince
    const chatAiDoc = ctx.chatAis.get('chat_grp')!.get('ai_sage')!;
    assert.equal(canAiReadMessage(chatAiDoc, { senderId: 'u_sam', createdAt: clock.now - 1 }), false);
    assert.equal(canAiReadMessage(chatAiDoc, { senderId: 'u_sam', createdAt: clock.now }), true);

    // 4. Sam withdraws consent -> consents['u_sam'] becomes 'no', Sage can no longer read Sam's messages
    clock.now += 5_000;
    const withdrawRes = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/ai_sage/withdraw', 'u_sam', {});
    assert.equal(withdrawRes.status, 200);
    assert.equal(withdrawRes.json.data.consents.u_sam, 'no');
    assert.equal(canAiReadMessage(chatAiDoc, { senderId: 'u_sam', createdAt: clock.now + 100 }), false);
    assert.equal(canAiReadMessage(chatAiDoc, { senderId: 'u_maya', createdAt: clock.now + 100 }), true);

    // 5. Regular member Sam cannot remove Maya's AI -> 403
    const forbiddenRemove = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/ai_sage/remove', 'u_sam', {});
    assert.equal(forbiddenRemove.status, 403);

    // 6. Admin Alex CAN remove Maya's AI -> status 'removed', chats.hasAI becomes false
    const adminRemove = await postJson(srv.baseUrl, '/api/chats/chat_grp/ais/ai_sage/remove', 'u_alex', {});
    assert.equal(adminRemove.status, 200);
    assert.equal(adminRemove.json.data.status, 'removed');
    assert.equal(adminRemove.json.data.hasAI, false);
    assert.equal(ctx.chats.get('chat_grp')!.hasAI, false);
  } finally {
    await srv.close();
  }
});

test('Task 12 routes: DM always asks, onlyAdminsAddAIs enforced, decline & 24h expiry close cleanly', async () => {
  const ctx = makeTestStore();
  const clock = { now: 1_700_000_000_000 };

  ctx.profiles.set('u_maya', { displayName: 'Maya', username: 'maya', photoUrl: null, deleted: false });
  ctx.profiles.set('u_alex', { displayName: 'Alex', username: 'alex', photoUrl: null, deleted: false });
  ctx.users.set('u_maya', makeUser('ask'));
  ctx.users.set('u_alex', makeUser('auto_favourites'));
  ctx.dmFavs.add('u_alex:u_maya');

  ctx.ais.set('ai_sage', {
    id: 'ai_sage',
    ownerId: 'u_maya',
    name: 'Sage',
    role: 'Research',
    model: 'gemini-2.5-flash',
    status: 'active',
  });
  ctx.ais.set('ai_nova', {
    id: 'ai_nova',
    ownerId: 'u_alex',
    name: 'Nova',
    role: 'Writer',
    model: 'gemini-2.5-flash',
    status: 'active',
  });

  ctx.chats.set('dm_maya_alex', {
    kind: 'dm',
    title: 'DM',
    memberUids: ['u_maya', 'u_alex'],
    memberCount: 2,
    aiId: null,
    createdBy: 'u_maya',
    createdAt: 1,
    lastMessageAt: 1,
    lastPreview: { text: '', fromName: '', ai: false },
    hasAI: false,
    hasPendingAI: false,
    rules: makeRules(false),
    summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
  });
  ctx.members.set(
    'dm_maya_alex',
    new Map([
      ['u_maya', { role: 'member', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
      ['u_alex', { role: 'member', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: true, muted: false, archived: false }],
    ])
  );

  ctx.chats.set('grp_strict', {
    kind: 'group',
    title: 'Strict',
    memberUids: ['u_maya', 'u_alex'],
    memberCount: 2,
    aiId: null,
    createdBy: 'u_maya',
    createdAt: 1,
    lastMessageAt: 1,
    lastPreview: { text: '', fromName: '', ai: false },
    hasAI: false,
    hasPendingAI: false,
    rules: makeRules(true),
    summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
  });
  ctx.members.set(
    'grp_strict',
    new Map([
      ['u_maya', { role: 'owner', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
      ['u_alex', { role: 'member', joinedAt: 1, lastReadAt: 1, clearedAt: 0, pinned: false, favourite: false, muted: false, archived: false }],
    ])
  );

  const srv = await startTestServer(ctx.store, clock);
  try {
    // 1. DM always asks Alex even though Alex has auto_favourites + fav DM
    const dmAdd = await postJson(srv.baseUrl, '/api/chats/dm_maya_alex/ais/add', 'u_maya', { aiId: 'ai_sage' });
    assert.equal(dmAdd.status, 200);
    assert.equal(dmAdd.json.data.status, 'pending');
    assert.equal(dmAdd.json.data.consents.u_alex, 'pending');

    // 2. Alex says 'no' -> immediately declined
    const declineRes = await postJson(srv.baseUrl, '/api/chats/dm_maya_alex/ais/ai_sage/consent', 'u_alex', { answer: 'no' });
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.json.data.status, 'declined');
    assert.equal(ctx.chats.get('dm_maya_alex')!.hasAI, false);
    assert.equal(ctx.chats.get('dm_maya_alex')!.hasPendingAI, false);

    // 3. onlyAdminsAddAIs blocks regular member Alex in grp_strict
    const blockedAdd = await postJson(srv.baseUrl, '/api/chats/grp_strict/ais/add', 'u_alex', { aiId: 'ai_nova' });
    assert.equal(blockedAdd.status, 403);

    // 4. Re-add Sage to DM and advance clock past APPROVAL_EXPIRY_HOURS -> tick expires it
    const reAdd = await postJson(srv.baseUrl, '/api/chats/dm_maya_alex/ais/add', 'u_maya', { aiId: 'ai_sage' });
    assert.equal(reAdd.status, 200);
    assert.equal(reAdd.json.data.status, 'pending');

    clock.now += APPROVAL_EXPIRY_MS + 1000;
    const tickSummary = await ctx.store.expirePendingConsents(clock.now);
    assert.equal(tickSummary.expiredCount, 1);
    const expiredDoc = ctx.chatAis.get('dm_maya_alex')!.get('ai_sage')!;
    assert.equal(expiredDoc.status, 'declined');
    assert.equal(expiredDoc.declinedReason, 'expired');
    assert.equal(ctx.chats.get('dm_maya_alex')!.hasPendingAI, false);
    assert.equal(
      ctx.approvals.get('u_alex')?.get('consent_dm_maya_alex_ai_sage')?.status,
      'dismissed'
    );
  } finally {
    await srv.close();
  }
});
