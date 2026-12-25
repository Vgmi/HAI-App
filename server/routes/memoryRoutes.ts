import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { MEMORY_MAX_FACTS } from '../../src/config';
import type {
  AuditDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  DeleteChatMemoryResponse,
  FirestoreTimestamp,
  ForgetAllMemoriesResponse,
  MemoryDoc,
  SetChatAiMemoryResponse,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';

const setChatAiMemoryBodySchema = z
  .object({
    on: z.boolean(),
  })
  .strict();

const deleteChatMemoryBodySchema = z
  .object({
    id: z.string().trim().min(1, 'Memory id is required.').max(128),
  })
  .strict();

const forgetAllMemoriesBodySchema = z
  .object({
    aiId: z.string().trim().min(1, 'aiId is required.').max(128),
  })
  .strict();

export interface MemoryRouteStore {
  setChatAiMemory(params: {
    chatId: string;
    aiId: string;
    uid: string;
    on: boolean;
    nowMs: number;
  }): Promise<SetChatAiMemoryResponse>;

  deleteChatMemory(params: {
    chatId: string;
    memoryId: string;
    uid: string;
    nowMs: number;
  }): Promise<DeleteChatMemoryResponse>;

  forgetAllChatMemories(params: {
    chatId: string;
    aiId: string;
    uid: string;
    nowMs: number;
  }): Promise<ForgetAllMemoriesResponse>;
}

export const firestoreMemoryRouteStore: MemoryRouteStore = {
  async setChatAiMemory({ chatId, aiId, uid, on, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const chatAiRef = chatRef.collection('ais').doc(aiId);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, chatAiSnap] = await Promise.all([tx.get(chatRef), tx.get(chatAiRef)]);
      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }

      if (!chatAiSnap.exists) {
        throw new AppError('not_found', 'This AI is not in this chat.', 404);
      }
      const chatAi = chatAiSnap.data() as ChatAiDoc;
      if (chatAi.status === 'removed' || chatAi.status === 'declined') {
        throw new AppError('not_found', 'This AI is no longer in this chat.', 404);
      }
      if (chatAi.ownerId !== uid) {
        throw new AppError('forbidden', "Only the AI's owner can change its memory setting.", 403);
      }

      tx.update(chatAiRef, { memoryOn: on });
      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_ai_memory_toggle',
        targetPath: `chats/${chatId}/ais/${aiId}`,
        meta: { chatId, aiId, memoryOn: on },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        aiId,
        memoryOn: on,
      };
    });
  },

  async deleteChatMemory({ chatId, memoryId, uid, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memRef = chatRef.collection('memories').doc(memoryId);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, memSnap] = await Promise.all([tx.get(chatRef), tx.get(memRef)]);
      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }

      if (!memSnap.exists) {
        throw new AppError('not_found', 'Memory fact not found.', 404);
      }
      const mem = memSnap.data() as MemoryDoc;

      if (mem.deletedAt == null) {
        tx.update(memRef, { deletedAt: nowTs, updatedAt: nowTs });
      }

      const auditDoc: AuditDoc = {
        uid,
        action: 'memory_delete',
        targetPath: `chats/${chatId}/memories/${memoryId}`,
        meta: { chatId, aiId: mem.aiId, key: mem.key },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        id: memoryId,
        deletedAt: new Date(nowMs).toISOString(),
      };
    });
  },

  async forgetAllChatMemories({ chatId, aiId, uid, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const chatAiRef = chatRef.collection('ais').doc(aiId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const [chatSnap, memberSnap, chatAiSnap] = await Promise.all([
      chatRef.get(),
      memberRef.get(),
      chatAiRef.get(),
    ]);

    if (!chatSnap.exists) {
      throw new AppError('not_found', 'Chat not found.', 404);
    }
    const chat = chatSnap.data() as ChatDoc;
    if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
      throw new AppError('forbidden', 'You are not a member of this chat.', 403);
    }

    const member = memberSnap.exists ? (memberSnap.data() as ChatMemberDoc) : null;
    const chatAi = chatAiSnap.exists ? (chatAiSnap.data() as ChatAiDoc) : null;
    const isAiOwner = Boolean(chatAi && chatAi.ownerId === uid);
    const isChatAdminOrOwner =
      member?.role === 'owner' || member?.role === 'admin' || chat.createdBy === uid;

    if (!isAiOwner && !isChatAdminOrOwner) {
      throw new AppError(
        'forbidden',
        "Only the AI's owner or a chat admin can forget all memories.",
        403
      );
    }

    const memoriesSnap = await chatRef
      .collection('memories')
      .where('aiId', '==', aiId)
      .limit(MEMORY_MAX_FACTS * 3)
      .get();

    const activeDocs = memoriesSnap.docs.filter((d) => {
      const data = d.data() as MemoryDoc;
      return data.deletedAt == null;
    });

    const batch = db.batch();
    for (const d of activeDocs) {
      batch.update(d.ref, { deletedAt: nowTs, updatedAt: nowTs });
    }
    const auditDoc: AuditDoc = {
      uid,
      action: 'memory_forget_all',
      targetPath: `chats/${chatId}/memories`,
      meta: { chatId, aiId, forgottenCount: activeDocs.length },
      createdAt: nowTs,
    };
    batch.set(db.collection('audit').doc(), auditDoc);
    await batch.commit();

    return {
      chatId,
      aiId,
      forgottenCount: activeDocs.length,
    };
  },
};

export interface MemoryRouterDeps {
  store?: MemoryRouteStore;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
}

export function createMemoryRouter(deps: MemoryRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreMemoryRouteStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  const router = express.Router();

  // POST /api/chats/:id/ais/:aiId/memory { on }
  router.post(
    '/chats/:id/ais/:aiId/memory',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        const aiId = req.params.aiId;
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat or AI id.', 400);
        }

        const parsed = setChatAiMemoryBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Provide { on: boolean }.',
            400
          );
        }

        const data = await store.setChatAiMemory({
          chatId,
          aiId,
          uid,
          on: parsed.data.on,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/memories/delete { id }
  router.post(
    '/chats/:id/memories/delete',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }

        const parsed = deleteChatMemoryBodySchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.id)) {
          throw new AppError(
            'validation_error',
            parsed.success
              ? 'Invalid memory id.'
              : parsed.error.issues[0]?.message || 'Provide a valid memory id.',
            400
          );
        }

        const data = await store.deleteChatMemory({
          chatId,
          memoryId: parsed.data.id,
          uid,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/memories/forget-all { aiId }
  router.post(
    '/chats/:id/memories/forget-all',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }

        const parsed = forgetAllMemoriesBodySchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.aiId)) {
          throw new AppError(
            'validation_error',
            parsed.success
              ? 'Invalid aiId.'
              : parsed.error.issues[0]?.message || 'Provide a valid aiId.',
            400
          );
        }

        const data = await store.forgetAllChatMemories({
          chatId,
          aiId: parsed.data.aiId,
          uid,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
