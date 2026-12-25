import crypto from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  MARKET_LISTINGS_PER_USER,
  MARKET_PAGE,
  MODEL_ALLOWLIST,
  PLATFORM_AI_ENABLED,
  WARN_AT_PERCENT,
  type MarketCategory,
} from '../../src/config';
import type {
  AiDoc,
  AiPrivateDoc,
  AiProvider,
  AiPublicDoc,
  AuditDoc,
  ChatAiDoc,
  ChatDoc,
  ChatMemberDoc,
  FirestoreTimestamp,
  HydratedAiProfile,
  MarketInstallResponse,
  MarketListResponse,
  MarketMyListingsResponse,
  MarketPublishResponse,
  MarketUnpublishResponse,
  MarketplaceListingDoc,
  MarketplaceListingItem,
  MarketplaceVersionDoc,
  MessageDoc,
  PersonalityDoc,
  PersonalityItem,
  ProfileDoc,
  UpdateAiPersonaResponse,
  UserDoc,
  UserPlan,
} from '../../src/types';
import {
  BUILTIN_PERSONALITY_MAP,
  generateAvatarSeed,
  getPlanLimits,
} from '../lib/aiValidation';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import {
  FIRST_PUBLISH_CONFIRMATION_COPY,
  OFFICIAL_MARKET_STARTERS,
  canPlanPublish,
  isValidMarketCategory,
  marketPublishSchema,
  marketQuerySchema,
  validateMarketInstructions,
} from '../lib/marketValidation';
import { normalizeTimeZone } from '../lib/usageLimits';
import { hydrateAiProfile } from './aiRoutes';

function makeEntityId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function toMs(ts: FirestoreTimestamp | null | undefined): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof ts.toMillis === 'function') return ts.toMillis();
    if ('seconds' in ts && typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds ?? 0) / 1e6);
    }
  }
  return 0;
}

function toListingItem(id: string, doc: MarketplaceListingDoc): MarketplaceListingItem {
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
    installs: Math.max(0, Number(doc.installs ?? 0) || 0),
    official: Boolean(doc.official),
    createdAtMs: toMs(doc.createdAt),
    updatedAtMs: doc.updatedAt ? toMs(doc.updatedAt) : toMs(doc.createdAt),
  };
}

export interface MarketStore {
  listLiveMarket(params: {
    tag: string;
    q: string;
    after: string;
    limit: number;
  }): Promise<MarketListResponse>;

  listMyMarketListings(params: { uid: string }): Promise<MarketMyListingsResponse>;

  publishListing(params: {
    uid: string;
    aiId: string;
    about: string;
    tag: MarketCategory;
    confirmedResponsibility: boolean;
    suggestedModelNote?: string;
    nowMs: number;
  }): Promise<MarketPublishResponse>;

  installListing(params: {
    uid: string;
    listingId: string;
    nowMs: number;
  }): Promise<MarketInstallResponse>;

  unpublishListing(params: {
    uid: string;
    listingId: string;
    nowMs: number;
  }): Promise<MarketUnpublishResponse>;

  updateInstalledAiPersona(params: {
    uid: string;
    aiId: string;
    nowMs: number;
  }): Promise<UpdateAiPersonaResponse>;
}

let officialSeedPromise: Promise<void> | null = null;

/**
 * One-time idempotent check to seed official HAI starter listings (including Ada)
 * when the marketplace collection does not have them yet.
 * Runs at most once per server process (1 single-doc read if already seeded).
 */
async function ensureOfficialMarketStarters(): Promise<void> {
  if (!officialSeedPromise) {
    officialSeedPromise = (async () => {
      try {
        const probeRef = db.collection('marketplace').doc(OFFICIAL_MARKET_STARTERS[0].id);
        const probeSnap = await probeRef.get();
        if (probeSnap.exists) return;

        const batch = db.batch();
        const baseMs = Date.now() - OFFICIAL_MARKET_STARTERS.length * 1000;
        OFFICIAL_MARKET_STARTERS.forEach((starter, index) => {
          const ts = Timestamp.fromMillis(baseMs + index * 1000);
          const listingRef = db.collection('marketplace').doc(starter.id);
          const versionRef = db
            .collection('marketplace_private')
            .doc(starter.id)
            .collection('versions')
            .doc('1');

          const listingDoc: MarketplaceListingDoc = {
            creatorUid: 'hai_official',
            creatorName: 'HAI',
            aiName: starter.aiName,
            aiNameLower: starter.aiName.toLowerCase(),
            sourceAiId: null,
            about: starter.about,
            tag: starter.tag,
            version: 1,
            status: 'live',
            removedBy: null,
            installs: 0,
            official: true,
            createdAt: ts,
            updatedAt: ts,
          };

          const versionDoc: MarketplaceVersionDoc = {
            version: 1,
            instructions: starter.instructions,
            personalityName: starter.personalityName,
            suggestedModelNote: starter.suggestedModelNote,
            createdAt: ts,
          };

          batch.set(listingRef, listingDoc, { merge: true });
          batch.set(versionRef, versionDoc, { merge: true });
        });
        await batch.commit();
      } catch {
        // Allow retry if initial bootstrap hit a transient error
        officialSeedPromise = null;
      }
    })();
  }
  await officialSeedPromise;
}

async function getUserPlanTzAndConfirm(uid: string): Promise<{
  plan: UserPlan;
  tz: string;
  publishConfirmed: boolean;
}> {
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists) {
    return { plan: 'free', tz: 'UTC', publishConfirmed: false };
  }
  const data = snap.data() as Partial<UserDoc>;
  const plan: UserPlan = data.plan === 'plus' || data.plan === 'team' ? data.plan : 'free';
  return {
    plan,
    tz: normalizeTimeZone(data.tz),
    publishConfirmed: Boolean(data.marketPublishConfirmedAt),
  };
}

async function resolveCreatorDisplayName(uid: string): Promise<string> {
  const snap = await db.collection('profiles').doc(uid).get();
  if (!snap.exists) return 'HAI member';
  const prof = snap.data() as Partial<ProfileDoc>;
  return (prof.displayName || prof.username || 'HAI member').trim();
}

export const firestoreMarketStore: MarketStore = {
  async listLiveMarket({ tag, q, after, limit }) {
    await ensureOfficialMarketStarters();

    const pageSize = Math.min(MARKET_PAGE, Math.max(1, limit || MARKET_PAGE));
    const hasTag = tag.length > 0 && isValidMarketCategory(tag);
    const prefix = q.trim().toLowerCase();

    // Never count the whole collection. Fetch bounded pages only.
    let docs: Array<{ id: string; doc: MarketplaceListingDoc }> = [];
    let usedDirectPagination = false;

    try {
      if (!prefix) {
        let query: FirebaseFirestore.Query = db
          .collection('marketplace')
          .where('status', '==', 'live');
        if (hasTag) {
          query = query.where('tag', '==', tag);
        }
        query = query.orderBy('createdAt', 'desc');
        if (after) {
          const cursorSnap = await db.collection('marketplace').doc(after).get();
          if (cursorSnap.exists) {
            query = query.startAfter(cursorSnap);
          }
        }
        const snap = await query.limit(pageSize + 1).get();
        docs = snap.docs.map((d) => ({ id: d.id, doc: d.data() as MarketplaceListingDoc }));
        usedDirectPagination = true;
      } else {
        // Prefix match on lowercased aiNameLower
        const endPrefix = `${prefix}\uf8ff`;
        let query: FirebaseFirestore.Query = db
          .collection('marketplace')
          .where('status', '==', 'live')
          .where('aiNameLower', '>=', prefix)
          .where('aiNameLower', '<=', endPrefix)
          .orderBy('aiNameLower', 'asc');
        const snap = await query.limit(pageSize * 4).get();
        docs = snap.docs.map((d) => ({ id: d.id, doc: d.data() as MarketplaceListingDoc }));
      }
    } catch {
      // Composite-index-safe bounded fallback (never scans/counts whole collection)
      const fallbackSnap = await db
        .collection('marketplace')
        .where('status', '==', 'live')
        .limit(pageSize * 5)
        .get();
      docs = fallbackSnap.docs.map((d) => ({ id: d.id, doc: d.data() as MarketplaceListingDoc }));
    }

    if (!usedDirectPagination) {
      docs = docs.filter(({ doc }) => {
        if (doc.status !== 'live') return false;
        if (hasTag && doc.tag !== tag) return false;
        if (prefix && !(doc.aiNameLower || doc.aiName.toLowerCase()).startsWith(prefix)) {
          return false;
        }
        return true;
      });
      // Always newest first
      docs.sort((a, b) => {
        const diff = toMs(b.doc.createdAt) - toMs(a.doc.createdAt);
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });
      if (after) {
        const afterIdx = docs.findIndex((d) => d.id === after);
        if (afterIdx >= 0) {
          docs = docs.slice(afterIdx + 1);
        }
      }
    }

    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
    const items = pageDocs.map(({ id, doc }) => toListingItem(id, doc));
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].id : null;

    return {
      items,
      nextCursor,
      hasMore,
    };
  },

  async listMyMarketListings({ uid }) {
    const [userMeta, snap] = await Promise.all([
      getUserPlanTzAndConfirm(uid),
      db.collection('marketplace').where('creatorUid', '==', uid).limit(50).get(),
    ]);

    const items = snap.docs
      .map((d) => toListingItem(d.id, d.data() as MarketplaceListingDoc))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const activeCount = items.filter(
      (item) => item.status === 'live' || item.status === 'pending'
    ).length;

    return {
      items,
      publishConfirmed: userMeta.publishConfirmed,
      canPublish: canPlanPublish(userMeta.plan),
      maxListings: MARKET_LISTINGS_PER_USER,
      activeCount,
    };
  },

  async publishListing({
    uid,
    aiId,
    about,
    tag,
    confirmedResponsibility,
    suggestedModelNote,
    nowMs,
  }) {
    const [userMeta, creatorName, aiSnap, pubSnap, privSnap, existingListingsSnap] =
      await Promise.all([
        getUserPlanTzAndConfirm(uid),
        resolveCreatorDisplayName(uid),
        db.collection('ais').doc(aiId).get(),
        db.collection('ai_public').doc(aiId).get(),
        db.collection('ai_private').doc(aiId).get(),
        db.collection('marketplace').where('creatorUid', '==', uid).limit(50).get(),
      ]);

    if (!canPlanPublish(userMeta.plan)) {
      throw new AppError(
        'plan_required',
        'Publishing personas to the marketplace requires Plus.',
        403
      );
    }

    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid || aiDoc.status !== 'active') {
      throw new AppError('forbidden', 'Only the AI owner can publish this AI.', 403);
    }

    const aiPub = pubSnap.data() as AiPublicDoc;
    const aiPriv = privSnap.data() as AiPrivateDoc;

    // First publish requires explicit creator responsibility confirmation
    if (!userMeta.publishConfirmed && !confirmedResponsibility) {
      throw new AppError(
        'confirmation_required',
        `Please confirm: "${FIRST_PUBLISH_CONFIRMATION_COPY}"`,
        400
      );
    }

    // Copy persona instructions from the AI's personality at this moment
    let rawInstructions = '';
    let personalityName = aiPub.name;
    const builtin = BUILTIN_PERSONALITY_MAP.get(aiPriv.personalityId);
    if (builtin) {
      rawInstructions = builtin.instructions;
      personalityName = builtin.name;
    } else if (aiPriv.personalityId) {
      const pSnap = await db.collection('personalities').doc(aiPriv.personalityId).get();
      if (pSnap.exists) {
        const pData = pSnap.data() as PersonalityDoc;
        if (pData.ownerId === uid) {
          rawInstructions = pData.instructions;
          personalityName = pData.name;
        }
      }
    }

    const checked = validateMarketInstructions(rawInstructions);
    if (!checked.ok) {
      throw new AppError(checked.code, checked.message, 400);
    }

    const creatorListings = existingListingsSnap.docs.map((d) => ({
      id: d.id,
      doc: d.data() as MarketplaceListingDoc,
    }));

    const existingForAi = creatorListings.find(
      (entry) =>
        entry.doc.sourceAiId === aiId &&
        (entry.doc.status === 'live' || entry.doc.status === 'pending')
    );

    const activeOrPendingCount = creatorListings.filter(
      (entry) => entry.doc.status === 'live' || entry.doc.status === 'pending'
    ).length;

    if (!existingForAi && activeOrPendingCount >= MARKET_LISTINGS_PER_USER) {
      throw new AppError(
        'listing_limit',
        `You can have at most ${MARKET_LISTINGS_PER_USER} live or pending marketplace listings.`,
        403
      );
    }

    const now = Timestamp.fromMillis(nowMs);
    const isNewVersion = Boolean(existingForAi);
    const listingId = existingForAi ? existingForAi.id : makeEntityId('mkt');
    const nextVersion = existingForAi ? existingForAi.doc.version + 1 : 1;
    // Initial listings always start as 'pending' (admin sets 'live').
    // Publishing v(n+1) on an already-live listing increments version so installed copies see 'Update available'.
    const nextStatus = existingForAi ? existingForAi.doc.status : 'pending';

    const listingDoc: MarketplaceListingDoc = {
      creatorUid: uid,
      creatorName,
      aiName: aiPub.name,
      aiNameLower: aiPub.name.toLowerCase(),
      sourceAiId: aiId,
      about,
      tag,
      version: nextVersion,
      status: nextStatus,
      removedBy: null,
      installs: existingForAi ? Math.max(0, existingForAi.doc.installs || 0) : 0,
      official: existingForAi ? Boolean(existingForAi.doc.official) : false,
      createdAt: existingForAi ? existingForAi.doc.createdAt : now,
      updatedAt: now,
    };

    const versionDoc: MarketplaceVersionDoc = {
      version: nextVersion,
      instructions: checked.instructions,
      personalityName,
      suggestedModelNote: suggestedModelNote || `Works with ${aiPub.model}`,
      createdAt: now,
    };

    const batch = db.batch();
    batch.set(db.collection('marketplace').doc(listingId), listingDoc);
    batch.set(
      db
        .collection('marketplace_private')
        .doc(listingId)
        .collection('versions')
        .doc(String(nextVersion)),
      versionDoc
    );
    batch.update(db.collection('ai_public').doc(aiId), {
      listed: true,
      whoCanAsk: 'market',
    });
    batch.update(db.collection('ai_private').doc(aiId), {
      whoCanAsk: 'market',
      marketListingId: listingId,
    });

    if (!userMeta.publishConfirmed) {
      batch.set(
        db.collection('users').doc(uid),
        { marketPublishConfirmedAt: now },
        { merge: true }
      );
      batch.set(db.collection('consents').doc(makeEntityId('cns')), {
        uid,
        type: 'market_publish',
        chatId: null,
        aiId,
        grantedAt: now,
        revokedAt: null,
      });
    }

    const auditEntry: AuditDoc = {
      uid,
      action: isNewVersion ? 'market_publish_version' : 'market_publish',
      targetPath: `marketplace/${listingId}`,
      meta: { aiId, version: nextVersion, tag, status: nextStatus },
      createdAt: now,
    };
    batch.set(db.collection('audit').doc(makeEntityId('aud')), auditEntry);

    await batch.commit();

    return {
      listing: toListingItem(listingId, listingDoc),
      isNewVersion,
      publishConfirmed: true,
    };
  },

  async installListing({ uid, listingId, nowMs }) {
    const [listingSnap, userMeta, ownerAisSnap] = await Promise.all([
      db.collection('marketplace').doc(listingId).get(),
      getUserPlanTzAndConfirm(uid),
      db.collection('ais').where('ownerId', '==', uid).get(),
    ]);

    if (!listingSnap.exists) {
      throw new AppError('not_found', 'Marketplace listing not found.', 404);
    }
    const listing = listingSnap.data() as MarketplaceListingDoc;
    if (listing.status !== 'live') {
      throw new AppError('not_found', 'Marketplace listing is not available.', 404);
    }

    const versionSnap = await db
      .collection('marketplace_private')
      .doc(listingId)
      .collection('versions')
      .doc(String(listing.version))
      .get();
    if (!versionSnap.exists) {
      throw new AppError('not_found', 'Marketplace persona version not found.', 404);
    }
    const versionDoc = versionSnap.data() as MarketplaceVersionDoc;

    // Enforce PLANS[plan].ais cap
    const planLimits = getPlanLimits(userMeta.plan);
    const activeCount = ownerAisSnap.docs.filter(
      (d) => (d.data() as AiDoc).status === 'active'
    ).length;
    if (activeCount >= planLimits.ais) {
      throw new AppError(
        'plan_limit',
        `Your ${userMeta.plan} plan allows up to ${planLimits.ais} active AIs.`,
        403
      );
    }

    const now = Timestamp.fromMillis(nowMs);
    const isOfficial = Boolean(listing.official);
    const usePlatformHai = isOfficial && PLATFORM_AI_ENABLED;
    const provider: AiProvider = usePlatformHai ? 'hai' : 'google';
    const model = usePlatformHai ? MODEL_ALLOWLIST.hai[0] : MODEL_ALLOWLIST.google[0];
    const needsKeySetup = !usePlatformHai;

    const newAiId = makeEntityId('ai');
    const newPersonalityId = makeEntityId('per');
    const privateChatId = makeEntityId('chat');
    const avatarSeed = generateAvatarSeed();
    const dailyLimit = Math.min(100, planLimits.messagesPerDay);

    const personalityDoc: PersonalityDoc = {
      ownerId: uid,
      name: versionDoc.personalityName || `${listing.aiName} persona`,
      desc: listing.about.slice(0, 160),
      instructions: versionDoc.instructions,
      createdAt: now,
    };

    const aiDoc: AiDoc = {
      ownerId: uid,
      status: 'active',
      createdAt: now,
      version: 1,
    };

    const aiPublic: AiPublicDoc = {
      ownerId: uid,
      name: listing.aiName,
      role: listing.tag,
      provider,
      model,
      about: listing.about,
      avatarSeed,
      whoCanAsk: 'chats',
      listed: false,
    };

    const aiPrivate: AiPrivateDoc = {
      ownerId: uid,
      provider,
      personalityId: newPersonalityId,
      defaultTrigger: 'mention',
      memoryDefault: true,
      whoCanAsk: 'chats',
      dailyLimit,
      warnAtPercent: WARN_AT_PERCENT,
      alwaysApprovedUids: [],
      keyId: null,
      privateChatId,
      status: needsKeySetup ? 'error' : 'ok',
      error: needsKeySetup ? 'No key' : null,
      resetsAt: null,
      installedFromListingId: listingId,
      installedFromCreatorName: listing.creatorName,
      pinnedVersion: listing.version,
      marketplaceOfficial: isOfficial,
      marketListingId: null,
    };

    const privateChatDoc: ChatDoc = {
      kind: 'ai',
      title: listing.aiName,
      createdBy: uid,
      createdAt: now,
      lastMessageAt: now,
      lastPreview: {
        text: needsKeySetup
          ? `${listing.aiName} added from Marketplace. Pick a model and connect your own key to start chatting.`
          : `${listing.aiName} added from Marketplace. Say hello anytime.`,
        fromName: listing.aiName,
        ai: true,
      },
      memberUids: [uid],
      memberCount: 1,
      aiId: newAiId,
      rules: {
        aiMentionOnly: false,
        quietHours: { on: false, start: '23:00', end: '08:00' },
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

    const memberDoc: ChatMemberDoc = {
      role: 'owner',
      joinedAt: now,
      clearedAt: null,
      lastReadAt: now,
      muted: false,
      pinned: false,
      favourite: false,
      archived: false,
    };

    const chatAiDoc: ChatAiDoc = {
      aiId: newAiId,
      aiName: listing.aiName,
      ownerId: uid,
      addedBy: uid,
      status: 'active',
      consents: { [uid]: 'yes' },
      activeSince: now,
      requestedAt: now,
      expiresAt: null,
      declinedReason: null,
      removedAt: null,
      removedBy: null,
      triggerMode: 'always',
      keywords: [],
      schedule: null,
      approvalPolicy: 'nobody',
      approvedUids: [uid],
      memoryOn: true,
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

    const welcomeMsg: MessageDoc = {
      senderId: 'system',
      aiId: newAiId,
      kind: 'system',
      blocks: [
        {
          id: makeEntityId('blk'),
          type: 'text',
          text: needsKeySetup
            ? `${listing.aiName} (by ${listing.creatorName}) was installed with its v${listing.version} persona. Connect your own provider key to start chatting.`
            : `${listing.aiName} (by ${listing.creatorName}) is ready to chat.`,
        },
      ],
      replyTo: null,
      clientId: makeEntityId('cli'),
      createdAt: now,
      editedAt: null,
      deletedAt: null,
      aiHandled: true,
      mentions: [],
      ask: null,
    };

    const auditEntry: AuditDoc = {
      uid,
      action: 'market_install',
      targetPath: `marketplace/${listingId}`,
      meta: {
        aiId: newAiId,
        personalityId: newPersonalityId,
        pinnedVersion: listing.version,
        official: isOfficial,
      },
      createdAt: now,
    };

    // Single atomic batch: create personality, AI, private chat, and increment listing installs
    const batch = db.batch();
    batch.set(db.collection('personalities').doc(newPersonalityId), personalityDoc);
    batch.set(db.collection('ais').doc(newAiId), aiDoc);
    batch.set(db.collection('ai_public').doc(newAiId), aiPublic);
    batch.set(db.collection('ai_private').doc(newAiId), aiPrivate);
    batch.set(db.collection('chats').doc(privateChatId), privateChatDoc);
    batch.set(db.collection('chats').doc(privateChatId).collection('members').doc(uid), memberDoc);
    batch.set(db.collection('chats').doc(privateChatId).collection('ais').doc(newAiId), chatAiDoc);
    batch.set(
      db.collection('chats').doc(privateChatId).collection('messages').doc(makeEntityId('msg')),
      welcomeMsg
    );
    batch.update(db.collection('marketplace').doc(listingId), {
      installs: FieldValue.increment(1),
    });
    batch.set(db.collection('audit').doc(makeEntityId('aud')), auditEntry);

    await batch.commit();

    const hydratedAi: HydratedAiProfile = hydrateAiProfile({
      id: newAiId,
      ownerId: uid,
      aiPublic,
      aiPrivate,
      todayUsage: null,
      personalityName: personalityDoc.name,
      chatsCount: 1,
      nowMs,
      ownerTz: userMeta.tz,
      marketplaceListing: {
        ...listing,
        installs: (listing.installs || 0) + 1,
      },
    });

    const personalityItem: PersonalityItem = {
      id: newPersonalityId,
      name: personalityDoc.name,
      desc: personalityDoc.desc,
      instructions: personalityDoc.instructions,
      builtin: false,
      usedByCount: 1,
    };

    return {
      ai: hydratedAi,
      personality: personalityItem,
      privateChatId,
      needsKeySetup,
      suggestedModelNote: versionDoc.suggestedModelNote || '',
      listingId,
      pinnedVersion: listing.version,
      official: isOfficial,
    };
  },

  async unpublishListing({ uid, listingId, nowMs }) {
    const listingRef = db.collection('marketplace').doc(listingId);
    const snap = await listingRef.get();
    if (!snap.exists) {
      throw new AppError('not_found', 'Marketplace listing not found.', 404);
    }
    const listing = snap.data() as MarketplaceListingDoc;
    if (listing.creatorUid !== uid) {
      throw new AppError('forbidden', 'Only the creator can unpublish this listing.', 403);
    }

    const now = Timestamp.fromMillis(nowMs);
    const batch = db.batch();
    batch.update(listingRef, {
      status: 'removed',
      removedBy: 'creator',
      updatedAt: now,
    });

    if (listing.sourceAiId) {
      const pubRef = db.collection('ai_public').doc(listing.sourceAiId);
      const pubSnap = await pubRef.get();
      if (pubSnap.exists && (pubSnap.data() as AiPublicDoc).ownerId === uid) {
        batch.update(pubRef, { listed: false });
      }
    }

    const auditEntry: AuditDoc = {
      uid,
      action: 'market_unpublish',
      targetPath: `marketplace/${listingId}`,
      meta: { sourceAiId: listing.sourceAiId ?? null },
      createdAt: now,
    };
    batch.set(db.collection('audit').doc(makeEntityId('aud')), auditEntry);

    await batch.commit();

    return {
      listingId,
      status: 'removed',
    };
  },

  async updateInstalledAiPersona({ uid, aiId, nowMs }) {
    const [aiSnap, pubSnap, privSnap, userMeta] = await Promise.all([
      db.collection('ais').doc(aiId).get(),
      db.collection('ai_public').doc(aiId).get(),
      db.collection('ai_private').doc(aiId).get(),
      getUserPlanTzAndConfirm(uid),
    ]);

    if (!aiSnap.exists || !pubSnap.exists || !privSnap.exists) {
      throw new AppError('not_found', 'AI profile not found.', 404);
    }
    const aiDoc = aiSnap.data() as AiDoc;
    if (aiDoc.ownerId !== uid || aiDoc.status !== 'active') {
      throw new AppError('forbidden', 'Only the AI owner can update its persona.', 403);
    }

    const aiPub = pubSnap.data() as AiPublicDoc;
    const aiPriv = privSnap.data() as AiPrivateDoc;
    const listingId = aiPriv.installedFromListingId;
    const previousVersion = aiPriv.pinnedVersion ?? 0;

    if (!listingId) {
      throw new AppError(
        'not_installed_from_market',
        'This AI was not installed from the marketplace.',
        400
      );
    }

    const listingSnap = await db.collection('marketplace').doc(listingId).get();
    if (!listingSnap.exists) {
      throw new AppError('listing_unavailable', 'Marketplace listing is no longer available.', 409);
    }
    const listing = listingSnap.data() as MarketplaceListingDoc;
    if (listing.status !== 'live') {
      throw new AppError('listing_unavailable', 'Marketplace listing is no longer live.', 409);
    }

    if (listing.version <= previousVersion) {
      return {
        updated: false,
        aiId,
        previousVersion,
        pinnedVersion: previousVersion,
        ai: hydrateAiProfile({
          id: aiId,
          ownerId: uid,
          aiPublic: aiPub,
          aiPrivate: aiPriv,
          todayUsage: null,
          personalityName: aiPub.name,
          chatsCount: aiPriv.privateChatId ? 1 : 0,
          nowMs,
          ownerTz: userMeta.tz,
          marketplaceListing: listing,
        }),
      };
    }

    const versionSnap = await db
      .collection('marketplace_private')
      .doc(listingId)
      .collection('versions')
      .doc(String(listing.version))
      .get();
    if (!versionSnap.exists) {
      throw new AppError('not_found', 'Latest persona version not found.', 404);
    }
    const versionDoc = versionSnap.data() as MarketplaceVersionDoc;
    const now = Timestamp.fromMillis(nowMs);

    // Update installer's owned personality in place, or allocate a new one if pointing at a built-in
    let targetPersonalityId = aiPriv.personalityId;
    let createNewPersonality = true;
    if (targetPersonalityId && !BUILTIN_PERSONALITY_MAP.has(targetPersonalityId)) {
      const pSnap = await db.collection('personalities').doc(targetPersonalityId).get();
      if (pSnap.exists && (pSnap.data() as PersonalityDoc).ownerId === uid) {
        createNewPersonality = false;
      }
    }
    if (createNewPersonality) {
      targetPersonalityId = makeEntityId('per');
    }

    const nextPersonalityName = versionDoc.personalityName || `${listing.aiName} persona`;
    const nextAiPriv: AiPrivateDoc = {
      ...aiPriv,
      personalityId: targetPersonalityId,
      pinnedVersion: listing.version,
    };
    const nextAiPub: AiPublicDoc = {
      ...aiPub,
      about: listing.about,
    };

    const batch = db.batch();
    if (createNewPersonality) {
      const pDoc: PersonalityDoc = {
        ownerId: uid,
        name: nextPersonalityName,
        desc: listing.about.slice(0, 160),
        instructions: versionDoc.instructions,
        createdAt: now,
      };
      batch.set(db.collection('personalities').doc(targetPersonalityId), pDoc);
    } else {
      batch.update(db.collection('personalities').doc(targetPersonalityId), {
        name: nextPersonalityName,
        desc: listing.about.slice(0, 160),
        instructions: versionDoc.instructions,
      });
    }

    batch.set(db.collection('ai_private').doc(aiId), nextAiPriv);
    batch.set(db.collection('ai_public').doc(aiId), nextAiPub);
    batch.update(db.collection('ais').doc(aiId), {
      version: (aiDoc.version || 1) + 1,
    });

    const auditEntry: AuditDoc = {
      uid,
      action: 'market_update_persona',
      targetPath: `ais/${aiId}`,
      meta: {
        listingId,
        previousVersion,
        pinnedVersion: listing.version,
      },
      createdAt: now,
    };
    batch.set(db.collection('audit').doc(makeEntityId('aud')), auditEntry);

    await batch.commit();

    return {
      updated: true,
      aiId,
      previousVersion,
      pinnedVersion: listing.version,
      ai: hydrateAiProfile({
        id: aiId,
        ownerId: uid,
        aiPublic: nextAiPub,
        aiPrivate: nextAiPriv,
        todayUsage: null,
        personalityName: nextPersonalityName,
        chatsCount: aiPriv.privateChatId ? 1 : 0,
        nowMs,
        ownerTz: userMeta.tz,
        marketplaceListing: listing,
      }),
    };
  },
};

export interface MarketRouterDeps {
  store?: MarketStore;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
}

export function createMarketRouter(deps: MarketRouterDeps = {}): express.Router {
  const router = express.Router();
  const store = deps.store ?? firestoreMarketStore;
  const auth = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  // GET /api/market?tag=&q=&after=
  router.get('/market', auth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = marketQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid marketplace query.',
          400
        );
      }

      const { tag, q, after, limit } = parsed.data;
      if (tag && !isValidMarketCategory(tag)) {
        throw new AppError('validation_error', 'Unknown marketplace category.', 400);
      }
      if (after && !isValidEntityId(after)) {
        throw new AppError('validation_error', 'Invalid pagination cursor.', 400);
      }

      const data = await store.listLiveMarket({ tag, q, after, limit });
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/market/mine
  router.get(
    '/market/mine',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.user!.uid;
        const data = await store.listMyMarketListings({ uid });
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/market/publish {aiId, about, tag, confirmedResponsibility?, suggestedModelNote?}
  router.post(
    '/market/publish',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const parsed = marketPublishSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid marketplace publish payload.',
            400
          );
        }
        if (!isValidEntityId(parsed.data.aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }

        const data = await store.publishListing({
          uid: req.user!.uid,
          aiId: parsed.data.aiId,
          about: parsed.data.about,
          tag: parsed.data.tag,
          confirmedResponsibility: Boolean(parsed.data.confirmedResponsibility),
          suggestedModelNote: parsed.data.suggestedModelNote,
          nowMs: nowFn(),
        });

        res.status(201).json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/market/:id/install
  router.post(
    '/market/:id/install',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const listingId = String(req.params.id ?? '');
        if (!isValidEntityId(listingId)) {
          throw new AppError('validation_error', 'Invalid listing id.', 400);
        }

        const data = await store.installListing({
          uid: req.user!.uid,
          listingId,
          nowMs: nowFn(),
        });

        res.status(201).json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/market/:id/unpublish
  router.post(
    '/market/:id/unpublish',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const listingId = String(req.params.id ?? '');
        if (!isValidEntityId(listingId)) {
          throw new AppError('validation_error', 'Invalid listing id.', 400);
        }

        const data = await store.unpublishListing({
          uid: req.user!.uid,
          listingId,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/ais/:id/update-persona
  router.post(
    '/ais/:id/update-persona',
    auth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const aiId = String(req.params.id ?? '');
        if (!isValidEntityId(aiId)) {
          throw new AppError('validation_error', 'Invalid AI id.', 400);
        }

        const data = await store.updateInstalledAiPersona({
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

  return router;
}
