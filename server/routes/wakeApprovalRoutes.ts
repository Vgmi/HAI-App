import express from 'express';
import type { NextFunction, RequestHandler, Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { ONLINE_WINDOW_SECONDS } from '../../src/config';
import type {
  AiApprovalPolicy,
  AiDoc,
  AiPrivateDoc,
  AiScheduleConfig,
  ApprovalDecisionAction,
  ApprovalItemDoc,
  ChatAiDoc,
  ChatAiTriggerModeStrict,
  DecideApprovalResponse,
  ProfileDoc,
  UpdateAlwaysApprovedResponse,
  UpdateChatAiSettingsResponse,
  UserDoc,
} from '../../src/types';
import { toMillis } from '../lib/aiConsent';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from '../lib/usageLimits';
import { firestoreAiConsentStore, type AiConsentStore } from './aiConsentRoutes';

const scheduleSchema = z.object({
  days: z
    .array(z.number().int().min(0).max(6))
    .min(1, 'Select at least one day of the week.')
    .max(7),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Schedule time must be in 'HH:MM' 24-hour format."),
  tz: z.string().trim().min(1).max(64),
});

export const updateChatAiSettingsSchema = z.object({
  triggerMode: z.enum(['mention', 'reply', 'keywords', 'schedule', 'every']).optional(),
  keywords: z
    .array(z.string().trim().min(2, 'Each keyword must be 2-30 characters.').max(30, 'Each keyword must be 2-30 characters.'))
    .max(10, 'At most 10 keywords are allowed.')
    .optional(),
  schedule: scheduleSchema.nullable().optional(),
  approvalPolicy: z.enum(['everyone', 'unapproved', 'nobody']).optional(),
});

export const decideApprovalSchema = z.object({
  id: z.string().trim().min(1).max(160),
  decision: z.enum(['approve', 'always', 'dismiss']),
});

export const updateAlwaysApprovedSchema = z.object({
  uid: z.string().trim().min(1).max(128),
  action: z.enum(['add', 'remove']),
});

export interface WakeApprovalStore {
  getProfile(uid: string): Promise<ProfileDoc | null>;
  updateChatAiSettings(params: {
    chatId: string;
    aiId: string;
    callerUid: string;
    patch: {
      triggerMode?: ChatAiTriggerModeStrict;
      keywords?: string[];
      schedule?: AiScheduleConfig | null;
      approvalPolicy?: AiApprovalPolicy;
    };
  }): Promise<UpdateChatAiSettingsResponse>;
  decideApproval(params: {
    uid: string;
    memberName: string;
    id: string;
    decision: ApprovalDecisionAction;
    nowMs: number;
  }): Promise<DecideApprovalResponse>;
  updateAlwaysApproved(params: {
    aiId: string;
    callerUid: string;
    targetUid: string;
    action: 'add' | 'remove';
  }): Promise<UpdateAlwaysApprovedResponse>;
}



function normalizeTriggerMode(raw: ChatAiDoc['triggerMode'] | undefined): ChatAiTriggerModeStrict {
  if (
    raw === 'mention' ||
    raw === 'reply' ||
    raw === 'keywords' ||
    raw === 'schedule' ||
    raw === 'every'
  ) {
    return raw;
  }
  return 'mention';
}

function normalizeSchedule(raw: ChatAiDoc['schedule'] | undefined): AiScheduleConfig | null {
  if (!raw || typeof raw === 'string') return null;
  if (Array.isArray(raw.days) && typeof raw.time === 'string' && typeof raw.tz === 'string') {
    return raw;
  }
  return null;
}

export function createFirestoreWakeApprovalStore(
  consentStore: Pick<AiConsentStore, 'answerConsent'> = firestoreAiConsentStore,
  onReplyApproved?: (params: { chatId: string; messageId: string | null; aiId: string }) => Promise<void>
): WakeApprovalStore {
  return {
    async getProfile(uid) {
      const snap = await db.collection('profiles').doc(uid).get();
      return snap.exists ? (snap.data() as ProfileDoc) : null;
    },

    async updateChatAiSettings({ chatId, aiId, callerUid, patch }) {
      const chatRef = db.collection('chats').doc(chatId);
      const chatAiRef = chatRef.collection('ais').doc(aiId);

      return db.runTransaction(async (tx) => {
        const [chatSnap, chatAiSnap] = await Promise.all([tx.get(chatRef), tx.get(chatAiRef)]);
        if (!chatSnap.exists) {
          throw new AppError('not_found', 'Chat not found.', 404);
        }
        if (!chatAiSnap.exists) {
          throw new AppError('not_found', 'AI is not in this chat.', 404);
        }
        const chatAi = chatAiSnap.data() as ChatAiDoc;
        if (chatAi.status === 'removed' || chatAi.status === 'declined') {
          throw new AppError('not_found', 'AI is not active in this chat.', 404);
        }
        if (chatAi.ownerId !== callerUid) {
          throw new AppError('forbidden', "Only the AI's owner can change its chat trigger settings.", 403);
        }

        const nextTriggerMode = patch.triggerMode ?? normalizeTriggerMode(chatAi.triggerMode);
        if (nextTriggerMode === 'every' && !chatAi.botMode?.on) {
          throw new AppError(
            'needs_bot_mode',
            "Trigger mode 'every' requires Bot mode to be turned on for this AI.",
            400
          );
        }

        // Deduplicate keywords case-insensitively while preserving order
        const nextKeywords =
          patch.keywords !== undefined
            ? Array.from(
                new Map(patch.keywords.map((kw) => [kw.toLowerCase(), kw])).values()
              )
            : Array.isArray(chatAi.keywords)
              ? chatAi.keywords
              : [];

        const nextSchedule =
          patch.schedule !== undefined
            ? patch.schedule
              ? {
                  days: Array.from(new Set(patch.schedule.days)).sort((a, b) => a - b),
                  time: patch.schedule.time,
                  tz: patch.schedule.tz,
                }
              : null
            : normalizeSchedule(chatAi.schedule);

        const nextApprovalPolicy = patch.approvalPolicy ?? chatAi.approvalPolicy ?? 'unapproved';

        tx.update(chatAiRef, {
          triggerMode: nextTriggerMode,
          keywords: nextKeywords,
          schedule: nextSchedule,
          approvalPolicy: nextApprovalPolicy,
        });

        return {
          chatId,
          aiId,
          triggerMode: nextTriggerMode,
          keywords: nextKeywords,
          schedule: nextSchedule,
          approvalPolicy: nextApprovalPolicy,
          approvedUids: Array.isArray(chatAi.approvedUids) ? chatAi.approvedUids : [],
        };
      });
    },

    async decideApproval({ uid, memberName, id, decision, nowMs }) {
      const approvalRef = db.collection('approvals').doc(uid).collection('items').doc(id);
      const initialSnap = await approvalRef.get();
      if (!initialSnap.exists) {
        throw new AppError('not_found', 'Approval request not found.', 404);
      }
      const initial = initialSnap.data() as ApprovalItemDoc;

      // Delegate consent approvals directly to Task 12's consent route store
      if (initial.kind === 'consent') {
        const answer = decision === 'dismiss' ? 'no' : 'yes';
        await consentStore.answerConsent({
          chatId: initial.chatId,
          aiId: initial.aiId,
          uid,
          memberName,
          answer,
          nowMs,
        });
        return {
          id,
          kind: 'consent',
          decision,
          status: answer === 'yes' ? 'approved' : 'dismissed',
          chatId: initial.chatId,
          aiId: initial.aiId,
        };
      }

      // kind === 'reply'
      const userRef = db.collection('users').doc(uid);
      const initialUserSnap = await userRef.get();
      const initialOwnerTz = normalizeTimeZone(
        initialUserSnap.exists ? (initialUserSnap.data() as UserDoc).tz : null
      );
      const chatAiRef = db
        .collection('chats')
        .doc(initial.chatId)
        .collection('ais')
        .doc(initial.aiId);
      const aiRef = db.collection('ais').doc(initial.aiId);
      const aiPrivRef = db.collection('ai_private').doc(initial.aiId);
      const usageRef = db.collection('ai_usage').doc(buildAiUsageDocId(initial.aiId, nowMs, initialOwnerTz));
      const legacyUsageRef = db
        .collection('ai_usage')
        .doc(buildLegacyAiUsageDocId(initial.aiId, nowMs, initialOwnerTz));

      const txOutcome = await db.runTransaction(async (tx) => {
        const [apprSnap, chatAiSnap, aiSnap, aiPrivSnap, userSnap, usageSnap, legacyUsageSnap] =
          await Promise.all([
            tx.get(approvalRef),
            tx.get(chatAiRef),
            tx.get(aiRef),
            tx.get(aiPrivRef),
            tx.get(userRef),
            tx.get(usageRef),
            tx.get(legacyUsageRef),
          ]);

        if (!apprSnap.exists) {
          throw new AppError('not_found', 'Approval request not found.', 404);
        }
        const appr = apprSnap.data() as ApprovalItemDoc;
        if (appr.status !== 'pending') {
          throw new AppError('approval_closed', 'This approval request has already been decided.', 409);
        }

        const nowTs = Timestamp.fromMillis(nowMs);
        if (appr.expiresAt && nowMs >= toMillis(appr.expiresAt)) {
          tx.update(approvalRef, { status: 'expired', decidedAt: nowTs });
          return { expired: true as const, appr };
        }

        if (decision === 'dismiss') {
          tx.update(approvalRef, { status: 'dismissed', decidedAt: nowTs });
          return {
            expired: false as const,
            appr,
            nextStatus: 'dismissed' as const,
            replyScheduled: false,
            addedToApprovedUids: false,
          };
        }

        // 'approve' or 'always'
        if (!aiSnap.exists || !chatAiSnap.exists) {
          throw new AppError('not_found', 'AI or chat membership not found.', 404);
        }
        const aiDoc = aiSnap.data() as AiDoc;
        const aiPriv = aiPrivSnap.exists ? (aiPrivSnap.data() as AiPrivateDoc) : null;
        const chatAi = chatAiSnap.data() as ChatAiDoc;
        if (aiDoc.ownerId !== uid || chatAi.ownerId !== uid) {
          throw new AppError('forbidden', 'Only the AI owner may approve its replies.', 403);
        }

        const ownerUser = userSnap.exists ? (userSnap.data() as UserDoc) : null;
        const ownerTz = normalizeTimeZone(ownerUser?.tz ?? initialOwnerTz);
        const ownerLastActiveMs = ownerUser?.lastActiveAt ? toMillis(ownerUser.lastActiveAt) : nowMs;
        const ownerActive =
          ownerUser?.status !== 'deleted' &&
          nowMs - ownerLastActiveMs <= ONLINE_WINDOW_SECONDS * 1000;

        const effectiveUsageSnap = usageSnap.exists ? usageSnap : legacyUsageSnap;
        const usageData = effectiveUsageSnap.exists
          ? (effectiveUsageSnap.data() as { messages?: number; replies?: number })
          : { messages: 0 };
        const usedToday =
          typeof usageData.messages === 'number'
            ? usageData.messages
            : typeof usageData.replies === 'number'
              ? usageData.replies
              : 0;
        const dailyLimit = typeof aiPriv?.dailyLimit === 'number' ? aiPriv.dailyLimit : 50;
        const runtime = aiPriv
          ? computeAiRuntimeStateInTz(aiPriv, { messages: usedToday }, nowMs, ownerTz)
          : null;
        const provider = aiPriv?.provider ?? 'hai';
        const underLimit =
          aiDoc.status === 'active' &&
          usedToday < dailyLimit &&
          runtime?.status !== 'limit' &&
          (provider === 'hai' || runtime?.status !== 'error');

        let addedToApprovedUids = false;
        if (decision === 'always' && appr.requesterUid) {
          const existingApproved = Array.isArray(chatAi.approvedUids) ? chatAi.approvedUids : [];
          if (!existingApproved.includes(appr.requesterUid)) {
            tx.update(chatAiRef, {
              approvedUids: [...existingApproved, appr.requesterUid],
            });
            addedToApprovedUids = true;
          }
        }

        const nextStatus = decision === 'always' ? ('always' as const) : ('approved' as const);
        tx.update(approvalRef, {
          status: nextStatus,
          decidedAt: nowTs,
        });

        // Refresh owner heartbeat since owner actively interacted
        if (userSnap.exists) {
          tx.update(userRef, { lastActiveAt: nowTs });
        }

        return {
          expired: false as const,
          appr,
          nextStatus,
          replyScheduled: ownerActive && underLimit,
          addedToApprovedUids,
        };
      });

      if (txOutcome.expired) {
        throw new AppError('approval_expired', 'This approval request has expired.', 410);
      }

      if (txOutcome.replyScheduled && onReplyApproved) {
        await onReplyApproved({
          chatId: txOutcome.appr.chatId,
          messageId: txOutcome.appr.messageId,
          aiId: txOutcome.appr.aiId,
        });
      }

      return {
        id,
        kind: 'reply',
        decision,
        status: txOutcome.nextStatus,
        chatId: txOutcome.appr.chatId,
        aiId: txOutcome.appr.aiId,
        replyScheduled: txOutcome.replyScheduled,
        addedToApprovedUids: txOutcome.addedToApprovedUids,
      };
    },

    async updateAlwaysApproved({ aiId, callerUid, targetUid, action }) {
      const aiRef = db.collection('ais').doc(aiId);
      const aiPrivRef = db.collection('ai_private').doc(aiId);

      return db.runTransaction(async (tx) => {
        const [aiSnap, privSnap] = await Promise.all([tx.get(aiRef), tx.get(aiPrivRef)]);
        if (!aiSnap.exists || !privSnap.exists) {
          throw new AppError('not_found', 'AI not found.', 404);
        }
        const aiDoc = aiSnap.data() as AiDoc;
        if (aiDoc.ownerId !== callerUid) {
          throw new AppError('forbidden', 'Only the AI owner can edit Always approved people.', 403);
        }
        const priv = privSnap.data() as AiPrivateDoc;
        const current = Array.isArray(priv.alwaysApprovedUids) ? priv.alwaysApprovedUids : [];
        const next =
          action === 'add'
            ? Array.from(new Set([...current, targetUid])).slice(0, 100)
            : current.filter((u) => u !== targetUid);

        tx.update(aiPrivRef, { alwaysApprovedUids: next });
        return {
          aiId,
          alwaysApprovedUids: next,
        };
      });
    },
  };
}

export const firestoreWakeApprovalStore = createFirestoreWakeApprovalStore();

export interface WakeApprovalRouterDeps {
  store?: WakeApprovalStore;
  authMiddleware?: RequestHandler;
  now?: () => number;
}

export function createWakeApprovalRouter(deps: WakeApprovalRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreWakeApprovalStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.now ?? (() => Date.now());

  const router = express.Router();

  // POST /api/chats/:id/ais/:aiId/settings
  router.post(
    '/chats/:id/ais/:aiId/settings',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const chatId = req.params.id;
        const aiId = req.params.aiId;
        if (!isValidEntityId(chatId) || !isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid chat or AI id.', 400);
        }

        const parsed = updateChatAiSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid AI trigger settings.',
            400
          );
        }

        const result = await store.updateChatAiSettings({
          chatId,
          aiId,
          callerUid: req.uid!,
          patch: parsed.data,
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/approvals/decide {id, decision: 'approve' | 'always' | 'dismiss'}
  router.post(
    '/approvals/decide',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = decideApprovalSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid approval decision.',
            400
          );
        }

        const uid = req.uid!;
        const profile = await store.getProfile(uid);
        const memberName = profile?.displayName?.trim() || req.user?.name || 'Member';

        const result = await store.decideApproval({
          uid,
          memberName,
          id: parsed.data.id,
          decision: parsed.data.decision,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/ais/:id/always-approved {uid, action: 'add' | 'remove'}
  router.post(
    '/ais/:id/always-approved',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = req.params.id;
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }
        const parsed = updateAlwaysApprovedSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'A valid user id and action are required.',
            400
          );
        }
        if (!isValidEntityId(parsed.data.uid)) {
          throw new AppError('validation_error', 'Invalid user id.', 400);
        }

        const result = await store.updateAlwaysApproved({
          aiId,
          callerUid: req.uid!,
          targetUid: parsed.data.uid,
          action: parsed.data.action,
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
