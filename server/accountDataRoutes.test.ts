import test from 'node:test';
import assert from 'node:assert/strict';
import express, { type NextFunction, type Request, type Response } from 'express';
import { DELETION_GRACE_DAYS, EXPORT_DATA_COPY, EXPORTS_PER_DAY } from '../src/config';
import type {
  CancelDeleteAccountResponse,
  DeleteAccountResponse,
  ExportChatResponse,
  ExportProfileResponse,
  FirestoreTimestamp,
} from '../src/types';
import { createRequireAuth, type AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import { callModel } from './lib/gateway';
import { DEFAULT_NOTIFICATION_SETTINGS, DEFAULT_PRIVACY_SETTINGS } from './lib/profileValidation';
import {
  createAccountDataRouter,
  type AccountDataStore,
} from './routes/accountDataRoutes';

const FAKE_TS = {
  seconds: 1_750_000_000,
  nanoseconds: 0,
  toMillis: () => 1_750_000_000_000,
} as unknown as FirestoreTimestamp;

async function startTestApp(router: express.Router) {
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeFakeAuth(uid: string) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    req.uid = uid;
    req.user = {
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      name: 'Alex',
      picture: null,
    };
    next();
  };
}

test('Task 23 export & delete HTTP routes enforce validation, daily quota, and grace period cancel', async () => {
  let exportsUsed = 0;
  let deletionStatus: 'active' | 'pending_deletion' = 'active';
  let deleteAtIso: string | null = null;
  let savedAlsoDeleteMessages = false;
  const fixedNow = Date.UTC(2026, 5, 1, 10, 0, 0);

  const store: AccountDataStore = {
    async exportProfile({ uid, nowMs }): Promise<ExportProfileResponse> {
      if (exportsUsed >= EXPORTS_PER_DAY) {
        throw new AppError('rate_limited', 'Daily export limit reached.', 429);
      }
      exportsUsed += 1;
      return {
        exportedAt: new Date(nowMs).toISOString(),
        note: EXPORT_DATA_COPY,
        profile: {
          uid,
          displayName: 'Alex',
          username: 'alex',
          photoUrl: null,
          plan: 'free',
          tz: 'UTC',
          createdAt: new Date(fixedNow).toISOString(),
        },
        privacy: DEFAULT_PRIVACY_SETTINGS,
        notifications: DEFAULT_NOTIFICATION_SETTINGS,
        ais: [],
        personalities: [],
        blocks: [],
        memories: [],
        exportsUsedToday: exportsUsed,
        exportsLimitPerDay: EXPORTS_PER_DAY,
      };
    },

    async exportChat({ chatId, after, nowMs }): Promise<ExportChatResponse> {
      if (exportsUsed >= EXPORTS_PER_DAY) {
        throw new AppError('rate_limited', 'Daily export limit reached.', 429);
      }
      exportsUsed += 1;
      return {
        exportedAt: new Date(nowMs).toISOString(),
        chat: { id: chatId, kind: 'group', title: 'Trip Planning' },
        messages: [
          {
            id: after ? 'msg_2' : 'msg_1',
            createdAt: new Date(nowMs).toISOString(),
            editedAt: null,
            sender: { id: 'u1', name: 'Alex', isAi: true, aiId: 'ai_1', aiName: 'Orbit' },
            blocks: [{ type: 'text', text: 'Pack light!' }],
          },
        ],
        memories: [],
        nextCursor: after ? null : 'msg_1',
        hasMore: !after,
        exportsUsedToday: exportsUsed,
        exportsLimitPerDay: EXPORTS_PER_DAY,
      };
    },

    async requestAccountDeletion({ alsoDeleteMessages, nowMs }): Promise<DeleteAccountResponse> {
      deletionStatus = 'pending_deletion';
      savedAlsoDeleteMessages = alsoDeleteMessages;
      deleteAtIso = new Date(nowMs + DELETION_GRACE_DAYS * 86_400_000).toISOString();
      return {
        status: 'pending_deletion',
        deleteAt: deleteAtIso,
        alsoDeleteMessages,
        graceDays: DELETION_GRACE_DAYS,
      };
    },

    async cancelAccountDeletion(): Promise<CancelDeleteAccountResponse> {
      deletionStatus = 'active';
      deleteAtIso = null;
      savedAlsoDeleteMessages = false;
      return { status: 'active', deleteAt: null };
    },
  };

  const router = createAccountDataRouter({
    store,
    authMiddleware: makeFakeAuth('u1'),
    nowFn: () => fixedNow,
  });

  const srv = await startTestApp(router);
  try {
    // 1. Export profile succeeds
    const r1 = await fetch(`${srv.baseUrl}/api/export/profile`);
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as { ok: boolean; data: ExportProfileResponse };
    assert.equal(j1.ok, true);
    assert.equal(j1.data.note, EXPORT_DATA_COPY);
    assert.equal(j1.data.exportsUsedToday, 1);

    // 2. Export chat page 1 & page 2 with cursor
    const r2 = await fetch(`${srv.baseUrl}/api/export/chat/chat_trip`);
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as { ok: boolean; data: ExportChatResponse };
    assert.equal(j2.data.hasMore, true);
    assert.equal(j2.data.nextCursor, 'msg_1');
    assert.equal(j2.data.messages[0].sender.aiName, 'Orbit');

    const r3 = await fetch(`${srv.baseUrl}/api/export/chat/chat_trip?after=msg_1`);
    assert.equal(r3.status, 200);
    const j3 = (await r3.json()) as { ok: boolean; data: ExportChatResponse };
    assert.equal(j3.data.hasMore, false);
    assert.equal(j3.data.nextCursor, null);

    // 3. 4th export same day hits EXPORTS_PER_DAY=3 rate limit
    const r4 = await fetch(`${srv.baseUrl}/api/export/profile`);
    assert.equal(r4.status, 429);

    // 4. Invalid chatId rejected with 400
    const rBad = await fetch(`${srv.baseUrl}/api/export/chat/bad..id`);
    assert.equal(rBad.status, 400);

    // 5. Delete account requires confirm === 'DELETE'
    const rDelBad = await fetch(`${srv.baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'nope' }),
    });
    assert.equal(rDelBad.status, 400);

    // 6. Delete account succeeds with alsoDeleteMessages defaulting to false
    const rDelOk = await fetch(`${srv.baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(rDelOk.status, 200);
    const jDel = (await rDelOk.json()) as { ok: boolean; data: DeleteAccountResponse };
    assert.equal(jDel.data.status, 'pending_deletion');
    assert.equal(jDel.data.alsoDeleteMessages, false);
    assert.equal(deletionStatus, 'pending_deletion');
    assert.equal(savedAlsoDeleteMessages, false);

    // 7. Cancel deletion restores active state
    const rCancel = await fetch(`${srv.baseUrl}/api/account/delete/cancel`, {
      method: 'POST',
    });
    assert.equal(rCancel.status, 200);
    const jCancel = (await rCancel.json()) as { ok: boolean; data: CancelDeleteAccountResponse };
    assert.equal(jCancel.data.status, 'active');
    assert.equal(jCancel.data.deleteAt, null);
    assert.equal(deletionStatus, 'active');
  } finally {
    await srv.close();
  }
});

test('createRequireAuth rejects deleted accounts (403) and Firestore-revoked tokens (401) while accepting fresh tokens', async () => {
  const middleware = createRequireAuth({
    verifyIdToken: async (token) => {
      if (token === 'deleted_tok') {
        return { uid: 'u_deleted', email: 'd@example.com', email_verified: true, auth_time: 1000 };
      }
      if (token === 'revoked_tok') {
        return { uid: 'u_revoked', email: 'r@example.com', email_verified: true, auth_time: 1000 };
      }
      return { uid: 'u_revoked', email: 'r@example.com', email_verified: true, auth_time: 2000 };
    },
    loadUserAuthState: async (uid) => {
      if (uid === 'u_deleted') {
        return { banned: false, deleted: true, tokensRevokedAtMs: null };
      }
      return { banned: false, deleted: false, tokensRevokedAtMs: 1_500_000 };
    },
  });

  const runMiddleware = (token: string) =>
    new Promise<{ err: unknown; uid?: string }>((resolve) => {
      const req = { headers: { authorization: `Bearer ${token}` } } as unknown as AuthenticatedRequest;
      middleware(req, {} as Response, (err?: unknown) => resolve({ err, uid: req.uid }));
    });

  const resDeleted = await runMiddleware('deleted_tok');
  assert.ok(resDeleted.err instanceof AppError);
  assert.equal((resDeleted.err as AppError).code, 'account_deleted');
  assert.equal((resDeleted.err as AppError).status, 403);

  const resRevoked = await runMiddleware('revoked_tok');
  assert.ok(resRevoked.err instanceof AppError);
  assert.equal((resRevoked.err as AppError).code, 'unauthenticated');
  assert.equal((resRevoked.err as AppError).status, 401);

  const resFresh = await runMiddleware('fresh_tok');
  assert.equal(resFresh.err, undefined);
  assert.equal(resFresh.uid, 'u_revoked');
});

test('gateway callModel immediately stops AIs when owner status is pending_deletion', async () => {
  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_pending_owner',
          purpose: 'reply',
          system: 'Help',
          messages: [{ role: 'user', text: 'Hi' }],
          maxTokens: 100,
        },
        {
          store: {
            loadAiContext: async () => ({
              aiId: 'ai_pending_owner',
              aiStatus: 'active',
              ownerStatus: 'pending_deletion',
              ownerBanned: false,
              ownerTz: 'UTC',
              aiPublic: {
                ownerId: 'u_leaving',
                name: 'Orbit',
                role: 'Helper',
                about: 'Helps',
                model: 'gemini-3.5-flash-lite',
                provider: 'hai',
                avatarSeed: 'orbit',
                listed: false,
                createdAt: FAKE_TS,
              },
              aiPrivate: {
                ownerId: 'u_leaving',
                provider: 'hai',
                keyId: null,
                personalityId: 'concise',
                dailyLimit: 100,
                warnAtPercent: 85,
                maxTokens: 1024,
                memoryDefault: true,
                defaultTrigger: 'mention',
                whoCanAsk: 'me',
                alwaysApprovedUids: [],
                status: 'ok',
                error: null,
                resetsAt: null,
                privateChatId: null,
                createdAt: FAKE_TS,
              },
              keyMeta: null,
            }),
            recordAuthFailure: async () => {},
            recordKeyFailure: async () => ({ failures: 0, breakerUntilMs: null }),
            resetKeyBreaker: async () => {},
            recordUsageSuccess: async () => ({ messagesToday: 0 }),
          },
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, 'ai_owner_inactive');
      assert.equal(err.status, 403);
      return true;
    }
  );
});
