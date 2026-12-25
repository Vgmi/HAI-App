import crypto from 'node:crypto';
import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  GAMES_ACTIVE_PER_CHAT_MAX,
  GAME_MOVE_MAX_BYTES,
  GAME_TITLE_MAX_CHARS,
  SEND_LIMIT_PER_MINUTE,
} from '../../src/config';
import type {
  ChatDoc,
  ChatGameDoc,
  FirestoreTimestamp,
  GameType,
  LiveChatGame,
  MessageDoc,
  ProfileDoc,
  StoredGameBlock,
  StoredMessageWithId,
} from '../../src/types';
import {
  buildDefaultGameTitle,
  formatShortPlayerName,
  getGameEngine,
  isMoveUnderByteLimit,
} from '../games';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import { computeMinuteBucket } from '../lib/messageValidation';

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

function toLiveChatGame(chatId: string, gameId: string, doc: ChatGameDoc): LiveChatGame {
  return {
    id: gameId,
    chatId,
    type: doc.type,
    title: doc.title,
    players: Array.isArray(doc.players) ? [...doc.players] : [],
    playerNames: doc.playerNames ? { ...doc.playerNames } : {},
    state: doc.state && typeof doc.state === 'object' ? { ...doc.state } : {},
    turnUid: doc.turnUid ?? null,
    status: doc.status,
    result: doc.result ?? null,
    version: typeof doc.version === 'number' ? doc.version : 1,
    messageId: doc.messageId,
    createdAtMs: toMs(doc.createdAt),
    updatedAtMs: toMs(doc.updatedAt),
  };
}

const createGameBodySchema = z
  .object({
    type: z.string().trim().min(1, 'Game type is required.').max(40),
    opponentUid: z.string().trim().min(1, 'Choose an opponent.').max(128),
    title: z.string().trim().max(GAME_TITLE_MAX_CHARS).optional(),
  })
  .strict();

const submitMoveBodySchema = z
  .object({
    move: z.unknown(),
    version: z.number().int().min(1, 'Valid game version is required.'),
  })
  .strict();

export type MoveTransactionOutcome =
  | { kind: 'ok'; game: LiveChatGame; systemMessage: StoredMessageWithId | null }
  | { kind: 'stale'; game: LiveChatGame }
  | { kind: 'error'; code: string; message: string; status: number };

export interface GameStore {
  getChat(chatId: string): Promise<ChatDoc | null>;
  isBanned(chatId: string, uid: string): Promise<boolean>;
  getProfile(uid: string): Promise<ProfileDoc | null>;
  countActiveGames(chatId: string): Promise<number>;
  consumeUserSendRateLimit(params: {
    uid: string;
    nowMs: number;
  }): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }>;
  createGameAndMessageBatch(params: {
    chatId: string;
    starterUid: string;
    starterName: string;
    opponentUid: string;
    opponentName: string;
    type: GameType;
    title: string;
    publicState: Record<string, unknown>;
    turnUid: string | null;
    nowMs: number;
  }): Promise<{ game: LiveChatGame; message: StoredMessageWithId }>;
  applyMoveTransaction(params: {
    chatId: string;
    gameId: string;
    uid: string;
    move: unknown;
    version: number;
    nowMs: number;
  }): Promise<MoveTransactionOutcome>;
}

export const firestoreGameStore: GameStore = {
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

  async countActiveGames(chatId) {
    const snap = await db
      .collection('chats')
      .doc(chatId)
      .collection('games')
      .where('status', '==', 'active')
      .limit(GAMES_ACTIVE_PER_CHAT_MAX + 1)
      .get();
    return snap.size;
  },

  async consumeUserSendRateLimit({ uid, nowMs }) {
    const { bucket, retryAfterSeconds, expiresAtMs } = computeMinuteBucket(nowMs);
    const userCounterRef = db.collection('rate_limits').doc(`send_user_${uid}_${bucket}`);
    const expiresAt = Timestamp.fromMillis(expiresAtMs);

    return db.runTransaction(async (tx) => {
      const userSnap = await tx.get(userCounterRef);
      const userCount = userSnap.exists
        ? Number((userSnap.data() as { count?: number }).count ?? 0)
        : 0;
      if (userCount >= SEND_LIMIT_PER_MINUTE) {
        return { ok: false as const, retryAfterSeconds };
      }
      tx.set(userCounterRef, { count: userCount + 1, expiresAt }, { merge: true });
      return { ok: true as const };
    });
  },

  async createGameAndMessageBatch({
    chatId,
    starterUid,
    starterName,
    opponentUid,
    opponentName,
    type,
    title,
    publicState,
    turnUid,
    nowMs,
  }) {
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;
    const chatRef = db.collection('chats').doc(chatId);
    const gameId = `game_${crypto.randomBytes(6).toString('hex')}`;
    const gameRef = chatRef.collection('games').doc(gameId);
    const msgRef = chatRef.collection('messages').doc();

    const gameDoc: ChatGameDoc = {
      type,
      kind: type,
      title,
      players: [starterUid, opponentUid],
      playerNames: {
        [starterUid]: starterName,
        [opponentUid]: opponentName,
      },
      state: publicState,
      turnUid,
      status: 'active',
      result: null,
      version: 1,
      messageId: msgRef.id,
      createdBy: starterUid,
      createdAt: nowTs,
      updatedAt: nowTs,
    };

    const gameBlock: StoredGameBlock = {
      id: `blk_${gameId}`,
      type: 'game',
      t: 'game',
      gameId,
      gameType: type,
      kind: type,
      title,
    };

    const messageDoc: MessageDoc = {
      senderId: starterUid,
      aiId: null,
      kind: 'msg',
      blocks: [gameBlock],
      replyTo: null,
      clientId: `game_start_${gameId}`,
      createdAt: nowTs,
      editedAt: null,
      deletedAt: null,
      aiHandled: true, // Games do not wake AIs in this version
      mentions: [],
      ask: null,
    };

    const batch = db.batch();
    batch.set(gameRef, gameDoc);
    batch.set(msgRef, messageDoc);
    batch.update(chatRef, {
      lastMessageAt: nowTs,
      lastPreview: {
        text: title,
        fromName: starterName,
        ai: false,
      },
    });
    batch.set(
      chatRef.collection('members').doc(starterUid),
      { lastReadAt: nowTs },
      { merge: true }
    );
    batch.set(
      db.collection('users').doc(starterUid),
      { lastActiveAt: nowTs },
      { merge: true }
    );
    await batch.commit();

    return {
      game: toLiveChatGame(chatId, gameId, gameDoc),
      message: { id: msgRef.id, ...messageDoc },
    };
  },

  async applyMoveTransaction({ chatId, gameId, uid, move, version, nowMs }) {
    const chatRef = db.collection('chats').doc(chatId);
    const gameRef = chatRef.collection('games').doc(gameId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const gameSnap = await tx.get(gameRef);
      if (!gameSnap.exists) {
        return {
          kind: 'error' as const,
          code: 'not_found',
          message: 'Game not found.',
          status: 404,
        };
      }

      const game = gameSnap.data() as ChatGameDoc;
      const gameType = (game.type || game.kind || '') as GameType;
      const engine = getGameEngine(gameType);
      if (!engine) {
        return {
          kind: 'error' as const,
          code: 'unsupported_game',
          message: 'This game type is not supported.',
          status: 400,
        };
      }

      if (!Array.isArray(game.players) || !game.players.includes(uid)) {
        return {
          kind: 'error' as const,
          code: 'not_player',
          message: 'Only the two players in this game can make a move.',
          status: 403,
        };
      }

      if (game.status !== 'active') {
        return {
          kind: 'error' as const,
          code: 'game_not_active',
          message:
            game.status === 'expired'
              ? 'This game expired due to inactivity.'
              : 'This game has already ended.',
          status: 409,
        };
      }

      if (game.version !== version) {
        return {
          kind: 'stale' as const,
          game: toLiveChatGame(chatId, gameId, game),
        };
      }

      // Read server-only secret docs inside the transaction if the game uses hidden state
      const secrets: Record<string, Record<string, unknown>> = {};
      if (engine.extractSecrets && engine.hydrateState) {
        const secretSnaps = await Promise.all(
          game.players.map((pUid) => tx.get(gameRef.collection('secrets').doc(pUid)))
        );
        game.players.forEach((pUid, idx) => {
          if (secretSnaps[idx].exists) {
            secrets[pUid] = secretSnaps[idx].data() as Record<string, unknown>;
          }
        });
      }

      const hydratedState = engine.hydrateState
        ? engine.hydrateState(game.state, game.players, game.turnUid ?? null, secrets)
        : game.state;

      const validation = engine.validateMove(hydratedState, uid, move);
      if (!validation.ok) {
        const status =
          validation.code === 'not_player'
            ? 403
            : validation.code === 'not_your_turn' ||
                validation.code === 'square_occupied' ||
                validation.code === 'game_not_active' ||
                validation.code === 'already_moved'
              ? 409
              : 400;
        return {
          kind: 'error' as const,
          code: validation.code,
          message: validation.message,
          status,
        };
      }

      const nextState = engine.applyMove(hydratedState, uid, validation.move);
      const nextResult = engine.result(nextState);
      const nextPublic = engine.publicView(nextState);
      const nextTurnUid = nextResult ? null : engine.getTurnUid(nextState);
      const nextStatus: ChatGameDoc['status'] = nextResult ? 'done' : 'active';
      const nextVersion = game.version + 1;

      const updatedGameDoc: ChatGameDoc = {
        ...game,
        type: gameType,
        state: nextPublic,
        turnUid: nextTurnUid,
        status: nextStatus,
        result: nextResult,
        version: nextVersion,
        updatedAt: nowTs,
      };

      tx.update(gameRef, {
        state: nextPublic,
        turnUid: nextTurnUid,
        status: nextStatus,
        result: nextResult,
        version: nextVersion,
        updatedAt: nowTs,
      });

      if (engine.extractSecrets) {
        const nextSecrets = engine.extractSecrets(nextState);
        for (const pUid of game.players) {
          const secretRef = gameRef.collection('secrets').doc(pUid);
          const payload = nextSecrets[pUid];
          if (payload && nextStatus === 'active') {
            tx.set(secretRef, { ...payload, updatedAt: nowTs });
          } else {
            tx.delete(secretRef);
          }
        }
      }

      tx.set(
        chatRef.collection('members').doc(uid),
        { lastReadAt: nowTs },
        { merge: true }
      );
      tx.set(
        db.collection('users').doc(uid),
        { lastActiveAt: nowTs },
        { merge: true }
      );

      let systemMessage: StoredMessageWithId | null = null;
      if (nextStatus === 'done' && nextResult) {
        const winnerUid = nextResult.winnerUid ?? null;
        const winnerName = winnerUid
          ? formatShortPlayerName(game.playerNames?.[winnerUid], 'Player')
          : null;
        const resultText = nextResult.draw
          ? `${engine.label}: Draw`
          : `${winnerName || 'Player'} won`;

        const sysRef = chatRef.collection('messages').doc();
        const sysDoc: MessageDoc = {
          senderId: 'system',
          aiId: null,
          kind: 'system',
          blocks: [{ id: `blk_sys_${gameId}`, type: 'text', text: resultText }],
          replyTo: game.messageId ?? null,
          clientId: `game_result_${gameId}_${nextVersion}`,
          createdAt: nowTs,
          editedAt: null,
          deletedAt: null,
          aiHandled: true,
          mentions: [],
          ask: null,
        };
        tx.set(sysRef, sysDoc);
        tx.update(chatRef, {
          lastMessageAt: nowTs,
          lastPreview: {
            text: resultText,
            fromName: 'System',
            ai: false,
          },
        });
        systemMessage = { id: sysRef.id, ...sysDoc };
      }

      return {
        kind: 'ok' as const,
        game: toLiveChatGame(chatId, gameId, updatedGameDoc),
        systemMessage,
      };
    });
  },
};

export interface GameRouterDeps {
  store?: GameStore;
  authMiddleware?: RequestHandler;
  nowFn?: () => number;
}

export function createGameRouter(deps: GameRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreGameStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  const router = express.Router();

  // POST /api/chats/:id/games {type, opponentUid, title?}
  router.post(
    '/chats/:id/games',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        if (!isValidEntityId(chatId)) {
          throw new AppError('validation_error', 'Invalid chat ID.', 400);
        }

        const parsed = createGameBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid game request.',
            400
          );
        }

        const { type, opponentUid, title: rawTitle } = parsed.data;
        if (!isValidEntityId(opponentUid)) {
          throw new AppError('validation_error', 'Invalid opponent ID.', 400);
        }
        if (opponentUid === uid) {
          throw new AppError(
            'validation_error',
            'Pick another human member of this chat to play against.',
            400
          );
        }

        const engine = getGameEngine(type);
        if (!engine) {
          throw new AppError(
            'validation_error',
            'Unknown game type. Supported games: tictactoe, rps.',
            400
          );
        }

        const chat = await store.getChat(chatId);
        if (!chat || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }
        if (chat.kind === 'ai') {
          throw new AppError(
            'ai_not_allowed',
            'AIs cannot play games in this version. Start a game in a DM or group chat.',
            400
          );
        }
        if (!chat.memberUids.includes(opponentUid)) {
          throw new AppError(
            'validation_error',
            'Your opponent must be another human member of this chat.',
            400
          );
        }

        const [callerBanned, opponentBanned] = await Promise.all([
          store.isBanned(chatId, uid),
          store.isBanned(chatId, opponentUid),
        ]);
        if (callerBanned) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
        if (opponentBanned) {
          throw new AppError('validation_error', 'That member is not available in this chat.', 400);
        }

        const activeCount = await store.countActiveGames(chatId);
        if (activeCount >= GAMES_ACTIVE_PER_CHAT_MAX) {
          throw new AppError(
            'games_busy',
            `This chat already has ${GAMES_ACTIVE_PER_CHAT_MAX} active games. Finish one first.`,
            409
          );
        }

        const nowMs = nowFn();
        const rateCheck = await store.consumeUserSendRateLimit({ uid, nowMs });
        if (!rateCheck.ok) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          throw new AppError(
            'rate_limited',
            'You are sending messages and moves too quickly. Please wait a moment.',
            429
          );
        }

        const [starterProfile, opponentProfile] = await Promise.all([
          store.getProfile(uid),
          store.getProfile(opponentUid),
        ]);
        const starterName = formatShortPlayerName(starterProfile?.displayName, 'Player 1');
        const opponentName = formatShortPlayerName(opponentProfile?.displayName, 'Player 2');

        const title =
          rawTitle && rawTitle.trim().length > 0
            ? rawTitle.trim().slice(0, GAME_TITLE_MAX_CHARS)
            : buildDefaultGameTitle(engine.label, opponentName);

        const initialState = engine.init([uid, opponentUid]);
        const publicState = engine.publicView(initialState);
        const turnUid = engine.getTurnUid(initialState);

        const created = await store.createGameAndMessageBatch({
          chatId,
          starterUid: uid,
          starterName,
          opponentUid,
          opponentName,
          type: engine.id as GameType,
          title,
          publicState,
          turnUid,
          nowMs,
        });

        res.json({ ok: true, data: created });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/chats/:id/games/:gid/move {move, version}
  router.post(
    '/chats/:id/games/:gid/move',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const chatId = req.params.id;
        const gameId = req.params.gid;
        if (!isValidEntityId(chatId) || !isValidEntityId(gameId)) {
          throw new AppError('validation_error', 'Invalid chat or game ID.', 400);
        }

        const parsed = submitMoveBodySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid move payload.',
            400
          );
        }

        const { move, version } = parsed.data;
        if (!isMoveUnderByteLimit(move, GAME_MOVE_MAX_BYTES)) {
          throw new AppError(
            'move_too_large',
            `Game move payload must be under ${GAME_MOVE_MAX_BYTES} bytes.`,
            400
          );
        }

        const chat = await store.getChat(chatId);
        if (!chat || !chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'You are not a member of this chat.', 403);
        }

        const banned = await store.isBanned(chatId, uid);
        if (banned) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }

        const nowMs = nowFn();
        // Moves count against SEND_LIMIT_PER_MINUTE
        const rateCheck = await store.consumeUserSendRateLimit({ uid, nowMs });
        if (!rateCheck.ok) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          throw new AppError(
            'rate_limited',
            'You are playing too quickly. Please wait a moment.',
            429
          );
        }

        const outcome = await store.applyMoveTransaction({
          chatId,
          gameId,
          uid,
          move,
          version,
          nowMs,
        });

        if (outcome.kind === 'stale') {
          res.status(409).json({
            ok: false,
            code: 'stale',
            message: 'Board was updated by another move. Syncing latest state.',
            data: { game: outcome.game },
          });
          return;
        }

        if (outcome.kind === 'error') {
          throw new AppError(outcome.code, outcome.message, outcome.status);
        }

        res.json({
          ok: true,
          data: {
            game: outcome.game,
            systemMessage: outcome.systemMessage,
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
