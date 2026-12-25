import crypto from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import {
  AI_HISTORY_MESSAGES,
  BOT_UNADDRESSED_WAIT_SECONDS,
  MEMORY_FACTS_IN_PROMPT,
  TICK_BATCH_LIMIT,
} from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  ChatAiDoc,
  ChatAiStateDoc,
  ChatDoc,
  ChatReminderDoc,
  FirestoreTimestamp,
  KeyMetaDoc,
  MemoryDoc,
  MessageDoc,
  PersonalityDoc,
  StoredMessageWithId,
  UserDoc,
} from '../../src/types';
import { toMillis } from './aiConsent';
import { BUILTIN_PERSONALITY_MAP } from './aiValidation';
import { buildBotStarterPrompt, parseAndValidateModelBlocks } from './buildPrompt';
import { db } from './firebaseAdmin';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from './usageLimits';
import { callModel, type CallModelInput, type CallModelResult } from './gateway';
import { computePacingFromRecentMessages, extractVisibleMessageText, loadWakeInputsForMessage } from './loadWakeInput';
import {
  canPostBotStarter,
  formatDateKey,
  isOwnerActiveAt,
  isReminderLate,
  isSummaryDueAt,
} from './task16Logic';
import { evaluateBotProactiveChecks2To7, evaluateWake } from './wakeGate';
import { firestoreChatGovernanceStore } from '../routes/chatGovernanceRoutes';
import { triggerApprovedAiReply } from '../routes/aiReplyRoutes';

export interface TickJobsReport {
  summariesRun: number;
  remindersPosted: number;
  remindersLate: number;
  botStartersPosted: number;
  unaddressedReplies: number;
}

export interface TickSummaryCandidate {
  chatId: string;
  summaries: ChatDoc['summaries'];
  tz?: string;
  writerOwnerLastActiveMs: number | null;
}

export interface TickReminderCandidate {
  chatId: string;
  reminderId: string;
  reminder: ChatReminderDoc;
  aiName: string;
  aiActiveInChat: boolean;
  ownerLastActiveMs: number | null;
}

export interface TickBotStarterCandidate {
  chatId: string;
  chatTitle: string;
  chat: ChatDoc;
  lastMessageAtMs: number | null;
  chatAi: ChatAiDoc;
  aiName: string;
  personalityInstructions: string;
  aiStatus: 'active' | 'ok' | 'limit' | 'error' | 'deleted';
  provider: AiPrivateDoc['provider'];
  dailyLimit: number;
  usedToday: number;
  keyStatus: KeyMetaDoc['status'] | 'missing';
  breakerUntilMs: number | null;
  ownerLastActiveMs: number | null;
  pacing: { aiOnlyStreak: number; lastReplyAtMs: number | null; hourCount: number };
  botPostsToday: number;
  recentLines: string[];
  memories: string[];
}

export interface TickUnaddressedCandidate {
  chatId: string;
  aiId: string;
  message: StoredMessageWithId;
  messageCreatedAtMs: number;
  alreadyEvaluated: boolean;
}

export interface TickJobsDeps {
  listSummaryCandidates(): Promise<TickSummaryCandidate[]>;
  runSummary(chatId: string, nowMs: number): Promise<void>;

  listDueReminders(nowMs: number): Promise<TickReminderCandidate[]>;
  postReminder(params: {
    chatId: string;
    reminderId: string;
    aiId: string;
    aiName: string;
    text: string;
    late: boolean;
    nowMs: number;
  }): Promise<void>;

  listBotStarterCandidates(nowMs: number): Promise<TickBotStarterCandidate[]>;
  postBotStarter(params: {
    candidate: TickBotStarterCandidate;
    nowMs: number;
    callModelFn: (input: CallModelInput) => Promise<CallModelResult>;
  }): Promise<boolean>;

  processUnaddressedQuestions(nowMs: number, random: () => number): Promise<number>;
}

/**
 * Pure/orchestrated tick runner with injectable deps for deterministic unit testing.
 */
export async function runScheduledTickJobs(
  nowMs: number,
  deps: TickJobsDeps,
  options?: {
    callModelFn?: (input: CallModelInput) => Promise<CallModelResult>;
    random?: () => number;
    deadlineMs?: number;
    nowFn?: () => number;
  }
): Promise<TickJobsReport> {
  const callModelFn = options?.callModelFn ?? callModel;
  const random = options?.random ?? Math.random;
  const deadlineMs = options?.deadlineMs ?? Number.POSITIVE_INFINITY;
  const clockFn = options?.nowFn ?? (() => Date.now());
  const withinBudget = () => clockFn() < deadlineMs;

  const report: TickJobsReport = {
    summariesRun: 0,
    remindersPosted: 0,
    remindersLate: 0,
    botStartersPosted: 0,
    unaddressedReplies: 0,
  };

  // 1. Due daily summaries (only when the writer's owner is active)
  if (withinBudget()) {
    try {
      const summaryCandidates = (await deps.listSummaryCandidates()).slice(0, TICK_BATCH_LIMIT);
      for (const cand of summaryCandidates) {
        if (!withinBudget()) break;
      const { due } = isSummaryDueAt({
        config: cand.summaries,
        nowMs,
        tz: cand.tz,
      });
      if (!due) continue;
      if (!isOwnerActiveAt(cand.writerOwnerLastActiveMs, nowMs)) continue;
      try {
        await deps.runSummary(cand.chatId, nowMs);
        report.summariesRun += 1;
      } catch {
        // Skip individual failures cleanly so other tick jobs proceed
      }
    }
    } catch {
      // Non-fatal
    }
  }

  // 2. Due reminders (post as AI message when owner is active; mark 'late' if past grace)
  if (withinBudget()) {
    try {
      const dueReminders = (await deps.listDueReminders(nowMs)).slice(0, TICK_BATCH_LIMIT);
      for (const item of dueReminders) {
        if (!withinBudget()) break;
      if (!item.aiActiveInChat) continue;
      if (!isOwnerActiveAt(item.ownerLastActiveMs, nowMs)) continue;
      const fireAtMs = toMillis(item.reminder.fireAt);
      if (fireAtMs > nowMs) continue;

      const late = isReminderLate(fireAtMs, nowMs);
      try {
        await deps.postReminder({
          chatId: item.chatId,
          reminderId: item.reminderId,
          aiId: item.reminder.aiId,
          aiName: item.aiName,
          text: item.reminder.text,
          late,
          nowMs,
        });
        report.remindersPosted += 1;
        if (late) report.remindersLate += 1;
      } catch {
        // Non-fatal
      }
    }
    } catch {
      // Non-fatal
    }
  }

  // 3. Proactive startConversations (quiet >= PROACTIVE_QUIET_MINUTES, wake-gate 2..7 pass, < postsPerDay)
  if (withinBudget()) {
    try {
      const starterCandidates = (await deps.listBotStarterCandidates(nowMs)).slice(
        0,
        TICK_BATCH_LIMIT
      );
      for (const cand of starterCandidates) {
        if (!withinBudget()) break;
      if (!cand.chatAi.botMode?.on || !cand.chatAi.botMode?.startConversations) continue;

      const gate = evaluateBotProactiveChecks2To7(
        {
          chat: {
            id: cand.chatId,
            kind: cand.chat.kind,
            rules: {
              aiMentionOnly: Boolean(cand.chat.rules?.aiMentionOnly),
              quietHours: cand.chat.rules?.quietHours ?? {
                on: false,
                start: '23:00',
                end: '08:00',
                tz: 'UTC',
              },
              aiPerHour: cand.chat.rules?.aiPerHour ?? 10,
            },
          },
          chatAi: {
            aiId: cand.chatAi.aiId,
            ownerId: cand.chatAi.ownerId,
            status: cand.chatAi.status,
            consents: cand.chatAi.consents ?? {},
          },
          ai: {
            status: cand.aiStatus,
            provider: cand.provider ?? 'hai',
            dailyLimit: cand.dailyLimit,
            usedToday: cand.usedToday,
            keyStatus: cand.keyStatus,
            breakerUntilMs: cand.breakerUntilMs,
            alwaysApprovedUids: [],
          },
          owner: {
            lastActiveAtMs: cand.ownerLastActiveMs,
          },
          pacing: cand.pacing,
        },
        nowMs
      );

      const eligibility = canPostBotStarter({
        lastMessageAtMs: cand.lastMessageAtMs,
        nowMs,
        botPostsToday: cand.botPostsToday,
        postsPerDay: cand.chatAi.botMode.postsPerDay,
        gateChecks2To7Ok: gate.decision === 'reply',
      });

      if (!eligibility.allowed) continue;

      try {
        const posted = await deps.postBotStarter({ candidate: cand, nowMs, callModelFn });
        if (posted) report.botStartersPosted += 1;
      } catch {
        // Non-fatal
      }
    }
    } catch {
      // Non-fatal
    }
  }

  // 4. Unanswered questions (60s passed with no reply, ends with '?', random < 0.2)
  if (withinBudget()) {
    try {
      report.unaddressedReplies = await deps.processUnaddressedQuestions(nowMs, random);
    } catch {
      // Non-fatal
    }
  }

  return report;
}

async function resolvePersonalityInstructions(aiPriv: AiPrivateDoc): Promise<string> {
  const builtin = BUILTIN_PERSONALITY_MAP.get(aiPriv.personalityId);
  if (builtin) return builtin.instructions;
  if (aiPriv.personalityId) {
    const snap = await db.collection('personalities').doc(aiPriv.personalityId).get();
    if (snap.exists) {
      const p = snap.data() as PersonalityDoc;
      if (p.instructions) return p.instructions;
    }
  }
  return 'Be concise, helpful, and collaborative.';
}

/**
 * Production Firestore implementation of Task 16 scheduled tick jobs.
 */
export const firestoreTickJobsDeps: TickJobsDeps = {
  async listSummaryCandidates() {
    const snap = await db
      .collection('chats')
      .where('summaries.on', '==', true)
      .limit(TICK_BATCH_LIMIT)
      .get();

    const results: TickSummaryCandidate[] = [];
    for (const docSnap of snap.docs) {
      const chat = docSnap.data() as ChatDoc;
      const writerAiId = chat.summaries?.writerAiId;
      if (!writerAiId) continue;

      const chatAiSnap = await docSnap.ref.collection('ais').doc(writerAiId).get();
      if (!chatAiSnap.exists) continue;
      const chatAi = chatAiSnap.data() as ChatAiDoc;
      if (chatAi.status !== 'active') continue;

      const ownerSnap = await db.collection('users').doc(chatAi.ownerId).get();
      const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as UserDoc) : null;
      const ownerLastActiveMs = ownerDoc?.lastActiveAt ? toMillis(ownerDoc.lastActiveAt) : null;

      results.push({
        chatId: docSnap.id,
        summaries: chat.summaries,
        tz: chat.rules?.quietHours?.tz || 'UTC',
        writerOwnerLastActiveMs: ownerLastActiveMs,
      });
    }
    return results;
  },

  async runSummary(chatId, nowMs) {
    await firestoreChatGovernanceStore.runSummary({
      chatId,
      uid: null,
      nowMs,
      enforceCooldown: false,
    });
  },

  async listDueReminders(nowMs) {
    // Scan recent chats with active AIs (bounded to TICK_BATCH_LIMIT) to avoid requiring a collectionGroup index
    const chatsSnap = await db
      .collection('chats')
      .where('hasAI', '==', true)
      .limit(TICK_BATCH_LIMIT)
      .get();

    const results: TickReminderCandidate[] = [];
    const nowTs = Timestamp.fromMillis(nowMs);

    for (const chatDocSnap of chatsSnap.docs) {
      const remSnap = await chatDocSnap.ref
        .collection('reminders')
        .where('status', '==', 'pending')
        .where('fireAt', '<=', nowTs)
        .limit(10)
        .get();

      for (const rDoc of remSnap.docs) {
        const reminder = rDoc.data() as ChatReminderDoc;
        const [chatAiSnap, ownerSnap] = await Promise.all([
          chatDocSnap.ref.collection('ais').doc(reminder.aiId).get(),
          db.collection('users').doc(reminder.ownerId).get(),
        ]);
        const chatAi = chatAiSnap.exists ? (chatAiSnap.data() as ChatAiDoc) : null;
        const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as UserDoc) : null;

        results.push({
          chatId: chatDocSnap.id,
          reminderId: rDoc.id,
          reminder,
          aiName: chatAi?.aiName || reminder.aiName || 'AI',
          aiActiveInChat: chatAi?.status === 'active',
          ownerLastActiveMs: ownerDoc?.lastActiveAt ? toMillis(ownerDoc.lastActiveAt) : null,
        });
      }
    }
    return results;
  },

  async postReminder({ chatId, reminderId, aiId, aiName, text, late, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const reminderRef = chatRef.collection('reminders').doc(reminderId);
    const msgId = `msg_rem_${crypto.randomBytes(6).toString('hex')}`;
    const msgRef = chatRef.collection('messages').doc(msgId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const renderedText = late ? `Reminder (late): ${text}` : `Reminder: ${text}`;

    await db.runTransaction(async (tx) => {
      const remSnap = await tx.get(reminderRef);
      if (!remSnap.exists) return;
      const current = remSnap.data() as ChatReminderDoc;
      if (current.status !== 'pending') return;

      const msgDoc: MessageDoc = {
        senderId: current.ownerId || aiId,
        aiId,
        kind: 'msg',
        blocks: [
          {
            id: `txt_${crypto.randomBytes(4).toString('hex')}`,
            type: 'text',
            text: renderedText,
          },
        ],
        replyTo: null,
        mentions: [],
        ask: null,
        createdAt: nowTs,
        editedAt: null,
        deletedAt: null,
        clientId: `rem_${reminderId}`,
        aiHandled: true,
      };

      tx.set(msgRef, msgDoc);
      tx.update(reminderRef, {
        status: late ? 'late' : 'posted',
        postedAt: nowTs,
        messageId: msgId,
      });
      tx.update(chatRef, {
        lastMessageAt: nowTs,
        lastPreview: {
          text: renderedText.slice(0, 140),
          fromName: aiName,
          ai: true,
        },
      });
    });
  },

  async listBotStarterCandidates(nowMs) {
    const chatsSnap = await db
      .collection('chats')
      .where('hasAI', '==', true)
      .limit(TICK_BATCH_LIMIT)
      .get();

    const todayDateKey = formatDateKey(nowMs, 'UTC');
    const results: TickBotStarterCandidate[] = [];

    for (const chatDocSnap of chatsSnap.docs) {
      const chat = chatDocSnap.data() as ChatDoc;
      if (chat.kind === 'ai') continue; // Proactive starters target group/shared chats

      const aisSnap = await chatDocSnap.ref
        .collection('ais')
        .where('status', '==', 'active')
        .limit(10)
        .get();
      if (aisSnap.empty) continue;

      const eligibleAis = aisSnap.docs
        .map((d) => ({ id: d.id, data: d.data() as ChatAiDoc }))
        .filter((entry) => entry.data.botMode?.on && entry.data.botMode?.startConversations);
      if (eligibleAis.length === 0) continue;

      const recentSnap = await chatDocSnap.ref
        .collection('messages')
        .orderBy('createdAt', 'desc')
        .limit(Math.max(AI_HISTORY_MESSAGES, 16))
        .get();

      const recentNewestFirst = recentSnap.docs.map((d) => ({
        id: d.id,
        data: d.data() as MessageDoc,
      }));

      const lastMessageAtMs = chat.lastMessageAt ? toMillis(chat.lastMessageAt) : null;

      for (const { id: aiId, data: chatAi } of eligibleAis) {
        const [aiSnap, aiPubSnap, aiPrivSnap, ownerSnap, stateSnap, memSnap] =
          await Promise.all([
            db.collection('ais').doc(aiId).get(),
            db.collection('ai_public').doc(aiId).get(),
            db.collection('ai_private').doc(aiId).get(),
            db.collection('users').doc(chatAi.ownerId).get(),
            db.collection('chat_ai_state').doc(`${chatDocSnap.id}_${aiId}`).get(),
            chatDocSnap.ref
              .collection('memories')
              .where('aiId', '==', aiId)
              .limit(MEMORY_FACTS_IN_PROMPT)
              .get(),
          ]);

        if (!aiSnap.exists || !aiPubSnap.exists || !aiPrivSnap.exists) continue;
        const aiDoc = aiSnap.data() as AiDoc;
        const aiPub = aiPubSnap.data() as AiPublicDoc;
        const aiPriv = aiPrivSnap.data() as AiPrivateDoc;
        const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as UserDoc) : null;
        const ownerTz = normalizeTimeZone(ownerDoc?.tz);
        const stateDoc = stateSnap.exists ? (stateSnap.data() as ChatAiStateDoc) : null;

        const [usageSnap, legacyUsageSnap] = await Promise.all([
          db.collection('ai_usage').doc(buildAiUsageDocId(aiId, nowMs, ownerTz)).get(),
          db.collection('ai_usage').doc(buildLegacyAiUsageDocId(aiId, nowMs, ownerTz)).get(),
        ]);
        const effectiveUsageSnap = usageSnap.exists ? usageSnap : legacyUsageSnap;
        const usedToday = effectiveUsageSnap.exists
          ? Number((effectiveUsageSnap.data() as { messages?: number }).messages ?? 0)
          : 0;
        const runtime = computeAiRuntimeStateInTz(aiPriv, { messages: usedToday }, nowMs, ownerTz);

        let keyStatus: KeyMetaDoc['status'] | 'missing' = 'ok';
        let breakerUntilMs: number | null = null;
        const provider = aiPriv.provider || aiPub.provider || 'hai';
        if (provider !== 'hai') {
          if (!aiPriv.keyId) {
            keyStatus = 'missing';
          } else {
            const kSnap = await db.collection('key_meta').doc(aiPriv.keyId).get();
            if (!kSnap.exists) {
              keyStatus = 'missing';
            } else {
              const km = kSnap.data() as KeyMetaDoc;
              keyStatus = km.status;
              breakerUntilMs = typeof km.breakerUntilMs === 'number' ? km.breakerUntilMs : null;
            }
          }
        }

        const pacing = computePacingFromRecentMessages(
          recentNewestFirst,
          '',
          aiId,
          nowMs,
          chatAi.lastReplyAt ? toMillis(chatAi.lastReplyAt) : null
        );

        const activeSinceMs = chatAi.activeSince ? toMillis(chatAi.activeSince) : 0;
        const recentLines = recentNewestFirst
          .slice()
          .reverse()
          .filter((item) => {
            const m = item.data;
            if (m.kind !== 'msg' || m.deletedAt) return false;
            if (toMillis(m.createdAt) < activeSinceMs) return false;
            if (!m.aiId && (!m.senderId || chatAi.consents?.[m.senderId] !== 'yes')) return false;
            return true;
          })
          .map((item) => {
            const text = extractVisibleMessageText(item.data);
            return text ? `${item.data.aiId ? 'AI' : 'Member'}: ${text}` : '';
          })
          .filter(Boolean)
          .slice(-8);

        const memories = memSnap.docs
          .map((d) => d.data() as MemoryDoc)
          .filter((m) => m.deletedAt == null && Boolean(m.text))
          .map((m) => m.text);

        const botPostsToday =
          stateDoc?.botPostsDate === todayDateKey ? Number(stateDoc.botPostsToday ?? 0) : 0;

        results.push({
          chatId: chatDocSnap.id,
          chatTitle: chat.title || 'Group chat',
          chat,
          lastMessageAtMs,
          chatAi: { ...chatAi, aiId },
          aiName: chatAi.aiName || aiPub.name || 'AI',
          personalityInstructions: await resolvePersonalityInstructions(aiPriv),
          aiStatus: aiDoc.status === 'deleted' ? 'deleted' : runtime.status,
          provider,
          dailyLimit: typeof aiPriv.dailyLimit === 'number' ? aiPriv.dailyLimit : 100,
          usedToday,
          keyStatus,
          breakerUntilMs,
          ownerLastActiveMs: ownerDoc?.lastActiveAt ? toMillis(ownerDoc.lastActiveAt) : null,
          pacing,
          botPostsToday,
          recentLines,
          memories,
        });
      }
    }

    return results;
  },

  async postBotStarter({ candidate, nowMs, callModelFn }) {
    const prompt = buildBotStarterPrompt({
      aiName: candidate.aiName,
      personalityInstructions: candidate.personalityInstructions,
      chatAdminInstructions: candidate.chat.rules?.instructions ?? '',
      chatTitle: candidate.chatTitle,
      recentLines: candidate.recentLines,
      memories: candidate.memories,
    });

    const result = await callModelFn({
      aiId: candidate.chatAi.aiId,
      system: prompt.system,
      messages: prompt.messages,
      maxTokens: 220,
      purpose: 'bot',
      chatId: candidate.chatId,
    });

    const { blocks } = parseAndValidateModelBlocks(result.text);
    const previewText =
      blocks.find((b) => b.type === 'text')?.text?.slice(0, 140) ||
      `${candidate.aiName} started a conversation`;

    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const todayDateKey = formatDateKey(nowMs, 'UTC');
    const chatRef = db.collection('chats').doc(candidate.chatId);
    const msgRef = chatRef.collection('messages').doc(`msg_bot_${crypto.randomBytes(6).toString('hex')}`);
    const stateRef = db
      .collection('chat_ai_state')
      .doc(`${candidate.chatId}_${candidate.chatAi.aiId}`);

    const msgDoc: MessageDoc = {
      senderId: candidate.chatAi.ownerId || candidate.chatAi.aiId,
      aiId: candidate.chatAi.aiId,
      kind: 'msg',
      blocks,
      replyTo: null,
      mentions: [],
      ask: null,
      createdAt: nowTs,
      editedAt: null,
      deletedAt: null,
      clientId: `bot_starter_${candidate.chatId}_${candidate.chatAi.aiId}_${nowMs}`,
      aiHandled: true,
    };

    const batch = db.batch();
    batch.set(msgRef, msgDoc);
    batch.update(chatRef, {
      lastMessageAt: nowTs,
      lastPreview: {
        text: previewText,
        fromName: candidate.aiName,
        ai: true,
      },
    });
    batch.update(chatRef.collection('ais').doc(candidate.chatAi.aiId), {
      lastReplyAt: nowTs,
    });
    batch.set(
      stateRef,
      {
        lastReplyAt: nowTs,
        botPostsDate: todayDateKey,
        botPostsToday: candidate.botPostsToday + 1,
        lastBotPostAt: nowTs,
        lastDecision: 'bot_starter',
      },
      { merge: true }
    );
    await batch.commit();
    return true;
  },

  async processUnaddressedQuestions(nowMs, random) {
    const chatsSnap = await db
      .collection('chats')
      .where('hasAI', '==', true)
      .limit(TICK_BATCH_LIMIT)
      .get();

    let replies = 0;

    for (const chatDocSnap of chatsSnap.docs) {
      const latestSnap = await chatDocSnap.ref
        .collection('messages')
        .orderBy('createdAt', 'desc')
        .limit(1)
        .get();
      if (latestSnap.empty) continue;

      const latestDoc = latestSnap.docs[0];
      const msgData = latestDoc.data() as MessageDoc;
      if (msgData.kind !== 'msg' || msgData.aiId || msgData.deletedAt || !msgData.senderId) {
        continue;
      }

      const createdAtMs = toMillis(msgData.createdAt);
      if (nowMs - createdAtMs < BOT_UNADDRESSED_WAIT_SECONDS * 1000) {
        continue;
      }

      const visibleText = extractVisibleMessageText(msgData);
      if (!visibleText.trim().endsWith('?')) {
        continue;
      }

      const messageWithId: StoredMessageWithId = { ...msgData, id: latestDoc.id };
      const candidates = await loadWakeInputsForMessage(chatDocSnap.id, messageWithId, nowMs);

      for (const cand of candidates) {
        if (!cand.input.chatAi.botMode.on || !cand.input.chatAi.botMode.replyUnaddressed) {
          continue;
        }

        const stateRef = db
          .collection('chat_ai_state')
          .doc(`${chatDocSnap.id}_${cand.aiId}`);
        const stateSnap = await stateRef.get();
        const stateDoc = stateSnap.exists ? (stateSnap.data() as ChatAiStateDoc) : null;
        if (stateDoc?.lastUnaddressedMessageId === latestDoc.id) {
          continue; // Already rolled once for this message
        }

        // Mark evaluated so we never re-roll random() on subsequent ticks
        await stateRef.set(
          { lastUnaddressedMessageId: latestDoc.id },
          { merge: true }
        );

        const decision = evaluateWake(
          {
            ...cand.input,
            message: {
              ...cand.input.message,
              unansweredFor60s: true,
            },
          },
          nowMs,
          random
        );

        if (decision.decision === 'reply') {
          await triggerApprovedAiReply({
            chatId: chatDocSnap.id,
            aiId: cand.aiId,
            messageId: latestDoc.id,
          });
          replies += 1;
          break; // At most one unaddressed bot reply per question
        }
      }
    }

    return replies;
  },
};
