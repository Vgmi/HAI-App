import { randomBytes } from 'node:crypto';
import express from 'express';
import type { NextFunction, Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  REPORT_EVIDENCE_MESSAGES,
  REPORTS_PER_DAY,
  type ReportReason,
} from '../../src/config';
import type {
  AdminQueueResponse,
  AdminReportAction,
  AdminReportActionResponse,
  AdminReportItem,
  AiDoc,
  AiPublicDoc,
  AuditLogDoc,
  BlockEntryItem,
  BlockItemDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  CreateBlockResponse,
  CreateReportResponse,
  FirestoreTimestamp,
  LeaveAndBlockGroupResponse,
  MarketplaceListingDoc,
  MarketplaceListingItem,
  MessageDoc,
  MuteChatAiResponse,
  ProfileDoc,
  ReportDoc,
  ReportTargetType,
} from '../../src/types';
import { isAdmin } from '../lib/admin';
import { computeChatHasAI, computeChatHasPendingAI } from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { adminAuth, db } from '../lib/firebaseAdmin';

import {
  adminReportActionSchema,
  buildAiSuspendedNotice,
  buildAnonymousAiReportedNotice,
  buildModerationWarnNotice,
  createBlockSchema,
  createReportSchema,
  extractSanitizedEvidenceMessages,
  muteChatAiSchema,
  REPORT_CONFIRMATION_COPY,
  validateReportTargetScope,
  type RawEvidenceCandidate,
} from '../lib/moderationValidation';

function makeEntityId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}

function tsToMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'object' && value !== null) {
    if ('toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
      return (value as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in value && typeof (value as { seconds: number }).seconds === 'number') {
      return (value as { seconds: number }).seconds * 1000;
    }
  }
  return 0;
}

function formatUtcDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export interface ModerationStore {
  createReport(params: {
    reporterUid: string;
    targetType: ReportTargetType;
    targetId: string;
    chatId: string | null;
    reason: ReportReason;
    includeLast5: boolean;
    tellOwner: boolean;
    nowMs: number;
  }): Promise<CreateReportResponse>;

  muteChatAi(params: {
    uid: string;
    chatId: string;
    aiId: string;
    on: boolean;
  }): Promise<MuteChatAiResponse>;

  listBlocks(uid: string): Promise<BlockEntryItem[]>;

  blockUser(params: {
    blockerUid: string;
    targetUid: string;
    nowMs: number;
  }): Promise<CreateBlockResponse>;

  blockAiEverywhere(params: {
    blockerUid: string;
    aiId: string;
    nowMs: number;
  }): Promise<CreateBlockResponse>;

  leaveAndBlockGroup(params: {
    uid: string;
    chatId: string;
    displayName: string;
    nowMs: number;
  }): Promise<LeaveAndBlockGroupResponse>;

  unblockTarget(params: {
    uid: string;
    targetId: string;
  }): Promise<{ targetId: string; unblocked: true }>;

  getAdminQueue(params: { nowMs: number }): Promise<AdminQueueResponse>;

  applyAdminReportAction(params: {
    adminUid: string;
    reportId: string;
    action: AdminReportAction;
    nowMs: number;
  }): Promise<AdminReportActionResponse>;

  applyAdminListingAction(params: {
    adminUid: string;
    listingId: string;
    action: 'approve_listing' | 'remove_listing';
    nowMs: number;
  }): Promise<{ listingId: string; action: 'approve_listing' | 'remove_listing'; status: string }>;
}

function toMarketItem(id: string, doc: MarketplaceListingDoc): MarketplaceListingItem {
  return {
    id,
    creatorUid: doc.creatorUid,
    creatorName: doc.creatorName,
    aiName: doc.aiName,
    sourceAiId: doc.sourceAiId ?? null,
    about: doc.about,
    tag: doc.tag,
    version: doc.version,
    status: doc.status,
    removedBy: doc.removedBy ?? null,
    installs: typeof doc.installs === 'number' ? doc.installs : 0,
    official: Boolean(doc.official),
    createdAtMs: tsToMs(doc.createdAt),
    updatedAtMs: doc.updatedAt ? tsToMs(doc.updatedAt) : undefined,
  };
}

function toAdminReportItem(id: string, doc: ReportDoc): AdminReportItem {
  return {
    id,
    targetType: doc.targetType,
    targetId: doc.targetId,
    targetLabel: doc.targetLabel || `${doc.targetType}:${doc.targetId}`,
    chatId: doc.chatId ?? null,
    reason: doc.reason,
    includeLast5: Boolean(doc.includeLast5),
    tellOwner: Boolean(doc.tellOwner),
    evidence: Array.isArray(doc.evidence) ? doc.evidence : [],
    status: doc.status,
    resolutionAction: doc.resolutionAction ?? null,
    createdAtMs: tsToMs(doc.createdAt),
  };
}

export const firestoreModerationStore: ModerationStore = {
  async createReport({
    reporterUid,
    targetType,
    targetId,
    chatId,
    reason,
    includeLast5,
    tellOwner,
    nowMs,
  }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const dayKey = formatUtcDayKey(nowMs);
    const rateRef = db.collection('rate_limits').doc(`reports_day_${reporterUid}_${dayKey}`);

    // 1. Verify membership when reporting inside a chat (always required unless targetType === 'listing')
    let memberDoc: ChatMemberDoc | null = null;
    if (targetType !== 'listing') {
      if (!chatId) {
        throw new AppError('validation_error', 'chatId is required.', 400);
      }
      const [chatSnap, memberSnap] = await Promise.all([
        db.collection('chats').doc(chatId).get(),
        db.collection('chats').doc(chatId).collection('members').doc(reporterUid).get(),
      ]);
      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You must be a member of that chat to report.', 403);
      }
      const chatData = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chatData.memberUids) || !chatData.memberUids.includes(reporterUid)) {
        throw new AppError('forbidden', 'You must be a member of that chat to report.', 403);
      }
      memberDoc = memberSnap.data() as ChatMemberDoc;
    }

    // 2. Enforce at most 1 open report per (reporterUid, targetType, targetId)
    const openSnap = await db
      .collection('reports')
      .where('reporterUid', '==', reporterUid)
      .limit(50)
      .get();
    const hasOpenDuplicate = openSnap.docs.some((d) => {
      const r = d.data() as Partial<ReportDoc>;
      return r.status === 'open' && r.targetType === targetType && r.targetId === targetId;
    });
    if (hasOpenDuplicate) {
      throw new AppError(
        'duplicate_report',
        'You already have an open report for this item.',
        409
      );
    }

    // 3. Enforce REPORTS_PER_DAY (10) per user per day
    const rateAllowed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const count = snap.exists ? Number((snap.data() as { count?: number }).count ?? 0) : 0;
      if (count >= REPORTS_PER_DAY) {
        return false;
      }
      const expiresAt = Timestamp.fromMillis(nowMs + 25 * 60 * 60 * 1000);
      tx.set(rateRef, { count: count + 1, expiresAt }, { merge: true });
      return true;
    });
    if (!rateAllowed) {
      throw new AppError(
        'rate_limited',
        `You can submit up to ${REPORTS_PER_DAY} reports per day.`,
        429
      );
    }

    // 4. Resolve a human-readable target label (and AI owner if reporting an AI)
    let targetLabel = `${targetType}:${targetId}`;
    let aiOwnerUid: string | null = null;
    let aiDisplayName = 'AI';

    if (targetType === 'ai') {
      const aiPubSnap = await db.collection('ai_public').doc(targetId).get();
      if (aiPubSnap.exists) {
        const pub = aiPubSnap.data() as AiPublicDoc;
        aiOwnerUid = pub.ownerId;
        aiDisplayName = pub.name || 'AI';
        targetLabel = `${aiDisplayName} (AI)`;
      }
    } else if (targetType === 'user') {
      const profSnap = await db.collection('profiles').doc(targetId).get();
      if (profSnap.exists) {
        const prof = profSnap.data() as ProfileDoc;
        targetLabel = prof.displayName || prof.username || targetId;
      }
    } else if (targetType === 'chat' && chatId) {
      const chatSnap = await db.collection('chats').doc(chatId).get();
      if (chatSnap.exists) {
        const chatData = chatSnap.data() as ChatDoc;
        targetLabel = chatData.title || 'Group chat';
      }
    } else if (targetType === 'listing') {
      const listSnap = await db.collection('marketplace').doc(targetId).get();
      if (!listSnap.exists) {
        throw new AppError('not_found', 'Marketplace listing not found.', 404);
      }
      const listing = listSnap.data() as MarketplaceListingDoc;
      targetLabel = `${listing.aiName} (Marketplace listing)`;
    } else if (targetType === 'message' && chatId) {
      targetLabel = `Message in chat`;
    }

    // 5. Optional evidence capture (at most REPORT_EVIDENCE_MESSAGES newest visible messages, sanitized)
    let evidence: ReportDoc['evidence'] = [];
    if (includeLast5 && chatId) {
      const [msgsSnap, hiddenSnap] = await Promise.all([
        db
          .collection('chats')
          .doc(chatId)
          .collection('messages')
          .orderBy('createdAt', 'desc')
          .limit(30)
          .get(),
        db
          .collection('chats')
          .doc(chatId)
          .collection('members')
          .doc(reporterUid)
          .collection('hidden')
          .limit(200)
          .get(),
      ]);

      const hiddenIds = new Set(hiddenSnap.docs.map((d) => d.id));
      const senderIds = new Set<string>();
      const aiIds = new Set<string>();
      for (const d of msgsSnap.docs) {
        const m = d.data() as MessageDoc;
        if (m.aiId) aiIds.add(m.aiId);
        else if (m.senderId && m.senderId !== 'system') senderIds.add(m.senderId);
      }

      const nameMap = new Map<string, string>();
      if (senderIds.size > 0) {
        const refs = Array.from(senderIds).map((id) => db.collection('profiles').doc(id));
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (s.exists) {
            const p = s.data() as ProfileDoc;
            nameMap.set(`u:${s.id}`, p.displayName || p.username || 'Member');
          }
        }
      }
      if (aiIds.size > 0) {
        const refs = Array.from(aiIds).map((id) => db.collection('ai_public').doc(id));
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (s.exists) {
            const a = s.data() as AiPublicDoc;
            nameMap.set(`ai:${s.id}`, `${a.name || 'AI'} (AI)`);
          }
        }
      }

      const candidates: RawEvidenceCandidate[] = msgsSnap.docs.map((d) => {
        const doc = d.data() as MessageDoc;
        const senderLabel = doc.aiId
          ? nameMap.get(`ai:${doc.aiId}`) || 'AI'
          : nameMap.get(`u:${doc.senderId}`) || 'Member';
        return {
          id: d.id,
          chatId,
          doc,
          createdAtMs: tsToMs(doc.createdAt),
          senderLabel,
        };
      });

      evidence = extractSanitizedEvidenceMessages({
        chatId,
        messages: candidates,
        clearedAtMs: memberDoc?.clearedAt ? tsToMs(memberDoc.clearedAt) : null,
        hiddenMessageIds: hiddenIds,
        maxMessages: REPORT_EVIDENCE_MESSAGES,
      });
    }

    // 6. Store report in server-only reports/{id} + auto-mute AI for reporter + optional anonymous owner notice
    const reportId = makeEntityId('rep');
    const reportDoc: ReportDoc = {
      reporterUid,
      targetType,
      targetId,
      targetLabel,
      chatId: chatId ?? null,
      reason,
      context: evidence.map((e) => e.messageId),
      includeLast5: Boolean(includeLast5),
      evidence,
      tellOwner: Boolean(tellOwner && targetType === 'ai'),
      status: 'open',
      resolutionAction: null,
      resolvedBy: null,
      resolvedAt: null,
      createdAt: nowTs,
    };

    const batch = db.batch();
    batch.set(db.collection('reports').doc(reportId), reportDoc);

    let mutedAi = false;
    if (targetType === 'ai' && chatId) {
      const existingMuted = Array.isArray(memberDoc?.mutedAiIds) ? memberDoc!.mutedAiIds! : [];
      const nextMuted = existingMuted.includes(targetId)
        ? existingMuted
        : [...existingMuted, targetId];
      batch.update(
        db.collection('chats').doc(chatId).collection('members').doc(reporterUid),
        { mutedAiIds: nextMuted }
      );
      mutedAi = true;
    }

    if (targetType === 'ai' && tellOwner && aiOwnerUid && aiOwnerUid !== reporterUid) {
      const noticeId = makeEntityId('ntc');
      const noticeDoc = buildAnonymousAiReportedNotice({
        aiId: targetId,
        aiName: aiDisplayName,
        reason,
        chatId,
        createdAt: nowTs,
      });
      batch.set(
        db.collection('notices').doc(aiOwnerUid).collection('items').doc(noticeId),
        noticeDoc
      );
    }

    await batch.commit();

    return {
      reportId,
      status: 'open',
      mutedAi,
      confirmation: REPORT_CONFIRMATION_COPY,
    };
  },

  async muteChatAi({ uid, chatId, aiId, on }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);

    const mutedAiIds = await db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap] = await Promise.all([tx.get(chatRef), tx.get(memberRef)]);
      if (!chatSnap.exists || !memberSnap.exists) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      const chatData = chatSnap.data() as ChatDoc;
      if (!Array.isArray(chatData.memberUids) || !chatData.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }

      const memberData = memberSnap.data() as ChatMemberDoc;
      const current = Array.isArray(memberData.mutedAiIds) ? memberData.mutedAiIds : [];
      const next = on
        ? current.includes(aiId)
          ? current
          : [...current, aiId]
        : current.filter((id) => id !== aiId);

      tx.update(memberRef, { mutedAiIds: next });
      return next;
    });

    return {
      chatId,
      aiId,
      muted: on,
      mutedAiIds,
    };
  },

  async listBlocks(uid) {
    const snap = await db.collection('blocks').doc(uid).collection('items').limit(200).get();
    if (snap.empty) return [];

    const items: BlockEntryItem[] = [];
    for (const d of snap.docs) {
      const data = d.data() as BlockItemDoc;
      const targetId = data.targetId || d.id;
      const targetType = data.targetType || 'user';
      items.push({
        id: d.id,
        targetType,
        targetId,
        targetName: data.targetName || targetId,
        targetUsername: data.targetUsername ?? null,
        createdAtMs: tsToMs(data.createdAt),
      });
    }

    // Backfill display names for any legacy block entries lacking cached targetName
    const missingUsers = items.filter(
      (it) => it.targetType === 'user' && it.targetName === it.targetId
    );
    if (missingUsers.length > 0) {
      const snaps = await db.getAll(
        ...missingUsers.map((u) => db.collection('profiles').doc(u.targetId))
      );
      for (let i = 0; i < missingUsers.length; i++) {
        const s = snaps[i];
        if (s.exists) {
          const p = s.data() as ProfileDoc;
          missingUsers[i].targetName = p.displayName || p.username || missingUsers[i].targetId;
          missingUsers[i].targetUsername = p.username || null;
        }
      }
    }

    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  },

  async blockUser({ blockerUid, targetUid, nowMs }) {
    if (blockerUid === targetUid) {
      throw new AppError('validation_error', 'You cannot block yourself.', 400);
    }

    const profSnap = await db.collection('profiles').doc(targetUid).get();
    const prof = profSnap.exists ? (profSnap.data() as ProfileDoc) : null;
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const doc: BlockItemDoc = {
      targetType: 'user',
      targetId: targetUid,
      targetName: prof?.displayName || prof?.username || targetUid,
      targetUsername: prof?.username || null,
      createdAt: nowTs,
    };

    // Silent block: write only under blocker's own blocks/{blockerUid}/items/{targetUid}
    await db.collection('blocks').doc(blockerUid).collection('items').doc(targetUid).set(doc);

    return {
      item: {
        id: targetUid,
        targetType: 'user',
        targetId: targetUid,
        targetName: doc.targetName || targetUid,
        targetUsername: doc.targetUsername ?? null,
        createdAtMs: nowMs,
      },
    };
  },

  async blockAiEverywhere({ blockerUid, aiId, nowMs }) {
    const aiPubSnap = await db.collection('ai_public').doc(aiId).get();
    const aiPub = aiPubSnap.exists ? (aiPubSnap.data() as AiPublicDoc) : null;
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const blockDoc: BlockItemDoc = {
      targetType: 'ai',
      targetId: aiId,
      targetName: aiPub?.name || aiId,
      targetUsername: null,
      createdAt: nowTs,
    };

    // 1. Write block entry
    await db.collection('blocks').doc(blockerUid).collection('items').doc(aiId).set(blockDoc);

    // 2. Withdraw consent in every chat caller shares with this AI (same effect as Task 12)
    const chatsSnap = await db
      .collection('chats')
      .where('memberUids', 'array-contains', blockerUid)
      .limit(200)
      .get();

    const withdrawnChatIds: string[] = [];
    for (const chatSnap of chatsSnap.docs) {
      const chatData = chatSnap.data() as ChatDoc;
      if (chatData.kind === 'ai') continue; // private AI chat with own AI
      const chatAiRef = chatSnap.ref.collection('ais').doc(aiId);
      const chatAiSnap = await chatAiRef.get();
      if (!chatAiSnap.exists) continue;
      const chatAi = chatAiSnap.data() as ChatAiDoc;
      if (chatAi.status !== 'active' && chatAi.status !== 'pending') continue;

      await db.runTransaction(async (tx) => {
        const [freshChatSnap, freshAisSnap] = await Promise.all([
          tx.get(chatSnap.ref),
          tx.get(chatSnap.ref.collection('ais')),
        ]);
        if (!freshChatSnap.exists) return;
        const freshChat = freshChatSnap.data() as ChatDoc;
        const updatedAis: ChatAiDoc[] = [];

        for (const d of freshAisSnap.docs) {
          const item = d.data() as ChatAiDoc;
          if (d.id !== aiId) {
            updatedAis.push(item);
            continue;
          }
          if (item.status !== 'active' && item.status !== 'pending') {
            updatedAis.push(item);
            continue;
          }
          const nextConsents = { ...(item.consents || {}), [blockerUid]: 'no' as const };
          const shouldRemove =
            freshChat.kind === 'dm' ||
            item.ownerId === blockerUid ||
            !Object.values(nextConsents).some((v) => v === 'yes');
          const nextStatus = shouldRemove ? ('removed' as const) : item.status;
          tx.update(d.ref, {
            consents: nextConsents,
            status: nextStatus,
            ...(shouldRemove ? { removedAt: nowTs, removedBy: blockerUid } : {}),
          });
          updatedAis.push({ ...item, consents: nextConsents, status: nextStatus });
        }

        tx.update(chatSnap.ref, {
          hasAI: computeChatHasAI(updatedAis),
          hasPendingAI: computeChatHasPendingAI(updatedAis),
        });
      });

      withdrawnChatIds.push(chatSnap.id);
    }

    return {
      item: {
        id: aiId,
        targetType: 'ai',
        targetId: aiId,
        targetName: blockDoc.targetName || aiId,
        targetUsername: null,
        createdAtMs: nowMs,
      },
      withdrawnChatIds,
    };
  },

  async leaveAndBlockGroup({ uid, chatId, displayName, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const membersCol = chatRef.collection('members');
    const chatAisCol = chatRef.collection('ais');
    const projectsQuery = db.collection('projects').where('chatId', '==', chatId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    await db.runTransaction(async (tx) => {
      const [chatSnap, membersSnap, chatAisSnap, projectsSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(membersCol),
        tx.get(chatAisCol),
        tx.get(projectsQuery),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('validation_error', 'Only group chats can be left and blocked.', 400);
      }
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this group.', 403);
      }

      const nextMemberUids = chat.memberUids.filter((m) => m !== uid);
      const updatedAis: ChatAiDoc[] = [];

      // Remove caller's AIs from the group and remove caller from other AIs' consent maps
      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        if (aiData.ownerId === uid && (aiData.status === 'active' || aiData.status === 'pending')) {
          tx.update(aiDocSnap.ref, {
            status: 'removed',
            removedAt: nowTs,
            removedBy: uid,
          });
          updatedAis.push({ ...aiData, status: 'removed' });
        } else if (aiData.status === 'active' || aiData.status === 'pending') {
          const nextConsents = { ...(aiData.consents || {}) };
          delete nextConsents[uid];
          tx.update(aiDocSnap.ref, { consents: nextConsents });
          updatedAis.push({ ...aiData, consents: nextConsents });
        } else {
          updatedAis.push(aiData);
        }
      }

      // Promote next member to owner if leaving member was the sole owner
      const leavingMember = membersSnap.docs.find((d) => d.id === uid)?.data() as
        | ChatMemberDoc
        | undefined;
      if (leavingMember?.role === 'owner' && nextMemberUids.length > 0) {
        const remainingDocs = membersSnap.docs.filter((d) => d.id !== uid);
        const hasAnotherOwner = remainingDocs.some(
          (d) => (d.data() as ChatMemberDoc).role === 'owner'
        );
        if (!hasAnotherOwner) {
          const nextOwner =
            remainingDocs.find((d) => (d.data() as ChatMemberDoc).role === 'admin') ??
            remainingDocs[0];
          if (nextOwner) {
            tx.update(nextOwner.ref, { role: 'owner' });
          }
        }
      }

      const sysText = `${displayName} left the group`;
      tx.delete(membersCol.doc(uid));
      tx.update(chatRef, {
        memberUids: nextMemberUids,
        memberCount: nextMemberUids.length,
        hasAI: computeChatHasAI(updatedAis),
        hasPendingAI: computeChatHasPendingAI(updatedAis),
        lastMessageAt: nowTs,
        lastPreview: { text: sysText, fromName: displayName, ai: false },
      });
      tx.set(chatRef.collection('messages').doc(makeEntityId('msg')), {
        senderId: 'system',
        aiId: null,
        kind: 'system',
        blocks: [{ id: makeEntityId('blk'), type: 'text', text: sysText }],
        replyTo: null,
        clientId: makeEntityId('cli'),
        createdAt: nowTs,
        editedAt: null,
        deletedAt: null,
        aiHandled: true,
        mentions: [],
        ask: null,
      } satisfies MessageDoc);

      for (const projDoc of projectsSnap.docs) {
        tx.update(projDoc.ref, { memberUids: nextMemberUids, updatedAt: nowTs });
      }

      // Record group block so this user cannot be re-added ('cannot_add')
      const blockDoc: BlockItemDoc = {
        targetType: 'chat',
        targetId: chatId,
        targetName: chat.title || 'Group chat',
        targetUsername: null,
        createdAt: nowTs,
      };
      tx.set(db.collection('blocks').doc(uid).collection('items').doc(chatId), blockDoc);
      tx.set(db.collection('bans').doc(`${chatId}_${uid}`), {
        reason: 'left_and_blocked',
        by: uid,
        createdAt: nowTs,
      });
    });

    return { chatId, left: true, blocked: true };
  },

  async unblockTarget({ uid, targetId }) {
    const blockRef = db.collection('blocks').doc(uid).collection('items').doc(targetId);
    const snap = await blockRef.get();
    const batch = db.batch();
    if (snap.exists) {
      const data = snap.data() as BlockItemDoc;
      batch.delete(blockRef);
      if (data.targetType === 'chat') {
        const banRef = db.collection('bans').doc(`${targetId}_${uid}`);
        const banSnap = await banRef.get();
        if (banSnap.exists && (banSnap.data() as { reason?: string }).reason === 'left_and_blocked') {
          batch.delete(banRef);
        }
      }
      await batch.commit();
    }
    return { targetId, unblocked: true };
  },

  async getAdminQueue() {
    const [reportsSnap, listingsSnap] = await Promise.all([
      db.collection('reports').limit(100).get(),
      db.collection('marketplace').where('status', '==', 'pending').limit(50).get(),
    ]);

    const reports = reportsSnap.docs
      .map((d) => toAdminReportItem(d.id, d.data() as ReportDoc))
      .sort((a, b) => {
        if (a.status === 'open' && b.status !== 'open') return -1;
        if (a.status !== 'open' && b.status === 'open') return 1;
        return b.createdAtMs - a.createdAtMs;
      });

    const pendingListings = listingsSnap.docs
      .map((d) => toMarketItem(d.id, d.data() as MarketplaceListingDoc))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    return { reports, pendingListings };
  },

  async applyAdminReportAction({ adminUid, reportId, action, nowMs }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) {
      throw new AppError('not_found', 'Report not found.', 404);
    }
    const report = reportSnap.data() as ReportDoc;

    const batch = db.batch();
    let auditTarget = `${report.targetType}:${report.targetId}`;
    let userToRevoke: string | null = null;

    if (action === 'warn') {
      let notifyUid: string | null = null;
      let aiId: string | null = null;
      if (report.targetType === 'user') {
        notifyUid = report.targetId;
      } else if (report.targetType === 'ai') {
        aiId = report.targetId;
        const aiSnap = await db.collection('ais').doc(report.targetId).get();
        if (aiSnap.exists) {
          notifyUid = (aiSnap.data() as AiDoc).ownerId;
        }
      } else if (report.targetType === 'listing') {
        const lSnap = await db.collection('marketplace').doc(report.targetId).get();
        if (lSnap.exists) {
          notifyUid = (lSnap.data() as MarketplaceListingDoc).creatorUid;
        }
      }
      if (notifyUid) {
        const noticeDoc = buildModerationWarnNotice({
          targetLabel: report.targetLabel || auditTarget,
          reason: report.reason,
          aiId,
          createdAt: nowTs,
        });
        batch.set(
          db.collection('notices').doc(notifyUid).collection('items').doc(makeEntityId('ntc')),
          noticeDoc
        );
      }
    } else if (action === 'suspend_ai') {
      const targetAiId = report.targetId;
      const [aiSnap, aiPubSnap] = await Promise.all([
        db.collection('ais').doc(targetAiId).get(),
        db.collection('ai_public').doc(targetAiId).get(),
      ]);
      if (!aiSnap.exists) {
        throw new AppError('not_found', 'Target AI not found.', 404);
      }
      const aiDoc = aiSnap.data() as AiDoc;
      const aiName = aiPubSnap.exists ? (aiPubSnap.data() as AiPublicDoc).name : 'AI';
      auditTarget = `ai:${targetAiId}`;
      batch.update(db.collection('ais').doc(targetAiId), {
        status: 'suspended',
        version: FieldValue.increment(1),
      });
      batch.update(db.collection('ai_private').doc(targetAiId), {
        status: 'error',
        error: 'Suspended by moderator',
      });
      const noticeDoc = buildAiSuspendedNotice({
        aiId: targetAiId,
        aiName,
        reason: report.reason,
        createdAt: nowTs,
      });
      batch.set(
        db.collection('notices').doc(aiDoc.ownerId).collection('items').doc(makeEntityId('ntc')),
        noticeDoc
      );
    } else if (action === 'ban_user') {
      let targetUid = report.targetId;
      if (report.targetType === 'ai') {
        const aiSnap = await db.collection('ais').doc(report.targetId).get();
        if (aiSnap.exists) targetUid = (aiSnap.data() as AiDoc).ownerId;
      } else if (report.targetType === 'listing') {
        const lSnap = await db.collection('marketplace').doc(report.targetId).get();
        if (lSnap.exists) targetUid = (lSnap.data() as MarketplaceListingDoc).creatorUid;
      }
      auditTarget = `user:${targetUid}`;
      batch.set(
        db.collection('users').doc(targetUid),
        {
          banned: true,
          bannedAt: nowTs,
          status: 'banned',
          tokensRevokedAtMs: nowMs,
        },
        { merge: true }
      );
      userToRevoke = targetUid;
    } else if (action === 'remove_listing') {
      const listingRef = db.collection('marketplace').doc(report.targetId);
      const listingSnap = await listingRef.get();
      if (!listingSnap.exists) {
        throw new AppError('not_found', 'Marketplace listing not found.', 404);
      }
      auditTarget = `listing:${report.targetId}`;
      batch.update(listingRef, {
        status: 'removed',
        removedBy: 'admin',
        updatedAt: nowTs,
      });
    } else if (action === 'approve_listing') {
      const listingRef = db.collection('marketplace').doc(report.targetId);
      const listingSnap = await listingRef.get();
      if (!listingSnap.exists) {
        throw new AppError('not_found', 'Marketplace listing not found.', 404);
      }
      auditTarget = `listing:${report.targetId}`;
      batch.update(listingRef, {
        status: 'live',
        removedBy: null,
        updatedAt: nowTs,
      });
    }

    const nextStatus = action === 'dismiss' ? ('dismissed' as const) : ('actioned' as const);
    batch.update(reportRef, {
      status: nextStatus,
      resolutionAction: action,
      resolvedBy: adminUid,
      resolvedAt: nowTs,
    });

    // Write every admin action to audit_log (who, what, target, time)
    const auditEntry: AuditLogDoc = {
      who: adminUid,
      what: action,
      target: auditTarget,
      time: nowTs,
      meta: { reportId },
    };
    batch.set(db.collection('audit_log').doc(makeEntityId('alog')), auditEntry);

    await batch.commit();

    if (userToRevoke) {
      await adminAuth.revokeRefreshTokens(userToRevoke).catch(() => {});
    }

    return {
      reportId,
      action,
      status: nextStatus,
      target: auditTarget,
    };
  },

  async applyAdminListingAction({ adminUid, listingId, action, nowMs }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const listingRef = db.collection('marketplace').doc(listingId);
    const snap = await listingRef.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Marketplace listing not found.', 404);
    }
    const nextStatus = action === 'approve_listing' ? 'live' : 'removed';

    const batch = db.batch();
    batch.update(listingRef, {
      status: nextStatus,
      removedBy: action === 'remove_listing' ? 'admin' : null,
      updatedAt: nowTs,
    });
    const auditEntry: AuditLogDoc = {
      who: adminUid,
      what: action,
      target: `listing:${listingId}`,
      time: nowTs,
    };
    batch.set(db.collection('audit_log').doc(makeEntityId('alog')), auditEntry);
    await batch.commit();

    return { listingId, action, status: nextStatus };
  },
};

export interface ModerationRouterDeps {
  store?: ModerationStore;
  authMiddleware?: typeof requireAuth;
  isAdminFn?: (uid: string | undefined | null) => boolean;
  nowFn?: () => number;
  resolveDisplayName?: (uid: string, fallback: string) => Promise<string>;
}

async function defaultResolveDisplayName(uid: string, fallback: string): Promise<string> {
  try {
    const snap = await db.collection('profiles').doc(uid).get();
    if (snap.exists) {
      const p = snap.data() as ProfileDoc;
      if (p.displayName) return p.displayName;
    }
  } catch {
    // fallback below
  }
  return fallback;
}

export function createModerationRouter(deps: ModerationRouterDeps = {}): express.Router {
  const router = express.Router();
  const store = deps.store ?? firestoreModerationStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const checkAdmin = deps.isAdminFn ?? ((uid) => isAdmin(uid));
  const nowFn = deps.nowFn ?? (() => Date.now());
  const resolveDisplayName = deps.resolveDisplayName ?? defaultResolveDisplayName;

  // POST /api/reports {targetType, targetId, chatId, reason, includeLast5, tellOwner}
  router.post(
    '/reports',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = createReportSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid report payload.',
            400
          );
        }

        const { targetType, targetId, reason, includeLast5, tellOwner } = parsed.data;
        const chatId = parsed.data.chatId ?? null;
        const scopeCheck = validateReportTargetScope({ targetType, targetId, chatId });
        if (!scopeCheck.ok) {
          throw new AppError('validation_error', scopeCheck.message, 400);
        }

        const data = await store.createReport({
          reporterUid: req.uid!,
          targetType,
          targetId,
          chatId,
          reason,
          includeLast5,
          tellOwner,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/mute-ai {aiId, on}
  router.post(
    '/chats/:id/mute-ai',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const parsed = muteChatAiSchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.aiId)) {
          throw new AppError(
            'validation_error',
            parsed.success ? 'Invalid aiId.' : parsed.error.issues[0]?.message || 'Invalid mute payload.',
            400
          );
        }

        const data = await store.muteChatAi({
          uid: req.uid!,
          chatId,
          aiId: parsed.data.aiId,
          on: parsed.data.on,
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/blocks — list caller's blocked people, AIs, and groups
  router.get(
    '/blocks',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const items = await store.listBlocks(req.uid!);
        res.json({ ok: true, data: { items } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/blocks {uid} | {aiId} | {chatId}
  router.post(
    '/blocks',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = createBlockSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Provide uid, aiId, or chatId.',
            400
          );
        }

        const uid = req.uid!;
        const nowMs = nowFn();

        if (parsed.data.uid) {
          if (!isValidEntityId(parsed.data.uid)) {
            throw new AppError('validation_error', 'Invalid uid.', 400);
          }
          const data = await store.blockUser({
            blockerUid: uid,
            targetUid: parsed.data.uid,
            nowMs,
          });
          res.json({ ok: true, data });
          return;
        }

        if (parsed.data.aiId) {
          if (!isValidEntityId(parsed.data.aiId)) {
            throw new AppError('validation_error', 'Invalid aiId.', 400);
          }
          const data = await store.blockAiEverywhere({
            blockerUid: uid,
            aiId: parsed.data.aiId,
            nowMs,
          });
          res.json({ ok: true, data });
          return;
        }

        if (parsed.data.chatId) {
          if (!isValidEntityId(parsed.data.chatId)) {
            throw new AppError('validation_error', 'Invalid chatId.', 400);
          }
          const displayName = await resolveDisplayName(uid, req.user?.name || 'Member');
          await store.leaveAndBlockGroup({
            uid,
            chatId: parsed.data.chatId,
            displayName,
            nowMs,
          });
          res.json({
            ok: true,
            data: {
              item: {
                id: parsed.data.chatId,
                targetType: 'chat',
                targetId: parsed.data.chatId,
                targetName: 'Group chat',
                targetUsername: null,
                createdAtMs: nowMs,
              },
              leftChatId: parsed.data.chatId,
            } satisfies CreateBlockResponse,
          });
          return;
        }
      } catch (err) {
        next(err);
      }
    }
  );

  // DELETE /api/blocks/:targetId
  router.delete(
    '/blocks/:targetId',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const targetId = req.params.targetId;
        if (!isValidEntityId(targetId)) {
          throw new AppError('validation_error', 'Invalid target id.', 400);
        }
        const data = await store.unblockTarget({ uid: req.uid!, targetId });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/leave-and-block
  router.post(
    '/chats/:id/leave-and-block',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const uid = req.uid!;
        const displayName = await resolveDisplayName(uid, req.user?.name || 'Member');
        const data = await store.leaveAndBlockGroup({
          uid,
          chatId,
          displayName,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/admin/me — returns { isAdmin: boolean } (never exposes ADMIN_UIDS)
  router.get(
    '/admin/me',
    authMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      res.json({ ok: true, data: { isAdmin: checkAdmin(req.uid) } });
    }
  );

  // GET /api/admin/queue — admin only
  router.get(
    '/admin/queue',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!checkAdmin(req.uid)) {
          throw new AppError('forbidden', 'Admin privileges are required.', 403);
        }
        const data = await store.getAdminQueue({ nowMs: nowFn() });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/admin/reports/:id {action} — admin only
  router.post(
    '/admin/reports/:id',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!checkAdmin(req.uid)) {
          throw new AppError('forbidden', 'Admin privileges are required.', 403);
        }
        const reportId = req.params.id;
        if (!isValidEntityId(reportId)) {
          throw new AppError('validation_error', 'Invalid report id.', 400);
        }
        const parsed = adminReportActionSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid moderation action.',
            400
          );
        }

        const data = await store.applyAdminReportAction({
          adminUid: req.uid!,
          reportId,
          action: parsed.data.action,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/admin/listings/:id {action: 'approve_listing' | 'remove_listing'} — admin only
  router.post(
    '/admin/listings/:id',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!checkAdmin(req.uid)) {
          throw new AppError('forbidden', 'Admin privileges are required.', 403);
        }
        const listingId = req.params.id;
        if (!isValidEntityId(listingId)) {
          throw new AppError('validation_error', 'Invalid listing id.', 400);
        }
        const action = (req.body as { action?: unknown } | undefined)?.action;
        if (action !== 'approve_listing' && action !== 'remove_listing') {
          throw new AppError(
            'validation_error',
            "Action must be 'approve_listing' or 'remove_listing'.",
            400
          );
        }

        const data = await store.applyAdminListingAction({
          adminUid: req.uid!,
          listingId,
          action,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
