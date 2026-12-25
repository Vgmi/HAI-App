import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import {
  GAME_IDLE_HOURS,
  TICK_BATCH_LIMIT,
  TICK_TIME_BUDGET_MS,
  TICK_WAKE_SWEEP_WINDOW_MS,
} from '../../src/config';
import type {
  ApprovalItemDoc,
  ChatAiDoc,
  ChatDoc,
  DeviceItemDoc,
  FirestoreTimestamp,
  MessageDoc,
  PresenceHeartbeatResponse,
  PresenceSeenEntry,
  PresenceSeenResponse,
  SignOutAllDevicesResponse,
  TickRunResponse,
  TickStateDoc,
  UserDoc,
} from '../../src/types';
import { isGameIdleExpired } from '../games';
import { toMillis } from '../lib/aiConsent';
import {
  requireAuth,
  requireAuthOrTickSecret,
  type AuthenticatedRequest,
} from '../lib/auth';
import { allowsByPrivacySetting, CONTACTS_CHAT_QUERY_LIMIT } from '../lib/contacts';
import { AppError } from '../lib/errors';
import { adminAuth, db } from '../lib/firebaseAdmin';
import {
  evaluateHeartbeatWrites,
  evaluateTickLock,
  formatPresenceLabel,
  hasTickBudgetRemaining,
  inferPlatformFromUserAgent,
  validateHeartbeatInput,
  validateSeenRequest,
} from '../lib/presenceAndTick';
import {
  firestoreTickJobsDeps,
  runScheduledTickJobs,
  type TickJobsDeps,
  type TickJobsReport,
} from '../lib/tickJobs';
import { firestoreAiConsentStore } from './aiConsentRoutes';
import { runAiWakeForMessage } from './aiReplyRoutes';
import { closeExpiredFightsSweep } from './fightArenaRoutes';
import { finalizeDueDeletedAccounts } from './accountDataRoutes';

export interface PresenceTickStore {
  recordHeartbeat(params: {
    uid: string;
    deviceId: string;
    label: string;
    platform: string;
    nowMs: number;
  }): Promise<PresenceHeartbeatResponse>;

  getPresenceSeen(params: {
    callerUid: string;
    uids: string[];
    nowMs: number;
  }): Promise<PresenceSeenResponse>;

  signOutAllDevices(params: {
    uid: string;
    nowMs: number;
  }): Promise<SignOutAllDevicesResponse>;

  acquireTickLock(
    nowMs: number
  ): Promise<
    | { acquired: true }
    | { acquired: false; reason: 'locked' | 'too_soon' }
  >;

  finishTickLock(nowMs: number): Promise<void>;

  runWakeSweep(params: {
    nowMs: number;
    deadlineMs: number;
    nowFn: () => number;
  }): Promise<number>;

  expirePendingApprovalsAndConsents(params: {
    nowMs: number;
    deadlineMs: number;
    nowFn: () => number;
  }): Promise<{ expiredApprovals: number; expiredConsents: number }>;

  runScheduledJobs(params: {
    nowMs: number;
    deadlineMs: number;
    nowFn: () => number;
  }): Promise<TickJobsReport>;

  cleanupInvitesAndRateLimits(params: {
    nowMs: number;
    deadlineMs: number;
    nowFn: () => number;
  }): Promise<{ deletedInvites: number; deletedRateLimits: number }>;

  finalizeDeletedAccounts(params: {
    nowMs: number;
    deadlineMs: number;
    nowFn: () => number;
  }): Promise<number>;

  /** Task 19, Task 20, and public-group scanning hooks (not built yet -> return 0). */
  runFightsHook?(params: { nowMs: number; deadlineMs: number }): Promise<number>;
  runGamesHook?(params: { nowMs: number; deadlineMs: number }): Promise<number>;
  runPublicGroupsHook?(params: { nowMs: number; deadlineMs: number }): Promise<number>;
}

function toTimestampMs(value: FirestoreTimestamp | null | undefined): number | null {
  if (!value) return null;
  const ms = toMillis(value);
  return ms > 0 ? ms : null;
}

function isAuthAdminPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = typeof e.message === 'string' ? e.message : '';
  return (
    code === 'auth/insufficient-permission' ||
    code === 'permission-denied' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient permission') ||
    msg.includes('firebaseauth')
  );
}

export function createFirestorePresenceTickStore(
  tickJobsDeps: TickJobsDeps = firestoreTickJobsDeps
): PresenceTickStore {
  return {
    async recordHeartbeat({ uid, deviceId, label, platform, nowMs }) {
      const userRef = db.collection('users').doc(uid);
      const deviceRef = db.collection('devices').doc(uid).collection('items').doc(deviceId);

      const [userSnap, deviceSnap] = await Promise.all([userRef.get(), deviceRef.get()]);

      const userData = userSnap.exists ? (userSnap.data() as UserDoc) : null;
      const deviceData = deviceSnap.exists ? (deviceSnap.data() as DeviceItemDoc) : null;

      const existingUserLastActiveMs = toTimestampMs(userData?.lastActiveAt);
      const existingDeviceLastActiveMs = toTimestampMs(deviceData?.lastActiveAt);

      const { shouldWriteUser, shouldWriteDevice } = evaluateHeartbeatWrites({
        existingUserLastActiveMs,
        existingDeviceLastActiveMs,
        nowMs,
      });

      if (!shouldWriteUser && !shouldWriteDevice) {
        return {
          userUpdated: false,
          deviceUpdated: false,
          lastActiveAt:
            existingUserLastActiveMs !== null
              ? new Date(existingUserLastActiveMs).toISOString()
              : null,
        };
      }

      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      const batch = db.batch();
      let hasWrites = false;

      if (shouldWriteUser && userSnap.exists) {
        batch.update(userRef, { lastActiveAt: nowTs });
        hasWrites = true;
      }

      if (shouldWriteDevice) {
        const nextDevice: DeviceItemDoc = {
          label,
          platform,
          lastActiveAt: nowTs,
        };
        batch.set(deviceRef, nextDevice, { merge: true });
        hasWrites = true;
      }

      if (hasWrites) {
        await batch.commit();
      }

      return {
        userUpdated: shouldWriteUser && userSnap.exists,
        deviceUpdated: shouldWriteDevice,
        lastActiveAt:
          shouldWriteUser && userSnap.exists
            ? new Date(nowMs).toISOString()
            : existingUserLastActiveMs !== null
              ? new Date(existingUserLastActiveMs).toISOString()
              : null,
      };
    },

    async getPresenceSeen({ callerUid, uids, nowMs }) {
      if (uids.length === 0) return { seen: {} };

      const userRefs = uids.map((uid) => db.collection('users').doc(uid));
      const userSnaps = await db.getAll(...userRefs);

      // Lazily load caller's contact set at most once per request ONLY if any target uses 'contacts'
      let cachedContactUids: Set<string> | null = null;
      const checkIsContact = async (targetUid: string, viewerUid: string): Promise<boolean> => {
        if (targetUid === viewerUid) return true;
        if (!cachedContactUids) {
          const chatsSnap = await db
            .collection('chats')
            .where('memberUids', 'array-contains', viewerUid)
            .limit(CONTACTS_CHAT_QUERY_LIMIT)
            .get();
          const set = new Set<string>();
          for (const docSnap of chatsSnap.docs) {
            const data = docSnap.data() as { memberUids?: unknown };
            if (Array.isArray(data.memberUids)) {
              for (const m of data.memberUids) {
                if (typeof m === 'string' && m !== viewerUid) {
                  set.add(m);
                }
              }
            }
          }
          cachedContactUids = set;
        }
        return cachedContactUids.has(targetUid);
      };

      const seen: Record<string, PresenceSeenEntry> = {};

      for (let i = 0; i < uids.length; i += 1) {
        const targetUid = uids[i];
        const snap = userSnaps[i];
        if (!snap?.exists) {
          seen[targetUid] = { uid: targetUid, status: 'hidden', label: null };
          continue;
        }
        const userDoc = snap.data() as UserDoc;
        if (userDoc.status === 'deleted') {
          seen[targetUid] = { uid: targetUid, status: 'hidden', label: null };
          continue;
        }

        const privacySetting = userDoc.privacy?.lastSeen ?? 'contacts';
        const allowed = await allowsByPrivacySetting(
          privacySetting,
          targetUid,
          callerUid,
          checkIsContact
        );
        const lastActiveAtMs = toTimestampMs(userDoc.lastActiveAt);
        const formatted = formatPresenceLabel({ lastActiveAtMs, allowed, nowMs });

        seen[targetUid] = {
          uid: targetUid,
          status: formatted.status,
          label: formatted.label,
        };
      }

      return { seen };
    },

    async signOutAllDevices({ uid, nowMs }) {
      // Persist revocation timestamp in Firestore so requireAuth immediately invalidates older tokens
      // even in environments without roles/firebaseauth.admin IAM permission.
      await db
        .collection('users')
        .doc(uid)
        .set({ tokensRevokedAtMs: nowMs }, { merge: true });

      try {
        await adminAuth.revokeRefreshTokens(uid);
      } catch (err) {
        if (isAuthAdminPermissionError(err)) {
          console.warn(
            JSON.stringify({
              event: 'sign_out_all_auth_permission_missing',
              uid,
              message:
                'Fallback to Firestore token revocation; grant roles/firebaseauth.admin to also revoke Firebase Auth refresh tokens.',
            })
          );
        } else {
          console.warn(
            JSON.stringify({
              event: 'sign_out_all_revoke_warning',
              uid,
            })
          );
        }
      }

      // Clear recorded device entries so the Devices list resets cleanly
      try {
        const devicesSnap = await db
          .collection('devices')
          .doc(uid)
          .collection('items')
          .limit(50)
          .get();
        if (!devicesSnap.empty) {
          const batch = db.batch();
          for (const d of devicesSnap.docs) {
            batch.delete(d.ref);
          }
          await batch.commit();
        }
      } catch {
        // Non-fatal: tokens are already revoked
      }

      return {
        revoked: true,
        revokedAt: new Date(nowMs).toISOString(),
      };
    },

    async acquireTickLock(nowMs) {
      const lockRef = db.collection('tick_state').doc('main');
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(lockRef);
        const data = snap.exists ? (snap.data() as TickStateDoc) : null;
        const decision = evaluateTickLock({
          existingLockUntilMs: toTimestampMs(data?.lockUntil),
          existingLastRunAtMs: toTimestampMs(data?.lastRunAt),
          nowMs,
        });

        if (!decision.canRun) {
          return { acquired: false as const, reason: decision.reason };
        }

        const lockUntilTs = Timestamp.fromMillis(
          decision.nextLockUntilMs
        ) as unknown as FirestoreTimestamp;
        const startedAtTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
        tx.set(
          lockRef,
          {
            lockUntil: lockUntilTs,
            lastRunAt: data?.lastRunAt ?? startedAtTs,
            lastJob: 'tick_running',
          },
          { merge: true }
        );

        return { acquired: true as const };
      });
    },

    async finishTickLock(nowMs) {
      const lockRef = db.collection('tick_state').doc('main');
      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
      await lockRef.set(
        {
          lastRunAt: nowTs,
          lockUntil: null,
          lastJob: 'tick_complete',
        },
        { merge: true }
      );
    },

    async runWakeSweep({ nowMs, deadlineMs, nowFn }) {
      const chatsSnap = await db
        .collection('chats')
        .where('hasAI', '==', true)
        .limit(TICK_BATCH_LIMIT)
        .get();

      const cutoffMs = nowMs - TICK_WAKE_SWEEP_WINDOW_MS;
      let processed = 0;

      for (const chatDocSnap of chatsSnap.docs) {
        if (processed >= TICK_BATCH_LIMIT || nowFn() >= deadlineMs) break;
        const chat = chatDocSnap.data() as ChatDoc;

        const msgsSnap = await chatDocSnap.ref
          .collection('messages')
          .where('aiHandled', '==', false)
          .limit(TICK_BATCH_LIMIT - processed)
          .get();

        for (const msgDocSnap of msgsSnap.docs) {
          if (processed >= TICK_BATCH_LIMIT || nowFn() >= deadlineMs) break;
          const msg = msgDocSnap.data() as MessageDoc;
          if (msg.kind !== 'msg' || msg.aiId || msg.deletedAt || !msg.senderId) {
            continue;
          }
          const createdAtMs = toTimestampMs(msg.createdAt);
          if (createdAtMs === null || createdAtMs < cutoffMs) {
            continue;
          }

          try {
            const res = await runAiWakeForMessage({
              chatId: chatDocSnap.id,
              chat,
              messageId: msgDocSnap.id,
            });
            if (res.claimed) {
              processed += 1;
            }
          } catch {
            // Non-fatal: continue sweeping remaining messages
          }
        }
      }

      return processed;
    },

    async expirePendingApprovalsAndConsents({ nowMs, deadlineMs, nowFn }) {
      let expiredConsents = 0;
      let expiredApprovals = 0;

      if (nowFn() < deadlineMs) {
        try {
          const consentSummary = await firestoreAiConsentStore.expirePendingConsents(nowMs);
          expiredConsents = consentSummary.expiredCount;
        } catch {
          // Non-fatal
        }
      }

      if (nowFn() < deadlineMs) {
        try {
          // Collect distinct AI owners from chats with active AIs (bounded to TICK_BATCH_LIMIT)
          const chatsSnap = await db
            .collection('chats')
            .where('hasAI', '==', true)
            .limit(TICK_BATCH_LIMIT)
            .get();

          const ownerUids = new Set<string>();
          for (const chatDocSnap of chatsSnap.docs) {
            if (ownerUids.size >= TICK_BATCH_LIMIT || nowFn() >= deadlineMs) break;
            const aisSnap = await chatDocSnap.ref.collection('ais').limit(10).get();
            for (const aiDocSnap of aisSnap.docs) {
              const ai = aiDocSnap.data() as ChatAiDoc;
              if (ai.ownerId) ownerUids.add(ai.ownerId);
            }
          }

          const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
          const batch = db.batch();

          for (const ownerUid of ownerUids) {
            if (expiredApprovals >= TICK_BATCH_LIMIT || nowFn() >= deadlineMs) break;
            const pendingSnap = await db
              .collection('approvals')
              .doc(ownerUid)
              .collection('items')
              .where('status', '==', 'pending')
              .limit(TICK_BATCH_LIMIT - expiredApprovals)
              .get();

            for (const itemDoc of pendingSnap.docs) {
              if (expiredApprovals >= TICK_BATCH_LIMIT) break;
              const item = itemDoc.data() as ApprovalItemDoc;
              const expiresAtMs = toTimestampMs(item.expiresAt);
              if (expiresAtMs !== null && expiresAtMs <= nowMs) {
                batch.update(itemDoc.ref, {
                  status: 'expired',
                  decidedAt: nowTs,
                });
                expiredApprovals += 1;
              }
            }
          }

          if (expiredApprovals > 0) {
            await batch.commit();
          }
        } catch {
          // Non-fatal
        }
      }

      return { expiredApprovals, expiredConsents };
    },

    async runScheduledJobs({ nowMs, deadlineMs, nowFn }) {
      return runScheduledTickJobs(nowMs, tickJobsDeps, {
        deadlineMs,
        nowFn,
      });
    },

    async cleanupInvitesAndRateLimits({ nowMs, deadlineMs, nowFn }) {
      const nowTs = Timestamp.fromMillis(nowMs);
      let deletedInvites = 0;
      let deletedRateLimits = 0;

      if (nowFn() < deadlineMs) {
        try {
          const invitesSnap = await db
            .collection('invites')
            .where('expiresAt', '<=', nowTs)
            .limit(TICK_BATCH_LIMIT)
            .get();
          if (!invitesSnap.empty) {
            const batch = db.batch();
            for (const docSnap of invitesSnap.docs) {
              batch.delete(docSnap.ref);
              deletedInvites += 1;
            }
            await batch.commit();
          }
        } catch {
          // Non-fatal
        }
      }

      if (nowFn() < deadlineMs) {
        try {
          const rateLimitsSnap = await db
            .collection('rate_limits')
            .where('expiresAt', '<=', nowTs)
            .limit(TICK_BATCH_LIMIT)
            .get();
          if (!rateLimitsSnap.empty) {
            const batch = db.batch();
            for (const docSnap of rateLimitsSnap.docs) {
              batch.delete(docSnap.ref);
              deletedRateLimits += 1;
            }
            await batch.commit();
          }
        } catch {
          // Non-fatal
        }
      }

      return { deletedInvites, deletedRateLimits };
    },

    async finalizeDeletedAccounts({ nowMs, deadlineMs, nowFn }) {
      // Task 23: Idempotent step-by-step account deletion worker with audit_log per step
      return finalizeDueDeletedAccounts({ nowMs, deadlineMs, nowFn });
    },

    async runFightsHook({ nowMs, deadlineMs }) {
      // Task 20: Lazily close expired fight voting rounds and update fight_scores
      if (Date.now() >= deadlineMs) return 0;
      try {
        return await closeExpiredFightsSweep({ nowMs, deadlineMs });
      } catch {
        return 0;
      }
    },

    async runGamesHook({ nowMs, deadlineMs }) {
      // Task 19: Mark games with no move for GAME_IDLE_HOURS (24h) as 'expired'
      if (Date.now() >= deadlineMs) return 0;
      let expiredCount = 0;
      const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

      try {
        const chatsSnap = await db
          .collection('chats')
          .orderBy('lastMessageAt', 'desc')
          .limit(TICK_BATCH_LIMIT)
          .get();

        for (const chatDocSnap of chatsSnap.docs) {
          if (expiredCount >= TICK_BATCH_LIMIT || Date.now() >= deadlineMs) break;
          const activeGamesSnap = await chatDocSnap.ref
            .collection('games')
            .where('status', '==', 'active')
            .limit(10)
            .get();

          for (const gameDocSnap of activeGamesSnap.docs) {
            if (expiredCount >= TICK_BATCH_LIMIT || Date.now() >= deadlineMs) break;
            const gameData = gameDocSnap.data() as {
              updatedAt?: FirestoreTimestamp | null;
              createdAt?: FirestoreTimestamp | null;
              players?: string[];
            };
            const updatedAtMs =
              toTimestampMs(gameData.updatedAt) ?? toTimestampMs(gameData.createdAt);
            if (!isGameIdleExpired(updatedAtMs, nowMs, GAME_IDLE_HOURS)) continue;

            const batch = db.batch();
            batch.update(gameDocSnap.ref, {
              status: 'expired',
              turnUid: null,
              updatedAt: nowTs,
            });
            if (Array.isArray(gameData.players)) {
              for (const pUid of gameData.players) {
                batch.delete(gameDocSnap.ref.collection('secrets').doc(pUid));
              }
            }
            await batch.commit();
            expiredCount += 1;
          }
        }
      } catch {
        // Non-fatal: continue remaining tick hooks
      }

      return expiredCount;
    },

    async runPublicGroupsHook() {
      // Public-group scanning hook (not built)
      return 0;
    },
  };
}

export const firestorePresenceTickStore = createFirestorePresenceTickStore();

export interface PresenceTickRouterDeps {
  store?: PresenceTickStore;
  authMiddleware?: RequestHandler;
  tickAuthMiddleware?: RequestHandler;
  nowFn?: () => number;
  budgetMs?: number;
}

export function createPresenceTickRouter(deps: PresenceTickRouterDeps = {}): express.Router {
  const store = deps.store ?? firestorePresenceTickStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const tickAuthMiddleware = deps.tickAuthMiddleware ?? requireAuthOrTickSecret;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const budgetMs = deps.budgetMs ?? TICK_TIME_BUDGET_MS;

  const router = express.Router();

  // POST /api/presence/heartbeat { deviceId, label }
  router.post(
    '/presence/heartbeat',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const { deviceId, label } = validateHeartbeatInput(req.body);
        const platform = inferPlatformFromUserAgent(req.header('user-agent'));
        const data = await store.recordHeartbeat({
          uid,
          deviceId,
          label,
          platform,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/presence/seen { uids[] (at most 30) }
  router.post(
    '/presence/seen',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const callerUid = req.uid!;
        const uids = validateSeenRequest(req.body);
        const data = await store.getPresenceSeen({
          callerUid,
          uids,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/devices/sign-out-all
  router.post(
    '/devices/sign-out-all',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const data = await store.signOutAllDevices({
          uid,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/tick (lazy signed-in caller OR external caller with x-tick-secret)
  router.post(
    '/tick',
    tickAuthMiddleware,
    async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const startedAtMs = nowFn();
        const deadlineMs = startedAtMs + budgetMs;

        const lock = await store.acquireTickLock(startedAtMs);
        if (!lock.acquired) {
          const skipped: TickRunResponse = {
            ran: false,
            reason: lock.reason,
            tickedAt: new Date(startedAtMs).toISOString(),
          };
          res.json({ ok: true, data: skipped });
          return;
        }

        let wakeSweep = 0;
        let expiredApprovals = 0;
        let expiredConsents = 0;
        let scheduled: TickJobsReport = {
          summariesRun: 0,
          remindersPosted: 0,
          remindersLate: 0,
          botStartersPosted: 0,
          unaddressedReplies: 0,
        };
        let deletedInvites = 0;
        let deletedRateLimits = 0;
        let deletedAccounts = 0;
        let fightsChecked = 0;
        let gamesChecked = 0;
        let publicGroupsScanned = 0;
        let budgetExceeded = false;

        try {
          // (a) Wake sweep: messages from last 5 min with aiHandled === false in hasAI chats
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            wakeSweep = await store.runWakeSweep({ nowMs: nowFn(), deadlineMs, nowFn });
          } else {
            budgetExceeded = true;
          }

          // (b) Expire approvals and pending AI consent requests
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            const expired = await store.expirePendingApprovalsAndConsents({
              nowMs: nowFn(),
              deadlineMs,
              nowFn,
            });
            expiredApprovals = expired.expiredApprovals;
            expiredConsents = expired.expiredConsents;
          } else {
            budgetExceeded = true;
          }

          // (c) Due reminders, bot posts, and summaries (Task 16)
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            scheduled = await store.runScheduledJobs({ nowMs: nowFn(), deadlineMs, nowFn });
          } else {
            budgetExceeded = true;
          }

          // (d) Delete expired invites and old rate_limits documents
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            const cleaned = await store.cleanupInvitesAndRateLimits({
              nowMs: nowFn(),
              deadlineMs,
              nowFn,
            });
            deletedInvites = cleaned.deletedInvites;
            deletedRateLimits = cleaned.deletedRateLimits;
          } else {
            budgetExceeded = true;
          }

          // (e) Finish accounts whose deleteAt has passed (Task 23)
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            deletedAccounts = await store.finalizeDeletedAccounts({
              nowMs: nowFn(),
              deadlineMs,
              nowFn,
            });
          } else {
            budgetExceeded = true;
          }

          // (f) Hooks for fights (Task 19), games (Task 20), and public-group scanning
          if (hasTickBudgetRemaining(startedAtMs, nowFn(), budgetMs)) {
            fightsChecked = store.runFightsHook
              ? await store.runFightsHook({ nowMs: nowFn(), deadlineMs })
              : 0;
            gamesChecked = store.runGamesHook
              ? await store.runGamesHook({ nowMs: nowFn(), deadlineMs })
              : 0;
            publicGroupsScanned = store.runPublicGroupsHook
              ? await store.runPublicGroupsHook({ nowMs: nowFn(), deadlineMs })
              : 0;
          } else {
            budgetExceeded = true;
          }
        } finally {
          await store.finishTickLock(nowFn());
        }

        const response: TickRunResponse = {
          ran: true,
          tickedAt: new Date(startedAtMs).toISOString(),
          budgetExceeded,
          wakeSweep,
          expiredApprovals,
          expiredConsents,
          summariesRun: scheduled.summariesRun,
          remindersPosted: scheduled.remindersPosted,
          remindersLate: scheduled.remindersLate,
          botStartersPosted: scheduled.botStartersPosted,
          unaddressedReplies: scheduled.unaddressedReplies,
          deletedInvites,
          deletedRateLimits,
          deletedAccounts,
          fightsChecked,
          gamesChecked,
          publicGroupsScanned,
        };

        res.json({ ok: true, data: response });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
