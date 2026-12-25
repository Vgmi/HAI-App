import crypto from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  REMINDERS_MAX_PER_AI,
  SUMMARY_COOLDOWN_MINUTES,
  SUMMARY_MAX_MESSAGES,
} from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  AuditDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  ChatReminderDoc,
  ChatSummaryDoc,
  CreateChatReminderResponse,
  DeleteChatReminderResponse,
  FirestoreTimestamp,
  KeyMetaDoc,
  MessageDoc,
  ProfileDoc,
  RunChatSummaryResponse,
  UpdateChatAiBotModeResponse,
  UpdateChatRulesResponse,
  UpdateChatSummariesSettingsResponse,
  UserDoc,
} from '../../src/types';
import { toMillis } from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from '../lib/usageLimits';
import { buildSummaryPrompt } from '../lib/buildPrompt';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { callModel, type CallModelInput, type CallModelResult } from '../lib/gateway';
import {
  createReminderSchema,
  filterMessagesForSummary,
  formatDateKey,
  isOwnerActiveAt,
  isSummaryCooldownActive,
  mergeAndValidateChatRules,
  normalizeBotModePayload,
  parseAndValidateSummaryJson,
  parseReminderFireAtMs,
  updateSummariesSettingsSchema,
  type SummaryCandidateMessage,
} from '../lib/task16Logic';

const deleteReminderBodySchema = z
  .object({
    id: z.string().trim().min(1, 'Reminder id is required.').max(128),
  })
  .strict();

export type CallModelFn = (input: CallModelInput) => Promise<CallModelResult>;

export interface ChatGovernanceStore {
  updateRules(params: {
    chatId: string;
    uid: string;
    patch: unknown;
    nowMs: number;
  }): Promise<UpdateChatRulesResponse>;

  updateSummariesSettings(params: {
    chatId: string;
    uid: string;
    body: unknown;
    nowMs: number;
  }): Promise<UpdateChatSummariesSettingsResponse>;

  runSummary(params: {
    chatId: string;
    uid: string | null; // null when triggered by /api/tick
    nowMs: number;
    enforceCooldown: boolean;
    callModelFn?: CallModelFn;
  }): Promise<RunChatSummaryResponse>;

  updateBotMode(params: {
    chatId: string;
    aiId: string;
    uid: string;
    body: unknown;
    nowMs: number;
  }): Promise<UpdateChatAiBotModeResponse>;

  createReminder(params: {
    chatId: string;
    uid: string;
    body: unknown;
    nowMs: number;
  }): Promise<CreateChatReminderResponse>;

  deleteReminder(params: {
    chatId: string;
    uid: string;
    reminderId: string;
    nowMs: number;
  }): Promise<DeleteChatReminderResponse>;
}

function isAdminOrOwnerRole(role: ChatMemberDoc['role'] | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export const firestoreChatGovernanceStore: ChatGovernanceStore = {
  async updateRules({ chatId, uid, patch, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap] = await Promise.all([tx.get(chatRef), tx.get(memberRef)]);
      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid) || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const member = memberSnap.data() as ChatMemberDoc;
      if (!isAdminOrOwnerRole(member.role)) {
        throw new AppError('forbidden', 'Only group admins or owners can change group rules.', 403);
      }

      const merged = mergeAndValidateChatRules(chat.rules, patch);
      if (!merged.ok) {
        throw new AppError('validation_error', merged.message, 400);
      }

      tx.update(chatRef, { rules: merged.rules });
      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_rules_update',
        targetPath: `chats/${chatId}`,
        meta: {
          chatId,
          aiMentionOnly: merged.rules.aiMentionOnly,
          quietHoursOn: merged.rules.quietHours.on,
          allowFights: merged.rules.allowFights,
          onlyAdminsAddAIs: merged.rules.onlyAdminsAddAIs,
          aiPerHour: merged.rules.aiPerHour,
          instructionsLength: merged.rules.instructions.length,
        },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        rules: merged.rules,
      };
    });
  },

  async updateSummariesSettings({ chatId, uid, body, nowMs }) {
    const parsed = updateSummariesSettingsSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Invalid summary settings.',
        400
      );
    }

    const { on, time, writerAiId, includeVotes } = parsed.data;
    if (writerAiId && !isValidEntityId(writerAiId)) {
      throw new AppError('validation_error', 'Invalid writerAiId.', 400);
    }
    if (on && !writerAiId) {
      throw new AppError(
        'validation_error',
        'Choose an active AI in this chat before turning summaries on.',
        400
      );
    }

    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const writerAiRef = writerAiId ? chatRef.collection('ais').doc(writerAiId) : null;
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, writerAiSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        writerAiRef ? tx.get(writerAiRef) : Promise.resolve(null),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid) || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const member = memberSnap.data() as ChatMemberDoc;
      if (!isAdminOrOwnerRole(member.role)) {
        throw new AppError(
          'forbidden',
          'Only group admins or owners can change daily summary settings.',
          403
        );
      }

      if (writerAiId) {
        if (!writerAiSnap || !writerAiSnap.exists) {
          throw new AppError('validation_error', 'Writer AI must be an active AI in this chat.', 400);
        }
        const chatAi = writerAiSnap.data() as ChatAiDoc;
        if (chatAi.status !== 'active') {
          throw new AppError('validation_error', 'Writer AI must be active in this chat.', 400);
        }
      }

      const nextSummaries = {
        on,
        time,
        writerAiId,
        includeVotes,
        lastSummaryAt: chat.summaries?.lastSummaryAt ?? null,
        lastSummaryDateKey: chat.summaries?.lastSummaryDateKey ?? null,
      };

      tx.update(chatRef, { summaries: nextSummaries });
      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_summaries_settings_update',
        targetPath: `chats/${chatId}`,
        meta: { chatId, on, time, writerAiId, includeVotes },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        summaries: nextSummaries,
      };
    });
  },

  async runSummary({ chatId, uid, nowMs, enforceCooldown, callModelFn = callModel }) {
    const chatRef = db.collection('chats').doc(chatId);
    const chatSnap = await chatRef.get();
    if (!chatSnap.exists) {
      throw new AppError('not_found', 'Chat not found.', 404);
    }
    const chat = chatSnap.data() as ChatDoc;

    if (uid !== null) {
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
    }

    const lastSummaryAtMs = chat.summaries?.lastSummaryAt
      ? toMillis(chat.summaries.lastSummaryAt)
      : null;

    if (enforceCooldown && isSummaryCooldownActive(lastSummaryAtMs, nowMs)) {
      throw new AppError(
        'summary_cooldown',
        `Please wait ${SUMMARY_COOLDOWN_MINUTES} minutes between summaries.`,
        429
      );
    }

    const writerAiId = chat.summaries?.writerAiId ?? null;
    if (!writerAiId) {
      throw new AppError(
        'ai_unavailable',
        'No writer AI is selected for daily summaries in this chat.',
        409
      );
    }

    const [chatAiSnap, aiSnap, aiPubSnap, aiPrivSnap] = await Promise.all([
      chatRef.collection('ais').doc(writerAiId).get(),
      db.collection('ais').doc(writerAiId).get(),
      db.collection('ai_public').doc(writerAiId).get(),
      db.collection('ai_private').doc(writerAiId).get(),
    ]);

    if (!chatAiSnap.exists || !aiSnap.exists || !aiPubSnap.exists || !aiPrivSnap.exists) {
      throw new AppError('ai_unavailable', 'The summary writer AI is unavailable.', 409);
    }

    const chatAi = chatAiSnap.data() as ChatAiDoc;
    const aiDoc = aiSnap.data() as AiDoc;
    const aiPub = aiPubSnap.data() as AiPublicDoc;
    const aiPriv = aiPrivSnap.data() as AiPrivateDoc;

    if (chatAi.status !== 'active' || aiDoc.status !== 'active') {
      throw new AppError('ai_unavailable', 'The summary writer AI is currently unavailable.', 409);
    }

    const ownerId = chatAi.ownerId || aiDoc.ownerId;
    const ownerSnap = await db.collection('users').doc(ownerId).get();
    const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as UserDoc) : null;
    const ownerTz = normalizeTimeZone(ownerDoc?.tz);

    const [usageSnap, legacyUsageSnap, keyMetaSnap] = await Promise.all([
      db.collection('ai_usage').doc(buildAiUsageDocId(writerAiId, nowMs, ownerTz)).get(),
      db.collection('ai_usage').doc(buildLegacyAiUsageDocId(writerAiId, nowMs, ownerTz)).get(),
      aiPriv.keyId ? db.collection('key_meta').doc(aiPriv.keyId).get() : Promise.resolve(null),
    ]);

    const ownerLastActiveMs = ownerDoc?.lastActiveAt ? toMillis(ownerDoc.lastActiveAt) : null;
    if (!isOwnerActiveAt(ownerLastActiveMs, nowMs)) {
      throw new AppError(
        'ai_unavailable',
        "The writer AI's owner must be online to run a summary.",
        409
      );
    }

    const effectiveUsageSnap = usageSnap.exists ? usageSnap : legacyUsageSnap;
    const usedToday = effectiveUsageSnap.exists
      ? Number((effectiveUsageSnap.data() as { messages?: number }).messages ?? 0)
      : 0;
    const runtime = computeAiRuntimeStateInTz(aiPriv, { messages: usedToday }, nowMs, ownerTz);
    if (runtime.status === 'limit') {
      throw new AppError('ai_unavailable', 'The writer AI has reached its daily limit.', 409);
    }
    const provider = aiPriv.provider || aiPub.provider || 'hai';
    if (runtime.status === 'error' && provider !== 'hai') {
      throw new AppError('ai_unavailable', 'The summary writer AI is currently unavailable.', 409);
    }

    if (provider !== 'hai') {
      const keyMeta = keyMetaSnap?.exists ? (keyMetaSnap.data() as KeyMetaDoc) : null;
      const breakerUntilMs =
        typeof keyMeta?.breakerUntilMs === 'number' ? keyMeta.breakerUntilMs : null;
      if (!keyMeta || keyMeta.status !== 'ok' || (breakerUntilMs && breakerUntilMs > nowMs)) {
        throw new AppError('ai_unavailable', "The writer AI's provider key is unavailable.", 409);
      }
    }

    // Fetch up to SUMMARY_MAX_MESSAGES * 2 recent messages so we can filter since lastSummaryAt accurately
    const msgsSnap = await chatRef
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(SUMMARY_MAX_MESSAGES * 2)
      .get();

    const senderUids = new Set<string>();
    const rawMessages: Array<{ id: string; doc: MessageDoc }> = [];
    for (const d of msgsSnap.docs) {
      const doc = d.data() as MessageDoc;
      rawMessages.push({ id: d.id, doc });
      if (doc.senderId) senderUids.add(doc.senderId);
    }

    const profileMap = new Map<string, string>();
    await Promise.all(
      Array.from(senderUids).map(async (sid) => {
        const snap = await db.collection('profiles').doc(sid).get();
        if (snap.exists) {
          const p = snap.data() as ProfileDoc;
          profileMap.set(sid, p.displayName || p.username || 'Member');
        }
      })
    );

    const candidates: SummaryCandidateMessage[] = rawMessages.map(({ id, doc }) => ({
      id,
      kind: doc.kind,
      senderId: doc.senderId,
      senderName: doc.aiId
        ? aiPub.name || 'AI'
        : (doc.senderId ? profileMap.get(doc.senderId) : undefined) || 'Member',
      aiId: doc.aiId,
      deleted: Boolean(doc.deletedAt),
      createdAtMs: toMillis(doc.createdAt),
      blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
    }));

    const activeSinceMs = chatAi.activeSince ? toMillis(chatAi.activeSince) : null;
    const includeVotes = Boolean(chat.summaries?.includeVotes);
    const filtered = filterMessagesForSummary({
      messages: candidates,
      sinceMs: lastSummaryAtMs,
      activeSinceMs,
      consents: chatAi.consents ?? {},
      includeVotes,
      maxMessages: SUMMARY_MAX_MESSAGES,
    });

    const prompt = buildSummaryPrompt({
      aiName: chatAi.aiName || aiPub.name || 'AI',
      chatTitle: chat.title || 'Group chat',
      lines: filtered.lines,
      includeVotes,
    });

    const modelResult = await callModelFn({
      aiId: writerAiId,
      system: prompt.system,
      messages: prompt.messages,
      maxTokens: 400,
      purpose: 'summary',
      chatId,
    });

    const validated = parseAndValidateSummaryJson(modelResult.text);
    if (!validated.ok) {
      throw new AppError('summary_invalid', validated.message, 502);
    }

    const tz = chat.rules?.quietHours?.tz || 'UTC';
    const dateKey = formatDateKey(nowMs, tz);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const summaryDoc: ChatSummaryDoc = {
      dateKey,
      writerAiId,
      writerAiName: chatAi.aiName || aiPub.name || 'AI',
      summary: validated.data.summary,
      decisions: validated.data.decisions,
      tasks: validated.data.tasks,
      skippedCount: filtered.skippedCount,
      messageCount: filtered.includedCount,
      includeVotes,
      triggeredBy: uid ?? 'tick',
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const summaryRef = chatRef.collection('summaries').doc(dateKey);
    const auditRef = db.collection('audit').doc();

    // Store at chats/{id}/summaries/{yyyymmdd} — NEVER posted as a chat message
    const batch = db.batch();
    batch.set(summaryRef, summaryDoc);
    batch.update(chatRef, {
      'summaries.lastSummaryAt': nowTs,
      'summaries.lastSummaryDateKey': dateKey,
    });
    const auditDoc: AuditDoc = {
      uid,
      action: 'chat_summary_run',
      targetPath: `chats/${chatId}/summaries/${dateKey}`,
      meta: {
        chatId,
        dateKey,
        writerAiId,
        includedCount: filtered.includedCount,
        skippedCount: filtered.skippedCount,
      },
      createdAt: nowTs,
    };
    batch.set(auditRef, auditDoc);
    await batch.commit();

    return {
      chatId,
      dateKey,
      summary: summaryDoc,
      skippedCount: filtered.skippedCount,
    };
  },

  async updateBotMode({ chatId, aiId, uid, body, nowMs }) {
    const normalized = normalizeBotModePayload(body);
    if (!normalized.ok) {
      throw new AppError('validation_error', normalized.message, 400);
    }

    const chatRef = db.collection('chats').doc(chatId);
    const chatAiRef = chatRef.collection('ais').doc(aiId);
    const aiPubRef = db.collection('ai_public').doc(aiId);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, chatAiSnap, aiPubSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(chatAiRef),
        tx.get(aiPubRef),
      ]);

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
        throw new AppError('forbidden', "Only the AI's owner can change bot mode.", 403);
      }

      const wasOn = Boolean(chatAi.botMode?.on);
      const nextBotMode = normalized.botMode;
      const turningOn = !wasOn && nextBotMode.on;

      const aiPub = aiPubSnap.exists ? (aiPubSnap.data() as AiPublicDoc) : null;
      const aiName = chatAi.aiName || aiPub?.name || 'AI';

      tx.update(chatAiRef, { botMode: nextBotMode });

      if (turningOn) {
        const lineText = `${aiName} is in bot mode`;
        const sysMsgRef = chatRef.collection('messages').doc(`sys_bot_${crypto.randomBytes(6).toString('hex')}`);
        const sysMsg: MessageDoc = {
          senderId: 'system',
          aiId: null,
          kind: 'system',
          blocks: [{ id: `txt_${crypto.randomBytes(4).toString('hex')}`, type: 'text', text: lineText }],
          replyTo: null,
          mentions: [],
          ask: null,
          createdAt: nowTs,
          editedAt: null,
          deletedAt: null,
          clientId: `botmode_${chatId}_${aiId}_${nowMs}`,
          aiHandled: true,
        };
        tx.set(sysMsgRef, sysMsg);
        tx.update(chatRef, {
          lastMessageAt: nowTs,
          lastPreview: {
            text: lineText,
            fromName: 'System',
            ai: false,
          },
        });
      }

      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_ai_botmode_update',
        targetPath: `chats/${chatId}/ais/${aiId}`,
        meta: {
          chatId,
          aiId,
          on: nextBotMode.on,
          startConversations: nextBotMode.startConversations,
          createTasks: nextBotMode.createTasks,
          replyUnaddressed: nextBotMode.replyUnaddressed,
          postsPerDay: nextBotMode.postsPerDay,
        },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        aiId,
        botMode: nextBotMode,
        announcedBotMode: turningOn,
      };
    });
  },

  async createReminder({ chatId, uid, body, nowMs }) {
    const parsed = createReminderSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Invalid reminder payload.',
        400
      );
    }

    const { aiId, text } = parsed.data;
    if (!isValidEntityId(aiId)) {
      throw new AppError('validation_error', 'Invalid aiId.', 400);
    }
    const fireAtMs = parseReminderFireAtMs(parsed.data.fireAt);
    if (!fireAtMs) {
      throw new AppError('validation_error', 'Provide a valid reminder date and time.', 400);
    }

    const chatRef = db.collection('chats').doc(chatId);
    const chatAiRef = chatRef.collection('ais').doc(aiId);
    const remindersCol = chatRef.collection('reminders');
    const reminderId = `rem_${crypto.randomBytes(8).toString('hex')}`;
    const reminderRef = remindersCol.doc(reminderId);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const fireAtTs = Timestamp.fromMillis(fireAtMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, chatAiSnap, pendingSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(chatAiRef),
        tx.get(
          remindersCol
            .where('aiId', '==', aiId)
            .where('status', '==', 'pending')
            .limit(REMINDERS_MAX_PER_AI + 1)
        ),
      ]);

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
      if (chatAi.status !== 'active') {
        throw new AppError('forbidden', 'This AI must be active in the chat to set reminders.', 403);
      }
      if (chatAi.ownerId !== uid) {
        throw new AppError('forbidden', "Only the AI's owner can create reminders for it.", 403);
      }
      if (!chatAi.botMode?.on || !chatAi.botMode?.createTasks) {
        throw new AppError(
          'needs_bot_mode',
          'Turn on Bot mode and "Create tasks & reminders" first.',
          400
        );
      }
      if (pendingSnap.size >= REMINDERS_MAX_PER_AI) {
        throw new AppError(
          'reminder_limit',
          `An AI can have at most ${REMINDERS_MAX_PER_AI} pending reminders.`,
          409
        );
      }

      const reminderDoc: ChatReminderDoc = {
        aiId,
        aiName: chatAi.aiName || 'AI',
        ownerId: chatAi.ownerId,
        fireAt: fireAtTs,
        text,
        status: 'pending',
        createdBy: uid,
        createdAt: nowTs,
        postedAt: null,
        messageId: null,
      };

      tx.set(reminderRef, reminderDoc);
      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_reminder_create',
        targetPath: `chats/${chatId}/reminders/${reminderId}`,
        meta: { chatId, aiId, fireAtMs },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        reminderId,
        reminder: reminderDoc,
      };
    });
  },

  async deleteReminder({ chatId, uid, reminderId, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);
    const reminderRef = chatRef.collection('reminders').doc(reminderId);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, reminderSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(reminderRef),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid) || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (!reminderSnap.exists) {
        throw new AppError('not_found', 'Reminder not found.', 404);
      }
      const reminder = reminderSnap.data() as ChatReminderDoc;
      const member = memberSnap.data() as ChatMemberDoc;

      if (reminder.ownerId !== uid && !isAdminOrOwnerRole(member.role)) {
        throw new AppError(
          'forbidden',
          'Only the AI owner or a group admin can remove this reminder.',
          403
        );
      }

      tx.update(reminderRef, { status: 'cancelled' });
      const auditDoc: AuditDoc = {
        uid,
        action: 'chat_reminder_cancel',
        targetPath: `chats/${chatId}/reminders/${reminderId}`,
        meta: { chatId, reminderId, aiId: reminder.aiId },
        createdAt: nowTs,
      };
      tx.set(auditRef, auditDoc);

      return {
        chatId,
        id: reminderId,
        status: 'cancelled',
      };
    });
  },
};

export interface CreateChatGovernanceRouterOptions {
  store?: ChatGovernanceStore;
  authMiddleware?: RequestHandler;
  now?: () => number;
  callModelFn?: CallModelFn;
}

export function createChatGovernanceRouter(
  options: CreateChatGovernanceRouterOptions = {}
): express.Router {
  const router = express.Router();
  const store = options.store ?? firestoreChatGovernanceStore;
  const auth = options.authMiddleware ?? requireAuth;
  const now = options.now ?? (() => Date.now());
  const callModelFn = options.callModelFn ?? callModel;

  // POST /api/chats/:id/rules (admin or owner only)
  router.post(
    '/chats/:id/rules',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const data = await store.updateRules({
          chatId,
          uid: req.user!.uid,
          patch: req.body,
          nowMs: now(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/summaries/settings (admin or owner only)
  router.post(
    '/chats/:id/summaries/settings',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const data = await store.updateSummariesSettings({
          chatId,
          uid: req.user!.uid,
          body: req.body,
          nowMs: now(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/summaries/run (any member; cooldown enforced)
  router.post(
    '/chats/:id/summaries/run',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const data = await store.runSummary({
          chatId,
          uid: req.user!.uid,
          nowMs: now(),
          enforceCooldown: true,
          callModelFn,
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/ais/:aiId/botmode (AI owner only)
  router.post(
    '/chats/:id/ais/:aiId/botmode',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        const aiId = String(req.params.aiId ?? '');
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat id or aiId.', 400);
        }
        const data = await store.updateBotMode({
          chatId,
          aiId,
          uid: req.user!.uid,
          body: req.body,
          nowMs: now(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/reminders (AI owner when botMode.on && createTasks)
  router.post(
    '/chats/:id/reminders',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const data = await store.createReminder({
          chatId,
          uid: req.user!.uid,
          body: req.body,
          nowMs: now(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/reminders/delete (AI owner or admin/owner)
  router.post(
    '/chats/:id/reminders/delete',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = String(req.params.id ?? '');
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const parsed = deleteReminderBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Reminder id is required.',
            400
          );
        }
        if (!isValidEntityId(parsed.data.id)) {
          throw new AppError('validation_error', 'Invalid reminder id.', 400);
        }
        const data = await store.deleteReminder({
          chatId,
          uid: req.user!.uid,
          reminderId: parsed.data.id,
          nowMs: now(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
