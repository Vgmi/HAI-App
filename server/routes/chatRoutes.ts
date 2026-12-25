import crypto from 'node:crypto';
import express from 'express';
import type { NextFunction, RequestHandler, Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import {
  GROUP_MAX_MEMBERS,
  INVITE_EXPIRY_DAYS,
  INVITE_MAX_USES,
  PAGE_SIZE,
} from '../../src/config';
import type {
  AiConsentChoice,
  AiDoc,
  ApprovalItemDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  ChatMemberRole,
  FirestoreTimestamp,
  MessageDoc,
  ProfileDoc,
  UserDoc,
} from '../../src/types';
import {
  APPROVAL_EXPIRY_MS,
  buildConsentApprovalId,
  computeChatHasAI,
  computeChatHasPendingAI,
  formatActiveJoinSystemMessage,
  haveAllMembersConsented,
} from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import {
  buildAiChatId,
  buildDirectChatId,
  canManageGroup,
  canRemoveMember,
  generateInviteCode,
  isValidEntityId,
  normalizeInviteCode,
  normalizeLookupUsername,
  validateChatMemberRole,
  validateChatSettingsPatch,
  validateGroupMemberUids,
  validateGroupTitle,
} from '../lib/chatValidation';
import { isContact } from '../lib/contacts';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';

export function timestampToMillis(ts: unknown): number {
  if (ts == null) return 0;
  if (typeof ts === 'number') return ts;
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

function buildDefaultChatRules(): ChatDoc['rules'] {
  return {
    aiMentionOnly: true,
    quietHours: { on: false, start: '23:00', end: '08:00' },
    allowFights: true,
    onlyAdminsAddAIs: false,
    aiPerHour: 15,
    instructions: '',
  };
}

function buildDefaultSummaries(): ChatDoc['summaries'] {
  return {
    on: false,
    time: '20:00',
    writerAiId: null,
    includeVotes: true,
  };
}

function buildMemberDoc(role: ChatMemberRole, now: FirestoreTimestamp): ChatMemberDoc {
  return {
    role,
    joinedAt: now,
    clearedAt: null,
    lastReadAt: now,
    muted: false,
    pinned: false,
    favourite: false,
    archived: false,
  };
}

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

export interface AiChatLookup {
  ownerId: string;
  status: 'active' | 'deleted' | 'suspended';
  name: string;
}

export interface ChatStore {
  hasBlockBetween(uidA: string, uidB: string): Promise<boolean>;
  hasBlocked(blockerUid: string, targetUid: string): Promise<boolean>;
  getUser(uid: string): Promise<UserDoc | null>;
  getProfile(uid: string): Promise<ProfileDoc | null>;
  lookupUsername(lowercase: string): Promise<{ uid: string; profile: ProfileDoc } | null>;
  getAi(aiId: string): Promise<AiChatLookup | null>;
  createOrGetDirectChat(params: {
    chatId: string;
    callerUid: string;
    otherUid: string;
    callerName: string;
    otherName: string;
  }): Promise<{ chatId: string; existing: boolean }>;
  createGroupChat(params: {
    title: string;
    creatorUid: string;
    creatorName: string;
    acceptedMembers: Array<{ uid: string; name: string }>;
  }): Promise<{ chatId: string }>;
  createOrGetAiChat(params: {
    chatId: string;
    ownerUid: string;
    aiId: string;
    aiName: string;
  }): Promise<{ chatId: string; existing: boolean }>;
  createInvite(params: {
    chatId: string;
    actorUid: string;
    codeGenerator: () => string;
    expiryDays: number;
    maxUses: number;
  }): Promise<{ code: string; expiresAt: string; maxUses: number }>;
  joinByInvite(params: {
    code: string;
    uid: string;
    displayName: string;
  }): Promise<{ chatId: string; alreadyMember: boolean }>;
  leaveGroup(params: {
    chatId: string;
    uid: string;
    displayName: string;
  }): Promise<{ chatId: string }>;
  setMemberRole(params: {
    chatId: string;
    actorUid: string;
    actorName: string;
    targetUid: string;
    targetName: string;
    role: ChatMemberRole;
  }): Promise<{ chatId: string; uid: string; role: ChatMemberRole }>;
  removeMember(params: {
    chatId: string;
    actorUid: string;
    actorName: string;
    targetUid: string;
    targetName: string;
  }): Promise<{ chatId: string; removedUid: string }>;
  updateChatSettings(params: {
    chatId: string;
    actorUid: string;
    actorName: string;
    title: string;
  }): Promise<{ chatId: string; title: string }>;
  clearChatForMember(params: { chatId: string; uid: string }): Promise<{ chatId: string; clearedAt: string }>;
  markAllChatsRead(params: {
    uid: string;
    maxChats: number;
  }): Promise<{ updatedChatIds: string[]; updatedCount: number }>;
}

const firestoreChatStore: ChatStore = {
  async hasBlockBetween(uidA, uidB) {
    const [aBlocksB, bBlocksA] = await Promise.all([
      db.collection('blocks').doc(uidA).collection('items').doc(uidB).get(),
      db.collection('blocks').doc(uidB).collection('items').doc(uidA).get(),
    ]);
    return aBlocksB.exists || bBlocksA.exists;
  },

  async hasBlocked(blockerUid, targetUid) {
    const snap = await db.collection('blocks').doc(blockerUid).collection('items').doc(targetUid).get();
    return snap.exists;
  },

  async getUser(uid) {
    const snap = await db.collection('users').doc(uid).get();
    return snap.exists ? (snap.data() as UserDoc) : null;
  },

  async getProfile(uid) {
    const snap = await db.collection('profiles').doc(uid).get();
    return snap.exists ? (snap.data() as ProfileDoc) : null;
  },

  async lookupUsername(lowercase) {
    const unameSnap = await db.collection('usernames').doc(lowercase).get();
    if (!unameSnap.exists) return null;
    const uid = (unameSnap.data() as { uid?: unknown })?.uid;
    if (typeof uid !== 'string' || !uid) return null;
    const profSnap = await db.collection('profiles').doc(uid).get();
    if (!profSnap.exists) return null;
    const profile = profSnap.data() as ProfileDoc;
    if (profile.deleted) return null;
    return { uid, profile };
  },

  async getAi(aiId) {
    const [aiSnap, pubSnap] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
    ]);
    if (!aiSnap.exists) return null;
    const aiData = aiSnap.data() as AiDoc;
    const pubData = pubSnap.exists ? (pubSnap.data() as { name?: unknown }) : null;
    const name = typeof pubData?.name === 'string' && pubData.name.trim() ? pubData.name.trim() : 'AI';
    return {
      ownerId: aiData.ownerId,
      status: aiData.status,
      name,
    };
  },

  async createOrGetDirectChat({ chatId, callerUid, otherUid, callerName, otherName }) {
    const chatRef = db.collection('chats').doc(chatId);
    return db.runTransaction(async (tx) => {
      const existingSnap = await tx.get(chatRef);
      if (existingSnap.exists) {
        return { chatId, existing: true };
      }

      const now = Timestamp.now();
      const memberUids = [callerUid, otherUid];
      const chatDoc: ChatDoc = {
        kind: 'dm',
        title: otherName,
        createdBy: callerUid,
        createdAt: now as unknown as FirestoreTimestamp,
        lastMessageAt: now as unknown as FirestoreTimestamp,
        lastPreview: {
          text: 'Direct chat started',
          fromName: callerName,
          ai: false,
        },
        memberUids,
        memberCount: memberUids.length,
        aiId: null,
        hasAI: false,
        hasPendingAI: false,
        rules: buildDefaultChatRules(),
        summaries: buildDefaultSummaries(),
      };

      tx.set(chatRef, chatDoc);
      tx.set(chatRef.collection('members').doc(callerUid), buildMemberDoc('member', now as unknown as FirestoreTimestamp));
      tx.set(chatRef.collection('members').doc(otherUid), buildMemberDoc('member', now as unknown as FirestoreTimestamp));
      const msgRef = chatRef.collection('messages').doc();
      tx.set(msgRef, buildSystemMessage(callerUid, `${callerName} started a direct chat`, now as unknown as FirestoreTimestamp));

      return { chatId, existing: false };
    });
  },

  async createGroupChat({ title, creatorUid, creatorName, acceptedMembers }) {
    const chatRef = db.collection('chats').doc();
    const chatId = chatRef.id;
    await db.runTransaction(async (tx) => {
      const now = Timestamp.now();
      const memberUids = [creatorUid, ...acceptedMembers.map((m) => m.uid)];
      const sysText =
        acceptedMembers.length > 0
          ? `${creatorName} created ${title} and added ${acceptedMembers.map((m) => m.name).join(', ')}`
          : `${creatorName} created ${title}`;

      const chatDoc: ChatDoc = {
        kind: 'group',
        title,
        createdBy: creatorUid,
        createdAt: now as unknown as FirestoreTimestamp,
        lastMessageAt: now as unknown as FirestoreTimestamp,
        lastPreview: {
          text: sysText,
          fromName: creatorName,
          ai: false,
        },
        memberUids,
        memberCount: memberUids.length,
        aiId: null,
        hasAI: false,
        hasPendingAI: false,
        rules: buildDefaultChatRules(),
        summaries: buildDefaultSummaries(),
      };

      tx.set(chatRef, chatDoc);
      tx.set(chatRef.collection('members').doc(creatorUid), buildMemberDoc('owner', now as unknown as FirestoreTimestamp));
      for (const m of acceptedMembers) {
        tx.set(chatRef.collection('members').doc(m.uid), buildMemberDoc('member', now as unknown as FirestoreTimestamp));
      }
      const msgRef = chatRef.collection('messages').doc();
      tx.set(msgRef, buildSystemMessage(creatorUid, sysText, now as unknown as FirestoreTimestamp));
    });

    return { chatId };
  },

  async createOrGetAiChat({ chatId, ownerUid, aiId, aiName }) {
    const chatRef = db.collection('chats').doc(chatId);
    return db.runTransaction(async (tx) => {
      const [existingSnap, aiPrivSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(db.collection('ai_private').doc(aiId)),
      ]);
      if (existingSnap.exists) {
        return { chatId, existing: true };
      }

      const memoryDefault = aiPrivSnap.exists
        ? Boolean((aiPrivSnap.data() as { memoryDefault?: boolean }).memoryDefault)
        : true;
      const now = Timestamp.now();
      const nowTs = now as unknown as FirestoreTimestamp;
      const sysText = `Private chat with ${aiName} started`;
      const chatDoc: ChatDoc = {
        kind: 'ai',
        title: aiName,
        createdBy: ownerUid,
        createdAt: nowTs,
        lastMessageAt: nowTs,
        lastPreview: {
          text: sysText,
          fromName: aiName,
          ai: true,
        },
        memberUids: [ownerUid],
        memberCount: 1,
        aiId,
        hasAI: true,
        hasPendingAI: false,
        rules: buildDefaultChatRules(),
        summaries: buildDefaultSummaries(),
      };

      const chatAiDoc: ChatAiDoc = {
        aiId,
        aiName,
        ownerId: ownerUid,
        addedBy: ownerUid,
        status: 'active',
        consents: { [ownerUid]: 'yes' },
        activeSince: nowTs,
        requestedAt: nowTs,
        expiresAt: null,
        declinedReason: null,
        removedAt: null,
        removedBy: null,
        triggerMode: 'always',
        keywords: [],
        schedule: null,
        approvalPolicy: 'nobody',
        approvedUids: [ownerUid],
        memoryOn: memoryDefault,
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

      tx.set(chatRef, chatDoc);
      tx.set(chatRef.collection('members').doc(ownerUid), buildMemberDoc('owner', nowTs));
      tx.set(chatRef.collection('ais').doc(aiId), chatAiDoc);
      const msgRef = chatRef.collection('messages').doc();
      tx.set(msgRef, buildSystemMessage(ownerUid, sysText, nowTs));

      return { chatId, existing: false };
    });
  },

  async createInvite({ chatId, actorUid, codeGenerator, expiryDays, maxUses }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(actorUid);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap] = await Promise.all([tx.get(chatRef), tx.get(memberRef)]);
      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Invite codes are only available for group chats.', 400);
      }
      if (!memberSnap.exists) throw new AppError('forbidden', 'You are not a member of this chat.', 403);
      const member = memberSnap.data() as ChatMemberDoc;
      if (!canManageGroup(member.role)) {
        throw new AppError('forbidden', 'Only group admins or owners can create invite codes.', 403);
      }

      let code = '';
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = codeGenerator();
        const invSnap = await tx.get(db.collection('invites').doc(candidate));
        if (!invSnap.exists) {
          code = candidate;
          break;
        }
      }
      if (!code) {
        throw new AppError('internal_error', 'Could not allocate an invite code. Try again.', 500);
      }

      const nowMs = Date.now();
      const expiresDate = new Date(nowMs + expiryDays * 24 * 60 * 60 * 1000);
      const expiresAt = Timestamp.fromDate(expiresDate);

      tx.set(db.collection('invites').doc(code), {
        chatId,
        createdBy: actorUid,
        expiresAt,
        maxUses,
        uses: 0,
      });

      return {
        code,
        expiresAt: expiresDate.toISOString(),
        maxUses,
      };
    });
  },

  async joinByInvite({ code, uid, displayName }) {
    const inviteRef = db.collection('invites').doc(code);

    return db.runTransaction(async (tx) => {
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists) {
        throw new AppError('invite_not_found', 'Invite code is invalid or no longer exists.', 404);
      }
      const invite = inviteSnap.data() as {
        chatId: string;
        createdBy: string;
        expiresAt: unknown;
        maxUses: number;
        uses: number;
      };

      const nowMs = Date.now();
      if (timestampToMillis(invite.expiresAt) <= nowMs) {
        throw new AppError('invite_expired', 'This invite code has expired.', 410);
      }
      if (invite.uses >= invite.maxUses) {
        throw new AppError('invite_exhausted', 'This invite code has reached its maximum uses.', 409);
      }

      const chatRef = db.collection('chats').doc(invite.chatId);
      const chatAisCol = chatRef.collection('ais');
      const projectsQuery = db.collection('projects').where('chatId', '==', invite.chatId);
      const [chatSnap, chatAisSnap, projectsSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(chatAisCol),
        tx.get(projectsQuery),
      ]);

      if (!chatSnap.exists) {
        throw new AppError('not_found', 'Group chat no longer exists.', 404);
      }
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Invite does not point to a group chat.', 400);
      }

      if (chat.memberUids.includes(uid)) {
        return { chatId: invite.chatId, alreadyMember: true };
      }

      const [groupBlockSnap, groupBanSnap] = await Promise.all([
        tx.get(db.collection('blocks').doc(uid).collection('items').doc(invite.chatId)),
        tx.get(db.collection('bans').doc(`${invite.chatId}_${uid}`)),
      ]);
      if (groupBlockSnap.exists || groupBanSnap.exists) {
        throw new AppError('cannot_add', 'Cannot add to this group.', 403);
      }

      if (chat.memberUids.length >= GROUP_MAX_MEMBERS) {
        throw new AppError('group_full', `This group already has ${GROUP_MAX_MEMBERS} members.`, 409);
      }

      const now = Timestamp.now();
      const nowTs = now as unknown as FirestoreTimestamp;
      const expiresAt = Timestamp.fromMillis(nowMs + APPROVAL_EXPIRY_MS) as unknown as FirestoreTimestamp;
      const nextMemberUids = [...chat.memberUids, uid];
      const sysText = `${displayName} joined via invite code`;

      // Task 12: When a new person joins a chat that has active (or pending) AIs,
      // send consent requests and ensure no AI reads their messages until they say 'yes'.
      const updatedAis: ChatAiDoc[] = [];
      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        if (aiData.status === 'active' || aiData.status === 'pending') {
          const choice: AiConsentChoice = aiData.ownerId === uid ? 'yes' : 'pending';
          const nextConsents: Record<string, AiConsentChoice> = {
            ...(aiData.consents || {}),
            [uid]: choice,
          };
          tx.update(aiDocSnap.ref, { consents: nextConsents });
          updatedAis.push({ ...aiData, consents: nextConsents });

          if (choice === 'pending') {
            const aiName = aiData.aiName || 'AI';
            const approvalId = buildConsentApprovalId(invite.chatId, aiDocSnap.id);
            const approvalDoc: ApprovalItemDoc = {
              kind: 'consent',
              requesterUid: aiData.ownerId,
              aiId: aiDocSnap.id,
              chatId: invite.chatId,
              messageId: null,
              snippet: `${aiName} is in ${chat.title || 'this chat'}. Allow ${aiName} to read your messages?`,
              status: 'pending',
              createdAt: nowTs,
              decidedAt: null,
              expiresAt,
            };
            tx.set(
              db.collection('approvals').doc(uid).collection('items').doc(approvalId),
              approvalDoc
            );
          }
        } else {
          updatedAis.push(aiData);
        }
      }

      const nextHasAI = computeChatHasAI(updatedAis);
      const nextHasPendingAI = computeChatHasPendingAI(updatedAis);

      tx.update(inviteRef, { uses: invite.uses + 1 });
      tx.update(chatRef, {
        memberUids: nextMemberUids,
        memberCount: nextMemberUids.length,
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: displayName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('members').doc(uid), buildMemberDoc('member', nowTs));
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(uid, sysText, nowTs));

      for (const projDoc of projectsSnap.docs) {
        tx.update(projDoc.ref, { memberUids: nextMemberUids, updatedAt: now });
      }

      return { chatId: invite.chatId, alreadyMember: false };
    });
  },

  async leaveGroup({ chatId, uid, displayName }) {
    const chatRef = db.collection('chats').doc(chatId);
    const membersCol = chatRef.collection('members');
    const chatAisCol = chatRef.collection('ais');
    const projectsQuery = db.collection('projects').where('chatId', '==', chatId);

    await db.runTransaction(async (tx) => {
      const [chatSnap, membersSnap, chatAisSnap, projectsSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(membersCol),
        tx.get(chatAisCol),
        tx.get(projectsQuery),
      ]);

      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Only group chats can be left.', 400);
      }
      if (!chat.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this group.', 403);
      }

      const memberRoles = new Map<string, ChatMemberRole>();
      for (const d of membersSnap.docs) {
        memberRoles.set(d.id, (d.data() as ChatMemberDoc).role);
      }

      const callerRole = memberRoles.get(uid);
      const otherMemberUids = chat.memberUids.filter((m) => m !== uid);
      const otherOwnersCount = otherMemberUids.filter((m) => memberRoles.get(m) === 'owner').length;

      if (callerRole === 'owner' && otherOwnersCount === 0) {
        throw new AppError(
          'owner_required',
          'You are the last owner. Promote another member to owner before leaving.',
          409
        );
      }

      // Pre-read approval docs for departing member and any AIs owned by the departing member
      const approvalRefsToDismiss: FirebaseFirestore.DocumentReference[] = [];
      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        const approvalId = buildConsentApprovalId(chatId, aiDocSnap.id);
        if (aiData.ownerId === uid && (aiData.status === 'active' || aiData.status === 'pending')) {
          for (const mUid of chat.memberUids) {
            approvalRefsToDismiss.push(
              db.collection('approvals').doc(mUid).collection('items').doc(approvalId)
            );
          }
        } else if (aiData.status === 'pending' || aiData.status === 'active') {
          approvalRefsToDismiss.push(
            db.collection('approvals').doc(uid).collection('items').doc(approvalId)
          );
        }
      }
      const approvalSnaps = await Promise.all(approvalRefsToDismiss.map((ref) => tx.get(ref)));

      const now = Timestamp.now();
      const nowTs = now as unknown as FirestoreTimestamp;

      // Task 12: When a person leaves a chat, their AIs leave with them and hasAI stays exact
      const removedAiNames: string[] = [];
      const activatedAiNames: string[] = [];
      const nextAis: ChatAiDoc[] = [];

      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        if (aiData.ownerId === uid && (aiData.status === 'active' || aiData.status === 'pending')) {
          removedAiNames.push(aiData.aiName || 'AI');
          tx.update(aiDocSnap.ref, {
            status: 'removed',
            activeSince: null,
            removedAt: nowTs,
            removedBy: uid,
          });
          nextAis.push({ ...aiData, status: 'removed', activeSince: null });
        } else if (aiData.status === 'pending' || aiData.status === 'active') {
          const nextConsents = { ...(aiData.consents || {}) };
          delete nextConsents[uid];
          if (aiData.status === 'pending' && haveAllMembersConsented(otherMemberUids, nextConsents)) {
            activatedAiNames.push(aiData.aiName || 'AI');
            tx.update(aiDocSnap.ref, {
              status: 'active',
              consents: nextConsents,
              activeSince: nowTs,
              expiresAt: null,
            });
            nextAis.push({ ...aiData, status: 'active', consents: nextConsents, activeSince: nowTs });
          } else {
            tx.update(aiDocSnap.ref, { consents: nextConsents });
            nextAis.push({ ...aiData, consents: nextConsents });
          }
        } else {
          nextAis.push(aiData);
        }
      }

      for (let i = 0; i < approvalRefsToDismiss.length; i++) {
        const snap = approvalSnaps[i];
        if (snap.exists && (snap.data() as ApprovalItemDoc).status === 'pending') {
          tx.update(approvalRefsToDismiss[i], { status: 'dismissed', decidedAt: nowTs });
        }
      }

      const nextHasAI = computeChatHasAI(nextAis);
      const nextHasPendingAI = computeChatHasPendingAI(nextAis);
      const sysText =
        removedAiNames.length > 0
          ? `${displayName} left the group (${removedAiNames.join(', ')} also left)`
          : `${displayName} left the group`;

      tx.update(chatRef, {
        memberUids: otherMemberUids,
        memberCount: otherMemberUids.length,
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: displayName,
          ai: false,
        },
      });
      tx.delete(membersCol.doc(uid));
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(uid, sysText, nowTs));
      for (const aiName of activatedAiNames) {
        tx.set(
          chatRef.collection('messages').doc(),
          buildSystemMessage(uid, formatActiveJoinSystemMessage(aiName), nowTs)
        );
      }

      for (const projDoc of projectsSnap.docs) {
        tx.update(projDoc.ref, { memberUids: otherMemberUids, updatedAt: now });
      }
    });

    return { chatId };
  },

  async setMemberRole({ chatId, actorUid, actorName, targetUid, targetName, role }) {
    const chatRef = db.collection('chats').doc(chatId);
    const membersCol = chatRef.collection('members');

    await db.runTransaction(async (tx) => {
      const [chatSnap, membersSnap] = await Promise.all([tx.get(chatRef), tx.get(membersCol)]);
      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Roles only apply to group chats.', 400);
      }

      const memberRoles = new Map<string, ChatMemberRole>();
      for (const d of membersSnap.docs) {
        memberRoles.set(d.id, (d.data() as ChatMemberDoc).role);
      }

      const actorRole = memberRoles.get(actorUid);
      if (actorRole !== 'owner') {
        throw new AppError('forbidden', 'Only a group owner can change member roles.', 403);
      }
      const targetRole = memberRoles.get(targetUid);
      if (!targetRole) {
        throw new AppError('not_found', 'Target member not found in this group.', 404);
      }

      if (targetRole === 'owner' && role !== 'owner') {
        const remainingOwners = Array.from(memberRoles.entries()).filter(
          ([mUid, mRole]) => mUid !== targetUid && mRole === 'owner'
        ).length;
        if (remainingOwners === 0) {
          throw new AppError(
            'owner_required',
            'At least one owner is required in the group.',
            409
          );
        }
      }

      const now = Timestamp.now();
      const sysText = `${actorName} made ${targetName} ${role === 'member' ? 'a member' : `an ${role}`}`;
      tx.update(membersCol.doc(targetUid), { role });
      tx.update(chatRef, {
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: actorName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(actorUid, sysText, now as unknown as FirestoreTimestamp));
    });

    return { chatId, uid: targetUid, role };
  },

  async removeMember({ chatId, actorUid, actorName, targetUid, targetName }) {
    const chatRef = db.collection('chats').doc(chatId);
    const membersCol = chatRef.collection('members');
    const chatAisCol = chatRef.collection('ais');
    const projectsQuery = db.collection('projects').where('chatId', '==', chatId);

    await db.runTransaction(async (tx) => {
      const [chatSnap, actorSnap, targetSnap, chatAisSnap, projectsSnap] = await Promise.all([
        tx.get(chatRef),
        tx.get(membersCol.doc(actorUid)),
        tx.get(membersCol.doc(targetUid)),
        tx.get(chatAisCol),
        tx.get(projectsQuery),
      ]);

      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Members can only be removed from group chats.', 400);
      }
      if (!actorSnap.exists) throw new AppError('forbidden', 'You are not a member of this group.', 403);
      if (!targetSnap.exists || !chat.memberUids.includes(targetUid)) {
        throw new AppError('not_found', 'Target member is not in this group.', 404);
      }

      const actorRole = (actorSnap.data() as ChatMemberDoc).role;
      const targetRole = (targetSnap.data() as ChatMemberDoc).role;
      if (!canRemoveMember(actorRole, targetRole)) {
        throw new AppError('forbidden', 'You do not have permission to remove that member.', 403);
      }

      const approvalRefsToDismiss: FirebaseFirestore.DocumentReference[] = [];
      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        const approvalId = buildConsentApprovalId(chatId, aiDocSnap.id);
        if (aiData.ownerId === targetUid && (aiData.status === 'active' || aiData.status === 'pending')) {
          for (const mUid of chat.memberUids) {
            approvalRefsToDismiss.push(
              db.collection('approvals').doc(mUid).collection('items').doc(approvalId)
            );
          }
        } else if (aiData.status === 'pending' || aiData.status === 'active') {
          approvalRefsToDismiss.push(
            db.collection('approvals').doc(targetUid).collection('items').doc(approvalId)
          );
        }
      }
      const approvalSnaps = await Promise.all(approvalRefsToDismiss.map((ref) => tx.get(ref)));

      const nextMemberUids = chat.memberUids.filter((m) => m !== targetUid);
      const now = Timestamp.now();
      const nowTs = now as unknown as FirestoreTimestamp;

      // Task 12: When a person is removed from a chat, their AIs leave with them and hasAI stays exact
      const removedAiNames: string[] = [];
      const activatedAiNames: string[] = [];
      const nextAis: ChatAiDoc[] = [];

      for (const aiDocSnap of chatAisSnap.docs) {
        const aiData = aiDocSnap.data() as ChatAiDoc;
        if (aiData.ownerId === targetUid && (aiData.status === 'active' || aiData.status === 'pending')) {
          removedAiNames.push(aiData.aiName || 'AI');
          tx.update(aiDocSnap.ref, {
            status: 'removed',
            activeSince: null,
            removedAt: nowTs,
            removedBy: actorUid,
          });
          nextAis.push({ ...aiData, status: 'removed', activeSince: null });
        } else if (aiData.status === 'pending' || aiData.status === 'active') {
          const nextConsents = { ...(aiData.consents || {}) };
          delete nextConsents[targetUid];
          if (aiData.status === 'pending' && haveAllMembersConsented(nextMemberUids, nextConsents)) {
            activatedAiNames.push(aiData.aiName || 'AI');
            tx.update(aiDocSnap.ref, {
              status: 'active',
              consents: nextConsents,
              activeSince: nowTs,
              expiresAt: null,
            });
            nextAis.push({ ...aiData, status: 'active', consents: nextConsents, activeSince: nowTs });
          } else {
            tx.update(aiDocSnap.ref, { consents: nextConsents });
            nextAis.push({ ...aiData, consents: nextConsents });
          }
        } else {
          nextAis.push(aiData);
        }
      }

      for (let i = 0; i < approvalRefsToDismiss.length; i++) {
        const snap = approvalSnaps[i];
        if (snap.exists && (snap.data() as ApprovalItemDoc).status === 'pending') {
          tx.update(approvalRefsToDismiss[i], { status: 'dismissed', decidedAt: nowTs });
        }
      }

      const nextHasAI = computeChatHasAI(nextAis);
      const nextHasPendingAI = computeChatHasPendingAI(nextAis);
      const sysText =
        removedAiNames.length > 0
          ? `${actorName} removed ${targetName} (${removedAiNames.join(', ')} also left)`
          : `${actorName} removed ${targetName}`;

      tx.update(chatRef, {
        memberUids: nextMemberUids,
        memberCount: nextMemberUids.length,
        hasAI: nextHasAI,
        hasPendingAI: nextHasPendingAI,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: actorName,
          ai: false,
        },
      });
      tx.delete(membersCol.doc(targetUid));
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(actorUid, sysText, nowTs));
      for (const aiName of activatedAiNames) {
        tx.set(
          chatRef.collection('messages').doc(),
          buildSystemMessage(actorUid, formatActiveJoinSystemMessage(aiName), nowTs)
        );
      }

      for (const projDoc of projectsSnap.docs) {
        tx.update(projDoc.ref, { memberUids: nextMemberUids, updatedAt: now });
      }
    });

    return { chatId, removedUid: targetUid };
  },

  async updateChatSettings({ chatId, actorUid, actorName, title }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(actorUid);

    await db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap] = await Promise.all([tx.get(chatRef), tx.get(memberRef)]);
      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      const chat = chatSnap.data() as ChatDoc;
      if (chat.kind !== 'group') {
        throw new AppError('invalid_chat_kind', 'Only group chat settings can be edited.', 400);
      }
      if (!memberSnap.exists) throw new AppError('forbidden', 'You are not a member of this group.', 403);
      const member = memberSnap.data() as ChatMemberDoc;
      if (!canManageGroup(member.role)) {
        throw new AppError('forbidden', 'Only group admins or owners can edit group settings.', 403);
      }

      const now = Timestamp.now();
      const sysText = `${actorName} renamed the group to ${title}`;
      tx.update(chatRef, {
        title,
        lastMessageAt: now,
        lastPreview: {
          text: sysText,
          fromName: actorName,
          ai: false,
        },
      });
      tx.set(chatRef.collection('messages').doc(), buildSystemMessage(actorUid, sysText, now as unknown as FirestoreTimestamp));
    });

    return { chatId, title };
  },

  async clearChatForMember({ chatId, uid }) {
    const chatRef = db.collection('chats').doc(chatId);
    const memberRef = chatRef.collection('members').doc(uid);

    return db.runTransaction(async (tx) => {
      const [chatSnap, memberSnap] = await Promise.all([tx.get(chatRef), tx.get(memberRef)]);
      if (!chatSnap.exists) throw new AppError('not_found', 'Chat not found.', 404);
      if (!memberSnap.exists) throw new AppError('forbidden', 'You are not a member of this chat.', 403);

      const nowDate = new Date();
      const now = Timestamp.fromDate(nowDate);
      tx.update(memberRef, {
        clearedAt: now,
        lastReadAt: now,
      });

      return { chatId, clearedAt: nowDate.toISOString() };
    });
  },

  async markAllChatsRead({ uid, maxChats }) {
    let chatDocs;
    try {
      const chatsSnap = await db
        .collection('chats')
        .where('memberUids', 'array-contains', uid)
        .orderBy('lastMessageAt', 'desc')
        .limit(maxChats)
        .get();
      chatDocs = chatsSnap.docs;
    } catch {
      const fallback = await db
        .collection('chats')
        .where('memberUids', 'array-contains', uid)
        .limit(Math.max(maxChats * 4, 80))
        .get();
      chatDocs = [...fallback.docs]
        .sort(
          (a, b) =>
            timestampToMillis((b.data() as ChatDoc).lastMessageAt) -
            timestampToMillis((a.data() as ChatDoc).lastMessageAt)
        )
        .slice(0, maxChats);
    }

    if (chatDocs.length === 0) {
      return { updatedChatIds: [], updatedCount: 0 };
    }

    const updatedChatIds: string[] = [];
    await db.runTransaction(async (tx) => {
      const memberRefs = chatDocs.map((chatDoc) =>
        chatDoc.ref.collection('members').doc(uid)
      );
      const memberSnaps = await Promise.all(memberRefs.map((ref) => tx.get(ref)));
      const now = Timestamp.now();

      for (let i = 0; i < chatDocs.length; i++) {
        const chatDoc = chatDocs[i];
        const memberSnap = memberSnaps[i];
        if (!memberSnap.exists) continue;
        const chatData = chatDoc.data() as ChatDoc;
        const memberData = memberSnap.data() as ChatMemberDoc;
        const lastMsgMs = timestampToMillis(chatData.lastMessageAt);
        const lastReadMs = timestampToMillis(memberData.lastReadAt);

        if (lastMsgMs > lastReadMs) {
          tx.update(memberRefs[i], { lastReadAt: now });
          updatedChatIds.push(chatDoc.id);
        }
      }
    });

    return {
      updatedChatIds,
      updatedCount: updatedChatIds.length,
    };
  },
};

export interface ChatRouterDeps {
  store?: ChatStore;
  authMiddleware?: RequestHandler;
  contactCheck?: (a: string, b: string) => Promise<boolean>;
  codeGenerator?: () => string;
}

export function createChatRouter(deps: ChatRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreChatStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const contactCheck = deps.contactCheck ?? isContact;
  const codeGenerator = deps.codeGenerator ?? generateInviteCode;

  const router = express.Router();

  async function resolveDisplayName(uid: string, fallback = 'Member'): Promise<string> {
    const profile = await store.getProfile(uid);
    return profile?.displayName?.trim() || fallback;
  }

  // GET /api/people/lookup?username=
  router.get(
    '/people/lookup',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const normalized = normalizeLookupUsername(req.query.username);
        if (!normalized) {
          throw new AppError('not_found', 'No user found with that username.', 404);
        }
        const found = await store.lookupUsername(normalized);
        if (!found) {
          throw new AppError('not_found', 'No user found with that username.', 404);
        }
        res.json({ ok: true, data: found });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/direct {otherUid}
  router.post(
    '/chats/direct',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const callerUid = req.uid!;
        const body = (req.body ?? {}) as Record<string, unknown>;
        const otherUid = body.otherUid;

        if (!isValidEntityId(otherUid)) {
          throw new AppError('validation_error', 'A valid otherUid is required.', 400);
        }
        if (otherUid === callerUid) {
          throw new AppError('validation_error', 'You cannot start a direct chat with yourself.', 400);
        }

        // Task 22: Blocking is silent. Only block DM creation when the caller themselves blocked otherUid;
        // if otherUid blocked callerUid, DM succeeds silently for the sender while hidden for the blocker.
        const callerBlockedOther = await store.hasBlocked(callerUid, otherUid);
        if (callerBlockedOther) {
          throw new AppError('blocked', 'Unblock this person to message them.', 403);
        }

        const otherUser = await store.getUser(otherUid);
        if (!otherUser || otherUser.status === 'deleted' || otherUser.status === 'banned') {
          throw new AppError('not_found', 'User not found.', 404);
        }

        if (otherUser.privacy?.messageMe === 'contacts') {
          const shared = await contactCheck(otherUid, callerUid);
          if (!shared) {
            throw new AppError(
              'not_allowed',
              'This person only accepts direct messages from contacts.',
              403
            );
          }
        }

        const [callerName, otherName] = await Promise.all([
          resolveDisplayName(callerUid, req.user?.name || 'You'),
          resolveDisplayName(otherUid, 'Member'),
        ]);

        const chatId = buildDirectChatId(callerUid, otherUid);
        const result = await store.createOrGetDirectChat({
          chatId,
          callerUid,
          otherUid,
          callerName,
          otherName,
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/group {title, memberUids[]}
  router.post(
    '/chats/group',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const creatorUid = req.uid!;
        const body = (req.body ?? {}) as Record<string, unknown>;

        const titleCheck = validateGroupTitle(body.title);
        if (!titleCheck.ok) {
          throw new AppError('validation_error', titleCheck.message, 400);
        }

        const membersCheck = validateGroupMemberUids(body.memberUids ?? [], creatorUid);
        if (!membersCheck.ok) {
          throw new AppError(membersCheck.code, membersCheck.message, 400);
        }

        const skipped: string[] = [];
        const accepted: Array<{ uid: string; name: string }> = [];

        for (const candidateUid of membersCheck.memberUids) {
          const [candidateBlockedCreator, candidateUser] = await Promise.all([
            store.hasBlocked(candidateUid, creatorUid),
            store.getUser(candidateUid),
          ]);

          if (
            candidateBlockedCreator ||
            !candidateUser ||
            candidateUser.status === 'deleted' ||
            candidateUser.status === 'banned'
          ) {
            skipped.push(candidateUid);
            continue;
          }

          if (candidateUser.privacy?.addToGroups === 'contacts') {
            const shared = await contactCheck(candidateUid, creatorUid);
            if (!shared) {
              skipped.push(candidateUid);
              continue;
            }
          }

          const candidateName = await resolveDisplayName(candidateUid, 'Member');
          accepted.push({ uid: candidateUid, name: candidateName });
        }

        const creatorName = await resolveDisplayName(creatorUid, req.user?.name || 'Owner');
        const created = await store.createGroupChat({
          title: titleCheck.value,
          creatorUid,
          creatorName,
          acceptedMembers: accepted,
        });

        res.json({
          ok: true,
          data: {
            chatId: created.chatId,
            skipped,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/ai {aiId}
  router.post(
    '/chats/ai',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const ownerUid = req.uid!;
        const body = (req.body ?? {}) as Record<string, unknown>;
        const aiId = body.aiId;

        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'A valid aiId is required.', 400);
        }

        const ai = await store.getAi(aiId);
        if (!ai) {
          throw new AppError('not_found', 'AI not found.', 404);
        }
        if (ai.ownerId !== ownerUid) {
          throw new AppError('forbidden', 'You can only open a private AI chat with your own AI.', 403);
        }

        const chatId = buildAiChatId(ownerUid, aiId);
        const result = await store.createOrGetAiChat({
          chatId,
          ownerUid,
          aiId,
          aiName: ai.name,
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/join {code}
  router.post(
    '/chats/join',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const body = (req.body ?? {}) as Record<string, unknown>;
        const code = normalizeInviteCode(body.code);
        if (!code) {
          throw new AppError('validation_error', 'Enter a valid 8-character invite code.', 400);
        }

        const displayName = await resolveDisplayName(uid, req.user?.name || 'Member');
        const result = await store.joinByInvite({ code, uid, displayName });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/read-all
  router.post(
    '/chats/read-all',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const result = await store.markAllChatsRead({ uid, maxChats: PAGE_SIZE });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/invite
  router.post(
    '/chats/:id/invite',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const result = await store.createInvite({
          chatId,
          actorUid: req.uid!,
          codeGenerator,
          expiryDays: INVITE_EXPIRY_DAYS,
          maxUses: INVITE_MAX_USES,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/leave
  router.post(
    '/chats/:id/leave',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const uid = req.uid!;
        const displayName = await resolveDisplayName(uid, req.user?.name || 'Member');
        const result = await store.leaveGroup({ chatId, uid, displayName });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/members/:uid/role
  router.post(
    '/chats/:id/members/:uid/role',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const targetUid = req.params.uid;
        if (!isValidEntityId(chatId) || !isValidEntityId(targetUid)) {
          throw new AppError('validation_error', 'Invalid chat or member id.', 400);
        }
        const role = validateChatMemberRole((req.body as Record<string, unknown> | undefined)?.role);
        if (!role) {
          throw new AppError('validation_error', 'Role must be owner, admin, or member.', 400);
        }

        const actorUid = req.uid!;
        const [actorName, targetName] = await Promise.all([
          resolveDisplayName(actorUid, req.user?.name || 'Owner'),
          resolveDisplayName(targetUid, 'Member'),
        ]);

        const result = await store.setMemberRole({
          chatId,
          actorUid,
          actorName,
          targetUid,
          targetName,
          role,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/members/:uid/remove
  router.post(
    '/chats/:id/members/:uid/remove',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const targetUid = req.params.uid;
        if (!isValidEntityId(chatId) || !isValidEntityId(targetUid)) {
          throw new AppError('validation_error', 'Invalid chat or member id.', 400);
        }
        const actorUid = req.uid!;
        if (targetUid === actorUid) {
          throw new AppError('validation_error', 'Use leave group to remove yourself.', 400);
        }

        const [actorName, targetName] = await Promise.all([
          resolveDisplayName(actorUid, req.user?.name || 'Admin'),
          resolveDisplayName(targetUid, 'Member'),
        ]);

        const result = await store.removeMember({
          chatId,
          actorUid,
          actorName,
          targetUid,
          targetName,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/settings {title?}
  router.post(
    '/chats/:id/settings',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const patchCheck = validateChatSettingsPatch(req.body);
        if (!patchCheck.ok) {
          throw new AppError('validation_error', patchCheck.message, 400);
        }
        if (!patchCheck.patch.title) {
          throw new AppError('validation_error', 'No supported chat setting changes provided.', 400);
        }

        const actorUid = req.uid!;
        const actorName = await resolveDisplayName(actorUid, req.user?.name || 'Admin');
        const result = await store.updateChatSettings({
          chatId,
          actorUid,
          actorName,
          title: patchCheck.patch.title,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/clear
  router.post(
    '/chats/:id/clear',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat id.', 400);
        }
        const result = await store.clearChatForMember({ chatId, uid: req.uid! });
        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
