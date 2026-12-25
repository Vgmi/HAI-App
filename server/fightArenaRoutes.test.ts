import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  ARENA_LEADERBOARD_CACHE_MS,
  FIGHT_ROUND_MINUTES,
  FIGHT_ROUNDS,
  ONLINE_WINDOW_SECONDS,
} from '../src/config';
import type {
  AiPublicDoc,
  ArenaPracticeDoc,
  ChatAiDoc,
  ChatDoc,
  ChatFightDoc,
  ChatFightRoundDoc,
  ChatFightScoreDoc,
  ChatFightTallyDoc,
  FightVoteChoice,
  NoticeItemDoc,
  ProfileDoc,
  UserArenaStatsDoc,
} from '../src/types';
import { errorHandler } from './lib/errors';
import {
  computeFightRoundWinner,
  isFinalFightRound,
  isOwnerOfFightAi,
  isRoundExpired,
  shouldCloseFightRound,
} from './lib/fightLogic';
import type { CallModelInput, CallModelResult } from './lib/gateway';
import {
  closeExpiredFightsSweep,
  createFightArenaRouter,
  type FightArenaStore,
  type LoadedFightAiInfo,
} from './routes/fightArenaRoutes';

function createMemoryFightStore(nowRef: { now: number }) {
  const chats = new Map<string, ChatDoc>();
  const profiles = new Map<string, ProfileDoc>();
  const lastActive = new Map<string, number>();
  const chatAis = new Map<string, ChatAiDoc[]>();
  const aiInfos = new Map<string, LoadedFightAiInfo>();
  const aiPublics = new Map<string, AiPublicDoc>();
  const fights = new Map<string, Map<string, ChatFightDoc>>();
  const rounds = new Map<
    string,
    Map<
      number,
      {
        doc: ChatFightRoundDoc;
        tally: ChatFightTallyDoc;
        votes: Map<string, FightVoteChoice>;
      }
    >
  >();
  const fightScores = new Map<string, Map<string, ChatFightScoreDoc>>();
  const notices = new Map<string, Array<Omit<NoticeItemDoc, 'createdAt' | 'readAt'>>>();
  const practices = new Map<string, Map<string, ArenaPracticeDoc>>();
  const arenaCache = new Map<string, UserArenaStatsDoc>();
  let leaderboardQueryCount = 0;

  const fightKey = (chatId: string, fightId: string) => `${chatId}:${fightId}`;

  const toMs = (v: unknown): number => {
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: () => number }).toMillis === 'function') {
      return (v as { toMillis: () => number }).toMillis();
    }
    if (v && typeof v === 'object' && 'seconds' in v) {
      return Number((v as { seconds: number }).seconds) * 1000;
    }
    return 0;
  };

  const applyScore = (chatId: string, fight: ChatFightDoc, winner: 'a' | 'b' | 'draw') => {
    let map = fightScores.get(chatId);
    if (!map) {
      map = new Map();
      fightScores.set(chatId, map);
    }
    const prevA = map.get(fight.aiA) ?? { aiId: fight.aiA, wins: 0, rounds: 0, updatedAt: nowRef.now };
    const prevB = map.get(fight.aiB) ?? { aiId: fight.aiB, wins: 0, rounds: 0, updatedAt: nowRef.now };
    map.set(fight.aiA, {
      aiId: fight.aiA,
      wins: prevA.wins + (winner === 'a' ? 1 : 0),
      rounds: prevA.rounds + 1,
      updatedAt: nowRef.now,
    });
    map.set(fight.aiB, {
      aiId: fight.aiB,
      wins: prevB.wins + (winner === 'b' ? 1 : 0),
      rounds: prevB.rounds + 1,
      updatedAt: nowRef.now,
    });
  };

  const store: FightArenaStore = {
    async getChat(chatId) {
      return chats.get(chatId) ?? null;
    },
    async isBanned() {
      return false;
    },
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },
    async getUserLastActiveAtMs(uid) {
      return lastActive.get(uid) ?? null;
    },
    async listChatAis(chatId) {
      return chatAis.get(chatId) ?? [];
    },
    async getChatAi(chatId, aiId) {
      return (chatAis.get(chatId) ?? []).find((a) => a.aiId === aiId) ?? null;
    },
    async loadAiForFight(aiId) {
      return aiInfos.get(aiId) ?? null;
    },
    async consumeUserSendRateLimit() {
      return { ok: true as const };
    },
    async listChatFights(chatId) {
      const m = fights.get(chatId);
      if (!m) return [];
      return Array.from(m.entries())
        .map(([id, doc]) => ({ id, doc }))
        .sort((a, b) => toMs(b.doc.createdAt) - toMs(a.doc.createdAt));
    },
    async getFight(chatId, fightId) {
      return fights.get(chatId)?.get(fightId) ?? null;
    },
    async getFightRounds(chatId, fightId, callerUid) {
      const m = rounds.get(fightKey(chatId, fightId));
      if (!m) return [];
      return Array.from(m.entries())
        .map(([roundNumber, rec]) => ({
          roundNumber,
          doc: rec.doc,
          tally: rec.tally,
          userVote: rec.votes.get(callerUid) ?? null,
        }))
        .sort((a, b) => a.roundNumber - b.roundNumber);
    },
    async createFightAndRound({ chatId, fightId, fightDoc, roundNumber, roundDoc, tallyDoc }) {
      let m = fights.get(chatId);
      if (!m) {
        m = new Map();
        fights.set(chatId, m);
      }
      m.set(fightId, { ...fightDoc });
      const rm = new Map();
      rm.set(roundNumber, { doc: { ...roundDoc }, tally: { ...tallyDoc }, votes: new Map() });
      rounds.set(fightKey(chatId, fightId), rm);
    },
    async createNextRound({ chatId, fightId, roundNumber, roundDoc, tallyDoc, nowMs }) {
      const f = fights.get(chatId)?.get(fightId);
      if (f) {
        f.round = roundNumber;
        f.updatedAt = nowMs;
      }
      const rm = rounds.get(fightKey(chatId, fightId))!;
      rm.set(roundNumber, { doc: { ...roundDoc }, tally: { ...tallyDoc }, votes: new Map() });
    },
    async finalizeRoundResult({ chatId, fightId, roundNumber, roundPatch, fightStatus, nowMs }) {
      const rec = rounds.get(fightKey(chatId, fightId))?.get(roundNumber);
      if (rec) {
        rec.doc = { ...rec.doc, ...roundPatch };
      }
      const f = fights.get(chatId)?.get(fightId);
      if (f) {
        f.updatedAt = nowMs;
        if (fightStatus) f.status = fightStatus;
      }
    },
    async closeRoundIfExpired({ chatId, fightId, roundNumber, nowMs }) {
      const f = fights.get(chatId)?.get(fightId);
      const rec = rounds.get(fightKey(chatId, fightId))?.get(roundNumber);
      if (!f || !rec || rec.doc.status !== 'voting') return { closedNow: false };
      const shouldClose = shouldCloseFightRound({
        votedCount: rec.tally.voters.length,
        eligibleCount: rec.tally.eligibleCount,
        endsAtMs: toMs(rec.doc.endsAt),
        nowMs,
        satOutA: rec.doc.satOutA,
        satOutB: rec.doc.satOutB,
      });
      if (!shouldClose) return { closedNow: false };
      const winner = computeFightRoundWinner(rec.tally.a, rec.tally.b);
      rec.doc.status = 'closed';
      rec.doc.winner = winner;
      rec.doc.closedAt = nowMs;
      applyScore(chatId, f, winner);
      if (isFinalFightRound(roundNumber, f.rounds)) {
        f.status = 'done';
      }
      return { closedNow: true };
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
      const f = fights.get(chatId)?.get(fightId);
      const rec = rounds.get(fightKey(chatId, fightId))?.get(roundNumber);
      if (!f || !rec) {
        return { kind: 'error', code: 'not_found', message: 'Not found', status: 404 };
      }
      if (isOwnerOfFightAi(uid, f.aiAOwnerId, f.aiBOwnerId)) {
        return { kind: 'error', code: 'owner_cannot_vote', message: 'Your AI is in this round.', status: 403 };
      }
      if (rec.doc.status !== 'voting') {
        return { kind: 'error', code: 'round_closed', message: 'Round closed', status: 409 };
      }
      if (isRoundExpired(toMs(rec.doc.endsAt), nowMs)) {
        const winner = computeFightRoundWinner(rec.tally.a, rec.tally.b);
        rec.doc.status = 'closed';
        rec.doc.winner = winner;
        rec.doc.closedAt = nowMs;
        applyScore(chatId, f, winner);
        if (isFinalFightRound(roundNumber, f.rounds)) f.status = 'done';
        return { kind: 'error', code: 'round_closed', message: 'Round expired', status: 409 };
      }
      if (rec.votes.has(uid)) {
        return { kind: 'error', code: 'already_voted', message: 'Already voted', status: 409 };
      }
      rec.votes.set(uid, choice);
      rec.tally.voters = [...rec.tally.voters, uid];
      if (choice === 'a') rec.tally.a += 1;
      else rec.tally.b += 1;
      rec.tally.eligibleCount = eligibleUids.length;
      const closeNow = shouldCloseFightRound({
        votedCount: rec.tally.voters.length,
        eligibleCount: eligibleUids.length,
        endsAtMs: toMs(rec.doc.endsAt),
        nowMs,
        satOutA: rec.doc.satOutA,
        satOutB: rec.doc.satOutB,
      });
      let winner: 'a' | 'b' | 'draw' | null = null;
      if (closeNow) {
        winner = computeFightRoundWinner(rec.tally.a, rec.tally.b);
        rec.doc.status = 'closed';
        rec.doc.winner = winner;
        rec.doc.closedAt = nowMs;
        applyScore(chatId, f, winner);
        if (isFinalFightRound(roundNumber, f.rounds)) f.status = 'done';
      }
      return {
        kind: 'ok',
        tally: { a: rec.tally.a, b: rec.tally.b, total: rec.tally.a + rec.tally.b },
        closedNow: closeNow,
        winner,
      };
    },
    async getChatFightScores(chatId) {
      const m = fightScores.get(chatId);
      return m ? Array.from(m.values()) : [];
    },
    async writeOwnerNotice(ownerId, notice) {
      const arr = notices.get(ownerId) ?? [];
      arr.push(notice);
      notices.set(ownerId, arr);
    },
    async saveArenaPractice(uid, practiceId, doc) {
      let m = practices.get(uid);
      if (!m) {
        m = new Map();
        practices.set(uid, m);
      }
      m.set(practiceId, { ...doc });
    },
    async voteArenaPractice(uid, practiceId, choice, nowMs) {
      const rec = practices.get(uid)?.get(practiceId);
      if (!rec) return null;
      rec.winner = choice;
      rec.votedAt = nowMs;
      return { ...rec };
    },
    async listArenaPractices(uid) {
      const m = practices.get(uid);
      if (!m) return [];
      return Array.from(m.entries()).map(([id, doc]) => ({ id, doc }));
    },
    async getArenaLeaderboardCache(uid) {
      return arenaCache.get(uid) ?? null;
    },
    async saveArenaLeaderboardCache(uid, doc) {
      arenaCache.set(uid, { ...doc });
    },
    async listRecentUserChats(uid, limit) {
      leaderboardQueryCount += 1;
      return Array.from(chats.entries())
        .filter(([, c]) => c.memberUids.includes(uid))
        .slice(0, limit)
        .map(([id, doc]) => ({ id, doc }));
    },
    async getAiPublic(aiId) {
      return aiPublics.get(aiId) ?? null;
    },
    async listRecentChatsForTick(limit) {
      return Array.from(chats.keys()).slice(0, limit);
    },
  };

  return {
    store,
    chats,
    profiles,
    lastActive,
    chatAis,
    aiInfos,
    aiPublics,
    fights,
    rounds,
    fightScores,
    notices,
    practices,
    arenaCache,
    getLeaderboardQueryCount: () => leaderboardQueryCount,
  };
}

async function startTestServer(
  store: FightArenaStore,
  callModelFn: (input: CallModelInput) => Promise<CallModelResult>,
  nowRef: { now: number }
) {
  const app = express();
  app.use(express.json());
  const fakeAuth = (req: Request, _res: Response, next: NextFunction) => {
    const uid = String(req.headers['x-test-uid'] || 'u_voter1');
    (req as Request & { user?: { uid: string } }).user = { uid };
    next();
  };
  app.use(
    '/api',
    createFightArenaRouter({
      store,
      authMiddleware: fakeAuth,
      callModelFn,
      nowFn: () => nowRef.now,
    })
  );
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function reqJson(
    method: string,
    path: string,
    uid: string,
    body?: unknown
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-test-uid': uid,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  }

  return { server, reqJson };
}

function seedFixture(mem: ReturnType<typeof createMemoryFightStore>, now: number) {
  mem.profiles.set('u_ownerA', { displayName: 'Maya', username: 'maya', photoUrl: null, deleted: false });
  mem.profiles.set('u_ownerB', { displayName: 'Kai', username: 'kai', photoUrl: null, deleted: false });
  mem.profiles.set('u_voter1', { displayName: 'Lena', username: 'lena', photoUrl: null, deleted: false });
  mem.profiles.set('u_voter2', { displayName: 'Sam', username: 'sam', photoUrl: null, deleted: false });

  mem.lastActive.set('u_ownerA', now - 10_000);
  mem.lastActive.set('u_ownerB', now - 10_000);
  mem.lastActive.set('u_voter1', now - 10_000);
  mem.lastActive.set('u_voter2', now - 10_000);

  mem.chats.set('chat_grp', {
    kind: 'group',
    title: 'Weekend Crew',
    createdBy: 'u_ownerA',
    createdAt: now - 100_000,
    lastMessageAt: now - 5_000,
    lastPreview: { text: 'Hi', fromName: 'Maya', ai: false },
    memberUids: ['u_ownerA', 'u_ownerB', 'u_voter1', 'u_voter2'],
    memberCount: 4,
    aiId: null,
    rules: {
      aiMentionOnly: false,
      quietHours: { on: false, start: '23:00', end: '08:00' },
      allowFights: true,
      onlyAdminsAddAIs: false,
      aiPerHour: 20,
      instructions: '',
    },
    summaries: { on: false, time: '21:00', writerAiId: null, includeVotes: false },
  });

  mem.chatAis.set('chat_grp', [
    {
      aiId: 'ai_a',
      aiName: 'Sage',
      ownerId: 'u_ownerA',
      addedBy: 'u_ownerA',
      status: 'active',
      consents: {},
      triggerMode: 'mention',
      keywords: [],
      schedule: null,
      approvalPolicy: 'nobody',
      approvedUids: [],
      memoryOn: false,
      botMode: { on: false, startConversations: false, createTasks: false, reactVotes: false, replyUnaddressed: false, postsPerDay: 2 },
      mutedUids: [],
    },
    {
      aiId: 'ai_b',
      aiName: 'Orbit',
      ownerId: 'u_ownerB',
      addedBy: 'u_ownerB',
      status: 'active',
      consents: {},
      triggerMode: 'mention',
      keywords: [],
      schedule: null,
      approvalPolicy: 'nobody',
      approvedUids: [],
      memoryOn: false,
      botMode: { on: false, startConversations: false, createTasks: false, reactVotes: false, replyUnaddressed: false, postsPerDay: 2 },
      mutedUids: [],
    },
  ]);

  mem.aiInfos.set('ai_a', {
    aiId: 'ai_a',
    aiName: 'Sage',
    ownerId: 'u_ownerA',
    avatarSeed: 'dots',
    active: true,
    personalityInstructions: 'Be sharp.',
    canAnswerNow: true,
    unavailableCode: null,
  });
  mem.aiInfos.set('ai_b', {
    aiId: 'ai_b',
    aiName: 'Orbit',
    ownerId: 'u_ownerB',
    avatarSeed: 'rings',
    active: true,
    personalityInstructions: 'Be playful.',
    canAnswerNow: true,
    unavailableCode: null,
  });
  mem.aiInfos.set('ai_a2', {
    aiId: 'ai_a2',
    aiName: 'Atlas',
    ownerId: 'u_ownerA',
    avatarSeed: 'grid',
    active: true,
    personalityInstructions: 'Be concise.',
    canAnswerNow: true,
    unavailableCode: null,
  });

  mem.aiPublics.set('ai_a', {
    ownerId: 'u_ownerA',
    name: 'Sage',
    role: 'Planner',
    model: 'gemini-3.5-flash-lite',
    about: '',
    avatarSeed: 'dots',
    listed: false,
  });
  mem.aiPublics.set('ai_b', {
    ownerId: 'u_ownerB',
    name: 'Orbit',
    role: 'Editor',
    model: 'gemini-3.5-flash-lite',
    about: '',
    avatarSeed: 'rings',
    listed: false,
  });
  mem.aiPublics.set('ai_a2', {
    ownerId: 'u_ownerA',
    name: 'Atlas',
    role: 'Helper',
    model: 'gemini-3.5-flash-lite',
    about: '',
    avatarSeed: 'grid',
    listed: false,
  });
}

test('Full 3-round fight lifecycle: tally gating, owner vote block, auto-close, scores, and leaderboard cache', async () => {
  const nowRef = { now: 1_750_000_000_000 };
  const mem = createMemoryFightStore(nowRef);
  seedFixture(mem, nowRef.now);

  const modelCalls: CallModelInput[] = [];
  const mockCallModel = async (input: CallModelInput): Promise<CallModelResult> => {
    modelCalls.push(input);
    return {
      text: `Answer from ${input.aiId}: concise plain text response.`,
      tokensIn: 40,
      tokensOut: 25,
      costEstimate: 0.0001,
      costIsEstimate: true,
      provider: 'hai',
      model: 'gemini-3.5-flash-lite',
      aiName: input.aiId === 'ai_a' ? 'Sage' : 'Orbit',
      durationMs: 12,
    };
  };

  const { server, reqJson } = await startTestServer(mem.store, mockCallModel, nowRef);
  try {
    // 1. Start fight
    const startRes = await reqJson('POST', '/api/chats/chat_grp/fights', 'u_voter1', {
      aiA: 'ai_a',
      aiB: 'ai_b',
      question: 'Best weekend city trip under $300?',
    });
    assert.equal(startRes.status, 201);
    assert.equal(modelCalls.length, 2);
    assert.equal(modelCalls[0].purpose, 'fight');
    const fight = (startRes.json.data as { fight: { id: string; roundItems: Array<{ tally: unknown; canVote: boolean }> } }).fight;
    assert.ok(fight.id.startsWith('fgt_'));
    // Voter hasn't voted yet -> tally MUST be hidden (null)
    assert.equal(fight.roundItems[0].tally, null);
    assert.equal(fight.roundItems[0].canVote, true);

    // 2. Second live fight in same chat blocked (FIGHTS_ACTIVE_PER_CHAT = 1)
    const dupFight = await reqJson('POST', '/api/chats/chat_grp/fights', 'u_voter1', {
      aiA: 'ai_a',
      aiB: 'ai_b',
      question: 'Another question?',
    });
    assert.equal(dupFight.status, 409);
    assert.equal(dupFight.json.code, 'fight_already_live');

    // 3. AI owner cannot vote (u_ownerA owns ai_a)
    const ownerVote = await reqJson(
      'POST',
      `/api/chats/chat_grp/fights/${fight.id}/rounds/1/vote`,
      'u_ownerA',
      { choice: 'a' }
    );
    assert.equal(ownerVote.status, 403);
    assert.equal(ownerVote.json.code, 'owner_cannot_vote');

    // 4. First eligible voter votes 'a' -> gets tally back, round stays 'voting' (1 of 2 eligible voted)
    const vote1 = await reqJson(
      'POST',
      `/api/chats/chat_grp/fights/${fight.id}/rounds/1/vote`,
      'u_voter1',
      { choice: 'a' }
    );
    assert.equal(vote1.status, 200);
    const v1Data = vote1.json.data as { tally: { a: number; b: number; total: number }; round: { status: string } };
    assert.deepEqual(v1Data.tally, { a: 1, b: 0, total: 1 });
    assert.equal(v1Data.round.status, 'voting');

    // 5. Duplicate vote blocked (immutable)
    const dupVote = await reqJson(
      'POST',
      `/api/chats/chat_grp/fights/${fight.id}/rounds/1/vote`,
      'u_voter1',
      { choice: 'b' }
    );
    assert.equal(dupVote.status, 409);
    assert.equal(dupVote.json.code, 'already_voted');

    // 6. Second voter hasn't voted -> GET still hides tally from u_voter2
    const getBeforeVote2 = await reqJson('GET', `/api/chats/chat_grp/fights/${fight.id}`, 'u_voter2');
    assert.equal(
      (getBeforeVote2.json.data as { fight: { roundItems: Array<{ tally: unknown }> } }).fight.roundItems[0].tally,
      null
    );

    // 7. Second (final eligible) voter votes 'a' -> round closes automatically!
    const vote2 = await reqJson(
      'POST',
      `/api/chats/chat_grp/fights/${fight.id}/rounds/1/vote`,
      'u_voter2',
      { choice: 'a' }
    );
    assert.equal(vote2.status, 200);
    const v2Data = vote2.json.data as { round: { status: string; winner: string }; scoreboard: Array<{ aiId: string; wins: number; rounds: number }> };
    assert.equal(v2Data.round.status, 'closed');
    assert.equal(v2Data.round.winner, 'a');
    assert.equal(v2Data.scoreboard.find((s) => s.aiId === 'ai_a')?.wins, 1);
    assert.equal(v2Data.scoreboard.find((s) => s.aiId === 'ai_b')?.rounds, 1);

    // 8. Round 2 -> expires lazily via time advance on GET
    const r2 = await reqJson('POST', `/api/chats/chat_grp/fights/${fight.id}/next`, 'u_voter1', {
      question: 'Best rainy day movie?',
    });
    assert.equal(r2.status, 200);
    await reqJson('POST', `/api/chats/chat_grp/fights/${fight.id}/rounds/2/vote`, 'u_voter1', {
      choice: 'b',
    });
    // Advance past FIGHT_ROUND_MINUTES
    nowRef.now += FIGHT_ROUND_MINUTES * 60 * 1000 + 5_000;
    // Keep owners online for Round 3
    mem.lastActive.set('u_ownerA', nowRef.now - 5_000);
    mem.lastActive.set('u_ownerB', nowRef.now - 5_000);

    const getExpired = await reqJson('GET', `/api/chats/chat_grp/fights/${fight.id}`, 'u_voter2');
    const r2Item = (getExpired.json.data as { fight: { roundItems: Array<{ status: string; winner: string }> } }).fight.roundItems[1];
    assert.equal(r2Item.status, 'closed');
    assert.equal(r2Item.winner, 'b');

    // 9. Round 3 -> closes via votes -> fight status becomes 'done'
    const r3 = await reqJson('POST', `/api/chats/chat_grp/fights/${fight.id}/next`, 'u_voter1', {
      question: 'Quick 15-minute dinner idea?',
    });
    assert.equal(r3.status, 200);
    await reqJson('POST', `/api/chats/chat_grp/fights/${fight.id}/rounds/3/vote`, 'u_voter1', { choice: 'a' });
    const finalVote = await reqJson('POST', `/api/chats/chat_grp/fights/${fight.id}/rounds/3/vote`, 'u_voter2', { choice: 'a' });
    const finalFight = (finalVote.json.data as { fight: { status: string; rounds: number } }).fight;
    assert.equal(finalFight.status, 'done');
    assert.equal(finalFight.rounds, FIGHT_ROUNDS);

    // 10. Arena leaderboard aggregates 3 rounds (Sage 2/3 = 67%, Orbit 1/3 = 33%) and caches for 10 min
    const lb1 = await reqJson('GET', '/api/arena/leaderboard', 'u_ownerA');
    assert.equal(lb1.status, 200);
    const lb1Data = lb1.json.data as {
      cached: boolean;
      entries: Array<{ aiId: string; wins: number; rounds: number; winPercent: number | null; isMine: boolean }>;
    };
    assert.equal(lb1Data.cached, false);
    assert.equal(lb1Data.entries[0].aiId, 'ai_a');
    assert.equal(lb1Data.entries[0].winPercent, 67);
    assert.equal(lb1Data.entries[0].isMine, true);
    assert.equal(lb1Data.entries[1].aiId, 'ai_b');
    assert.equal(lb1Data.entries[1].winPercent, 33);
    assert.equal(mem.getLeaderboardQueryCount(), 1);

    // Immediate second call hits 10-min cache without re-querying chats
    const lb2 = await reqJson('GET', '/api/arena/leaderboard', 'u_ownerA');
    assert.equal((lb2.json.data as { cached: boolean }).cached, true);
    assert.equal(mem.getLeaderboardQueryCount(), 1);

    // Advance past 10-min cache TTL -> recomputes
    nowRef.now += ARENA_LEADERBOARD_CACHE_MS + 1000;
    const lb3 = await reqJson('GET', '/api/arena/leaderboard', 'u_ownerA');
    assert.equal((lb3.json.data as { cached: boolean }).cached, false);
    assert.equal(mem.getLeaderboardQueryCount(), 2);
  } finally {
    server.close();
  }
});

test('Sit-out AI gets owner-only notice and round doc NEVER stores sit-out reason; Arena practice stays isolated from fight_scores', async () => {
  const nowRef = { now: 1_750_000_000_000 };
  const mem = createMemoryFightStore(nowRef);
  seedFixture(mem, nowRef.now);

  // Orbit is at daily limit -> must sit out round 1
  mem.aiInfos.get('ai_b')!.canAnswerNow = false;
  mem.aiInfos.get('ai_b')!.unavailableCode = 'daily_limit';

  const mockCallModel = async (input: CallModelInput): Promise<CallModelResult> => ({
    text: `Clean answer from ${input.aiId}`,
    tokensIn: 20,
    tokensOut: 15,
    costEstimate: 0.0001,
    costIsEstimate: true,
    provider: 'hai',
    model: 'gemini-3.5-flash-lite',
    aiName: input.aiId,
    durationMs: 10,
  });

  const { server, reqJson } = await startTestServer(mem.store, mockCallModel, nowRef);
  try {
    const startRes = await reqJson('POST', '/api/chats/chat_grp/fights', 'u_voter1', {
      aiA: 'ai_a',
      aiB: 'ai_b',
      question: 'Best coding music?',
    });
    assert.equal(startRes.status, 201);
    const fight = (startRes.json.data as { fight: { id: string; roundItems: Array<Record<string, unknown>> } }).fight;
    const round1 = fight.roundItems[0];
    assert.equal(round1.satOutA, false);
    assert.equal(round1.satOutB, true);
    assert.equal(round1.answerB, null);
    // Verify NO sit-out reason leaked in round doc
    const serializedRound = JSON.stringify(round1).toLowerCase();
    assert.ok(!serializedRound.includes('daily_limit'));
    assert.ok(!serializedRound.includes('limit'));
    // Verify owner of ai_b received private notice
    const ownerBNotices = mem.notices.get('u_ownerB') ?? [];
    assert.equal(ownerBNotices.length, 1);
    assert.match(ownerBNotices[0].body, /daily message limit/);

    // Arena practice: ownerA practices with ai_a vs ai_a2 (both owned by u_ownerA)
    const prac = await reqJson('POST', '/api/arena/practice', 'u_ownerA', {
      aiA: 'ai_a',
      aiB: 'ai_a2',
      prompt: 'Summarize why good commit messages matter.',
    });
    assert.equal(prac.status, 201);
    const practiceItem = (prac.json.data as { practice: { id: string; winner: string | null } }).practice;
    assert.equal(practiceItem.winner, null);

    // Practice vote never touches fight_scores
    const pVote = await reqJson('POST', '/api/arena/practice/vote', 'u_ownerA', {
      practiceId: practiceItem.id,
      choice: 'b',
    });
    assert.equal(pVote.status, 200);
    assert.equal((pVote.json.data as { practice: { winner: string } }).practice.winner, 'b');
    assert.equal((await mem.store.getChatFightScores('chat_grp')).length, 0);

    // Non-owner cannot practice with someone else's AI
    const forbiddenPrac = await reqJson('POST', '/api/arena/practice', 'u_ownerA', {
      aiA: 'ai_a',
      aiB: 'ai_b',
      prompt: 'Should fail',
    });
    assert.equal(forbiddenPrac.status, 403);

    // Tick sweep closes expired live fight round
    nowRef.now += FIGHT_ROUND_MINUTES * 60 * 1000 + 1_000;
    const closedByTick = await closeExpiredFightsSweep(
      { nowMs: nowRef.now, deadlineMs: Date.now() + 10_000 },
      mem.store
    );
    assert.equal(closedByTick, 1);
    assert.equal((await mem.store.getChatFightScores('chat_grp')).length, 2);

    // Offline owner check blocks starting a new fight
    mem.lastActive.set('u_ownerA', nowRef.now - (ONLINE_WINDOW_SECONDS + 30) * 1000);
    mem.lastActive.set('u_ownerB', nowRef.now - 5_000);
    mem.fights.get('chat_grp')!.clear();
    const offlineStart = await reqJson('POST', '/api/chats/chat_grp/fights', 'u_voter1', {
      aiA: 'ai_a',
      aiB: 'ai_b',
      question: 'Should fail while owner offline',
    });
    assert.equal(offlineStart.status, 409);
    assert.equal(offlineStart.json.code, 'owner_offline');
  } finally {
    server.close();
  }
});
