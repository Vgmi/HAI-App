import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import { HIDDEN_REVEAL_LIMIT_PER_MINUTE } from '../src/config';
import type {
  ChatDoc,
  ChatMemberDoc,
  FirestoreTimestamp,
  HiddenTextDoc,
  ProfileDoc,
  ProjectDoc,
  ProjectNoteDoc,
  StoredBlock,
  StoredDecisionBlock,
  StoredHiddenBlock,
  StoredMessageWithId,
  StoredTasksBlock,
  StoredVoteBlock,
  VoteDoc,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import { computeMinuteBucket, summarizeBlocksForPreview } from './lib/messageValidation';
import { createBlockRouter, type BlockStore } from './routes/blockRoutes';
import { createMessageRouter, type MessageStore } from './routes/messageRoutes';

const TEST_CRYPTO_ENV = {
  HIDDEN_TEXT_SECRET: 'test-hidden-text-secret-key-at-least-32-chars-0123456789',
};

function makeFakeTimestamp(ms: number): FirestoreTimestamp {
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toMillis: () => ms,
    toDate: () => new Date(ms),
  } as unknown as FirestoreTimestamp;
}

function tsToMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'object' && 'seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === 'string') {
    const p = Date.parse(val);
    return Number.isNaN(p) ? null : p;
  }
  return null;
}

function createCombinedFakeStore() {
  let nowMs = 1_700_000_000_000;
  let idCounter = 1;

  const chats = new Map<string, ChatDoc>();
  const members = new Map<string, ChatMemberDoc>();
  const bans = new Set<string>();
  const profiles = new Map<string, ProfileDoc>();
  const messages = new Map<string, Map<string, StoredMessageWithId>>();
  const votes = new Map<string, VoteDoc>(); // `${chatId}:${messageId}:${blockId}_${uid}`
  const hiddenTexts = new Map<string, HiddenTextDoc>();
  const revealCounters = new Map<string, number>();
  const projects = new Map<string, ProjectDoc>();
  const projectNotes = new Map<string, ProjectNoteDoc[]>();

  function reset() {
    nowMs = 1_700_000_000_000;
    idCounter = 1;
    chats.clear();
    members.clear();
    bans.clear();
    profiles.clear();
    messages.clear();
    votes.clear();
    hiddenTexts.clear();
    revealCounters.clear();
    projects.clear();
    projectNotes.clear();

    profiles.set('alice', { displayName: 'Alice', username: 'alice', photoUrl: null, deleted: false });
    profiles.set('bob', { displayName: 'Bob', username: 'bob', photoUrl: null, deleted: false });
    profiles.set('carol', { displayName: 'Carol', username: 'carol', photoUrl: null, deleted: false });

    const ts = makeFakeTimestamp(nowMs);
    chats.set('grp_1', {
      kind: 'group',
      title: 'Product Launch',
      createdBy: 'alice',
      createdAt: ts,
      lastMessageAt: ts,
      lastPreview: { text: 'Created', fromName: 'System', ai: false },
      memberUids: ['alice', 'bob', 'carol'],
      memberCount: 3,
      aiId: null,
      rules: {
        aiMentionOnly: true,
        quietHours: { on: false, start: '22:00', end: '08:00' },
        allowFights: true,
        onlyAdminsAddAIs: false,
        aiPerHour: 20,
        instructions: '',
      },
      summaries: { on: false, time: '18:00', writerAiId: null, includeVotes: true },
    });

    members.set('grp_1:alice', {
      role: 'owner',
      joinedAt: ts,
      clearedAt: null,
      lastReadAt: ts,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });
    members.set('grp_1:bob', {
      role: 'admin',
      joinedAt: ts,
      clearedAt: null,
      lastReadAt: ts,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });
    members.set('grp_1:carol', {
      role: 'member',
      joinedAt: ts,
      clearedAt: null,
      lastReadAt: ts,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });

    projects.set('proj_1', {
      name: 'Launch Plan',
      chatId: 'grp_1',
      createdBy: 'alice',
      memberUids: ['alice', 'bob', 'carol'],
      due: null,
      rules: { collectTasks: true, decisionsToNotes: true, saveFiles: false },
      counts: { tasksDone: 0, tasksTotal: 0, notes: 0, files: 0 },
      updatedAt: ts,
    });
    projectNotes.set('proj_1', []);
  }

  reset();

  const messageStore: MessageStore = {
    async getChat(chatId) {
      return chats.get(chatId) ?? null;
    },
    async getMember(chatId, uid) {
      return members.get(`${chatId}:${uid}`) ?? null;
    },
    async isBanned(chatId, uid) {
      return bans.has(`${chatId}_${uid}`);
    },
    async hasBlockBetween() {
      return false;
    },
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },
    async findMessageByClientId(chatId, clientId) {
      const m = messages.get(chatId);
      if (!m) return null;
      for (const item of m.values()) {
        if (item.clientId === clientId) return item;
      }
      return null;
    },
    async getMessage(chatId, messageId) {
      return messages.get(chatId)?.get(messageId) ?? null;
    },
    async getChatAis() {
      return [];
    },
    async consumeRateLimits() {
      return { ok: true };
    },
    async writeMessageAndUpdateChatBatch({
      chatId,
      senderId,
      senderName,
      clientId,
      blocks,
      hiddenDocs,
      replyTo,
      ask,
      mentions,
    }) {
      const id = `msg_${idCounter++}`;
      const ts = makeFakeTimestamp(nowMs);
      const doc: StoredMessageWithId = {
        id,
        senderId,
        aiId: null,
        kind: 'msg',
        blocks,
        replyTo,
        clientId,
        createdAt: ts,
        editedAt: null,
        deletedAt: null,
        aiHandled: false,
        mentions,
        ask,
      };
      if (!messages.has(chatId)) messages.set(chatId, new Map());
      messages.get(chatId)!.set(id, doc);

      if (hiddenDocs) {
        for (const h of hiddenDocs) {
          hiddenTexts.set(h.hiddenId, {
            chatId,
            messageId: id,
            senderId,
            ciphertext: h.encrypted.ciphertext,
            iv: h.encrypted.iv,
            tag: h.encrypted.tag,
            keyVersion: h.encrypted.keyVersion,
            createdAt: ts,
          });
        }
      }

      const chat = chats.get(chatId);
      if (chat) {
        chat.lastMessageAt = ts;
        chat.lastPreview = {
          text: summarizeBlocksForPreview(blocks),
          fromName: senderName,
          ai: false,
        };
      }
      return doc;
    },
    async editMessage() {
      throw new Error('unused');
    },
    async deleteMessageForEveryone({ chatId, messageId, hiddenIds }) {
      const existing = messages.get(chatId)?.get(messageId);
      if (!existing) throw new AppError('not_found', 'Message not found.', 404);
      const deletedAt = makeFakeTimestamp(nowMs);
      messages.get(chatId)!.set(messageId, {
        ...existing,
        blocks: [],
        mentions: [],
        deletedAt,
      });
      if (hiddenIds) {
        for (const hid of hiddenIds) {
          hiddenTexts.delete(hid);
        }
      }
      return { chatId, messageId, deletedAt };
    },
  };

  function assertActiveMember(chatId: string, uid: string): { chat: ChatDoc; member: ChatMemberDoc } {
    const chat = chats.get(chatId);
    const member = members.get(`${chatId}:${uid}`);
    if (!chat || !member || !chat.memberUids.includes(uid)) {
      throw new AppError('forbidden', 'You are not a member of this chat.', 403);
    }
    if (bans.has(`${chatId}_${uid}`)) {
      throw new AppError('banned', 'You are banned from this chat.', 403);
    }
    return { chat, member };
  }

  const blockStore: BlockStore = {
    async updateTaskInTransaction({ chatId, messageId, blockIndex, itemId, uid, done, who }) {
      const { chat, member } = assertActiveMember(chatId, uid);
      const msg = messages.get(chatId)?.get(messageId);
      if (!msg) throw new AppError('not_found', 'Message not found.', 404);
      if (msg.deletedAt) throw new AppError('message_deleted', 'Deleted.', 409);

      const blocks = [...msg.blocks];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'tasks') {
        throw new AppError('not_found', 'Tasks block not found.', 404);
      }

      const cloned: StoredTasksBlock = {
        ...target,
        items: target.items.map((it) => ({ ...it })),
      };
      const item = cloned.items.find((it) => it.id === itemId);
      if (!item) throw new AppError('not_found', 'Task item not found.', 404);

      if (who !== undefined) {
        const isSender = msg.senderId === uid && msg.aiId === null;
        const isAdmin = chat.kind === 'group' && (member.role === 'owner' || member.role === 'admin');
        const isSelfTake = who === uid;
        const isSelfRelease = who === null && item.who === uid;
        if (!isSender && !isAdmin && !isSelfTake && !isSelfRelease) {
          throw new AppError('forbidden', 'Cannot assign another member.', 403);
        }
        if (who !== null && !chat.memberUids.includes(who)) {
          throw new AppError('validation_error', 'Assignee is not in chat.', 400);
        }
        item.who = who;
      }
      if (done !== undefined) {
        item.done = done;
      }

      blocks[blockIndex] = cloned;
      const updated = { ...msg, blocks };
      messages.get(chatId)!.set(messageId, updated);
      return updated;
    },

    async castVoteInTransaction({ chatId, messageId, blockIndex, optionIndex, uid, nowMs: ts }) {
      assertActiveMember(chatId, uid);
      const msg = messages.get(chatId)?.get(messageId);
      if (!msg) throw new AppError('not_found', 'Message not found.', 404);
      if (msg.deletedAt) throw new AppError('message_deleted', 'Deleted.', 409);

      const blocks = [...msg.blocks];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'vote') {
        throw new AppError('not_found', 'Vote block not found.', 404);
      }
      if (target.closedAt != null) {
        throw new AppError('vote_closed', 'Vote is closed.', 409);
      }
      const closesAtMs = tsToMs(target.closesAt);
      if (closesAtMs !== null && ts >= closesAtMs) {
        throw new AppError('vote_closed', 'Vote has closed.', 409);
      }
      if (optionIndex < 0 || optionIndex >= target.options.length) {
        throw new AppError('validation_error', 'Out of range.', 400);
      }

      const blockId = target.id || `vote_${blockIndex}`;
      const key = `${chatId}:${messageId}:${blockId}_${uid}`;
      const existingBallot = votes.get(key);
      const prevIdx = existingBallot ? existingBallot.optionIndex : null;
      const options = target.options.map((o) => ({ ...o }));
      if (prevIdx !== optionIndex) {
        if (prevIdx !== null && prevIdx >= 0 && prevIdx < options.length) {
          options[prevIdx].count = Math.max(0, options[prevIdx].count - 1);
        }
        options[optionIndex].count += 1;
      }

      const isPublic = target.public === true && target.anonymous !== true;
      const nextVote: StoredVoteBlock = {
        ...target,
        public: isPublic,
        anonymous: !isPublic,
        options,
        totalVotes: options.reduce((s, o) => s + o.count, 0),
      };
      if (isPublic) {
        nextVote.voters = { ...(target.voters ?? {}), [uid]: optionIndex };
      } else {
        delete nextVote.voters;
      }

      votes.set(key, {
        optionIndex,
        at: makeFakeTimestamp(ts),
        public: isPublic,
        uid,
        blockId,
      });

      blocks[blockIndex] = nextVote;
      const updated = { ...msg, blocks };
      messages.get(chatId)!.set(messageId, updated);
      return updated;
    },

    async closeVoteInTransaction({ chatId, messageId, blockIndex, uid, nowMs: ts }) {
      const { chat, member } = assertActiveMember(chatId, uid);
      const msg = messages.get(chatId)?.get(messageId);
      if (!msg) throw new AppError('not_found', 'Message not found.', 404);
      const isSender = msg.senderId === uid && msg.aiId === null;
      const isAdmin = chat.kind === 'group' && (member.role === 'owner' || member.role === 'admin');
      if (!isSender && !isAdmin) {
        throw new AppError('forbidden', 'Forbidden.', 403);
      }
      const blocks = [...msg.blocks];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'vote') {
        throw new AppError('not_found', 'Vote not found.', 404);
      }
      blocks[blockIndex] = { ...target, closedAt: target.closedAt ?? makeFakeTimestamp(ts) };
      const updated = { ...msg, blocks };
      messages.get(chatId)!.set(messageId, updated);
      return updated;
    },

    async agreeDecisionInTransaction({ chatId, messageId, blockIndex, uid, nowMs: ts }) {
      const { chat } = assertActiveMember(chatId, uid);
      const msg = messages.get(chatId)?.get(messageId);
      if (!msg) throw new AppError('not_found', 'Message not found.', 404);
      const blocks = [...msg.blocks];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'decision') {
        throw new AppError('not_found', 'Decision not found.', 404);
      }

      const agreeUids = Array.isArray(target.agreeUids) ? [...target.agreeUids] : [];
      if (!agreeUids.includes(uid)) agreeUids.push(uid);
      const ofCount =
        typeof target.of === 'number' && target.of > 0
          ? target.of
          : Math.max(1, target.totalCount || chat.memberUids.length);
      const wasDecided = Boolean(target.decided);
      const nowDecided = wasDecided || agreeUids.length >= ofCount;

      const updatedBlock: StoredDecisionBlock = {
        ...target,
        of: ofCount,
        totalCount: ofCount,
        agreeUids,
        agreedCount: agreeUids.length,
        decided: nowDecided,
        decidedAt: nowDecided ? (target.decidedAt ?? makeFakeTimestamp(ts)) : null,
      };
      blocks[blockIndex] = updatedBlock;
      const updated = { ...msg, blocks };
      messages.get(chatId)!.set(messageId, updated);

      let noteAdded = false;
      if (!wasDecided && nowDecided) {
        for (const [projId, proj] of projects.entries()) {
          if (proj.chatId === chatId && proj.rules.decisionsToNotes) {
            const notes = projectNotes.get(projId) ?? [];
            notes.push({
              title: 'Decision reached',
              body: updatedBlock.statement || updatedBlock.text || '',
              by: uid,
              ai: false,
              createdAt: makeFakeTimestamp(ts),
            });
            projectNotes.set(projId, notes);
            proj.counts.notes += 1;
            noteAdded = true;
          }
        }
      }

      return { message: updated, noteAdded };
    },

    async checkMemberAndNotBanned(chatId, uid) {
      assertActiveMember(chatId, uid);
    },

    async consumeRevealRateLimit({ uid, nowMs: ts }) {
      const { bucket, retryAfterSeconds } = computeMinuteBucket(ts);
      const key = `${uid}:${bucket}`;
      const count = revealCounters.get(key) ?? 0;
      if (count >= HIDDEN_REVEAL_LIMIT_PER_MINUTE) {
        return { ok: false, retryAfterSeconds };
      }
      revealCounters.set(key, count + 1);
      return { ok: true };
    },

    async getHiddenTextForReveal({ chatId, hiddenId }) {
      const doc = hiddenTexts.get(hiddenId);
      if (!doc) return null;
      if (doc.chatId !== chatId) {
        throw new AppError('forbidden', 'Wrong chat.', 403);
      }
      if (doc.messageId) {
        const msg = messages.get(chatId)?.get(doc.messageId);
        if (!msg || msg.deletedAt) return null;
      }
      return doc;
    },
  };

  return {
    messageStore,
    blockStore,
    chats,
    bans,
    messages,
    votes,
    hiddenTexts,
    revealCounters,
    projects,
    projectNotes,
    reset,
    getNow: () => nowMs,
    setNow: (v: number) => {
      nowMs = v;
    },
  };
}

describe('Task 7: Live block routes (tasks, vote, decision, hidden text)', () => {
  let server: http.Server;
  let baseUrl = '';
  const env = createCombinedFakeStore();

  before(async () => {
    const app = express();
    app.use(express.json());
    const fakeAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const uid = req.header('x-test-uid');
      if (!uid) {
        res.status(401).json({ ok: false, code: 'unauthenticated', message: 'Missing uid' });
        return;
      }
      req.uid = uid;
      next();
    };

    app.use(
      '/api',
      createMessageRouter({
        store: env.messageStore,
        authMiddleware: fakeAuth,
        afterSendHook: async () => {},
        nowFn: () => env.getNow(),
        cryptoEnv: TEST_CRYPTO_ENV,
      })
    );
    app.use(
      '/api',
      createBlockRouter({
        store: env.blockStore,
        authMiddleware: fakeAuth,
        nowFn: () => env.getNow(),
        cryptoEnv: TEST_CRYPTO_ENV,
      })
    );
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    env.reset();
  });

  async function postJson(path: string, uid: string, body: unknown) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': uid },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      ok: boolean;
      data?: Record<string, unknown>;
      code?: string;
      message?: string;
    };
    return { status: res.status, headers: res.headers, body: json };
  }

  it('tasks: any member can tick or take for self; only sender or admin can assign others', async () => {
    const sent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_tasks_1',
      blocks: [
        {
          type: 'tasks',
          title: 'Launch checklist',
          items: [{ id: 'ti_1', text: 'Finalize copy' }],
        },
      ],
    });
    const msg = sent.body.data?.message as StoredMessageWithId;

    // Regular member Carol ticks and takes for herself
    const carolTake = await postJson('/api/blocks/task', 'carol', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
      itemId: 'ti_1',
      done: true,
      who: 'carol',
    });
    assert.equal(carolTake.status, 200);
    let tasksBlock = (carolTake.body.data?.message as StoredMessageWithId).blocks[0] as StoredTasksBlock;
    assert.equal(tasksBlock.items[0].done, true);
    assert.equal(tasksBlock.items[0].who, 'carol');

    // Regular member Carol CANNOT assign Bob
    const carolAssignOther = await postJson('/api/blocks/task', 'carol', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
      itemId: 'ti_1',
      who: 'bob',
    });
    assert.equal(carolAssignOther.status, 403);
    assert.equal(carolAssignOther.body.code, 'forbidden');

    // Group admin Bob CAN assign Alice
    const adminAssign = await postJson('/api/blocks/task', 'bob', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
      itemId: 'ti_1',
      who: 'alice',
    });
    assert.equal(adminAssign.status, 200);
    tasksBlock = (adminAssign.body.data?.message as StoredMessageWithId).blocks[0] as StoredTasksBlock;
    assert.equal(tasksBlock.items[0].who, 'alice');
  });

  it('vote: supports changeable vote, anonymous vs public storage, closesAt, and early close by sender/admin', async () => {
    const closesAt = env.getNow() + 60_000;

    // 1. Anonymous vote
    const anonSent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_vote_anon',
      blocks: [
        {
          type: 'vote',
          question: 'Lunch spot?',
          options: ['Ramen', 'Tacos'],
          anonymous: true,
          closesAt,
        },
      ],
    });
    const anonMsg = anonSent.body.data?.message as StoredMessageWithId;
    const anonBlockId = anonMsg.blocks[0].id;

    // Carol votes Ramen (0)
    const v1 = await postJson('/api/blocks/vote', 'carol', {
      chatId: 'grp_1',
      messageId: anonMsg.id,
      blockIndex: 0,
      optionIndex: 0,
    });
    assert.equal(v1.status, 200);
    let voteBlock = (v1.body.data?.message as StoredMessageWithId).blocks[0] as StoredVoteBlock;
    assert.equal(voteBlock.options[0].count, 1);
    assert.equal(voteBlock.options[1].count, 0);
    assert.equal(voteBlock.voters, undefined, 'Anonymous votes must never expose voter UIDs in message block');
    assert.equal(env.votes.get(`grp_1:${anonMsg.id}:${anonBlockId}_carol`)?.public, false);

    // Carol changes vote to Tacos (1)
    const v2 = await postJson('/api/blocks/vote', 'carol', {
      chatId: 'grp_1',
      messageId: anonMsg.id,
      blockIndex: 0,
      optionIndex: 1,
    });
    assert.equal(v2.status, 200);
    voteBlock = (v2.body.data?.message as StoredMessageWithId).blocks[0] as StoredVoteBlock;
    assert.equal(voteBlock.options[0].count, 0);
    assert.equal(voteBlock.options[1].count, 1);

    // Regular member Carol cannot close early
    const badClose = await postJson('/api/blocks/vote/close', 'carol', {
      chatId: 'grp_1',
      messageId: anonMsg.id,
      blockIndex: 0,
    });
    assert.equal(badClose.status, 403);

    // Admin Bob closes early
    const okClose = await postJson('/api/blocks/vote/close', 'bob', {
      chatId: 'grp_1',
      messageId: anonMsg.id,
      blockIndex: 0,
    });
    assert.equal(okClose.status, 200);

    // Voting after early close returns 409 vote_closed
    const afterClose = await postJson('/api/blocks/vote', 'alice', {
      chatId: 'grp_1',
      messageId: anonMsg.id,
      blockIndex: 0,
      optionIndex: 0,
    });
    assert.equal(afterClose.status, 409);
    assert.equal(afterClose.body.code, 'vote_closed');

    // 2. Public vote + closesAt expiry
    const pubSent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_vote_pub',
      blocks: [
        {
          type: 'vote',
          question: 'Release day?',
          options: ['Thu', 'Fri'],
          public: true,
          closesAt: env.getNow() + 10_000,
        },
      ],
    });
    const pubMsg = pubSent.body.data?.message as StoredMessageWithId;
    const pubBlockId = pubMsg.blocks[0].id;
    const pubVote = await postJson('/api/blocks/vote', 'bob', {
      chatId: 'grp_1',
      messageId: pubMsg.id,
      blockIndex: 0,
      optionIndex: 0,
    });
    assert.equal(pubVote.status, 200);
    const pubBlock = (pubVote.body.data?.message as StoredMessageWithId).blocks[0] as StoredVoteBlock;
    assert.equal(pubBlock.voters?.bob, 0);
    assert.equal(env.votes.get(`grp_1:${pubMsg.id}:${pubBlockId}_bob`)?.public, true);

    // Advance past closesAt -> vote_closed
    env.setNow(env.getNow() + 20_000);
    const expiredVote = await postJson('/api/blocks/vote', 'carol', {
      chatId: 'grp_1',
      messageId: pubMsg.id,
      blockIndex: 0,
      optionIndex: 1,
    });
    assert.equal(expiredVote.status, 409);
    assert.equal(expiredVote.body.code, 'vote_closed');
  });

  it('decision: initializes of = human member count, marks decided when all agree, and writes project note when decisionsToNotes is on', async () => {
    const sent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_dec_1',
      blocks: [{ type: 'decision', text: 'Ship v2 on Thursday morning.' }],
    });
    const msg = sent.body.data?.message as StoredMessageWithId;
    const initialBlock = msg.blocks[0] as StoredDecisionBlock;
    assert.equal(initialBlock.of, 3);
    assert.equal(initialBlock.agreedCount, 0);
    assert.equal(initialBlock.decided, false);

    // Alice and Bob agree -> not yet decided (2 of 3)
    await postJson('/api/blocks/decision/agree', 'alice', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
    });
    // Repeat by Alice is idempotent
    const repeatAlice = await postJson('/api/blocks/decision/agree', 'alice', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
    });
    let dec = (repeatAlice.body.data?.message as StoredMessageWithId).blocks[0] as StoredDecisionBlock;
    assert.equal(dec.agreedCount, 1);

    const bobAgree = await postJson('/api/blocks/decision/agree', 'bob', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
    });
    dec = (bobAgree.body.data?.message as StoredMessageWithId).blocks[0] as StoredDecisionBlock;
    assert.equal(dec.agreedCount, 2);
    assert.equal(dec.decided, false);
    assert.equal(env.projectNotes.get('proj_1')?.length, 0);

    // Carol agrees -> 3 of 3 -> decided + note added to proj_1!
    const carolAgree = await postJson('/api/blocks/decision/agree', 'carol', {
      chatId: 'grp_1',
      messageId: msg.id,
      blockIndex: 0,
    });
    dec = (carolAgree.body.data?.message as StoredMessageWithId).blocks[0] as StoredDecisionBlock;
    assert.equal(dec.agreedCount, 3);
    assert.equal(dec.decided, true);
    assert.equal(carolAgree.body.data?.noteAdded, true);
    assert.equal(env.projectNotes.get('proj_1')?.length, 1);
    assert.equal(env.projectNotes.get('proj_1')?.[0].body, 'Ship v2 on Thursday morning.');
  });

  it('hidden text: encrypts into hidden_texts, never stores plaintext on message or preview, enforces membership/ban/30-per-min rate limit, and deletes ciphertext when message is deleted', async () => {
    const sent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_hidden_1',
      blocks: [{ type: 'hidden', label: 'Wi-Fi password', text: 'Maple-4829-Forest' }],
    });
    assert.equal(sent.status, 200);
    const msg = sent.body.data?.message as StoredMessageWithId;
    const block = msg.blocks[0] as StoredHiddenBlock;

    assert.equal(block.type, 'hidden');
    assert.equal(block.label, 'Wi-Fi password');
    assert.ok(block.hiddenId);
    assert.equal(JSON.stringify(msg).includes('Maple-4829-Forest'), false, 'Plaintext must never appear in message doc');
    assert.equal(env.chats.get('grp_1')?.lastPreview.text, 'Hidden text');

    const storedCipher = env.hiddenTexts.get(block.hiddenId);
    assert.ok(storedCipher);
    assert.equal(storedCipher.keyVersion, 1);
    assert.equal(Buffer.from(storedCipher.iv, 'base64').length, 12);
    assert.notEqual(storedCipher.ciphertext, 'Maple-4829-Forest');

    // Member Carol reveals successfully
    const revealed = await postJson('/api/hidden/reveal', 'carol', {
      chatId: 'grp_1',
      hiddenId: block.hiddenId,
    });
    assert.equal(revealed.status, 200);
    assert.equal(revealed.body.data?.text, 'Maple-4829-Forest');

    // Non-member rejected
    const stranger = await postJson('/api/hidden/reveal', 'stranger', {
      chatId: 'grp_1',
      hiddenId: block.hiddenId,
    });
    assert.equal(stranger.status, 403);

    // Banned member rejected
    env.bans.add('grp_1_bob');
    const bannedReveal = await postJson('/api/hidden/reveal', 'bob', {
      chatId: 'grp_1',
      hiddenId: block.hiddenId,
    });
    assert.equal(bannedReveal.status, 403);
    assert.equal(bannedReveal.body.code, 'banned');

    // Rate limit (30/min per user)
    const { bucket } = computeMinuteBucket(env.getNow());
    env.revealCounters.set(`carol:${bucket}`, HIDDEN_REVEAL_LIMIT_PER_MINUTE);
    const rateLimited = await postJson('/api/hidden/reveal', 'carol', {
      chatId: 'grp_1',
      hiddenId: block.hiddenId,
    });
    assert.equal(rateLimited.status, 429);
    assert.equal(rateLimited.body.code, 'rate_limited');
    assert.ok(Number(rateLimited.headers.get('retry-after')) >= 1);

    // Deleting the parent message deletes hidden_texts/{hiddenId}
    const del = await postJson('/api/messages/delete', 'alice', {
      chatId: 'grp_1',
      messageId: msg.id,
    });
    assert.equal(del.status, 200);
    assert.equal(env.hiddenTexts.has(block.hiddenId), false, 'Deleting message must delete hidden_texts doc');

    // Reveal after deletion returns 404
    env.revealCounters.clear();
    const afterDel = await postJson('/api/hidden/reveal', 'carol', {
      chatId: 'grp_1',
      hiddenId: block.hiddenId,
    });
    assert.equal(afterDel.status, 404);
  });
});
