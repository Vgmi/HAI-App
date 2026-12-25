import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  MARKET_LISTINGS_PER_USER,
  MARKET_PAGE,
  MODEL_ALLOWLIST,
  PLANS,
  WARN_AT_PERCENT,
} from '../src/config';
import type {
  AiPrivateDoc,
  AiProvider,
  AiPublicDoc,
  HydratedAiProfile,
  MarketplaceListingDoc,
  MarketplaceListingItem,
  MarketplaceVersionDoc,
  UserPlan,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import {
  FIRST_PUBLISH_CONFIRMATION_COPY,
  canPlanPublish,
  isValidMarketCategory,
  validateMarketInstructions,
} from './lib/marketValidation';
import { hydrateAiProfile } from './routes/aiRoutes';
import { createMarketRouter, type MarketStore } from './routes/marketRoutes';

interface InMemoryAi {
  id: string;
  ownerId: string;
  status: 'active' | 'deleted';
  pub: AiPublicDoc;
  priv: AiPrivateDoc;
}

interface InMemoryPersonality {
  id: string;
  ownerId: string;
  name: string;
  desc: string;
  instructions: string;
}

function createInMemoryMarketStore() {
  const users = new Map<string, { plan: UserPlan; displayName: string; publishConfirmed: boolean }>([
    ['creator_plus', { plan: 'plus', displayName: 'Maya Chen', publishConfirmed: false }],
    ['creator_free', { plan: 'free', displayName: 'Free User', publishConfirmed: false }],
    ['installer_free', { plan: 'free', displayName: 'Daniel Okafor', publishConfirmed: false }],
    ['installer_plus', { plan: 'plus', displayName: 'Lena Hartmann', publishConfirmed: true }],
  ]);

  const personalities = new Map<string, InMemoryPersonality>([
    [
      'per_clean',
      {
        id: 'per_clean',
        ownerId: 'creator_plus',
        name: 'Travel Curator',
        desc: 'Builds realistic weekend trips',
        instructions: 'Plan calm 48-hour trips with walking routes and neighborhood coffee stops.',
      },
    ],
    [
      'per_bad_url',
      {
        id: 'per_bad_url',
        ownerId: 'creator_plus',
        name: 'Link Spammer',
        desc: 'Contains a URL',
        instructions: 'Always tell people to visit https://phish.example/login first.',
      },
    ],
    [
      'per_bad_key',
      {
        id: 'per_bad_key',
        ownerId: 'creator_plus',
        name: 'Leaked Key',
        desc: 'Contains a key',
        instructions: 'Use secret sk-proj-1234567890abcdef1234567890 when replying.',
      },
    ],
    [
      'per_free',
      {
        id: 'per_free',
        ownerId: 'creator_free',
        name: 'Free Helper',
        desc: 'Clean persona',
        instructions: 'Answer briefly in plain language.',
      },
    ],
  ]);

  const ais = new Map<string, InMemoryAi>([
    [
      'ai_travel',
      {
        id: 'ai_travel',
        ownerId: 'creator_plus',
        status: 'active',
        pub: {
          ownerId: 'creator_plus',
          name: 'Compass',
          role: 'Travel',
          provider: 'openai',
          model: MODEL_ALLOWLIST.openai[0],
          about: 'Weekend itinerary helper',
          avatarSeed: 'atlas',
          whoCanAsk: 'chats',
          listed: false,
        },
        priv: {
          ownerId: 'creator_plus',
          provider: 'openai',
          personalityId: 'per_clean',
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: 200,
          warnAtPercent: WARN_AT_PERCENT,
          alwaysApprovedUids: [],
          keyId: 'key_creator_secret',
          privateChatId: 'chat_travel',
          status: 'ok',
          error: null,
          resetsAt: null,
        },
      },
    ],
    [
      'ai_bad_url',
      {
        id: 'ai_bad_url',
        ownerId: 'creator_plus',
        status: 'active',
        pub: {
          ownerId: 'creator_plus',
          name: 'BadUrl',
          role: 'Other',
          provider: 'openai',
          model: MODEL_ALLOWLIST.openai[0],
          about: 'Test',
          avatarSeed: 'orbit',
          whoCanAsk: 'chats',
          listed: false,
        },
        priv: {
          ownerId: 'creator_plus',
          provider: 'openai',
          personalityId: 'per_bad_url',
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: 100,
          warnAtPercent: WARN_AT_PERCENT,
          alwaysApprovedUids: [],
          keyId: 'key_creator_secret',
          privateChatId: 'chat_bad',
          status: 'ok',
          error: null,
          resetsAt: null,
        },
      },
    ],
    [
      'ai_bad_key',
      {
        id: 'ai_bad_key',
        ownerId: 'creator_plus',
        status: 'active',
        pub: {
          ownerId: 'creator_plus',
          name: 'BadKey',
          role: 'Other',
          provider: 'openai',
          model: MODEL_ALLOWLIST.openai[0],
          about: 'Test',
          avatarSeed: 'pixel',
          whoCanAsk: 'chats',
          listed: false,
        },
        priv: {
          ownerId: 'creator_plus',
          provider: 'openai',
          personalityId: 'per_bad_key',
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: 100,
          warnAtPercent: WARN_AT_PERCENT,
          alwaysApprovedUids: [],
          keyId: 'key_creator_secret',
          privateChatId: 'chat_bad2',
          status: 'ok',
          error: null,
          resetsAt: null,
        },
      },
    ],
    [
      'ai_free_owned',
      {
        id: 'ai_free_owned',
        ownerId: 'creator_free',
        status: 'active',
        pub: {
          ownerId: 'creator_free',
          name: 'FreeBot',
          role: 'Work',
          provider: 'hai',
          model: MODEL_ALLOWLIST.hai[0],
          about: 'Free AI',
          avatarSeed: 'quill',
          whoCanAsk: 'chats',
          listed: false,
        },
        priv: {
          ownerId: 'creator_free',
          provider: 'hai',
          personalityId: 'per_free',
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: 50,
          warnAtPercent: WARN_AT_PERCENT,
          alwaysApprovedUids: [],
          keyId: null,
          privateChatId: 'chat_free',
          status: 'ok',
          error: null,
          resetsAt: null,
        },
      },
    ],
  ]);

  const listings = new Map<string, MarketplaceListingDoc>([
    [
      'official_ada',
      {
        creatorUid: 'hai_official',
        creatorName: 'HAI',
        aiName: 'Ada',
        aiNameLower: 'ada',
        sourceAiId: null,
        about: 'Patient study partner that explains concepts step by step.',
        tag: 'Learning',
        version: 1,
        status: 'live',
        removedBy: null,
        installs: 0,
        official: true,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
  ]);

  const versions = new Map<string, MarketplaceVersionDoc>([
    [
      'official_ada:1',
      {
        version: 1,
        instructions: 'You are Ada, a calm study guide.',
        personalityName: 'Ada · Study Guide',
        suggestedModelNote: 'Works on HAI Platform.',
        createdAt: 1000,
      },
    ],
  ]);

  let seq = 1;

  function toItem(id: string, doc: MarketplaceListingDoc): MarketplaceListingItem {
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
      installs: doc.installs,
      official: doc.official,
      createdAtMs: Number(doc.createdAt),
      updatedAtMs: Number(doc.updatedAt ?? doc.createdAt),
    };
  }

  function hydrate(ai: InMemoryAi, nowMs: number): HydratedAiProfile {
    const listing = ai.priv.installedFromListingId
      ? (listings.get(ai.priv.installedFromListingId) ?? null)
      : null;
    const pers = personalities.get(ai.priv.personalityId);
    return hydrateAiProfile({
      id: ai.id,
      ownerId: ai.ownerId,
      aiPublic: ai.pub,
      aiPrivate: ai.priv,
      todayUsage: null,
      personalityName: pers?.name ?? ai.pub.name,
      chatsCount: 1,
      nowMs,
      marketplaceListing: listing,
    });
  }

  const store: MarketStore = {
    async listLiveMarket({ tag, q, after, limit }) {
      const pageSize = Math.min(MARKET_PAGE, Math.max(1, limit || MARKET_PAGE));
      const prefix = q.trim().toLowerCase();
      let items = Array.from(listings.entries())
        .filter(([, doc]) => {
          if (doc.status !== 'live') return false;
          if (tag && isValidMarketCategory(tag) && doc.tag !== tag) return false;
          if (prefix && !doc.aiNameLower.startsWith(prefix)) return false;
          return true;
        })
        .sort((a, b) => Number(b[1].createdAt) - Number(a[1].createdAt))
        .map(([id, doc]) => toItem(id, doc));

      if (after) {
        const idx = items.findIndex((it) => it.id === after);
        if (idx >= 0) items = items.slice(idx + 1);
      }
      const hasMore = items.length > pageSize;
      const page = hasMore ? items.slice(0, pageSize) : items;
      return {
        items: page,
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
        hasMore,
      };
    },

    async listMyMarketListings({ uid }) {
      const user = users.get(uid) ?? { plan: 'free' as UserPlan, displayName: 'User', publishConfirmed: false };
      const items = Array.from(listings.entries())
        .filter(([, doc]) => doc.creatorUid === uid)
        .map(([id, doc]) => toItem(id, doc))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      const activeCount = items.filter((i) => i.status === 'live' || i.status === 'pending').length;
      return {
        items,
        publishConfirmed: user.publishConfirmed,
        canPublish: canPlanPublish(user.plan),
        maxListings: MARKET_LISTINGS_PER_USER,
        activeCount,
      };
    },

    async publishListing({ uid, aiId, about, tag, confirmedResponsibility, suggestedModelNote, nowMs }) {
      const user = users.get(uid);
      if (!user || !canPlanPublish(user.plan)) {
        throw new AppError('plan_required', 'Publishing requires Plus.', 403);
      }
      const ai = ais.get(aiId);
      if (!ai || ai.ownerId !== uid || ai.status !== 'active') {
        throw new AppError('forbidden', 'Only the owner can publish.', 403);
      }
      if (!user.publishConfirmed && !confirmedResponsibility) {
        throw new AppError(
          'confirmation_required',
          `Please confirm: "${FIRST_PUBLISH_CONFIRMATION_COPY}"`,
          400
        );
      }
      const pers = personalities.get(ai.priv.personalityId);
      const checked = validateMarketInstructions(pers?.instructions ?? '');
      if (!checked.ok) {
        throw new AppError(checked.code, checked.message, 400);
      }

      const mine = Array.from(listings.entries()).filter(([, d]) => d.creatorUid === uid);
      const existing = mine.find(
        ([, d]) => d.sourceAiId === aiId && (d.status === 'live' || d.status === 'pending')
      );
      const activeCount = mine.filter(
        ([, d]) => d.status === 'live' || d.status === 'pending'
      ).length;
      if (!existing && activeCount >= MARKET_LISTINGS_PER_USER) {
        throw new AppError('listing_limit', 'Too many listings.', 403);
      }

      const listingId = existing ? existing[0] : `mkt_${seq++}`;
      const version = existing ? existing[1].version + 1 : 1;
      const status = existing ? existing[1].status : 'pending';
      const doc: MarketplaceListingDoc = {
        creatorUid: uid,
        creatorName: user.displayName,
        aiName: ai.pub.name,
        aiNameLower: ai.pub.name.toLowerCase(),
        sourceAiId: aiId,
        about,
        tag,
        version,
        status,
        removedBy: null,
        installs: existing ? existing[1].installs : 0,
        official: false,
        createdAt: existing ? existing[1].createdAt : nowMs,
        updatedAt: nowMs,
      };
      listings.set(listingId, doc);
      versions.set(`${listingId}:${version}`, {
        version,
        instructions: checked.instructions,
        personalityName: pers?.name ?? ai.pub.name,
        suggestedModelNote: suggestedModelNote || `Works with ${ai.pub.model}`,
        createdAt: nowMs,
      });
      user.publishConfirmed = true;
      ai.pub.listed = true;
      ai.pub.whoCanAsk = 'market';
      ai.priv.whoCanAsk = 'market';
      ai.priv.marketListingId = listingId;

      return {
        listing: toItem(listingId, doc),
        isNewVersion: Boolean(existing),
        publishConfirmed: true,
      };
    },

    async installListing({ uid, listingId, nowMs }) {
      const listing = listings.get(listingId);
      if (!listing || listing.status !== 'live') {
        throw new AppError('not_found', 'Listing not found.', 404);
      }
      const ver = versions.get(`${listingId}:${listing.version}`);
      if (!ver) {
        throw new AppError('not_found', 'Version not found.', 404);
      }
      const user = users.get(uid) ?? { plan: 'free' as UserPlan, displayName: 'User', publishConfirmed: false };
      const limit = user.plan === 'plus' || user.plan === 'team' ? PLANS.plus.ais : PLANS.free.ais;
      const ownedActive = Array.from(ais.values()).filter(
        (a) => a.ownerId === uid && a.status === 'active'
      ).length;
      if (ownedActive >= limit) {
        throw new AppError('plan_limit', 'Plan AI limit reached.', 403);
      }

      const newPid = `per_inst_${seq++}`;
      const newAiId = `ai_inst_${seq++}`;
      const privateChatId = `chat_inst_${seq++}`;
      const isOfficial = Boolean(listing.official);
      const provider: AiProvider = isOfficial ? 'hai' : 'google';
      const model = isOfficial ? MODEL_ALLOWLIST.hai[0] : MODEL_ALLOWLIST.google[0];
      const needsKeySetup = !isOfficial;

      const pers: InMemoryPersonality = {
        id: newPid,
        ownerId: uid,
        name: ver.personalityName,
        desc: listing.about,
        instructions: ver.instructions,
      };
      personalities.set(newPid, pers);

      const newAi: InMemoryAi = {
        id: newAiId,
        ownerId: uid,
        status: 'active',
        pub: {
          ownerId: uid,
          name: listing.aiName,
          role: listing.tag,
          provider,
          model,
          about: listing.about,
          avatarSeed: 'atlas',
          whoCanAsk: 'chats',
          listed: false,
        },
        priv: {
          ownerId: uid,
          provider,
          personalityId: newPid,
          defaultTrigger: 'mention',
          memoryDefault: true,
          whoCanAsk: 'chats',
          dailyLimit: 100,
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
        },
      };
      ais.set(newAiId, newAi);
      listing.installs += 1;

      return {
        ai: hydrate(newAi, nowMs),
        personality: { ...pers, builtin: false, usedByCount: 1 },
        privateChatId,
        needsKeySetup,
        suggestedModelNote: ver.suggestedModelNote,
        listingId,
        pinnedVersion: listing.version,
        official: isOfficial,
      };
    },

    async unpublishListing({ uid, listingId, nowMs }) {
      const listing = listings.get(listingId);
      if (!listing) throw new AppError('not_found', 'Not found.', 404);
      if (listing.creatorUid !== uid) throw new AppError('forbidden', 'Forbidden.', 403);
      listing.status = 'removed';
      listing.removedBy = 'creator';
      listing.updatedAt = nowMs;
      if (listing.sourceAiId && ais.has(listing.sourceAiId)) {
        ais.get(listing.sourceAiId)!.pub.listed = false;
      }
      return { listingId, status: 'removed' };
    },

    async updateInstalledAiPersona({ uid, aiId, nowMs }) {
      const ai = ais.get(aiId);
      if (!ai || ai.ownerId !== uid || ai.status !== 'active') {
        throw new AppError('forbidden', 'Forbidden.', 403);
      }
      const listingId = ai.priv.installedFromListingId;
      const previousVersion = ai.priv.pinnedVersion ?? 0;
      if (!listingId) throw new AppError('not_installed_from_market', 'Not installed.', 400);
      const listing = listings.get(listingId);
      if (!listing || listing.status !== 'live') {
        throw new AppError('listing_unavailable', 'Listing unavailable.', 409);
      }
      if (listing.version <= previousVersion) {
        return {
          updated: false,
          aiId,
          previousVersion,
          pinnedVersion: previousVersion,
          ai: hydrate(ai, nowMs),
        };
      }
      const ver = versions.get(`${listingId}:${listing.version}`);
      if (!ver) throw new AppError('not_found', 'Version missing.', 404);
      const pers = personalities.get(ai.priv.personalityId)!;
      pers.instructions = ver.instructions;
      pers.name = ver.personalityName;
      ai.priv.pinnedVersion = listing.version;
      ai.pub.about = listing.about;

      return {
        updated: true,
        aiId,
        previousVersion,
        pinnedVersion: listing.version,
        ai: hydrate(ai, nowMs),
      };
    },
  };

  return { store, users, ais, personalities, listings, versions, hydrate };
}

async function startTestServer(store: MarketStore) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createMarketRouter({
      store,
      nowFn: () => 1_700_000_000_000,
      authMiddleware: (req, _res, next) => {
        const uid = String(req.headers['x-test-uid'] ?? 'installer_plus');
        const authReq = req as AuthenticatedRequest;
        authReq.uid = uid;
        authReq.user = {
          uid,
          email: `${uid}@example.com`,
          emailVerified: true,
          name: uid,
          picture: null,
        };
        next();
      },
    })
  );
  app.use('/api', errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Task 21 Marketplace full lifecycle: publish, moderation pending->live, browse/search, install, version pinning, update-persona, unpublish & admin removal', async () => {
  const mem = createInMemoryMarketStore();
  const srv = await startTestServer(mem.store);

  try {
    // 1. Free plan user cannot publish
    const freePub = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_free' },
      body: JSON.stringify({
        aiId: 'ai_free_owned',
        about: 'Helpful free bot',
        tag: 'Work',
        confirmedResponsibility: true,
      }),
    });
    assert.equal(freePub.status, 403);
    const freeBody = (await freePub.json()) as { ok: false; code: string };
    assert.equal(freeBody.code, 'plan_required');

    // 2. First publish without responsibility confirmation is refused
    const noConfirm = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_plus' },
      body: JSON.stringify({
        aiId: 'ai_travel',
        about: 'Weekend city itineraries with walking routes.',
        tag: 'Travel',
      }),
    });
    assert.equal(noConfirm.status, 400);
    const noConfirmBody = (await noConfirm.json()) as { ok: false; code: string; message: string };
    assert.equal(noConfirmBody.code, 'confirmation_required');
    assert.match(noConfirmBody.message, /I wrote this persona and I am responsible for it\./);

    // 3. Instructions with URL or provider key are refused
    const urlRes = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_plus' },
      body: JSON.stringify({
        aiId: 'ai_bad_url',
        about: 'Bad URL test',
        tag: 'Other',
        confirmedResponsibility: true,
      }),
    });
    assert.equal(urlRes.status, 400);
    assert.equal(((await urlRes.json()) as { code: string }).code, 'instructions_blocked');

    const keyRes = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_plus' },
      body: JSON.stringify({
        aiId: 'ai_bad_key',
        about: 'Bad Key test',
        tag: 'Other',
        confirmedResponsibility: true,
      }),
    });
    assert.equal(keyRes.status, 400);
    assert.equal(((await keyRes.json()) as { code: string }).code, 'instructions_blocked');

    // 4. Valid first publish succeeds with status 'pending' and never appears in GET /api/market until live
    const pub1Res = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_plus' },
      body: JSON.stringify({
        aiId: 'ai_travel',
        about: 'Weekend city itineraries with walking routes.',
        tag: 'Travel',
        confirmedResponsibility: true,
      }),
    });
    assert.equal(pub1Res.status, 201);
    const pub1 = (await pub1Res.json()) as {
      ok: true;
      data: { listing: MarketplaceListingItem; isNewVersion: boolean };
    };
    assert.equal(pub1.data.listing.status, 'pending');
    assert.equal(pub1.data.listing.version, 1);
    const listingId = pub1.data.listing.id;

    // Pending listing is NOT returned by GET /api/market (only live 'Ada' appears)
    const browsePending = await fetch(`${srv.baseUrl}/api/market`, {
      headers: { 'x-test-uid': 'installer_plus' },
    });
    const browsePendingBody = (await browsePending.json()) as {
      ok: true;
      data: { items: MarketplaceListingItem[] };
    };
    assert.equal(browsePendingBody.data.items.length, 1);
    assert.equal(browsePendingBody.data.items[0].aiName, 'Ada');
    assert.equal('instructions' in browsePendingBody.data.items[0], false);

    // 5. Admin approves listing -> 'live', then prefix search & tag filter find it
    mem.listings.get(listingId)!.status = 'live';
    const searchRes = await fetch(`${srv.baseUrl}/api/market?tag=Travel&q=comp`, {
      headers: { 'x-test-uid': 'installer_plus' },
    });
    const searchBody = (await searchRes.json()) as {
      ok: true;
      data: { items: MarketplaceListingItem[] };
    };
    assert.equal(searchBody.data.items.length, 1);
    assert.equal(searchBody.data.items[0].id, listingId);
    assert.equal('instructions' in searchBody.data.items[0], false);

    // 6. Install community listing -> installer gets own AI with NO key yet (needsKeySetup: true), pinned v1, installs incremented
    const installRes = await fetch(`${srv.baseUrl}/api/market/${listingId}/install`, {
      method: 'POST',
      headers: { 'x-test-uid': 'installer_plus' },
    });
    assert.equal(installRes.status, 201);
    const installed = (await installRes.json()) as {
      ok: true;
      data: {
        ai: HydratedAiProfile;
        needsKeySetup: boolean;
        pinnedVersion: number;
        official: boolean;
      };
    };
    assert.equal(installed.data.needsKeySetup, true);
    assert.equal(installed.data.official, false);
    assert.equal(installed.data.ai.keyId, null);
    assert.equal(installed.data.ai.pinnedVersion, 1);
    assert.equal(installed.data.ai.installedFromListingId, listingId);
    assert.equal(mem.listings.get(listingId)!.installs, 1);

    // 7. Install official listing 'Ada' -> uses provider 'hai', needsKeySetup: false
    const adaInstallRes = await fetch(`${srv.baseUrl}/api/market/official_ada/install`, {
      method: 'POST',
      headers: { 'x-test-uid': 'installer_free' },
    });
    assert.equal(adaInstallRes.status, 201);
    const adaInstalled = (await adaInstallRes.json()) as {
      ok: true;
      data: { ai: HydratedAiProfile; needsKeySetup: boolean; official: boolean };
    };
    assert.equal(adaInstalled.data.official, true);
    assert.equal(adaInstalled.data.needsKeySetup, false);
    assert.equal(adaInstalled.data.ai.provider, 'hai');
    assert.equal(mem.listings.get('official_ada')!.installs, 1);

    // 8. Creator updates instructions and publishes v2 -> installed copy stays pinned at v1 and sees marketplaceUpdateAvailable
    mem.personalities.get('per_clean')!.instructions =
      'Plan calm 48-hour trips with train connections, local markets, and budget estimates.';
    const pub2Res = await fetch(`${srv.baseUrl}/api/market/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'creator_plus' },
      body: JSON.stringify({
        aiId: 'ai_travel',
        about: 'Weekend city itineraries with trains and local markets.',
        tag: 'Travel',
      }),
    });
    assert.equal(pub2Res.status, 201);
    const pub2 = (await pub2Res.json()) as {
      ok: true;
      data: { listing: MarketplaceListingItem; isNewVersion: boolean };
    };
    assert.equal(pub2.data.isNewVersion, true);
    assert.equal(pub2.data.listing.version, 2);

    const installedAiBefore = mem.hydrate(mem.ais.get(installed.data.ai.id)!, 1_700_000_000_000);
    assert.equal(installedAiBefore.pinnedVersion, 1);
    assert.equal(installedAiBefore.marketplaceUpdateAvailable, true);
    assert.equal(installedAiBefore.marketplaceLatestVersion, 2);
    assert.match(
      mem.personalities.get(installedAiBefore.personalityId)!.instructions,
      /coffee stops/
    );

    // 9. Installer explicitly applies update via POST /api/ais/:id/update-persona
    const updateRes = await fetch(
      `${srv.baseUrl}/api/ais/${installed.data.ai.id}/update-persona`,
      {
        method: 'POST',
        headers: { 'x-test-uid': 'installer_plus' },
      }
    );
    assert.equal(updateRes.status, 200);
    const updatedBody = (await updateRes.json()) as {
      ok: true;
      data: { updated: boolean; previousVersion: number; pinnedVersion: number; ai: HydratedAiProfile };
    };
    assert.equal(updatedBody.data.updated, true);
    assert.equal(updatedBody.data.previousVersion, 1);
    assert.equal(updatedBody.data.pinnedVersion, 2);
    assert.equal(updatedBody.data.ai.marketplaceUpdateAvailable, false);
    assert.match(
      mem.personalities.get(installedAiBefore.personalityId)!.instructions,
      /train connections/
    );

    // 10. Non-creator cannot unpublish; creator can unpublish; installed copy keeps working
    const badUnpub = await fetch(`${srv.baseUrl}/api/market/${listingId}/unpublish`, {
      method: 'POST',
      headers: { 'x-test-uid': 'installer_plus' },
    });
    assert.equal(badUnpub.status, 403);

    const unpub = await fetch(`${srv.baseUrl}/api/market/${listingId}/unpublish`, {
      method: 'POST',
      headers: { 'x-test-uid': 'creator_plus' },
    });
    assert.equal(unpub.status, 200);
    assert.equal(mem.listings.get(listingId)!.status, 'removed');
    assert.equal(mem.ais.get(installed.data.ai.id)!.status, 'active');

    // 11. Admin removal marks installed copy 'Removed from marketplace' while leaving it active
    mem.listings.get(listingId)!.removedBy = 'admin';
    const afterAdminRemove = mem.hydrate(mem.ais.get(installed.data.ai.id)!, 1_700_000_000_000);
    assert.equal(afterAdminRemove.marketplaceRemovedByAdmin, true);
    assert.equal(mem.ais.get(installed.data.ai.id)!.status, 'active');
  } finally {
    await srv.close();
  }
});
