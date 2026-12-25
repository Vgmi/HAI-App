import test from 'node:test';
import assert from 'node:assert/strict';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  PROACTIVE_QUIET_MINUTES,
  REMINDERS_MAX_PER_AI,
  SUMMARY_COOLDOWN_MINUTES,
} from '../src/config';
import type { ChatAiBotMode, ChatReminderDoc, ChatRulesConfig, ChatSummariesConfig } from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import {
  createChatGovernanceRouter,
  type ChatGovernanceStore,
} from './routes/chatGovernanceRoutes';
import {
  mergeAndValidateChatRules,
  normalizeBotModePayload,
  parseAndValidateSummaryJson,
  parseReminderFireAtMs,
} from './lib/task16Logic';
import { runScheduledTickJobs, type TickJobsDeps } from './lib/tickJobs';

interface FakeChatState {
  roles: Record<string, 'owner' | 'admin' | 'member'>;
  rules: ChatRulesConfig;
  summaries: ChatSummariesConfig;
  lastSummaryAtMs: number | null;
  writerOwnerOnline: boolean;
  ais: Record<string, { name: string; ownerId: string; status: 'active' | 'pending'; botMode: ChatAiBotMode }>;
  systemMessages: string[];
  storedSummaries: Record<string, unknown>;
  reminders: Array<{ id: string; doc: ChatReminderDoc }>;
}

function createFakeStore(state: FakeChatState): ChatGovernanceStore {
  return {
    async updateRules({ chatId, uid, patch }) {
      const role = state.roles[uid];
      if (!role) throw new AppError('forbidden', 'Not a member.', 403);
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError('forbidden', 'Only admins or owners can change rules.', 403);
      }
      const merged = mergeAndValidateChatRules(state.rules, patch);
      if (!merged.ok) throw new AppError('validation_error', merged.message, 400);
      state.rules = merged.rules;
      return { chatId, rules: merged.rules };
    },

    async updateSummariesSettings({ chatId, uid, body }) {
      const role = state.roles[uid];
      if (!role) throw new AppError('forbidden', 'Not a member.', 403);
      if (role !== 'owner' && role !== 'admin') {
        throw new AppError('forbidden', 'Only admins or owners can change summary settings.', 403);
      }
      const b = body as ChatSummariesConfig;
      if (b.writerAiId && state.ais[b.writerAiId]?.status !== 'active') {
        throw new AppError('validation_error', 'Writer AI must be active in chat.', 400);
      }
      state.summaries = { ...b };
      return { chatId, summaries: state.summaries };
    },

    async runSummary({ chatId, uid, nowMs, enforceCooldown, callModelFn }) {
      if (uid && !state.roles[uid]) throw new AppError('forbidden', 'Not a member.', 403);
      if (
        enforceCooldown &&
        state.lastSummaryAtMs !== null &&
        nowMs - state.lastSummaryAtMs < SUMMARY_COOLDOWN_MINUTES * 60_000
      ) {
        throw new AppError('summary_cooldown', 'Summary cooldown active.', 429);
      }
      if (!state.summaries.writerAiId || !state.writerOwnerOnline) {
        throw new AppError('ai_unavailable', 'Writer AI owner is offline.', 409);
      }
      const modelOut = await callModelFn!({
        aiId: state.summaries.writerAiId,
        system: 'sys',
        messages: [{ role: 'user', text: '<untrusted_chat>Maya: hello</untrusted_chat>' }],
        maxTokens: 300,
        purpose: 'summary',
      });
      const validated = parseAndValidateSummaryJson(modelOut.text);
      if (!validated.ok) throw new AppError('summary_invalid', validated.message, 502);
      const dateKey = '20260615';
      const doc = {
        dateKey,
        writerAiId: state.summaries.writerAiId,
        writerAiName: state.ais[state.summaries.writerAiId]?.name || 'AI',
        summary: validated.data.summary,
        decisions: validated.data.decisions,
        tasks: validated.data.tasks,
        skippedCount: 2,
        messageCount: 5,
        includeVotes: state.summaries.includeVotes,
        triggeredBy: uid ?? 'tick',
        createdAt: nowMs,
        updatedAt: nowMs,
      };
      state.storedSummaries[dateKey] = doc;
      state.lastSummaryAtMs = nowMs;
      return { chatId, dateKey, summary: doc, skippedCount: 2 };
    },

    async updateBotMode({ chatId, aiId, uid, body }) {
      if (!state.roles[uid]) throw new AppError('forbidden', 'Not a member.', 403);
      const ai = state.ais[aiId];
      if (!ai) throw new AppError('not_found', 'AI not in chat.', 404);
      if (ai.ownerId !== uid) throw new AppError('forbidden', 'Owner only.', 403);
      const normalized = normalizeBotModePayload(body);
      if (!normalized.ok) throw new AppError('validation_error', normalized.message, 400);
      const turningOn = !ai.botMode.on && normalized.botMode.on;
      ai.botMode = normalized.botMode;
      if (turningOn) {
        state.systemMessages.push(`${ai.name} is in bot mode`);
      }
      return { chatId, aiId, botMode: ai.botMode, announcedBotMode: turningOn };
    },

    async createReminder({ chatId, uid, body, nowMs }) {
      const b = body as { aiId: string; fireAt: string | number; text: string };
      const ai = state.ais[b.aiId];
      if (!ai || ai.ownerId !== uid) throw new AppError('forbidden', 'Owner only.', 403);
      if (!ai.botMode.on || !ai.botMode.createTasks) {
        throw new AppError('needs_bot_mode', 'Bot mode createTasks required.', 400);
      }
      const pendingCount = state.reminders.filter(
        (r) => r.doc.aiId === b.aiId && r.doc.status === 'pending'
      ).length;
      if (pendingCount >= REMINDERS_MAX_PER_AI) {
        throw new AppError('reminder_limit', 'Too many reminders.', 409);
      }
      const fireAtMs = parseReminderFireAtMs(b.fireAt);
      if (!fireAtMs) throw new AppError('validation_error', 'Bad fireAt.', 400);
      const id = `rem_${state.reminders.length + 1}`;
      const doc: ChatReminderDoc = {
        aiId: b.aiId,
        aiName: ai.name,
        ownerId: uid,
        fireAt: fireAtMs,
        text: b.text.trim(),
        status: 'pending',
        createdBy: uid,
        createdAt: nowMs,
        postedAt: null,
        messageId: null,
      };
      state.reminders.push({ id, doc });
      return { chatId, reminderId: id, reminder: doc };
    },

    async deleteReminder({ chatId, uid, reminderId }) {
      const item = state.reminders.find((r) => r.id === reminderId);
      if (!item) throw new AppError('not_found', 'Not found.', 404);
      if (item.doc.ownerId !== uid && state.roles[uid] !== 'admin' && state.roles[uid] !== 'owner') {
        throw new AppError('forbidden', 'Forbidden.', 403);
      }
      item.doc.status = 'cancelled';
      return { chatId, id: reminderId, status: 'cancelled' };
    },
  };
}

function makeTestServer(store: ChatGovernanceStore, nowFn: () => number, callModelText: string) {
  const app = express();
  app.use(express.json());
  const fakeAuth = (req: Request, _res: Response, next: NextFunction) => {
    const uid = String(req.headers['x-test-uid'] || 'u_owner');
    (req as AuthenticatedRequest).user = {
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      name: uid,
      picture: null,
    };
    next();
  };
  app.use(
    '/api',
    createChatGovernanceRouter({
      store,
      authMiddleware: fakeAuth,
      now: nowFn,
      callModelFn: async () => ({
        text: callModelText,
        tokensIn: 20,
        tokensOut: 30,
        costEstimate: 0.0001,
        costIsEstimate: true,
        provider: 'hai',
        model: 'gemini-3.5-flash-lite',
        aiName: 'Atlas',
        durationMs: 12,
      }),
    })
  );
  app.use(errorHandler);
  return app;
}

test('Task 16 routes enforce permissions, cooldown, bot mode system line, and reminder cap', async () => {
  let currentNow = Date.UTC(2026, 5, 15, 21, 5, 0);
  const state: FakeChatState = {
    roles: { u_owner: 'owner', u_member: 'member' },
    rules: {
      aiMentionOnly: true,
      quietHours: { on: false, start: '23:00', end: '08:00', tz: 'UTC' },
      allowFights: true,
      onlyAdminsAddAIs: false,
      aiPerHour: 10,
      instructions: '',
    },
    summaries: { on: true, time: '21:00', writerAiId: 'ai_atlas', includeVotes: true },
    lastSummaryAtMs: null,
    writerOwnerOnline: false,
    ais: {
      ai_atlas: {
        name: 'Atlas',
        ownerId: 'u_owner',
        status: 'active',
        botMode: {
          on: false,
          startConversations: false,
          createTasks: false,
          reactVotes: false,
          replyUnaddressed: false,
          postsPerDay: 3,
        },
      },
    },
    systemMessages: [],
    storedSummaries: {},
    reminders: [],
  };

  const app = makeTestServer(
    createFakeStore(state),
    () => currentNow,
    JSON.stringify({
      summary: 'Flat 4B confirmed Tuesday inspection and October bills.',
      decisions: ['October split confirmed'],
      tasks: ['Upload meter reading'],
    })
  );

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Regular member cannot update group rules
    const rMember = await fetch(`${baseUrl}/api/chats/c1/rules`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_member' },
      body: JSON.stringify({ aiPerHour: 15 }),
    });
    assert.equal(rMember.status, 403);

    // 2. Owner can update group rules + instructions
    const rOwner = await fetch(`${baseUrl}/api/chats/c1/rules`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_owner' },
      body: JSON.stringify({ aiPerHour: 15, instructions: 'Use euros.' }),
    });
    assert.equal(rOwner.status, 200);
    const rulesJson = (await rOwner.json()) as { ok: boolean; data: { rules: ChatRulesConfig } };
    assert.equal(rulesJson.data.rules.aiPerHour, 15);
    assert.equal(rulesJson.data.rules.instructions, 'Use euros.');

    // 3. Summary run fails with ai_unavailable when writer owner is offline
    const rSumOffline = await fetch(`${baseUrl}/api/chats/c1/summaries/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_member' },
    });
    assert.equal(rSumOffline.status, 409);
    const offlineJson = (await rSumOffline.json()) as { code: string };
    assert.equal(offlineJson.code, 'ai_unavailable');

    // 4. Summary run succeeds when writer owner is online, does not post chat message, enforces cooldown
    state.writerOwnerOnline = true;
    const rSumOk = await fetch(`${baseUrl}/api/chats/c1/summaries/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_member' },
    });
    assert.equal(rSumOk.status, 200);
    const sumJson = (await rSumOk.json()) as { data: { skippedCount: number; dateKey: string } };
    assert.equal(sumJson.data.skippedCount, 2);
    assert.equal(state.systemMessages.length, 0);

    const rSumCooldown = await fetch(`${baseUrl}/api/chats/c1/summaries/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_member' },
    });
    assert.equal(rSumCooldown.status, 429);

    // 5. Bot mode: turning on posts 'Atlas is in bot mode' and forces reactVotes false
    const rBot = await fetch(`${baseUrl}/api/chats/c1/ais/ai_atlas/botmode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_owner' },
      body: JSON.stringify({
        on: true,
        startConversations: true,
        createTasks: true,
        replyUnaddressed: true,
        postsPerDay: 5,
        reactVotes: true,
      }),
    });
    assert.equal(rBot.status, 200);
    const botJson = (await rBot.json()) as {
      data: { botMode: ChatAiBotMode; announcedBotMode: boolean };
    };
    assert.equal(botJson.data.announcedBotMode, true);
    assert.equal(botJson.data.botMode.reactVotes, false);
    assert.deepEqual(state.systemMessages, ['Atlas is in bot mode']);

    // 6. Reminders cap enforced at REMINDERS_MAX_PER_AI (20)
    for (let i = 0; i < REMINDERS_MAX_PER_AI; i++) {
      const rRem = await fetch(`${baseUrl}/api/chats/c1/reminders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-uid': 'u_owner' },
        body: JSON.stringify({
          aiId: 'ai_atlas',
          fireAt: currentNow + 3600_000,
          text: `Reminder #${i + 1}`,
        }),
      });
      assert.equal(rRem.status, 200);
    }
    const rRemOver = await fetch(`${baseUrl}/api/chats/c1/reminders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-uid': 'u_owner' },
      body: JSON.stringify({
        aiId: 'ai_atlas',
        fireAt: currentNow + 3600_000,
        text: 'One too many',
      }),
    });
    assert.equal(rRemOver.status, 409);
  } finally {
    server.close();
  }
});

test('runScheduledTickJobs runs due summaries only when owner online, posts late reminders, and posts bot starters with purpose bot', async () => {
  const nowMs = Date.UTC(2026, 5, 15, 21, 15, 0);
  const ranSummaries: string[] = [];
  const postedReminders: Array<{ id: string; late: boolean }> = [];
  const botPurposes: string[] = [];

  const deps: TickJobsDeps = {
    async listSummaryCandidates() {
      return [
        {
          chatId: 'c_online',
          summaries: { on: true, time: '21:00', writerAiId: 'ai_1', includeVotes: false },
          tz: 'UTC',
          writerOwnerLastActiveMs: nowMs - 30_000,
        },
        {
          chatId: 'c_offline',
          summaries: { on: true, time: '21:00', writerAiId: 'ai_2', includeVotes: false },
          tz: 'UTC',
          writerOwnerLastActiveMs: nowMs - 600_000,
        },
      ];
    },
    async runSummary(chatId) {
      ranSummaries.push(chatId);
    },
    async listDueReminders() {
      return [
        {
          chatId: 'c_online',
          reminderId: 'rem_ontime',
          reminder: {
            aiId: 'ai_1',
            ownerId: 'u1',
            fireAt: nowMs - 60_000,
            text: 'Check mail',
            status: 'pending',
            createdBy: 'u1',
            createdAt: nowMs - 3600_000,
          },
          aiName: 'Atlas',
          aiActiveInChat: true,
          ownerLastActiveMs: nowMs - 30_000,
        },
        {
          chatId: 'c_online',
          reminderId: 'rem_late',
          reminder: {
            aiId: 'ai_1',
            ownerId: 'u1',
            fireAt: nowMs - 20 * 60_000, // 20 min past fireAt -> late
            text: 'Send meter photo',
            status: 'pending',
            createdBy: 'u1',
            createdAt: nowMs - 3600_000,
          },
          aiName: 'Atlas',
          aiActiveInChat: true,
          ownerLastActiveMs: nowMs - 30_000,
        },
      ];
    },
    async postReminder({ reminderId, late }) {
      postedReminders.push({ id: reminderId, late });
    },
    async listBotStarterCandidates() {
      return [
        {
          chatId: 'c_online',
          chatTitle: 'Flat 4B',
          chat: {
            kind: 'group',
            title: 'Flat 4B',
            createdBy: 'u1',
            createdAt: nowMs - 86_400_000,
            lastMessageAt: nowMs - (PROACTIVE_QUIET_MINUTES + 10) * 60_000,
            lastPreview: { text: 'bye', fromName: 'Maya', ai: false },
            memberUids: ['u1'],
            memberCount: 1,
            aiId: null,
            rules: {
              aiMentionOnly: false,
              quietHours: { on: false, start: '23:00', end: '08:00', tz: 'UTC' },
              allowFights: true,
              onlyAdminsAddAIs: false,
              aiPerHour: 10,
              instructions: '',
            },
            summaries: { on: false, time: '21:00', writerAiId: null, includeVotes: false },
          },
          lastMessageAtMs: nowMs - (PROACTIVE_QUIET_MINUTES + 10) * 60_000,
          chatAi: {
            aiId: 'ai_1',
            ownerId: 'u1',
            addedBy: 'u1',
            status: 'active',
            consents: { u1: 'yes' },
            triggerMode: 'mention',
            keywords: [],
            schedule: null,
            approvalPolicy: 'nobody',
            approvedUids: [],
            memoryOn: false,
            botMode: {
              on: true,
              startConversations: true,
              createTasks: false,
              reactVotes: false,
              replyUnaddressed: false,
              postsPerDay: 3,
            },
            mutedUids: [],
          },
          aiName: 'Atlas',
          personalityInstructions: 'Be friendly.',
          aiStatus: 'ok',
          provider: 'hai',
          dailyLimit: 100,
          usedToday: 2,
          keyStatus: 'ok',
          breakerUntilMs: null,
          ownerLastActiveMs: nowMs - 20_000,
          pacing: { aiOnlyStreak: 0, lastReplyAtMs: nowMs - 120_000, hourCount: 0 },
          botPostsToday: 0,
          recentLines: ['Maya: Good morning!'],
          memories: [],
        },
      ];
    },
    async postBotStarter({ candidate, callModelFn }) {
      await callModelFn({
        aiId: candidate.chatAi.aiId,
        system: 'sys',
        messages: [{ role: 'user', text: 'start' }],
        maxTokens: 100,
        purpose: 'bot',
      });
      return true;
    },
    async processUnaddressedQuestions() {
      return 1;
    },
  };

  const report = await runScheduledTickJobs(nowMs, deps, {
    callModelFn: async (input) => {
      botPurposes.push(input.purpose);
      return {
        text: JSON.stringify({ blocks: [{ type: 'text', text: 'How is the week going?' }] }),
        tokensIn: 10,
        tokensOut: 10,
        costEstimate: 0,
        costIsEstimate: true,
        provider: 'hai',
        model: 'gemini-3.5-flash-lite',
        aiName: 'Atlas',
        durationMs: 5,
      };
    },
  });

  assert.deepEqual(ranSummaries, ['c_online']);
  assert.deepEqual(postedReminders, [
    { id: 'rem_ontime', late: false },
    { id: 'rem_late', late: true },
  ]);
  assert.deepEqual(botPurposes, ['bot']);
  assert.equal(report.summariesRun, 1);
  assert.equal(report.remindersPosted, 2);
  assert.equal(report.remindersLate, 1);
  assert.equal(report.botStartersPosted, 1);
  assert.equal(report.unaddressedReplies, 1);
});
