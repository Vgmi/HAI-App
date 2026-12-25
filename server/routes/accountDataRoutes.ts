import { randomBytes } from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  DELETE_BATCH_DOCS,
  DELETE_CHATS_PER_STEP,
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
  EXPORT_MAX_MESSAGES,
  EXPORTS_PER_DAY,
} from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  BlockItemDoc,
  CancelDeleteAccountResponse,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  DeleteAccountResponse,
  ExportChatMessageItem,
  ExportChatResponse,
  ExportMemoryFactItem,
  ExportProfileBlockItem,
  ExportProfilePersonalityItem,
  ExportProfileResponse,
  FirestoreTimestamp,
  MediaDoc,
  MemoryDoc,
  MessageDoc,
  PersonalityDoc,
  ProfileDoc,
  UserDeletionProgress,
  UserDoc,
} from '../../src/types';
import { computeChatHasAI, computeChatHasPendingAI } from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import {
  buildDeletionStepAuditEntry,
  buildExportChatMessage,
  buildExportQuotaDocId,
  buildMessageTombstonePatch,
  chooseNextChatOwner,
  computeDeletionDateMs,
  parseDeleteAccountInput,
  sanitizeAiForExport,
  stripHiddenBlocksFromMessage,
  timestampToMsOrNull,
  toIsoOrNull,
  type HiddenTextLookupEntry,
  type OwnershipCandidate,
} from '../lib/dataExportDeletion';
import { AppError } from '../lib/errors';
import { adminApp, adminAuth, db } from '../lib/firebaseAdmin';
import { DEFAULT_NOTIFICATION_SETTINGS, DEFAULT_PRIVACY_SETTINGS } from '../lib/profileValidation';
import { getEnvStorageClient } from '../lib/s3Storage';
import { nextMidnightInTzMs, normalizeTimeZone } from '../lib/usageLimits';

function makeAuditId(): string {
  return `alog_${randomBytes(8).toString('hex')}`;
}

export interface AccountDataStore {
  exportProfile(params: { uid: string; nowMs: number }): Promise<ExportProfileResponse>;
  exportChat(params: {
    uid: string;
    chatId: string;
    after?: string | null;
    nowMs: number;
  }): Promise<ExportChatResponse>;
  requestAccountDeletion(params: {
    uid: string;
    alsoDeleteMessages: boolean;
    nowMs: number;
  }): Promise<DeleteAccountResponse>;
  cancelAccountDeletion(params: {
    uid: string;
    nowMs: number;
  }): Promise<CancelDeleteAccountResponse>;
}

async function consumeDailyExportQuota(
  uid: string,
  nowMs: number,
  tz: string
): Promise<{ used: number; limit: number }> {
  const quotaDocId = buildExportQuotaDocId(uid, nowMs, tz);
  const quotaRef = db.collection('rate_limits').doc(quotaDocId);
  const resetMs = nextMidnightInTzMs(nowMs, tz);
  const expiresAt = Timestamp.fromMillis(resetMs + 60 * 60 * 1000);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(quotaRef);
    const currentCount = snap.exists ? Number((snap.data() as { count?: unknown }).count ?? 0) : 0;
    if (currentCount >= EXPORTS_PER_DAY) {
      throw new AppError(
        'rate_limited',
        `You can export your data up to ${EXPORTS_PER_DAY} times per day. Try again tomorrow.`,
        429
      );
    }
    const nextCount = currentCount + 1;
    tx.set(
      quotaRef,
      {
        uid,
        kind: 'export',
        count: nextCount,
        updatedAt: Timestamp.fromMillis(nowMs),
        expiresAt,
      },
      { merge: true }
    );
    return { used: nextCount, limit: EXPORTS_PER_DAY };
  });
}

async function deleteCollectionInBatches(
  colRef: FirebaseFirestore.CollectionReference,
  deadlineMs: number,
  nowFn: () => number
): Promise<{ deleted: number; finished: boolean }> {
  let deleted = 0;
  while (nowFn() < deadlineMs) {
    const snap = await colRef.limit(DELETE_BATCH_DOCS).get();
    if (snap.empty) {
      return { deleted, finished: true };
    }
    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
      deleted += 1;
    }
    await batch.commit();
    if (snap.docs.length < DELETE_BATCH_DOCS) {
      return { deleted, finished: true };
    }
  }
  return { deleted, finished: false };
}

async function deleteQueryInBatches(
  queryRef: FirebaseFirestore.Query,
  deadlineMs: number,
  nowFn: () => number
): Promise<{ deleted: number; finished: boolean }> {
  let deleted = 0;
  while (nowFn() < deadlineMs) {
    const snap = await queryRef.limit(DELETE_BATCH_DOCS).get();
    if (snap.empty) {
      return { deleted, finished: true };
    }
    const batch = db.batch();
    for (const d of snap.docs) {
      batch.delete(d.ref);
      deleted += 1;
    }
    await batch.commit();
    if (snap.docs.length < DELETE_BATCH_DOCS) {
      return { deleted, finished: true };
    }
  }
  return { deleted, finished: false };
}

async function deleteUserMediaInBatches(
  uid: string,
  deadlineMs: number,
  nowFn: () => number
): Promise<{ deleted: number; finished: boolean }> {
  const storageClient = getEnvStorageClient();
  let deleted = 0;

  while (nowFn() < deadlineMs) {
    const snap = await db
      .collection('media')
      .where('ownerId', '==', uid)
      .limit(DELETE_BATCH_DOCS)
      .get();

    if (snap.empty) {
      return { deleted, finished: true };
    }

    const batch = db.batch();
    for (const d of snap.docs) {
      const media = d.data() as Partial<MediaDoc>;
      if (storageClient && typeof media.objectKey === 'string' && media.objectKey) {
        await storageClient.deleteObject({ key: media.objectKey }).catch(() => {});
      }
      batch.delete(d.ref);
      deleted += 1;
    }
    await batch.commit();

    if (snap.docs.length < DELETE_BATCH_DOCS) {
      return { deleted, finished: true };
    }
  }

  return { deleted, finished: false };
}

async function deleteUserStorageObjectsBestEffort(uid: string): Promise<number> {
  try {
    // Fallback cleanup if a Firebase default storage bucket is also configured
    const storageModule = await import('firebase-admin/storage');
    const storage = storageModule.getStorage(adminApp);
    const bucket = storage.bucket();
    if (!bucket || !bucket.name) return 0;
    let deleted = 0;
    for (const prefix of [`avatars/${uid}`, `users/${uid}/`, `media/${uid}/`]) {
      try {
        const [files] = await bucket.getFiles({ prefix, maxResults: DELETE_BATCH_DOCS });
        for (const file of files) {
          await file.delete().catch(() => {});
          deleted += 1;
        }
      } catch {
        // Bucket may not exist yet
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}

async function writeDeletionAudit(params: {
  uid: string;
  step: 1 | 2 | 3 | 4 | 5;
  nowMs: number;
  summary: Record<string, number | boolean>;
}): Promise<void> {
  const nowTs = Timestamp.fromMillis(params.nowMs) as unknown as FirestoreTimestamp;
  const entry = buildDeletionStepAuditEntry({
    uid: params.uid,
    step: params.step,
    nowTs,
    summary: params.summary,
  });
  await db.collection('audit_log').doc(makeAuditId()).set(entry);
}

/**
 * Task 23 Tick Hook (e): Executes idempotent, step-by-step account deletion for one due user.
 * Progress is stored in users/{uid}.deletion { step, cursor, alsoDeleteMessages }.
 * Returns { completed: true } once Step 5 finishes, or { completed: false } if paused for the next tick.
 */
export async function runAccountDeletionStepForUser(params: {
  uid: string;
  nowMs: number;
  deadlineMs: number;
  nowFn?: () => number;
}): Promise<{ completed: boolean; lastStep: number }> {
  const { uid, nowMs, deadlineMs } = params;
  const nowFn = params.nowFn ?? (() => Date.now());
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    return { completed: true, lastStep: 5 };
  }

  const userData = userSnap.data() as UserDoc & { deletionChatIds?: string[] };
  if (userData.status === 'deleted') {
    return { completed: true, lastStep: 5 };
  }
  if (userData.status !== 'pending_deletion') {
    return { completed: false, lastStep: 0 };
  }
  const deleteAtMs = timestampToMsOrNull(userData.deleteAt);
  if (deleteAtMs === null || deleteAtMs > nowMs) {
    return { completed: false, lastStep: 0 };
  }

  const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
  const alsoDeleteMessages = Boolean(
    userData.deletion?.alsoDeleteMessages ?? userData.alsoDeleteMessages ?? false
  );
  let state: UserDeletionProgress = userData.deletion ?? {
    step: 1,
    cursor: null,
    alsoDeleteMessages,
    startedAt: nowTs,
    updatedAt: nowTs,
  };
  const trackedChatIds = new Set<string>(
    Array.isArray(userData.deletionChatIds) ? userData.deletionChatIds : []
  );

  const saveProgress = async (next: UserDeletionProgress) => {
    state = { ...next, updatedAt: Timestamp.fromMillis(nowFn()) as unknown as FirestoreTimestamp };
    await userRef.set(
      {
        deletion: state,
        deletionChatIds: Array.from(trackedChatIds).slice(0, 500),
      },
      { merge: true }
    );
  };

  // STEP 1: For every chat owned by uid, hand ownership to oldest admin, else oldest human member;
  // if nobody remains, delete the chat in batches of 20 documents.
  if (state.step === 1) {
    let handedOff = 0;
    let deletedChats = 0;
    let deletedDocs = 0;

    const chatsSnap = await db
      .collection('chats')
      .where('memberUids', 'array-contains', uid)
      .limit(200)
      .get();

    for (const chatSnap of chatsSnap.docs) {
      trackedChatIds.add(chatSnap.id);
    }

    for (const chatSnap of chatsSnap.docs) {
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 1, cursor: chatSnap.id });
        return { completed: false, lastStep: 1 };
      }

      const chat = chatSnap.data() as ChatDoc;
      const myMemberRef = chatSnap.ref.collection('members').doc(uid);
      const myMemberSnap = await myMemberRef.get();
      const myRole = myMemberSnap.exists
        ? (myMemberSnap.data() as ChatMemberDoc).role
        : chat.createdBy === uid
          ? 'owner'
          : 'member';

      const isOwner = myRole === 'owner' || chat.createdBy === uid || chat.kind === 'ai';
      if (!isOwner) continue;

      const membersSnap = await chatSnap.ref.collection('members').limit(100).get();
      const candidates: OwnershipCandidate[] = [];
      for (const mDoc of membersSnap.docs) {
        const mData = mDoc.data() as ChatMemberDoc;
        candidates.push({
          uid: mDoc.id,
          role: mData.role ?? 'member',
          joinedAtMs: timestampToMsOrNull(mData.joinedAt) ?? 0,
        });
      }

      // Also check memberUids fallback if any member lacked a members subdoc
      for (const mUid of chat.memberUids || []) {
        if (!candidates.some((c) => c.uid === mUid)) {
          candidates.push({ uid: mUid, role: 'member', joinedAtMs: Number.MAX_SAFE_INTEGER });
        }
      }

      const nextOwner = chat.kind === 'ai' ? null : chooseNextChatOwner(candidates, uid);

      if (nextOwner) {
        const nextMemberUids = (chat.memberUids || []).filter((id) => id !== uid);
        const batch = db.batch();
        batch.set(
          chatSnap.ref.collection('members').doc(nextOwner.uid),
          { role: 'owner' },
          { merge: true }
        );
        batch.update(chatSnap.ref, {
          createdBy: nextOwner.uid,
          memberUids: nextMemberUids,
          memberCount: nextMemberUids.length,
        });
        batch.delete(myMemberRef);
        await batch.commit();

        await deleteCollectionInBatches(myMemberRef.collection('hidden'), deadlineMs, nowFn);
        handedOff += 1;
      } else {
        // Nobody remains -> delete the entire chat and its subcollections in batches of 20 docs
        const subcollections = [
          'messages',
          'members',
          'ais',
          'memories',
          'reminders',
          'summaries',
          'games',
          'fights',
          'fight_scores',
          'typing',
        ];
        let allFinished = true;
        for (const sub of subcollections) {
          const res = await deleteCollectionInBatches(
            chatSnap.ref.collection(sub),
            deadlineMs,
            nowFn
          );
          deletedDocs += res.deleted;
          if (!res.finished) {
            allFinished = false;
            break;
          }
        }
        if (!allFinished) {
          await saveProgress({ ...state, step: 1, cursor: chatSnap.id });
          return { completed: false, lastStep: 1 };
        }
        await chatSnap.ref.delete();
        trackedChatIds.delete(chatSnap.id);
        deletedChats += 1;
      }
    }

    await writeDeletionAudit({
      uid,
      step: 1,
      nowMs: nowFn(),
      summary: { handedOff, deletedChats, deletedDocs },
    });
    await saveProgress({ ...state, step: 2, cursor: null });
    if (nowFn() >= deadlineMs) return { completed: false, lastStep: 1 };
  }

  // STEP 2: Remove uid from remaining chats' member lists and delete memberships, consents, prefs, unread
  if (state.step === 2) {
    let removedChats = 0;
    let updatedConsents = 0;

    const chatsSnap = await db
      .collection('chats')
      .where('memberUids', 'array-contains', uid)
      .limit(200)
      .get();

    for (const chatSnap of chatsSnap.docs) {
      trackedChatIds.add(chatSnap.id);
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 2, cursor: chatSnap.id });
        return { completed: false, lastStep: 2 };
      }

      const chat = chatSnap.data() as ChatDoc;
      const myMemberRef = chatSnap.ref.collection('members').doc(uid);

      // Delete member's hidden-for-me subcollection first
      await deleteCollectionInBatches(myMemberRef.collection('hidden'), deadlineMs, nowFn);

      // Update consents & remove uid from memberUids
      const aisSnap = await chatSnap.ref.collection('ais').limit(50).get();
      const batch = db.batch();
      const nextMemberUids = (chat.memberUids || []).filter((id) => id !== uid);

      const updatedAis: ChatAiDoc[] = [];
      for (const aiDocSnap of aisSnap.docs) {
        const chatAi = aiDocSnap.data() as ChatAiDoc;
        const nextConsents = { ...(chatAi.consents || {}) };
        let aiChanged = false;
        if (uid in nextConsents) {
          delete nextConsents[uid];
          aiChanged = true;
        }
        let nextStatus = chatAi.status;
        if (chatAi.ownerId === uid && (chatAi.status === 'active' || chatAi.status === 'pending')) {
          nextStatus = 'removed';
          aiChanged = true;
        }
        if (aiChanged) {
          batch.update(aiDocSnap.ref, {
            consents: nextConsents,
            status: nextStatus,
          });
          updatedConsents += 1;
        }
        updatedAis.push({ ...chatAi, consents: nextConsents, status: nextStatus });
      }

      batch.update(chatSnap.ref, {
        memberUids: nextMemberUids,
        memberCount: nextMemberUids.length,
        hasAI: computeChatHasAI(updatedAis),
        hasPendingAI: computeChatHasPendingAI(updatedAis),
      });
      batch.delete(myMemberRef);
      batch.delete(chatSnap.ref.collection('typing').doc(uid));
      await batch.commit();
      removedChats += 1;
    }

    // Delete any standalone unread/preferences subdocs under users/{uid}
    await deleteCollectionInBatches(userRef.collection('unread'), deadlineMs, nowFn);
    await deleteCollectionInBatches(userRef.collection('preferences'), deadlineMs, nowFn);

    await writeDeletionAudit({
      uid,
      step: 2,
      nowMs: nowFn(),
      summary: { removedChats, updatedConsents },
    });
    await saveProgress({ ...state, step: 3, cursor: null });
    if (nowFn() >= deadlineMs) return { completed: false, lastStep: 2 };
  }

  // STEP 3: Delete AIs, personalities, provider_keys, key_meta, ai_private, ai_usage,
  // memories owned by uid, marketplace listings (installed copies keep working), and storage objects
  if (state.step === 3) {
    let deletedAis = 0;
    let deletedKeys = 0;
    let deletedPersonalities = 0;
    let deletedUsage = 0;
    let deletedMemories = 0;
    let deletedListings = 0;

    // Delete user's AIs + ai_public + ai_private + ai_usage
    const aisSnap = await db.collection('ais').where('ownerId', '==', uid).limit(100).get();
    const ownedAiIds = new Set(aisSnap.docs.map((d) => d.id));
    for (let i = 0; i < aisSnap.docs.length; i += DELETE_BATCH_DOCS) {
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 3, cursor: `ai:${i}` });
        return { completed: false, lastStep: 3 };
      }
      const slice = aisSnap.docs.slice(i, i + DELETE_BATCH_DOCS);
      const batch = db.batch();
      for (const aiSnap of slice) {
        batch.delete(aiSnap.ref);
        batch.delete(db.collection('ai_public').doc(aiSnap.id));
        batch.delete(db.collection('ai_private').doc(aiSnap.id));
        deletedAis += 1;
      }
      await batch.commit();
    }

    // Delete ai_usage docs owned by uid
    const usageRes = await deleteQueryInBatches(
      db.collection('ai_usage').where('ownerId', '==', uid),
      deadlineMs,
      nowFn
    );
    deletedUsage += usageRes.deleted;
    if (!usageRes.finished) {
      await saveProgress({ ...state, step: 3, cursor: 'ai_usage' });
      return { completed: false, lastStep: 3 };
    }

    // Delete provider_keys and key_meta
    const pkRes = await deleteQueryInBatches(
      db.collection('provider_keys').where('ownerId', '==', uid),
      deadlineMs,
      nowFn
    );
    const kmRes = await deleteQueryInBatches(
      db.collection('key_meta').where('ownerId', '==', uid),
      deadlineMs,
      nowFn
    );
    deletedKeys += pkRes.deleted + kmRes.deleted;
    if (!pkRes.finished || !kmRes.finished) {
      await saveProgress({ ...state, step: 3, cursor: 'keys' });
      return { completed: false, lastStep: 3 };
    }

    // Delete personalities owned by uid
    const persRes = await deleteQueryInBatches(
      db.collection('personalities').where('ownerId', '==', uid),
      deadlineMs,
      nowFn
    );
    deletedPersonalities += persRes.deleted;
    if (!persRes.finished) {
      await saveProgress({ ...state, step: 3, cursor: 'personalities' });
      return { completed: false, lastStep: 3 };
    }

    // Delete memories owned by uid's AIs or sourced from uid inside tracked chats
    for (const chatId of trackedChatIds) {
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 3, cursor: `mem:${chatId}` });
        return { completed: false, lastStep: 3 };
      }
      const chatMemSnap = await db
        .collection('chats')
        .doc(chatId)
        .collection('memories')
        .limit(200)
        .get();
      const toDelete = chatMemSnap.docs.filter((mDoc) => {
        const m = mDoc.data() as MemoryDoc;
        return ownedAiIds.has(m.aiId) || m.sourceUid === uid;
      });
      for (let i = 0; i < toDelete.length; i += DELETE_BATCH_DOCS) {
        const batch = db.batch();
        for (const d of toDelete.slice(i, i + DELETE_BATCH_DOCS)) {
          batch.delete(d.ref);
          deletedMemories += 1;
        }
        await batch.commit();
      }
    }

    // Delete marketplace listings created by uid (+ marketplace_private versions); installed copies keep working
    const listingsSnap = await db
      .collection('marketplace')
      .where('creatorUid', '==', uid)
      .limit(50)
      .get();
    for (const lDoc of listingsSnap.docs) {
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 3, cursor: `listing:${lDoc.id}` });
        return { completed: false, lastStep: 3 };
      }
      await deleteCollectionInBatches(
        db.collection('marketplace_private').doc(lDoc.id).collection('versions'),
        deadlineMs,
        nowFn
      );
      await db.collection('marketplace_private').doc(lDoc.id).delete().catch(() => {});
      await lDoc.ref.delete();
      deletedListings += 1;
    }

    // Delete approvals queue for uid
    await deleteCollectionInBatches(
      db.collection('approvals').doc(uid).collection('items'),
      deadlineMs,
      nowFn
    );

    // Task 24: delete user's uploaded media records and private S3 storage objects
    const mediaRes = await deleteUserMediaInBatches(uid, deadlineMs, nowFn);
    if (!mediaRes.finished) {
      await saveProgress({ ...state, step: 3, cursor: 'media' });
      return { completed: false, lastStep: 3 };
    }
    const deletedFallbackStorage = await deleteUserStorageObjectsBestEffort(uid);
    const deletedStorageObjects = mediaRes.deleted + deletedFallbackStorage;

    await writeDeletionAudit({
      uid,
      step: 3,
      nowMs: nowFn(),
      summary: {
        deletedAis,
        deletedKeys,
        deletedPersonalities,
        deletedUsage,
        deletedMemories,
        deletedListings,
        deletedStorageObjects,
      },
    });
    await saveProgress({ ...state, step: 4, cursor: null });
    if (nowFn() >= deadlineMs) return { completed: false, lastStep: 3 };
  }

  // STEP 4: At most DELETE_CHATS_PER_STEP chats per step, one chat at a time (no collection-group query).
  // Delete user's hidden-text blocks in every case; if alsoDeleteMessages, replace messages with 'Message deleted' tombstone.
  if (state.step === 4) {
    const chatList = Array.from(trackedChatIds).sort();
    const startIdx = state.cursor ? Math.max(0, chatList.indexOf(state.cursor)) : 0;
    const batchChats = chatList.slice(startIdx, startIdx + DELETE_CHATS_PER_STEP);

    let chatsProcessed = 0;
    let tombstonedMessages = 0;
    let deletedHiddenTexts = 0;

    for (const chatId of batchChats) {
      if (nowFn() >= deadlineMs) {
        await saveProgress({ ...state, step: 4, cursor: chatId });
        return { completed: false, lastStep: 4 };
      }

      const msgsSnap = await db
        .collection('chats')
        .doc(chatId)
        .collection('messages')
        .where('senderId', '==', uid)
        .limit(200)
        .get();

      for (let i = 0; i < msgsSnap.docs.length; i += DELETE_BATCH_DOCS) {
        const slice = msgsSnap.docs.slice(i, i + DELETE_BATCH_DOCS);
        const batch = db.batch();
        let batchHasWrites = false;

        for (const mDoc of slice) {
          const msg = mDoc.data() as MessageDoc;
          const hiddenResult = stripHiddenBlocksFromMessage(msg.blocks);

          for (const hid of hiddenResult.removedHiddenIds) {
            batch.delete(db.collection('hidden_texts').doc(hid));
            deletedHiddenTexts += 1;
            batchHasWrites = true;
          }

          if (alsoDeleteMessages && !msg.deletedAt && !msg.aiId) {
            batch.update(mDoc.ref, buildMessageTombstonePatch(nowTs));
            tombstonedMessages += 1;
            batchHasWrites = true;
          } else if (hiddenResult.changed) {
            batch.update(mDoc.ref, { blocks: hiddenResult.nextBlocks });
            batchHasWrites = true;
          }
        }

        if (batchHasWrites) {
          await batch.commit();
        }
      }

      chatsProcessed += 1;
    }

    // Also delete any remaining hidden_texts authored by uid
    const htRes = await deleteQueryInBatches(
      db.collection('hidden_texts').where('authorUid', '==', uid),
      deadlineMs,
      nowFn
    );
    deletedHiddenTexts += htRes.deleted;

    const nextIdx = startIdx + batchChats.length;
    const moreChatsRemain = nextIdx < chatList.length;

    await writeDeletionAudit({
      uid,
      step: 4,
      nowMs: nowFn(),
      summary: {
        chatsProcessed,
        tombstonedMessages,
        deletedHiddenTexts,
        alsoDeleteMessages,
        moreChatsRemain,
      },
    });

    if (moreChatsRemain) {
      await saveProgress({ ...state, step: 4, cursor: chatList[nextIdx] });
      return { completed: false, lastStep: 4 };
    }

    await saveProgress({ ...state, step: 5, cursor: null });
    if (nowFn() >= deadlineMs) return { completed: false, lastStep: 4 };
  }

  // STEP 5: Delete devices, blocks, notices, rate-limit docs & stats, anonymize profile & free username,
  // clear personal fields on users/{uid}, then delete Firebase Auth sign-in record.
  if (state.step === 5) {
    const devRes = await deleteCollectionInBatches(
      db.collection('devices').doc(uid).collection('items'),
      deadlineMs,
      nowFn
    );
    const blkRes = await deleteCollectionInBatches(
      db.collection('blocks').doc(uid).collection('items'),
      deadlineMs,
      nowFn
    );
    const ntcRes = await deleteCollectionInBatches(
      db.collection('notices').doc(uid).collection('items'),
      deadlineMs,
      nowFn
    );
    const rlRes = await deleteQueryInBatches(
      db.collection('rate_limits').where('uid', '==', uid),
      deadlineMs,
      nowFn
    );
    const statsRes = await deleteQueryInBatches(
      db.collection('platform_usage').where('uid', '==', uid),
      deadlineMs,
      nowFn
    );

    if (!devRes.finished || !blkRes.finished || !ntcRes.finished || !rlRes.finished || !statsRes.finished) {
      await saveProgress({ ...state, step: 5, cursor: 'cleanup' });
      return { completed: false, lastStep: 5 };
    }

    // Free username and anonymize profile ('Deleted account')
    const profileRef = db.collection('profiles').doc(uid);
    const profileSnap = await profileRef.get();
    const existingUsername = profileSnap.exists
      ? ((profileSnap.data() as ProfileDoc).username || '').trim().toLowerCase()
      : '';

    const finalBatch = db.batch();
    if (existingUsername) {
      finalBatch.delete(db.collection('usernames').doc(existingUsername));
    }
    finalBatch.set(
      profileRef,
      {
        displayName: 'Deleted account',
        username: '',
        photoUrl: null,
        avatarMediaId: null,
        deleted: true,
      },
      { merge: false }
    );
    finalBatch.set(
      userRef,
      {
        status: 'deleted',
        deleteAt: null,
        alsoDeleteMessages: false,
        deletion: null,
        deletionChatIds: FieldValue.delete(),
        email: FieldValue.delete(),
        phone: FieldValue.delete(),
        phoneNumber: FieldValue.delete(),
        tokensRevokedAtMs: nowFn(),
      },
      { merge: true }
    );
    await finalBatch.commit();

    // Delete Firebase Auth sign-in record (best-effort if Auth Admin IAM is not granted)
    let authDeleted = false;
    try {
      await adminAuth.deleteUser(uid);
      authDeleted = true;
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/user-not-found') {
        authDeleted = true;
      } else {
        console.warn(
          JSON.stringify({
            event: 'account_deletion_auth_delete_skipped',
            uid,
            code: code || 'unknown',
          })
        );
      }
    }

    await writeDeletionAudit({
      uid,
      step: 5,
      nowMs: nowFn(),
      summary: {
        deletedDevices: devRes.deleted,
        deletedBlocks: blkRes.deleted,
        deletedNotices: ntcRes.deleted,
        deletedRateLimits: rlRes.deleted,
        deletedStats: statsRes.deleted,
        freedUsername: Boolean(existingUsername),
        authDeleted,
      },
    });

    return { completed: true, lastStep: 5 };
  }

  return { completed: true, lastStep: 5 };
}

/**
 * Tick hook (e) sweep: finds users with status === 'pending_deletion' whose deleteAt <= nowMs
 * and advances their idempotent step-by-step deletion within the tick time budget.
 */
export async function finalizeDueDeletedAccounts(params: {
  nowMs: number;
  deadlineMs: number;
  nowFn?: () => number;
}): Promise<number> {
  const { nowMs, deadlineMs } = params;
  const nowFn = params.nowFn ?? (() => Date.now());
  if (nowFn() >= deadlineMs) return 0;

  let progressedCount = 0;
  try {
    const snap = await db
      .collection('users')
      .where('status', '==', 'pending_deletion')
      .limit(DELETE_BATCH_DOCS)
      .get();

    for (const docSnap of snap.docs) {
      if (nowFn() >= deadlineMs) break;
      const userData = docSnap.data() as UserDoc;
      const deleteAtMs = timestampToMsOrNull(userData.deleteAt);
      if (deleteAtMs === null || deleteAtMs > nowMs) continue;

      try {
        await runAccountDeletionStepForUser({
          uid: docSnap.id,
          nowMs,
          deadlineMs,
          nowFn,
        });
        progressedCount += 1;
      } catch (err) {
        console.warn(
          JSON.stringify({
            event: 'account_deletion_step_error',
            uid: docSnap.id,
            message: err instanceof Error ? err.message : 'unknown',
          })
        );
      }
    }
  } catch {
    // Non-fatal in tick sweep
  }

  return progressedCount;
}

export const firestoreAccountDataStore: AccountDataStore = {
  async exportProfile({ uid, nowMs }) {
    const [userSnap, profileSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('profiles').doc(uid).get(),
    ]);
    if (!userSnap.exists) {
      throw new AppError('not_found', 'Account profile not found.', 404);
    }

    const userData = userSnap.data() as UserDoc;
    const tz = normalizeTimeZone(userData.tz);
    const quota = await consumeDailyExportQuota(uid, nowMs, tz);

    const profileData: ProfileDoc = profileSnap.exists
      ? (profileSnap.data() as ProfileDoc)
      : { displayName: 'HAI Member', username: '', photoUrl: null, deleted: false };

    const [aisSnap, personalitiesSnap, blocksSnap, chatsSnap] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).limit(50).get(),
      db.collection('personalities').where('ownerId', '==', uid).limit(50).get(),
      db.collection('blocks').doc(uid).collection('items').limit(200).get(),
      db.collection('chats').where('memberUids', 'array-contains', uid).limit(100).get(),
    ]);

    // Load ai_public & ai_private for caller's AIs (NEVER provider_keys or key_meta!)
    const aiNameMap = new Map<string, string>();
    const ais = await Promise.all(
      aisSnap.docs.map(async (aiDocSnap) => {
        const aiDoc = aiDocSnap.data() as AiDoc;
        const [pubSnap, privSnap] = await Promise.all([
          db.collection('ai_public').doc(aiDocSnap.id).get(),
          db.collection('ai_private').doc(aiDocSnap.id).get(),
        ]);
        const aiPublic = pubSnap.exists ? (pubSnap.data() as AiPublicDoc) : {};
        const aiPrivate = privSnap.exists ? (privSnap.data() as AiPrivateDoc) : {};
        const sanitized = sanitizeAiForExport({
          id: aiDocSnap.id,
          status: aiDoc.status,
          aiPublic,
          aiPrivate,
        });
        aiNameMap.set(aiDocSnap.id, sanitized.name);
        return sanitized;
      })
    );

    const personalities: ExportProfilePersonalityItem[] = personalitiesSnap.docs.map((pDoc) => {
      const p = pDoc.data() as PersonalityDoc;
      return {
        id: pDoc.id,
        name: p.name || '',
        description: p.desc || '',
        instructions: p.instructions || '',
      };
    });

    const blocks: ExportProfileBlockItem[] = blocksSnap.docs.map((bDoc) => {
      const b = bDoc.data() as BlockItemDoc;
      const targetId = b.targetId || bDoc.id;
      return {
        targetType: b.targetType,
        targetId,
        targetName: b.targetName || targetId,
        createdAt: toIsoOrNull(b.createdAt),
      };
    });

    // Collect memory facts belonging to caller's AIs across their chats (bounded)
    const memories: ExportMemoryFactItem[] = [];
    for (const chatSnap of chatsSnap.docs) {
      const memSnap = await chatSnap.ref.collection('memories').limit(60).get();
      for (const mDoc of memSnap.docs) {
        const m = mDoc.data() as MemoryDoc;
        if (m.deletedAt) continue;
        if (!aiNameMap.has(m.aiId) && m.sourceUid !== uid) continue;
        memories.push({
          id: mDoc.id,
          chatId: chatSnap.id,
          aiId: m.aiId,
          aiName: aiNameMap.get(m.aiId) || m.aiId,
          fact: m.text || '',
          createdAt: toIsoOrNull(m.createdAt),
        });
      }
    }

    return {
      exportedAt: new Date(nowMs).toISOString(),
      note: EXPORT_DATA_COPY,
      profile: {
        uid,
        displayName: profileData.displayName,
        username: profileData.username,
        photoUrl: profileData.photoUrl,
        plan: userData.plan ?? 'free',
        tz,
        createdAt: toIsoOrNull(userData.createdAt),
      },
      privacy: { ...DEFAULT_PRIVACY_SETTINGS, ...(userData.privacy ?? {}) },
      notifications: {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        ...(userData.notifications ?? {}),
        quietHours: {
          ...DEFAULT_NOTIFICATION_SETTINGS.quietHours,
          ...(userData.notifications?.quietHours ?? {}),
        },
      },
      ais,
      personalities,
      blocks,
      memories,
      exportsUsedToday: quota.used,
      exportsLimitPerDay: quota.limit,
    };
  },

  async exportChat({ uid, chatId, after, nowMs }) {
    const [userSnap, chatSnap, memberSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('chats').doc(chatId).get(),
      db.collection('chats').doc(chatId).collection('members').doc(uid).get(),
    ]);

    if (!chatSnap.exists) {
      throw new AppError('not_found', 'Chat not found.', 404);
    }
    const chat = chatSnap.data() as ChatDoc;
    if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
      throw new AppError('forbidden', 'You can only export chats you belong to.', 403);
    }

    const tz = normalizeTimeZone(
      userSnap.exists ? (userSnap.data() as Partial<UserDoc>).tz : 'UTC'
    );
    const quota = await consumeDailyExportQuota(uid, nowMs, tz);

    const memberData = memberSnap.exists ? (memberSnap.data() as ChatMemberDoc) : null;
    const clearedAtMs = timestampToMsOrNull(memberData?.clearedAt);

    // Load messages hidden-for-me by caller
    const hiddenForMeSnap = await db
      .collection('chats')
      .doc(chatId)
      .collection('members')
      .doc(uid)
      .collection('hidden')
      .limit(500)
      .get();
    const hiddenForMeIds = new Set(hiddenForMeSnap.docs.map((d) => d.id));

    let msgQuery: FirebaseFirestore.Query = chatSnap.ref
      .collection('messages')
      .orderBy('createdAt', 'asc');

    if (after && isValidEntityId(after)) {
      const afterSnap = await chatSnap.ref.collection('messages').doc(after).get();
      if (afterSnap.exists) {
        msgQuery = msgQuery.startAfter(afterSnap);
      }
    }

    const msgsSnap = await msgQuery.limit(EXPORT_MAX_MESSAGES + 1).get();
    const hasMore = msgsSnap.docs.length > EXPORT_MAX_MESSAGES;
    const pageDocs = hasMore ? msgsSnap.docs.slice(0, EXPORT_MAX_MESSAGES) : msgsSnap.docs;
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;

    // Collect distinct sender UIDs, AI IDs, and caller's own hidden text IDs
    const senderUids = new Set<string>();
    const aiIds = new Set<string>();
    const ownHiddenIds = new Set<string>();

    for (const d of pageDocs) {
      const m = d.data() as MessageDoc;
      if (m.senderId) senderUids.add(m.senderId);
      if (m.aiId) aiIds.add(m.aiId);
      if (m.senderId === uid && Array.isArray(m.blocks)) {
        for (const b of m.blocks) {
          if (b && b.type === 'hidden') {
            const hid = b.hiddenId || b.hiddenTextId;
            if (hid) ownHiddenIds.add(hid);
          }
        }
      }
    }

    const profileMap = new Map<string, ProfileDoc>();
    const uidArr = Array.from(senderUids);
    for (let i = 0; i < uidArr.length; i += 50) {
      const refs = uidArr.slice(i, i + 50).map((id) => db.collection('profiles').doc(id));
      if (refs.length > 0) {
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (s.exists) profileMap.set(s.id, s.data() as ProfileDoc);
        }
      }
    }

    const aiNameMap = new Map<string, string>();
    const aiArr = Array.from(aiIds);
    for (let i = 0; i < aiArr.length; i += 50) {
      const refs = aiArr.slice(i, i + 50).map((id) => db.collection('ai_public').doc(id));
      if (refs.length > 0) {
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (s.exists) {
            const pub = s.data() as AiPublicDoc;
            aiNameMap.set(s.id, pub.name || s.id);
          }
        }
      }
    }

    // Load hidden_texts ONLY for blocks on caller's messages, double-checking authorUid === uid
    const hiddenTexts: Record<string, HiddenTextLookupEntry> = {};
    const hidArr = Array.from(ownHiddenIds);
    for (let i = 0; i < hidArr.length; i += 50) {
      const refs = hidArr.slice(i, i + 50).map((id) => db.collection('hidden_texts').doc(id));
      if (refs.length > 0) {
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (!s.exists) continue;
          const ht = s.data() as { text?: string; authorUid?: string };
          if (typeof ht.text === 'string' && (!ht.authorUid || ht.authorUid === uid)) {
            hiddenTexts[s.id] = { text: ht.text, authorUid: ht.authorUid ?? uid };
          }
        }
      }
    }

    const messages: ExportChatMessageItem[] = [];
    for (const d of pageDocs) {
      const m = d.data() as MessageDoc & { text?: string };
      const prof = m.senderId ? profileMap.get(m.senderId) : undefined;
      const senderDisplayName =
        m.kind === 'system'
          ? 'System'
          : prof?.deleted
            ? 'Deleted account'
            : prof?.displayName || 'Member';
      const aiDisplayName = m.aiId ? aiNameMap.get(m.aiId) || 'AI' : undefined;

      const exported = buildExportChatMessage({
        id: d.id,
        doc: m,
        callerUid: uid,
        clearedAtMs,
        hiddenForMeIds,
        senderDisplayName,
        aiDisplayName,
        hiddenTexts,
      });
      if (exported) {
        messages.push(exported);
      }
    }

    // Load active memories of this chat (bounded)
    const memoriesSnap = await chatSnap.ref.collection('memories').limit(200).get();
    const memories: ExportMemoryFactItem[] = memoriesSnap.docs
      .filter((mDoc) => !(mDoc.data() as MemoryDoc).deletedAt)
      .map((mDoc) => {
        const m = mDoc.data() as MemoryDoc;
        return {
          id: mDoc.id,
          chatId,
          aiId: m.aiId,
          aiName: aiNameMap.get(m.aiId) || m.aiId,
          fact: m.text || '',
          createdAt: toIsoOrNull(m.createdAt),
        };
      });

    return {
      exportedAt: new Date(nowMs).toISOString(),
      chat: {
        id: chatId,
        kind: chat.kind,
        title: chat.title || 'Chat',
      },
      messages,
      memories,
      nextCursor,
      hasMore,
      exportsUsedToday: quota.used,
      exportsLimitPerDay: quota.limit,
    };
  },

  async requestAccountDeletion({ uid, alsoDeleteMessages, nowMs }) {
    const userRef = db.collection('users').doc(uid);
    const snap = await userRef.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Account not found.', 404);
    }

    const deleteAtMs = computeDeletionDateMs(nowMs, DELETION_GRACE_DAYS);
    const deleteAtTs = Timestamp.fromMillis(deleteAtMs) as unknown as FirestoreTimestamp;

    await userRef.set(
      {
        status: 'pending_deletion',
        deleteAt: deleteAtTs,
        alsoDeleteMessages,
        deletion: null,
      },
      { merge: true }
    );

    return {
      status: 'pending_deletion',
      deleteAt: new Date(deleteAtMs).toISOString(),
      alsoDeleteMessages,
      graceDays: DELETION_GRACE_DAYS,
    };
  },

  async cancelAccountDeletion({ uid }) {
    const userRef = db.collection('users').doc(uid);
    const snap = await userRef.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Account not found.', 404);
    }
    const data = snap.data() as UserDoc;
    if (data.status === 'deleted') {
      throw new AppError('account_deleted', 'This account has already been deleted.', 409);
    }

    await userRef.set(
      {
        status: 'active',
        deleteAt: null,
        alsoDeleteMessages: false,
        deletion: null,
      },
      { merge: true }
    );

    return {
      status: 'active',
      deleteAt: null,
    };
  },
};

export interface AccountDataRouterDeps {
  store?: AccountDataStore;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
}

export function createAccountDataRouter(deps: AccountDataRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreAccountDataStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  const router = express.Router();

  // GET /api/export/profile
  router.get(
    '/export/profile',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const data = await store.exportProfile({ uid, nowMs: nowFn() });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/export/chat/:chatId?after=
  router.get(
    '/export/chat/:chatId',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = String(req.params.chatId || '').trim();
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const rawAfter = typeof req.query.after === 'string' ? req.query.after.trim() : '';
        if (rawAfter && !isValidEntityId(rawAfter)) {
          throw new AppError('validation_error', 'Invalid export pagination cursor.', 400);
        }
        const data = await store.exportChat({
          uid,
          chatId,
          after: rawAfter || null,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/account/delete { confirm: 'DELETE', alsoDeleteMessages }
  router.post(
    '/account/delete',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        let parsed;
        try {
          parsed = parseDeleteAccountInput(req.body);
        } catch (zodErr) {
          throw new AppError(
            'validation_error',
            zodErr instanceof Error ? zodErr.message : "Type 'DELETE' to confirm account deletion.",
            400
          );
        }
        const data = await store.requestAccountDeletion({
          uid,
          alsoDeleteMessages: parsed.alsoDeleteMessages,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/account/delete/cancel
  router.post(
    '/account/delete/cancel',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const data = await store.cancelAccountDeletion({ uid, nowMs: nowFn() });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
