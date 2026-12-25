import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { evaluateTicTacToe } from '../src/utils/haiLogic';
import type { AiDoc, AiPrivateDoc, PersonalityDoc } from '../src/types';
import { BUILTIN_PERSONALITY_MAP } from './lib/aiValidation';
import { requireAuth, type AuthenticatedRequest } from './lib/auth';
import { isValidEntityId } from './lib/chatValidation';
import { AppError, errorHandler } from './lib/errors';
import { db, getFirebaseAppletConfig } from './lib/firebaseAdmin';
import { callModel } from './lib/gateway';
import { sealProviderKeyFingerprint } from './crypto';
import { generateAiMemberReply, generateFightRound, mapGeminiError } from './gemini';
import {
  aiReplyRequestSchema,
  fightTurnRequestSchema,
  keySealRequestSchema,
  ticTacToeMoveRequestSchema,
} from './schemas';
import { createProfileRouter } from './routes/profileRoutes';
import { createChatRouter } from './routes/chatRoutes';
import { createMessageRouter } from './routes/messageRoutes';
import { createBlockRouter } from './routes/blockRoutes';
import { createProjectRouter } from './routes/projectRoutes';
import { createAiRouter } from './routes/aiRoutes';
import { createKeyRouter } from './routes/keyRoutes';
import { createAiConsentRouter, firestoreAiConsentStore } from './routes/aiConsentRoutes';
import {
  createFirestoreWakeApprovalStore,
  createWakeApprovalRouter,
} from './routes/wakeApprovalRoutes';
import { createAiReplyRouter, triggerApprovedAiReply } from './routes/aiReplyRoutes';
import { createMemoryRouter } from './routes/memoryRoutes';
import { createChatGovernanceRouter } from './routes/chatGovernanceRoutes';
import { createPresenceTickRouter } from './routes/presenceTickRoutes';
import { createGameRouter } from './routes/gameRoutes';
import { createFightArenaRouter } from './routes/fightArenaRoutes';
import { createMarketRouter } from './routes/marketRoutes';
import { createModerationRouter } from './routes/moderationRoutes';
import { createAccountDataRouter } from './routes/accountDataRoutes';
import { createMediaRouter } from './routes/mediaRoutes';
import { isStorageConfigured } from './lib/s3Storage';

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    const fb = getFirebaseAppletConfig();
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      ok: true,
      data: {
        status: 'ok',
        firebaseProjectId: fb.projectId,
        firestoreDatabaseId: fb.firestoreDatabaseId,
        hasGeminiKey,
        mediaEnabled: isStorageConfigured(),
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get('/session', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      ok: true,
      data: req.user,
    });
  });

  // Task 3: Profile setup, profile updates, privacy & notification settings
  router.use(createProfileRouter());

  // Task 5: Chats, groups, invites, members, clear, read-all & exact username lookup
  router.use(createChatRouter());

  // Task 6: Messages made of blocks (send, edit, delete for everyone, mentions, rate limits)
  router.use(createMessageRouter());

  // Task 7: Live blocks (transactional tasks, votes, early close, decisions, hidden reveal)
  router.use(createBlockRouter());

  // Task 8: Projects (create, update, transactional tasks with chat sync, notes)
  router.use(createProjectRouter());

  // Task 9: AI profiles, personalities, daily usage & plans
  router.use(createAiRouter());

  // Task 10: Provider keys (encrypted storage, replace, remove, audit)
  router.use(createKeyRouter());

  // Task 12: AI membership, consent, withdrawal, and removal
  router.use(createAiConsentRouter());

  // Task 13: Chat AI trigger settings, approval policy & approval decisions (wired to Task 14 reply pipeline)
  const wakeApprovalStore = createFirestoreWakeApprovalStore(
    firestoreAiConsentStore,
    triggerApprovedAiReply
  );
  router.use(createWakeApprovalRouter({ store: wakeApprovalStore }));

  // Task 14: AI wake, Stop run, draft blocks, and minimal AI card
  router.use(createAiReplyRouter());

  // Task 15: Per-chat AI memory toggle, delete fact, and forget all
  router.use(createMemoryRouter());

  // Task 16: Group rules, daily summaries, bot mode, and reminders
  router.use(createChatGovernanceRouter());

  // Task 18: Presence heartbeat, seen privacy, devices sign-out-all, and locked tick
  router.use(createPresenceTickRouter());

  // Task 19: Server-refereed games (Tic-tac-toe & Rock Paper Scissors)
  router.use(createGameRouter());

  // Task 20: Fights, scoreboard, Arena practice and leaderboard
  router.use(createFightArenaRouter());

  // Task 21: Marketplace (browse, publish, install, unpublish, versioned persona updates)
  router.use(createMarketRouter());

  // Task 22: Reports, per-chat AI mute, blocks, leave-and-block, and admin moderation
  router.use(createModerationRouter());

  // Task 23: Data export (profile & per-chat JSON) and account deletion / cancellation
  router.use(createAccountDataRouter());

  // Task 24: Optional private S3-compatible media uploads, 5-minute signed URLs, and avatars
  router.use(createMediaRouter());

  router.post('/ai/reply', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = aiReplyRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues[0]?.message || 'Invalid AI reply request.',
      });
      return;
    }

    try {
      const data = await generateAiMemberReply(parsed.data);
      res.json({ ok: true, data });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({
        ok: false,
        code: mapped.code,
        message: mapped.message,
      });
    }
  });

  router.post(
    '/ai/fight-turn',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = fightTurnRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid fight round request.',
        });
        return;
      }

      try {
        const data = await generateFightRound(parsed.data);
        res.json({ ok: true, data });
      } catch (err) {
        const mapped = mapGeminiError(err);
        res.status(mapped.status).json({
          ok: false,
          code: mapped.code,
          message: mapped.message,
        });
      }
    }
  );

  router.post(
    '/blocks/tictactoe/move',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = ticTacToeMoveRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid board move payload.',
        });
        return;
      }

      const { cells, cellIndex } = parsed.data;
      if (cells[cellIndex] !== null) {
        res.status(409).json({
          ok: false,
          code: 'square_occupied',
          message: 'That square is already occupied.',
        });
        return;
      }

      const before = evaluateTicTacToe(cells);
      if (before.winner || before.isDraw) {
        res.status(409).json({
          ok: false,
          code: 'game_finished',
          message: 'This game is already finished.',
        });
        return;
      }

      const nextCells = [...cells];
      nextCells[cellIndex] = before.nextTurn;
      const after = evaluateTicTacToe(nextCells);

      res.json({
        ok: true,
        data: {
          cells: nextCells,
          turn: after.nextTurn,
          winner: after.winner,
          winningLine: after.winningLine,
          isDraw: after.isDraw,
        },
      });
    }
  );

  router.post(
    '/ais/keys/seal',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = keySealRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          code: 'validation_error',
          message: parsed.error.issues[0]?.message || 'Invalid credential verification payload.',
        });
        return;
      }

      const keyFingerprint = sealProviderKeyFingerprint(
        parsed.data.aiId,
        parsed.data.providerModel,
        parsed.data.credentialLabel || 'rotated'
      );

      res.json({
        ok: true,
        data: {
          aiId: parsed.data.aiId,
          keyFingerprint,
          status: 'active',
          verifiedAt: new Date().toISOString(),
        },
      });
    }
  );

  // Dev-only helper for Task 4 (?dev=1) Rules test: creates a single sandbox chat owned by
  // the signed-in caller so client-SDK checks (6)–(9) execute against a real Firestore document.
  if (process.env.NODE_ENV !== 'production') {
    router.post(
      '/dev/rules-test-fixture',
      requireAuth,
      async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
        try {
          const uid = req.uid!;
          const chatId = `rules-test-${uid}`;
          const now = Timestamp.now();
          const chatRef = db.collection('chats').doc(chatId);
          const memberRef = chatRef.collection('members').doc(uid);
          const msgRef = chatRef.collection('messages').doc('welcome');

          await db.runTransaction(async (tx) => {
            const [chatSnap, memberSnap] = await Promise.all([
              tx.get(chatRef),
              tx.get(memberRef),
            ]);

            if (!chatSnap.exists) {
              tx.set(chatRef, {
                kind: 'group',
                title: 'Rules test sandbox',
                createdBy: uid,
                createdAt: now,
                lastMessageAt: now,
                lastPreview: {
                  text: 'Sandbox chat for Firestore rules verification.',
                  fromName: 'System',
                  ai: false,
                },
                memberUids: [uid],
                memberCount: 1,
                aiId: null,
                rules: {
                  aiMentionOnly: true,
                  quietHours: { on: false, start: '23:00', end: '08:00' },
                  allowFights: false,
                  onlyAdminsAddAIs: true,
                  aiPerHour: 10,
                  instructions: '',
                },
                summaries: {
                  on: false,
                  time: '20:00',
                  writerAiId: null,
                  includeVotes: false,
                },
              });
            }

            if (!memberSnap.exists) {
              tx.set(memberRef, {
                role: 'member',
                joinedAt: now,
                clearedAt: null,
                lastReadAt: now,
                muted: false,
                pinned: false,
                favourite: false,
                archived: false,
              });
            }

            tx.set(
              msgRef,
              {
                fromUid: uid,
                fromAiId: null,
                fromOwnerUid: null,
                kind: 'system',
                text: 'Sandbox message for Firestore rules verification.',
                createdAt: now,
                editedAt: null,
                deleted: false,
                replyToId: null,
                mentions: [],
                block: null,
                runId: null,
              },
              { merge: true }
            );
          });

          res.json({ ok: true, data: { chatId } });
        } catch (err) {
          next(err);
        }
      }
    );

    const devGatewayTestSchema = z.object({
      aiId: z.string().min(1).max(128),
      prompt: z.string().trim().min(1).max(400),
      wrongKey: z.boolean().optional(),
    });

    // Dev-only Task 11 (?dev=1) gateway tester: calls one of the caller's own AIs
    // with a one-line prompt (or with a deliberately wrong key) via callModel().
    router.post(
      '/dev/gateway-test',
      requireAuth,
      async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
        try {
          const parsed = devGatewayTestSchema.safeParse(req.body);
          if (!parsed.success) {
            throw new AppError(
              'validation_error',
              parsed.error.issues[0]?.message || 'Provide an aiId and a one-line prompt.',
              400
            );
          }

          const { aiId, prompt, wrongKey } = parsed.data;
          if (!isValidEntityId(aiId)) {
            throw new AppError('validation_error', 'Invalid AI id.', 400);
          }

          const [aiSnap, privSnap] = await Promise.all([
            db.collection('ais').doc(aiId).get(),
            db.collection('ai_private').doc(aiId).get(),
          ]);
          if (!aiSnap.exists || !privSnap.exists) {
            throw new AppError('not_found', 'AI profile not found.', 404);
          }
          const aiDoc = aiSnap.data() as AiDoc;
          if (aiDoc.ownerId !== req.user!.uid) {
            throw new AppError('forbidden', 'You can only test your own AIs.', 403);
          }

          const aiPriv = privSnap.data() as AiPrivateDoc;
          let system = 'You are a helpful AI member inside HAI. Reply concisely.';
          const builtin = BUILTIN_PERSONALITY_MAP.get(aiPriv.personalityId);
          if (builtin) {
            system = builtin.instructions;
          } else if (aiPriv.personalityId) {
            const pSnap = await db.collection('personalities').doc(aiPriv.personalityId).get();
            if (pSnap.exists) {
              const pData = pSnap.data() as PersonalityDoc;
              if (pData.ownerId === req.user!.uid && pData.instructions) {
                system = pData.instructions;
              }
            }
          }

          const result = await callModel(
            {
              aiId,
              system,
              messages: [{ role: 'user', text: prompt }],
              maxTokens: 160,
              purpose: 'dev_test',
            },
            wrongKey
              ? {
                  overrideApiKey: 'sk-invalid-dev-wrong-key-0000',
                  skipKeyMutation: true,
                }
              : undefined
          );

          res.json({
            ok: true,
            data: {
              aiId,
              aiName: result.aiName,
              provider: result.provider,
              model: result.model,
              text: result.text,
              tokensIn: result.tokensIn,
              tokensOut: result.tokensOut,
              costEstimate: result.costEstimate,
              costIsEstimate: true,
              durationMs: result.durationMs,
            },
          });
        } catch (err) {
          next(err);
        }
      }
    );
  }

  // Catch-all for unknown /api routes (consistent 'not_found' code)
  router.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError('not_found', 'API route not found.', 404));
  });

  // Single final error handler (never returns stack traces)
  router.use(errorHandler);

  return router;
}
