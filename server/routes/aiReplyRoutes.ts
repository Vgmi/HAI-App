import crypto from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  AI_DEFAULT_MAX_TOKENS,
  AI_REPLIES_PER_MESSAGE,
  AI_TIMEOUT_SECONDS,
  MEMORY_EVERY_N_REPLIES,
} from '../../src/config';
import type {
  AiCardResponse,
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  ChatAiDoc,
  ChatAiStateDoc,
  ChatDoc,
  DraftBlocksResponse,
  FirestoreTimestamp,
  KeyMetaDoc,
  MessageDoc,
  ModelOutputBlock,
  NoticeItemDoc,
  PersonalityDoc,
  ProfileDoc,
  RunDoc,
  StopRunResponse,
  StoredMessageWithId,
  UserDoc,
} from '../../src/types';
import { toMillis } from '../lib/aiConsent';
import { createReplyApprovalInFirestore } from '../lib/afterSend';
import { BUILTIN_PERSONALITY_MAP } from '../lib/aiValidation';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from '../lib/usageLimits';
import {
  buildChatReplyPrompt,
  buildDraftBlocksPrompt,
  buildMemoryExtractionPrompt,
  parseAndValidateModelBlocks,
} from '../lib/buildPrompt';
import { isValidEntityId } from '../lib/chatValidation';
import { buildContext, type BuiltAiContext } from '../lib/context';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { callModel, type CallModelInput, type CallModelResult } from '../lib/gateway';
import { loadWakeInputsForMessage, type LoadedWakeCandidate } from '../lib/loadWakeInput';
import {
  parseAndFilterMemoryFacts,
  saveExtractedMemoriesInFirestore,
  type FilteredMemoryFact,
} from '../lib/memory';
import { summarizeBlocksForPreview } from '../lib/messageValidation';
import {
  evaluateWake,
  isAiKeyAndStatusReady,
  isMessageMentioningOrAskingAi,
  type WakeDecision,
} from '../lib/wakeGate';

const aiWakeBodySchema = z
  .object({
    messageId: z.string().trim().min(1, 'messageId is required.').max(128),
  })
  .strict();

const draftBlocksBodySchema = z
  .object({
    aiId: z.string().trim().min(1, 'aiId is required.').max(128),
    instruction: z
      .string()
      .trim()
      .min(1, 'Describe what you want the AI to build.')
      .max(1500, 'Instruction must be 1500 characters or fewer.'),
  })
  .strict();

export const AI_TIMEOUT_EXACT_MESSAGE = `The request timed out after ${AI_TIMEOUT_SECONDS} s. Nothing was sent.`;
const PATIENT_TUTOR_ID = 'builtin_patient_tutor';

export interface LoadedAiProfileBundle {
  aiDoc: AiDoc;
  aiPublic: AiPublicDoc;
  aiPrivate: AiPrivateDoc;
  usedToday: number;
  keyStatus: KeyMetaDoc['status'] | 'missing';
  breakerUntilMs: number | null;
}

export interface AiReplyStore {
  getChat(chatId: string): Promise<ChatDoc | null>;
  claimMessageForAiWake(
    chatId: string,
    messageId: string
  ): Promise<{ claimed: boolean; message: StoredMessageWithId | null }>;
  getMessage(chatId: string, messageId: string): Promise<StoredMessageWithId | null>;
  loadWakeCandidates(
    chatId: string,
    message: StoredMessageWithId,
    nowMs: number
  ): Promise<LoadedWakeCandidate[]>;
  createReplyApproval(params: {
    chatId: string;
    messageId: string;
    requesterUid: string;
    aiId: string;
    aiName: string;
    ownerId: string;
    ownerName: string;
    snippet: string;
    nowMs: number;
  }): Promise<{ created: boolean; approvalId: string }>;
  loadAiProfileBundle(aiId: string, nowMs: number): Promise<LoadedAiProfileBundle | null>;
  resolvePersonalityInstructions(personalityId: string, ownerId: string): Promise<string>;
  buildAiContext(
    chatId: string,
    aiId: string,
    triggerMessage: StoredMessageWithId
  ): Promise<BuiltAiContext>;
  createRun(params: {
    chatId: string;
    aiId: string;
    aiName: string;
    ownerId: string;
    triggeredBy: string;
    messageId: string;
    nowMs: number;
  }): Promise<string>;
  getRun(chatId: string, runId: string): Promise<(RunDoc & { id: string }) | null>;
  stopRun(params: {
    chatId: string;
    runId: string;
    callerUid: string;
    nowMs: number;
  }): Promise<StopRunResponse>;
  commitAiReplyBatch(params: {
    chatId: string;
    runId: string;
    aiId: string;
    aiName: string;
    ownerId: string;
    replyToMessageId: string;
    blocks: ModelOutputBlock[];
    nowMs: number;
  }): Promise<{ messageId: string; repliesSinceMemory?: number }>;
  getMemoryExtractionEligibility?(
    chatId: string,
    aiId: string,
    ownerId: string
  ): Promise<{ memoryOn: boolean; ownerAllowsMemory: boolean }>;
  resetRepliesSinceMemory?(chatId: string, aiId: string): Promise<void>;
  saveExtractedMemories?(params: {
    chatId: string;
    aiId: string;
    facts: FilteredMemoryFact[];
    nowMs: number;
  }): Promise<{ savedCount: number; evictedCount: number }>;
  recordAiReplyFailure(params: {
    chatId: string;
    runId: string;
    aiId: string;
    aiName: string;
    ownerId: string;
    errorCode: string;
    ownerMessage: string;
    nowMs: number;
  }): Promise<void>;
  getAiCard(aiId: string): Promise<AiCardResponse | null>;
}

/**
 * Resolves the effective personality instructions for an AI reply.
 * Honours `ask.personalityId` and `ask.learning` (Patient tutor) ONLY when
 * the message sender is the AI's owner.
 */
export async function resolveEffectivePersonalityForReply(params: {
  aiId: string;
  ownerId: string;
  defaultPersonalityId: string;
  chatKind: ChatDoc['kind'];
  message: StoredMessageWithId;
  resolveInstructions: (personalityId: string, ownerId: string) => Promise<string>;
}): Promise<string> {
  const isOwnerSender = params.message.senderId === params.ownerId;
  const askTargetsThisAi =
    params.message.ask?.aiId === params.aiId ||
    (params.chatKind === 'ai' && Boolean(params.message.ask));

  if (isOwnerSender && askTargetsThisAi && params.message.ask) {
    if (params.message.ask.learning) {
      const tutor = BUILTIN_PERSONALITY_MAP.get(PATIENT_TUTOR_ID);
      if (tutor) return tutor.instructions;
    }
    if (params.message.ask.personalityId) {
      const override = await params.resolveInstructions(
        params.message.ask.personalityId,
        params.ownerId
      );
      if (override) return override;
    }
  }

  return params.resolveInstructions(params.defaultPersonalityId, params.ownerId);
}

/**
 * Evaluates a candidate for POST /api/chats/:id/ai-wake.
 * For AI chats (kind === 'ai'), every message from the owner is answered by that AI
 * with no trigger or approval, still subject to limit and key checks.
 */
export function evaluateCandidateForWake(
  candidate: LoadedWakeCandidate,
  nowMs: number,
  random: () => number
): WakeDecision {
  const { chat, message, chatAi, ai } = candidate.input;

  if (chat.kind === 'ai') {
    if (
      message.kind !== 'msg' ||
      !message.senderId ||
      Boolean(message.aiId) ||
      message.deleted ||
      message.senderId !== chatAi.ownerId
    ) {
      return { decision: 'skip', reason: 'bad_message' };
    }
    if (ai.usedToday >= ai.dailyLimit || ai.status === 'limit') {
      return { decision: 'skip', reason: 'limit' };
    }
    if (!isAiKeyAndStatusReady(ai, nowMs)) {
      return { decision: 'skip', reason: 'key_error' };
    }
    return { decision: 'reply', reason: 'ok' };
  }

  return evaluateWake(candidate.input, nowMs, random);
}

/**
 * Selects up to AI_REPLIES_PER_MESSAGE reply candidates with addressed AIs first.
 */
export function selectReplyCandidates(
  candidates: LoadedWakeCandidate[],
  maxReplies = AI_REPLIES_PER_MESSAGE
): LoadedWakeCandidate[] {
  const ranked = candidates.map((candidate, index) => {
    const directlyAddressed =
      candidate.input.chat.kind === 'ai' ||
      isMessageMentioningOrAskingAi(
        candidate.input.message,
        candidate.input.chatAi.aiId,
        candidate.input.chatAi.aiName
      ) ||
      candidate.input.message.replyToAiId === candidate.input.chatAi.aiId;
    return { candidate, directlyAddressed, index };
  });

  ranked.sort((a, b) => {
    if (a.directlyAddressed !== b.directlyAddressed) {
      return a.directlyAddressed ? -1 : 1;
    }
    return a.index - b.index;
  });

  return ranked.slice(0, maxReplies).map((entry) => entry.candidate);
}

export const firestoreAiReplyStore: AiReplyStore = {
  async getChat(chatId) {
    const snap = await db.collection('chats').doc(chatId).get();
    return snap.exists ? (snap.data() as ChatDoc) : null;
  },

  async claimMessageForAiWake(chatId, messageId) {
    const msgRef = db.collection('chats').doc(chatId).collection('messages').doc(messageId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists) {
        return { claimed: false, message: null };
      }
      const data = snap.data() as MessageDoc;
      if (data.aiHandled) {
        return { claimed: false, message: { id: snap.id, ...data } };
      }
      tx.update(msgRef, { aiHandled: true });
      return {
        claimed: true,
        message: { id: snap.id, ...data, aiHandled: true },
      };
    });
  },

  async getMessage(chatId, messageId) {
    const snap = await db.collection('chats').doc(chatId).collection('messages').doc(messageId).get();
    return snap.exists ? { id: snap.id, ...(snap.data() as MessageDoc) } : null;
  },

  async loadWakeCandidates(chatId, message, nowMs) {
    return loadWakeInputsForMessage(chatId, message, nowMs);
  },

  async createReplyApproval(params) {
    return createReplyApprovalInFirestore(params);
  },

  async loadAiProfileBundle(aiId, nowMs) {
    const [aiSnap, pubSnap, privSnap] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
    ]);

    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) {
      return null;
    }

    const aiDoc = aiSnap.data() as AiDoc;
    const aiPublic = pubSnap.data() as AiPublicDoc;
    const aiPrivateRaw = privSnap.data() as AiPrivateDoc;
    const provider = aiPrivateRaw.provider ?? aiPublic.provider ?? 'hai';

    const ownerSnap = await db.collection('users').doc(aiDoc.ownerId).get();
    const ownerTz = normalizeTimeZone(
      ownerSnap.exists ? (ownerSnap.data() as UserDoc).tz : null
    );

    const [usageSnap, legacyUsageSnap, keySnap] = await Promise.all([
      db.collection('ai_usage').doc(buildAiUsageDocId(aiId, nowMs, ownerTz)).get(),
      db.collection('ai_usage').doc(buildLegacyAiUsageDocId(aiId, nowMs, ownerTz)).get(),
      provider !== 'hai' && aiPrivateRaw.keyId
        ? db.collection('key_meta').doc(aiPrivateRaw.keyId).get()
        : Promise.resolve(null),
    ]);

    let keyStatus: KeyMetaDoc['status'] | 'missing' = provider === 'hai' ? 'ok' : 'missing';
    let breakerUntilMs: number | null = null;
    if (provider !== 'hai' && keySnap?.exists) {
      const km = keySnap.data() as KeyMetaDoc;
      keyStatus = km.status;
      breakerUntilMs = typeof km.breakerUntilMs === 'number' ? km.breakerUntilMs : null;
    }

    const effectiveUsageSnap = usageSnap.exists ? usageSnap : legacyUsageSnap;
    const usageData = effectiveUsageSnap.exists
      ? (effectiveUsageSnap.data() as { messages?: number; replies?: number })
      : { messages: 0 };
    const usedToday =
      typeof usageData.messages === 'number'
        ? usageData.messages
        : typeof usageData.replies === 'number'
          ? usageData.replies
          : 0;

    const runtime = computeAiRuntimeStateInTz(
      aiPrivateRaw,
      { messages: usedToday },
      nowMs,
      ownerTz
    );

    return {
      aiDoc,
      aiPublic,
      aiPrivate: {
        ...aiPrivateRaw,
        status: runtime.status,
        error: runtime.error,
      },
      usedToday,
      keyStatus,
      breakerUntilMs,
    };
  },

  async resolvePersonalityInstructions(personalityId, ownerId) {
    const builtin = BUILTIN_PERSONALITY_MAP.get(personalityId);
    if (builtin) return builtin.instructions;

    if (personalityId && isValidEntityId(personalityId)) {
      const snap = await db.collection('personalities').doc(personalityId).get();
      if (snap.exists) {
        const doc = snap.data() as PersonalityDoc;
        if (doc.ownerId === ownerId && typeof doc.instructions === 'string' && doc.instructions.trim()) {
          return doc.instructions.trim();
        }
      }
    }

    return BUILTIN_PERSONALITY_MAP.get('builtin_concise')?.instructions || 'Reply concisely and clearly.';
  },

  async buildAiContext(chatId, aiId, triggerMessage) {
    return buildContext(chatId, aiId, triggerMessage);
  },

  async createRun({ chatId, aiId, aiName, ownerId, triggeredBy, messageId, nowMs }) {
    const runRef = db.collection('chats').doc(chatId).collection('runs').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const runDoc: RunDoc = {
      aiId,
      aiName,
      ownerId,
      triggeredBy,
      messageId,
      status: 'running',
      stoppedBy: null,
      startedAt: nowTs,
      finishedAt: null,
    };
    await runRef.set(runDoc);
    return runRef.id;
  },

  async getRun(chatId, runId) {
    const snap = await db.collection('chats').doc(chatId).collection('runs').doc(runId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...(snap.data() as RunDoc) };
  },

  async stopRun({ chatId, runId, callerUid, nowMs }) {
    const runRef = db.collection('chats').doc(chatId).collection('runs').doc(runId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(runRef);
      if (!snap.exists) {
        throw new AppError('not_found', 'AI run not found.', 404);
      }
      const run = snap.data() as RunDoc;
      if (run.triggeredBy !== callerUid && run.ownerId !== callerUid) {
        throw new AppError(
          'forbidden',
          'Only the person who triggered this reply or the AI owner can stop it.',
          403
        );
      }

      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      if (run.status === 'running') {
        tx.update(runRef, {
          status: 'stopped',
          stoppedBy: callerUid,
          finishedAt: nowTs,
        });
      }

      return {
        chatId,
        runId,
        aiId: run.aiId,
        aiName: run.aiName || 'AI',
        status: 'stopped' as const,
      };
    });
  },

  async commitAiReplyBatch({
    chatId,
    runId,
    aiId,
    aiName,
    ownerId,
    replyToMessageId,
    blocks,
    nowMs,
  }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const chatRef = db.collection('chats').doc(chatId);
    const msgRef = chatRef.collection('messages').doc();
    const runRef = chatRef.collection('runs').doc(runId);
    const chatAiRef = chatRef.collection('ais').doc(aiId);
    const stateRef = db.collection('chat_ai_state').doc(`${chatId}_${aiId}`);

    const [stateSnap, chatAiSnap] = await Promise.all([stateRef.get(), chatAiRef.get()]);
    const prevState = stateSnap.exists ? (stateSnap.data() as Partial<ChatAiStateDoc>) : null;
    const prevHourStartMs = prevState?.hourStart ? toMillis(prevState.hourStart) : 0;
    const sameHourWindow = prevHourStartMs > 0 && nowMs - prevHourStartMs < 60 * 60 * 1000;

    const nextRepliesSinceMemory = (Number(prevState?.repliesSinceMemory ?? 0) || 0) + 1;
    const nextState: ChatAiStateDoc = {
      lastReplyAt: nowTs,
      aiOnlyStreak: (Number(prevState?.aiOnlyStreak ?? 0) || 0) + 1,
      hourStart: sameHourWindow && prevState?.hourStart ? prevState.hourStart : nowTs,
      hourCount: sameHourWindow ? (Number(prevState?.hourCount ?? 0) || 0) + 1 : 1,
      lastDecision: 'reply',
      lastError: null,
      repliesSinceMemory: nextRepliesSinceMemory,
    };

    const aiMessageDoc: MessageDoc = {
      senderId: ownerId,
      aiId,
      kind: 'msg',
      blocks,
      replyTo: replyToMessageId,
      clientId: `ai_reply_${runId}`,
      createdAt: nowTs,
      editedAt: null,
      deletedAt: null,
      aiHandled: true,
      mentions: [],
      ask: null,
    };

    // Single Firestore batch updating message, chat preview, chat_ai_state, chatAi.lastReplyAt, and run
    const batch = db.batch();
    batch.set(msgRef, aiMessageDoc);
    batch.update(chatRef, {
      lastMessageAt: nowTs,
      lastPreview: {
        text: summarizeBlocksForPreview(blocks),
        fromName: aiName,
        ai: true,
      },
    });
    batch.set(stateRef, nextState, { merge: true });
    if (chatAiSnap.exists) {
      batch.update(chatAiRef, { lastReplyAt: nowTs });
    }
    batch.update(runRef, {
      status: 'done',
      finishedAt: nowTs,
    });
    await batch.commit();

    return { messageId: msgRef.id, repliesSinceMemory: nextRepliesSinceMemory };
  },

  async getMemoryExtractionEligibility(chatId, aiId, ownerId) {
    const [chatAiSnap, ownerSnap] = await Promise.all([
      db.collection('chats').doc(chatId).collection('ais').doc(aiId).get(),
      db.collection('users').doc(ownerId).get(),
    ]);
    const chatAi = chatAiSnap.exists ? (chatAiSnap.data() as ChatAiDoc) : null;
    const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as Partial<UserDoc>) : null;
    const memoryOn = Boolean(chatAi?.memoryOn);
    const ownerAllowsMemory = ownerDoc?.privacy?.aisRememberFacts !== false;
    return { memoryOn, ownerAllowsMemory };
  },

  async resetRepliesSinceMemory(chatId, aiId) {
    await db
      .collection('chat_ai_state')
      .doc(`${chatId}_${aiId}`)
      .set({ repliesSinceMemory: 0 }, { merge: true });
  },

  async saveExtractedMemories({ chatId, aiId, facts, nowMs }) {
    return saveExtractedMemoriesInFirestore({ chatId, aiId, facts, nowMs });
  },

  async recordAiReplyFailure({
    chatId,
    runId,
    aiId,
    aiName,
    ownerId,
    errorCode,
    ownerMessage,
    nowMs,
  }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const runRef = db.collection('chats').doc(chatId).collection('runs').doc(runId);

    // Gateway already placed the AI in 'limit' status and wrote the once-per-day
    // 'HAI AIs are paused for today' notice for platform_limit; do not overwrite with 'error'.
    if (errorCode === 'platform_limit') {
      await runRef.update({
        status: 'failed',
        finishedAt: nowTs,
      });
      return;
    }

    const aiPrivRef = db.collection('ai_private').doc(aiId);
    const noticeRef = db
      .collection('notices')
      .doc(ownerId)
      .collection('items')
      .doc(`err_${runId}_${crypto.randomBytes(3).toString('hex')}`);

    const isKeyError = errorCode === 'provider_auth' || errorCode === 'no_key';
    const noticeDoc: NoticeItemDoc = {
      kind: errorCode,
      tone: isKeyError ? 'danger' : 'warn',
      title: `${aiName} could not reply`,
      body: ownerMessage,
      action: isKeyError ? 'fix-key' : null,
      aiId,
      chatId,
      createdAt: nowTs,
      readAt: null,
    };

    const batch = db.batch();
    batch.update(runRef, {
      status: 'failed',
      finishedAt: nowTs,
    });
    batch.set(
      aiPrivRef,
      {
        status: 'error',
        error: ownerMessage,
        errorDetail: {
          code: isKeyError ? 401 : 500,
          message: ownerMessage,
        },
      },
      { merge: true }
    );
    batch.set(noticeRef, noticeDoc);
    await batch.commit();
  },

  async getAiCard(aiId) {
    const [aiSnap, pubSnap] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
    ]);
    if (!pubSnap.exists) return null;
    if (aiSnap.exists && (aiSnap.data() as AiDoc).status === 'deleted') {
      return null;
    }

    const pub = pubSnap.data() as AiPublicDoc;
    const ownerSnap = pub.ownerId ? await db.collection('profiles').doc(pub.ownerId).get() : null;
    const ownerProfile = ownerSnap?.exists ? (ownerSnap.data() as ProfileDoc) : null;

    // Return ONLY the minimal card fields
    return {
      id: aiId,
      name: pub.name || 'AI',
      role: pub.role || '',
      model: pub.model || '',
      about: pub.about || '',
      ownerDisplayName: ownerProfile?.displayName?.trim() || 'Member',
    };
  },
};

export interface ExecuteSingleAiReplyDeps {
  store: AiReplyStore;
  callModelFn: (input: CallModelInput) => Promise<CallModelResult>;
  nowFn: () => number;
}

/**
 * Shared single-AI reply executor used by POST /api/chats/:id/ai-wake and by
 * approval-triggered replies (Task 13 -> Task 14 handoff).
 */
export async function executeSingleAiReply(
  params: {
    chatId: string;
    chat: ChatDoc;
    message: StoredMessageWithId;
    aiId: string;
    aiName?: string;
    ownerId?: string;
  },
  deps: ExecuteSingleAiReplyDeps
): Promise<{ status: 'posted' | 'stopped' | 'failed'; runId: string; messageId?: string }> {
  const { store, callModelFn, nowFn } = deps;
  const bundle = await store.loadAiProfileBundle(params.aiId, nowFn());
  if (!bundle || bundle.aiDoc.status !== 'active') {
    throw new AppError('not_found', 'AI profile not found.', 404);
  }

  const aiName = params.aiName || bundle.aiPublic.name || 'AI';
  const ownerId = params.ownerId || bundle.aiDoc.ownerId;

  const runId = await store.createRun({
    chatId: params.chatId,
    aiId: params.aiId,
    aiName,
    ownerId,
    triggeredBy: params.message.senderId,
    messageId: params.message.id,
    nowMs: nowFn(),
  });

  try {
    const [personalityInstructions, context] = await Promise.all([
      resolveEffectivePersonalityForReply({
        aiId: params.aiId,
        ownerId,
        defaultPersonalityId: bundle.aiPrivate.personalityId,
        chatKind: params.chat.kind,
        message: params.message,
        resolveInstructions: (pid, oid) => store.resolvePersonalityInstructions(pid, oid),
      }),
      store.buildAiContext(params.chatId, params.aiId, params.message),
    ]);

    const assembled = buildChatReplyPrompt({
      aiName: context.aiName || aiName,
      personalityInstructions,
      chatAdminInstructions: params.chat.rules?.instructions ?? '',
      history: context.messages,
      memories: context.memories,
    });

    const result = await callModelFn({
      aiId: params.aiId,
      system: assembled.system,
      messages: assembled.messages,
      maxTokens: bundle.aiPrivate.maxTokens ?? AI_DEFAULT_MAX_TOKENS,
      purpose: 'reply',
      chatId: params.chatId,
    });

    // Re-read the run BEFORE writing anything; stop quietly if stopped while waiting
    const latestRun = await store.getRun(params.chatId, runId);
    if (!latestRun || latestRun.status === 'stopped') {
      return { status: 'stopped', runId };
    }

    const { blocks } = parseAndValidateModelBlocks(result.text);

    const committed = await store.commitAiReplyBatch({
      chatId: params.chatId,
      runId,
      aiId: params.aiId,
      aiName,
      ownerId,
      replyToMessageId: params.message.id,
      blocks,
      nowMs: nowFn(),
    });

    // Task 15: After a posted reply, once MEMORY_EVERY_N_REPLIES replies have passed,
    // run one extra callModel (purpose: 'memory') seeing ONLY the messages already used for the reply.
    const repliesSinceMemory = Number(committed.repliesSinceMemory ?? 0) || 0;
    if (
      repliesSinceMemory >= MEMORY_EVERY_N_REPLIES &&
      store.getMemoryExtractionEligibility &&
      store.saveExtractedMemories &&
      Array.isArray(context.sourceMessages) &&
      context.sourceMessages.length > 0
    ) {
      try {
        const eligibility = await store.getMemoryExtractionEligibility(
          params.chatId,
          params.aiId,
          ownerId
        );
        if (eligibility.memoryOn && eligibility.ownerAllowsMemory) {
          await store.resetRepliesSinceMemory?.(params.chatId, params.aiId);
          const memPrompt = buildMemoryExtractionPrompt({
            aiName: context.aiName || aiName,
            messages: context.sourceMessages.map((m) => ({
              id: m.id,
              speaker: m.speaker,
              text: m.text,
            })),
          });
          const memResult = await callModelFn({
            aiId: params.aiId,
            system: memPrompt.system,
            messages: memPrompt.messages,
            maxTokens: 320,
            purpose: 'memory',
            chatId: params.chatId,
          });
          const filteredFacts = parseAndFilterMemoryFacts(memResult.text, context.sourceMessages);
          if (filteredFacts.length > 0) {
            await store.saveExtractedMemories({
              chatId: params.chatId,
              aiId: params.aiId,
              facts: filteredFacts,
              nowMs: nowFn(),
            });
          }
        }
      } catch {
        // Memory extraction is best-effort and never breaks a posted reply
      }
    }

    return { status: 'posted', runId, messageId: committed.messageId };
  } catch (err) {
    // Check if the run was stopped before recording a failure
    const latestRun = await store.getRun(params.chatId, runId).catch(() => null);
    if (latestRun?.status === 'stopped') {
      return { status: 'stopped', runId };
    }

    const errorCode = err instanceof AppError ? err.code : 'provider_error';
    const ownerMessage =
      err instanceof AppError
        ? err.message
        : `${aiName} could not reply right now. Nothing was sent.`;

    await store.recordAiReplyFailure({
      chatId: params.chatId,
      runId,
      aiId: params.aiId,
      aiName,
      ownerId,
      errorCode,
      ownerMessage,
      nowMs: nowFn(),
    });

    return { status: 'failed', runId };
  }
}

/**
 * Callback helper wired into Task 13's approval route so approving a pending reply
 * invokes the exact same Task 14 reply pipeline.
 */
export async function triggerApprovedAiReply(
  params: { chatId: string; messageId: string | null; aiId: string },
  deps: Partial<ExecuteSingleAiReplyDeps> = {}
): Promise<void> {
  if (!params.messageId) return;
  const resolvedDeps: ExecuteSingleAiReplyDeps = {
    store: deps.store ?? firestoreAiReplyStore,
    callModelFn: deps.callModelFn ?? ((input) => callModel(input)),
    nowFn: deps.nowFn ?? (() => Date.now()),
  };
  const [chat, message] = await Promise.all([
    resolvedDeps.store.getChat(params.chatId),
    resolvedDeps.store.getMessage(params.chatId, params.messageId),
  ]);
  if (!chat || !message || message.deletedAt) return;
  await executeSingleAiReply(
    {
      chatId: params.chatId,
      chat,
      message,
      aiId: params.aiId,
    },
    resolvedDeps
  );
}

export interface AiReplyRouterDeps {
  store?: AiReplyStore;
  callModelFn?: (input: CallModelInput) => Promise<CallModelResult>;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
  randomFn?: () => number;
}

/**
 * Shared wake executor used by both POST /api/chats/:id/ai-wake and the
 * Task 18 POST /api/tick wake sweep (so both go through the exact same path).
 */
export async function runAiWakeForMessage(
  params: {
    chatId: string;
    chat: ChatDoc;
    messageId: string;
  },
  deps?: {
    store?: AiReplyStore;
    callModelFn?: (input: CallModelInput) => Promise<CallModelResult>;
    nowFn?: () => number;
    randomFn?: () => number;
  }
): Promise<{ handled: boolean; claimed: boolean; repliesRun: number; found: boolean }> {
  const store = deps?.store ?? firestoreAiReplyStore;
  const callModelFn = deps?.callModelFn ?? ((input: CallModelInput) => callModel(input));
  const nowFn = deps?.nowFn ?? (() => Date.now());
  const randomFn = deps?.randomFn ?? Math.random;

  const claim = await store.claimMessageForAiWake(params.chatId, params.messageId);
  if (!claim.message) {
    return { handled: false, claimed: false, repliesRun: 0, found: false };
  }
  if (!claim.claimed) {
    return { handled: true, claimed: false, repliesRun: 0, found: true };
  }

  const nowMs = nowFn();
  const candidates = await store.loadWakeCandidates(params.chatId, claim.message, nowMs);

  const replyCandidates: LoadedWakeCandidate[] = [];
  for (const candidate of candidates) {
    const outcome = evaluateCandidateForWake(candidate, nowMs, randomFn);
    if (outcome.decision === 'reply') {
      replyCandidates.push(candidate);
    } else if (outcome.decision === 'approval' && claim.message.senderId) {
      await store.createReplyApproval({
        chatId: params.chatId,
        messageId: claim.message.id,
        requesterUid: claim.message.senderId,
        aiId: candidate.aiId,
        aiName: candidate.aiName,
        ownerId: candidate.ownerId,
        ownerName: candidate.ownerName,
        snippet: candidate.snippet,
        nowMs,
      });
    }
  }

  const selected = selectReplyCandidates(replyCandidates, AI_REPLIES_PER_MESSAGE);

  for (const candidate of selected) {
    await executeSingleAiReply(
      {
        chatId: params.chatId,
        chat: params.chat,
        message: claim.message,
        aiId: candidate.aiId,
        aiName: candidate.aiName,
        ownerId: candidate.ownerId,
      },
      { store, callModelFn, nowFn }
    );
  }

  return { handled: true, claimed: true, repliesRun: selected.length, found: true };
}

export function createAiReplyRouter(deps: AiReplyRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreAiReplyStore;
  const callModelFn = deps.callModelFn ?? ((input: CallModelInput) => callModel(input));
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const randomFn = deps.randomFn ?? Math.random;

  const router = express.Router();

  // POST /api/chats/:id/ai-wake { messageId }
  router.post(
    '/chats/:id/ai-wake',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }

        const parsed = aiWakeBodySchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.messageId)) {
          throw new AppError(
            'validation_error',
            parsed.success ? 'Invalid messageId.' : parsed.error.issues[0]?.message || 'Invalid body.',
            400
          );
        }

        const chat = await store.getChat(chatId);
        if (!chat || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }

        const result = await runAiWakeForMessage(
          { chatId, chat, messageId: parsed.data.messageId },
          { store, callModelFn, nowFn, randomFn }
        );
        if (!result.found) {
          throw new AppError('not_found', 'Message not found.', 404);
        }

        res.json({ ok: true, data: { handled: true } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/runs/:runId/stop
  router.post(
    '/chats/:id/runs/:runId/stop',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        const runId = req.params.runId;
        if (!isValidEntityId(chatId) || !isValidEntityId(runId)) {
          throw new AppError('validation_error', 'Invalid chat or run id.', 400);
        }

        const result = await store.stopRun({
          chatId,
          runId,
          callerUid: uid,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/ai/draft-blocks { aiId, instruction }
  router.post(
    '/ai/draft-blocks',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = draftBlocksBodySchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.aiId)) {
          throw new AppError(
            'validation_error',
            parsed.success
              ? 'Invalid aiId.'
              : parsed.error.issues[0]?.message || 'Provide an aiId and instruction.',
            400
          );
        }

        const { aiId, instruction } = parsed.data;
        const nowMs = nowFn();
        const bundle = await store.loadAiProfileBundle(aiId, nowMs);
        if (!bundle || bundle.aiDoc.status !== 'active') {
          throw new AppError('not_found', 'AI profile not found.', 404);
        }
        if (bundle.aiDoc.ownerId !== uid) {
          throw new AppError('forbidden', 'You can only draft blocks with your own AIs.', 403);
        }

        const dailyLimit =
          typeof bundle.aiPrivate.dailyLimit === 'number' ? bundle.aiPrivate.dailyLimit : 50;
        if (bundle.usedToday >= dailyLimit || bundle.aiPrivate.status === 'limit') {
          throw new AppError(
            'limit',
            'Daily message limit reached for this AI. Raise its limit or wait for reset.',
            429
          );
        }

        const provider = bundle.aiPrivate.provider ?? bundle.aiPublic.provider ?? 'hai';
        if (
          !isAiKeyAndStatusReady(
            {
              provider,
              status: bundle.aiPrivate.status ?? 'ok',
              keyStatus: bundle.keyStatus,
              breakerUntilMs: bundle.breakerUntilMs,
            },
            nowMs
          )
        ) {
          throw new AppError(
            'key_error',
            'This AI cannot draft blocks right now because its provider key needs attention.',
            400
          );
        }

        const personalityInstructions = await store.resolvePersonalityInstructions(
          bundle.aiPrivate.personalityId,
          uid
        );

        // Model sees instruction ONLY — never any chat messages or memories
        const prompt = buildDraftBlocksPrompt({
          aiName: bundle.aiPublic.name || 'AI',
          personalityInstructions,
          instruction,
        });

        let modelResult: CallModelResult;
        try {
          modelResult = await callModelFn({
            aiId,
            system: prompt.system,
            messages: prompt.messages,
            maxTokens: bundle.aiPrivate.maxTokens ?? AI_DEFAULT_MAX_TOKENS,
            purpose: 'draft_blocks',
          });
        } catch (err) {
          if (err instanceof AppError && err.code === 'provider_timeout') {
            throw new AppError('ai_timeout', AI_TIMEOUT_EXACT_MESSAGE, 408);
          }
          throw err;
        }

        const { blocks } = parseAndValidateModelBlocks(modelResult.text);
        const responseData: DraftBlocksResponse = {
          aiId,
          aiName: bundle.aiPublic.name || 'AI',
          blocks,
        };

        res.json({ ok: true, data: responseData });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/ais/:id/card
  router.get(
    '/ais/:id/card',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = req.params.id;
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }

        const card = await store.getAiCard(aiId);
        if (!card) {
          throw new AppError('not_found', 'AI profile not found.', 404);
        }

        res.json({ ok: true, data: card });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
