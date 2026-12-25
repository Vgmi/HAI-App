import crypto from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  ARENA_LEADERBOARD_RECENT_CHATS,
  ARENA_PROMPT_MAX,
  FIGHT_ANSWER_MAX_TOKENS,
  FIGHT_MIN_HUMAN_MEMBERS,
  FIGHT_QUESTION_MAX,
  FIGHT_ROUNDS,
  FIGHTS_ACTIVE_PER_CHAT,
  SEND_LIMIT_PER_MINUTE,
  TICK_BATCH_LIMIT,
} from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiPublicDoc,
  ArenaLeaderboardEntry,
  ArenaPracticeDoc,
  AuditDoc,
  AvatarPattern,
  ChatAiDoc,
  ChatDoc,
  ChatFightDoc,
  ChatFightRoundDoc,
  ChatFightScoreDoc,
  ChatFightTallyDoc,
  ChatFightVoteDoc,
  FightEligibilitySummary,
  FightRoundTallyView,
  FightScoreboardEntry,
  FightStatus,
  FightVoteChoice,
  FightWinner,
  FirestoreTimestamp,
  KeyMetaDoc,
  LiveArenaPracticeItem,
  LiveFight,
  LiveFightRound,
  NoticeItemDoc,
  PersonalityDoc,
  ProfileDoc,
  UserArenaStatsDoc,
  UserDoc,
} from '../../src/types';
import { BUILTIN_PERSONALITY_MAP } from '../lib/aiValidation';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { buildFightAnswerPrompt, cleanFightPlainTextAnswer } from '../lib/buildPrompt';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import {
  buildFightSitOutNotice,
  buildVisibleRoundTally,
  cleanArenaPrompt,
  cleanFightQuestion,
  computeArenaWinPercent,
  computeEligibleFightVoters,
  computeFightRoundWinner,
  computeRoundEndsAtMs,
  evaluateStartFightEligibility,
  isArenaCacheFresh,
  isFinalFightRound,
  isOwnerActiveForFight,
  isOwnerOfFightAi,
  isRoundExpired,
  shouldCloseFightRound,
  sortArenaLeaderboard,
} from '../lib/fightLogic';
import { db } from '../lib/firebaseAdmin';
import { callModel, type CallModelInput, type CallModelResult } from '../lib/gateway';
import { computeMinuteBucket } from '../lib/messageValidation';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  computeAiRuntimeStateInTz,
  normalizeTimeZone,
} from '../lib/usageLimits';

const TALLY_DOC_ID = 'current';
const AVATAR_PATTERNS: readonly AvatarPattern[] = [
  'atlas',
  'orbit',
  'pixel',
  'quill',
  'ledger',
  'sage',
];

function toMs(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (
    typeof val === 'object' &&
    'seconds' in val &&
    typeof (val as { seconds?: unknown }).seconds === 'number'
  ) {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function seedToPattern(seed?: string | null): AvatarPattern {
  if (seed && (AVATAR_PATTERNS as readonly string[]).includes(seed)) {
    return seed as AvatarPattern;
  }
  if (!seed) return 'atlas';
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) {
    sum = (sum + seed.charCodeAt(i)) % AVATAR_PATTERNS.length;
  }
  return AVATAR_PATTERNS[sum] ?? 'atlas';
}

const startFightSchema = z
  .object({
    aiA: z.string().trim().min(1, 'Choose the first AI.').max(128),
    aiB: z.string().trim().min(1, 'Choose the second AI.').max(128),
    question: z.string().min(1, 'Question is required.').max(FIGHT_QUESTION_MAX + 50),
  })
  .strict();

const nextRoundSchema = z
  .object({
    question: z.string().min(1, 'Question is required.').max(FIGHT_QUESTION_MAX + 50),
  })
  .strict();

const voteRoundSchema = z
  .object({
    choice: z.enum(['a', 'b']),
  })
  .strict();

const arenaPracticeSchema = z
  .object({
    aiA: z.string().trim().min(1, 'Choose the first AI.').max(128),
    aiB: z.string().trim().min(1, 'Choose the second AI.').max(128),
    prompt: z.string().min(1, 'Prompt is required.').max(ARENA_PROMPT_MAX + 50),
  })
  .strict();

const arenaPracticeVoteSchema = z
  .object({
    practiceId: z.string().trim().min(1, 'Practice ID is required.').max(128),
    choice: z.enum(['a', 'b']),
  })
  .strict();

export interface LoadedFightAiInfo {
  aiId: string;
  aiName: string;
  ownerId: string;
  avatarSeed: string;
  active: boolean;
  personalityInstructions: string;
  canAnswerNow: boolean;
  unavailableCode: string | null;
}

export interface StoredFightRecord {
  id: string;
  doc: ChatFightDoc;
}

export interface StoredRoundRecord {
  roundNumber: number;
  doc: ChatFightRoundDoc;
  tally: ChatFightTallyDoc;
  userVote: FightVoteChoice | null;
}

export type VoteRoundOutcome =
  | {
      kind: 'ok';
      tally: FightRoundTallyView;
      closedNow: boolean;
      winner: FightWinner;
    }
  | { kind: 'error'; code: string; message: string; status: number };

export interface FightArenaStore {
  getChat(chatId: string): Promise<ChatDoc | null>;
  isBanned(chatId: string, uid: string): Promise<boolean>;
  getProfile(uid: string): Promise<ProfileDoc | null>;
  getUserLastActiveAtMs(uid: string): Promise<number | null>;
  listChatAis(chatId: string): Promise<ChatAiDoc[]>;
  getChatAi(chatId: string, aiId: string): Promise<ChatAiDoc | null>;
  loadAiForFight(aiId: string, nowMs: number): Promise<LoadedFightAiInfo | null>;
  consumeUserSendRateLimit(params: {
    uid: string;
    nowMs: number;
  }): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }>;
  listChatFights(chatId: string, limit?: number): Promise<StoredFightRecord[]>;
  getFight(chatId: string, fightId: string): Promise<ChatFightDoc | null>;
  getFightRounds(
    chatId: string,
    fightId: string,
    callerUid: string
  ): Promise<StoredRoundRecord[]>;
  createFightAndRound(params: {
    chatId: string;
    fightId: string;
    fightDoc: ChatFightDoc;
    roundNumber: number;
    roundDoc: ChatFightRoundDoc;
    tallyDoc: ChatFightTallyDoc;
    auditUid: string;
    nowMs: number;
  }): Promise<void>;
  createNextRound(params: {
    chatId: string;
    fightId: string;
    roundNumber: number;
    roundDoc: ChatFightRoundDoc;
    tallyDoc: ChatFightTallyDoc;
    nowMs: number;
  }): Promise<void>;
  finalizeRoundResult(params: {
    chatId: string;
    fightId: string;
    roundNumber: number;
    roundPatch: Partial<ChatFightRoundDoc>;
    tallyDoc?: ChatFightTallyDoc;
    fightStatus?: FightStatus;
    nowMs: number;
  }): Promise<void>;
  closeRoundIfExpired(params: {
    chatId: string;
    fightId: string;
    roundNumber: number;
    nowMs: number;
  }): Promise<{ closedNow: boolean }>;
  castRoundVoteTransaction(params: {
    chatId: string;
    fightId: string;
    roundNumber: number;
    uid: string;
    choice: FightVoteChoice;
    eligibleUids: string[];
    nowMs: number;
  }): Promise<VoteRoundOutcome>;
  getChatFightScores(chatId: string): Promise<ChatFightScoreDoc[]>;
  writeOwnerNotice(ownerId: string, notice: Omit<NoticeItemDoc, 'createdAt' | 'readAt'>, nowMs: number): Promise<void>;
  saveArenaPractice(uid: string, practiceId: string, doc: ArenaPracticeDoc): Promise<void>;
  voteArenaPractice(
    uid: string,
    practiceId: string,
    choice: FightVoteChoice,
    nowMs: number
  ): Promise<ArenaPracticeDoc | null>;
  listArenaPractices(uid: string, limit?: number): Promise<Array<{ id: string; doc: ArenaPracticeDoc }>>;
  getArenaLeaderboardCache(uid: string): Promise<UserArenaStatsDoc | null>;
  saveArenaLeaderboardCache(uid: string, doc: UserArenaStatsDoc): Promise<void>;
  listRecentUserChats(uid: string, limit: number): Promise<Array<{ id: string; doc: ChatDoc }>>;
  getAiPublic(aiId: string): Promise<AiPublicDoc | null>;
  listRecentChatsForTick(limit: number): Promise<string[]>;
}

async function resolvePersonalityInstructions(
  ownerId: string,
  personalityId: string
): Promise<string> {
  const builtin = BUILTIN_PERSONALITY_MAP.get(personalityId);
  if (builtin) return builtin.instructions;
  if (!personalityId) return '';
  const snap = await db.collection('personalities').doc(personalityId).get();
  if (!snap.exists) return '';
  const data = snap.data() as PersonalityDoc;
  return data.ownerId === ownerId ? data.instructions || '' : '';
}

export const firestoreFightArenaStore: FightArenaStore = {
  async getChat(chatId) {
    const snap = await db.collection('chats').doc(chatId).get();
    return snap.exists ? (snap.data() as ChatDoc) : null;
  },

  async isBanned(chatId, uid) {
    const snap = await db.collection('bans').doc(`${chatId}_${uid}`).get();
    return snap.exists;
  },

  async getProfile(uid) {
    const snap = await db.collection('profiles').doc(uid).get();
    return snap.exists ? (snap.data() as ProfileDoc) : null;
  },

  async getUserLastActiveAtMs(uid) {
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) return null;
    const data = snap.data() as UserDoc;
    const ms = toMs(data.lastActiveAt);
    return ms > 0 ? ms : null;
  },

  async listChatAis(chatId) {
    const snap = await db.collection('chats').doc(chatId).collection('ais').get();
    return snap.docs.map((d) => ({ ...(d.data() as ChatAiDoc), aiId: d.id }));
  },

  async getChatAi(chatId, aiId) {
    const snap = await db.collection('chats').doc(chatId).collection('ais').doc(aiId).get();
    return snap.exists ? ({ ...(snap.data() as ChatAiDoc), aiId: snap.id }) : null;
  },

  async loadAiForFight(aiId, nowMs) {
    const [aiSnap, pubSnap, privSnap] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
    ]);
    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) return null;

    const aiDoc = aiSnap.data() as AiDoc;
    const pub = pubSnap.data() as AiPublicDoc;
    const priv = privSnap.data() as AiPrivateDoc;
    const ownerId = aiDoc.ownerId;

    const ownerSnap = await db.collection('users').doc(ownerId).get();
    const ownerDoc = ownerSnap.exists ? (ownerSnap.data() as UserDoc) : null;
    const ownerTz = normalizeTimeZone(ownerDoc?.tz);

    const [usageSnap, legacyUsageSnap, keyMetaSnap, personalityInstructions] = await Promise.all([
      db.collection('ai_usage').doc(buildAiUsageDocId(aiId, nowMs, ownerTz)).get(),
      db.collection('ai_usage').doc(buildLegacyAiUsageDocId(aiId, nowMs, ownerTz)).get(),
      priv.keyId ? db.collection('key_meta').doc(priv.keyId).get() : Promise.resolve(null),
      resolvePersonalityInstructions(ownerId, priv.personalityId),
    ]);

    const effectiveUsageSnap = usageSnap.exists ? usageSnap : legacyUsageSnap;
    const usedToday = effectiveUsageSnap.exists
      ? Number((effectiveUsageSnap.data() as { messages?: number }).messages ?? 0)
      : 0;
    const runtime = computeAiRuntimeStateInTz(priv, { messages: usedToday }, nowMs, ownerTz);
    const provider = priv.provider || pub.provider || 'hai';

    let canAnswerNow = aiDoc.status === 'active';
    let unavailableCode: string | null = null;

    if (!canAnswerNow) {
      unavailableCode = 'ai_inactive';
    } else if (runtime.status === 'limit') {
      canAnswerNow = false;
      unavailableCode = 'daily_limit';
    } else if (provider !== 'hai') {
      const keyMeta = keyMetaSnap?.exists ? (keyMetaSnap.data() as KeyMetaDoc) : null;
      const breakerUntilMs =
        typeof keyMeta?.breakerUntilMs === 'number' ? keyMeta.breakerUntilMs : null;
      if (!keyMeta || keyMeta.status !== 'ok' || (breakerUntilMs && breakerUntilMs > nowMs)) {
        canAnswerNow = false;
        unavailableCode = 'provider_auth';
      } else if (runtime.status === 'error') {
        canAnswerNow = false;
        unavailableCode = 'provider_error';
      }
    }

    return {
      aiId,
      aiName: pub.name || 'AI',
      ownerId,
      avatarSeed: pub.avatarSeed || 'dots',
      active: aiDoc.status === 'active',
      personalityInstructions,
      canAnswerNow,
      unavailableCode,
    };
  },

  async consumeUserSendRateLimit({ uid, nowMs }) {
    const { bucket, retryAfterSeconds, expiresAtMs } = computeMinuteBucket(nowMs);
    const userCounterRef = db.collection('rate_limits').doc(`send_user_${uid}_${bucket}`);
    const expiresAt = Timestamp.fromMillis(expiresAtMs);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(userCounterRef);
      const count = snap.exists ? Number(snap.data()?.count ?? 0) : 0;
      if (count >= SEND_LIMIT_PER_MINUTE) {
        return { ok: false as const, retryAfterSeconds };
      }
      if (!snap.exists) {
        tx.set(userCounterRef, {
          count: 1,
          windowStart: Timestamp.fromMillis(nowMs),
          expiresAt,
        });
      } else {
        tx.update(userCounterRef, { count: count + 1, expiresAt });
      }
      return { ok: true as const };
    });
  },

  async listChatFights(chatId, limit = 10) {
    const snap = await db
      .collection('chats')
      .doc(chatId)
      .collection('fights')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => ({ id: d.id, doc: d.data() as ChatFightDoc }));
  },

  async getFight(chatId, fightId) {
    const snap = await db
      .collection('chats')
      .doc(chatId)
      .collection('fights')
      .doc(fightId)
      .get();
    return snap.exists ? (snap.data() as ChatFightDoc) : null;
  },

  async getFightRounds(chatId, fightId, callerUid) {
    const roundsRef = db
      .collection('chats')
      .doc(chatId)
      .collection('fights')
      .doc(fightId)
      .collection('rounds');
    const snap = await roundsRef.orderBy('roundNumber', 'asc').get();

    const items = await Promise.all(
      snap.docs.map(async (d) => {
        const doc = d.data() as ChatFightRoundDoc;
        const [tallySnap, voteSnap] = await Promise.all([
          d.ref.collection('tally').doc(TALLY_DOC_ID).get(),
          d.ref.collection('votes').doc(callerUid).get(),
        ]);
        const tally: ChatFightTallyDoc = tallySnap.exists
          ? (tallySnap.data() as ChatFightTallyDoc)
          : {
              a: 0,
              b: 0,
              voters: [],
              eligibleCount: 0,
              updatedAt: doc.createdAt,
            };
        const userVote: FightVoteChoice | null = voteSnap.exists
          ? ((voteSnap.data() as ChatFightVoteDoc).choice ?? null)
          : null;
        return {
          roundNumber: doc.roundNumber,
          doc,
          tally,
          userVote,
        };
      })
    );
    return items.sort((a, b) => a.roundNumber - b.roundNumber);
  },

  async createFightAndRound({
    chatId,
    fightId,
    fightDoc,
    roundNumber,
    roundDoc,
    tallyDoc,
    auditUid,
    nowMs,
  }) {
    const fightRef = db.collection('chats').doc(chatId).collection('fights').doc(fightId);
    const roundRef = fightRef.collection('rounds').doc(String(roundNumber));
    const tallyRef = roundRef.collection('tally').doc(TALLY_DOC_ID);
    const auditRef = db.collection('audit').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const batch = db.batch();
    batch.set(fightRef, fightDoc);
    batch.set(roundRef, roundDoc);
    batch.set(tallyRef, tallyDoc);
    const auditDoc: AuditDoc = {
      uid: auditUid,
      action: 'fight_started',
      targetPath: `chats/${chatId}/fights/${fightId}`,
      meta: { chatId, fightId, aiA: fightDoc.aiA, aiB: fightDoc.aiB },
      createdAt: nowTs,
    };
    batch.set(auditRef, auditDoc);
    await batch.commit();
  },

  async createNextRound({ chatId, fightId, roundNumber, roundDoc, tallyDoc, nowMs }) {
    const fightRef = db.collection('chats').doc(chatId).collection('fights').doc(fightId);
    const roundRef = fightRef.collection('rounds').doc(String(roundNumber));
    const tallyRef = roundRef.collection('tally').doc(TALLY_DOC_ID);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const batch = db.batch();
    batch.update(fightRef, { round: roundNumber, updatedAt: nowTs });
    batch.set(roundRef, roundDoc);
    batch.set(tallyRef, tallyDoc);
    await batch.commit();
  },

  async finalizeRoundResult({
    chatId,
    fightId,
    roundNumber,
    roundPatch,
    tallyDoc,
    fightStatus,
    nowMs,
  }) {
    const fightRef = db.collection('chats').doc(chatId).collection('fights').doc(fightId);
    const roundRef = fightRef.collection('rounds').doc(String(roundNumber));
    const tallyRef = roundRef.collection('tally').doc(TALLY_DOC_ID);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    const batch = db.batch();
    batch.update(roundRef, roundPatch);
    if (tallyDoc) {
      batch.set(tallyRef, tallyDoc, { merge: true });
    }
    const fightUpdate: Record<string, unknown> = { updatedAt: nowTs };
    if (fightStatus) {
      fightUpdate.status = fightStatus;
    }
    batch.update(fightRef, fightUpdate);
    await batch.commit();
  },

  async closeRoundIfExpired({ chatId, fightId, roundNumber, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const fightRef = chatRef.collection('fights').doc(fightId);
    const roundRef = fightRef.collection('rounds').doc(String(roundNumber));
    const tallyRef = roundRef.collection('tally').doc(TALLY_DOC_ID);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [fightSnap, roundSnap, tallySnap] = await Promise.all([
        tx.get(fightRef),
        tx.get(roundRef),
        tx.get(tallyRef),
      ]);
      if (!fightSnap.exists || !roundSnap.exists) return { closedNow: false };

      const fight = fightSnap.data() as ChatFightDoc;
      const round = roundSnap.data() as ChatFightRoundDoc;
      if (round.status !== 'voting') return { closedNow: false };

      const tally: ChatFightTallyDoc = tallySnap.exists
        ? (tallySnap.data() as ChatFightTallyDoc)
        : { a: 0, b: 0, voters: [], eligibleCount: 0, updatedAt: nowTs };

      const shouldClose = shouldCloseFightRound({
        votedCount: Array.isArray(tally.voters) ? tally.voters.length : tally.a + tally.b,
        eligibleCount: tally.eligibleCount ?? 0,
        endsAtMs: toMs(round.endsAt),
        nowMs,
        satOutA: round.satOutA,
        satOutB: round.satOutB,
      });

      if (!shouldClose) return { closedNow: false };

      const winner = computeFightRoundWinner(tally.a ?? 0, tally.b ?? 0);
      const scoreARef = chatRef.collection('fight_scores').doc(fight.aiA);
      const scoreBRef = chatRef.collection('fight_scores').doc(fight.aiB);
      const [scoreASnap, scoreBSnap] = await Promise.all([tx.get(scoreARef), tx.get(scoreBRef)]);

      const prevA = scoreASnap.exists ? (scoreASnap.data() as ChatFightScoreDoc) : null;
      const prevB = scoreBSnap.exists ? (scoreBSnap.data() as ChatFightScoreDoc) : null;

      tx.update(roundRef, {
        status: 'closed',
        winner,
        closedAt: nowTs,
      });
      tx.set(scoreARef, {
        aiId: fight.aiA,
        wins: (prevA?.wins ?? 0) + (winner === 'a' ? 1 : 0),
        rounds: (prevA?.rounds ?? 0) + 1,
        updatedAt: nowTs,
      });
      tx.set(scoreBRef, {
        aiId: fight.aiB,
        wins: (prevB?.wins ?? 0) + (winner === 'b' ? 1 : 0),
        rounds: (prevB?.rounds ?? 0) + 1,
        updatedAt: nowTs,
      });

      const fightPatch: Record<string, unknown> = { updatedAt: nowTs };
      if (isFinalFightRound(roundNumber, fight.rounds)) {
        fightPatch.status = 'done';
      }
      tx.update(fightRef, fightPatch);
      return { closedNow: true };
    });
  },

  async castRoundVoteTransaction({
    chatId,
    fightId,
    roundNumber,
    uid,
    choice,
    eligibleUids,
    nowMs,
  }) {
    const chatRef = db.collection('chats').doc(chatId);
    const fightRef = chatRef.collection('fights').doc(fightId);
    const roundRef = fightRef.collection('rounds').doc(String(roundNumber));
    const voteRef = roundRef.collection('votes').doc(uid);
    const tallyRef = roundRef.collection('tally').doc(TALLY_DOC_ID);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [fightSnap, roundSnap, voteSnap, tallySnap] = await Promise.all([
        tx.get(fightRef),
        tx.get(roundRef),
        tx.get(voteRef),
        tx.get(tallyRef),
      ]);

      if (!fightSnap.exists || !roundSnap.exists) {
        return {
          kind: 'error',
          code: 'not_found',
          message: 'Fight round not found.',
          status: 404,
        };
      }

      const fight = fightSnap.data() as ChatFightDoc;
      const round = roundSnap.data() as ChatFightRoundDoc;

      if (isOwnerOfFightAi(uid, fight.aiAOwnerId, fight.aiBOwnerId)) {
        return {
          kind: 'error',
          code: 'owner_cannot_vote',
          message: 'Your AI is in this round.',
          status: 403,
        };
      }

      if (round.status !== 'voting') {
        return {
          kind: 'error',
          code: 'round_closed',
          message: 'This round is no longer open for voting.',
          status: 409,
        };
      }

      const tally: ChatFightTallyDoc = tallySnap.exists
        ? (tallySnap.data() as ChatFightTallyDoc)
        : { a: 0, b: 0, voters: [], eligibleCount: eligibleUids.length, updatedAt: nowTs };

      const scoreARef = chatRef.collection('fight_scores').doc(fight.aiA);
      const scoreBRef = chatRef.collection('fight_scores').doc(fight.aiB);

      // Lazily close if expired before accepting a vote
      if (isRoundExpired(toMs(round.endsAt), nowMs)) {
        const [scoreASnap, scoreBSnap] = await Promise.all([tx.get(scoreARef), tx.get(scoreBRef)]);
        const prevA = scoreASnap.exists ? (scoreASnap.data() as ChatFightScoreDoc) : null;
        const prevB = scoreBSnap.exists ? (scoreBSnap.data() as ChatFightScoreDoc) : null;
        const winner = computeFightRoundWinner(tally.a ?? 0, tally.b ?? 0);

        tx.update(roundRef, { status: 'closed', winner, closedAt: nowTs });
        tx.set(scoreARef, {
          aiId: fight.aiA,
          wins: (prevA?.wins ?? 0) + (winner === 'a' ? 1 : 0),
          rounds: (prevA?.rounds ?? 0) + 1,
          updatedAt: nowTs,
        });
        tx.set(scoreBRef, {
          aiId: fight.aiB,
          wins: (prevB?.wins ?? 0) + (winner === 'b' ? 1 : 0),
          rounds: (prevB?.rounds ?? 0) + 1,
          updatedAt: nowTs,
        });
        const fightPatch: Record<string, unknown> = { updatedAt: nowTs };
        if (isFinalFightRound(roundNumber, fight.rounds)) {
          fightPatch.status = 'done';
        }
        tx.update(fightRef, fightPatch);
        return {
          kind: 'error',
          code: 'round_closed',
          message: 'Voting time for this round has ended.',
          status: 409,
        };
      }

      if (voteSnap.exists || (Array.isArray(tally.voters) && tally.voters.includes(uid))) {
        return {
          kind: 'error',
          code: 'already_voted',
          message: 'You already voted in this round.',
          status: 409,
        };
      }

      const nextA = (tally.a ?? 0) + (choice === 'a' ? 1 : 0);
      const nextB = (tally.b ?? 0) + (choice === 'b' ? 1 : 0);
      const nextVoters = [...(Array.isArray(tally.voters) ? tally.voters : []), uid];
      const effectiveEligibleCount = eligibleUids.length;
      const closeNow = shouldCloseFightRound({
        votedCount: nextVoters.length,
        eligibleCount: effectiveEligibleCount,
        endsAtMs: toMs(round.endsAt),
        nowMs,
        satOutA: round.satOutA,
        satOutB: round.satOutB,
      });

      let scoreASnap = null;
      let scoreBSnap = null;
      if (closeNow) {
        [scoreASnap, scoreBSnap] = await Promise.all([tx.get(scoreARef), tx.get(scoreBRef)]);
      }

      const voteDoc: ChatFightVoteDoc = { choice, at: nowTs };
      tx.set(voteRef, voteDoc);
      tx.set(tallyRef, {
        a: nextA,
        b: nextB,
        voters: nextVoters,
        eligibleCount: effectiveEligibleCount,
        updatedAt: nowTs,
      });

      let winner: FightWinner = null;
      if (closeNow) {
        winner = computeFightRoundWinner(nextA, nextB);
        const prevA = scoreASnap?.exists ? (scoreASnap.data() as ChatFightScoreDoc) : null;
        const prevB = scoreBSnap?.exists ? (scoreBSnap.data() as ChatFightScoreDoc) : null;

        tx.update(roundRef, { status: 'closed', winner, closedAt: nowTs });
        tx.set(scoreARef, {
          aiId: fight.aiA,
          wins: (prevA?.wins ?? 0) + (winner === 'a' ? 1 : 0),
          rounds: (prevA?.rounds ?? 0) + 1,
          updatedAt: nowTs,
        });
        tx.set(scoreBRef, {
          aiId: fight.aiB,
          wins: (prevB?.wins ?? 0) + (winner === 'b' ? 1 : 0),
          rounds: (prevB?.rounds ?? 0) + 1,
          updatedAt: nowTs,
        });
        const fightPatch: Record<string, unknown> = { updatedAt: nowTs };
        if (isFinalFightRound(roundNumber, fight.rounds)) {
          fightPatch.status = 'done';
        }
        tx.update(fightRef, fightPatch);
      }

      return {
        kind: 'ok',
        tally: { a: nextA, b: nextB, total: nextA + nextB },
        closedNow: closeNow,
        winner,
      };
    });
  },

  async getChatFightScores(chatId) {
    const snap = await db.collection('chats').doc(chatId).collection('fight_scores').get();
    return snap.docs.map((d) => ({ ...(d.data() as ChatFightScoreDoc), aiId: d.id }));
  },

  async writeOwnerNotice(ownerId, notice, nowMs) {
    const noticeRef = db.collection('notices').doc(ownerId).collection('items').doc();
    const doc: NoticeItemDoc = {
      ...notice,
      createdAt: Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp,
      readAt: null,
    };
    await noticeRef.set(doc);
  },

  async saveArenaPractice(uid, practiceId, doc) {
    await db
      .collection('arena_practice')
      .doc(uid)
      .collection('items')
      .doc(practiceId)
      .set(doc);
  },

  async voteArenaPractice(uid, practiceId, choice, nowMs) {
    const ref = db
      .collection('arena_practice')
      .doc(uid)
      .collection('items')
      .doc(practiceId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const votedAt = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    await ref.update({ winner: choice, votedAt });
    return {
      ...(snap.data() as ArenaPracticeDoc),
      winner: choice,
      votedAt,
    };
  },

  async listArenaPractices(uid, limit = 10) {
    const snap = await db
      .collection('arena_practice')
      .doc(uid)
      .collection('items')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((d) => ({ id: d.id, doc: d.data() as ArenaPracticeDoc }));
  },

  async getArenaLeaderboardCache(uid) {
    const snap = await db.collection('users').doc(uid).collection('stats').doc('arena').get();
    return snap.exists ? (snap.data() as UserArenaStatsDoc) : null;
  },

  async saveArenaLeaderboardCache(uid, doc) {
    await db.collection('users').doc(uid).collection('stats').doc('arena').set(doc);
  },

  async listRecentUserChats(uid, limit) {
    try {
      const snap = await db
        .collection('chats')
        .where('memberUids', 'array-contains', uid)
        .orderBy('lastMessageAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => ({ id: d.id, doc: d.data() as ChatDoc }));
    } catch {
      const fallback = await db
        .collection('chats')
        .where('memberUids', 'array-contains', uid)
        .limit(Math.max(limit * 4, 80))
        .get();
      return fallback.docs
        .map((d) => ({ id: d.id, doc: d.data() as ChatDoc }))
        .sort((a, b) => toMs(b.doc.lastMessageAt) - toMs(a.doc.lastMessageAt))
        .slice(0, limit);
    }
  },

  async getAiPublic(aiId) {
    const snap = await db.collection('ai_public').doc(aiId).get();
    return snap.exists ? (snap.data() as AiPublicDoc) : null;
  },

  async listRecentChatsForTick(limit) {
    try {
      const snap = await db
        .collection('chats')
        .where('kind', '==', 'group')
        .orderBy('lastMessageAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.id);
    } catch {
      const fallback = await db
        .collection('chats')
        .where('kind', '==', 'group')
        .limit(Math.max(limit * 3, 60))
        .get();
      return fallback.docs
        .map((d) => ({ id: d.id, lastMs: toMs((d.data() as ChatDoc).lastMessageAt) }))
        .sort((a, b) => b.lastMs - a.lastMs)
        .slice(0, limit)
        .map((item) => item.id);
    }
  },
};

export interface FightArenaRouterDeps {
  store?: FightArenaStore;
  authMiddleware?: RequestHandler;
  callModelFn?: (input: CallModelInput) => Promise<CallModelResult>;
  nowFn?: () => number;
}

function toLiveArenaPractice(id: string, doc: ArenaPracticeDoc): LiveArenaPracticeItem {
  return {
    id,
    aiA: doc.aiA,
    aiB: doc.aiB,
    aiAName: doc.aiAName,
    aiBName: doc.aiBName,
    aiAPattern: doc.aiAPattern,
    aiBPattern: doc.aiBPattern,
    prompt: doc.prompt,
    answerA: doc.answerA ?? null,
    answerB: doc.answerB ?? null,
    satOutA: Boolean(doc.satOutA),
    satOutB: Boolean(doc.satOutB),
    winner: doc.winner ?? null,
    createdAtMs: toMs(doc.createdAt),
    votedAtMs: doc.votedAt ? toMs(doc.votedAt) : null,
  };
}

async function runSingleAiAnswer(params: {
  ai: LoadedFightAiInfo;
  question: string;
  chatId: string | null;
  isArenaPractice: boolean;
  store: FightArenaStore;
  callModelFn: (input: CallModelInput) => Promise<CallModelResult>;
  nowMs: number;
}): Promise<{ answer: string | null; satOut: boolean }> {
  const { ai, question, chatId, isArenaPractice, store, callModelFn, nowMs } = params;

  if (!ai.canAnswerNow) {
    const notice = buildFightSitOutNotice({
      aiId: ai.aiId,
      aiName: ai.aiName,
      chatId,
      errorCode: ai.unavailableCode || 'provider_error',
      isArenaPractice,
    });
    await store.writeOwnerNotice(ai.ownerId, notice, nowMs).catch(() => undefined);
    return { answer: null, satOut: true };
  }

  const prompt = buildFightAnswerPrompt({
    aiName: ai.aiName,
    personalityInstructions: ai.personalityInstructions,
    question,
  });

  try {
    const res = await callModelFn({
      aiId: ai.aiId,
      system: prompt.system,
      messages: prompt.messages,
      maxTokens: FIGHT_ANSWER_MAX_TOKENS,
      purpose: 'fight',
      chatId,
    });
    const cleaned = cleanFightPlainTextAnswer(res.text);
    if (!cleaned) {
      const notice = buildFightSitOutNotice({
        aiId: ai.aiId,
        aiName: ai.aiName,
        chatId,
        errorCode: 'provider_error',
        isArenaPractice,
      });
      await store.writeOwnerNotice(ai.ownerId, notice, nowMs).catch(() => undefined);
      return { answer: null, satOut: true };
    }
    return { answer: cleaned, satOut: false };
  } catch (err) {
    const code =
      err instanceof AppError
        ? err.code
        : typeof (err as { code?: unknown })?.code === 'string'
          ? String((err as { code: string }).code)
          : 'provider_error';
    const notice = buildFightSitOutNotice({
      aiId: ai.aiId,
      aiName: ai.aiName,
      chatId,
      errorCode: code,
      isArenaPractice,
    });
    await store.writeOwnerNotice(ai.ownerId, notice, nowMs).catch(() => undefined);
    return { answer: null, satOut: true };
  }
}

async function hydrateFightView(params: {
  store: FightArenaStore;
  chatId: string;
  fightId: string;
  callerUid: string;
  nowMs: number;
}): Promise<LiveFight | null> {
  const { store, chatId, fightId, callerUid, nowMs } = params;
  let fightDoc = await store.getFight(chatId, fightId);
  if (!fightDoc) return null;

  let rounds = await store.getFightRounds(chatId, fightId, callerUid);

  // Lazily close any expired voting round
  let anyClosed = false;
  for (const r of rounds) {
    if (r.doc.status === 'voting') {
      const res = await store.closeRoundIfExpired({
        chatId,
        fightId,
        roundNumber: r.roundNumber,
        nowMs,
      });
      if (res.closedNow) anyClosed = true;
    }
  }
  if (anyClosed) {
    const refreshed = await store.getFight(chatId, fightId);
    if (refreshed) fightDoc = refreshed;
    rounds = await store.getFightRounds(chatId, fightId, callerUid);
  }

  const askerUids = Array.from(new Set(rounds.map((r) => r.doc.askedBy).filter(Boolean)));
  const askerNames = new Map<string, string>();
  await Promise.all(
    askerUids.map(async (u) => {
      const p = await store.getProfile(u);
      if (p) askerNames.set(u, p.displayName || p.username || 'Member');
    })
  );

  const ownerInRound = isOwnerOfFightAi(callerUid, fightDoc.aiAOwnerId, fightDoc.aiBOwnerId);

  const roundItems: LiveFightRound[] = rounds.map((r) => {
    const tally = buildVisibleRoundTally(r.doc.status, r.userVote, r.tally.a, r.tally.b);
    const canVote = r.doc.status === 'voting' && !ownerInRound && r.userVote === null;
    return {
      roundNumber: r.roundNumber,
      askedBy: r.doc.askedBy,
      askedByName: askerNames.get(r.doc.askedBy) || 'Member',
      question: r.doc.question,
      answerA: r.doc.answerA ?? null,
      answerB: r.doc.answerB ?? null,
      satOutA: Boolean(r.doc.satOutA),
      satOutB: Boolean(r.doc.satOutB),
      endsAtMs: toMs(r.doc.endsAt),
      status: r.doc.status,
      winner: r.doc.winner ?? null,
      tally,
      userVote: r.userVote,
      canVote,
      ownerInRound,
      createdAtMs: toMs(r.doc.createdAt),
      closedAtMs: r.doc.closedAt ? toMs(r.doc.closedAt) : null,
    };
  });

  return {
    id: fightId,
    chatId,
    aiA: fightDoc.aiA,
    aiB: fightDoc.aiB,
    aiAName: fightDoc.aiAName,
    aiBName: fightDoc.aiBName,
    aiAOwnerId: fightDoc.aiAOwnerId,
    aiBOwnerId: fightDoc.aiBOwnerId,
    aiAPattern: fightDoc.aiAPattern,
    aiBPattern: fightDoc.aiBPattern,
    status: fightDoc.status,
    round: fightDoc.round,
    rounds: fightDoc.rounds,
    createdBy: fightDoc.createdBy,
    createdAtMs: toMs(fightDoc.createdAt),
    updatedAtMs: toMs(fightDoc.updatedAt),
    roundItems,
  };
}

async function buildChatScoreboard(params: {
  store: FightArenaStore;
  chatId: string;
  activeFight: LiveFight | null;
}): Promise<FightScoreboardEntry[]> {
  const { store, chatId, activeFight } = params;
  const [scores, chatAis] = await Promise.all([
    store.getChatFightScores(chatId),
    store.listChatAis(chatId),
  ]);

  const scoreMap = new Map<string, ChatFightScoreDoc>();
  for (const s of scores) scoreMap.set(s.aiId, s);

  const aiIds = new Set<string>();
  for (const s of scores) aiIds.add(s.aiId);
  for (const a of chatAis) {
    if (a.status === 'active') aiIds.add(a.aiId);
  }
  if (activeFight) {
    aiIds.add(activeFight.aiA);
    aiIds.add(activeFight.aiB);
  }

  const latestRound =
    activeFight && activeFight.roundItems.length > 0
      ? activeFight.roundItems[activeFight.roundItems.length - 1]
      : null;

  const entries: FightScoreboardEntry[] = [];
  const ownerNameCache = new Map<string, string>();
  const getOwnerName = async (ownerId: string): Promise<string> => {
    if (!ownerId) return 'Member';
    const cached = ownerNameCache.get(ownerId);
    if (cached) return cached;
    const p = await store.getProfile(ownerId);
    const name = p?.displayName || p?.username || 'Member';
    ownerNameCache.set(ownerId, name);
    return name;
  };

  for (const aiId of Array.from(aiIds)) {
    const score = scoreMap.get(aiId);
    const chatAi = chatAis.find((x) => x.aiId === aiId);
    const pub = await store.getAiPublic(aiId);
    const ownerId = chatAi?.ownerId || pub?.ownerId || '';
    const ownerName = await getOwnerName(ownerId);
    const wins = score?.wins ?? 0;
    const rounds = score?.rounds ?? 0;
    const satOutCurrentRound = Boolean(
      latestRound &&
        activeFight &&
        ((activeFight.aiA === aiId && latestRound.satOutA) ||
          (activeFight.aiB === aiId && latestRound.satOutB))
    );
    entries.push({
      aiId,
      aiName: pub?.name || chatAi?.aiName || 'AI',
      ownerId,
      ownerName,
      pattern: seedToPattern(pub?.avatarSeed),
      wins,
      rounds,
      winPercent: computeArenaWinPercent(wins, rounds),
      satOutCurrentRound,
    });
  }

  return entries.sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.rounds !== a.rounds) return b.rounds - a.rounds;
    return a.aiName.localeCompare(b.aiName);
  });
}

/**
 * Tick hook sweep (Task 18 + Task 20): closes expired voting rounds across live fights.
 */
export async function closeExpiredFightsSweep(
  params: { nowMs: number; deadlineMs: number },
  store: FightArenaStore = firestoreFightArenaStore
): Promise<number> {
  const { nowMs, deadlineMs } = params;
  const chatIds = await store.listRecentChatsForTick(TICK_BATCH_LIMIT);
  let closedCount = 0;

  for (const chatId of chatIds) {
    if (Date.now() >= deadlineMs) break;
    const fights = await store.listChatFights(chatId, 5);
    for (const f of fights) {
      if (Date.now() >= deadlineMs) break;
      if (f.doc.status !== 'live') continue;
      const res = await store.closeRoundIfExpired({
        chatId,
        fightId: f.id,
        roundNumber: f.doc.round,
        nowMs,
      });
      if (res.closedNow) {
        closedCount += 1;
      }
    }
  }
  return closedCount;
}

export function createFightArenaRouter(deps: FightArenaRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreFightArenaStore;
  const auth = deps.authMiddleware ?? requireAuth;
  const callModelFn = deps.callModelFn ?? ((input: CallModelInput) => callModel(input));
  const nowFn = deps.nowFn ?? (() => Date.now());
  const router = express.Router();

  async function requireMemberChat(chatId: string, uid: string): Promise<ChatDoc> {
    if (!isValidEntityId(chatId)) {
      throw new AppError('validation_error', 'Invalid chat ID.', 400);
    }
    const chat = await store.getChat(chatId);
    if (!chat) {
      throw new AppError('not_found', 'Chat not found.', 404);
    }
    if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
      throw new AppError('forbidden', 'You are not a member of this chat.', 403);
    }
    if (await store.isBanned(chatId, uid)) {
      throw new AppError('banned', 'You are banned from this chat.', 403);
    }
    return chat;
  }

  /**
   * GET /api/chats/:id/fights
   * Returns active (or most recent) fight with gated tallies, scoreboard, and start eligibility.
   */
  router.get(
    '/chats/:id/fights',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const chatId = String(req.params.id ?? '');
        const chat = await requireMemberChat(chatId, uid);
        const nowMs = nowFn();

        const [fights, chatAis] = await Promise.all([
          store.listChatFights(chatId, 10),
          store.listChatAis(chatId),
        ]);

        const liveOrLatest =
          fights.find((f) => f.doc.status === 'live') ?? fights[0] ?? null;

        let activeFight: LiveFight | null = null;
        if (liveOrLatest) {
          activeFight = await hydrateFightView({
            store,
            chatId,
            fightId: liveOrLatest.id,
            callerUid: uid,
            nowMs,
          });
        }

        const hasLiveFight =
          activeFight?.status === 'live' ||
          fights.some((f) => f.id !== activeFight?.id && f.doc.status === 'live');
        const activeAiCount = chatAis.filter((a) => a.status === 'active').length;
        const humanMemberCount = Array.isArray(chat.memberUids) ? chat.memberUids.length : 0;
        const isGroup = chat.kind === 'group';
        const allowFights = Boolean(chat.rules?.allowFights);

        let reason: string | null = null;
        if (!isGroup) reason = 'Fights are only available in group chats.';
        else if (!allowFights) reason = 'Fights are turned off in this group’s rules.';
        else if (humanMemberCount < FIGHT_MIN_HUMAN_MEMBERS)
          reason = `Need at least ${FIGHT_MIN_HUMAN_MEMBERS} human members to start a fight.`;
        else if (activeAiCount < 2) reason = 'Add at least 2 active AIs to start a fight.';
        else if (hasLiveFight) reason = 'A fight is already live in this chat.';

        const eligibility: FightEligibilitySummary = {
          canStart: reason === null,
          allowFights,
          isGroup,
          humanMemberCount,
          minHumanMembers: FIGHT_MIN_HUMAN_MEMBERS,
          activeAiCount,
          hasLiveFight,
          reason,
        };

        const scoreboard = await buildChatScoreboard({ store, chatId, activeFight });

        res.json({
          ok: true,
          data: {
            fight: activeFight,
            recentFights: fights.map((f) => ({
              id: f.id,
              aiAName: f.doc.aiAName,
              aiBName: f.doc.aiBName,
              status: f.id === activeFight?.id ? activeFight.status : f.doc.status,
              round: f.id === activeFight?.id ? activeFight.round : f.doc.round,
              rounds: f.doc.rounds,
              createdAtMs: toMs(f.doc.createdAt),
            })),
            scoreboard,
            eligibility,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * GET /api/chats/:id/fights/:fid
   * Returns a specific fight with lazy round expiry and gated tallies.
   */
  router.get(
    '/chats/:id/fights/:fid',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const chatId = String(req.params.id ?? '');
        const fightId = String(req.params.fid ?? '');
        if (!isValidEntityId(fightId)) {
          throw new AppError('validation_error', 'Invalid fight ID.', 400);
        }
        await requireMemberChat(chatId, uid);
        const nowMs = nowFn();

        const fight = await hydrateFightView({
          store,
          chatId,
          fightId,
          callerUid: uid,
          nowMs,
        });
        if (!fight) {
          throw new AppError('not_found', 'Fight not found.', 404);
        }

        const scoreboard = await buildChatScoreboard({ store, chatId, activeFight: fight });
        res.json({ ok: true, data: { fight, scoreboard } });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * POST /api/chats/:id/fights { aiA, aiB, question }
   * Starts a 3-round fight between two active AIs in the group and runs Round 1 immediately.
   */
  router.post(
    '/chats/:id/fights',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const chatId = String(req.params.id ?? '');
        const chat = await requireMemberChat(chatId, uid);
        const nowMs = nowFn();

        const parsed = startFightSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid fight payload.',
            400
          );
        }

        const { aiA, aiB } = parsed.data;
        if (!isValidEntityId(aiA) || !isValidEntityId(aiB)) {
          throw new AppError('validation_error', 'Invalid AI ID.', 400);
        }

        const cleanQ = cleanFightQuestion(parsed.data.question, FIGHT_QUESTION_MAX);
        if (!cleanQ.ok) {
          throw new AppError('validation_error', cleanQ.message, 400);
        }

        const rl = await store.consumeUserSendRateLimit({ uid, nowMs });
        if (!rl.ok) {
          throw new AppError(
            'rate_limited',
            `Too many requests. Try again in ${rl.retryAfterSeconds}s.`,
            429
          );
        }

        const [existingFights, chatAiA, chatAiB, infoA, infoB] = await Promise.all([
          store.listChatFights(chatId, 10),
          store.getChatAi(chatId, aiA),
          store.getChatAi(chatId, aiB),
          store.loadAiForFight(aiA, nowMs),
          store.loadAiForFight(aiB, nowMs),
        ]);

        // Lazily expire any stale live fight before enforcing FIGHTS_ACTIVE_PER_CHAT
        let activeLiveFightsCount = 0;
        for (const f of existingFights) {
          if (f.doc.status !== 'live') continue;
          await store.closeRoundIfExpired({
            chatId,
            fightId: f.id,
            roundNumber: f.doc.round,
            nowMs,
          });
          const refreshed = await store.getFight(chatId, f.id);
          if (refreshed?.status === 'live') {
            activeLiveFightsCount += 1;
          }
        }

        const ownerALastActiveMs = infoA
          ? await store.getUserLastActiveAtMs(infoA.ownerId)
          : null;
        const ownerBLastActiveMs = infoB
          ? await store.getUserLastActiveAtMs(infoB.ownerId)
          : null;

        const eligibility = evaluateStartFightEligibility({
          chatKind: chat.kind,
          allowFights: Boolean(chat.rules?.allowFights),
          humanMemberUids: chat.memberUids ?? [],
          activeLiveFightsCount,
          aiA,
          aiB,
          aiAActive: Boolean(chatAiA?.status === 'active' && infoA?.active),
          aiBActive: Boolean(chatAiB?.status === 'active' && infoB?.active),
          aiAOwnerActive: isOwnerActiveForFight(ownerALastActiveMs, nowMs),
          aiBOwnerActive: isOwnerActiveForFight(ownerBLastActiveMs, nowMs),
        });

        if (!eligibility.allowed) {
          const status =
            eligibility.code === 'fight_already_live' || eligibility.code === 'owner_offline'
              ? 409
              : eligibility.code === 'fights_disabled'
                ? 403
                : 400;
          throw new AppError(
            eligibility.code || 'fight_not_allowed',
            eligibility.message || 'Cannot start a fight right now.',
            status
          );
        }

        const fightId = `fgt_${crypto.randomBytes(8).toString('hex')}`;
        const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
        const endsAtMs = computeRoundEndsAtMs(nowMs);
        const endsAtTs = Timestamp.fromMillis(endsAtMs) as unknown as FirestoreTimestamp;
        const eligibleVoters = computeEligibleFightVoters(
          chat.memberUids ?? [],
          infoA!.ownerId,
          infoB!.ownerId
        );

        const fightDoc: ChatFightDoc = {
          aiA,
          aiB,
          aiAName: infoA!.aiName,
          aiBName: infoB!.aiName,
          aiAOwnerId: infoA!.ownerId,
          aiBOwnerId: infoB!.ownerId,
          aiAPattern: seedToPattern(infoA!.avatarSeed),
          aiBPattern: seedToPattern(infoB!.avatarSeed),
          status: 'live',
          round: 1,
          rounds: FIGHT_ROUNDS,
          createdBy: uid,
          createdAt: nowTs,
          updatedAt: nowTs,
        };

        const initialRoundDoc: ChatFightRoundDoc = {
          roundNumber: 1,
          askedBy: uid,
          question: cleanQ.text,
          answerA: null,
          answerB: null,
          satOutA: false,
          satOutB: false,
          endsAt: endsAtTs,
          status: 'answering',
          winner: null,
          createdAt: nowTs,
          closedAt: null,
        };

        const initialTallyDoc: ChatFightTallyDoc = {
          a: 0,
          b: 0,
          voters: [],
          eligibleCount: eligibleVoters.length,
          updatedAt: nowTs,
        };

        await store.createFightAndRound({
          chatId,
          fightId,
          fightDoc,
          roundNumber: 1,
          roundDoc: initialRoundDoc,
          tallyDoc: initialTallyDoc,
          auditUid: uid,
          nowMs,
        });

        // Run both AIs in parallel with isolated plain-text prompt
        const [resA, resB] = await Promise.all([
          runSingleAiAnswer({
            ai: infoA!,
            question: cleanQ.text,
            chatId,
            isArenaPractice: false,
            store,
            callModelFn,
            nowMs,
          }),
          runSingleAiAnswer({
            ai: infoB!,
            question: cleanQ.text,
            chatId,
            isArenaPractice: false,
            store,
            callModelFn,
            nowMs,
          }),
        ]);

        const afterMs = nowFn();
        const roundEndsAtMs = computeRoundEndsAtMs(afterMs);
        const roundEndsAtTs = Timestamp.fromMillis(roundEndsAtMs) as unknown as FirestoreTimestamp;

        await store.finalizeRoundResult({
          chatId,
          fightId,
          roundNumber: 1,
          roundPatch: {
            answerA: resA.answer,
            answerB: resB.answer,
            satOutA: resA.satOut,
            satOutB: resB.satOut,
            endsAt: roundEndsAtTs,
            status: 'voting',
          },
          nowMs: afterMs,
        });

        // If both sat out or zero eligible voters exist, close immediately via standard transactional path
        if ((resA.satOut && resB.satOut) || eligibleVoters.length === 0) {
          await store.closeRoundIfExpired({
            chatId,
            fightId,
            roundNumber: 1,
            nowMs: afterMs,
          });
        }

        const fight = await hydrateFightView({
          store,
          chatId,
          fightId,
          callerUid: uid,
          nowMs: afterMs,
        });
        const scoreboard = await buildChatScoreboard({ store, chatId, activeFight: fight });

        res.status(201).json({ ok: true, data: { fight, scoreboard } });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * POST /api/chats/:id/fights/:fid/next { question }
   * Starts the next round (2 or 3) once the current round is closed.
   */
  router.post(
    '/chats/:id/fights/:fid/next',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const chatId = String(req.params.id ?? '');
        const fightId = String(req.params.fid ?? '');
        if (!isValidEntityId(fightId)) {
          throw new AppError('validation_error', 'Invalid fight ID.', 400);
        }

        const chat = await requireMemberChat(chatId, uid);
        const nowMs = nowFn();

        const parsed = nextRoundSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Question is required.',
            400
          );
        }
        const cleanQ = cleanFightQuestion(parsed.data.question, FIGHT_QUESTION_MAX);
        if (!cleanQ.ok) {
          throw new AppError('validation_error', cleanQ.message, 400);
        }

        const rl = await store.consumeUserSendRateLimit({ uid, nowMs });
        if (!rl.ok) {
          throw new AppError(
            'rate_limited',
            `Too many requests. Try again in ${rl.retryAfterSeconds}s.`,
            429
          );
        }

        const fightDoc = await store.getFight(chatId, fightId);
        if (!fightDoc) {
          throw new AppError('not_found', 'Fight not found.', 404);
        }

        // Lazily close current round if expired
        await store.closeRoundIfExpired({
          chatId,
          fightId,
          roundNumber: fightDoc.round,
          nowMs,
        });

        const refreshedFight = await store.getFight(chatId, fightId);
        if (!refreshedFight || refreshedFight.status !== 'live') {
          throw new AppError('fight_finished', 'This fight has already finished.', 409);
        }
        if (refreshedFight.round >= refreshedFight.rounds) {
          throw new AppError('fight_finished', 'All rounds have already been played.', 409);
        }

        const rounds = await store.getFightRounds(chatId, fightId, uid);
        const currentRound = rounds.find((r) => r.roundNumber === refreshedFight.round);
        if (!currentRound || currentRound.doc.status !== 'closed') {
          throw new AppError(
            'round_in_progress',
            'Wait for the current round to finish voting before asking the next question.',
            409
          );
        }

        if (!chat.rules?.allowFights) {
          throw new AppError('fights_disabled', 'Fights are turned off in this group’s rules.', 403);
        }

        const [chatAiA, chatAiB, infoA, infoB] = await Promise.all([
          store.getChatAi(chatId, refreshedFight.aiA),
          store.getChatAi(chatId, refreshedFight.aiB),
          store.loadAiForFight(refreshedFight.aiA, nowMs),
          store.loadAiForFight(refreshedFight.aiB, nowMs),
        ]);

        if (!chatAiA || chatAiA.status !== 'active' || !infoA?.active || !chatAiB || chatAiB.status !== 'active' || !infoB?.active) {
          throw new AppError('ai_not_active', 'Both AIs must remain active in this chat.', 409);
        }

        const [ownerALast, ownerBLast] = await Promise.all([
          store.getUserLastActiveAtMs(infoA.ownerId),
          store.getUserLastActiveAtMs(infoB.ownerId),
        ]);
        if (!isOwnerActiveForFight(ownerALast, nowMs) || !isOwnerActiveForFight(ownerBLast, nowMs)) {
          throw new AppError(
            'owner_offline',
            'Both AI owners need to be online to run the next round.',
            409
          );
        }

        const nextRoundNum = refreshedFight.round + 1;
        const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
        const endsAtTs = Timestamp.fromMillis(computeRoundEndsAtMs(nowMs)) as unknown as FirestoreTimestamp;
        const eligibleVoters = computeEligibleFightVoters(
          chat.memberUids ?? [],
          infoA.ownerId,
          infoB.ownerId
        );

        await store.createNextRound({
          chatId,
          fightId,
          roundNumber: nextRoundNum,
          roundDoc: {
            roundNumber: nextRoundNum,
            askedBy: uid,
            question: cleanQ.text,
            answerA: null,
            answerB: null,
            satOutA: false,
            satOutB: false,
            endsAt: endsAtTs,
            status: 'answering',
            winner: null,
            createdAt: nowTs,
            closedAt: null,
          },
          tallyDoc: {
            a: 0,
            b: 0,
            voters: [],
            eligibleCount: eligibleVoters.length,
            updatedAt: nowTs,
          },
          nowMs,
        });

        const [resA, resB] = await Promise.all([
          runSingleAiAnswer({
            ai: infoA,
            question: cleanQ.text,
            chatId,
            isArenaPractice: false,
            store,
            callModelFn,
            nowMs,
          }),
          runSingleAiAnswer({
            ai: infoB,
            question: cleanQ.text,
            chatId,
            isArenaPractice: false,
            store,
            callModelFn,
            nowMs,
          }),
        ]);

        const afterMs = nowFn();
        const roundEndsAtTs = Timestamp.fromMillis(
          computeRoundEndsAtMs(afterMs)
        ) as unknown as FirestoreTimestamp;

        await store.finalizeRoundResult({
          chatId,
          fightId,
          roundNumber: nextRoundNum,
          roundPatch: {
            answerA: resA.answer,
            answerB: resB.answer,
            satOutA: resA.satOut,
            satOutB: resB.satOut,
            endsAt: roundEndsAtTs,
            status: 'voting',
          },
          nowMs: afterMs,
        });

        if ((resA.satOut && resB.satOut) || eligibleVoters.length === 0) {
          await store.closeRoundIfExpired({
            chatId,
            fightId,
            roundNumber: nextRoundNum,
            nowMs: afterMs,
          });
        }

        const fight = await hydrateFightView({
          store,
          chatId,
          fightId,
          callerUid: uid,
          nowMs: afterMs,
        });
        const scoreboard = await buildChatScoreboard({ store, chatId, activeFight: fight });

        res.json({ ok: true, data: { fight, scoreboard } });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * POST /api/chats/:id/fights/:fid/rounds/:n/vote { choice: 'a' | 'b' }
   * Casts one immutable vote per eligible member (excluding owners of aiA and aiB).
   */
  router.post(
    '/chats/:id/fights/:fid/rounds/:n/vote',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const chatId = String(req.params.id ?? '');
        const fightId = String(req.params.fid ?? '');
        const roundNumber = Number(req.params.n);

        if (!isValidEntityId(fightId)) {
          throw new AppError('validation_error', 'Invalid fight ID.', 400);
        }
        if (!Number.isInteger(roundNumber) || roundNumber < 1 || roundNumber > FIGHT_ROUNDS) {
          throw new AppError('validation_error', 'Invalid round number.', 400);
        }

        const chat = await requireMemberChat(chatId, uid);
        const parsed = voteRoundSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError('validation_error', 'Choice must be "a" or "b".', 400);
        }

        const fightDoc = await store.getFight(chatId, fightId);
        if (!fightDoc) {
          throw new AppError('not_found', 'Fight not found.', 404);
        }

        if (isOwnerOfFightAi(uid, fightDoc.aiAOwnerId, fightDoc.aiBOwnerId)) {
          throw new AppError('owner_cannot_vote', 'Your AI is in this round.', 403);
        }

        const eligibleUids = computeEligibleFightVoters(
          chat.memberUids ?? [],
          fightDoc.aiAOwnerId,
          fightDoc.aiBOwnerId
        );
        const nowMs = nowFn();

        const outcome = await store.castRoundVoteTransaction({
          chatId,
          fightId,
          roundNumber,
          uid,
          choice: parsed.data.choice,
          eligibleUids,
          nowMs,
        });

        if (outcome.kind === 'error') {
          throw new AppError(outcome.code, outcome.message, outcome.status);
        }

        const fight = await hydrateFightView({
          store,
          chatId,
          fightId,
          callerUid: uid,
          nowMs,
        });
        const round = fight?.roundItems.find((r) => r.roundNumber === roundNumber) ?? null;
        const scoreboard = await buildChatScoreboard({ store, chatId, activeFight: fight });

        res.json({
          ok: true,
          data: {
            fight,
            round,
            tally: outcome.tally,
            userVote: parsed.data.choice,
            scoreboard,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * POST /api/arena/practice { aiA, aiB, prompt }
   * Private practice between two of the caller's own AIs.
   * Never posts to any chat and never affects fight_scores or the leaderboard.
   */
  router.post(
    '/arena/practice',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const nowMs = nowFn();

        const parsed = arenaPracticeSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid Arena practice request.',
            400
          );
        }

        const { aiA, aiB } = parsed.data;
        if (!isValidEntityId(aiA) || !isValidEntityId(aiB)) {
          throw new AppError('validation_error', 'Invalid AI ID.', 400);
        }
        if (aiA === aiB) {
          throw new AppError('same_ai', 'Pick two different AIs to compare.', 400);
        }

        const cleanP = cleanArenaPrompt(parsed.data.prompt);
        if (!cleanP.ok) {
          throw new AppError('validation_error', cleanP.message, 400);
        }

        const rl = await store.consumeUserSendRateLimit({ uid, nowMs });
        if (!rl.ok) {
          throw new AppError(
            'rate_limited',
            `Too many requests. Try again in ${rl.retryAfterSeconds}s.`,
            429
          );
        }

        const [infoA, infoB] = await Promise.all([
          store.loadAiForFight(aiA, nowMs),
          store.loadAiForFight(aiB, nowMs),
        ]);

        if (!infoA || !infoA.active || infoA.ownerId !== uid) {
          throw new AppError('forbidden', 'You can only practice with two of your own active AIs.', 403);
        }
        if (!infoB || !infoB.active || infoB.ownerId !== uid) {
          throw new AppError('forbidden', 'You can only practice with two of your own active AIs.', 403);
        }

        const [resA, resB] = await Promise.all([
          runSingleAiAnswer({
            ai: infoA,
            question: cleanP.text,
            chatId: null,
            isArenaPractice: true,
            store,
            callModelFn,
            nowMs,
          }),
          runSingleAiAnswer({
            ai: infoB,
            question: cleanP.text,
            chatId: null,
            isArenaPractice: true,
            store,
            callModelFn,
            nowMs,
          }),
        ]);

        const practiceId = `prac_${crypto.randomBytes(8).toString('hex')}`;
        const nowTs = Timestamp.fromMillis(nowFn()) as unknown as FirestoreTimestamp;
        const practiceDoc: ArenaPracticeDoc = {
          aiA,
          aiB,
          aiAName: infoA.aiName,
          aiBName: infoB.aiName,
          aiAPattern: seedToPattern(infoA.avatarSeed),
          aiBPattern: seedToPattern(infoB.avatarSeed),
          prompt: cleanP.text,
          answerA: resA.answer,
          answerB: resB.answer,
          satOutA: resA.satOut,
          satOutB: resB.satOut,
          winner: null,
          createdAt: nowTs,
          votedAt: null,
        };

        await store.saveArenaPractice(uid, practiceId, practiceDoc);

        res.status(201).json({
          ok: true,
          data: {
            practice: toLiveArenaPractice(practiceId, practiceDoc),
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * POST /api/arena/practice/vote { practiceId, choice: 'a' | 'b' }
   * Records the owner's private pick on an Arena practice item. Never touches fight_scores.
   */
  router.post(
    '/arena/practice/vote',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const parsed = arenaPracticeVoteSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid practice vote payload.',
            400
          );
        }

        const { practiceId, choice } = parsed.data;
        if (!isValidEntityId(practiceId)) {
          throw new AppError('validation_error', 'Invalid practice ID.', 400);
        }

        const updated = await store.voteArenaPractice(uid, practiceId, choice, nowFn());
        if (!updated) {
          throw new AppError('not_found', 'Practice session not found.', 404);
        }

        res.json({
          ok: true,
          data: {
            practice: toLiveArenaPractice(practiceId, updated),
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * GET /api/arena/leaderboard
   * Aggregates fight_scores across the caller's 20 most recently active chats.
   * Cached for 10 minutes in users/{uid}/stats/arena.
   */
  router.get(
    '/arena/leaderboard',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const nowMs = nowFn();

        const [cachedStats, recentPracticeDocs] = await Promise.all([
          store.getArenaLeaderboardCache(uid),
          store.listArenaPractices(uid, 10),
        ]);

        const practices = recentPracticeDocs.map((p) => toLiveArenaPractice(p.id, p.doc));

        if (cachedStats && isArenaCacheFresh(cachedStats.computedAtMs, nowMs)) {
          res.json({
            ok: true,
            data: {
              entries: cachedStats.entries ?? [],
              cached: true,
              computedAtMs: cachedStats.computedAtMs,
              chatsScanned: cachedStats.chatsScanned ?? 0,
              practices,
            },
          });
          return;
        }

        const recentChats = await store.listRecentUserChats(uid, ARENA_LEADERBOARD_RECENT_CHATS);
        const aggregated = new Map<
          string,
          { wins: number; rounds: number; chatsCount: number }
        >();

        await Promise.all(
          recentChats.map(async ({ id: chatId }) => {
            const scores = await store.getChatFightScores(chatId);
            for (const s of scores) {
              if (!s.aiId || s.rounds <= 0) continue;
              const prev = aggregated.get(s.aiId) ?? { wins: 0, rounds: 0, chatsCount: 0 };
              prev.wins += Math.max(0, Number(s.wins ?? 0));
              prev.rounds += Math.max(0, Number(s.rounds ?? 0));
              prev.chatsCount += 1;
              aggregated.set(s.aiId, prev);
            }
          })
        );

        const ownerNameCache = new Map<string, string>();
        const entries: ArenaLeaderboardEntry[] = [];

        for (const [aiId, totals] of aggregated.entries()) {
          const pub = await store.getAiPublic(aiId);
          const ownerId = pub?.ownerId ?? '';
          let ownerName = ownerNameCache.get(ownerId);
          if (!ownerName && ownerId) {
            const profile = await store.getProfile(ownerId);
            ownerName = profile?.displayName || profile?.username || 'Member';
            ownerNameCache.set(ownerId, ownerName);
          }

          entries.push({
            aiId,
            aiName: pub?.name || 'AI',
            avatarSeed: pub?.avatarSeed || 'dots',
            ownerId,
            ownerName: ownerId === uid ? 'You' : ownerName || 'Member',
            isMine: ownerId === uid,
            wins: totals.wins,
            rounds: totals.rounds,
            winPercent: computeArenaWinPercent(totals.wins, totals.rounds),
            chatsCount: totals.chatsCount,
          });
        }

        const sorted = sortArenaLeaderboard(entries);
        const statsDoc: UserArenaStatsDoc = {
          computedAtMs: nowMs,
          chatsScanned: recentChats.length,
          entries: sorted,
        };
        await store.saveArenaLeaderboardCache(uid, statsDoc);

        res.json({
          ok: true,
          data: {
            entries: sorted,
            cached: false,
            computedAtMs: nowMs,
            chatsScanned: recentChats.length,
            practices,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Unused FieldValue safeguard keep-alive not needed
  void FieldValue;

  return router;
}
