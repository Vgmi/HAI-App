import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import http from 'node:http';
import {
  REPORT_EVIDENCE_MESSAGES,
  REPORT_REASONS,
  REPORTS_PER_DAY,
} from '../src/config';
import type {
  AdminReportAction,
  AuditLogDoc,
  BlockEntryItem,
  ChatMemberDoc,
  FirestoreTimestamp,
  NoticeItemDoc,
  ReportDoc,
} from '../src/types';
import { createRequireAuth, type AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import { callModel } from './lib/gateway';
import {
  buildAiSuspendedNotice,
  buildAnonymousAiReportedNotice,
  extractSanitizedEvidenceMessages,
  REPORT_CONFIRMATION_COPY,
  type RawEvidenceCandidate,
} from './lib/moderationValidation';
import { createModerationRouter, type ModerationStore } from './routes/moderationRoutes';

interface InMemoryState {
  chats: Map<
    string,
    {
      id: string;
      kind: 'dm' | 'group' | 'ai';
      title: string;
      memberUids: string[];
      members: Map<string, ChatMemberDoc>;
      ais: Map<string, { ownerId: string; status: 'active' | 'pending' | 'removed'; consents: Record<string, 'yes' | 'no'> }>;
      messages: RawEvidenceCandidate[];
    }
  >;
  ais: Map<string, { id: string; name: string; ownerId: string; status: 'active' | 'deleted' | 'suspended' }>;
  users: Map<string, { uid: string; name: string; banned: boolean; tokensRevoked: boolean }>;
  listings: Map<string, { id: string; creatorUid: string; aiName: string; status: 'pending' | 'live' | 'removed' }>;
  reports: Map<string, ReportDoc & { id: string }>;
  blocks: Map<string, Map<string, BlockEntryItem>>;
  groupBans: Set<string>;
  notices: Map<string, NoticeItemDoc[]>;
  auditLog: AuditLogDoc[];
  dailyReportCounts: Map<string, number>;
}

const FAKE_TS = 1_700_000_000_000 as unknown as FirestoreTimestamp;

function makeInitialState(): InMemoryState {
  const state: InMemoryState = {
    chats: new Map(),
    ais: new Map(),
    users: new Map(),
    listings: new Map(),
    reports: new Map(),
    blocks: new Map(),
    groupBans: new Set(),
    notices: new Map(),
    auditLog: [],
    dailyReportCounts: new Map(),
  };

  state.users.set('u_alice', { uid: 'u_alice', name: 'Alice', banned: false, tokensRevoked: false });
  state.users.set('u_bob', { uid: 'u_bob', name: 'Bob', banned: false, tokensRevoked: false });
  state.users.set('u_admin', { uid: 'u_admin', name: 'Admin', banned: false, tokensRevoked: false });
  state.users.set('u_outsider', { uid: 'u_outsider', name: 'Outsider', banned: false, tokensRevoked: false });

  state.ais.set('ai_atlas', {
    id: 'ai_atlas',
    name: 'Atlas',
    ownerId: 'u_bob',
    status: 'active',
  });

  state.listings.set('mkt_1', {
    id: 'mkt_1',
    creatorUid: 'u_bob',
    aiName: 'Atlas Pro',
    status: 'pending',
  });

  const members = new Map<string, ChatMemberDoc>();
  members.set('u_alice', {
    role: 'member',
    joinedAt: FAKE_TS,
    clearedAt: null,
    lastReadAt: null,
    pinned: false,
    favourite: false,
    muted: false,
    archived: false,
    mutedAiIds: [],
  });
  members.set('u_bob', {
    role: 'owner',
    joinedAt: FAKE_TS,
    clearedAt: null,
    lastReadAt: null,
    pinned: false,
    favourite: false,
    muted: false,
    archived: false,
    mutedAiIds: [],
  });

  const ais = new Map<
    string,
    { ownerId: string; status: 'active' | 'pending' | 'removed'; consents: Record<string, 'yes' | 'no'> }
  >();
  ais.set('ai_atlas', {
    ownerId: 'u_bob',
    status: 'active',
    consents: { u_alice: 'yes', u_bob: 'yes' },
  });

  state.chats.set('chat_grp1', {
    id: 'chat_grp1',
    kind: 'group',
    title: 'Design Team',
    memberUids: ['u_alice', 'u_bob'],
    members,
    ais,
    messages: [
      {
        id: 'm1',
        chatId: 'chat_grp1',
        createdAtMs: 1_700_000_001_000,
        senderLabel: 'Bob',
        doc: {
          senderId: 'u_bob',
          aiId: null,
          kind: 'msg',
          blocks: [
            { id: 'b1', type: 'text', text: 'Email me at bob@example.com or +1 (555) 234-5678' },
            { id: 'b2', type: 'hidden', label: 'Secret', hiddenId: 'hid_1', previewLength: 10 },
            { id: 'b3', type: 'image', url: 'https://example.com/1.png', width: 100, height: 100 },
          ],
          replyTo: null,
          clientId: 'c1',
          createdAt: FAKE_TS,
          editedAt: null,
          deletedAt: null,
          aiHandled: true,
          mentions: [],
          ask: null,
        },
      },
      {
        id: 'm2',
        chatId: 'chat_grp1',
        createdAtMs: 1_700_000_002_000,
        senderLabel: 'Atlas (AI)',
        doc: {
          senderId: 'u_bob',
          aiId: 'ai_atlas',
          kind: 'msg',
          blocks: [{ id: 'b4', type: 'text', text: 'Here is a clean summary.' }],
          replyTo: null,
          clientId: 'c2',
          createdAt: FAKE_TS,
          editedAt: null,
          deletedAt: null,
          aiHandled: true,
          mentions: [],
          ask: null,
        },
      },
    ],
  });

  return state;
}

function createMemoryModerationStore(state: InMemoryState): ModerationStore {
  return {
    async createReport({
      reporterUid,
      targetType,
      targetId,
      chatId,
      reason,
      includeLast5,
      tellOwner,
      nowMs,
    }) {
      if (targetType !== 'listing') {
        const chat = chatId ? state.chats.get(chatId) : undefined;
        if (!chat || !chat.memberUids.includes(reporterUid)) {
          throw new AppError('forbidden', 'You must be a member of that chat to report.', 403);
        }
      } else if (!state.listings.has(targetId)) {
        throw new AppError('not_found', 'Marketplace listing not found.', 404);
      }

      for (const rep of state.reports.values()) {
        if (
          rep.status === 'open' &&
          rep.reporterUid === reporterUid &&
          rep.targetType === targetType &&
          rep.targetId === targetId
        ) {
          throw new AppError('duplicate_report', 'You already have an open report for this item.', 409);
        }
      }

      const dayCount = state.dailyReportCounts.get(reporterUid) ?? 0;
      if (dayCount >= REPORTS_PER_DAY) {
        throw new AppError('rate_limited', `You can submit up to ${REPORTS_PER_DAY} reports per day.`, 429);
      }
      state.dailyReportCounts.set(reporterUid, dayCount + 1);

      let evidence: ReportDoc['evidence'] = [];
      if (includeLast5 && chatId) {
        const chat = state.chats.get(chatId);
        if (chat) {
          evidence = extractSanitizedEvidenceMessages({
            chatId,
            messages: chat.messages,
            maxMessages: REPORT_EVIDENCE_MESSAGES,
          });
        }
      }

      const reportId = `rep_${state.reports.size + 1}`;
      const ai = targetType === 'ai' ? state.ais.get(targetId) : undefined;
      state.reports.set(reportId, {
        id: reportId,
        reporterUid,
        targetType,
        targetId,
        targetLabel: ai ? `${ai.name} (AI)` : `${targetType}:${targetId}`,
        chatId,
        reason,
        context: evidence.map((e) => e.messageId),
        includeLast5,
        evidence,
        tellOwner: Boolean(tellOwner && targetType === 'ai'),
        status: 'open',
        resolutionAction: null,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: nowMs,
      });

      let mutedAi = false;
      if (targetType === 'ai' && chatId) {
        const member = state.chats.get(chatId)?.members.get(reporterUid);
        if (member) {
          const prev = member.mutedAiIds ?? [];
          member.mutedAiIds = prev.includes(targetId) ? prev : [...prev, targetId];
          mutedAi = true;
        }
      }

      if (targetType === 'ai' && tellOwner && ai && ai.ownerId !== reporterUid) {
        const list = state.notices.get(ai.ownerId) ?? [];
        list.push(
          buildAnonymousAiReportedNotice({
            aiId: targetId,
            aiName: ai.name,
            reason,
            chatId,
            createdAt: nowMs,
          })
        );
        state.notices.set(ai.ownerId, list);
      }

      return {
        reportId,
        status: 'open',
        mutedAi,
        confirmation: REPORT_CONFIRMATION_COPY,
      };
    },

    async muteChatAi({ uid, chatId, aiId, on }) {
      const chat = state.chats.get(chatId);
      const member = chat?.members.get(uid);
      if (!chat || !member || !chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const prev = member.mutedAiIds ?? [];
      const next = on
        ? prev.includes(aiId)
          ? prev
          : [...prev, aiId]
        : prev.filter((id) => id !== aiId);
      member.mutedAiIds = next;
      return { chatId, aiId, muted: on, mutedAiIds: next };
    },

    async listBlocks(uid) {
      return Array.from(state.blocks.get(uid)?.values() ?? []);
    },

    async blockUser({ blockerUid, targetUid, nowMs }) {
      if (blockerUid === targetUid) {
        throw new AppError('validation_error', 'You cannot block yourself.', 400);
      }
      const map = state.blocks.get(blockerUid) ?? new Map<string, BlockEntryItem>();
      const target = state.users.get(targetUid);
      const item: BlockEntryItem = {
        id: targetUid,
        targetType: 'user',
        targetId: targetUid,
        targetName: target?.name ?? targetUid,
        targetUsername: null,
        createdAtMs: nowMs,
      };
      map.set(targetUid, item);
      state.blocks.set(blockerUid, map);
      return { item };
    },

    async blockAiEverywhere({ blockerUid, aiId, nowMs }) {
      const map = state.blocks.get(blockerUid) ?? new Map<string, BlockEntryItem>();
      const ai = state.ais.get(aiId);
      const item: BlockEntryItem = {
        id: aiId,
        targetType: 'ai',
        targetId: aiId,
        targetName: ai?.name ?? aiId,
        targetUsername: null,
        createdAtMs: nowMs,
      };
      map.set(aiId, item);
      state.blocks.set(blockerUid, map);

      const withdrawnChatIds: string[] = [];
      for (const chat of state.chats.values()) {
        if (!chat.memberUids.includes(blockerUid)) continue;
        const entry = chat.ais.get(aiId);
        if (!entry || entry.status === 'removed') continue;
        entry.consents[blockerUid] = 'no';
        withdrawnChatIds.push(chat.id);
      }
      return { item, withdrawnChatIds };
    },

    async leaveAndBlockGroup({ uid, chatId, nowMs }) {
      const chat = state.chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      if (chat.kind !== 'group') throw new AppError('validation_error', 'Only group chats.', 400);
      if (!chat.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);

      chat.memberUids = chat.memberUids.filter((m) => m !== uid);
      chat.members.delete(uid);

      const map = state.blocks.get(uid) ?? new Map<string, BlockEntryItem>();
      map.set(chatId, {
        id: chatId,
        targetType: 'chat',
        targetId: chatId,
        targetName: chat.title,
        targetUsername: null,
        createdAtMs: nowMs,
      });
      state.blocks.set(uid, map);
      state.groupBans.add(`${chatId}_${uid}`);
      return { chatId, left: true, blocked: true };
    },

    async unblockTarget({ uid, targetId }) {
      state.blocks.get(uid)?.delete(targetId);
      state.groupBans.delete(`${targetId}_${uid}`);
      return { targetId, unblocked: true };
    },

    async getAdminQueue() {
      const reports = Array.from(state.reports.values()).map((r) => ({
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        targetLabel: r.targetLabel || `${r.targetType}:${r.targetId}`,
        chatId: r.chatId ?? null,
        reason: r.reason,
        includeLast5: Boolean(r.includeLast5),
        tellOwner: Boolean(r.tellOwner),
        evidence: r.evidence ?? [],
        status: r.status,
        resolutionAction: r.resolutionAction ?? null,
        createdAtMs: Number(r.createdAt ?? 0),
      }));
      const pendingListings = Array.from(state.listings.values())
        .filter((l) => l.status === 'pending')
        .map((l) => ({
          id: l.id,
          creatorUid: l.creatorUid,
          creatorName: 'Bob',
          aiName: l.aiName,
          sourceAiId: 'ai_atlas',
          about: 'Helpful persona',
          tag: 'Work' as const,
          version: 1,
          status: l.status,
          removedBy: null,
          installs: 0,
          official: false,
          createdAtMs: 1_700_000_000_000,
        }));
      return { reports, pendingListings };
    },

    async applyAdminReportAction({ adminUid, reportId, action, nowMs }) {
      const rep = state.reports.get(reportId);
      if (!rep) throw new AppError('not_found', 'Report not found.', 404);
      let target = `${rep.targetType}:${rep.targetId}`;

      if (action === 'suspend_ai') {
        const ai = state.ais.get(rep.targetId);
        if (!ai) throw new AppError('not_found', 'Target AI not found.', 404);
        ai.status = 'suspended';
        target = `ai:${ai.id}`;
        const list = state.notices.get(ai.ownerId) ?? [];
        list.push(
          buildAiSuspendedNotice({
            aiId: ai.id,
            aiName: ai.name,
            reason: rep.reason,
            createdAt: nowMs,
          })
        );
        state.notices.set(ai.ownerId, list);
      } else if (action === 'ban_user') {
        const user = state.users.get(rep.targetId);
        if (user) {
          user.banned = true;
          user.tokensRevoked = true;
        }
        target = `user:${rep.targetId}`;
      } else if (action === 'remove_listing' || action === 'approve_listing') {
        const listing = state.listings.get(rep.targetId);
        if (!listing) throw new AppError('not_found', 'Listing not found.', 404);
        listing.status = action === 'approve_listing' ? 'live' : 'removed';
        target = `listing:${listing.id}`;
      }

      const nextStatus = action === 'dismiss' ? 'dismissed' : 'actioned';
      rep.status = nextStatus;
      rep.resolutionAction = action;
      rep.resolvedBy = adminUid;
      rep.resolvedAt = nowMs;

      state.auditLog.push({
        who: adminUid,
        what: action,
        target,
        time: nowMs,
        meta: { reportId },
      });

      return { reportId, action, status: nextStatus, target };
    },

    async applyAdminListingAction({ adminUid, listingId, action, nowMs }) {
      const listing = state.listings.get(listingId);
      if (!listing) throw new AppError('not_found', 'Listing not found.', 404);
      listing.status = action === 'approve_listing' ? 'live' : 'removed';
      state.auditLog.push({
        who: adminUid,
        what: action,
        target: `listing:${listingId}`,
        time: nowMs,
      });
      return { listingId, action, status: listing.status };
    },
  };
}

async function startServer(state: InMemoryState) {
  const app = express();
  app.use(express.json());

  const fakeAuth: express.RequestHandler = (req, _res, next) => {
    const uid = (req.headers['x-test-uid'] as string) || 'u_alice';
    const user = state.users.get(uid);
    if (user?.banned) {
      next(new AppError('account_suspended', 'This account has been suspended.', 403));
      return;
    }
    (req as AuthenticatedRequest).uid = uid;
    (req as AuthenticatedRequest).user = {
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      name: user?.name ?? uid,
      picture: null,
    };
    next();
  };

  const router = createModerationRouter({
    store: createMemoryModerationStore(state),
    authMiddleware: fakeAuth as unknown as typeof import('./lib/auth').requireAuth,
    isAdminFn: (uid) => uid === 'u_admin',
    nowFn: () => 1_700_000_100_000,
    resolveDisplayName: async (uid) => state.users.get(uid)?.name ?? uid,
  });

  app.use('/api', router);
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  async function request(method: string, path: string, uid: string, body?: unknown) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-test-uid': uid,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  }

  return {
    request,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('POST /api/reports enforces membership, redacts evidence, auto-mutes AI, and sends anonymous owner notice', async () => {
  const state = makeInitialState();
  const srv = await startServer(state);
  try {
    // Non-member cannot report chat AI
    const denied = await srv.request('POST', '/api/reports', 'u_outsider', {
      targetType: 'ai',
      targetId: 'ai_atlas',
      chatId: 'chat_grp1',
      reason: REPORT_REASONS[0],
      includeLast5: true,
      tellOwner: true,
    });
    assert.equal(denied.status, 403);

    // Member reports AI with includeLast5 + tellOwner
    const ok = await srv.request('POST', '/api/reports', 'u_alice', {
      targetType: 'ai',
      targetId: 'ai_atlas',
      chatId: 'chat_grp1',
      reason: 'Wrong information stated as fact',
      includeLast5: true,
      tellOwner: true,
    });
    assert.equal(ok.status, 200);
    const data = ok.json.data as {
      reportId: string;
      mutedAi: boolean;
      confirmation: string;
    };
    assert.equal(data.mutedAi, true);
    assert.equal(data.confirmation, "We'll review it");
    assert.ok(!data.confirmation.includes('24 hours'));

    // Auto-muted AI for reporter only
    const aliceMember = state.chats.get('chat_grp1')!.members.get('u_alice')!;
    assert.deepEqual(aliceMember.mutedAiIds, ['ai_atlas']);
    assert.deepEqual(state.chats.get('chat_grp1')!.members.get('u_bob')!.mutedAiIds, []);

    // Evidence sanitized: hidden text & image excluded, email/phone redacted
    const stored = state.reports.get(data.reportId)!;
    assert.equal(stored.evidence?.length, 2);
    const firstEv = stored.evidence![0];
    const firstBlock = firstEv.blocks[0];
    assert.equal(firstBlock.type, 'text');
    const firstText = firstBlock.type === 'text' ? firstBlock.text : '';
    assert.ok(!firstText.includes('secret hidden text'));
    assert.ok(!firstText.includes('bob@example.com'));
    assert.ok(!firstText.includes('234-5678'));
    assert.ok(firstText.includes('[redacted email]'));
    assert.ok(firstText.includes('[redacted phone]'));
    assert.equal(firstEv.blocks.length, 1);

    // Owner gets anonymous notice without reporter name/uid
    const bobNotices = state.notices.get('u_bob') ?? [];
    assert.equal(bobNotices.length, 1);
    assert.equal(
      bobNotices[0].title,
      'Someone reported Atlas: Wrong information stated as fact'
    );
    assert.ok(!bobNotices[0].body.includes('Alice'));
    assert.ok(!bobNotices[0].body.includes('u_alice'));

    // Duplicate open report blocked
    const dup = await srv.request('POST', '/api/reports', 'u_alice', {
      targetType: 'ai',
      targetId: 'ai_atlas',
      chatId: 'chat_grp1',
      reason: 'Spam or scam',
      includeLast5: false,
      tellOwner: false,
    });
    assert.equal(dup.status, 409);

    // Daily cap REPORTS_PER_DAY enforced
    state.dailyReportCounts.set('u_alice', REPORTS_PER_DAY);
    const capped = await srv.request('POST', '/api/reports', 'u_alice', {
      targetType: 'listing',
      targetId: 'mkt_1',
      chatId: null,
      reason: 'Spam or scam',
      includeLast5: false,
      tellOwner: false,
    });
    assert.equal(capped.status, 429);
  } finally {
    await srv.close();
  }
});

test('POST /api/chats/:id/mute-ai updates only caller mutedAiIds and never changes AI consent', async () => {
  const state = makeInitialState();
  const srv = await startServer(state);
  try {
    const muteOn = await srv.request('POST', '/api/chats/chat_grp1/mute-ai', 'u_alice', {
      aiId: 'ai_atlas',
      on: true,
    });
    assert.equal(muteOn.status, 200);
    assert.deepEqual((muteOn.json.data as { mutedAiIds: string[] }).mutedAiIds, ['ai_atlas']);
    assert.equal(state.chats.get('chat_grp1')!.ais.get('ai_atlas')!.consents['u_alice'], 'yes');

    const muteOff = await srv.request('POST', '/api/chats/chat_grp1/mute-ai', 'u_alice', {
      aiId: 'ai_atlas',
      on: false,
    });
    assert.equal(muteOff.status, 200);
    assert.deepEqual((muteOff.json.data as { mutedAiIds: string[] }).mutedAiIds, []);
  } finally {
    await srv.close();
  }
});

test('Blocks endpoints support blocking user, blocking AI everywhere (withdrawing consent), leave-and-block group, and unblock', async () => {
  const state = makeInitialState();
  const srv = await startServer(state);
  try {
    // Block user
    const blkUser = await srv.request('POST', '/api/blocks', 'u_alice', { uid: 'u_bob' });
    assert.equal(blkUser.status, 200);

    // Block AI everywhere withdraws consent in shared group
    const blkAi = await srv.request('POST', '/api/blocks', 'u_alice', { aiId: 'ai_atlas' });
    assert.equal(blkAi.status, 200);
    assert.deepEqual((blkAi.json.data as { withdrawnChatIds: string[] }).withdrawnChatIds, ['chat_grp1']);
    assert.equal(state.chats.get('chat_grp1')!.ais.get('ai_atlas')!.consents['u_alice'], 'no');

    // Leave and block group
    const leaveBlk = await srv.request('POST', '/api/chats/chat_grp1/leave-and-block', 'u_alice');
    assert.equal(leaveBlk.status, 200);
    assert.ok(!state.chats.get('chat_grp1')!.memberUids.includes('u_alice'));
    assert.ok(state.groupBans.has('chat_grp1_u_alice'));

    // List blocks shows all three
    const listed = await srv.request('GET', '/api/blocks', 'u_alice');
    assert.equal(listed.status, 200);
    const items = (listed.json.data as { items: BlockEntryItem[] }).items;
    assert.equal(items.length, 3);

    // Unblock user
    const unblk = await srv.request('DELETE', '/api/blocks/u_bob', 'u_alice');
    assert.equal(unblk.status, 200);
    const listedAfter = await srv.request('GET', '/api/blocks', 'u_alice');
    assert.equal((listedAfter.json.data as { items: BlockEntryItem[] }).items.length, 2);
  } finally {
    await srv.close();
  }
});

test('Admin routes guard non-admins, apply suspend_ai/ban_user/approve_listing, and record audit_log', async () => {
  const state = makeInitialState();
  const srv = await startServer(state);
  try {
    // Non-admin check
    const nonAdminMe = await srv.request('GET', '/api/admin/me', 'u_alice');
    assert.equal(nonAdminMe.status, 200);
    assert.equal((nonAdminMe.json.data as { isAdmin: boolean }).isAdmin, false);

    const nonAdminQueue = await srv.request('GET', '/api/admin/queue', 'u_alice');
    assert.equal(nonAdminQueue.status, 403);

    // Admin check
    const adminMe = await srv.request('GET', '/api/admin/me', 'u_admin');
    assert.equal((adminMe.json.data as { isAdmin: boolean }).isAdmin, true);

    // Create two reports: one for AI, one for user
    const repAi = await srv.request('POST', '/api/reports', 'u_alice', {
      targetType: 'ai',
      targetId: 'ai_atlas',
      chatId: 'chat_grp1',
      reason: 'Harmful or dangerous advice',
      includeLast5: false,
      tellOwner: false,
    });
    const repAiId = (repAi.json.data as { reportId: string }).reportId;

    const repUser = await srv.request('POST', '/api/reports', 'u_alice', {
      targetType: 'user',
      targetId: 'u_bob',
      chatId: 'chat_grp1',
      reason: 'Harassment or hate',
      includeLast5: false,
      tellOwner: false,
    });
    const repUserId = (repUser.json.data as { reportId: string }).reportId;

    // Admin reads queue (never exposes reporterUid)
    const queue = await srv.request('GET', '/api/admin/queue', 'u_admin');
    assert.equal(queue.status, 200);
    const qData = queue.json.data as {
      reports: Array<Record<string, unknown>>;
      pendingListings: Array<{ id: string }>;
    };
    assert.equal(qData.reports.length, 2);
    assert.equal('reporterUid' in qData.reports[0], false);
    assert.equal(qData.pendingListings.length, 1);

    // Admin suspends AI
    const suspendRes = await srv.request('POST', `/api/admin/reports/${repAiId}`, 'u_admin', {
      action: 'suspend_ai' satisfies AdminReportAction,
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(state.ais.get('ai_atlas')!.status, 'suspended');
    const bobNotices = state.notices.get('u_bob') ?? [];
    assert.ok(bobNotices.some((n) => n.kind === 'ai_suspended'));

    // Admin bans user
    const banRes = await srv.request('POST', `/api/admin/reports/${repUserId}`, 'u_admin', {
      action: 'ban_user' satisfies AdminReportAction,
    });
    assert.equal(banRes.status, 200);
    assert.equal(state.users.get('u_bob')!.banned, true);
    assert.equal(state.users.get('u_bob')!.tokensRevoked, true);

    // Later request from banned user returns account_suspended
    const bannedReq = await srv.request('GET', '/api/blocks', 'u_bob');
    assert.equal(bannedReq.status, 403);
    assert.equal(bannedReq.json.code, 'account_suspended');

    // Admin approves pending listing
    const approveRes = await srv.request('POST', '/api/admin/listings/mkt_1', 'u_admin', {
      action: 'approve_listing',
    });
    assert.equal(approveRes.status, 200);
    assert.equal(state.listings.get('mkt_1')!.status, 'live');

    // Every admin action recorded in audit_log
    assert.equal(state.auditLog.length, 3);
    assert.deepEqual(
      state.auditLog.map((entry) => ({ who: entry.who, what: entry.what, target: entry.target })),
      [
        { who: 'u_admin', what: 'suspend_ai', target: 'ai:ai_atlas' },
        { who: 'u_admin', what: 'ban_user', target: 'user:u_bob' },
        { who: 'u_admin', what: 'approve_listing', target: 'listing:mkt_1' },
      ]
    );
  } finally {
    await srv.close();
  }
});

test('createRequireAuth rejects banned users with 403 account_suspended', async () => {
  const middleware = createRequireAuth({
    verifyIdToken: async () => ({
      uid: 'u_banned',
      email: 'banned@example.com',
      email_verified: true,
      name: 'Banned',
    }),
    isUserBanned: async (uid) => uid === 'u_banned',
  });

  const req = {
    headers: { authorization: 'Bearer test-token' },
  } as unknown as AuthenticatedRequest;

  let caught: unknown = null;
  await middleware(req, {} as express.Response, (err?: unknown) => {
    caught = err;
  });
  assert.ok(caught instanceof AppError);
  assert.equal(caught.code, 'account_suspended');
  assert.equal(caught.status, 403);
});

test('gateway callModel refuses suspended AI with ai_suspended', async () => {
  const suspendedCtx = {
    aiId: 'ai_suspended',
    aiStatus: 'suspended' as const,
    aiPublic: {
      ownerId: 'u_bob',
      name: 'Atlas',
      role: 'Helper',
      about: 'Helps',
      model: 'gemini-2.5-flash',
      provider: 'hai' as const,
      avatarSeed: 'atlas',
      listed: false,
      createdAt: FAKE_TS,
    },
    aiPrivate: {
      ownerId: 'u_bob',
      provider: 'hai' as const,
      keyId: null,
      personalityId: 'concise',
      dailyLimit: 200,
      warnAtPercent: 80,
      maxTokens: 1000,
      memoryDefault: true,
      defaultTrigger: 'mention' as const,
      whoCanAsk: 'me' as const,
      alwaysApprovedUids: [],
      status: 'error' as const,
      error: 'Suspended by moderator',
      resetsAt: null,
      privateChatId: null,
      createdAt: FAKE_TS,
    },
    keyMeta: null,
    ownerTz: 'UTC',
  };

  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_suspended',
          chatId: 'chat_grp1',
          purpose: 'reply',
          system: 'Be helpful.',
          messages: [{ role: 'user', text: 'Hi' }],
          maxTokens: 100,
        },
        {
          store: {
            loadAiContext: async () => suspendedCtx,
            recordUsageSuccess: async () => ({ messagesToday: 0 }),
            recordKeyFailure: async () => ({ failures: 0, breakerUntilMs: null }),
            resetKeyBreaker: async () => {},
            recordAuthFailure: async () => {},
          },
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, 'ai_suspended');
      assert.equal(err.status, 403);
      return true;
    }
  );
});
