import express, { type NextFunction, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import {
  CHAT_MSGS_PER_MINUTE,
  EDIT_WINDOW_MINUTES,
  SEND_LIMIT_PER_MINUTE,
} from '../../src/config';
import type {
  ChatDoc,
  ChatMemberDoc,
  FirestoreTimestamp,
  MediaDoc,
  MessageAskInput,
  MessageDoc,
  ProfileDoc,
  ProjectDoc,
  ProjectTaskDoc,
  StoredBlock,
  StoredMessageWithId,
  StoredTasksBlock,
  StoredTextBlock,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { encryptText, type CryptoEnv, type EncryptedPayload } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { isStorageConfigured } from '../lib/s3Storage';
import { afterSend as defaultAfterSend } from '../lib/afterSend';
import {
  computeMinuteBucket,
  isWithinEditWindow,
  resolveAiMentionsInBlocks,
  summarizeBlocksForPreview,
  validateDeleteMessagePayload,
  validateEditMessagePayload,
  validateSendMessagePayload,
  type ChatAiNameEntry,
} from '../lib/messageValidation';
import {
  adjustCountsForTaskAdd,
  collectedTaskDocId,
  normalizeCounts,
} from '../lib/projectValidation';

function tsToMs(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (typeof val === 'object' && 'seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export interface RateLimitResult {
  ok: true;
}

export interface EncryptedHiddenDocInput {
  hiddenId: string;
  encrypted: EncryptedPayload;
}

export interface MessageStore {
  getChat(chatId: string): Promise<ChatDoc | null>;
  getMember(chatId: string, uid: string): Promise<ChatMemberDoc | null>;
  isBanned(chatId: string, uid: string): Promise<boolean>;
  hasBlockBetween(uidA: string, uidB: string): Promise<boolean>;
  hasBlocked?(blockerUid: string, targetUid: string): Promise<boolean>;
  getProfile(uid: string): Promise<ProfileDoc | null>;
  findMessageByClientId(chatId: string, clientId: string): Promise<StoredMessageWithId | null>;
  getMessage(chatId: string, messageId: string): Promise<StoredMessageWithId | null>;
  getChatAis(chatId: string): Promise<ChatAiNameEntry[]>;
  getMedia?(mediaId: string): Promise<MediaDoc | null>;
  consumeRateLimits(params: {
    uid: string;
    chatId: string;
    nowMs: number;
  }): Promise<{ ok: true } | { ok: false; code: 'rate_limited' | 'chat_busy'; retryAfterSeconds: number }>;
  writeMessageAndUpdateChatBatch(params: {
    chatId: string;
    senderId: string;
    senderName: string;
    clientId: string;
    blocks: StoredBlock[];
    hiddenDocs?: EncryptedHiddenDocInput[];
    attachedMediaIds?: string[];
    replyTo: string | null;
    ask: MessageAskInput | null;
    mentions: string[];
  }): Promise<StoredMessageWithId>;
  editMessage(params: {
    chatId: string;
    messageId: string;
    blocks: StoredTextBlock[];
    mentions: string[];
  }): Promise<StoredMessageWithId>;
  deleteMessageForEveryone(params: {
    chatId: string;
    messageId: string;
    hiddenIds?: string[];
  }): Promise<{ chatId: string; messageId: string; deletedAt: FirestoreTimestamp }>;
  collectTasksForChatProjects?(params: {
    chatId: string;
    messageId: string;
    senderId: string;
    blocks: StoredBlock[];
    nowMs: number;
  }): Promise<number>;
}

const firestoreMessageStore: MessageStore = {
  async getChat(chatId) {
    const snap = await db.collection('chats').doc(chatId).get();
    return snap.exists ? (snap.data() as ChatDoc) : null;
  },

  async getMember(chatId, uid) {
    const snap = await db.collection('chats').doc(chatId).collection('members').doc(uid).get();
    return snap.exists ? (snap.data() as ChatMemberDoc) : null;
  },

  async isBanned(chatId, uid) {
    const snap = await db.collection('bans').doc(`${chatId}_${uid}`).get();
    return snap.exists;
  },

  async hasBlockBetween(uidA, uidB) {
    const [aBlocksB, bBlocksA] = await Promise.all([
      db.collection('blocks').doc(uidA).collection('items').doc(uidB).get(),
      db.collection('blocks').doc(uidB).collection('items').doc(uidA).get(),
    ]);
    return aBlocksB.exists || bBlocksA.exists;
  },

  async hasBlocked(blockerUid, targetUid) {
    const snap = await db.collection('blocks').doc(blockerUid).collection('items').doc(targetUid).get();
    return snap.exists;
  },

  async getProfile(uid) {
    const snap = await db.collection('profiles').doc(uid).get();
    return snap.exists ? (snap.data() as ProfileDoc) : null;
  },

  async findMessageByClientId(chatId, clientId) {
    const snap = await db
      .collection('chats')
      .doc(chatId)
      .collection('messages')
      .where('clientId', '==', clientId)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const docSnap = snap.docs[0];
    return { id: docSnap.id, ...(docSnap.data() as MessageDoc) };
  },

  async getMessage(chatId, messageId) {
    const snap = await db.collection('chats').doc(chatId).collection('messages').doc(messageId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...(snap.data() as MessageDoc) };
  },

  async getChatAis(chatId) {
    const snap = await db.collection('chats').doc(chatId).collection('ais').get();
    if (snap.empty) return [];

    const activeAiIds = snap.docs
      .filter((d) => (d.data() as { status?: string }).status === 'active')
      .map((d) => d.id);

    if (activeAiIds.length === 0) return [];

    const entries = await Promise.all(
      activeAiIds.map(async (aiId) => {
        const pubSnap = await db.collection('ai_public').doc(aiId).get();
        const name = pubSnap.exists ? (pubSnap.data() as { name?: unknown }).name : null;
        return typeof name === 'string' && name.trim() ? { aiId, name: name.trim() } : null;
      })
    );

    return entries.filter((e): e is ChatAiNameEntry => e !== null);
  },

  async getMedia(mediaId) {
    const snap = await db.collection('media').doc(mediaId).get();
    return snap.exists ? (snap.data() as MediaDoc) : null;
  },

  async consumeRateLimits({ uid, chatId, nowMs }) {
    const { bucket, retryAfterSeconds, expiresAtMs } = computeMinuteBucket(nowMs);
    const userCounterRef = db.collection('rate_limits').doc(`send_user_${uid}_${bucket}`);
    const chatCounterRef = db.collection('rate_limits').doc(`send_chat_${chatId}_${bucket}`);
    const expiresAt = Timestamp.fromMillis(expiresAtMs);

    return db.runTransaction(async (tx) => {
      const [userSnap, chatSnap] = await Promise.all([
        tx.get(userCounterRef),
        tx.get(chatCounterRef),
      ]);

      const userCount = userSnap.exists ? Number((userSnap.data() as { count?: number }).count ?? 0) : 0;
      const chatCount = chatSnap.exists ? Number((chatSnap.data() as { count?: number }).count ?? 0) : 0;

      if (userCount >= SEND_LIMIT_PER_MINUTE) {
        return { ok: false as const, code: 'rate_limited' as const, retryAfterSeconds };
      }

      if (chatCount >= CHAT_MSGS_PER_MINUTE) {
        return { ok: false as const, code: 'chat_busy' as const, retryAfterSeconds };
      }

      tx.set(userCounterRef, { count: userCount + 1, expiresAt }, { merge: true });
      tx.set(chatCounterRef, { count: chatCount + 1, expiresAt }, { merge: true });
      return { ok: true as const };
    });
  },

  async writeMessageAndUpdateChatBatch({
    chatId,
    senderId,
    senderName,
    clientId,
    blocks,
    hiddenDocs,
    attachedMediaIds,
    replyTo,
    ask,
    mentions,
  }) {
    const now = Timestamp.now();
    const chatRef = db.collection('chats').doc(chatId);
    const msgRef = chatRef.collection('messages').doc();

    const messageDoc: MessageDoc = {
      senderId,
      aiId: null,
      kind: 'msg',
      blocks,
      replyTo,
      clientId,
      createdAt: now as unknown as FirestoreTimestamp,
      editedAt: null,
      deletedAt: null,
      aiHandled: false,
      mentions,
      ask,
    };

    const batch = db.batch();
    batch.set(msgRef, messageDoc);
    if (hiddenDocs && hiddenDocs.length > 0) {
      for (const h of hiddenDocs) {
        const hiddenRef = db.collection('hidden_texts').doc(h.hiddenId);
        batch.set(hiddenRef, {
          chatId,
          messageId: msgRef.id,
          senderId,
          ciphertext: h.encrypted.ciphertext,
          iv: h.encrypted.iv,
          tag: h.encrypted.tag,
          keyVersion: h.encrypted.keyVersion,
          createdAt: now,
        });
      }
    }
    if (attachedMediaIds && attachedMediaIds.length > 0) {
      for (const mediaId of attachedMediaIds) {
        batch.update(db.collection('media').doc(mediaId), {
          kind: 'chat',
          chatId,
          messageId: msgRef.id,
        });
      }
    }
    batch.update(chatRef, {
      lastMessageAt: now,
      lastPreview: {
        text: summarizeBlocksForPreview(blocks),
        fromName: senderName,
        ai: false,
      },
    });
    // Keep sender presence and read state fresh when they actively send a message
    batch.set(
      db.collection('users').doc(senderId),
      { lastActiveAt: now },
      { merge: true }
    );
    batch.set(
      chatRef.collection('members').doc(senderId),
      { lastReadAt: now },
      { merge: true }
    );
    await batch.commit();

    return { id: msgRef.id, ...messageDoc };
  },

  async editMessage({ chatId, messageId, blocks, mentions }) {
    const now = Timestamp.now();
    const msgRef = db.collection('chats').doc(chatId).collection('messages').doc(messageId);
    await msgRef.update({
      blocks,
      mentions,
      editedAt: now,
    });
    const updatedSnap = await msgRef.get();
    return { id: updatedSnap.id, ...(updatedSnap.data() as MessageDoc) };
  },

  async deleteMessageForEveryone({ chatId, messageId, hiddenIds }) {
    const now = Timestamp.now();
    const msgRef = db.collection('chats').doc(chatId).collection('messages').doc(messageId);
    const batch = db.batch();
    batch.update(msgRef, {
      blocks: [],
      mentions: [],
      deletedAt: now,
    });
    if (hiddenIds && hiddenIds.length > 0) {
      for (const hiddenId of hiddenIds) {
        batch.delete(db.collection('hidden_texts').doc(hiddenId));
      }
    }
    await batch.commit();
    return {
      chatId,
      messageId,
      deletedAt: now as unknown as FirestoreTimestamp,
    };
  },

  async collectTasksForChatProjects({ chatId, messageId, senderId, blocks, nowMs }) {
    const taskBlocks = blocks.filter((b): b is StoredTasksBlock => b.type === 'tasks');
    const items = taskBlocks.flatMap((b) => b.items ?? []);
    if (items.length === 0) return 0;

    const projectsSnap = await db
      .collection('projects')
      .where('chatId', '==', chatId)
      .limit(10)
      .get();

    if (projectsSnap.empty) return 0;

    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    let totalCollected = 0;

    for (const projDoc of projectsSnap.docs) {
      const proj = projDoc.data() as ProjectDoc;
      if (proj.rules?.collectTasks !== true) continue;

      const projRef = projDoc.ref;
      const addedForProject = await db.runTransaction(async (tx) => {
        const freshProj = await tx.get(projRef);
        if (!freshProj.exists) return 0;
        const freshData = freshProj.data() as ProjectDoc;
        if (freshData.rules?.collectTasks !== true) return 0;

        const taskRefs = items.map((item) =>
          projRef.collection('tasks').doc(collectedTaskDocId(messageId, item.id))
        );
        const existingSnaps = await Promise.all(taskRefs.map((ref) => tx.get(ref)));

        let nextCounts = normalizeCounts(freshData.counts);
        let added = 0;
        for (let i = 0; i < items.length; i++) {
          if (existingSnaps[i].exists) continue;
          const item = items[i];
          const itemDone = Boolean(item.done);
          const itemWho =
            item.who && Array.isArray(freshData.memberUids) && freshData.memberUids.includes(item.who)
              ? item.who
              : null;

          const taskDoc: ProjectTaskDoc = {
            text: item.text,
            who: itemWho,
            done: itemDone,
            due: item.due ?? null,
            from: senderId,
            ref: {
              chatId,
              messageId,
              itemId: item.id,
            },
            createdAt: nowTs,
          };

          tx.set(taskRefs[i], taskDoc);
          nextCounts = adjustCountsForTaskAdd(nextCounts, itemDone);
          added++;
        }

        if (added > 0) {
          tx.update(projRef, {
            counts: nextCounts,
            updatedAt: nowTs,
          });
        }
        return added;
      });

      totalCollected += addedForProject;
    }

    return totalCollected;
  },
};

export interface MessageRouterDeps {
  store?: MessageStore;
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  afterSendHook?: (chatId: string, message: StoredMessageWithId) => Promise<void>;
  nowFn?: () => number;
  cryptoEnv?: CryptoEnv;
  mediaEnabledFn?: () => boolean;
}

export function createMessageRouter(deps: MessageRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreMessageStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const afterSendHook = deps.afterSendHook ?? defaultAfterSend;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const cryptoEnv = deps.cryptoEnv ?? process.env;
  const mediaEnabledFn = deps.mediaEnabledFn ?? (() => isStorageConfigured());

  const router = express.Router();

  // POST /api/chats/:id/messages
  router.post(
    '/chats/:id/messages',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat ID.', 400);
        }

        const payload = validateSendMessagePayload(req.body, {
          mediaEnabled: mediaEnabledFn(),
        });

        const chat = await store.getChat(chatId);
        if (!chat || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }

        const banned = await store.isBanned(chatId, uid);
        if (banned) {
          throw new AppError('banned', 'You are banned from sending messages in this chat.', 403);
        }

        if (chat.kind === 'dm') {
          const otherUid = chat.memberUids.find((m) => m !== uid);
          if (otherUid) {
            // Task 22: Blocking is silent. Only block sending when the caller blocked the recipient;
            // if the recipient blocked the sender, the DM send succeeds silently for the sender
            // while remaining hidden (no row, no unread, no notification) for the blocker.
            const senderBlockedRecipient = store.hasBlocked
              ? await store.hasBlocked(uid, otherUid)
              : await store.hasBlockBetween(uid, otherUid);
            if (senderBlockedRecipient) {
              throw new AppError('blocked', 'Unblock this person to send messages.', 403);
            }
          }
        }

        // Idempotent replay check on repeated clientId in the same chat
        const existing = await store.findMessageByClientId(chatId, payload.clientId);
        if (existing) {
          res.json({ ok: true, data: { message: existing, duplicate: true } });
          return;
        }

        // Encrypt any hidden text blocks with HIDDEN_TEXT_SECRET before touching counters/writes
        const hiddenDocs: EncryptedHiddenDocInput[] = [];
        for (const hiddenPayload of payload.hiddenPayloads) {
          const encrypted = encryptText(
            hiddenPayload.plaintext,
            'HIDDEN_TEXT_SECRET',
            cryptoEnv
          );
          hiddenDocs.push({
            hiddenId: hiddenPayload.hiddenId,
            encrypted,
          });
        }

        // Enforce per-user and per-chat per-minute limits in Firestore counters
        const rateCheck = await store.consumeRateLimits({
          uid,
          chatId,
          nowMs: nowFn(),
        });
        if (!rateCheck.ok) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          throw new AppError(
            rateCheck.code,
            rateCheck.code === 'rate_limited'
              ? 'You are sending messages too quickly. Please wait a moment.'
              : 'This chat is busy right now. Please wait a moment.',
            429
          );
        }

        const [profile, chatAis] = await Promise.all([
          store.getProfile(uid),
          store.getChatAis(chatId),
        ]);
        const senderName = profile?.displayName || 'Member';
        const mentions = resolveAiMentionsInBlocks(payload.blocks, chatAis);

        // Task 24: Verify ownership of every attached image mediaId and stamp server dimensions
        const verifiedMediaById = new Map<string, MediaDoc>();
        const attachedMediaIds: string[] = [];
        for (const block of payload.blocks) {
          if (block.type !== 'image') continue;
          const mediaId = block.mediaId;
          if (!mediaId || !store.getMedia) {
            throw new AppError('media_disabled', 'Image blocks are not enabled.', 400);
          }
          const media = verifiedMediaById.get(mediaId) ?? (await store.getMedia(mediaId));
          if (!media) {
            throw new AppError('not_found', 'Uploaded image not found.', 404);
          }
          if (media.ownerId !== uid) {
            throw new AppError('forbidden', 'You can only post images that you uploaded.', 403);
          }
          if (media.kind === 'avatar') {
            throw new AppError('forbidden', 'Avatar images cannot be posted in chat.', 403);
          }
          if (media.kind === 'chat' && media.chatId !== chatId) {
            throw new AppError('forbidden', 'This image belongs to a different chat.', 403);
          }
          if (!verifiedMediaById.has(mediaId)) {
            verifiedMediaById.set(mediaId, media);
            attachedMediaIds.push(mediaId);
          }
        }

        // Populate decision 'of' (human member count when posted), proposedBy, and image dimensions
        const humanMemberCount = Math.max(1, chat.memberUids.length);
        const preparedBlocks: StoredBlock[] = payload.blocks.map((block) => {
          if (block.type === 'decision') {
            return {
              ...block,
              of: humanMemberCount,
              totalCount: humanMemberCount,
              agreeUids: [],
              agreedCount: 0,
              decided: false,
              decidedAt: null,
              proposedBy: senderName,
            };
          }
          if (block.type === 'image' && block.mediaId) {
            const media = verifiedMediaById.get(block.mediaId);
            if (media) {
              return {
                ...block,
                t: 'image',
                mediaId: block.mediaId,
                w: media.width,
                h: media.height,
                width: media.width,
                height: media.height,
              };
            }
          }
          return block;
        });

        const savedMessage = await store.writeMessageAndUpdateChatBatch({
          chatId,
          senderId: uid,
          senderName,
          clientId: payload.clientId,
          blocks: preparedBlocks,
          hiddenDocs,
          attachedMediaIds,
          replyTo: payload.replyTo,
          ask: payload.ask,
          mentions,
        });

        if (
          store.collectTasksForChatProjects &&
          preparedBlocks.some((blk) => blk.type === 'tasks')
        ) {
          await store.collectTasksForChatProjects({
            chatId,
            messageId: savedMessage.id,
            senderId: uid,
            blocks: preparedBlocks,
            nowMs: nowFn(),
          });
        }

        await afterSendHook(chatId, savedMessage);

        res.json({ ok: true, data: { message: savedMessage } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/messages/edit {chatId, messageId, blocks}
  router.post(
    '/messages/edit',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const { chatId, messageId, blocks } = validateEditMessagePayload(req.body);

        const chat = await store.getChat(chatId);
        if (!chat || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }

        const existing = await store.getMessage(chatId, messageId);
        if (!existing) {
          throw new AppError('not_found', 'Message not found.', 404);
        }
        if (existing.kind !== 'msg' || existing.aiId !== null) {
          throw new AppError('forbidden', 'Only human chat messages can be edited.', 403);
        }
        if (existing.senderId !== uid) {
          throw new AppError('forbidden', 'Only the message sender can edit this message.', 403);
        }
        if (existing.deletedAt) {
          throw new AppError('message_deleted', 'Deleted messages cannot be edited.', 409);
        }

        const createdAtMs = tsToMs(existing.createdAt);
        if (!isWithinEditWindow(createdAtMs, nowFn(), EDIT_WINDOW_MINUTES)) {
          throw new AppError(
            'edit_window_expired',
            `Messages can only be edited within ${EDIT_WINDOW_MINUTES} minutes.`,
            403
          );
        }

        const chatAis = await store.getChatAis(chatId);
        const mentions = resolveAiMentionsInBlocks(blocks, chatAis);

        const updated = await store.editMessage({
          chatId,
          messageId,
          blocks,
          mentions,
        });

        res.json({ ok: true, data: { message: updated } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/messages/delete {chatId, messageId} ('delete for everyone')
  router.post(
    '/messages/delete',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const { chatId, messageId } = validateDeleteMessagePayload(req.body);

        const [chat, member, existing] = await Promise.all([
          store.getChat(chatId),
          store.getMember(chatId, uid),
          store.getMessage(chatId, messageId),
        ]);

        if (!chat || !member || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }

        if (!existing) {
          throw new AppError('not_found', 'Message not found.', 404);
        }

        const isSender = existing.senderId === uid && existing.aiId === null;
        const isGroupModerator =
          chat.kind === 'group' && (member.role === 'owner' || member.role === 'admin');

        if (!isSender && !isGroupModerator) {
          throw new AppError(
            'forbidden',
            'Only the sender or a group admin/owner can delete this message for everyone.',
            403
          );
        }

        const hiddenIds: string[] = [];
        for (const blk of existing.blocks ?? []) {
          if (blk.type === 'hidden') {
            const id = blk.hiddenId || blk.hiddenTextId;
            if (id) hiddenIds.push(id);
          }
        }

        const result = await store.deleteMessageForEveryone({
          chatId,
          messageId,
          hiddenIds,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
