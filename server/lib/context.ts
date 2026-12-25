import { AI_HISTORY_MESSAGES, MEMORY_FACTS_IN_PROMPT, MEMORY_MAX_FACTS } from '../../src/config';
import type {
  AiConsentChoice,
  AiPublicDoc,
  ChatAiDoc,
  ChatDoc,
  MemoryDoc,
  MessageDoc,
  ProfileDoc,
  StoredBlock,
  StoredMessageWithId,
} from '../../src/types';
import { toMillis } from './aiConsent';
import { db } from './firebaseAdmin';
import type { GatewayMessage } from './gateway';
import type { MemorySourceMessage } from './memory';

export interface BuiltAiContext {
  messages: GatewayMessage[];
  memories: string[];
  aiName: string;
  /** Exact eligible messages used for the reply (never hidden, media, deleted, or unconsented). */
  sourceMessages: MemorySourceMessage[];
}

export interface ContextBuildRawData {
  aiId: string;
  aiName: string;
  ownerId: string;
  chatKind: ChatDoc['kind'];
  activeSinceMs: number;
  consents: Record<string, AiConsentChoice>;
  /** Messages in any order; will be filtered, deduped, capped, and sorted oldest -> newest. */
  messages: StoredMessageWithId[];
  triggerMessage: StoredMessageWithId;
  replyToMessage?: StoredMessageWithId | null;
  memories: Array<Pick<MemoryDoc, 'aiId' | 'text' | 'createdAt' | 'updatedAt' | 'deletedAt'>>;
  userDisplayNames: Record<string, string>;
  aiNames: Record<string, string>;
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Converts a single message block into concise readable text for AI context.
 * Strictly returns null for hidden blocks, media (image, file, voice), and games.
 */
export function blockToShortText(block: StoredBlock | null | undefined): string | null {
  if (!block || typeof block !== 'object') return null;

  switch (block.type) {
    case 'text': {
      const cleaned = cleanWhitespace(block.text || '');
      return cleaned || null;
    }

    case 'table': {
      const titlePart = block.title ? `Table "${cleanWhitespace(block.title)}"` : 'Table';
      const headers = Array.isArray(block.headers)
        ? block.headers.map((h) => cleanWhitespace(String(h))).join(' | ')
        : '';
      const rows = Array.isArray(block.rows)
        ? block.rows
            .slice(0, 6)
            .map((r) =>
              Array.isArray(r) ? r.map((c) => cleanWhitespace(String(c))).join(' | ') : ''
            )
            .filter(Boolean)
        : [];
      const moreRows =
        Array.isArray(block.rows) && block.rows.length > 6
          ? ` (+${block.rows.length - 6} more rows)`
          : '';
      const body = [headers, ...rows].filter(Boolean).join('; ');
      return body ? `[${titlePart}: ${body}${moreRows}]` : `[${titlePart}]`;
    }

    case 'tasks': {
      const titlePart = block.title ? `Tasks "${cleanWhitespace(block.title)}"` : 'Tasks';
      const items = Array.isArray(block.items)
        ? block.items
            .slice(0, 10)
            .map((item) => {
              const mark = item.done ? '[x]' : '[ ]';
              const assignee = item.who ? ` (${cleanWhitespace(item.who)})` : '';
              return `${mark} ${cleanWhitespace(item.text)}${assignee}`;
            })
        : [];
      const more =
        Array.isArray(block.items) && block.items.length > 10
          ? ` (+${block.items.length - 10} more)`
          : '';
      return items.length > 0 ? `[${titlePart}: ${items.join('; ')}${more}]` : `[${titlePart}]`;
    }

    case 'vote': {
      const question = cleanWhitespace(block.question || 'Vote');
      const opts = Array.isArray(block.options)
        ? block.options
            .map((o) => `${cleanWhitespace(o.label)} (${Number(o.count) || 0})`)
            .join(', ')
        : '';
      const closedNote = block.closedAt ? ' [closed]' : '';
      return opts ? `[Vote${closedNote}: ${question} — ${opts}]` : `[Vote${closedNote}: ${question}]`;
    }

    case 'decision': {
      const statement = cleanWhitespace(block.text || block.statement || 'Decision');
      const agreed = Number(block.agreedCount) || 0;
      const total = Number(block.of ?? block.totalCount) || 0;
      const status = block.decided ? 'decided' : `${agreed}/${total} agreed`;
      return `[Decision (${status}): ${statement}]`;
    }

    // Explicitly skip hidden blocks, media, and game blocks
    case 'hidden':
    case 'image':
    case 'file':
    case 'game':
    default:
      return null;
  }
}

/**
 * Converts a message's allowed blocks into short text.
 * Returns null if the message has no readable non-hidden, non-media content.
 */
export function summarizeMessageBlocksForContext(blocks: StoredBlock[] | undefined): string | null {
  if (!Array.isArray(blocks) || blocks.length === 0) return null;
  const parts: string[] = [];
  for (const blk of blocks) {
    const rendered = blockToShortText(blk);
    if (rendered) parts.push(rendered);
  }
  const joined = parts.join('\n').trim();
  return joined || null;
}

function isMessageEligibleForAiContext(
  msg: StoredMessageWithId,
  params: {
    aiId: string;
    ownerId: string;
    chatKind: ChatDoc['kind'];
    activeSinceMs: number;
    consents: Record<string, AiConsentChoice>;
  }
): boolean {
  if (msg.kind !== 'msg') return false;
  if (msg.deletedAt != null) return false;

  const createdMs = toMillis(msg.createdAt);
  if (params.activeSinceMs > 0 && createdMs > 0 && createdMs < params.activeSinceMs) {
    return false;
  }

  // This AI's own earlier messages are always eligible after activeSince
  if (msg.aiId && msg.aiId === params.aiId) {
    return true;
  }

  // In a private AI chat, the owner's own messages are always consented
  if (params.chatKind === 'ai' && msg.senderId === params.ownerId) {
    return true;
  }

  // Every human message (and other AI's message attributed to its owner senderId)
  // requires sender consent === 'yes'.
  if (!msg.senderId || params.consents[msg.senderId] !== 'yes') {
    return false;
  }

  return true;
}

/**
 * Pure context builder used by both Firestore `buildContext()` and unit tests.
 */
export function buildContextFromData(data: ContextBuildRawData): BuiltAiContext {
  const eligibilityParams = {
    aiId: data.aiId,
    ownerId: data.ownerId,
    chatKind: data.chatKind,
    activeSinceMs: data.activeSinceMs,
    consents: data.consents,
  };

  // Deduplicate by message id
  const byId = new Map<string, StoredMessageWithId>();
  for (const m of data.messages) {
    if (m && m.id) byId.set(m.id, m);
  }
  if (data.triggerMessage && data.triggerMessage.id) {
    byId.set(data.triggerMessage.id, data.triggerMessage);
  }

  // Filter eligible messages with readable content, sort newest-first, take AI_HISTORY_MESSAGES
  const eligibleWithText: Array<{ msg: StoredMessageWithId; text: string; createdMs: number }> = [];
  for (const msg of byId.values()) {
    if (!isMessageEligibleForAiContext(msg, eligibilityParams)) continue;
    const text = summarizeMessageBlocksForContext(msg.blocks);
    if (!text) continue;
    eligibleWithText.push({ msg, text, createdMs: toMillis(msg.createdAt) });
  }

  eligibleWithText.sort((a, b) => b.createdMs - a.createdMs);
  const selected = eligibleWithText.slice(0, AI_HISTORY_MESSAGES);
  const selectedIds = new Set(selected.map((s) => s.msg.id));

  // Always include the trigger message if eligible and readable
  if (
    data.triggerMessage &&
    !selectedIds.has(data.triggerMessage.id) &&
    isMessageEligibleForAiContext(data.triggerMessage, eligibilityParams)
  ) {
    const triggerText = summarizeMessageBlocksForContext(data.triggerMessage.blocks);
    if (triggerText) {
      selected.push({
        msg: data.triggerMessage,
        text: triggerText,
        createdMs: toMillis(data.triggerMessage.createdAt),
      });
      selectedIds.add(data.triggerMessage.id);
    }
  }

  // Include the message the trigger replies to if it is older (and eligible + readable)
  if (
    data.replyToMessage &&
    !selectedIds.has(data.replyToMessage.id) &&
    isMessageEligibleForAiContext(data.replyToMessage, eligibilityParams)
  ) {
    const replyText = summarizeMessageBlocksForContext(data.replyToMessage.blocks);
    if (replyText) {
      selected.push({
        msg: data.replyToMessage,
        text: replyText,
        createdMs: toMillis(data.replyToMessage.createdAt),
      });
      selectedIds.add(data.replyToMessage.id);
    }
  }

  // Chronological order (oldest -> newest)
  selected.sort((a, b) => a.createdMs - b.createdMs);

  const gatewayMessages: GatewayMessage[] = selected.map(({ msg, text }) => {
    if (msg.aiId && msg.aiId === data.aiId) {
      return {
        role: 'model',
        text,
      };
    }

    if (msg.aiId) {
      const otherAiName = data.aiNames[msg.aiId] || 'Other AI';
      return {
        role: 'user',
        text: `${otherAiName} (AI): ${text}`,
      };
    }

    const displayName = data.userDisplayNames[msg.senderId] || 'Member';
    return {
      role: 'user',
      text: `${displayName}: ${text}`,
    };
  });

  const sourceMessages: MemorySourceMessage[] = selected.map(({ msg, text }) => {
    const isAiMsg = Boolean(msg.aiId);
    const speaker = isAiMsg
      ? msg.aiId === data.aiId
        ? data.aiName
        : `${data.aiNames[msg.aiId!] || 'Other AI'} (AI)`
      : data.userDisplayNames[msg.senderId] || 'Member';
    return {
      id: msg.id,
      senderId: msg.senderId,
      speaker,
      text,
      isAi: isAiMsg,
    };
  });

  // Up to MEMORY_FACTS_IN_PROMPT of the newest non-deleted memories for this chat & AI
  const activeMemories = data.memories
    .filter((m) => m.aiId === data.aiId && m.deletedAt == null && Boolean(m.text?.trim()))
    .sort((a, b) => {
      const bMs = Math.max(toMillis(b.updatedAt), toMillis(b.createdAt));
      const aMs = Math.max(toMillis(a.updatedAt), toMillis(a.createdAt));
      return bMs - aMs;
    })
    .slice(0, MEMORY_FACTS_IN_PROMPT)
    .map((m) => cleanWhitespace(m.text));

  return {
    messages: gatewayMessages,
    memories: activeMemories,
    aiName: data.aiName,
    sourceMessages,
  };
}

/**
 * Loads chat history, optional older replyTo message, speaker display names,
 * and up to MEMORY_FACTS_IN_PROMPT chat memories from Firestore for `aiId`.
 */
export async function buildContext(
  chatId: string,
  aiId: string,
  triggerMessage: StoredMessageWithId
): Promise<BuiltAiContext> {
  const chatRef = db.collection('chats').doc(chatId);

  const [chatSnap, chatAiSnap, aiPubSnap, recentMsgsSnap, memoriesSnap, replyToSnap] =
    await Promise.all([
      chatRef.get(),
      chatRef.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      chatRef
        .collection('messages')
        .orderBy('createdAt', 'desc')
        .limit(Math.max(AI_HISTORY_MESSAGES * 3, 36))
        .get(),
      chatRef
        .collection('memories')
        .where('aiId', '==', aiId)
        .limit(MEMORY_MAX_FACTS * 2)
        .get(),
      triggerMessage.replyTo
        ? chatRef.collection('messages').doc(triggerMessage.replyTo).get()
        : Promise.resolve(null),
    ]);

  const chat = chatSnap.exists ? (chatSnap.data() as ChatDoc) : null;
  const chatAi = chatAiSnap.exists ? (chatAiSnap.data() as ChatAiDoc) : null;
  const aiPub = aiPubSnap.exists ? (aiPubSnap.data() as AiPublicDoc) : null;

  const aiName = chatAi?.aiName || aiPub?.name || 'AI';
  const ownerId = chatAi?.ownerId || aiPub?.ownerId || '';
  const activeSinceMs = chatAi?.activeSince ? toMillis(chatAi.activeSince) : 0;
  const consents: Record<string, AiConsentChoice> = chatAi?.consents ?? {};

  const messages: StoredMessageWithId[] = recentMsgsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as MessageDoc),
  }));

  const replyToMessage: StoredMessageWithId | null =
    replyToSnap && replyToSnap.exists
      ? { id: replyToSnap.id, ...(replyToSnap.data() as MessageDoc) }
      : null;

  // Collect all unique human sender UIDs and other AI IDs to resolve names in one parallel batch
  const uids = new Set<string>();
  const otherAiIds = new Set<string>();
  const allCandidateMsgs = [...messages, triggerMessage];
  if (replyToMessage) allCandidateMsgs.push(replyToMessage);

  for (const m of allCandidateMsgs) {
    if (m.aiId && m.aiId !== aiId) {
      otherAiIds.add(m.aiId);
    } else if (!m.aiId && m.senderId) {
      uids.add(m.senderId);
    }
  }

  const userDisplayNames: Record<string, string> = {};
  const aiNames: Record<string, string> = { [aiId]: aiName };

  await Promise.all([
    ...Array.from(uids).map(async (uid) => {
      const snap = await db.collection('profiles').doc(uid).get();
      if (snap.exists) {
        const prof = snap.data() as ProfileDoc;
        if (prof.displayName?.trim()) {
          userDisplayNames[uid] = prof.displayName.trim();
        }
      }
    }),
    ...Array.from(otherAiIds).map(async (otherId) => {
      const snap = await db.collection('ai_public').doc(otherId).get();
      if (snap.exists) {
        const pub = snap.data() as AiPublicDoc;
        if (pub.name?.trim()) {
          aiNames[otherId] = pub.name.trim();
        }
      }
    }),
  ]);

  const memories = memoriesSnap.docs.map((d) => d.data() as MemoryDoc);

  return buildContextFromData({
    aiId,
    aiName,
    ownerId,
    chatKind: chat?.kind ?? 'group',
    activeSinceMs,
    consents,
    messages,
    triggerMessage,
    replyToMessage,
    memories,
    userDisplayNames,
    aiNames,
  });
}
