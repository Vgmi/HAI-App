import type { PrivacyAudience } from '../../src/types';
import { db } from './firebaseAdmin';

export const CONTACTS_CHAT_QUERY_LIMIT = 200;

export interface ContactsQueryStore {
  getMemberChats(uid: string, maxDocs: number): Promise<Array<{ memberUids?: unknown }>>;
}

const firestoreContactsStore: ContactsQueryStore = {
  async getMemberChats(uid: string, maxDocs: number) {
    const snap = await db
      .collection('chats')
      .where('memberUids', 'array-contains', uid)
      .limit(maxDocs)
      .get();
    return snap.docs.map((doc) => doc.data() as { memberUids?: unknown });
  },
};

/**
 * Returns true when users `a` and `b` share at least one chat.
 * Queries at most 200 of `a`'s chats in Firestore. Never reads any phone book.
 */
export async function isContact(
  a: string,
  b: string,
  store: ContactsQueryStore = firestoreContactsStore
): Promise<boolean> {
  const uidA = a.trim();
  const uidB = b.trim();
  if (!uidA || !uidB || uidA === uidB) return false;

  const chats = await store.getMemberChats(uidA, CONTACTS_CHAT_QUERY_LIMIT);
  for (const chat of chats) {
    if (Array.isArray(chat.memberUids) && chat.memberUids.includes(uidB)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates a privacy audience rule, calling isContact ONLY when the setting is 'contacts'.
 */
export async function allowsByPrivacySetting(
  setting: PrivacyAudience,
  ownerUid: string,
  viewerUid: string,
  contactCheck: (a: string, b: string) => Promise<boolean> = isContact
): Promise<boolean> {
  if (ownerUid === viewerUid) return true;
  if (setting === 'everyone') return true;
  if (setting === 'nobody') return false;
  return contactCheck(ownerUid, viewerUid);
}
