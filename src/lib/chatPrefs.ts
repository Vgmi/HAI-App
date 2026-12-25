import { doc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';
import { db as defaultDb } from './firebase';

export interface ClientChatMemberPrefsUpdate {
  lastReadAt?: Timestamp | null;
  muted?: boolean;
  pinned?: boolean;
  favourite?: boolean;
  archived?: boolean;
}

/**
 * Writes ONLY the 5 client-writable preference fields directly to
 * chats/{chatId}/members/{uid} as allowed by Task 4 Firestore security rules.
 */
export async function updateChatMemberPrefs(
  chatId: string,
  uid: string,
  patch: ClientChatMemberPrefsUpdate,
  firestore: Firestore = defaultDb
): Promise<void> {
  const safePatch: Record<string, unknown> = {};
  if ('lastReadAt' in patch) safePatch.lastReadAt = patch.lastReadAt ?? null;
  if (typeof patch.muted === 'boolean') safePatch.muted = patch.muted;
  if (typeof patch.pinned === 'boolean') safePatch.pinned = patch.pinned;
  if (typeof patch.favourite === 'boolean') safePatch.favourite = patch.favourite;
  if (typeof patch.archived === 'boolean') safePatch.archived = patch.archived;

  if (Object.keys(safePatch).length === 0) return;

  const memberRef = doc(firestore, 'chats', chatId, 'members', uid);
  await updateDoc(memberRef, safePatch);
}

export async function markChatReadDirect(
  chatId: string,
  uid: string,
  firestore: Firestore = defaultDb
): Promise<void> {
  await updateChatMemberPrefs(chatId, uid, { lastReadAt: Timestamp.now() }, firestore);
}

/**
 * Bulk preference write used by 'Select chats' mode (pin, mute, archive, favourite).
 */
export async function updateMultipleChatMemberPrefs(
  chatIds: string[],
  uid: string,
  patch: Omit<ClientChatMemberPrefsUpdate, 'lastReadAt'>,
  firestore: Firestore = defaultDb
): Promise<void> {
  await Promise.all(chatIds.map((chatId) => updateChatMemberPrefs(chatId, uid, patch, firestore)));
}
