import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { GAMES_ACTIVE_PER_CHAT_MAX, SEND_LIMIT_PER_MINUTE } from '../src/config';
import type { ChatDoc, LiveChatGame, ProfileDoc, StoredMessageWithId } from '../src/types';
import { formatShortPlayerName, getGameEngine } from './games';
import type { AuthenticatedRequest } from './lib/auth';
import { errorHandler } from './lib/errors';
import { createGameRouter, type GameStore } from './routes/gameRoutes';

interface FakeGameRecord {
  game: LiveChatGame;
  secrets: Map<string, Record<string, unknown>>;
}

function createTestGameEnv() {
  let nowMs = Date.UTC(2026, 6, 15, 14, 0, 0);
  let seq = 0;

  const chats = new Map<string, ChatDoc>([
    [
      'chat_group',
      {
        kind: 'group',
        title: 'Flat 4B',
        createdBy: 'u_maya',
        createdAt: nowMs,
        lastMessageAt: nowMs,
        lastPreview: { text: 'Hi', fromName: 'Maya', ai: false },
        memberUids: ['u_maya', 'u_daniel', 'u_jonas'],
        memberCount: 3,
        aiId: null,
        rules: {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: false,
          onlyAdminsAddAIs: true,
          aiPerHour: 10,
          instructions: '',
        },
        summaries: { on: false, time: '21:00', writerAiId: null, includeVotes: false },
      },
    ],
    [
      'chat_ai',
      {
        kind: 'ai',
        title: 'Atlas',
        createdBy: 'u_maya',
        createdAt: nowMs,
        lastMessageAt: nowMs,
        lastPreview: { text: 'Hi', fromName: 'Atlas', ai: true },
        memberUids: ['u_maya'],
        memberCount: 1,
        aiId: 'ai_atlas',
        rules: {
          aiMentionOnly: false,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: false,
          onlyAdminsAddAIs: true,
          aiPerHour: 10,
          instructions: '',
        },
        summaries: { on: false, time: '21:00', writerAiId: null, includeVotes: false },
      },
    ],
  ]);

  const profiles = new Map<string, ProfileDoc>([
    ['u_maya', { displayName: 'Maya Chen', username: 'maya', photoUrl: null, deleted: false }],
    ['u_daniel', { displayName: 'Daniel Okafor', username: 'daniel', photoUrl: null, deleted: false }],
    ['u_jonas', { displayName: 'Jonas Weber', username: 'jonas', photoUrl: null, deleted: false }],
  ]);

  const games = new Map<string, FakeGameRecord>();
  const messages: StoredMessageWithId[] = [];
  const rateCounts = new Map<string, number>();

  const store: GameStore = {
    async getChat(chatId) {
      return chats.get(chatId) ?? null;
    },
    async isBanned() {
      return false;
    },
    async getProfile(uid) {
      return profiles.get(uid) ?? null;
    },
    async countActiveGames(chatId) {
      let count = 0;
      for (const rec of games.values()) {
        if (rec.game.chatId === chatId && rec.game.status === 'active') count++;
      }
      return count;
    },
    async consumeUserSendRateLimit({ uid }) {
      const prev = rateCounts.get(uid) ?? 0;
      if (prev >= SEND_LIMIT_PER_MINUTE) {
        return { ok: false, retryAfterSeconds: 30 };
      }
      rateCounts.set(uid, prev + 1);
      return { ok: true };
    },
    async createGameAndMessageBatch(params) {
      seq += 1;
      const gameId = `game_${seq}`;
      const msgId = `msg_${seq}`;
      const game: LiveChatGame = {
        id: gameId,
        chatId: params.chatId,
        type: params.type,
        title: params.title,
        players: [params.starterUid, params.opponentUid],
        playerNames: {
          [params.starterUid]: params.starterName,
          [params.opponentUid]: params.opponentName,
        },
        state: params.publicState,
        turnUid: params.turnUid,
        status: 'active',
        result: null,
        version: 1,
        messageId: msgId,
        createdAtMs: params.nowMs,
        updatedAtMs: params.nowMs,
      };
      const message: StoredMessageWithId = {
        id: msgId,
        senderId: params.starterUid,
        aiId: null,
        kind: 'msg',
        blocks: [
          {
            id: `blk_${gameId}`,
            type: 'game',
            t: 'game',
            gameId,
            gameType: params.type,
            kind: params.type,
            title: params.title,
          },
        ],
        replyTo: null,
        clientId: `game_start_${gameId}`,
        createdAt: params.nowMs,
        editedAt: null,
        deletedAt: null,
        aiHandled: true,
      };
      games.set(gameId, { game, secrets: new Map() });
      messages.push(message);
      return { game, message };
    },
    async applyMoveTransaction({ chatId, gameId, uid, move, version, nowMs: ts }) {
      const rec = games.get(gameId);
      if (!rec || rec.game.chatId !== chatId) {
        return { kind: 'error', code: 'not_found', message: 'Game not found.', status: 404 };
      }
      const engine = getGameEngine(rec.game.type);
      if (!engine) {
        return { kind: 'error', code: 'unsupported_game', message: 'Unsupported', status: 400 };
      }
      if (!rec.game.players.includes(uid)) {
        return { kind: 'error', code: 'not_player', message: 'Not a player', status: 403 };
      }
      if (rec.game.status !== 'active') {
        return { kind: 'error', code: 'game_not_active', message: 'Ended', status: 409 };
      }
      if (rec.game.version !== version) {
        return { kind: 'stale', game: rec.game };
      }

      const secretObj: Record<string, Record<string, unknown>> = {};
      for (const [k, v] of rec.secrets.entries()) secretObj[k] = v;

      const state = engine.hydrateState
        ? engine.hydrateState(rec.game.state, rec.game.players, rec.game.turnUid, secretObj)
        : rec.game.state;
      const val = engine.validateMove(state, uid, move);
      if (!val.ok) {
        return {
          kind: 'error',
          code: val.code,
          message: val.message,
          status: val.code === 'not_your_turn' || val.code === 'square_occupied' ? 409 : 400,
        };
      }
      const nextState = engine.applyMove(state, uid, val.move);
      const result = engine.result(nextState);
      const nextPublic = engine.publicView(nextState);
      const nextTurnUid = result ? null : engine.getTurnUid(nextState);
      const nextStatus = result ? 'done' : 'active';
      const nextVersion = rec.game.version + 1;

      rec.game = {
        ...rec.game,
        state: nextPublic,
        turnUid: nextTurnUid,
        status: nextStatus,
        result,
        version: nextVersion,
        updatedAtMs: ts,
      };
      if (engine.extractSecrets) {
        const nextSecrets = engine.extractSecrets(nextState);
        for (const pUid of rec.game.players) {
          if (nextSecrets[pUid] && nextStatus === 'active') {
            rec.secrets.set(pUid, nextSecrets[pUid]!);
          } else {
            rec.secrets.delete(pUid);
          }
        }
      }

      let systemMessage: StoredMessageWithId | null = null;
      if (nextStatus === 'done' && result) {
        const winnerName = result.winnerUid
          ? formatShortPlayerName(rec.game.playerNames[result.winnerUid], 'Player')
          : null;
        const text = result.draw ? `${engine.label}: Draw` : `${winnerName} won`;
        seq += 1;
        systemMessage = {
          id: `sys_${seq}`,
          senderId: 'system',
          aiId: null,
          kind: 'system',
          blocks: [{ id: `blk_sys_${gameId}`, type: 'text', text }],
          replyTo: rec.game.messageId ?? null,
          clientId: `game_result_${gameId}_${nextVersion}`,
          createdAt: ts,
          editedAt: null,
          deletedAt: null,
          aiHandled: true,
        };
        messages.push(systemMessage);
      }

      return { kind: 'ok', game: rec.game, systemMessage };
    },
  };

  const app = express();
  app.use(express.json());
  const fakeAuth: express.RequestHandler = (req, _res, next) => {
    const uid = String(req.headers['x-test-uid'] || 'u_maya');
    (req as AuthenticatedRequest).uid = uid;
    (req as AuthenticatedRequest).user = {
      uid,
      email: `${uid}@test.local`,
      name: uid,
      emailVerified: true,
      picture: null,
    };
    next();
  };
  app.use('/api', createGameRouter({ store, authMiddleware: fakeAuth, nowFn: () => nowMs }));
  app.use('/api', errorHandler);

  return { app, games, messages, rateCounts, setNow: (ms: number) => (nowMs = ms) };
}

async function callJson(
  server: http.Server,
  method: string,
  path: string,
  uid: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-test-uid': uid,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

test('Task 19 game routes: start game, reject self/AI/busy, enforce version/stale/turn/spectator/200B/rate-limit, hide RPS secrets, and post system win line', async () => {
  const env = createTestGameEnv();
  const server = await new Promise<http.Server>((resolve) => {
    const s = env.app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    // 1. Refuse playing against yourself or in an AI chat
    const selfRes = await callJson(server, 'POST', '/api/chats/chat_group/games', 'u_maya', {
      type: 'tictactoe',
      opponentUid: 'u_maya',
    });
    assert.equal(selfRes.status, 400);

    const aiChatRes = await callJson(server, 'POST', '/api/chats/chat_ai/games', 'u_maya', {
      type: 'tictactoe',
      opponentUid: 'ai_atlas',
    });
    assert.equal(aiChatRes.status, 400);

    // 2. Start Tic-tac-toe with default title from starter's view; message holds ONLY {t:'game', gameId, type, title}
    const startTtt = await callJson(server, 'POST', '/api/chats/chat_group/games', 'u_maya', {
      type: 'tictactoe',
      opponentUid: 'u_daniel',
    });
    assert.equal(startTtt.status, 200);
    assert.equal(startTtt.json.ok, true);
    const tttGame = startTtt.json.data.game as LiveChatGame;
    const tttMsg = startTtt.json.data.message as StoredMessageWithId;
    assert.equal(tttGame.title, 'Tic-tac-toe · you vs Daniel');
    assert.equal(tttGame.turnUid, 'u_maya');
    assert.equal(tttMsg.blocks.length, 1);
    const blk = tttMsg.blocks[0] as any;
    assert.equal(blk.t, 'game');
    assert.equal(blk.gameId, tttGame.id);
    assert.equal('cells' in blk, false);
    assert.equal('turnUid' in blk, false);

    // 3. Spectator (u_jonas) cannot move
    const specMove = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${tttGame.id}/move`,
      'u_jonas',
      { move: { cell: 0 }, version: 1 }
    );
    assert.equal(specMove.status, 403);
    assert.equal(specMove.json.code, 'not_player');

    // 4. Move >= 200 bytes rejected
    const bigMove = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${tttGame.id}/move`,
      'u_maya',
      { move: { cell: 0, extra: 'a'.repeat(210) }, version: 1 }
    );
    assert.equal(bigMove.status, 400);
    assert.equal(bigMove.json.code, 'move_too_large');

    // 5. Play Tic-tac-toe to win + test stale version
    const m1 = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${tttGame.id}/move`,
      'u_maya',
      { move: { cell: 0 }, version: 1 }
    );
    assert.equal(m1.status, 200);
    assert.equal(m1.json.data.game.version, 2);
    assert.equal(m1.json.data.game.turnUid, 'u_daniel');

    // Stale version (still sends version 1) returns 'stale' with the latest state
    const staleRes = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${tttGame.id}/move`,
      'u_daniel',
      { move: { cell: 3 }, version: 1 }
    );
    assert.equal(staleRes.status, 409);
    assert.equal(staleRes.json.code, 'stale');
    assert.equal(staleRes.json.data.game.version, 2);

    // Complete match so Maya wins (0, 1, 2)
    await callJson(server, 'POST', `/api/chats/chat_group/games/${tttGame.id}/move`, 'u_daniel', {
      move: { cell: 3 },
      version: 2,
    });
    await callJson(server, 'POST', `/api/chats/chat_group/games/${tttGame.id}/move`, 'u_maya', {
      move: { cell: 1 },
      version: 3,
    });
    await callJson(server, 'POST', `/api/chats/chat_group/games/${tttGame.id}/move`, 'u_daniel', {
      move: { cell: 4 },
      version: 4,
    });
    const winRes = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${tttGame.id}/move`,
      'u_maya',
      { move: { cell: 2 }, version: 5 }
    );
    assert.equal(winRes.status, 200);
    assert.equal(winRes.json.data.game.status, 'done');
    assert.deepEqual(winRes.json.data.game.result, { winnerUid: 'u_maya' });
    assert.equal(winRes.json.data.systemMessage.kind, 'system');
    assert.equal(winRes.json.data.systemMessage.blocks[0].text, 'Maya won');

    // 6. RPS keeps first mover's choice in server-only secrets, NOT in public game state
    const startRps = await callJson(server, 'POST', '/api/chats/chat_group/games', 'u_maya', {
      type: 'rps',
      opponentUid: 'u_daniel',
    });
    assert.equal(startRps.status, 200);
    const rpsId = startRps.json.data.game.id as string;

    const rpsFirst = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${rpsId}/move`,
      'u_maya',
      { move: { choice: 'scissors' }, version: 1 }
    );
    assert.equal(rpsFirst.status, 200);
    assert.equal(JSON.stringify(rpsFirst.json.data.game.state).includes('scissors'), false);
    assert.equal(env.games.get(rpsId)?.secrets.get('u_maya')?.choice, 'scissors');

    // 7. Enforce GAMES_ACTIVE_PER_CHAT_MAX (5 active games max -> 6th returns 'games_busy')
    // Already 1 active game (rpsId). Start 4 more -> total 5 active.
    for (let i = 0; i < GAMES_ACTIVE_PER_CHAT_MAX - 1; i++) {
      const okStart = await callJson(server, 'POST', '/api/chats/chat_group/games', 'u_jonas', {
        type: 'tictactoe',
        opponentUid: 'u_daniel',
      });
      assert.equal(okStart.status, 200);
    }
    const busyRes = await callJson(server, 'POST', '/api/chats/chat_group/games', 'u_jonas', {
      type: 'tictactoe',
      opponentUid: 'u_daniel',
    });
    assert.equal(busyRes.status, 409);
    assert.equal(busyRes.json.code, 'games_busy');

    // 8. Moves count against SEND_LIMIT_PER_MINUTE
    env.rateCounts.set('u_daniel', SEND_LIMIT_PER_MINUTE);
    const rateRes = await callJson(
      server,
      'POST',
      `/api/chats/chat_group/games/${rpsId}/move`,
      'u_daniel',
      { move: { choice: 'rock' }, version: 2 }
    );
    assert.equal(rateRes.status, 429);
    assert.equal(rateRes.json.code, 'rate_limited');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
