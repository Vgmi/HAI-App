import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type { DeviceItemDoc, DeviceListItem, FirestoreTimestamp } from '../types';
import { db as defaultDb } from './firebase';

export interface LiveTypingRecord {
  uid: string;
  atMs: number;
}

function toTimestampMs(value: FirestoreTimestamp | null | undefined): number | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof value === 'object') {
    if ('toMillis' in value && typeof value.toMillis === 'function') {
      return value.toMillis();
    }
    if ('seconds' in value && typeof value.seconds === 'number') {
      return value.seconds * 1000;
    }
  }
  return null;
}

/**
 * Writes ONLY `{ at: serverTimestamp() }` to chats/{chatId}/typing/{uid},
 * matching the single Task 18 Firestore security rule for typing indicators.
 */
export async function writeChatTypingDirect(
  chatId: string,
  uid: string,
  firestore: Firestore = defaultDb
): Promise<void> {
  const ref = doc(firestore, 'chats', chatId, 'typing', uid);
  await setDoc(ref, { at: serverTimestamp() });
}

/**
 * Subscribes to chats/{chatId}/typing (bounded to 20 docs).
 */
export function subscribeChatTyping(
  chatId: string,
  onUpdate: (records: LiveTypingRecord[]) => void,
  firestore: Firestore = defaultDb
): Unsubscribe {
  const q = query(collection(firestore, 'chats', chatId, 'typing'), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const records: LiveTypingRecord[] = [];
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as { at?: FirestoreTimestamp };
        const atMs = toTimestampMs(data?.at);
        if (atMs !== null) {
          records.push({ uid: docSnap.id, atMs });
        }
      }
      onUpdate(records);
    },
    () => {
      onUpdate([]);
    }
  );
}

/**
 * Subscribes to devices/{uid}/items (bounded to 20 docs) for Settings > Account > Devices.
 */
export function subscribeUserDevices(
  uid: string,
  currentDeviceId: string,
  onUpdate: (devices: DeviceListItem[]) => void,
  firestore: Firestore = defaultDb
): Unsubscribe {
  const q = query(collection(firestore, 'devices', uid, 'items'), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const items: DeviceListItem[] = snap.docs
        .map((docSnap) => {
          const data = docSnap.data() as Partial<DeviceItemDoc>;
          const ms = toTimestampMs(data.lastActiveAt);
          return {
            id: docSnap.id,
            label: typeof data.label === 'string' && data.label.trim() ? data.label : 'Web browser',
            platform:
              typeof data.platform === 'string' && data.platform.trim() ? data.platform : 'Web',
            lastActiveAt: ms !== null ? new Date(ms).toISOString() : null,
            isCurrent: docSnap.id === currentDeviceId,
          };
        })
        .sort((a, b) => {
          if (a.isCurrent && !b.isCurrent) return -1;
          if (!a.isCurrent && b.isCurrent) return 1;
          const aMs = a.lastActiveAt ? Date.parse(a.lastActiveAt) : 0;
          const bMs = b.lastActiveAt ? Date.parse(b.lastActiveAt) : 0;
          return bMs - aMs;
        });
      onUpdate(items);
    },
    () => {
      onUpdate([]);
    }
  );
}
