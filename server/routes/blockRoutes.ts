import express, { type NextFunction, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  BLOCKS_PER_MESSAGE_MAX,
  HIDDEN_REVEAL_LIMIT_PER_MINUTE,
  MAX_ID_LENGTH,
  SAFE_ID_PATTERN,
} from '../../src/config';
import type {
  ChatDoc,
  ChatMemberDoc,
  FirestoreTimestamp,
  HiddenTextDoc,
  MessageDoc,
  ProjectDoc,
  ProjectTaskDoc,
  StoredBlock,
  StoredDecisionBlock,
  StoredMessageWithId,
  StoredTasksBlock,
  StoredVoteBlock,
  VoteDoc,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { decryptText, type CryptoEnv } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { computeMinuteBucket } from '../lib/messageValidation';
import {
  adjustCountsForNoteChange,
  adjustCountsForTaskToggle,
  collectedTaskDocId,
  decisionNoteDocId,
} from '../lib/projectValidation';

const safeIdRegex = new RegExp(SAFE_ID_PATTERN);

const safeIdSchema = z
  .string()
  .trim()
  .min(1, 'ID is required.')
  .max(MAX_ID_LENGTH, 'ID is too long.')
  .regex(safeIdRegex, 'ID contains invalid characters.');

const blockIndexSchema = z
  .number()
  .int('Block index must be an integer.')
  .min(0, 'Block index must be non-negative.')
  .max(BLOCKS_PER_MESSAGE_MAX - 1, 'Block index out of range.');

const taskBlockActionSchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
    blockIndex: blockIndexSchema,
    itemId: safeIdSchema,
    done: z.boolean().optional(),
    who: z.union([safeIdSchema, z.null()]).optional(),
  })
  .strict()
  .refine((data) => data.done !== undefined || data.who !== undefined, {
    message: 'Provide at least one of done or who.',
  });

const voteBlockActionSchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
    blockIndex: blockIndexSchema,
    optionIndex: z.number().int().min(0).max(20),
  })
  .strict();

const voteCloseSchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
    blockIndex: blockIndexSchema,
  })
  .strict();

const decisionAgreeSchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
    blockIndex: blockIndexSchema,
  })
  .strict();

const hiddenRevealSchema = z
  .object({
    chatId: safeIdSchema,
    hiddenId: safeIdSchema,
  })
  .strict();

function tsToMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (
    typeof val === 'object' &&
    'seconds' in val &&
    typeof (val as { seconds?: unknown }).seconds === 'number'
  ) {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function isGroupModerator(chat: ChatDoc, member: ChatMemberDoc): boolean {
  return chat.kind === 'group' && (member.role === 'owner' || member.role === 'admin');
}

function isMessageSender(message: MessageDoc, uid: string): boolean {
  return message.senderId === uid && message.aiId === null;
}

export interface BlockStore {
  updateTaskInTransaction(params: {
    chatId: string;
    messageId: string;
    blockIndex: number;
    itemId: string;
    uid: string;
    done?: boolean;
    who?: string | null;
  }): Promise<StoredMessageWithId>;

  castVoteInTransaction(params: {
    chatId: string;
    messageId: string;
    blockIndex: number;
    optionIndex: number;
    uid: string;
    nowMs: number;
  }): Promise<StoredMessageWithId>;

  closeVoteInTransaction(params: {
    chatId: string;
    messageId: string;
    blockIndex: number;
    uid: string;
    nowMs: number;
  }): Promise<StoredMessageWithId>;

  agreeDecisionInTransaction(params: {
    chatId: string;
    messageId: string;
    blockIndex: number;
    uid: string;
    nowMs: number;
  }): Promise<{ message: StoredMessageWithId; noteAdded: boolean }>;

  checkMemberAndNotBanned(chatId: string, uid: string): Promise<void>;

  consumeRevealRateLimit(params: {
    uid: string;
    nowMs: number;
  }): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }>;

  getHiddenTextForReveal(params: {
    chatId: string;
    hiddenId: string;
  }): Promise<HiddenTextDoc | null>;
}

const firestoreBlockStore: BlockStore = {
  async updateTaskInTransaction({ chatId, messageId, blockIndex, itemId, uid, done, who }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const banRef = db.collection('bans').doc(`${chatId}_${uid}`);
    const msgRef = chatRef.collection('messages').doc(messageId);
    const projectsQuery = db.collection('projects').where('chatId', '==', chatId).limit(10);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, banSnap, msgSnap, projectsSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(banRef),
        tx.get(msgRef),
        tx.get(projectsQuery),
      ]);

      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const chat = chatSnap.data() as ChatDoc;
      const member = memberSnap.data() as ChatMemberDoc;
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (banSnap.exists) {
        throw new AppError('banned', 'You are banned from this chat.', 403);
      }
      if (!msgSnap.exists) {
        throw new AppError('not_found', 'Message not found.', 404);
      }

      const msg = msgSnap.data() as MessageDoc;
      if (msg.deletedAt) {
        throw new AppError('message_deleted', 'Cannot update a deleted message.', 409);
      }

      const blocks = Array.isArray(msg.blocks) ? [...msg.blocks] : [];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'tasks') {
        throw new AppError('not_found', 'Tasks block not found at that index.', 404);
      }

      const tasksBlock: StoredTasksBlock = {
        ...target,
        items: target.items.map((it) => ({ ...it })),
      };
      const itemIdx = tasksBlock.items.findIndex((it) => it.id === itemId);
      if (itemIdx === -1) {
        throw new AppError('not_found', 'Task item not found.', 404);
      }

      const currentItem = tasksBlock.items[itemIdx];
      if (who !== undefined) {
        const canAssignAnyone = isMessageSender(msg, uid) || isGroupModerator(chat, member);
        const isSelfTake = who === uid;
        const isSelfRelease = who === null && currentItem.who === uid;

        if (!canAssignAnyone && !isSelfTake && !isSelfRelease) {
          throw new AppError(
            'forbidden',
            'Only the message sender or a group admin can assign tasks to other members.',
            403
          );
        }

        if (who !== null && !chat.memberUids.includes(who)) {
          throw new AppError(
            'validation_error',
            'Task assignee must be a member of this chat.',
            400
          );
        }

        currentItem.who = who;
      }

      if (done !== undefined) {
        currentItem.done = done;
      }

      // Read any synced project task docs BEFORE performing writes so both sides update in ONE transaction
      const syncDocId = collectedTaskDocId(messageId, itemId);
      const syncedTaskSnaps = await Promise.all(
        projectsSnap.docs.map((projDoc) =>
          tx.get(projDoc.ref.collection('tasks').doc(syncDocId))
        )
      );

      blocks[blockIndex] = tasksBlock;
      tx.update(msgRef, { blocks });

      const nowTs = Timestamp.now();
      for (let i = 0; i < projectsSnap.docs.length; i++) {
        const projDoc = projectsSnap.docs[i];
        const taskSnap = syncedTaskSnaps[i];
        if (!taskSnap.exists) continue;

        const projData = projDoc.data() as ProjectDoc;
        const existingTask = taskSnap.data() as ProjectTaskDoc;
        const nextTaskDone = done !== undefined ? done : Boolean(existingTask.done);
        const nextTaskWho = who !== undefined ? who : (existingTask.who ?? null);
        const nextCounts = adjustCountsForTaskToggle(
          projData.counts,
          Boolean(existingTask.done),
          nextTaskDone
        );

        tx.update(taskSnap.ref, {
          done: nextTaskDone,
          who: nextTaskWho,
        });
        tx.update(projDoc.ref, {
          counts: nextCounts,
          updatedAt: nowTs,
        });
      }

      return { id: msgSnap.id, ...msg, blocks };
    });
  },

  async castVoteInTransaction({ chatId, messageId, blockIndex, optionIndex, uid, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const banRef = db.collection('bans').doc(`${chatId}_${uid}`);
    const msgRef = chatRef.collection('messages').doc(messageId);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, banSnap, msgSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(banRef),
        tx.get(msgRef),
      ]);

      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (banSnap.exists) {
        throw new AppError('banned', 'You are banned from this chat.', 403);
      }
      if (!msgSnap.exists) {
        throw new AppError('not_found', 'Message not found.', 404);
      }

      const msg = msgSnap.data() as MessageDoc;
      if (msg.deletedAt) {
        throw new AppError('message_deleted', 'Cannot vote on a deleted message.', 409);
      }

      const blocks = Array.isArray(msg.blocks) ? [...msg.blocks] : [];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'vote') {
        throw new AppError('not_found', 'Vote block not found at that index.', 404);
      }

      if (target.closedAt != null) {
        throw new AppError('vote_closed', 'This vote is closed.', 409);
      }
      const closesAtMs = tsToMs(target.closesAt);
      if (closesAtMs !== null && nowMs >= closesAtMs) {
        throw new AppError('vote_closed', 'This vote has closed.', 409);
      }

      if (optionIndex < 0 || optionIndex >= target.options.length) {
        throw new AppError('validation_error', 'Vote option index is out of range.', 400);
      }

      const blockId = target.id || `vote_${blockIndex}`;
      const ballotRef = msgRef.collection('votes').doc(`${blockId}_${uid}`);
      const ballotSnap = await tx.get(ballotRef);
      const prevOptionIndex = ballotSnap.exists
        ? Number((ballotSnap.data() as VoteDoc).optionIndex)
        : null;

      const options = target.options.map((opt) => ({ ...opt }));
      if (prevOptionIndex !== optionIndex) {
        if (
          prevOptionIndex !== null &&
          Number.isInteger(prevOptionIndex) &&
          prevOptionIndex >= 0 &&
          prevOptionIndex < options.length
        ) {
          options[prevOptionIndex].count = Math.max(0, options[prevOptionIndex].count - 1);
        }
        options[optionIndex].count = options[optionIndex].count + 1;
      }

      const totalVotes = options.reduce((sum, opt) => sum + opt.count, 0);
      const isPublic = target.public === true && target.anonymous !== true;
      const nowTs = Timestamp.fromMillis(nowMs);

      const nextVoteBlock: StoredVoteBlock = {
        ...target,
        public: isPublic,
        anonymous: !isPublic,
        options,
        totalVotes,
      };

      if (isPublic) {
        nextVoteBlock.voters = {
          ...(target.voters ?? {}),
          [uid]: optionIndex,
        };
      } else {
        // Strictly omit voter identities on anonymous votes
        delete nextVoteBlock.voters;
      }

      const ballotDoc: VoteDoc = {
        optionIndex,
        at: nowTs as unknown as FirestoreTimestamp,
        public: isPublic,
        uid,
        blockId,
      };

      blocks[blockIndex] = nextVoteBlock;
      tx.set(ballotRef, ballotDoc);
      tx.update(msgRef, { blocks });

      return { id: msgSnap.id, ...msg, blocks };
    });
  },

  async closeVoteInTransaction({ chatId, messageId, blockIndex, uid, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const banRef = db.collection('bans').doc(`${chatId}_${uid}`);
    const msgRef = chatRef.collection('messages').doc(messageId);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, banSnap, msgSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(banRef),
        tx.get(msgRef),
      ]);

      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const chat = chatSnap.data() as ChatDoc;
      const member = memberSnap.data() as ChatMemberDoc;
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (banSnap.exists) {
        throw new AppError('banned', 'You are banned from this chat.', 403);
      }
      if (!msgSnap.exists) {
        throw new AppError('not_found', 'Message not found.', 404);
      }

      const msg = msgSnap.data() as MessageDoc;
      if (msg.deletedAt) {
        throw new AppError('message_deleted', 'Cannot close a vote on a deleted message.', 409);
      }

      if (!isMessageSender(msg, uid) && !isGroupModerator(chat, member)) {
        throw new AppError(
          'forbidden',
          'Only the message sender or a group admin can close this vote early.',
          403
        );
      }

      const blocks = Array.isArray(msg.blocks) ? [...msg.blocks] : [];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'vote') {
        throw new AppError('not_found', 'Vote block not found at that index.', 404);
      }

      if (target.closedAt != null) {
        return { id: msgSnap.id, ...msg, blocks };
      }

      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      blocks[blockIndex] = {
        ...target,
        closedAt: nowTs,
      };
      tx.update(msgRef, { blocks });

      return { id: msgSnap.id, ...msg, blocks };
    });
  },

  async agreeDecisionInTransaction({ chatId, messageId, blockIndex, uid, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const banRef = db.collection('bans').doc(`${chatId}_${uid}`);
    const msgRef = chatRef.collection('messages').doc(messageId);

    const txResult = await db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, banSnap, msgSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(banRef),
        tx.get(msgRef),
      ]);

      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (banSnap.exists) {
        throw new AppError('banned', 'You are banned from this chat.', 403);
      }
      if (!msgSnap.exists) {
        throw new AppError('not_found', 'Message not found.', 404);
      }

      const msg = msgSnap.data() as MessageDoc;
      if (msg.deletedAt) {
        throw new AppError('message_deleted', 'Cannot agree on a deleted message.', 409);
      }

      const blocks = Array.isArray(msg.blocks) ? [...msg.blocks] : [];
      const target = blocks[blockIndex];
      if (!target || target.type !== 'decision') {
        throw new AppError('not_found', 'Decision block not found at that index.', 404);
      }

      const existingUids = Array.isArray(target.agreeUids) ? [...target.agreeUids] : [];
      if (!existingUids.includes(uid)) {
        existingUids.push(uid);
      }

      const ofCount =
        typeof target.of === 'number' && target.of > 0
          ? target.of
          : Math.max(1, target.totalCount || chat.memberUids.length);

      const wasDecided = Boolean(target.decided);
      const isNowDecided = wasDecided || existingUids.length >= ofCount;
      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

      const updatedDecision: StoredDecisionBlock = {
        ...target,
        of: ofCount,
        totalCount: ofCount,
        agreeUids: existingUids,
        agreedCount: existingUids.length,
        decided: isNowDecided,
        decidedAt: isNowDecided ? (target.decidedAt ?? nowTs) : null,
      };

      blocks[blockIndex] = updatedDecision;
      tx.update(msgRef, { blocks });

      return {
        message: { id: msgSnap.id, ...msg, blocks } as StoredMessageWithId,
        justDecided: !wasDecided && isNowDecided,
        decisionText: updatedDecision.statement || updatedDecision.text || '',
      };
    });

    let noteAdded = false;
    if (txResult.justDecided && txResult.decisionText) {
      const projectsSnap = await db
        .collection('projects')
        .where('chatId', '==', chatId)
        .limit(10)
        .get();

      const noteDocId = decisionNoteDocId(messageId, blockIndex);
      for (const projDoc of projectsSnap.docs) {
        const proj = projDoc.data() as ProjectDoc;
        if (proj.rules?.decisionsToNotes === true) {
          const projRef = projDoc.ref;
          const noteRef = projRef.collection('notes').doc(noteDocId);
          const nowTs = Timestamp.fromMillis(nowMs);
          const created = await db.runTransaction(async (ptx) => {
            const [freshProj, existingNote] = await Promise.all([
              ptx.get(projRef),
              ptx.get(noteRef),
            ]);
            if (!freshProj.exists || existingNote.exists) return false;
            const freshData = freshProj.data() as ProjectDoc;
            if (freshData.rules?.decisionsToNotes !== true) return false;
            const nextCounts = adjustCountsForNoteChange(freshData.counts, 1);
            ptx.set(noteRef, {
              title: 'Decision reached',
              body: txResult.decisionText,
              by: uid,
              ai: false,
              createdAt: nowTs,
              updatedAt: nowTs,
            });
            ptx.update(projRef, {
              counts: nextCounts,
              updatedAt: nowTs,
            });
            return true;
          });
          if (created) noteAdded = true;
        }
      }
    }

    return { message: txResult.message, noteAdded };
  },

  async checkMemberAndNotBanned(chatId, uid) {
    const chatRef = db.collection('chats').doc(chatId);
    const [chatSnap, memberSnap, banSnap] = await Promise.all([
      chatRef.get(),
      chatRef.collection('members').doc(uid).get(),
      db.collection('bans').doc(`${chatId}_${uid}`).get(),
    ]);

    if (!chatSnap.exists || !memberSnap.exists) {
      throw new AppError('forbidden', 'You are not a member of this chat.', 403);
    }
    const chat = chatSnap.data() as ChatDoc;
    if (!chat.memberUids.includes(uid)) {
      throw new AppError('forbidden', 'You are not a member of this chat.', 403);
    }
    if (banSnap.exists) {
      throw new AppError('banned', 'You are banned from this chat.', 403);
    }
  },

  async consumeRevealRateLimit({ uid, nowMs }) {
    const { bucket, retryAfterSeconds, expiresAtMs } = computeMinuteBucket(nowMs);
    const counterRef = db.collection('rate_limits').doc(`hidden_reveal_${uid}_${bucket}`);
    const expiresAt = Timestamp.fromMillis(expiresAtMs);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(counterRef);
      const count = snap.exists ? Number((snap.data() as { count?: number }).count ?? 0) : 0;
      if (count >= HIDDEN_REVEAL_LIMIT_PER_MINUTE) {
        return { ok: false as const, retryAfterSeconds };
      }
      tx.set(counterRef, { count: count + 1, expiresAt }, { merge: true });
      return { ok: true as const };
    });
  },

  async getHiddenTextForReveal({ chatId, hiddenId }) {
    const snap = await db.collection('hidden_texts').doc(hiddenId).get();
    if (!snap.exists) return null;
    const doc = snap.data() as HiddenTextDoc;
    if (doc.chatId !== chatId) {
      throw new AppError('forbidden', 'Hidden text does not belong to this chat.', 403);
    }
    if (doc.messageId) {
      const msgSnap = await db
        .collection('chats')
        .doc(chatId)
        .collection('messages')
        .doc(doc.messageId)
        .get();
      if (!msgSnap.exists || (msgSnap.data() as MessageDoc).deletedAt) {
        return null;
      }
    }
    return doc;
  },
};

export interface BlockRouterDeps {
  store?: BlockStore;
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  nowFn?: () => number;
  cryptoEnv?: CryptoEnv;
}

export function createBlockRouter(deps: BlockRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreBlockStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const cryptoEnv = deps.cryptoEnv ?? process.env;

  const router = express.Router();

  // POST /api/blocks/task { chatId, messageId, blockIndex, itemId, done?, who? }
  router.post(
    '/blocks/task',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = taskBlockActionSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid task update payload.',
            400
          );
        }

        const message = await store.updateTaskInTransaction({
          ...parsed.data,
          uid,
        });
        res.json({ ok: true, data: { message } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/blocks/vote { chatId, messageId, blockIndex, optionIndex }
  router.post(
    '/blocks/vote',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = voteBlockActionSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid vote payload.',
            400
          );
        }

        const message = await store.castVoteInTransaction({
          ...parsed.data,
          uid,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data: { message } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/blocks/vote/close { chatId, messageId, blockIndex }
  router.post(
    '/blocks/vote/close',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = voteCloseSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid close vote payload.',
            400
          );
        }

        const message = await store.closeVoteInTransaction({
          ...parsed.data,
          uid,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data: { message } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/blocks/decision/agree { chatId, messageId, blockIndex }
  router.post(
    '/blocks/decision/agree',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = decisionAgreeSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid decision agreement payload.',
            400
          );
        }

        const result = await store.agreeDecisionInTransaction({
          ...parsed.data,
          uid,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/hidden/reveal { chatId, hiddenId }
  router.post(
    '/hidden/reveal',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = hiddenRevealSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid hidden reveal payload.',
            400
          );
        }

        await store.checkMemberAndNotBanned(parsed.data.chatId, uid);

        const rateCheck = await store.consumeRevealRateLimit({
          uid,
          nowMs: nowFn(),
        });
        if (!rateCheck.ok) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          throw new AppError(
            'rate_limited',
            'Too many hidden text reveals. Please wait a minute and try again.',
            429
          );
        }

        const hiddenDoc = await store.getHiddenTextForReveal(parsed.data);
        if (!hiddenDoc) {
          throw new AppError('not_found', 'Hidden text not found.', 404);
        }

        const text = decryptText(hiddenDoc, 'HIDDEN_TEXT_SECRET', cryptoEnv);
        res.json({
          ok: true,
          data: {
            hiddenId: parsed.data.hiddenId,
            text,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
