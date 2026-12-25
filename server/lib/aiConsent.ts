import { APPROVAL_EXPIRY_HOURS } from '../../src/config';
import type {
  AiConsentChoice,
  ChatAiDoc,
  ChatAiStatus,
  ChatKind,
  ChatMemberRole,
  UserPrivacySettings,
} from '../../src/types';

export const APPROVAL_EXPIRY_MS = APPROVAL_EXPIRY_HOURS * 60 * 60 * 1000;

export function toMillis(ts: unknown): number {
  if (ts == null) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof (ts as { toMillis?: unknown }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in ts && typeof (ts as { seconds?: unknown }).seconds === 'number') {
      const sec = (ts as { seconds: number }).seconds;
      const nano =
        'nanoseconds' in ts && typeof (ts as { nanoseconds?: unknown }).nanoseconds === 'number'
          ? (ts as { nanoseconds: number }).nanoseconds
          : 0;
      return sec * 1000 + Math.floor(nano / 1_000_000);
    }
  }
  return 0;
}

/**
 * Deterministic approval item id for a consent request on (chatId, aiId)
 * stored under approvals/{uid}/items/{id}.
 */
export function buildConsentApprovalId(chatId: string, aiId: string): string {
  return `consent_${chatId}_${aiId}`;
}

/**
 * Normalizes an AI name for case-insensitive uniqueness checks inside a chat.
 */
export function normalizeChatAiName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Returns true if another active or pending AI in the chat already uses the same name.
 */
export function isAiNameTakenInChat(
  candidateName: string,
  candidateAiId: string,
  existingAis: Array<{ aiId: string; aiName?: string; status: ChatAiStatus }>
): boolean {
  const norm = normalizeChatAiName(candidateName);
  if (!norm) return false;
  return existingAis.some(
    (entry) =>
      entry.aiId !== candidateAiId &&
      (entry.status === 'active' || entry.status === 'pending') &&
      normalizeChatAiName(entry.aiName || '') === norm
  );
}

/**
 * Computes initial per-member consent choices when an owner adds an AI to a chat.
 *
 * Rules (Task 12):
 * - The AI owner always starts with 'yes'.
 * - In private chats (DMs), EVERY other human member is always asked ('pending').
 * - In group chats, a member starts with 'yes' if and only if their privacy.aisJoinMyChats
 *   is 'auto_favourites' AND they have favourited their DM with the AI's owner.
 * - Everyone else starts with 'pending'.
 */
export function evaluateInitialConsents(params: {
  chatKind: ChatKind;
  memberUids: string[];
  ownerUid: string;
  memberPreferences: Record<
    string,
    {
      aisJoinMyChats?: UserPrivacySettings['aisJoinMyChats'];
      favouritedOwnerDm?: boolean;
    }
  >;
}): {
  consents: Record<string, AiConsentChoice>;
  pendingUids: string[];
  autoApprovedUids: string[];
  allAgreed: boolean;
} {
  const { chatKind, memberUids, ownerUid, memberPreferences } = params;
  const consents: Record<string, AiConsentChoice> = {};
  const pendingUids: string[] = [];
  const autoApprovedUids: string[] = [];

  for (const uid of memberUids) {
    if (uid === ownerUid) {
      consents[uid] = 'yes';
      continue;
    }

    if (chatKind === 'dm') {
      consents[uid] = 'pending';
      pendingUids.push(uid);
      continue;
    }

    const pref = memberPreferences[uid];
    if (pref?.aisJoinMyChats === 'auto_favourites' && pref.favouritedOwnerDm === true) {
      consents[uid] = 'yes';
      autoApprovedUids.push(uid);
    } else {
      consents[uid] = 'pending';
      pendingUids.push(uid);
    }
  }

  return {
    consents,
    pendingUids,
    autoApprovedUids,
    allAgreed: pendingUids.length === 0,
  };
}

/**
 * Checks whether every current human member in memberUids has answered 'yes'.
 */
export function haveAllMembersConsented(
  memberUids: string[],
  consents: Record<string, AiConsentChoice>
): boolean {
  if (memberUids.length === 0) return false;
  return memberUids.every((uid) => consents[uid] === 'yes');
}

/**
 * Computes exact chats.hasAI flag: true iff at least one AI membership has status === 'active'.
 */
export function computeChatHasAI(ais: Array<{ status: ChatAiStatus }>): boolean {
  return ais.some((a) => a.status === 'active');
}

/**
 * Computes exact chats.hasPendingAI flag: true iff at least one AI membership has status === 'pending'
 * OR an active AI has at least one member with consent === 'pending' (e.g. a newly joined member).
 */
export function computeChatHasPendingAI(
  ais: Array<{ status: ChatAiStatus; consents?: Record<string, AiConsentChoice> }>
): boolean {
  return ais.some(
    (a) =>
      a.status === 'pending' ||
      (a.status === 'active' &&
        Boolean(a.consents && Object.values(a.consents).some((v) => v === 'pending')))
  );
}

/**
 * Authorization check for removing an AI from a chat:
 * allowed for the AI's owner, OR a chat admin/owner.
 */
export function canRemoveAiFromChat(params: {
  actorUid: string;
  actorRole: ChatMemberRole | null;
  aiOwnerUid: string;
}): boolean {
  if (params.actorUid === params.aiOwnerUid) return true;
  return params.actorRole === 'owner' || params.actorRole === 'admin';
}

/**
 * Privacy boundary helper (used by Task 13+ AI context builders):
 * An AI may read a message ONLY when:
 * 1. The AI's membership status in the chat is 'active'.
 * 2. activeSince is set and the message was created at or after activeSince (never earlier history).
 * 3. For human messages, the sender's consent in chatAi.consents is strictly 'yes'.
 *    (Hidden blocks are always stripped separately and never sent to any AI.)
 */
export function canAiReadMessage(
  chatAi: Pick<ChatAiDoc, 'status' | 'consents' | 'activeSince'>,
  message: { senderId: string | null; aiId?: string | null; createdAt: unknown }
): boolean {
  if (chatAi.status !== 'active') return false;
  const activeSinceMs = toMillis(chatAi.activeSince);
  if (activeSinceMs <= 0) return false;
  const msgCreatedMs = toMillis(message.createdAt);
  if (msgCreatedMs <= 0 || msgCreatedMs < activeSinceMs) return false;

  // AI-to-AI or system messages are not gated by human sender withdrawal
  if (message.aiId || !message.senderId) return true;

  return chatAi.consents?.[message.senderId] === 'yes';
}

export function formatPendingAddSystemMessage(
  ownerName: string,
  aiName: string,
  pendingCount: number
): string {
  const noun = pendingCount === 1 ? 'member' : 'members';
  return `${ownerName} added ${aiName} · waiting for ${pendingCount} more ${noun} to agree`;
}

export function formatActiveJoinSystemMessage(aiName: string): string {
  return `Everyone agreed · ${aiName} is joining`;
}

export function formatDeclinedJoinSystemMessage(aiName: string): string {
  return `${aiName} won't join`;
}

export function formatExpiredJoinSystemMessage(aiName: string): string {
  return `Consent request for ${aiName} expired · ${aiName} won't join`;
}

export function formatWithdrawSystemMessage(memberName: string, aiName: string): string {
  return `${memberName} withdrew consent for ${aiName} · ${aiName} will no longer read or answer their messages`;
}
