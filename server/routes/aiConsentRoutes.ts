import crypto from 'node:crypto';
import express from 'express';
import type { NextFunction, RequestHandler, Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import type {
  AiConsentChoice,
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  ApprovalItemDoc,
  ChatAiConsentSummary,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  ConsentDoc,
  FirestoreTimestamp,
  MessageDoc,
  ProfileDoc,
  RemoveChatAiResponse,
  TickExpirySummary,
  UserDoc,
} from '../../src/types';
import {
  APPROVAL_EXPIRY_MS,
  buildConsentApprovalId,
  canRemoveAiFromChat,
  computeChatHasAI,
  computeChatHasPendingAI,
  evaluateInitialConsents,
  formatActiveJoinSystemMessage,
  formatDeclinedJoinSystemMessage,
  formatExpiredJoinSystemMessage,
  formatPendingAddSystemMessage,
  formatWithdrawSystemMessage,
  haveAllMembersConsented,
  isAiNameTakenInChat,
  toMillis,
} from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { buildDirectChatId, canManageGroup, isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';

const addAiSchema = z.object({
  aiId: z.string().trim().min(1).max(128),
});

const consentAnswerSchema = z.object({
  answer: z.enum(['yes', 'no']),
});

function buildSystemMessage(
  actorUid: string,
  text: string,
  now: FirestoreTimestamp
): MessageDoc {
  const blockId = `sys_${crypto.randomBytes(6).toString('hex')}`;
  return {
    senderId: actorUid,
    aiId: null,
    kind: 'system',
    blocks: [{ id: blockId, type: 'text', text }],
    replyTo: null,
    clientId: blockId,
    createdAt: now,
    editedAt: null,
    deletedAt: null,
    aiHandled: true,
  };
}

export interface AiConsentStore {
  getProfile(uid: string): Promise<ProfileDoc | null>;
  addAiToChat(params: {
    chatId: string;
    aiId: string;
    callerUid: string;
    callerName: string;
    nowMs: number;
  }): Promise<ChatAiConsentSummary>;
  answerConsent(params: {
    chatId: string;
    aiId: string;
    uid: string;
    memberName: string;
    answer: 'yes' | 'no';
    nowMs: number;
  }): Promise<ChatAiConsentSummary>;
  withdrawConsent(params: {
    chatId: string;
    aiId: string;
    uid: string;
    memberName: string;
    nowMs: number;
  }): Promise<ChatAiConsentSummary>;
  removeAiFromChat(params: {
    chatId: string;
    aiId: string;
    actorUid: string;
    actorName: string;
    nowMs: number;
  }): Promise<RemoveChatAiResponse>;
  expirePendingConsents(nowMs: number): Promise<TickExpirySummary>;
}

export const firestoreAiConsentStore: AiConsentStore = {
  async getProfile(uid) {
    const snap = await db.collection('profiles').doc(uid).get();
    return snap.exists ? (snap.data() as ProfileDoc) : null;
  },

  async addAiToChat({ chatId, aiId, callerUid, callerName, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const callerMemberRef = chatRef.collection('members').doc(callerUid);
    const chatAisCol = chatRef.collection('ais');
    const aiRef = db.collection('ais').doc(aiId);
    const aiPublicRef = db.collection('ai_public').doc(aiId);
    const aiPrivateRef = db.collection('ai_private').doc(aiId);

    return db.runTransaction(async (tx) => {
      const [chatSnap, callerMemberSnap, chatAisSnap, aiSnap, aiPublicSnap, aiPrivateSnap] =
        await Promise.all([
          tx.get(chatRef),
          tx.get(callerMemberRef),
          tx.get(chatAisCol),
          tx.get(aiRef),
          tx.get(aiPublicRef),
          tx.get(aiPrivateRef),
        ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind === 'ai') {
        throw new AppError(
          'invalid_chat_kind',
          'You cannot add another AI to a private AI chat.',
          400
        );
      }
      if (!callerMemberSnap.exists || !chat.memberUids.includes(callerUid)) {
        throw new AppError('forbidden', 'You must be a member of this chat to add an AI.', 403);
      }
      const callerMember = callerMemberSnap.data() as ChatMemberDoc;
      if (chat.kind === 'group' && chat.rules?.onlyAdminsAddAIs && !canManageGroup(callerMember.role)) {
        throw new AppError(
          'forbidden',
          'Only group admins or owners can add AIs to this chat.',
          403
        );
      }

      if (!aiSnap.exists || !aiPublicSnap.exists || !aiPrivateSnap.exists) {
        throw new AppError('not_found', 'AI not found.', 404);
      }
      const aiDoc = aiSnap.data() as AiDoc;
      if (aiDoc.status !== 'active') {
        throw new AppError('not_found', 'AI not found.', 404);
      }
      if (aiDoc.ownerId !== callerUid) {
        throw new AppError('forbidden', 'You can only add AIs that you own.', 403);
      }

      const aiPublic = aiPublicSnap.data() as AiPublicDoc;
      const aiPrivate = aiPrivateSnap.data() as AiPrivateDoc;
      const aiName = aiPublic.name.trim() || 'AI';

      const existingAis = chatAisSnap.docs.map((d) => ({
        id: d.id,
        data: d.data() as ChatAiDoc,
      }));
      const existingSameAi = existingAis.find((e) => e.id === aiId);
      if (
        existingSameAi &&
        (existingSameAi.data.status === 'active' || existingSameAi.data.status === 'pending')
      ) {
        throw new AppError(
          'already_in_chat',
          `${aiName} is already ${existingSameAi.data.status === 'pending' ? 'waiting for consent' : 'in this chat'}.`,
          409
        );
      }

      if (
        isAiNameTakenInChat(
          aiName,
          aiId,
          existingAis.map((e) => ({
            aiId: e.id,
            aiName: e.data.aiName,
            status: e.data.status,
          }))
        )
      ) {
        throw new AppError(
          'name_taken',
          `Another AI named ${aiName} is already in this chat.`,
          409
        );
      }

      // Read member privacy + DM favourite status for group chats only
      // (In DMs, every other member is ALWAYS asked.)
      const otherUids = chat.memberUids.filter((u) => u !== callerUid);
      const memberPreferences: Record<
        string,
        { aisJoinMyChats?: UserDoc['privacy']['aisJoinMyChats']; favouritedOwnerDm?: boolean }
      > = {};

      if (chat.kind === 'group' && otherUids.length > 0) {
        const prefReads = await Promise.all(
          otherUids.map(async (memberUid) => {
            const dmChatId = buildDirectChatId(memberUid, callerUid);
            const [uSnap, dmMemberSnap] = await Promise.all([
              tx.get(db.collection('users').doc(memberUid)),
              tx.get(
                db
                  .collection('chats')
                  .doc(dmChatId)
                  .collection('members')
                  .doc(memberUid)
              ),
            ]);
            const uData = uSnap.exists ? (uSnap.data() as UserDoc) : null;
            const dmMember = dmMemberSnap.exists
              ? (dmMemberSnap.data() as ChatMemberDoc)
              : null;
            return {
              memberUid,
              aisJoinMyChats: uData?.privacy?.aisJoinMyChats ?? 'ask',
              favouritedOwnerDm: Boolean(dmMember?.favourite),
            };
          })
        );
        for (const row of prefReads) {
          memberPreferences[row.memberUid] = {
            aisJoinMyChats: row.aisJoinMyChats,
            favouritedOwnerDm: row.favouritedOwnerDm,
          };
        }
      }

      const evaluated = evaluateInitialConsents({
        chatKind: chat.kind,
        memberUids: chat.memberUids,
        ownerUid: callerUid,
        memberPreferences,
      });

      const now = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      const expiresAtMs = evaluated.allAgreed ? null : nowMs + APPROVAL_EXPIRY_MS;
      const expiresAt =
        expiresAtMs !== null
          ? (Timestamp.fromMillis(expiresAtMs) as unknown as FirestoreTimestamp)
          : null;

      const chatAiDoc: ChatAiDoc = {
        aiId,
        aiName,
        ownerId: callerUid,
        addedBy: callerUid,
        status: evaluated.allAgreed ? 'active' : 'pending',
        consents: evaluated.consents,
        activeSince: evaluated.allAgreed ? now : null,
        requestedAt: now,
        expiresAt,
        declinedReason: null,
        removedAt: null,
        removedBy: null,
        triggerMode: aiPrivate.defaultTrigger || 'mention',
        keywords: [],
        schedule: null,
        approvalPolicy: 'unapproved',
        approvedUids: [callerUid],
        memoryOn: Boolean(aiPrivate.memoryDefault),
        botMode: {
          on: false,
          startConversations: false,
          createTasks: false,
          reactVotes: false,
          replyUnaddressed: false,
          postsPerDay: 0,
        },
        mutedUids: [],
      };

      const nextAisList = [
        ...existingAis.filter((e) => e.id !== aiId).map((e) => e.data),
        chatAiDoc,
      ];
      const nextHasAI = computeChatHasAI(nextAisList);
      const nextHasPendingAI = computeChatHasPendingAI(nextAisList);

      const sysText = evaluated.allAgreed
        ? formatActiveJoinSystemMessage(aiName)
        : formatPendingAddSystemMessage(callerName, aiName, evaluated.pendingUids.length);

      tx.set(chatAisCol.doc(aiId), chatAiDoc);
      tx.update(chatRef, {
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: callerName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(callerUid, sysText, now));

      // Write consent ledger records for owner and auto-approved members
      for (const agreedUid of [callerUid, ...evaluated.autoApprovedUids]) {
        const consentDoc: ConsentDoc = {
          uid: agreedUid,
          type: agreedUid === callerUid ? 'ai_join_owner' : 'ai_join_auto_favourite',
          chatId,
          aiId,
          grantedAt: now,
          revokedAt: null,
        };
        tx.set(db.collection('consents').doc(), consentDoc);
      }

      // Create consent approval items for each pending member
      const approvalId = buildConsentApprovalId(chatId, aiId);
      for (const pendingUid of evaluated.pendingUids) {
        const approvalDoc: ApprovalItemDoc = {
          kind: 'consent',
          requesterUid: callerUid,
          aiId,
          chatId,
          messageId: null,
          snippet: `${callerName} wants to add ${aiName} to ${chat.title || 'this chat'}.`,
          status: 'pending',
          createdAt: now,
          decidedAt: null,
          expiresAt: expiresAt!,
        };
        tx.set(
          db.collection('approvals').doc(pendingUid).collection('items').doc(approvalId),
          approvalDoc
        );
      }

      return {
        chatId,
        aiId,
        aiName,
        ownerId: callerUid,
        status: chatAiDoc.status,
        consents: chatAiDoc.consents,
        activeSinceMs: evaluated.allAgreed ? nowMs : null,
        expiresAtMs,
        pendingUids: evaluated.pendingUids,
        hasAI: nextHasAI,
      };
    });
  },

  async answerConsent({ chatId, aiId, uid, memberName, answer, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const chatAisCol = chatRef.collection('ais');
    const chatAiRef = chatAisCol.doc(aiId);
    const approvalId = buildConsentApprovalId(chatId, aiId);

    const outcome = await db.runTransaction(async (tx) => {
      const [chatSnap, chatAiSnap, chatAisSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(chatAiRef),
        tx.get(chatAisCol),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (!chatAiSnap.exists) {
        throw new AppError('not_found', 'AI membership request not found.', 404);
      }

      const chatAi = chatAiSnap.data() as ChatAiDoc;
      const aiName = chatAi.aiName || 'AI';

      if (chatAi.status === 'declined' || chatAi.status === 'removed') {
        throw new AppError(
          'consent_closed',
          `This consent request for ${aiName} is already closed.`,
          409
        );
      }

      // Read approval docs for all current members BEFORE any writes
      const approvalRefs = chat.memberUids.map((mUid) => ({
        uid: mUid,
        ref: db.collection('approvals').doc(mUid).collection('items').doc(approvalId),
      }));
      const approvalSnaps = await Promise.all(approvalRefs.map((a) => tx.get(a.ref)));

      const now = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

      // Check expiry for pending AI join requests
      if (
        chatAi.status === 'pending' &&
        chatAi.expiresAt &&
        toMillis(chatAi.expiresAt) > 0 &&
        toMillis(chatAi.expiresAt) <= nowMs
      ) {
        const expiredAi: ChatAiDoc = {
          ...chatAi,
          status: 'declined',
          declinedReason: 'expired',
          activeSince: null,
        };
        const allOtherAis = chatAisSnap.docs
          .filter((d) => d.id !== aiId)
          .map((d) => d.data() as ChatAiDoc);
        const nextList = [...allOtherAis, expiredAi];
        const nextHasAI = computeChatHasAI(nextList);
        const nextHasPendingAI = computeChatHasPendingAI(nextList);
        const sysText = formatExpiredJoinSystemMessage(aiName);

        tx.update(chatAiRef, {
          status: 'declined',
          declinedReason: 'expired',
          activeSince: null,
        });
        for (let i = 0; i < approvalRefs.length; i++) {
          const snap = approvalSnaps[i];
          if (snap.exists && (snap.data() as ApprovalItemDoc).status === 'pending') {
            tx.update(approvalRefs[i].ref, { status: 'expired', decidedAt: now });
          }
        }
        tx.update(chatRef, {
          hasAI: nextHasAI,
          hasPendingAI: nextHasPendingAI,
          lastMessageAt: now,
          lastPreview: { text: sysText, fromName: 'System', ai: false },
        });
        tx.set(chatRef.collection('messages').doc(), buildSystemMessage(uid, sysText, now));

        return { expired: true as const };
      }

      const nextConsents: Record<string, AiConsentChoice> = {
        ...(chatAi.consents || {}),
        [uid]: answer,
      };

      // Write consent ledger record
      const consentDoc: ConsentDoc = {
        uid,
        type: answer === 'yes' ? 'ai_join_yes' : 'ai_join_no',
        chatId,
        aiId,
        grantedAt: now,
        revokedAt: answer === 'no' ? now : null,
      };
      tx.set(db.collection('consents').doc(), consentDoc);

      // Update caller's approval doc if present
      const callerApprovalIdx = approvalRefs.findIndex((a) => a.uid === uid);
      if (callerApprovalIdx !== -1) {
        const callerApprovalSnap = approvalSnaps[callerApprovalIdx];
        if (
          callerApprovalSnap.exists &&
          (callerApprovalSnap.data() as ApprovalItemDoc).status === 'pending'
        ) {
          tx.update(approvalRefs[callerApprovalIdx].ref, {
            status: answer === 'yes' ? 'approved' : 'dismissed',
            decidedAt: now,
          });
        }
      }

      let nextStatus: ChatAiDoc['status'] = chatAi.status;
      let nextActiveSince: FirestoreTimestamp | null = chatAi.activeSince ?? null;
      let nextDeclinedReason = chatAi.declinedReason ?? null;
      let nextExpiresAt = chatAi.expiresAt ?? null;
      let sysText: string | null = null;

      if (chatAi.status === 'pending') {
        if (answer === 'no') {
          nextStatus = 'declined';
          nextActiveSince = null;
          nextDeclinedReason = 'declined';
          sysText = formatDeclinedJoinSystemMessage(aiName);

          // Dismiss any other members' remaining pending approval cards
          for (let i = 0; i < approvalRefs.length; i++) {
            if (i === callerApprovalIdx) continue;
            const snap = approvalSnaps[i];
            if (snap.exists && (snap.data() as ApprovalItemDoc).status === 'pending') {
              tx.update(approvalRefs[i].ref, { status: 'dismissed', decidedAt: now });
            }
          }
        } else if (haveAllMembersConsented(chat.memberUids, nextConsents)) {
          nextStatus = 'active';
          nextActiveSince = now;
          nextExpiresAt = null;
          sysText = formatActiveJoinSystemMessage(aiName);
        }
      } else if (chatAi.status === 'active') {
        // Newcomer (or previously withdrawn member) answering consent for an already-active AI
        sysText =
          answer === 'yes'
            ? `${memberName} agreed to ${aiName}`
            : `${memberName} opted out of ${aiName} · ${aiName} will not read or answer their messages`;
      }

      const updatedAiDoc: ChatAiDoc = {
        ...chatAi,
        status: nextStatus,
        consents: nextConsents,
        activeSince: nextActiveSince,
        declinedReason: nextDeclinedReason,
        expiresAt: nextExpiresAt,
      };

      const allOtherAis = chatAisSnap.docs
        .filter((d) => d.id !== aiId)
        .map((d) => d.data() as ChatAiDoc);
      const nextList = [...allOtherAis, updatedAiDoc];
      const nextHasAI = computeChatHasAI(nextList);
      const nextHasPendingAI = computeChatHasPendingAI(nextList);

      tx.update(chatAiRef, {
        status: nextStatus,
        consents: nextConsents,
        activeSince: nextActiveSince,
        declinedReason: nextDeclinedReason,
        expiresAt: nextExpiresAt,
      });

      if (sysText) {
        tx.update(chatRef, {
          hasAI: nextHasAI,
          hasPendingAI: nextHasPendingAI,
          lastMessageAt: now,
          lastPreview: {
            text: sysText,
            fromName: memberName,
            ai: false,
          },
        });
        tx.set(chatRef.collection('messages').doc(), buildSystemMessage(uid, sysText, now));
      } else {
        tx.update(chatRef, {
          hasAI: nextHasAI,
          hasPendingAI: nextHasPendingAI,
        });
      }

      const pendingUids = chat.memberUids.filter((mUid) => nextConsents[mUid] === 'pending');

      return {
        expired: false as const,
        summary: {
          chatId,
          aiId,
          aiName,
          ownerId: chatAi.ownerId,
          status: nextStatus,
          consents: nextConsents,
          activeSinceMs: nextActiveSince ? toMillis(nextActiveSince) : null,
          expiresAtMs: nextExpiresAt ? toMillis(nextExpiresAt) : null,
          pendingUids,
          hasAI: nextHasAI,
        },
      };
    });

    if (outcome.expired) {
      throw new AppError('consent_expired', 'This consent request has expired.', 410);
    }

    return outcome.summary;
  },

  async withdrawConsent({ chatId, aiId, uid, memberName, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const chatAisCol = chatRef.collection('ais');
    const chatAiRef = chatAisCol.doc(aiId);

    return db.runTransaction(async (tx) => {
      const [chatSnap, chatAiSnap, chatAisSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(chatAiRef),
        tx.get(chatAisCol),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind === 'ai') {
        throw new AppError(
          'invalid_chat_kind',
          'Consent withdrawal does not apply to a private AI chat.',
          400
        );
      }
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      }
      if (!chatAiSnap.exists) {
        throw new AppError('not_found', 'AI is not in this chat.', 404);
      }

      const chatAi = chatAiSnap.data() as ChatAiDoc;
      if (chatAi.status !== 'active') {
        throw new AppError(
          'ai_not_active',
          'You can only withdraw consent from an active AI in this chat.',
          409
        );
      }
      if (chatAi.consents?.[uid] !== 'yes') {
        throw new AppError(
          'not_consented',
          'You have not granted consent to this AI.',
          409
        );
      }

      const aiName = chatAi.aiName || 'AI';
      const now = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      const nextConsents: Record<string, AiConsentChoice> = {
        ...chatAi.consents,
        [uid]: 'no',
      };
      const updatedAiDoc: ChatAiDoc = {
        ...chatAi,
        consents: nextConsents,
      };
      const allOtherAis = chatAisSnap.docs
        .filter((d) => d.id !== aiId)
        .map((d) => d.data() as ChatAiDoc);
      const nextList = [...allOtherAis, updatedAiDoc];
      const nextHasAI = computeChatHasAI(nextList);
      const nextHasPendingAI = computeChatHasPendingAI(nextList);
      const sysText = formatWithdrawSystemMessage(memberName, aiName);

      tx.update(chatAiRef, { consents: nextConsents });
      tx.set(db.collection('consents').doc(), {
        uid,
        type: 'ai_join_withdraw',
        chatId,
        aiId,
        grantedAt: now,
        revokedAt: now,
      } satisfies ConsentDoc);
      tx.update(chatRef, {
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: memberName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(uid, sysText, now));

      return {
        chatId,
        aiId,
        aiName,
        ownerId: chatAi.ownerId,
        status: chatAi.status,
        consents: nextConsents,
        activeSinceMs: chatAi.activeSince ? toMillis(chatAi.activeSince) : null,
        expiresAtMs: null,
        pendingUids: chat.memberUids.filter((mUid) => nextConsents[mUid] === 'pending'),
        hasAI: nextHasAI,
      };
    });
  },

  async removeAiFromChat({ chatId, aiId, actorUid, actorName, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(actorUid);
    const chatAisCol = chatRef.collection('ais');
    const chatAiRef = chatAisCol.doc(aiId);
    const approvalId = buildConsentApprovalId(chatId, aiId);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap, chatAiSnap, chatAisSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(memberRef),
        tx.get(chatAiRef),
        tx.get(chatAisCol),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Chat not found.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind === 'ai') {
        throw new AppError(
          'invalid_chat_kind',
          'Cannot remove the AI from its private chat. Delete the AI instead.',
          400
        );
      }
      if (!chatAiSnap.exists) {
        throw new AppError('not_found', 'AI is not in this chat.', 404);
      }
      const chatAi = chatAiSnap.data() as ChatAiDoc;
      const aiName = chatAi.aiName || 'AI';

      const actorRole = memberSnap.exists ? (memberSnap.data() as ChatMemberDoc).role : null;
      if (
        !canRemoveAiFromChat({
          actorUid,
          actorRole,
          aiOwnerUid: chatAi.ownerId,
        })
      ) {
        throw new AppError(
          'forbidden',
          'Only the AI owner or a chat admin/owner can remove this AI.',
          403
        );
      }

      if (chatAi.status === 'removed') {
        const allAis = chatAisSnap.docs.map((d) => d.data() as ChatAiDoc);
        return {
          chatId,
          aiId,
          aiName,
          status: 'removed',
          hasAI: computeChatHasAI(allAis),
          alreadyRemoved: true,
        };
      }

      const approvalRefs = chat.memberUids.map((mUid) =>
        db.collection('approvals').doc(mUid).collection('items').doc(approvalId)
      );
      const approvalSnaps = await Promise.all(approvalRefs.map((ref) => tx.get(ref)));

      const now = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      const removedAi: ChatAiDoc = {
        ...chatAi,
        status: 'removed',
        activeSince: null,
        removedAt: now,
        removedBy: actorUid,
      };
      const otherAis = chatAisSnap.docs
        .filter((d) => d.id !== aiId)
        .map((d) => d.data() as ChatAiDoc);
      const nextList = [...otherAis, removedAi];
      const nextHasAI = computeChatHasAI(nextList);
      const nextHasPendingAI = computeChatHasPendingAI(nextList);
      const sysText = `${actorName} removed ${aiName} from the chat`;

      tx.update(chatAiRef, {
        status: 'removed',
        activeSince: null,
        removedAt: now,
        removedBy: actorUid,
      });

      for (let i = 0; i < approvalRefs.length; i++) {
        const snap = approvalSnaps[i];
        if (snap.exists && (snap.data() as ApprovalItemDoc).status === 'pending') {
          tx.update(approvalRefs[i], { status: 'dismissed', decidedAt: now });
        }
      }

      tx.update(chatRef, {
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: actorName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(actorUid, sysText, now));

      return {
        chatId,
        aiId,
        aiName,
        status: 'removed',
        hasAI: nextHasAI,
      };
    });
  },

  async expirePendingConsents(nowMs) {
    const pendingChatsSnap = await db
      .collection('chats')
      .where('hasPendingAI', '==', true)
      .limit(100)
      .get();

    const expiredAis: Array<{ chatId: string; aiId: string }> = [];

    for (const chatDocSnap of pendingChatsSnap.docs) {
      const chatId = chatDocSnap.id;
      const chatRef = chatDocSnap.ref;
      const chatAisCol = chatRef.collection('ais');

      await db.runTransaction(async (tx) => {
        const [freshChatSnap, aisSnap] = await Promise.all([tx.get(chatRef), tx.get(chatAisCol)]);
        if (!freshChatSnap.exists) return;
        const chat = freshChatSnap.data() as ChatDoc;

        const aiDocs = aisSnap.docs.map((d) => ({
          id: d.id,
          ref: d.ref,
          data: d.data() as ChatAiDoc,
        }));

        const pendingJoinExpired = aiDocs.filter(
          (a) =>
            a.data.status === 'pending' &&
            a.data.expiresAt &&
            toMillis(a.data.expiresAt) > 0 &&
            toMillis(a.data.expiresAt) <= nowMs
        );

        const activeWithPendingMembers = aiDocs.filter(
          (a) =>
            a.data.status === 'active' &&
            Object.values(a.data.consents || {}).some((c) => c === 'pending')
        );

        // Read all relevant approval docs before writes
        const pendingApprovalReads: Array<{
          aiId: string;
          uid: string;
          ref: FirebaseFirestore.DocumentReference;
        }> = [];

        for (const expired of pendingJoinExpired) {
          const approvalId = buildConsentApprovalId(chatId, expired.id);
          for (const mUid of chat.memberUids) {
            pendingApprovalReads.push({
              aiId: expired.id,
              uid: mUid,
              ref: db.collection('approvals').doc(mUid).collection('items').doc(approvalId),
            });
          }
        }
        for (const activeAi of activeWithPendingMembers) {
          const approvalId = buildConsentApprovalId(chatId, activeAi.id);
          for (const [mUid, choice] of Object.entries(activeAi.data.consents || {})) {
            if (choice === 'pending') {
              pendingApprovalReads.push({
                aiId: activeAi.id,
                uid: mUid,
                ref: db.collection('approvals').doc(mUid).collection('items').doc(approvalId),
              });
            }
          }
        }

        const approvalSnaps = await Promise.all(
          pendingApprovalReads.map((item) => tx.get(item.ref))
        );

        const now = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
        const updatedMap = new Map<string, ChatAiDoc>(aiDocs.map((a) => [a.id, { ...a.data }]));
        let latestSysText: string | null = null;

        for (const expired of pendingJoinExpired) {
          const aiName = expired.data.aiName || 'AI';
          const sysText = formatExpiredJoinSystemMessage(aiName);
          latestSysText = sysText;
          updatedMap.set(expired.id, {
            ...expired.data,
            status: 'declined',
            declinedReason: 'expired',
            activeSince: null,
          });
          tx.update(expired.ref, {
            status: 'declined',
            declinedReason: 'expired',
            activeSince: null,
          });
          tx.set(chatRef.collection('messages').doc(), buildSystemMessage('system', sysText, now));
          expiredAis.push({ chatId, aiId: expired.id });
        }

        // Expire pending approvals for expired joins and expired newcomer consents
        const activeConsentsMutated = new Set<string>();
        for (let i = 0; i < pendingApprovalReads.length; i++) {
          const readItem = pendingApprovalReads[i];
          const snap = approvalSnaps[i];
          if (!snap.exists) continue;
          const approvalData = snap.data() as ApprovalItemDoc;
          if (approvalData.status !== 'pending') continue;

          const isExpiredJoin = pendingJoinExpired.some((e) => e.id === readItem.aiId);
          const isApprovalExpired =
            toMillis(approvalData.expiresAt) > 0 && toMillis(approvalData.expiresAt) <= nowMs;

          if (isExpiredJoin || isApprovalExpired) {
            tx.update(readItem.ref, { status: 'expired', decidedAt: now });
            if (!isExpiredJoin) {
              const target = updatedMap.get(readItem.aiId);
              if (target && target.status === 'active' && target.consents?.[readItem.uid] === 'pending') {
                target.consents = { ...target.consents, [readItem.uid]: 'no' };
                activeConsentsMutated.add(readItem.aiId);
                expiredAis.push({ chatId, aiId: readItem.aiId });
              }
            }
          }
        }

        for (const mutatedAiId of activeConsentsMutated) {
          const docEntry = aiDocs.find((a) => a.id === mutatedAiId);
          const nextData = updatedMap.get(mutatedAiId);
          if (docEntry && nextData) {
            tx.update(docEntry.ref, { consents: nextData.consents });
          }
        }

        const nextList = Array.from(updatedMap.values());
        const nextHasAI = computeChatHasAI(nextList);
        const nextHasPendingAI = computeChatHasPendingAI(nextList);

        if (latestSysText) {
          tx.update(chatRef, {
            hasAI: nextHasAI,
            hasPendingAI: nextHasPendingAI,
            lastMessageAt: now,
            lastPreview: {
              text: latestSysText,
              fromName: 'System',
              ai: false,
            },
          });
        } else if (
          Boolean(chat.hasAI) !== nextHasAI ||
          Boolean(chat.hasPendingAI) !== nextHasPendingAI
        ) {
          tx.update(chatRef, {
            hasAI: nextHasAI,
            hasPendingAI: nextHasPendingAI,
          });
        }
      });
    }

    return {
      expiredCount: expiredAis.length,
      expiredAis,
    };
  },
};

export interface AiConsentRouterDeps {
  store?: AiConsentStore;
  authMiddleware?: RequestHandler;
  now?: () => number;
}

export function createAiConsentRouter(deps: AiConsentRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreAiConsentStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.now ?? (() => Date.now());

  const router = express.Router();

  async function resolveDisplayName(uid: string, fallback = 'Member'): Promise<string> {
    const profile = await store.getProfile(uid);
    return profile?.displayName?.trim() || fallback;
  }

  // POST /api/chats/:id/ais/add {aiId}
  router.post(
    '/chats/:id/ais/add',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const parsed = addAiSchema.safeParse(req.body);
        if (!parsed.success || !isValidEntityId(parsed.data.aiId)) {
          throw new AppError('validation_error', 'A valid aiId is required.', 400);
        }

        const callerUid = req.uid!;
        const callerName = await resolveDisplayName(callerUid, req.user?.name || 'Member');
        const result = await store.addAiToChat({
          chatId,
          aiId: parsed.data.aiId,
          callerUid,
          callerName,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/ais/:aiId/consent {answer: 'yes' | 'no'}
  router.post(
    '/chats/:id/ais/:aiId/consent',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const aiId = req.params.aiId;
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat or AI id.', 400);
        }
        const parsed = consentAnswerSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError('validation_error', "Answer must be 'yes' or 'no'.", 400);
        }

        const uid = req.uid!;
        const memberName = await resolveDisplayName(uid, req.user?.name || 'Member');
        const result = await store.answerConsent({
          chatId,
          aiId,
          uid,
          memberName,
          answer: parsed.data.answer,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/ais/:aiId/withdraw
  router.post(
    '/chats/:id/ais/:aiId/withdraw',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const aiId = req.params.aiId;
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat or AI id.', 400);
        }

        const uid = req.uid!;
        const memberName = await resolveDisplayName(uid, req.user?.name || 'Member');
        const result = await store.withdrawConsent({
          chatId,
          aiId,
          uid,
          memberName,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/ais/:aiId/remove
  router.post(
    '/chats/:id/ais/:aiId/remove',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const aiId = req.params.aiId;
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat or AI id.', 400);
        }

        const actorUid = req.uid!;
        const actorName = await resolveDisplayName(actorUid, req.user?.name || 'Member');
        const result = await store.removeAiFromChat({
          chatId,
          aiId,
          actorUid,
          actorName,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
