import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  AI_CIRCUIT_BREAKER_COOLDOWN_MS,
  AI_CIRCUIT_BREAKER_FAILURES,
  AI_CIRCUIT_BREAKER_WINDOW_MS,
  AI_DEFAULT_MAX_TOKENS,
  AI_MAX_CONCURRENT,
  AI_QUEUE_MAX,
  AI_QUEUE_WAIT_MS,
  AI_RETRY_DELAY_MS,
  AI_TIMEOUT_SECONDS,
  KEY_TEST_MAX_TOKENS,
  MODEL_ALLOWLIST,
  PLATFORM_TOKEN_CAP_PER_REPLY,
  PLATFORM_TOTAL_DAILY_TOKENS,
  PLATFORM_USER_DAILY_TOKENS,
} from '../../src/config';
import type {
  AiPrivateDoc,
  AiProvider,
  AiPublicDoc,
  AiUsageDoc,
  FirestoreTimestamp,
  GatewayErrorCode,
  KeyMetaDoc,
  KeyProvider,
  NoticeItemDoc,
  UserDoc,
  UserStatus,
} from '../../src/types';
import { computeEstimatedCostUsd } from './aiValidation';
import { isValidEntityId } from './chatValidation';
import { isOwnerAccountActive } from './dataExportDeletion';
import { AppError } from './errors';
import { db } from './firebaseAdmin';
import { extractKeyLast4, getKey, sanitizeErrorMessage, type GetKeyDeps } from './keys';
import {
  buildLegacyAiUsageDocId,
  buildPlatformLimitNotice,
  buildPlatformUsageDocIds,
  checkPlatformTokenQuota,
  evaluateUsageNoticesForDay,
  formatDateKeyInTz,
  nextMidnightInTzMs,
  normalizeTimeZone,
  type OwnerNoticeDraft,
} from './usageLimits';
import { callAnthropic } from './providers/anthropic';
import { callGoogle, resolveActiveGoogleModel } from './providers/google';
import { callOpenAi } from './providers/openai';
import {
  ProviderAdapterError,
  type GatewayMessage,
  type ProviderCallInput,
  type ProviderCallResult,
} from './providers/types';

export type { GatewayMessage, ProviderCallResult };

/**
 * Purposes that post or return user-facing output and therefore increment ai_usage.messages by 1.
 * Background/internal purposes (e.g. 'decide', 'memory', 'classify', 'key_test') track tokens & cost
 * without incrementing the user-facing daily message count.
 */
export const MESSAGE_COUNTING_PURPOSES = new Set<string>([
  'reply',
  'draft_blocks',
  'summary',
  'bot',
  'fight',
  'dev_test',
  'chat',
  'post',
]);

export function shouldIncrementMessages(purpose: string): boolean {
  return MESSAGE_COUNTING_PURPOSES.has(purpose);
}

export interface CallModelInput {
  aiId: string;
  system?: string;
  messages: GatewayMessage[];
  maxTokens: number;
  purpose: string;
  chatId?: string | null;
  signal?: AbortSignal;
}

export interface CallModelResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
  costEstimate: number;
  costIsEstimate: true;
  provider: AiProvider;
  model: string;
  aiName: string;
  durationMs: number;
}

export interface LoadedAiContext {
  aiId: string;
  aiStatus?: 'active' | 'deleted' | 'suspended';
  aiPublic: AiPublicDoc;
  aiPrivate: AiPrivateDoc;
  keyMeta: (KeyMetaDoc & { id: string }) | null;
  /** Owner's IANA time zone from users/{ownerId}.tz (defaults to 'UTC'). */
  ownerTz?: string;
  /** Owner's account status — pending_deletion/deleted/banned immediately halts AI execution. */
  ownerStatus?: UserStatus;
  ownerBanned?: boolean;
}

export interface GatewayStore {
  loadAiContext(aiId: string): Promise<LoadedAiContext | null>;

  recordAuthFailure(params: {
    aiId: string;
    keyId: string | null;
    httpStatus: number;
    ownerMessage: string;
    nowMs: number;
  }): Promise<void>;

  recordKeyFailure(params: {
    keyId: string;
    nowMs: number;
  }): Promise<{ failures: number; breakerUntilMs: number | null }>;

  resetKeyBreaker(params: { keyId: string }): Promise<void>;

  recordUsageSuccess(params: {
    aiId: string;
    ownerId: string;
    dateKey: string;
    legacyDateKey?: string;
    incrementMessages: boolean;
    tokensIn: number;
    tokensOut: number;
    costEstimate: number;
    dailyLimit?: number;
    resetsAtMs?: number;
  }): Promise<{ messagesToday?: number } | void>;

  checkPlatformQuota?(params: {
    ownerId: string;
    nowMs: number;
  }): Promise<{ globalTokensToday: number; userTokensToday: number }>;

  recordPlatformTokens?(params: {
    ownerId: string;
    tokens: number;
    nowMs: number;
  }): Promise<void>;

  recordPlatformLimitPause?(params: {
    aiId: string;
    ownerId: string;
    resetsAtMs: number;
    notice: OwnerNoticeDraft;
    nowMs: number;
  }): Promise<void>;

  recordTypedCallFailure?(params: {
    aiId: string;
    errorCode: GatewayErrorCode;
    ownerMessage: string;
    httpStatus: number;
  }): Promise<void>;

  writeOwnerNoticeOnce?(params: {
    ownerId: string;
    notice: OwnerNoticeDraft;
    nowMs: number;
  }): Promise<void>;
}

export type ProviderAdapterFn = (input: ProviderCallInput) => Promise<ProviderCallResult>;

export interface ProviderAdapters {
  google: ProviderAdapterFn;
  openai: ProviderAdapterFn;
  anthropic: ProviderAdapterFn;
}

export interface GatewayLogEntry {
  event: 'gateway_call' | 'gateway_key_test';
  purpose: string;
  aiId?: string;
  provider: AiProvider;
  model: string;
  tokensIn: number;
  tokensOut: number;
  durationMs: number;
  ok: boolean;
  errorCode?: string;
}

export interface GatewayDeps {
  store?: GatewayStore;
  adapters?: Partial<ProviderAdapters>;
  loadLimiter?: GatewayLoadLimiter;
  getKeyFn?: typeof getKey;
  getKeyDeps?: GetKeyDeps;
  env?: Record<string, string | undefined>;
  nowFn?: () => number;
  timeoutMs?: number;
  retryDelayMs?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  logFn?: (entry: GatewayLogEntry) => void;
  /**
   * Dev-only override for the ?dev=1 "Call with a wrong key" test button.
   * Never set by production routes.
   */
  overrideApiKey?: string;
  skipKeyMutation?: boolean;
}

/* ============================================================================
 * Pure Helpers: Provider Labels, Max Tokens, Owner-Facing Error Formatting
 * ============================================================================ */

export function formatProviderDisplayName(provider: AiProvider): string {
  switch (provider) {
    case 'openai':
      return 'OpenAI';
    case 'anthropic':
      return 'Anthropic';
    case 'google':
      return 'Google';
    case 'hai':
      return 'HAI Platform';
  }
}

export function inferAiProvider(aiPrivate: Partial<AiPrivateDoc>, aiPublic: Partial<AiPublicDoc>): AiProvider {
  if (aiPrivate.provider) return aiPrivate.provider;
  if (aiPublic.provider) return aiPublic.provider;
  if (!aiPrivate.keyId) return 'hai';
  const model = (aiPublic.model || '').toLowerCase();
  if (model.startsWith('gpt')) return 'openai';
  if (model.startsWith('claude')) return 'anthropic';
  return 'google';
}

/**
 * Computes the effective output token cap:
 * smallest of requested maxTokens, the AI's own token cap, and (for 'hai') PLATFORM_TOKEN_CAP_PER_REPLY.
 */
export function resolveMaxTokens(params: {
  requested: number;
  aiCap?: number | null;
  provider: AiProvider;
}): number {
  const safeRequested = Number.isFinite(params.requested) && params.requested > 0
    ? Math.floor(params.requested)
    : AI_DEFAULT_MAX_TOKENS;
  const safeAiCap =
    typeof params.aiCap === 'number' && Number.isFinite(params.aiCap) && params.aiCap > 0
      ? Math.floor(params.aiCap)
      : AI_DEFAULT_MAX_TOKENS;

  let cap = Math.min(safeRequested, safeAiCap);
  if (params.provider === 'hai') {
    cap = Math.min(cap, PLATFORM_TOKEN_CAP_PER_REPLY);
  }
  return Math.max(1, cap);
}

export function formatClockHHMM(nowMs: number): string {
  const d = new Date(nowMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatOwnerGatewayError(params: {
  code: GatewayErrorCode | 'no_key';
  provider: AiProvider;
  aiName?: string;
  keyLast4?: string | null;
  httpStatus?: number;
  nowMs: number;
  timeoutSeconds?: number;
}): string {
  const providerName = formatProviderDisplayName(params.provider);
  const aiLabel = params.aiName?.trim() || 'This AI';
  const timeStr = formatClockHHMM(params.nowMs);
  const keyTag = params.keyLast4 ? ` for key ····${params.keyLast4}` : '';
  const timeoutSecs = params.timeoutSeconds ?? AI_TIMEOUT_SECONDS;

  switch (params.code) {
    case 'provider_auth': {
      const statusNum = params.httpStatus === 403 ? 403 : 401;
      if (params.aiName) {
        return `${providerName} returned ${statusNum}${keyTag} at ${timeStr}. ${aiLabel} can't reply until you replace it.`;
      }
      return `${providerName} returned ${statusNum}${keyTag} at ${timeStr}. The API key was refused.`;
    }
    case 'provider_timeout':
      return `The request timed out after ${timeoutSecs} s. Nothing was sent.`;
    case 'provider_rate':
      return `${providerName} rate-limited${keyTag || ' this request'} at ${timeStr}. Try again in a moment.`;
    case 'provider_unavailable':
      return `${providerName} is temporarily paused${keyTag} after repeated failures. Try again in a minute.`;
    case 'platform_limit':
      return 'HAI AIs are paused for today.';
    case 'ai_busy':
      return 'AI gateway is busy right now. Try again in a few seconds.';
    case 'no_key':
      return `${aiLabel} has no provider key linked. Add a key in AIs → Keys.`;
    case 'provider_error':
    default:
      return `${providerName} returned an error for ${aiLabel} at ${timeStr}. Nothing was sent.`;
  }
}

export function mapGatewayErrorToHttpStatus(code: GatewayErrorCode | 'no_key'): number {
  switch (code) {
    case 'provider_auth':
      return 401;
    case 'provider_rate':
    case 'platform_limit':
      return 429;
    case 'provider_timeout':
      return 504;
    case 'provider_unavailable':
    case 'ai_busy':
      return 503;
    case 'no_key':
      return 400;
    case 'provider_error':
    default:
      return 502;
  }
}

/* ============================================================================
 * In-Memory Load Protection (Safety Valve Only)
 * Allows at most AI_MAX_CONCURRENT active calls and AI_QUEUE_MAX waiting calls
 * for at most AI_QUEUE_WAIT_MS (5 s); beyond that throws 'ai_busy' immediately.
 * ============================================================================ */

interface QueueWaiter {
  resolve: () => void;
  reject: (err: AppError) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanupSignal: () => void;
}

export class GatewayLoadLimiter {
  private active = 0;
  private readonly queue: QueueWaiter[] = [];
  private readonly maxConcurrent: number;
  private readonly maxQueue: number;
  private readonly maxQueueWaitMs: number;

  constructor(opts?: {
    maxConcurrent?: number;
    maxQueue?: number;
    maxQueueWaitMs?: number;
  }) {
    this.maxConcurrent = opts?.maxConcurrent ?? AI_MAX_CONCURRENT;
    this.maxQueue = opts?.maxQueue ?? AI_QUEUE_MAX;
    this.maxQueueWaitMs = opts?.maxQueueWaitMs ?? AI_QUEUE_WAIT_MS;
  }

  getStats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length };
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new AppError('ai_busy', 'Request was cancelled while waiting for a gateway slot.', 503);
    }

    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return this.createReleaseFn();
    }

    if (this.queue.length >= this.maxQueue) {
      throw new AppError(
        'ai_busy',
        'AI gateway is busy right now. Try again in a few seconds.',
        503
      );
    }

    await new Promise<void>((resolve, reject) => {
      const removeFromQueue = (waiter: QueueWaiter) => {
        const idx = this.queue.indexOf(waiter);
        if (idx >= 0) this.queue.splice(idx, 1);
      };

      const onAbort = () => {
        removeFromQueue(waiter);
        clearTimeout(waiter.timer);
        reject(new AppError('ai_busy', 'AI gateway is busy right now. Try again in a few seconds.', 503));
      };

      const timer = setTimeout(() => {
        removeFromQueue(waiter);
        waiter.cleanupSignal();
        reject(new AppError('ai_busy', 'AI gateway is busy right now. Try again in a few seconds.', 503));
      }, Math.max(1, this.maxQueueWaitMs));

      const waiter: QueueWaiter = {
        resolve: () => {
          clearTimeout(timer);
          waiter.cleanupSignal();
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          waiter.cleanupSignal();
          reject(err);
        },
        timer,
        cleanupSignal: () => {
          if (signal) signal.removeEventListener('abort', onAbort);
        },
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.queue.push(waiter);
    });

    return this.createReleaseFn();
  }

  private createReleaseFn(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) {
        // Transfer active slot directly to the next waiting caller
        next.resolve();
      } else {
        this.active = Math.max(0, this.active - 1);
      }
    };
  }
}

export const defaultLoadLimiter = new GatewayLoadLimiter();

/* ============================================================================
 * Default Firestore Store (Circuit Breaker + Auth Failure + Usage Increment)
 * ============================================================================ */

export function computeNextCircuitBreakerState(
  prev: {
    breakerFailures?: number;
    breakerWindowStartMs?: number | null;
    breakerUntilMs?: number | null;
  },
  nowMs: number
): {
  breakerFailures: number;
  breakerWindowStartMs: number;
  breakerUntilMs: number | null;
} {
  const withinWindow =
    typeof prev.breakerWindowStartMs === 'number' &&
    nowMs - prev.breakerWindowStartMs <= AI_CIRCUIT_BREAKER_WINDOW_MS;

  const failures = withinWindow ? Math.max(0, Number(prev.breakerFailures ?? 0) || 0) + 1 : 1;
  const windowStart = withinWindow ? prev.breakerWindowStartMs! : nowMs;
  const breakerUntilMs =
    failures >= AI_CIRCUIT_BREAKER_FAILURES
      ? nowMs + AI_CIRCUIT_BREAKER_COOLDOWN_MS
      : typeof prev.breakerUntilMs === 'number' && prev.breakerUntilMs > nowMs
        ? prev.breakerUntilMs
        : null;

  return {
    breakerFailures: failures,
    breakerWindowStartMs: windowStart,
    breakerUntilMs,
  };
}

export const firestoreGatewayStore: GatewayStore = {
  async loadAiContext(aiId) {
    const [aiSnap, pubSnap, privSnap] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
    ]);
    if (!pubSnap.exists || !privSnap.exists) {
      return null;
    }
    const aiStatus = aiSnap.exists
      ? ((aiSnap.data() as { status?: 'active' | 'deleted' | 'suspended' }).status ?? 'active')
      : 'active';
    const aiPublic = pubSnap.data() as AiPublicDoc;
    const aiPrivate = privSnap.data() as AiPrivateDoc;

    const [keySnap, ownerSnap] = await Promise.all([
      aiPrivate.keyId ? db.collection('key_meta').doc(aiPrivate.keyId).get() : Promise.resolve(null),
      aiPrivate.ownerId ? db.collection('users').doc(aiPrivate.ownerId).get() : Promise.resolve(null),
    ]);

    let keyMeta: (KeyMetaDoc & { id: string }) | null = null;
    if (keySnap && keySnap.exists) {
      keyMeta = { id: keySnap.id, ...(keySnap.data() as KeyMetaDoc) };
    }

    const ownerDoc = ownerSnap?.exists ? (ownerSnap.data() as Partial<UserDoc>) : null;
    const ownerTz = normalizeTimeZone(ownerDoc?.tz);
    const ownerStatus: UserStatus = ownerDoc?.status ?? 'active';
    const ownerBanned = Boolean(ownerDoc?.banned === true);

    return { aiId, aiStatus, aiPublic, aiPrivate, keyMeta, ownerTz, ownerStatus, ownerBanned };
  },

  async recordAuthFailure({ aiId, keyId, httpStatus, ownerMessage, nowMs }) {
    const aiPrivateRef = db.collection('ai_private').doc(aiId);
    const errorDetail = {
      code: httpStatus === 403 ? 403 : 401,
      message: 'API key was rejected',
    };

    if (!keyId) {
      await aiPrivateRef.update({
        status: 'error',
        error: ownerMessage,
        errorDetail,
      });
      return;
    }

    const keyMetaRef = db.collection('key_meta').doc(keyId);
    const providerKeyRef = db.collection('provider_keys').doc(keyId);

    await db.runTransaction(async (tx) => {
      const [metaSnap, secretSnap] = await Promise.all([
        tx.get(keyMetaRef),
        tx.get(providerKeyRef),
      ]);

      if (metaSnap.exists) {
        const prev = metaSnap.data() as KeyMetaDoc;
        const breaker = computeNextCircuitBreakerState(prev, nowMs);
        tx.update(keyMetaRef, {
          status: 'bad',
          lastError: 'API key was rejected',
          breakerFailures: breaker.breakerFailures,
          breakerWindowStartMs: breaker.breakerWindowStartMs,
          breakerUntilMs: breaker.breakerUntilMs,
        });
      }

      if (secretSnap.exists) {
        tx.update(providerKeyRef, {
          status: 'bad',
        });
      }

      tx.update(aiPrivateRef, {
        status: 'error',
        error: ownerMessage,
        errorDetail,
      });
    });
  },

  async recordKeyFailure({ keyId, nowMs }) {
    const keyMetaRef = db.collection('key_meta').doc(keyId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(keyMetaRef);
      if (!snap.exists) {
        return { failures: 0, breakerUntilMs: null };
      }
      const prev = snap.data() as KeyMetaDoc;
      const breaker = computeNextCircuitBreakerState(prev, nowMs);
      tx.update(keyMetaRef, {
        breakerFailures: breaker.breakerFailures,
        breakerWindowStartMs: breaker.breakerWindowStartMs,
        breakerUntilMs: breaker.breakerUntilMs,
      });
      return {
        failures: breaker.breakerFailures,
        breakerUntilMs: breaker.breakerUntilMs,
      };
    });
  },

  async resetKeyBreaker({ keyId }) {
    const keyMetaRef = db.collection('key_meta').doc(keyId);
    await keyMetaRef.update({
      breakerFailures: 0,
      breakerWindowStartMs: null,
      breakerUntilMs: null,
    });
  },

  async recordUsageSuccess({
    aiId,
    ownerId,
    dateKey,
    legacyDateKey,
    incrementMessages,
    tokensIn,
    tokensOut,
    costEstimate,
    dailyLimit,
    resetsAtMs,
  }) {
    const usageRef = db.collection('ai_usage').doc(`${aiId}_${dateKey}`);
    const legacyRef =
      legacyDateKey && legacyDateKey !== dateKey
        ? db.collection('ai_usage').doc(`${aiId}_${legacyDateKey}`)
        : null;
    const aiPrivateRef = db.collection('ai_private').doc(aiId);

    const safeIn = Math.max(0, Math.floor(tokensIn));
    const safeOut = Math.max(0, Math.floor(tokensOut));
    const safeCost = Math.max(0, Number(costEstimate) || 0);

    const messagesToday = await db.runTransaction(async (tx) => {
      const [usageSnap, legacySnap] = await Promise.all([
        tx.get(usageRef),
        legacyRef ? tx.get(legacyRef) : Promise.resolve(null),
      ]);

      const cur = usageSnap.exists ? (usageSnap.data() as Partial<AiUsageDoc>) : null;
      const legacy = legacySnap?.exists ? (legacySnap.data() as Partial<AiUsageDoc>) : null;
      const prevMsgs =
        Math.max(0, Number(cur?.messages ?? 0) || 0) +
        (cur ? 0 : Math.max(0, Number(legacy?.messages ?? 0) || 0));
      const nextMsgs = prevMsgs + (incrementMessages ? 1 : 0);

      const payload: Record<string, unknown> = {
        ownerId,
        tokensIn: FieldValue.increment(safeIn),
        tokensOut: FieldValue.increment(safeOut),
        costEstimate: FieldValue.increment(safeCost),
      };
      if (incrementMessages) {
        payload.messages = cur ? FieldValue.increment(1) : nextMsgs;
      } else if (!cur) {
        payload.messages = prevMsgs;
      }
      tx.set(usageRef, payload, { merge: true });

      const nextStatus =
        typeof dailyLimit === 'number' && dailyLimit > 0 && nextMsgs >= dailyLimit
          ? 'limit'
          : 'ok';
      const privUpdate: Record<string, unknown> = {
        status: nextStatus,
        error: null,
        errorDetail: null,
      };
      if (typeof resetsAtMs === 'number' && Number.isFinite(resetsAtMs)) {
        privUpdate.resetsAt = Timestamp.fromMillis(resetsAtMs);
      }
      tx.set(aiPrivateRef, privUpdate, { merge: true });

      return nextMsgs;
    });

    return { messagesToday };
  },

  async checkPlatformQuota({ ownerId, nowMs }) {
    const ids = buildPlatformUsageDocIds(ownerId, nowMs);
    const [globalSnap, userSnap] = await Promise.all([
      db.collection('platform_usage').doc(ids.globalDocId).get(),
      db.collection('platform_usage').doc(ids.userDocId).get(),
    ]);
    const globalTokensToday = globalSnap.exists
      ? Math.max(0, Number((globalSnap.data() as { tokens?: number }).tokens ?? 0) || 0)
      : 0;
    const userTokensToday = userSnap.exists
      ? Math.max(0, Number((userSnap.data() as { tokens?: number }).tokens ?? 0) || 0)
      : 0;
    return { globalTokensToday, userTokensToday };
  },

  async recordPlatformTokens({ ownerId, tokens, nowMs }) {
    const safeTokens = Math.max(0, Math.floor(tokens));
    if (safeTokens <= 0) return;
    const ids = buildPlatformUsageDocIds(ownerId, nowMs);
    const batch = db.batch();
    batch.set(
      db.collection('platform_usage').doc(ids.globalDocId),
      {
        tokens: FieldValue.increment(safeTokens),
        calls: FieldValue.increment(1),
        updatedAt: Timestamp.fromMillis(nowMs),
      },
      { merge: true }
    );
    batch.set(
      db.collection('platform_usage').doc(ids.userDocId),
      {
        ownerId,
        tokens: FieldValue.increment(safeTokens),
        calls: FieldValue.increment(1),
        updatedAt: Timestamp.fromMillis(nowMs),
      },
      { merge: true }
    );
    await batch.commit();
  },

  async recordPlatformLimitPause({ aiId, ownerId, resetsAtMs, notice, nowMs }) {
    const aiPrivateRef = db.collection('ai_private').doc(aiId);
    const noticeRef = db.collection('notices').doc(ownerId).collection('items').doc(notice.id);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    await db.runTransaction(async (tx) => {
      const existingNotice = await tx.get(noticeRef);
      tx.set(
        aiPrivateRef,
        {
          status: 'limit',
          error: null,
          errorDetail: null,
          resetsAt: Timestamp.fromMillis(resetsAtMs),
        },
        { merge: true }
      );
      if (!existingNotice.exists) {
        const noticeDoc: NoticeItemDoc = {
          kind: notice.kind,
          tone: notice.tone,
          title: notice.title,
          body: notice.body,
          action: notice.action,
          aiId: notice.aiId,
          chatId: notice.chatId,
          createdAt: nowTs,
          readAt: null,
        };
        tx.set(noticeRef, noticeDoc);
      }
    });
  },

  async recordTypedCallFailure({ aiId, ownerMessage, httpStatus }) {
    await db
      .collection('ai_private')
      .doc(aiId)
      .set(
        {
          status: 'error',
          error: ownerMessage,
          errorDetail: {
            code: httpStatus,
            message: ownerMessage,
          },
        },
        { merge: true }
      );
  },

  async writeOwnerNoticeOnce({ ownerId, notice, nowMs }) {
    const noticeRef = db.collection('notices').doc(ownerId).collection('items').doc(notice.id);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(noticeRef);
      if (existing.exists) return;
      const noticeDoc: NoticeItemDoc = {
        kind: notice.kind,
        tone: notice.tone,
        title: notice.title,
        body: notice.body,
        action: notice.action,
        aiId: notice.aiId,
        chatId: notice.chatId,
        createdAt: nowTs,
        readAt: null,
      };
      tx.set(noticeRef, noticeDoc);
    });
  },
};

/* ============================================================================
 * Sleep + Adapter Dispatch + Structured Logger (Zero Secret/Text Leakage)
 * ============================================================================ */

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ProviderAdapterError('provider_timeout', 'Request aborted before retry.', 504));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProviderAdapterError('provider_timeout', 'Request aborted during retry wait.', 504));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function defaultLogGateway(entry: GatewayLogEntry): void {
  // Strictly logs ONLY purpose, aiId, provider, model, token counts, durationMs, ok, and errorCode.
  // Never logs API keys, system prompts, persona text, or message text.
  console.info(JSON.stringify(entry));
}

function resolveAdapter(provider: AiProvider, overrides?: Partial<ProviderAdapters>): ProviderAdapterFn {
  if (provider === 'openai') return overrides?.openai ?? callOpenAi;
  if (provider === 'anthropic') return overrides?.anthropic ?? callAnthropic;
  return overrides?.google ?? callGoogle;
}

async function executeWithSingleRetry(params: {
  adapter: ProviderAdapterFn;
  callInput: ProviderCallInput;
  retryDelayMs: number;
  sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<ProviderCallResult> {
  let attempt = 0;
  while (true) {
    try {
      return await params.adapter(params.callInput);
    } catch (err) {
      const adapterErr =
        err instanceof ProviderAdapterError
          ? err
          : new ProviderAdapterError('provider_error', 'Provider call failed.', 502);

      const retryable =
        adapterErr.code === 'provider_timeout' || adapterErr.code === 'provider_rate';

      if (retryable && attempt === 0 && !params.callInput.signal?.aborted) {
        attempt += 1;
        await params.sleepFn(params.retryDelayMs, params.callInput.signal);
        continue;
      }

      throw adapterErr;
    }
  }
}

/* ============================================================================
 * Public Gateway Function #1: callModel(...)
 * One function for every AI call across HAI.
 * ============================================================================ */

export async function callModel(
  input: CallModelInput,
  deps: GatewayDeps = {}
): Promise<CallModelResult> {
  if (!isValidEntityId(input.aiId)) {
    throw new AppError('validation_error', 'Invalid AI id.', 400);
  }
  if (!Array.isArray(input.messages) || input.messages.length === 0) {
    throw new AppError('validation_error', 'At least one message is required.', 400);
  }

  const store = deps.store ?? firestoreGatewayStore;
  const limiter = deps.loadLimiter ?? defaultLoadLimiter;
  const getKeyFn = deps.getKeyFn ?? getKey;
  const env = deps.env ?? process.env;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? AI_TIMEOUT_SECONDS * 1_000;
  const retryDelayMs = deps.retryDelayMs ?? AI_RETRY_DELAY_MS;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const logFn = deps.logFn ?? defaultLogGateway;

  const ctx = await store.loadAiContext(input.aiId);
  if (!ctx) {
    throw new AppError('not_found', 'AI profile not found.', 404);
  }
  if (ctx.aiStatus === 'suspended' || ctx.aiStatus === 'deleted') {
    throw new AppError('ai_suspended', 'This AI has been suspended and cannot reply.', 403);
  }
  if (!isOwnerAccountActive(ctx.ownerStatus, ctx.ownerBanned)) {
    throw new AppError(
      'ai_owner_inactive',
      'This AI is paused because its owner account is no longer active.',
      403
    );
  }

  const provider = inferAiProvider(ctx.aiPrivate, ctx.aiPublic);
  const model =
    provider === 'google' || provider === 'hai'
      ? resolveActiveGoogleModel(ctx.aiPublic.model)
      : ctx.aiPublic.model;
  const aiName = ctx.aiPublic.name || 'AI';
  const ownerTz = normalizeTimeZone(ctx.ownerTz);
  const nowMs = nowFn();

  // Task 17: Platform guard for provider 'hai'
  // Check platform_usage/{yyyymmdd} (all users) and platform_usage/{yyyymmdd_uid} (per user)
  if (provider === 'hai' && !deps.overrideApiKey && store.checkPlatformQuota) {
    const quota = await store.checkPlatformQuota({
      ownerId: ctx.aiPrivate.ownerId,
      nowMs,
    });
    const decision = checkPlatformTokenQuota({
      globalTokensToday: quota.globalTokensToday,
      userTokensToday: quota.userTokensToday,
      totalCap: PLATFORM_TOTAL_DAILY_TOKENS,
      userCap: PLATFORM_USER_DAILY_TOKENS,
    });
    if (!decision.allowed) {
      const utcNextMidnightMs = nextMidnightInTzMs(nowMs, 'UTC');
      const ownerDateKey = formatDateKeyInTz(nowMs, ownerTz);
      const notice = buildPlatformLimitNotice({
        aiId: input.aiId,
        aiName,
        chatId: input.chatId ?? ctx.aiPrivate.privateChatId ?? null,
        dateKey: ownerDateKey,
        resetsAtMs: utcNextMidnightMs,
        nowMs,
        ownerTz,
      });
      if (!deps.skipKeyMutation && store.recordPlatformLimitPause) {
        await store
          .recordPlatformLimitPause({
            aiId: input.aiId,
            ownerId: ctx.aiPrivate.ownerId,
            resetsAtMs: utcNextMidnightMs,
            notice,
            nowMs,
          })
          .catch(() => {});
      }
      logFn({
        event: 'gateway_call',
        purpose: input.purpose,
        aiId: input.aiId,
        provider,
        model,
        tokensIn: 0,
        tokensOut: 0,
        durationMs: 0,
        ok: false,
        errorCode: 'platform_limit',
      });
      throw new AppError('platform_limit', 'HAI AIs are paused for today', 429);
    }
  }

  // Circuit breaker check (stored in Firestore on key_meta)
  if (
    provider !== 'hai' &&
    ctx.keyMeta &&
    !deps.overrideApiKey &&
    typeof ctx.keyMeta.breakerUntilMs === 'number' &&
    ctx.keyMeta.breakerUntilMs > nowMs
  ) {
    const ownerMsg = formatOwnerGatewayError({
      code: 'provider_unavailable',
      provider,
      aiName,
      keyLast4: ctx.keyMeta.last4,
      nowMs,
    });
    logFn({
      event: 'gateway_call',
      purpose: input.purpose,
      aiId: input.aiId,
      provider,
      model,
      tokensIn: 0,
      tokensOut: 0,
      durationMs: 0,
      ok: false,
      errorCode: 'provider_unavailable',
    });
    throw new AppError('provider_unavailable', ownerMsg, 503);
  }

  // Choose the API key
  let apiKey = '';
  let keyLast4: string | null = ctx.keyMeta?.last4 ?? null;
  const keyId = provider === 'hai' ? null : ctx.aiPrivate.keyId ?? null;

  if (deps.overrideApiKey) {
    apiKey = deps.overrideApiKey;
    keyLast4 = extractKeyLast4(apiKey);
  } else if (provider === 'hai') {
    const platformKey = env.GEMINI_API_KEY;
    if (!platformKey || platformKey === 'MY_GEMINI_API_KEY') {
      const ownerMsg = formatOwnerGatewayError({
        code: 'provider_auth',
        provider: 'hai',
        aiName,
        httpStatus: 401,
        nowMs,
      });
      throw new AppError('provider_auth', ownerMsg, 503);
    }
    apiKey = platformKey;
  } else {
    if (!keyId) {
      const ownerMsg = formatOwnerGatewayError({
        code: 'no_key',
        provider,
        aiName,
        nowMs,
      });
      throw new AppError('no_key', ownerMsg, 400);
    }
    const decrypted = await getKeyFn(keyId, ctx.aiPrivate.ownerId, deps.getKeyDeps);
    apiKey = decrypted.apiKey;
    keyLast4 = decrypted.last4;
  }

  const effectiveMaxTokens = resolveMaxTokens({
    requested: input.maxTokens,
    aiCap: ctx.aiPrivate.maxTokens ?? AI_DEFAULT_MAX_TOKENS,
    provider,
  });

  // In-memory load protection (max AI_MAX_CONCURRENT active, AI_QUEUE_MAX queued <= 5 s)
  const release = await limiter.acquire(input.signal);
  const startedAt = nowFn();

  try {
    const adapter = resolveAdapter(provider, deps.adapters);
    const result = await executeWithSingleRetry({
      adapter,
      callInput: {
        apiKey,
        model,
        system: input.system,
        messages: input.messages,
        maxTokens: effectiveMaxTokens,
        timeoutMs,
        signal: input.signal,
      },
      retryDelayMs,
      sleepFn,
    });

    const finishedAt = nowFn();
    const durationMs = Math.max(0, finishedAt - startedAt);
    const costEstimate = computeEstimatedCostUsd(model, result.tokensIn, result.tokensOut);

    // Clear circuit breaker failure counters on successful call
    if (
      keyId &&
      !deps.skipKeyMutation &&
      ctx.keyMeta &&
      ((ctx.keyMeta.breakerFailures ?? 0) > 0 || ctx.keyMeta.breakerUntilMs)
    ) {
      await store.resetKeyBreaker({ keyId }).catch(() => {});
    }

    // Record daily usage in the owner's timezone (ai_usage/{aiId}_{yyyymmdd})
    const ownerDateKey = formatDateKeyInTz(finishedAt, ownerTz);
    const legacyId = buildLegacyAiUsageDocId(input.aiId, finishedAt, ownerTz);
    const legacyDateKey = legacyId.slice(input.aiId.length + 1);
    const resetsAtMs = nextMidnightInTzMs(finishedAt, ownerTz);
    const countsMessage = shouldIncrementMessages(input.purpose);

    const usageResult = await store.recordUsageSuccess({
      aiId: input.aiId,
      ownerId: ctx.aiPrivate.ownerId,
      dateKey: ownerDateKey,
      legacyDateKey,
      incrementMessages: countsMessage,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costEstimate,
      dailyLimit: ctx.aiPrivate.dailyLimit,
      resetsAtMs,
    });

    // Track platform-wide & per-user token spend for provider 'hai'
    if (provider === 'hai' && !deps.skipKeyMutation && store.recordPlatformTokens) {
      const totalTokens = Math.max(0, result.tokensIn) + Math.max(0, result.tokensOut);
      await store
        .recordPlatformTokens({
          ownerId: ctx.aiPrivate.ownerId,
          tokens: totalTokens,
          nowMs: finishedAt,
        })
        .catch(() => {});
    }

    // Emit at most one warning notice (at warnAtPercent) and one 'Daily limit reached' notice per day
    const usedAfter =
      usageResult && typeof usageResult.messagesToday === 'number'
        ? usageResult.messagesToday
        : null;
    if (countsMessage && usedAfter !== null && store.writeOwnerNoticeOnce) {
      const noticeDrafts = evaluateUsageNoticesForDay({
        aiId: input.aiId,
        aiName,
        chatId: input.chatId ?? ctx.aiPrivate.privateChatId ?? null,
        dateKey: ownerDateKey,
        usedAfter,
        dailyLimit: ctx.aiPrivate.dailyLimit,
        warnAtPercent: ctx.aiPrivate.warnAtPercent,
        resetsAtMs,
        nowMs: finishedAt,
        ownerTz,
      });
      for (const draft of noticeDrafts) {
        await store
          .writeOwnerNoticeOnce({
            ownerId: ctx.aiPrivate.ownerId,
            notice: draft,
            nowMs: finishedAt,
          })
          .catch(() => {});
      }
    }

    logFn({
      event: 'gateway_call',
      purpose: input.purpose,
      aiId: input.aiId,
      provider,
      model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      durationMs,
      ok: true,
    });

    return {
      text: result.text,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costEstimate,
      costIsEstimate: true,
      provider,
      model,
      aiName,
      durationMs,
    };
  } catch (err) {
    const finishedAt = nowFn();
    const durationMs = Math.max(0, finishedAt - startedAt);
    const adapterErr =
      err instanceof ProviderAdapterError
        ? err
        : new ProviderAdapterError('provider_error', 'Provider call failed.', 502);

    const ownerMsg = sanitizeErrorMessage(
      formatOwnerGatewayError({
        code: adapterErr.code,
        provider,
        aiName,
        keyLast4,
        httpStatus: adapterErr.httpStatus,
        nowMs: finishedAt,
        timeoutSeconds: Math.max(1, Math.round(timeoutMs / 1_000)),
      }),
      apiKey
    );

    if (!deps.skipKeyMutation) {
      if (adapterErr.code === 'provider_auth') {
        await store
          .recordAuthFailure({
            aiId: input.aiId,
            keyId,
            httpStatus: adapterErr.httpStatus === 403 ? 403 : 401,
            ownerMessage: ownerMsg,
            nowMs: finishedAt,
          })
          .catch(() => {});
      } else {
        if (keyId) {
          await store
            .recordKeyFailure({
              keyId,
              nowMs: finishedAt,
            })
            .catch(() => {});
        }
        if (store.recordTypedCallFailure) {
          await store
            .recordTypedCallFailure({
              aiId: input.aiId,
              errorCode: adapterErr.code,
              ownerMessage: ownerMsg,
              httpStatus: mapGatewayErrorToHttpStatus(adapterErr.code),
            })
            .catch(() => {});
        }
      }
    }

    logFn({
      event: 'gateway_call',
      purpose: input.purpose,
      aiId: input.aiId,
      provider,
      model,
      tokensIn: 0,
      tokensOut: 0,
      durationMs,
      ok: false,
      errorCode: adapterErr.code,
    });

    throw new AppError(
      adapterErr.code,
      ownerMsg,
      mapGatewayErrorToHttpStatus(adapterErr.code)
    );
  } finally {
    release();
  }
}

/* ============================================================================
 * Public Gateway Function #2: testProviderKeyLive(...)
 * 5-token live verification called by POST /api/keys before saving a key.
 * ============================================================================ */

export async function testProviderKeyLive(
  params: {
    provider: KeyProvider;
    apiKey: string;
    model?: string;
    signal?: AbortSignal;
  },
  deps: Pick<
    GatewayDeps,
    'adapters' | 'loadLimiter' | 'nowFn' | 'timeoutMs' | 'retryDelayMs' | 'sleepFn' | 'logFn'
  > = {}
): Promise<ProviderCallResult> {
  const limiter = deps.loadLimiter ?? defaultLoadLimiter;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? AI_TIMEOUT_SECONDS * 1_000;
  const retryDelayMs = deps.retryDelayMs ?? AI_RETRY_DELAY_MS;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const logFn = deps.logFn ?? defaultLogGateway;

  const model = params.model ?? MODEL_ALLOWLIST[params.provider][0];
  const keyLast4 = extractKeyLast4(params.apiKey);

  const release = await limiter.acquire(params.signal);
  const startedAt = nowFn();

  try {
    const adapter = resolveAdapter(params.provider, deps.adapters);
    const result = await executeWithSingleRetry({
      adapter,
      callInput: {
        apiKey: params.apiKey,
        model,
        messages: [{ role: 'user', text: 'Reply with OK.' }],
        maxTokens: KEY_TEST_MAX_TOKENS,
        timeoutMs,
        signal: params.signal,
      },
      retryDelayMs,
      sleepFn,
    });

    const durationMs = Math.max(0, nowFn() - startedAt);
    logFn({
      event: 'gateway_key_test',
      purpose: 'key_test',
      provider: params.provider,
      model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      durationMs,
      ok: true,
    });
    return result;
  } catch (err) {
    const finishedAt = nowFn();
    const durationMs = Math.max(0, finishedAt - startedAt);
    const adapterErr =
      err instanceof ProviderAdapterError
        ? err
        : new ProviderAdapterError('provider_error', 'Provider key test failed.', 502);

    const ownerMsg = sanitizeErrorMessage(
      formatOwnerGatewayError({
        code: adapterErr.code,
        provider: params.provider,
        keyLast4,
        httpStatus: adapterErr.httpStatus,
        nowMs: finishedAt,
        timeoutSeconds: Math.max(1, Math.round(timeoutMs / 1_000)),
      }),
      params.apiKey
    );

    logFn({
      event: 'gateway_key_test',
      purpose: 'key_test',
      provider: params.provider,
      model,
      tokensIn: 0,
      tokensOut: 0,
      durationMs,
      ok: false,
      errorCode: adapterErr.code,
    });

    const httpStatus =
      adapterErr.code === 'provider_auth'
        ? 400
        : mapGatewayErrorToHttpStatus(adapterErr.code);

    throw new AppError(adapterErr.code, ownerMsg, httpStatus);
  } finally {
    release();
  }
}
