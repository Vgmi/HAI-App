import {
  collection,
  getCountFromServer,
  limit,
  query,
  Timestamp,
  where,
  type Firestore,
} from 'firebase/firestore';
import { UNREAD_COUNT_CAP, UNREAD_VISIBLE_CHATS_MAX } from '../config';

export interface UnreadCandidate {
  chatId: string;
  lastMessageAtMs: number;
  lastReadAtMs: number | null;
  clearedAtMs?: number | null;
  archived?: boolean;
}

export interface UnreadBadgeResult {
  count: number;
  label?: string;
}

/**
 * Formats an unread message count capped at UNREAD_COUNT_CAP (100 -> '99+').
 */
export function formatUnreadBadge(count: number): UnreadBadgeResult {
  if (!Number.isFinite(count) || count <= 0) {
    return { count: 0, label: undefined };
  }
  if (count >= UNREAD_COUNT_CAP) {
    return { count: UNREAD_COUNT_CAP, label: '99+' };
  }
  const rounded = Math.floor(count);
  return { count: rounded, label: String(rounded) };
}

/**
 * Selects only the chats on screen (at most UNREAD_VISIBLE_CHATS_MAX = 10)
 * where chat.lastMessageAt is strictly later than member.lastReadAt.
 */
export function selectChatsNeedingUnreadQuery(
  visibleChats: UnreadCandidate[],
  maxVisible: number = UNREAD_VISIBLE_CHATS_MAX
): UnreadCandidate[] {
  const result: UnreadCandidate[] = [];
  const bounded = visibleChats.slice(0, maxVisible);
  for (const chat of bounded) {
    const readFloor = Math.max(chat.lastReadAtMs ?? 0, chat.clearedAtMs ?? 0);
    if (chat.lastMessageAtMs > readFloor) {
      result.push(chat);
    }
  }
  return result;
}

/**
 * Filters loaded messages to only those strictly after member.clearedAt (if set).
 */
export function filterMessagesAfterClearedAt<T extends { createdAtMs?: number }>(
  messages: T[],
  clearedAtMs: number | null | undefined
): T[] {
  if (!clearedAtMs || clearedAtMs <= 0) return messages;
  return messages.filter((m) => (m.createdAtMs ?? Number.MAX_SAFE_INTEGER) > clearedAtMs);
}

/**
 * Runs at most one Firestore count() query per qualifying visible chat (up to 10 chats,
 * bounded to 100 messages after lastReadAt) to compute unread counts and '99+' labels.
 */
export async function fetchUnreadCountsForVisibleChats(
  db: Firestore,
  visibleChats: UnreadCandidate[]
): Promise<Record<string, UnreadBadgeResult>> {
  const qualifying = selectChatsNeedingUnreadQuery(visibleChats, UNREAD_VISIBLE_CHATS_MAX);
  const out: Record<string, UnreadBadgeResult> = {};

  for (const chat of visibleChats) {
    out[chat.chatId] = { count: 0 };
  }

  await Promise.all(
    qualifying.map(async (chat) => {
      try {
        const afterMs = Math.max(chat.lastReadAtMs ?? 0, chat.clearedAtMs ?? 0);
        const msgCol = collection(db, 'chats', chat.chatId, 'messages');
        const q =
          afterMs > 0
            ? query(msgCol, where('createdAt', '>', Timestamp.fromMillis(afterMs)), limit(UNREAD_COUNT_CAP))
            : query(msgCol, limit(UNREAD_COUNT_CAP));
        const snap = await getCountFromServer(q);
        out[chat.chatId] = formatUnreadBadge(snap.data().count);
      } catch {
        // Keep safe fallback badge if count query fails or offline
        out[chat.chatId] = { count: 1, label: '1' };
      }
    })
  );

  return out;
}
