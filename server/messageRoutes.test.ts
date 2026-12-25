import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import {
  BLOCKS_PER_MESSAGE_MAX,
  CHAT_MSGS_PER_MINUTE,
  DECISION_MAX_CHARS,
  EDIT_WINDOW_MINUTES,
  MESSAGE_MAX_CHARS,
  SEND_LIMIT_PER_MINUTE,
  TABLE_CELL_MAX_CHARS,
  TABLE_MAX_COLS,
  TABLE_MAX_ROWS,
  TASK_ITEM_MAX_CHARS,
  TASKS_MAX_ITEMS,
  VOTE_MAX_OPTIONS,
  VOTE_OPTION_MAX_CHARS,
  VOTE_QUESTION_MAX_CHARS,
} from '../src/config';
import type {
  ChatDoc,
  ChatMemberDoc,
  FirestoreTimestamp,
  MessageAskInput,
  ProfileDoc,
  StoredBlock,
  StoredMessageWithId,
  StoredTextBlock,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { errorHandler } from './lib/errors';
import {
  computeMinuteBucket,
  resolveAiMentionsInBlocks,
  summarizeBlocksForPreview,
  type ChatAiNameEntry,
} from './lib/messageValidation';
import { createMessageRouter, type MessageStore } from './routes/messageRoutes';

function makeFakeTimestamp(ms: number): FirestoreTimestamp {
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toMillis: () => ms,
    toDate: () => new Date(ms),
  } as unknown as FirestoreTimestamp;
}

function createFakeMessageStore() {
  let nowMs = 1_700_000_000_000;
  let idCounter = 1;

  const chats = new Map<string, ChatDoc>();
  const members = new Map<string, ChatMemberDoc>(); // `${chatId}:${uid}`
  const bans = new Set<string>(); // `${chatId}_${uid}`
  const blocks = new Set<string>(); // `${blocker}:${blocked}`
  const profiles = new Map<string, ProfileDoc>();
  const messages = new Map<string, Map<string, StoredMessageWithId>>();
  const chatAis = new Map<string, ChatAiNameEntry[]>();
  const userRateCounters = new Map<string, number>();
  const chatRateCounters = new Map<string, number>();
  const afterSendCalls: Array<{ chatId: string; message: StoredMessageWithId }> = [];
  const collectTasksCalls: Array<{ chatId: string; messageId: string; itemCount: number }> = [];

  function reset() {
    nowMs = 1_700_000_000_000;
    idCounter = 1;
    chats.clear();
    members.clear();
    bans.clear();
    blocks.clear();
    profiles.clear();
    messages.clear();
    chatAis.clear();
    userRateCounters.clear();
    chatRateCounters.clear();
    afterSendCalls.length = 0;
    collectTasksCalls.length = 0;

    profiles.set('alice', { displayName: 'Alice', username: 'alice', photoUrl: null, deleted: false });
    profiles.set('bob', { displayName: 'Bob', username: 'bob', photoUrl: null, deleted: false });
    profiles.set('carol', { displayName: 'Carol', username: 'carol', photoUrl: null, deleted: false });

    const baseTs = makeFakeTimestamp(nowMs);

    chats.set('grp_1', {
      kind: 'group',
      title: 'Design Team',
      createdBy: 'alice',
      createdAt: baseTs,
      lastMessageAt: baseTs,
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
      joinedAt: baseTs,
      clearedAt: null,
      lastReadAt: baseTs,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });
    members.set('grp_1:bob', {
      role: 'admin',
      joinedAt: baseTs,
      clearedAt: null,
      lastReadAt: baseTs,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });
    members.set('grp_1:carol', {
      role: 'member',
      joinedAt: baseTs,
      clearedAt: null,
      lastReadAt: baseTs,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });

    chats.set('dm_1', {
      kind: 'dm',
      title: 'Direct chat',
      createdBy: 'alice',
      createdAt: baseTs,
      lastMessageAt: baseTs,
      lastPreview: { text: 'Started', fromName: 'System', ai: false },
      memberUids: ['alice', 'bob'],
      memberCount: 2,
      aiId: null,
      rules: {
        aiMentionOnly: true,
        quietHours: { on: false, start: '22:00', end: '08:00' },
        allowFights: false,
        onlyAdminsAddAIs: false,
        aiPerHour: 20,
        instructions: '',
      },
      summaries: { on: false, time: '18:00', writerAiId: null, includeVotes: true },
    });

    members.set('dm_1:alice', {
      role: 'member',
      joinedAt: baseTs,
      clearedAt: null,
      lastReadAt: baseTs,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });
    members.set('dm_1:bob', {
      role: 'member',
      joinedAt: baseTs,
      clearedAt: null,
      lastReadAt: baseTs,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    });

    chatAis.set('grp_1', [
      { aiId: 'ai_atlas', name: 'Atlas' },
      { aiId: 'ai_sage', name: 'Sage' },
    ]);
  }

  reset();

  const store: MessageStore = {
    async getChat(chatId) {
      return chats.get(chatId) ?? null;
    },
    async getMember(chatId, uid) {
      return members.get(`${chatId}:${uid}`) ?? null;
    },
    async isBanned(chatId, uid) {
      return bans.has(`${chatId}_${uid}`);
    },
    async hasBlockBetween(uidA, uidB) {
      return blocks.has(`${uidA}:${uidB}`) || blocks.has(`${uidB}:${uidA}`);
    },
    async hasBlocked(blockerUid, targetUid) {
      return blocks.has(`${blockerUid}:${targetUid}`);
    },
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },
    async findMessageByClientId(chatId, clientId) {
      const chatMsgs = messages.get(chatId);
      if (!chatMsgs) return null;
      for (const m of chatMsgs.values()) {
        if (m.clientId === clientId) return m;
      }
      return null;
    },
    async getMessage(chatId, messageId) {
      return messages.get(chatId)?.get(messageId) ?? null;
    },
    async getChatAis(chatId) {
      return chatAis.get(chatId) ?? [];
    },
    async consumeRateLimits({ uid, chatId, nowMs: ts }) {
      const { bucket, retryAfterSeconds } = computeMinuteBucket(ts);
      const uKey = `${uid}:${bucket}`;
      const cKey = `${chatId}:${bucket}`;
      const uCount = userRateCounters.get(uKey) ?? 0;
      const cCount = chatRateCounters.get(cKey) ?? 0;
      if (uCount >= SEND_LIMIT_PER_MINUTE) {
        return { ok: false, code: 'rate_limited', retryAfterSeconds };
      }
      if (cCount >= CHAT_MSGS_PER_MINUTE) {
        return { ok: false, code: 'chat_busy', retryAfterSeconds };
      }
      userRateCounters.set(uKey, uCount + 1);
      chatRateCounters.set(cKey, cCount + 1);
      return { ok: true };
    },
    async writeMessageAndUpdateChatBatch({
      chatId,
      senderId,
      senderName,
      clientId,
      blocks: msgBlocks,
      replyTo,
      ask,
      mentions,
    }: {
      chatId: string;
      senderId: string;
      senderName: string;
      clientId: string;
      blocks: StoredBlock[];
      replyTo: string | null;
      ask: MessageAskInput | null;
      mentions: string[];
    }) {
      const id = `msg_${idCounter++}`;
      const ts = makeFakeTimestamp(nowMs);
      const doc: StoredMessageWithId = {
        id,
        senderId,
        aiId: null,
        kind: 'msg',
        blocks: msgBlocks,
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

      const chat = chats.get(chatId);
      if (chat) {
        chat.lastMessageAt = ts;
        chat.lastPreview = {
          text: summarizeBlocksForPreview(msgBlocks),
          fromName: senderName,
          ai: false,
        };
      }
      return doc;
    },
    async editMessage({
      chatId,
      messageId,
      blocks: nextBlocks,
      mentions,
    }: {
      chatId: string;
      messageId: string;
      blocks: StoredTextBlock[];
      mentions: string[];
    }) {
      const existing = messages.get(chatId)?.get(messageId);
      if (!existing) throw new Error('missing message');
      const updated: StoredMessageWithId = {
        ...existing,
        blocks: nextBlocks,
        mentions,
        editedAt: makeFakeTimestamp(nowMs),
      };
      messages.get(chatId)!.set(messageId, updated);
      return updated;
    },
    async deleteMessageForEveryone({ chatId, messageId }) {
      const existing = messages.get(chatId)?.get(messageId);
      if (!existing) throw new Error('missing message');
      const deletedAt = makeFakeTimestamp(nowMs);
      messages.get(chatId)!.set(messageId, {
        ...existing,
        blocks: [],
        mentions: [],
        deletedAt,
      });
      return { chatId, messageId, deletedAt };
    },
    async collectTasksForChatProjects({ chatId, messageId, blocks: msgBlocks }) {
      const itemCount = msgBlocks.reduce(
        (acc, b) => (b.type === 'tasks' ? acc + b.items.length : acc),
        0
      );
      collectTasksCalls.push({ chatId, messageId, itemCount });
      return itemCount;
    },
  };

  return {
    store,
    chats,
    members,
    bans,
    blocks,
    messages,
    chatAis,
    userRateCounters,
    chatRateCounters,
    afterSendCalls,
    collectTasksCalls,
    reset,
    getNow: () => nowMs,
    setNow: (v: number) => {
      nowMs = v;
    },
  };
}

describe('Task 6: Message routes (send, edit, delete, mentions, rate limits, blocks)', () => {
  let server: http.Server;
  let baseUrl = '';
  const env = createFakeMessageStore();

  before(async () => {
    const app = express();
    app.use(express.json());

    const fakeAuth = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
      const uid = req.header('x-test-uid');
      if (!uid) {
        _res.status(401).json({ ok: false, error: { code: 'unauthenticated', message: 'Missing uid' } });
        return;
      }
      req.uid = uid;
      next();
    };

    app.use(
      '/api',
      createMessageRouter({
        store: env.store,
        authMiddleware: fakeAuth,
        afterSendHook: async (chatId, message) => {
          env.afterSendCalls.push({ chatId, message });
        },
        nowFn: () => env.getNow(),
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
      headers: {
        'Content-Type': 'application/json',
        'x-test-uid': uid,
      },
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

  it('sends multi-block messages, updates chat preview/lastMessageAt in batch, resolves @mentions, and calls afterSend', async () => {
    const res = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_send_1',
      blocks: [
        { type: 'text', text: 'Hey @Atlas and @sage, please review this table!' },
        {
          type: 'table',
          title: 'Sprint Plan',
          headers: ['Item', 'Owner'],
          rows: [['API', 'Alice']],
        },
        {
          type: 'tasks',
          title: 'Checklist',
          items: [{ text: 'Write tests', who: 'Bob' }],
        },
        {
          type: 'vote',
          question: 'Ship today?',
          options: ['Yes', 'Tomorrow'],
          anonymous: true,
        },
        {
          type: 'decision',
          text: 'Use batched writes for chat preview updates.',
        },
      ],
      ask: { aiId: 'ai_atlas', learning: true },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    const msg = res.body.data?.message as StoredMessageWithId;
    assert.equal(msg.senderId, 'alice');
    assert.equal(msg.aiId, null);
    assert.equal(msg.kind, 'msg');
    assert.equal(msg.aiHandled, false);
    assert.equal(msg.blocks.length, 5);
    assert.deepEqual(msg.mentions, ['ai_atlas', 'ai_sage']);
    assert.equal(env.chats.get('grp_1')?.lastPreview.fromName, 'Alice');
    assert.equal(
      env.chats.get('grp_1')?.lastPreview.text,
      'Hey @Atlas and @sage, please review this table!'
    );
    assert.equal(env.afterSendCalls.length, 1);
    assert.equal(env.afterSendCalls[0].chatId, 'grp_1');
    assert.equal(env.afterSendCalls[0].message.id, msg.id);
  });

  it('returns the first message idempotently on repeated clientId without invoking afterSend twice', async () => {
    const first = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_dup_1',
      blocks: [{ type: 'text', text: 'First send' }],
    });
    const second = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_dup_1',
      blocks: [{ type: 'text', text: 'Retry send' }],
    });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(
      (second.body.data?.message as StoredMessageWithId).id,
      (first.body.data?.message as StoredMessageWithId).id
    );
    assert.equal(second.body.data?.duplicate, true);
    assert.equal(env.afterSendCalls.length, 1);
  });

  it('rejects image, file, and voice blocks with media_disabled and rejects game blocks', async () => {
    for (const type of ['image', 'file', 'voice']) {
      const res = await postJson('/api/chats/grp_1/messages', 'alice', {
        clientId: `cid_${type}`,
        blocks: [{ type, url: 'https://example.com/a' }],
      });
      assert.equal(res.status, 400);
      assert.equal(res.body.code, 'media_disabled');
    }

    const res = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_game',
      blocks: [{ type: 'game' }],
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'block_type_not_allowed');
  });

  it('enforces Zod block limits (block count, text total, table, tasks, vote, decision)', async () => {
    // Too many blocks
    const tooManyBlocks = Array.from({ length: BLOCKS_PER_MESSAGE_MAX + 1 }, () => ({
      type: 'text',
      text: 'hi',
    }));
    assert.equal(
      (await postJson('/api/chats/grp_1/messages', 'alice', { clientId: 'c1', blocks: tooManyBlocks })).status,
      400
    );

    // Total text exceeds MESSAGE_MAX_CHARS
    const longHalf = 'a'.repeat(Math.floor(MESSAGE_MAX_CHARS / 2) + 1);
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c2',
          blocks: [
            { type: 'text', text: longHalf },
            { type: 'text', text: longHalf },
          ],
        })
      ).status,
      400
    );

    // Table > 6 cols
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c3',
          blocks: [
            {
              type: 'table',
              headers: Array.from({ length: TABLE_MAX_COLS + 1 }, (_, i) => `C${i}`),
              rows: [],
            },
          ],
        })
      ).status,
      400
    );

    // Table > 30 rows
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c4',
          blocks: [
            {
              type: 'table',
              headers: ['C1'],
              rows: Array.from({ length: TABLE_MAX_ROWS + 1 }, () => ['x']),
            },
          ],
        })
      ).status,
      400
    );

    // Table cell > 200 chars
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c5',
          blocks: [
            {
              type: 'table',
              headers: ['C1'],
              rows: [['x'.repeat(TABLE_CELL_MAX_CHARS + 1)]],
            },
          ],
        })
      ).status,
      400
    );

    // Tasks > 30 items or item > 120 chars
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c6',
          blocks: [
            {
              type: 'tasks',
              items: Array.from({ length: TASKS_MAX_ITEMS + 1 }, (_, i) => ({ text: `T${i}` })),
            },
          ],
        })
      ).status,
      400
    );
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c7',
          blocks: [{ type: 'tasks', items: [{ text: 't'.repeat(TASK_ITEM_MAX_CHARS + 1) }] }],
        })
      ).status,
      400
    );

    // Vote question > 200, options < 2 or > 6 or option > 80
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c8',
          blocks: [
            {
              type: 'vote',
              question: 'q'.repeat(VOTE_QUESTION_MAX_CHARS + 1),
              options: ['A', 'B'],
            },
          ],
        })
      ).status,
      400
    );
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c9',
          blocks: [{ type: 'vote', question: 'Q?', options: ['Only one'] }],
        })
      ).status,
      400
    );
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c10',
          blocks: [
            {
              type: 'vote',
              question: 'Q?',
              options: Array.from({ length: VOTE_MAX_OPTIONS + 1 }, (_, i) => `Opt ${i}`),
            },
          ],
        })
      ).status,
      400
    );
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c11',
          blocks: [
            {
              type: 'vote',
              question: 'Q?',
              options: ['A', 'o'.repeat(VOTE_OPTION_MAX_CHARS + 1)],
            },
          ],
        })
      ).status,
      400
    );

    // Decision > 200 chars
    assert.equal(
      (
        await postJson('/api/chats/grp_1/messages', 'alice', {
          clientId: 'c12',
          blocks: [{ type: 'decision', text: 'd'.repeat(DECISION_MAX_CHARS + 1) }],
        })
      ).status,
      400
    );
  });

  it('rejects non-members, banned users, and blocked DM participants', async () => {
    const nonMember = await postJson('/api/chats/grp_1/messages', 'stranger', {
      clientId: 'cid_nonmember',
      blocks: [{ type: 'text', text: 'Hi' }],
    });
    assert.equal(nonMember.status, 403);
    assert.equal(nonMember.body.code, 'forbidden');

    env.bans.add('grp_1_carol');
    const banned = await postJson('/api/chats/grp_1/messages', 'carol', {
      clientId: 'cid_banned',
      blocks: [{ type: 'text', text: 'Hi' }],
    });
    assert.equal(banned.status, 403);
    assert.equal(banned.body.code, 'banned');

    // Task 22: Blocking is silent — Bob blocked Alice, so Alice's DM send succeeds silently;
    // Bob (the blocker) trying to message Alice gets 'blocked'.
    env.blocks.add('bob:alice');
    const silentDm = await postJson('/api/chats/dm_1/messages', 'alice', {
      clientId: 'cid_dm_silent',
      blocks: [{ type: 'text', text: 'Hello Bob' }],
    });
    assert.equal(silentDm.status, 200);

    const blockerDm = await postJson('/api/chats/dm_1/messages', 'bob', {
      clientId: 'cid_dm_blocked',
      blocks: [{ type: 'text', text: 'Hello Alice' }],
    });
    assert.equal(blockerDm.status, 403);
    assert.equal(blockerDm.body.code, 'blocked');
  });

  it('returns 429 with Retry-After and rate_limited or chat_busy when per-minute limits are exceeded', async () => {
    const { bucket } = computeMinuteBucket(env.getNow());
    env.userRateCounters.set(`alice:${bucket}`, SEND_LIMIT_PER_MINUTE);

    const userLimited = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_rate_u',
      blocks: [{ type: 'text', text: 'Too fast' }],
    });
    assert.equal(userLimited.status, 429);
    assert.equal(userLimited.body.code, 'rate_limited');
    assert.ok(Number(userLimited.headers.get('retry-after')) >= 1);

    env.userRateCounters.clear();
    env.chatRateCounters.set(`grp_1:${bucket}`, CHAT_MSGS_PER_MINUTE);

    const chatBusy = await postJson('/api/chats/grp_1/messages', 'bob', {
      clientId: 'cid_rate_c',
      blocks: [{ type: 'text', text: 'Busy chat' }],
    });
    assert.equal(chatBusy.status, 429);
    assert.equal(chatBusy.body.code, 'chat_busy');
    assert.ok(Number(chatBusy.headers.get('retry-after')) >= 1);
  });

  it('edits sender text messages within EDIT_WINDOW_MINUTES and rejects non-sender, non-text, or expired edits', async () => {
    const sent = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_edit_src',
      blocks: [{ type: 'text', text: 'Original text' }],
    });
    const msgId = (sent.body.data?.message as StoredMessageWithId).id;

    // Non-sender cannot edit
    const otherEdit = await postJson('/api/messages/edit', 'bob', {
      chatId: 'grp_1',
      messageId: msgId,
      blocks: [{ type: 'text', text: 'Hacked' }],
    });
    assert.equal(otherEdit.status, 403);

    // Non-text block rejected
    const badBlockEdit = await postJson('/api/messages/edit', 'alice', {
      chatId: 'grp_1',
      messageId: msgId,
      blocks: [{ type: 'decision', text: 'No' }],
    });
    assert.equal(badBlockEdit.status, 400);

    // Sender edit within window succeeds and updates mentions + editedAt
    env.setNow(env.getNow() + 5 * 60_000);
    const okEdit = await postJson('/api/messages/edit', 'alice', {
      chatId: 'grp_1',
      messageId: msgId,
      blocks: [{ type: 'text', text: 'Updated text for @Atlas' }],
    });
    assert.equal(okEdit.status, 200);
    const editedMsg = okEdit.body.data?.message as StoredMessageWithId;
    assert.ok(editedMsg.editedAt !== null);
    assert.deepEqual(editedMsg.mentions, ['ai_atlas']);

    // Expired edit (> EDIT_WINDOW_MINUTES) fails
    env.setNow(env.getNow() + (EDIT_WINDOW_MINUTES + 1) * 60_000);
    const expiredEdit = await postJson('/api/messages/edit', 'alice', {
      chatId: 'grp_1',
      messageId: msgId,
      blocks: [{ type: 'text', text: 'Too late' }],
    });
    assert.equal(expiredEdit.status, 403);
    assert.equal(expiredEdit.body.code, 'edit_window_expired');
  });

  it('allows delete for everyone by sender, group admin, or owner, clearing blocks and setting deletedAt', async () => {
    const sentByCarol = await postJson('/api/chats/grp_1/messages', 'carol', {
      clientId: 'cid_del_1',
      blocks: [{ type: 'text', text: 'Carol message' }],
    });
    const msg1 = (sentByCarol.body.data?.message as StoredMessageWithId).id;

    // Group admin (bob) can delete Carol's message
    const delByAdmin = await postJson('/api/messages/delete', 'bob', {
      chatId: 'grp_1',
      messageId: msg1,
    });
    assert.equal(delByAdmin.status, 200);
    const stored1 = env.messages.get('grp_1')?.get(msg1);
    assert.deepEqual(stored1?.blocks, []);
    assert.ok(stored1?.deletedAt !== null);

    // Regular member (carol) cannot delete Alice's message
    const sentByAlice = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_del_2',
      blocks: [{ type: 'text', text: 'Alice message' }],
    });
    const msg2 = (sentByAlice.body.data?.message as StoredMessageWithId).id;
    const delByMember = await postJson('/api/messages/delete', 'carol', {
      chatId: 'grp_1',
      messageId: msg2,
    });
    assert.equal(delByMember.status, 403);

    // Sender (alice) can delete her own message
    const delBySender = await postJson('/api/messages/delete', 'alice', {
      chatId: 'grp_1',
      messageId: msg2,
    });
    assert.equal(delBySender.status, 200);
  });

  it('resolveAiMentionsInBlocks skips ambiguous duplicate AI names and deduplicates repeated mentions', () => {
    const resolved = resolveAiMentionsInBlocks(
      [{ id: 't1', type: 'text', text: '@Atlas @atlas @Dup @Unknown' }],
      [
        { aiId: 'ai_1', name: 'Atlas' },
        { aiId: 'ai_2', name: 'Dup' },
        { aiId: 'ai_3', name: 'dup' },
      ]
    );
    assert.deepEqual(resolved, ['ai_1']);
  });

  it('Task 8: invokes collectTasksForChatProjects when sending a tasks block and skips plain text', async () => {
    const plainRes = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_plain_t8',
      blocks: [{ type: 'text', text: 'Just text' }],
    });
    assert.equal(plainRes.status, 200);
    assert.equal(env.collectTasksCalls.length, 0);

    const tasksRes = await postJson('/api/chats/grp_1/messages', 'alice', {
      clientId: 'cid_tasks_t8',
      blocks: [
        {
          type: 'tasks',
          items: [
            { id: 't1', text: 'Pack boxes', who: 'alice', done: false },
            { id: 't2', text: 'Return keys', who: null, done: false },
          ],
        },
      ],
    });
    assert.equal(tasksRes.status, 200);
    assert.equal(env.collectTasksCalls.length, 1);
    assert.equal(env.collectTasksCalls[0].chatId, 'grp_1');
    assert.equal(env.collectTasksCalls[0].itemCount, 2);
  });
});
