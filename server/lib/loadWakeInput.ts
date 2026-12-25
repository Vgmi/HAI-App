import { AI_HISTORY_MESSAGES, AI_LOOP_LIMIT } from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  KeyMetaDoc,
  MessageDoc,
  ProfileDoc,
  StoredMessageWithId,
  UserDoc,
} from '../../src/types';
import { toMillis } from './aiConsent';
import { db } from './firebaseAdmin';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from './usageLimits';
import type { WakeGateInput } from './wakeGate';

export interface LoadedWakeCandidate {
  aiId: string;
  aiName: string;
  ownerId: string;
  ownerName: string;
  snippet: string;
  input: WakeGateInput;
}

/**
 * Deterministic approval doc id for a reply approval on (messageId, aiId),
 * guaranteeing at most one approval item per messageId per AI.
 */
export function buildReplyApprovalId(messageId: string, aiId: string): string {
  return `reply_${messageId}_${aiId}`;
}

/**
 * Extracts visible text from message blocks for trigger matching and approval snippets.
 * Strictly skips hidden blocks so hidden text is never passed to triggers, approvals, or AIs.
 */
export function extractVisibleMessageText(message: Pick<MessageDoc, 'blocks'>): string {
  if (!Array.isArray(message.blocks)) return '';
  const parts: string[] = [];
  for (const block of message.blocks) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'hidden') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'vote' && typeof block.question === 'string') {
      parts.push(block.question);
    } else if (block.type === 'decision' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'tasks' && typeof block.title === 'string') {
      parts.push(block.title);
    }
  }
  return parts.join(' ').trim();
}

export function buildApprovalSnippet(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Requested an AI reply';
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}

/**
 * Computes pacing counters (aiOnlyStreak, hourCount, and fallback lastReplyAtMs)
 * from the chat's recent messages (newest-first order).
 */
export function computePacingFromRecentMessages(
  recentNewestFirst: Array<{ id: string; data: MessageDoc }>,
  currentMessageId: string,
  aiId: string,
  nowMs: number,
  chatAiLastReplyAtMs: number | null
): { aiOnlyStreak: number; hourCount: number; lastReplyAtMs: number | null } {
  const oneHourAgo = nowMs - 60 * 60 * 1000;
  let aiOnlyStreak = 0;
  let countingStreak = true;
  let hourCount = 0;
  let derivedLastReplyMs: number | null = chatAiLastReplyAtMs;

  for (const item of recentNewestFirst) {
    if (item.id === currentMessageId) continue;
    const msg = item.data;
    if (msg.kind !== 'msg' || msg.deletedAt) continue;

    const createdMs = toMillis(msg.createdAt);
    if (msg.aiId) {
      if (countingStreak) {
        aiOnlyStreak += 1;
      }
      if (createdMs >= oneHourAgo) {
        hourCount += 1;
      }
      if (msg.aiId === aiId && (derivedLastReplyMs === null || createdMs > derivedLastReplyMs)) {
        derivedLastReplyMs = createdMs;
      }
    } else {
      countingStreak = false;
    }
  }

  return {
    aiOnlyStreak,
    hourCount,
    lastReplyAtMs: derivedLastReplyMs,
  };
}



/**
 * Loads all Firestore state required to evaluate `evaluateWake` for every AI
 * attached to `chatId` in response to `message`.
 */
export async function loadWakeInputsForMessage(
  chatId: string,
  message: StoredMessageWithId,
  nowMs = Date.now()
): Promise<LoadedWakeCandidate[]> {
  const chatRef = db.collection('chats').doc(chatId);
  const [chatSnap, chatAisSnap, recentMsgsSnap] = await Promise.all([
    chatRef.get(),
    chatRef.collection('ais').get(),
    chatRef
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(Math.max(AI_HISTORY_MESSAGES, AI_LOOP_LIMIT + 10, 30))
      .get(),
  ]);

  if (!chatSnap.exists || chatAisSnap.empty) return [];
  const chat = chatSnap.data() as ChatDoc;

  const senderId = message.senderId;
  const [senderMemberSnap, senderUserSnap, replyToSnap] = await Promise.all([
    senderId ? chatRef.collection('members').doc(senderId).get() : Promise.resolve(null),
    senderId ? db.collection('users').doc(senderId).get() : Promise.resolve(null),
    message.replyTo
      ? chatRef.collection('messages').doc(message.replyTo).get()
      : Promise.resolve(null),
  ]);

  const senderIsMember = Boolean(
    senderId && senderMemberSnap?.exists && chat.memberUids.includes(senderId)
  );
  const senderUser = senderUserSnap?.exists ? (senderUserSnap.data() as UserDoc) : null;
  const senderBanned = Boolean(senderUser && senderUser.status !== 'active');

  const replyToDoc = replyToSnap?.exists ? (replyToSnap.data() as MessageDoc) : null;
  const replyToAiId = replyToDoc?.aiId ?? null;

  const recentNewestFirst = recentMsgsSnap.docs.map((d) => ({
    id: d.id,
    data: d.data() as MessageDoc,
  }));

  const visibleText = extractVisibleMessageText(message);
  const snippet = buildApprovalSnippet(visibleText);

  const candidates: LoadedWakeCandidate[] = [];

  for (const aiEntry of chatAisSnap.docs) {
    const chatAi = aiEntry.data() as ChatAiDoc;
    const aiId = chatAi.aiId || aiEntry.id;

    // Skip permanently removed or declined entries early
    if (chatAi.status === 'removed' || chatAi.status === 'declined') {
      continue;
    }

    const [
      aiSnap,
      aiPubSnap,
      aiPrivSnap,
      ownerUserSnap,
      ownerProfileSnap,
      ownerBlockSnap,
    ] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
      db.collection('users').doc(chatAi.ownerId).get(),
      db.collection('profiles').doc(chatAi.ownerId).get(),
      senderId
        ? db.collection('blocks').doc(chatAi.ownerId).collection('items').doc(senderId).get()
        : Promise.resolve(null),
    ]);

    if (!aiSnap.exists) continue;
    const aiDoc = aiSnap.data() as AiDoc;
    const aiPub = aiPubSnap.exists ? (aiPubSnap.data() as AiPublicDoc) : null;
    const aiPriv = aiPrivSnap.exists ? (aiPrivSnap.data() as AiPrivateDoc) : null;
    const ownerUser = ownerUserSnap.exists ? (ownerUserSnap.data() as UserDoc) : null;
    const ownerProfile = ownerProfileSnap.exists ? (ownerProfileSnap.data() as ProfileDoc) : null;
    const ownerTz = normalizeTimeZone(ownerUser?.tz);

    const provider = aiPriv?.provider ?? aiPub?.provider ?? 'hai';
    const keyId = aiPriv?.keyId ?? null;
    const dailyLimit = typeof aiPriv?.dailyLimit === 'number' ? aiPriv.dailyLimit : 50;

    const canonicalUsageId = buildAiUsageDocId(aiId, nowMs, ownerTz);
    const legacyUsageId = buildLegacyAiUsageDocId(aiId, nowMs, ownerTz);
    const [usageSnap, legacyUsageSnap, keyMetaSnap] = await Promise.all([
      db.collection('ai_usage').doc(canonicalUsageId).get(),
      db.collection('ai_usage').doc(legacyUsageId).get(),
      provider !== 'hai' && keyId
        ? db.collection('key_meta').doc(keyId).get()
        : Promise.resolve(null),
    ]);

    let keyStatus: KeyMetaDoc['status'] | 'missing' = provider === 'hai' ? 'ok' : 'missing';
    let breakerUntilMs: number | null = null;
    if (provider !== 'hai' && keyMetaSnap?.exists) {
      const keyMeta = keyMetaSnap.data() as KeyMetaDoc;
      keyStatus = keyMeta.status;
      breakerUntilMs = typeof keyMeta.breakerUntilMs === 'number' ? keyMeta.breakerUntilMs : null;
    }

    const extractMessages = (snap: FirebaseFirestore.DocumentSnapshot | null | undefined): number => {
      if (!snap?.exists) return 0;
      const d = snap.data() as { messages?: number; replies?: number };
      if (typeof d.messages === 'number') return d.messages;
      if (typeof d.replies === 'number') return d.replies;
      return 0;
    };
    const usedToday = usageSnap.exists
      ? extractMessages(usageSnap)
      : extractMessages(legacyUsageSnap);
    const runtime = aiPriv
      ? computeAiRuntimeStateInTz(aiPriv, { messages: usedToday }, nowMs, ownerTz)
      : null;

    const ownerLastActiveAtMs = ownerUser?.lastActiveAt ? toMillis(ownerUser.lastActiveAt) : null;
    const chatAiLastReplyAtMs = chatAi.lastReplyAt ? toMillis(chatAi.lastReplyAt) : null;
    const pacing = computePacingFromRecentMessages(
      recentNewestFirst,
      message.id,
      aiId,
      nowMs,
      chatAiLastReplyAtMs
    );

    const aiName = chatAi.aiName || aiPub?.name || 'AI';
    const ownerName = ownerProfile?.displayName || 'Owner';

    const input: WakeGateInput = {
      chat: {
        id: chatId,
        kind: chat.kind,
        rules: {
          aiMentionOnly: Boolean(chat.rules?.aiMentionOnly),
          quietHours: chat.rules?.quietHours ?? { on: false, start: '22:00', end: '07:00' },
          aiPerHour: typeof chat.rules?.aiPerHour === 'number' ? chat.rules.aiPerHour : 30,
        },
      },
      message: {
        id: message.id,
        kind: message.kind,
        senderId: message.senderId,
        aiId: message.aiId,
        deleted: Boolean(message.deletedAt),
        text: visibleText,
        mentions: Array.isArray(message.mentions) ? message.mentions : [],
        askAiId: message.ask?.aiId ?? null,
        replyToAiId,
      },
      chatAi: {
        aiId,
        aiName,
        ownerId: chatAi.ownerId,
        status: chatAi.status,
        consents: chatAi.consents ?? {},
        triggerMode: chatAi.triggerMode ?? 'mention',
        keywords: Array.isArray(chatAi.keywords) ? chatAi.keywords : [],
        schedule: chatAi.schedule ?? null,
        approvalPolicy: chatAi.approvalPolicy ?? 'unapproved',
        approvedUids: Array.isArray(chatAi.approvedUids) ? chatAi.approvedUids : [],
        botMode: {
          on: Boolean(chatAi.botMode?.on),
          replyUnaddressed: Boolean(chatAi.botMode?.replyUnaddressed),
        },
      },
      ai: {
        status:
          aiDoc.status !== 'active'
            ? aiDoc.status
            : runtime?.status === 'error'
              ? 'error'
              : runtime?.status === 'limit'
                ? 'limit'
                : 'active',
        provider,
        dailyLimit,
        usedToday,
        keyStatus,
        breakerUntilMs,
        alwaysApprovedUids: Array.isArray(aiPriv?.alwaysApprovedUids)
          ? aiPriv.alwaysApprovedUids
          : [],
      },
      owner: {
        lastActiveAtMs: ownerLastActiveAtMs,
        status: ownerUser?.status ?? 'active',
        banned: Boolean(ownerUser?.banned),
      },
      sender: {
        isMember: senderIsMember,
        banned: senderBanned,
        blockedByOwner: Boolean(ownerBlockSnap?.exists),
      },
      pacing,
    };

    candidates.push({
      aiId,
      aiName,
      ownerId: chatAi.ownerId,
      ownerName,
      snippet,
      input,
    });
  }

  return candidates;
}
