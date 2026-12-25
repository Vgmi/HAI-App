import crypto from 'node:crypto';
import express, { type NextFunction, type Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  AI_USAGE_DEFAULT_DAYS,
  AI_USAGE_MAX_DAYS,
  PLATFORM_AI_ENABLED,
  WARN_AT_PERCENT,
} from '../../src/config';
import type {
  AdminPlanChangeResponse,
  AiDoc,
  AiPrivateDoc,
  AiProvider,
  AiPublicDoc,
  AiTriggerMode,
  AiUsageDayBucket,
  AiUsageDoc,
  AiUsageResponse,
  AiWhoCanAsk,
  AuditDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  CreateAiResponse,
  DeleteAiResponse,
  DismissNoticeResponse,
  HydratedAiProfile,
  KeyMetaDoc,
  ListAisResponse,
  ListPersonalitiesResponse,
  MarketplaceListingDoc,
  MessageDoc,
  PersonalityDoc,
  PersonalityItem,
  PlanStatusResponse,
  UpdateAiLimitsResponse,
  UpdateAiResponse,
  UsageSummaryAiItem,
  UsageSummaryResponse,
  UserDoc,
  UserMonthlyStatsDoc,
  UserPlan,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import {
  BUILTIN_PERSONALITIES,
  BUILTIN_PERSONALITY_MAP,
  adminPlanSchema,
  clampDailyLimit,
  computeEstimatedCostUsd,
  createAiSchema,
  createPersonalitySchema,
  deletePersonalitySchema,
  generateAvatarSeed,
  getAdminUids,
  getPlanLimits,
  isAllowedModel,
  updateAiSchema,
  updatePersonalitySchema,
} from '../lib/aiValidation';
import {
  buildAiUsageDocId,
  buildLegacyAiUsageDocId,
  buildMonthDateKeysInTz,
  buildUsageDayRangeInTz,
  computeAiRuntimeStateInTz,
  formatMonthKeyInTz,
  isMonthlyStatsCacheFresh,
  nextMidnightInTzMs,
  normalizeTimeZone,
  validateUpdateAiLimitsInput,
} from '../lib/usageLimits';

export interface AiStore {
  listOwnerAis(params: { uid: string; nowMs: number }): Promise<ListAisResponse>;

  createAi(params: {
    uid: string;
    name: string;
    role: string;
    about: string;
    provider: AiProvider;
    model: string;
    keyId: string | null;
    personalityId: string;
    dailyLimit: number;
    memoryDefault: boolean;
    defaultTrigger: AiTriggerMode;
    whoCanAsk: AiWhoCanAsk;
    nowMs: number;
    platformAiEnabled: boolean;
  }): Promise<CreateAiResponse>;

  updateAi(params: {
    uid: string;
    aiId: string;
    patch: {
      name?: string;
      role?: string;
      about?: string;
      provider?: AiProvider;
      model?: string;
      keyId?: string | null;
      personalityId?: string;
      dailyLimit?: number;
      memoryDefault?: boolean;
      defaultTrigger?: AiTriggerMode;
      whoCanAsk?: AiWhoCanAsk;
    };
    nowMs: number;
    platformAiEnabled: boolean;
  }): Promise<UpdateAiResponse>;

  deleteAi(params: {
    uid: string;
    aiId: string;
    nowMs: number;
  }): Promise<DeleteAiResponse>;

  getAiUsage(params: {
    uid: string;
    aiId: string;
    days: number;
    nowMs: number;
  }): Promise<AiUsageResponse>;

  listPersonalities(params: { uid: string }): Promise<ListPersonalitiesResponse>;

  createPersonality(params: {
    uid: string;
    name: string;
    desc: string;
    instructions: string;
    nowMs: number;
  }): Promise<PersonalityItem>;

  updatePersonality(params: {
    uid: string;
    personalityId: string;
    patch: { name?: string; desc?: string; instructions?: string };
  }): Promise<PersonalityItem>;

  deletePersonality(params: {
    uid: string;
    personalityId: string;
  }): Promise<{ personalityId: string }>;

  getPlanStatus(params: { uid: string; nowMs: number }): Promise<PlanStatusResponse>;

  adminSetPlan(params: {
    actorUid: string;
    targetUid: string;
    plan: UserPlan;
    nowMs: number;
  }): Promise<AdminPlanChangeResponse>;

  updateAiLimits?(params: {
    uid: string;
    aiId: string;
    body: unknown;
    nowMs: number;
  }): Promise<UpdateAiLimitsResponse>;

  getUsageSummary?(params: {
    uid: string;
    nowMs: number;
  }): Promise<UsageSummaryResponse>;

  dismissNotice?(params: {
    uid: string;
    noticeId: string;
    nowMs: number;
  }): Promise<DismissNoticeResponse>;
}

function makeEntityId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function inferProvider(
  aiPrivate: Partial<AiPrivateDoc>,
  aiPublic: Partial<AiPublicDoc>
): AiProvider {
  if (aiPrivate.provider) return aiPrivate.provider;
  if (aiPublic.provider) return aiPublic.provider;
  if (!aiPrivate.keyId) return 'hai';
  const model = (aiPublic.model || '').toLowerCase();
  if (model.startsWith('gpt')) return 'openai';
  if (model.startsWith('claude')) return 'anthropic';
  return 'google';
}

export function hydrateAiProfile(params: {
  id: string;
  ownerId: string;
  aiPublic: AiPublicDoc;
  aiPrivate: AiPrivateDoc;
  todayUsage: AiUsageDoc | null;
  personalityName: string;
  chatsCount: number;
  nowMs: number;
  ownerTz?: string;
  marketplaceListing?: MarketplaceListingDoc | null;
}): HydratedAiProfile {
  const {
    id,
    ownerId,
    aiPublic,
    aiPrivate,
    todayUsage,
    personalityName,
    chatsCount,
    nowMs,
    ownerTz,
    marketplaceListing = null,
  } = params;
  const runtime = computeAiRuntimeStateInTz(aiPrivate, todayUsage, nowMs, ownerTz);
  const provider = inferProvider(aiPrivate, aiPublic);
  const tokensInToday = Math.max(0, Number(todayUsage?.tokensIn ?? 0) || 0);
  const tokensOutToday = Math.max(0, Number(todayUsage?.tokensOut ?? 0) || 0);
  const storedCost = Number(todayUsage?.costEstimate ?? 0) || 0;
  const costEstimateToday =
    storedCost > 0
      ? storedCost
      : computeEstimatedCostUsd(aiPublic.model, tokensInToday, tokensOutToday);

  const pinnedVersion =
    typeof aiPrivate.pinnedVersion === 'number' && aiPrivate.pinnedVersion > 0
      ? aiPrivate.pinnedVersion
      : null;
  const marketplaceLatestVersion =
    marketplaceListing && typeof marketplaceListing.version === 'number'
      ? marketplaceListing.version
      : null;
  const marketplaceUpdateAvailable = Boolean(
    aiPrivate.installedFromListingId &&
      pinnedVersion !== null &&
      marketplaceListing &&
      marketplaceListing.status === 'live' &&
      marketplaceListing.version > pinnedVersion
  );
  const marketplaceRemovedByAdmin = Boolean(
    aiPrivate.installedFromListingId &&
      marketplaceListing &&
      marketplaceListing.status === 'removed' &&
      marketplaceListing.removedBy === 'admin'
  );

  return {
    id,
    ownerId,
    status: runtime.status,
    error: runtime.error,
    resets: runtime.resets,
    resetsAt: runtime.resetsAtIso,
    name: aiPublic.name,
    role: aiPublic.role,
    about: aiPublic.about || '',
    provider,
    model: aiPublic.model,
    avatarSeed: aiPublic.avatarSeed || id,
    listed: Boolean(aiPublic.listed),
    personalityId: aiPrivate.personalityId,
    personalityName,
    defaultTrigger: aiPrivate.defaultTrigger,
    memoryDefault: Boolean(aiPrivate.memoryDefault),
    whoCanAsk: aiPrivate.whoCanAsk ?? aiPublic.whoCanAsk ?? 'chats',
    dailyLimit: aiPrivate.dailyLimit,
    warnAtPercent: aiPrivate.warnAtPercent ?? WARN_AT_PERCENT,
    keyId: aiPrivate.keyId ?? null,
    privateChatId: aiPrivate.privateChatId ?? null,
    usedToday: runtime.usedToday,
    tokensInToday,
    tokensOutToday,
    costEstimateToday,
    costIsEstimate: true,
    chatsCount,
    alwaysApprovedUids: Array.isArray(aiPrivate.alwaysApprovedUids)
      ? aiPrivate.alwaysApprovedUids
      : [],
    installedFromListingId: aiPrivate.installedFromListingId ?? null,
    installedFromCreatorName: aiPrivate.installedFromCreatorName ?? null,
    pinnedVersion,
    marketplaceOfficial: Boolean(aiPrivate.marketplaceOfficial),
    marketplaceLatestVersion,
    marketplaceUpdateAvailable,
    marketplaceRemovedByAdmin,
    marketListingId: aiPrivate.marketListingId ?? null,
  };
}

async function resolvePersonalityNameMap(uid: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const b of BUILTIN_PERSONALITIES) {
    map.set(b.id, b.name);
  }
  const snap = await db.collection('personalities').where('ownerId', '==', uid).get();
  for (const d of snap.docs) {
    const data = d.data() as PersonalityDoc;
    map.set(d.id, data.name);
  }
  return map;
}

async function resolveUserPlanAndTz(uid: string): Promise<{ plan: UserPlan; tz: string }> {
  const userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap.exists) return { plan: 'free', tz: 'UTC' };
  const data = userSnap.data() as Partial<UserDoc>;
  const plan: UserPlan = data.plan === 'plus' || data.plan === 'team' ? data.plan : 'free';
  return { plan, tz: normalizeTimeZone(data.tz) };
}

async function readDailyAiUsageWithFallback(
  aiId: string,
  nowMs: number,
  tz: string
): Promise<AiUsageDoc | null> {
  const canonicalId = buildAiUsageDocId(aiId, nowMs, tz);
  const snap = await db.collection('ai_usage').doc(canonicalId).get();
  if (snap.exists) {
    return snap.data() as AiUsageDoc;
  }
  const legacyId = buildLegacyAiUsageDocId(aiId, nowMs, tz);
  if (legacyId !== canonicalId) {
    const legacySnap = await db.collection('ai_usage').doc(legacyId).get();
    if (legacySnap.exists) {
      return legacySnap.data() as AiUsageDoc;
    }
  }
  return null;
}

export const firestoreAiStore: AiStore = {
  async listOwnerAis({ uid, nowMs }) {
    const [aisSnap, privateSnap, keysSnap, personalityNames, userMeta] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).get(),
      db.collection('ai_private').where('ownerId', '==', uid).get(),
      db.collection('key_meta').where('ownerId', '==', uid).get(),
      resolvePersonalityNameMap(uid),
      resolveUserPlanAndTz(uid),
    ]);

    const activeAiIds = aisSnap.docs
      .filter((d) => (d.data() as AiDoc).status === 'active')
      .map((d) => d.id);

    const privateById = new Map<string, AiPrivateDoc>();
    for (const d of privateSnap.docs) {
      privateById.set(d.id, d.data() as AiPrivateDoc);
    }

    // Batch-read referenced marketplace listings (at most 10 AIs per user) to compute
    // owner-only 'Update available' and 'Removed from marketplace' statuses.
    const listingIds = Array.from(
      new Set(
        activeAiIds
          .map((aiId) => privateById.get(aiId)?.installedFromListingId ?? null)
          .filter((id): id is string => Boolean(id))
      )
    );
    const listingById = new Map<string, MarketplaceListingDoc>();
    if (listingIds.length > 0) {
      const refs = listingIds.map((lid) => db.collection('marketplace').doc(lid));
      const snaps = await db.getAll(...refs);
      for (const s of snaps) {
        if (s.exists) {
          listingById.set(s.id, s.data() as MarketplaceListingDoc);
        }
      }
    }

    const hydrated = await Promise.all(
      activeAiIds.map(async (aiId) => {
        const [pubSnap, todayUsage] = await Promise.all([
          db.collection('ai_public').doc(aiId).get(),
          readDailyAiUsageWithFallback(aiId, nowMs, userMeta.tz),
        ]);
        const aiPublic = pubSnap.exists ? (pubSnap.data() as AiPublicDoc) : null;
        const aiPrivate = privateById.get(aiId) ?? null;
        if (!aiPublic || !aiPrivate) return null;
        const marketplaceListing = aiPrivate.installedFromListingId
          ? (listingById.get(aiPrivate.installedFromListingId) ?? null)
          : null;
        return hydrateAiProfile({
          id: aiId,
          ownerId: uid,
          aiPublic,
          aiPrivate,
          todayUsage,
          personalityName: personalityNames.get(aiPrivate.personalityId) || 'Custom',
          chatsCount: aiPrivate.privateChatId ? 1 : 0,
          nowMs,
          ownerTz: userMeta.tz,
          marketplaceListing,
        });
      })
    );

    const keys = keysSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as KeyMetaDoc) }))
      .filter((k) => k.status !== 'revoked');

    return {
      ais: hydrated.filter((a): a is HydratedAiProfile => a !== null),
      keys,
      platformAiEnabled: PLATFORM_AI_ENABLED,
    };
  },

  async createAi(params) {
    const {
      uid,
      name,
      role,
      about,
      provider,
      model,
      keyId,
      personalityId,
      dailyLimit,
      memoryDefault,
      defaultTrigger,
      whoCanAsk,
      nowMs,
      platformAiEnabled,
    } = params;

    if (provider === 'hai' && !platformAiEnabled) {
      throw new AppError('platform_ai_disabled', 'Platform AI is currently disabled.', 503);
    }

    if (!isAllowedModel(provider, model)) {
      throw new AppError(
        'invalid_model',
        `Model '${model}' is not permitted for provider '${provider}'.`,
        400
      );
    }

    // Verify personality exists (built-in or owned by caller)
    let personalityName: string = BUILTIN_PERSONALITY_MAP.get(personalityId)?.name ?? '';
    if (!personalityName) {
      const pSnap = await db.collection('personalities').doc(personalityId).get();
      if (!pSnap.exists) {
        throw new AppError('invalid_personality', 'Selected personality was not found.', 400);
      }
      const pData = pSnap.data() as PersonalityDoc;
      if (pData.ownerId !== uid) {
        throw new AppError('forbidden', 'You cannot use another person’s custom personality.', 403);
      }
      personalityName = pData.name;
    }

    // Verify provider key ownership & provider match when keyId is provided
    const resolvedKeyId = provider === 'hai' ? null : keyId ?? null;
    if (resolvedKeyId) {
      const keySnap = await db.collection('key_meta').doc(resolvedKeyId).get();
      if (!keySnap.exists) {
        throw new AppError('invalid_key', 'Provider key not found.', 400);
      }
      const keyData = keySnap.data() as KeyMetaDoc;
      if (keyData.ownerId !== uid) {
        throw new AppError('invalid_key', 'Provider key does not belong to you.', 403);
      }
      if (keyData.status === 'revoked') {
        throw new AppError('invalid_key', 'Provider key has been revoked.', 400);
      }
      if (keyData.provider !== provider) {
        throw new AppError(
          'invalid_key',
          `Selected key is for '${keyData.provider}', not '${provider}'.`,
          400
        );
      }
    }

    const aiId = makeEntityId('ai');
    const chatId = makeEntityId('chat');
    const avatarSeed = generateAvatarSeed();
    const nowTs = Timestamp.fromMillis(nowMs);

    const result = await db.runTransaction(async (tx) => {
      const userRef = db.collection('users').doc(uid);
      const userSnap = await tx.get(userRef);
      const userDocData = userSnap.exists ? (userSnap.data() as Partial<UserDoc>) : null;
      const userPlan: UserPlan =
        userDocData?.plan === 'plus' || userDocData?.plan === 'team' ? userDocData.plan : 'free';
      const ownerTz = normalizeTimeZone(userDocData?.tz);
      const resetsTs = Timestamp.fromMillis(nextMidnightInTzMs(nowMs, ownerTz));
      const limits = getPlanLimits(userPlan);

      const existingAisQuery = db.collection('ais').where('ownerId', '==', uid);
      const existingAisSnap = await tx.get(existingAisQuery);
      const activeCount = existingAisSnap.docs.filter(
        (d) => (d.data() as AiDoc).status === 'active'
      ).length;

      if (activeCount >= limits.ais) {
        throw new AppError(
          'plan_limit',
          `Your ${userPlan} plan allows up to ${limits.ais} active AIs.`,
          403
        );
      }

      const clampedLimit = clampDailyLimit(dailyLimit, userPlan);
      const needsKeyWarning = provider !== 'hai' && !resolvedKeyId;

      const aiDoc: AiDoc = {
        ownerId: uid,
        status: 'active',
        createdAt: nowTs,
        version: 1,
      };

      const aiPublic: AiPublicDoc = {
        ownerId: uid,
        name,
        role,
        provider,
        model,
        about,
        avatarSeed,
        whoCanAsk,
        listed: false,
      };

      const aiPrivate: AiPrivateDoc = {
        ownerId: uid,
        provider,
        personalityId,
        defaultTrigger,
        memoryDefault,
        whoCanAsk,
        dailyLimit: clampedLimit,
        warnAtPercent: WARN_AT_PERCENT,
        alwaysApprovedUids: [uid],
        keyId: resolvedKeyId,
        privateChatId: chatId,
        status: needsKeyWarning ? 'error' : 'ok',
        error: needsKeyWarning ? 'No key' : null,
        resetsAt: resetsTs,
      };

      const privateChatDoc: ChatDoc = {
        kind: 'ai',
        title: name,
        aiId,
        hasAI: true,
        hasPendingAI: false,
        memberUids: [uid],
        memberCount: 1,
        createdBy: uid,
        createdAt: nowTs,
        lastMessageAt: nowTs,
        lastPreview: {
          text: `Private chat with ${name}`,
          fromName: name,
          ai: true,
        },
        rules: {
          aiMentionOnly: false,
          quietHours: { on: false, start: '22:00', end: '07:00' },
          allowFights: false,
          onlyAdminsAddAIs: false,
          aiPerHour: 30,
          instructions: '',
        },
        summaries: {
          on: false,
          time: '20:00',
          writerAiId: null,
          includeVotes: false,
        },
      };

      const ownerMemberDoc: ChatMemberDoc = {
        role: 'owner',
        joinedAt: nowTs,
        lastReadAt: nowTs,
        muted: false,
        pinned: false,
        favourite: false,
        archived: false,
        clearedAt: null,
      };

      const chatAiDoc: ChatAiDoc = {
        aiId,
        aiName: name,
        ownerId: uid,
        addedBy: uid,
        status: 'active',
        consents: { [uid]: 'yes' },
        activeSince: nowTs,
        requestedAt: nowTs,
        expiresAt: null,
        declinedReason: null,
        removedAt: null,
        removedBy: null,
        triggerMode: defaultTrigger,
        keywords: [],
        schedule: null,
        approvalPolicy: 'nobody',
        approvedUids: [uid],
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

      tx.set(db.collection('ais').doc(aiId), aiDoc);
      tx.set(db.collection('ai_public').doc(aiId), aiPublic);
      tx.set(db.collection('ai_private').doc(aiId), aiPrivate);
      tx.set(db.collection('chats').doc(chatId), privateChatDoc);
      tx.set(db.collection('chats').doc(chatId).collection('members').doc(uid), ownerMemberDoc);
      tx.set(db.collection('chats').doc(chatId).collection('ais').doc(aiId), chatAiDoc);
      if (resolvedKeyId) {
        tx.update(db.collection('key_meta').doc(resolvedKeyId), {
          usedByAiIds: FieldValue.arrayUnion(aiId),
        });
      }

      return { aiPublic, aiPrivate, ownerTz };
    });

    return {
      ai: hydrateAiProfile({
        id: aiId,
        ownerId: uid,
        aiPublic: result.aiPublic,
        aiPrivate: result.aiPrivate,
        todayUsage: null,
        personalityName,
        chatsCount: 1,
        nowMs,
        ownerTz: result.ownerTz,
      }),
      privateChatId: chatId,
    };
  },

  async updateAi({ uid, aiId, patch, nowMs, platformAiEnabled }) {
    const aiRef = db.collection('ais').doc(aiId);
    const pubRef = db.collection('ai_public').doc(aiId);
    const privRef = db.collection('ai_private').doc(aiId);

    const [aiSnap, pubSnap, privSnap] = await Promise.all([
      aiRef.get(),
      pubRef.get(),
      privRef.get(),
    ]);
    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may update this AI.', 403);
    }
    if (aiDoc.status === 'deleted') {
      throw new AppError('not_found', 'AI profile has been deleted.', 404);
    }

    const currentPub = pubSnap.data() as AiPublicDoc;
    const currentPriv = privSnap.data() as AiPrivateDoc;
    const nextProvider = patch.provider ?? inferProvider(currentPriv, currentPub);
    const nextModel = patch.model ?? currentPub.model;

    if (nextProvider === 'hai' && !platformAiEnabled) {
      throw new AppError('platform_ai_disabled', 'Platform AI is currently disabled.', 503);
    }
    if (!isAllowedModel(nextProvider, nextModel)) {
      throw new AppError(
        'invalid_model',
        `Model '${nextModel}' is not permitted for provider '${nextProvider}'.`,
        400
      );
    }

    const nextPersonalityId = patch.personalityId ?? currentPriv.personalityId;
    let personalityName: string = BUILTIN_PERSONALITY_MAP.get(nextPersonalityId)?.name ?? '';
    if (!personalityName) {
      const pSnap = await db.collection('personalities').doc(nextPersonalityId).get();
      if (!pSnap.exists) {
        throw new AppError('invalid_personality', 'Selected personality was not found.', 400);
      }
      const pData = pSnap.data() as PersonalityDoc;
      if (pData.ownerId !== uid) {
        throw new AppError('forbidden', 'You cannot use another person’s custom personality.', 403);
      }
      personalityName = pData.name;
    }

    const nextKeyId =
      nextProvider === 'hai'
        ? null
        : patch.keyId !== undefined
          ? patch.keyId
          : currentPriv.keyId ?? null;

    if (
      currentPriv.installedFromListingId &&
      !currentPriv.marketplaceOfficial &&
      nextProvider === 'hai'
    ) {
      throw new AppError(
        'own_key_required',
        'Community marketplace personas must run on your own provider key.',
        400
      );
    }

    if (nextKeyId) {
      const keySnap = await db.collection('key_meta').doc(nextKeyId).get();
      if (!keySnap.exists) {
        throw new AppError('invalid_key', 'Provider key not found.', 400);
      }
      const keyData = keySnap.data() as KeyMetaDoc;
      if (keyData.ownerId !== uid) {
        throw new AppError('invalid_key', 'Provider key does not belong to you.', 403);
      }
      if (keyData.status === 'revoked') {
        throw new AppError('invalid_key', 'Provider key has been revoked.', 400);
      }
      if (keyData.provider !== nextProvider) {
        throw new AppError(
          'invalid_key',
          `Selected key is for '${keyData.provider}', not '${nextProvider}'.`,
          400
        );
      }
    }

    const { plan: userPlan, tz: ownerTz } = await resolveUserPlanAndTz(uid);
    const nextDailyLimit =
      patch.dailyLimit !== undefined
        ? clampDailyLimit(patch.dailyLimit, userPlan)
        : clampDailyLimit(currentPriv.dailyLimit, userPlan);

    const needsKeyWarning = nextProvider !== 'hai' && !nextKeyId;
    const nextName = patch.name ?? currentPub.name;
    const nextRole = patch.role ?? currentPub.role;
    const nextAbout = patch.about ?? currentPub.about;
    const nextWhoCanAsk = patch.whoCanAsk ?? currentPriv.whoCanAsk ?? currentPub.whoCanAsk ?? 'chats';
    const nextTrigger = patch.defaultTrigger ?? currentPriv.defaultTrigger;
    const nextMemory = patch.memoryDefault ?? currentPriv.memoryDefault;

    const updatedPub: AiPublicDoc = {
      ...currentPub,
      name: nextName,
      role: nextRole,
      about: nextAbout,
      provider: nextProvider,
      model: nextModel,
      whoCanAsk: nextWhoCanAsk,
    };

    const updatedPriv: AiPrivateDoc = {
      ...currentPriv,
      provider: nextProvider,
      personalityId: nextPersonalityId,
      defaultTrigger: nextTrigger,
      memoryDefault: nextMemory,
      whoCanAsk: nextWhoCanAsk,
      dailyLimit: nextDailyLimit,
      keyId: nextKeyId,
      status: needsKeyWarning ? 'error' : 'ok',
      error: needsKeyWarning ? 'No key' : null,
    };

    const batch = db.batch();
    batch.update(aiRef, { version: (aiDoc.version || 1) + 1 });
    batch.set(pubRef, updatedPub);
    batch.set(privRef, updatedPriv);

    const prevKeyId = currentPriv.keyId ?? null;
    if (prevKeyId !== nextKeyId) {
      if (prevKeyId) {
        const oldKeyRef = db.collection('key_meta').doc(prevKeyId);
        const oldKeySnap = await oldKeyRef.get();
        if (oldKeySnap.exists) {
          batch.update(oldKeyRef, { usedByAiIds: FieldValue.arrayRemove(aiId) });
        }
      }
      if (nextKeyId) {
        const newKeyRef = db.collection('key_meta').doc(nextKeyId);
        batch.update(newKeyRef, { usedByAiIds: FieldValue.arrayUnion(aiId) });
      }
    }

    if (currentPriv.privateChatId && nextName !== currentPub.name) {
      const privateChatRef = db.collection('chats').doc(currentPriv.privateChatId);
      const privateChatSnap = await privateChatRef.get();
      if (privateChatSnap.exists) {
        batch.update(privateChatRef, { title: nextName });
      }
    }
    await batch.commit();

    const todayUsage = await readDailyAiUsageWithFallback(aiId, nowMs, ownerTz);

    return {
      ai: hydrateAiProfile({
        id: aiId,
        ownerId: uid,
        aiPublic: updatedPub,
        aiPrivate: updatedPriv,
        todayUsage,
        personalityName,
        chatsCount: currentPriv.privateChatId ? 1 : 0,
        nowMs,
        ownerTz,
      }),
    };
  },

  async deleteAi({ uid, aiId, nowMs }) {
    const aiRef = db.collection('ais').doc(aiId);
    const pubRef = db.collection('ai_public').doc(aiId);
    const privRef = db.collection('ai_private').doc(aiId);

    const [aiSnap, pubSnap, privSnap] = await Promise.all([
      aiRef.get(),
      pubRef.get(),
      privRef.get(),
    ]);
    if (!aiSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may delete this AI.', 403);
    }

    const aiName = pubSnap.exists ? (pubSnap.data() as AiPublicDoc).name : 'AI';
    const privateChatId = privSnap.exists
      ? (privSnap.data() as AiPrivateDoc).privateChatId ?? null
      : null;
    const nowTs = Timestamp.fromMillis(nowMs);

    // Find every chat that holds this AI under chats/{chatId}/ais/{aiId}
    const chatIds = new Set<string>();
    if (privateChatId) chatIds.add(privateChatId);

    const ownerChatsSnap = await db
      .collection('chats')
      .where('memberUids', 'array-contains', uid)
      .get();

    for (const chatDocSnap of ownerChatsSnap.docs) {
      const aiMemberSnap = await db
        .collection('chats')
        .doc(chatDocSnap.id)
        .collection('ais')
        .doc(aiId)
        .get();
      if (aiMemberSnap.exists) {
        chatIds.add(chatDocSnap.id);
      }
    }

    const removedFromChatIds: string[] = [];
    let deletedMemoriesCount = 0;

    const prevKeyId = privSnap.exists ? (privSnap.data() as AiPrivateDoc).keyId ?? null : null;

    // Update core AI documents first
    const coreBatch = db.batch();
    coreBatch.update(aiRef, { status: 'deleted', version: (aiDoc.version || 1) + 1 });
    if (pubSnap.exists) {
      coreBatch.update(pubRef, { listed: false });
    }
    if (prevKeyId) {
      const oldKeyRef = db.collection('key_meta').doc(prevKeyId);
      const oldKeySnap = await oldKeyRef.get();
      if (oldKeySnap.exists) {
        coreBatch.update(oldKeyRef, { usedByAiIds: FieldValue.arrayRemove(aiId) });
      }
    }
    await coreBatch.commit();

    // Remove from each chat, post system message, and delete memories (preserving old messages' aiId)
    for (const chatId of chatIds) {
      const chatRef = db.collection('chats').doc(chatId);
      const chatAiRef = chatRef.collection('ais').doc(aiId);
      const chatAiSnap = await chatAiRef.get();

      const memoriesSnap = await chatRef
        .collection('memories')
        .where('aiId', '==', aiId)
        .get();

      const batch = db.batch();
      if (chatAiSnap.exists) {
        batch.delete(chatAiRef);
        removedFromChatIds.push(chatId);

        const sysMsgId = makeEntityId('msg');
        const sysText = `${aiName} was removed from this chat.`;
        const sysMessage: MessageDoc = {
          senderId: uid,
          aiId: null,
          kind: 'system',
          blocks: [{ id: makeEntityId('blk'), type: 'text', text: sysText }],
          mentions: [],
          replyTo: null,
          clientId: sysMsgId,
          createdAt: nowTs,
          editedAt: null,
          deletedAt: null,
          aiHandled: true,
        };
        batch.set(chatRef.collection('messages').doc(sysMsgId), sysMessage);
        batch.update(chatRef, {
          lastMessageAt: nowTs,
          lastPreview: {
            text: sysText,
            fromName: 'System',
            ai: false,
          },
        });
      }

      for (const memDoc of memoriesSnap.docs) {
        batch.delete(memDoc.ref);
        deletedMemoriesCount += 1;
      }

      if (chatAiSnap.exists || memoriesSnap.docs.length > 0) {
        await batch.commit();
      }
    }

    return {
      aiId,
      removedFromChatIds,
      deletedMemoriesCount,
    };
  },

  async getAiUsage({ uid, aiId, days, nowMs }) {
    const [aiSnap, pubSnap, userMeta] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      resolveUserPlanAndTz(uid),
    ]);
    if (!aiSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner can view AI usage.', 403);
    }

    const model = pubSnap.exists ? (pubSnap.data() as AiPublicDoc).model : '';
    const clampedDays = Math.max(
      1,
      Math.min(AI_USAGE_MAX_DAYS, Math.floor(days || AI_USAGE_DEFAULT_DAYS))
    );
    const range = buildUsageDayRangeInTz(clampedDays, nowMs, userMeta.tz);

    const snaps = await Promise.all(
      range.map(async (day) => {
        const canonicalSnap = await db.collection('ai_usage').doc(`${aiId}_${day.dateKey}`).get();
        if (canonicalSnap.exists) return canonicalSnap.data() as AiUsageDoc;
        const legacySnap = await db.collection('ai_usage').doc(`${aiId}_${day.isoDate}`).get();
        return legacySnap.exists ? (legacySnap.data() as AiUsageDoc) : null;
      })
    );

    const series: AiUsageDayBucket[] = [];
    let totalMessages = 0;
    let totalTokensIn = 0;
    let totalTokensOut = 0;
    let totalCost = 0;

    for (let i = 0; i < range.length; i++) {
      const day = range[i];
      const data = snaps[i];
      const messages = Math.max(0, Number(data?.messages ?? 0) || 0);
      const tokensIn = Math.max(0, Number(data?.tokensIn ?? 0) || 0);
      const tokensOut = Math.max(0, Number(data?.tokensOut ?? 0) || 0);
      const rawCost = Number(data?.costEstimate ?? 0) || 0;
      const costEstimate =
        rawCost > 0 ? rawCost : computeEstimatedCostUsd(model, tokensIn, tokensOut);

      series.push({
        date: day.isoDate,
        label: day.label,
        messages,
        tokensIn,
        tokensOut,
        costEstimate,
      });

      totalMessages += messages;
      totalTokensIn += tokensIn;
      totalTokensOut += tokensOut;
      totalCost += costEstimate;
    }

    return {
      aiId,
      days: clampedDays,
      series,
      totals: {
        messages: totalMessages,
        tokensIn: totalTokensIn,
        tokensOut: totalTokensOut,
        costEstimate: Number(totalCost.toFixed(6)),
      },
      costIsEstimate: true,
    };
  },

  async listPersonalities({ uid }) {
    const [aisSnap, privateSnap, customSnap] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).get(),
      db.collection('ai_private').where('ownerId', '==', uid).get(),
      db.collection('personalities').where('ownerId', '==', uid).get(),
    ]);

    const activeIds = new Set(
      aisSnap.docs
        .filter((d) => (d.data() as AiDoc).status === 'active')
        .map((d) => d.id)
    );

    const usageCounts = new Map<string, number>();
    for (const d of privateSnap.docs) {
      if (!activeIds.has(d.id)) continue;
      const data = d.data() as AiPrivateDoc;
      if (data.personalityId) {
        usageCounts.set(data.personalityId, (usageCounts.get(data.personalityId) ?? 0) + 1);
      }
    }

    const builtins: PersonalityItem[] = BUILTIN_PERSONALITIES.map((b) => ({
      id: b.id,
      name: b.name,
      desc: b.desc,
      instructions: b.instructions,
      builtin: true,
      usedByCount: usageCounts.get(b.id) ?? 0,
      createdAt: null,
    }));

    const customs: PersonalityItem[] = customSnap.docs
      .map((d) => {
        const data = d.data() as PersonalityDoc;
        const rawCreatedAt = data.createdAt as unknown as { toDate?: () => Date } | null | undefined;
        const createdAt =
          rawCreatedAt && typeof rawCreatedAt.toDate === 'function'
            ? rawCreatedAt.toDate().toISOString()
            : null;
        return {
          id: d.id,
          name: data.name,
          desc: data.desc || '',
          instructions: data.instructions,
          builtin: false,
          usedByCount: usageCounts.get(d.id) ?? 0,
          createdAt,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      personalities: [...builtins, ...customs],
    };
  },

  async createPersonality({ uid, name, desc, instructions, nowMs }) {
    const id = makeEntityId('pers');
    const nowTs = Timestamp.fromMillis(nowMs);
    const docData: PersonalityDoc = {
      ownerId: uid,
      name,
      desc,
      instructions,
      createdAt: nowTs,
    };
    await db.collection('personalities').doc(id).set(docData);
    return {
      id,
      name,
      desc,
      instructions,
      builtin: false,
      usedByCount: 0,
      createdAt: new Date(nowMs).toISOString(),
    };
  },

  async updatePersonality({ uid, personalityId, patch }) {
    if (BUILTIN_PERSONALITY_MAP.has(personalityId)) {
      throw new AppError('builtin_readonly', 'Built-in personalities cannot be edited.', 403);
    }
    const ref = db.collection('personalities').doc(personalityId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Personality not found.', 404);
    }
    const existing = snap.data() as PersonalityDoc;
    if (existing.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may edit this personality.', 403);
    }

    const updated: PersonalityDoc = {
      ...existing,
      name: patch.name ?? existing.name,
      desc: patch.desc ?? existing.desc,
      instructions: patch.instructions ?? existing.instructions,
    };
    await ref.set(updated);

    // Count active AI usage
    const [aisSnap, privateSnap] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).get(),
      db.collection('ai_private').where('ownerId', '==', uid).get(),
    ]);
    const activeIds = new Set(
      aisSnap.docs.filter((d) => (d.data() as AiDoc).status === 'active').map((d) => d.id)
    );
    const usedByCount = privateSnap.docs.filter(
      (d) => activeIds.has(d.id) && (d.data() as AiPrivateDoc).personalityId === personalityId
    ).length;

    return {
      id: personalityId,
      name: updated.name,
      desc: updated.desc,
      instructions: updated.instructions,
      builtin: false,
      usedByCount,
    };
  },

  async deletePersonality({ uid, personalityId }) {
    if (BUILTIN_PERSONALITY_MAP.has(personalityId)) {
      throw new AppError('builtin_readonly', 'Built-in personalities cannot be deleted.', 403);
    }
    const ref = db.collection('personalities').doc(personalityId);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Personality not found.', 404);
    }
    const existing = snap.data() as PersonalityDoc;
    if (existing.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may delete this personality.', 403);
    }

    // Refuse with 'personality_in_use' while any active AI uses it
    const [aisSnap, privateSnap] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).get(),
      db.collection('ai_private').where('ownerId', '==', uid).get(),
    ]);
    const activeIds = new Set(
      aisSnap.docs.filter((d) => (d.data() as AiDoc).status === 'active').map((d) => d.id)
    );
    const inUse = privateSnap.docs.some(
      (d) => activeIds.has(d.id) && (d.data() as AiPrivateDoc).personalityId === personalityId
    );
    if (inUse) {
      throw new AppError(
        'personality_in_use',
        'Switch any AI using this personality before deleting it.',
        409
      );
    }

    await ref.delete();
    return { personalityId };
  },

  async getPlanStatus({ uid, nowMs }) {
    const [{ plan, tz }, aisSnap] = await Promise.all([
      resolveUserPlanAndTz(uid),
      db.collection('ais').where('ownerId', '==', uid).get(),
    ]);
    const limits = getPlanLimits(plan);
    const activeAiIds = aisSnap.docs
      .filter((d) => (d.data() as AiDoc).status === 'active')
      .map((d) => d.id);

    const usages = await Promise.all(
      activeAiIds.map((aiId) => readDailyAiUsageWithFallback(aiId, nowMs, tz))
    );

    let messagesToday = 0;
    let costEstimateToday = 0;
    for (const d of usages) {
      if (!d) continue;
      messagesToday += Math.max(0, Number(d.messages ?? 0) || 0);
      costEstimateToday += Number(d.costEstimate ?? 0) || 0;
    }

    return {
      plan,
      limits,
      usage: {
        aisUsed: activeAiIds.length,
        aisLimit: limits.ais,
        messagesToday,
        messagesLimit: limits.messagesPerDay,
        costEstimateToday: Number(costEstimateToday.toFixed(6)),
        costIsEstimate: true,
      },
    };
  },

  async adminSetPlan({ actorUid, targetUid, plan, nowMs }) {
    const userRef = db.collection('users').doc(targetUid);
    const auditId = makeEntityId('aud');
    const nowTs = Timestamp.fromMillis(nowMs);

    const previousPlan = await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) {
        throw new AppError('not_found', 'Target user was not found.', 404);
      }
      const existing = snap.data() as Partial<UserDoc>;
      const prev: UserPlan =
        existing.plan === 'plus' || existing.plan === 'team' ? existing.plan : 'free';

      tx.update(userRef, { plan });
      const auditDoc: AuditDoc = {
        uid: actorUid,
        action: 'admin_plan_change',
        targetPath: `users/${targetUid}`,
        meta: {
          targetUid,
          fromPlan: prev,
          toPlan: plan,
        },
        createdAt: nowTs,
      };
      tx.set(db.collection('audit').doc(auditId), auditDoc);
      return prev;
    });

    return {
      uid: targetUid,
      plan,
      previousPlan,
      auditId,
    };
  },

  async updateAiLimits({ uid, aiId, body, nowMs }) {
    const [aiSnap, pubSnap, privSnap, userMeta, personalityNames] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
      resolveUserPlanAndTz(uid),
      resolvePersonalityNameMap(uid),
    ]);

    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may change this AI’s limits.', 403);
    }
    if (aiDoc.status === 'deleted') {
      throw new AppError('not_found', 'AI profile has been deleted.', 404);
    }

    const validated = validateUpdateAiLimitsInput(body, userMeta.plan);
    const aiPublic = pubSnap.data() as AiPublicDoc;
    const currentPriv = privSnap.data() as AiPrivateDoc;
    const todayUsage = await readDailyAiUsageWithFallback(aiId, nowMs, userMeta.tz);
    const usedToday = Math.max(0, Number(todayUsage?.messages ?? 0) || 0);
    const nextMidnightTs = Timestamp.fromMillis(nextMidnightInTzMs(nowMs, userMeta.tz));

    const nextStatus =
      currentPriv.status === 'error'
        ? 'error'
        : usedToday >= validated.dailyLimit
          ? 'limit'
          : 'ok';

    const updatedPriv: AiPrivateDoc = {
      ...currentPriv,
      dailyLimit: validated.dailyLimit,
      warnAtPercent: validated.warnAtPercent ?? currentPriv.warnAtPercent ?? WARN_AT_PERCENT,
      status: nextStatus,
      resetsAt: nextMidnightTs,
    };

    await db.collection('ai_private').doc(aiId).set(updatedPriv);

    return {
      ai: hydrateAiProfile({
        id: aiId,
        ownerId: uid,
        aiPublic,
        aiPrivate: updatedPriv,
        todayUsage,
        personalityName: personalityNames.get(updatedPriv.personalityId) || 'Custom',
        chatsCount: updatedPriv.privateChatId ? 1 : 0,
        nowMs,
        ownerTz: userMeta.tz,
      }),
    };
  },

  async getUsageSummary({ uid, nowMs }) {
    const userMeta = await resolveUserPlanAndTz(uid);
    const monthKey = formatMonthKeyInTz(nowMs, userMeta.tz);
    const statsDocRef = db
      .collection('users')
      .doc(uid)
      .collection('stats')
      .doc(`month_${monthKey}`);

    const cachedSnap = await statsDocRef.get();
    if (cachedSnap.exists) {
      const cached = cachedSnap.data() as UserMonthlyStatsDoc;
      if (isMonthlyStatsCacheFresh(cached, monthKey, nowMs)) {
        return {
          month: cached.month,
          tz: cached.tz || userMeta.tz,
          daysScanned: cached.daysScanned,
          cached: true,
          computedAt: new Date(cached.computedAtMs).toISOString(),
          ais: cached.ais,
          totals: cached.totals,
          costIsEstimate: true,
        };
      }
    }

    const [aisSnap, privSnap] = await Promise.all([
      db.collection('ais').where('ownerId', '==', uid).get(),
      db.collection('ai_private').where('ownerId', '==', uid).get(),
    ]);

    const activeAiIds = aisSnap.docs
      .filter((d) => (d.data() as AiDoc).status === 'active')
      .map((d) => d.id);
    const privById = new Map<string, AiPrivateDoc>();
    for (const d of privSnap.docs) {
      privById.set(d.id, d.data() as AiPrivateDoc);
    }

    const monthDateKeys = buildMonthDateKeysInTz(nowMs, userMeta.tz);
    const aiSummaries: UsageSummaryAiItem[] = [];

    for (const aiId of activeAiIds) {
      const pubSnap = await db.collection('ai_public').doc(aiId).get();
      if (!pubSnap.exists) continue;
      const aiPub = pubSnap.data() as AiPublicDoc;
      const aiPriv = privById.get(aiId);
      const provider = inferProvider(aiPriv ?? {}, aiPub);

      // Compute from at most 31 daily documents per AI (using direct document reads by ID)
      const docRefs = monthDateKeys.map((dk) => db.collection('ai_usage').doc(`${aiId}_${dk}`));
      const snaps = docRefs.length > 0 ? await db.getAll(...docRefs) : [];

      let messages = 0;
      let tokensIn = 0;
      let tokensOut = 0;
      let costEstimate = 0;

      for (const s of snaps) {
        if (!s.exists) continue;
        const d = s.data() as AiUsageDoc;
        const m = Math.max(0, Number(d.messages ?? 0) || 0);
        const ti = Math.max(0, Number(d.tokensIn ?? 0) || 0);
        const to = Math.max(0, Number(d.tokensOut ?? 0) || 0);
        const rawCost = Number(d.costEstimate ?? 0) || 0;
        messages += m;
        tokensIn += ti;
        tokensOut += to;
        costEstimate += rawCost > 0 ? rawCost : computeEstimatedCostUsd(aiPub.model, ti, to);
      }

      aiSummaries.push({
        aiId,
        aiName: aiPub.name,
        provider,
        model: aiPub.model,
        messages,
        tokensIn,
        tokensOut,
        tokensTotal: tokensIn + tokensOut,
        costEstimate: Number(costEstimate.toFixed(6)),
        costIsEstimate: true,
      });
    }

    const totals = aiSummaries.reduce(
      (acc, item) => ({
        messages: acc.messages + item.messages,
        tokensIn: acc.tokensIn + item.tokensIn,
        tokensOut: acc.tokensOut + item.tokensOut,
        tokensTotal: acc.tokensTotal + item.tokensTotal,
        costEstimate: Number((acc.costEstimate + item.costEstimate).toFixed(6)),
      }),
      { messages: 0, tokensIn: 0, tokensOut: 0, tokensTotal: 0, costEstimate: 0 }
    );

    const statsDoc: UserMonthlyStatsDoc = {
      month: monthKey,
      tz: userMeta.tz,
      daysScanned: monthDateKeys.length,
      computedAtMs: nowMs,
      ais: aiSummaries,
      totals,
      costIsEstimate: true,
    };

    await statsDocRef.set(statsDoc);

    return {
      month: statsDoc.month,
      tz: statsDoc.tz,
      daysScanned: statsDoc.daysScanned,
      cached: false,
      computedAt: new Date(nowMs).toISOString(),
      ais: statsDoc.ais,
      totals: statsDoc.totals,
      costIsEstimate: true,
    };
  },

  async dismissNotice({ uid, noticeId, nowMs }) {
    const noticeRef = db.collection('notices').doc(uid).collection('items').doc(noticeId);
    const snap = await noticeRef.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Notice not found.', 404);
    }
    const readAtTs = Timestamp.fromMillis(nowMs);
    await noticeRef.update({ readAt: readAtTs });
    return {
      noticeId,
      readAt: new Date(nowMs).toISOString(),
    };
  },
};

export interface AiRouterDeps {
  store?: AiStore;
  authMiddleware?: express.RequestHandler;
  nowFn?: () => number;
  adminUids?: Set<string>;
  platformAiEnabled?: boolean;
}

export function createAiRouter(deps: AiRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreAiStore;
  const authMw = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const platformAiEnabled = deps.platformAiEnabled ?? PLATFORM_AI_ENABLED;
  const getAdmins = () => deps.adminUids ?? getAdminUids(process.env.ADMIN_UIDS);

  const router = express.Router();

  // List owner's active AIs + key metadata
  router.get('/ais', authMw, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await store.listOwnerAis({ uid: req.user!.uid, nowMs: nowFn() });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  // Create AI + ai_public + ai_private + private kind='ai' chat
  router.post('/ais', authMw, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = createAiSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const code =
          issue?.path?.[0] === 'model' ? 'invalid_model' : 'validation_error';
        throw new AppError(code, issue?.message || 'Invalid AI configuration.', 400);
      }

      const data = await store.createAi({
        uid: req.user!.uid,
        name: parsed.data.name,
        role: parsed.data.role,
        about: parsed.data.about,
        provider: parsed.data.provider,
        model: parsed.data.model,
        keyId: parsed.data.keyId ?? null,
        personalityId: parsed.data.personalityId,
        dailyLimit: parsed.data.dailyLimit,
        memoryDefault: parsed.data.memoryDefault,
        defaultTrigger: parsed.data.defaultTrigger,
        whoCanAsk: parsed.data.whoCanAsk,
        nowMs: nowFn(),
        platformAiEnabled,
      });

      res.status(201).json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  // Update AI (owner only)
  router.post(
    '/ais/:id/update',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = String(req.params.id || '');
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }
        const parsed = updateAiSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid AI update.',
            400
          );
        }

        const data = await store.updateAi({
          uid: req.user!.uid,
          aiId,
          patch: parsed.data,
          nowMs: nowFn(),
          platformAiEnabled,
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Delete AI (owner only; removes from chats with system msg & deletes memories; keeps old message aiId)
  router.post(
    '/ais/:id/delete',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = String(req.params.id || '');
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }

        const data = await store.deleteAi({
          uid: req.user!.uid,
          aiId,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Get daily usage series for 'Messages this week'
  router.get(
    '/ais/:id/usage',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = String(req.params.id || '');
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }
        const rawDays = Number(req.query.days ?? AI_USAGE_DEFAULT_DAYS);
        const days = Number.isFinite(rawDays)
          ? Math.max(1, Math.min(AI_USAGE_MAX_DAYS, Math.floor(rawDays)))
          : AI_USAGE_DEFAULT_DAYS;

        const data = await store.getAiUsage({
          uid: req.user!.uid,
          aiId,
          days,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // List built-in + custom personalities with 'Used by N AIs' counts
  router.get(
    '/personalities',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const data = await store.listPersonalities({ uid: req.user!.uid });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Create custom personality
  router.post(
    '/personalities',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = createPersonalitySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid personality.',
            400
          );
        }
        const personality = await store.createPersonality({
          uid: req.user!.uid,
          name: parsed.data.name,
          desc: parsed.data.desc,
          instructions: parsed.data.instructions,
          nowMs: nowFn(),
        });
        res.status(201).json({ ok: true, data: { personality } });
      } catch (err) {
        next(err);
      }
    }
  );

  const handlePersonalityUpdate = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const parsed = updatePersonalitySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid personality update.',
          400
        );
      }
      const personalityId = String(req.params.id || parsed.data.id || '');
      if (!isValidEntityId(personalityId)) {
        throw new AppError('validation_error', 'Personality id is required.', 400);
      }

      const personality = await store.updatePersonality({
        uid: req.user!.uid,
        personalityId,
        patch: {
          name: parsed.data.name,
          desc: parsed.data.desc,
          instructions: parsed.data.instructions,
        },
      });
      res.json({ ok: true, data: { personality } });
    } catch (err) {
      next(err);
    }
  };

  router.post('/personalities/update', authMw, handlePersonalityUpdate);
  router.post('/personalities/:id/update', authMw, handlePersonalityUpdate);

  const handlePersonalityDelete = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    try {
      const parsed = deletePersonalitySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid delete request.',
          400
        );
      }
      const personalityId = String(req.params.id || parsed.data.id || '');
      if (!isValidEntityId(personalityId)) {
        throw new AppError('validation_error', 'Personality id is required.', 400);
      }

      const data = await store.deletePersonality({
        uid: req.user!.uid,
        personalityId,
      });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  };

  router.post('/personalities/delete', authMw, handlePersonalityDelete);
  router.post('/personalities/:id/delete', authMw, handlePersonalityDelete);

  // Plan status & usage
  router.get('/plan', authMw, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await store.getPlanStatus({ uid: req.user!.uid, nowMs: nowFn() });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  // Admin-only plan change + audit log
  router.post(
    '/admin/plan',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const admins = getAdmins();
        if (!admins.has(req.user!.uid)) {
          throw new AppError('forbidden', 'Admin privileges required.', 403);
        }
        const parsed = adminPlanSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid admin plan change.',
            400
          );
        }

        const data = await store.adminSetPlan({
          actorUid: req.user!.uid,
          targetUid: parsed.data.uid,
          plan: parsed.data.plan,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Task 17: Update an AI's dailyLimit and warnAtPercent (owner only, capped by plan)
  router.post(
    '/ais/:id/limits',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = String(req.params.id || '');
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }
        if (!store.updateAiLimits) {
          throw new AppError('not_implemented', 'AI limits endpoint is unavailable.', 501);
        }
        const data = await store.updateAiLimits({
          uid: req.user!.uid,
          aiId,
          body: req.body,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Task 17: Monthly usage summary ('Spend this month'), cached for 10 minutes
  router.get(
    '/usage/summary',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        if (!store.getUsageSummary) {
          throw new AppError('not_implemented', 'Usage summary endpoint is unavailable.', 501);
        }
        const data = await store.getUsageSummary({
          uid: req.user!.uid,
          nowMs: nowFn(),
        });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Task 17: Dismiss an owner-only notice (marks readAt on notices/{uid}/items/{id})
  router.post(
    '/notices/:id/dismiss',
    authMw,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const noticeId = String(req.params.id || '');
        if (!isValidEntityId(noticeId)) {
          throw new AppError('validation_error', 'Invalid notice id.', 400);
        }
        if (!store.dismissNotice) {
          throw new AppError('not_implemented', 'Dismiss notice endpoint is unavailable.', 501);
        }
        const data = await store.dismissNotice({
          uid: req.user!.uid,
          noticeId,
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
