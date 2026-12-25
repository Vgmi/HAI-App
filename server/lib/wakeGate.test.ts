import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIXED_GATE_NOW_MS,
  evaluateWake,
  isInQuietHours,
  matchesAnyWholeWordKeyword,
  runGateScenarios,
  type WakeGateInput,
} from './wakeGate';
import {
  buildApprovalSnippet,
  buildReplyApprovalId,
  computePacingFromRecentMessages,
  extractVisibleMessageText,
  type LoadedWakeCandidate,
} from './loadWakeInput';
import { afterSend } from './afterSend';
import type { StoredMessageWithId } from '../../src/types';

function makeBaseInput(): WakeGateInput {
  return {
    chat: {
      id: 'chat_1',
      kind: 'group',
      rules: {
        aiMentionOnly: false,
        quietHours: { on: false, start: '22:00', end: '07:00', tz: 'UTC' },
        aiPerHour: 20,
      },
    },
    message: {
      id: 'msg_1',
      kind: 'msg',
      senderId: 'u_maya',
      aiId: null,
      deleted: false,
      text: '@Atlas can you summarize the notes?',
      mentions: ['Atlas'],
      askAiId: null,
      replyToAiId: null,
    },
    chatAi: {
      aiId: 'ai_atlas',
      aiName: 'Atlas',
      ownerId: 'u_lena',
      status: 'active',
      consents: { u_lena: 'yes', u_maya: 'yes' },
      triggerMode: 'mention',
      keywords: [],
      schedule: null,
      approvalPolicy: 'nobody',
      approvedUids: [],
      botMode: { on: false, replyUnaddressed: false },
    },
    ai: {
      status: 'active',
      provider: 'hai',
      dailyLimit: 100,
      usedToday: 5,
      keyStatus: 'ok',
      breakerUntilMs: null,
      alwaysApprovedUids: [],
    },
    owner: {
      lastActiveAtMs: FIXED_GATE_NOW_MS - 30_000,
    },
    sender: {
      isMember: true,
      banned: false,
      blockedByOwner: false,
    },
    pacing: {
      aiOnlyStreak: 0,
      lastReplyAtMs: FIXED_GATE_NOW_MS - 60_000,
      hourCount: 1,
    },
  };
}

test('runGateScenarios runs all 18 deterministic cases and all PASS', () => {
  const results = runGateScenarios();
  assert.equal(results.length, 18);
  for (const r of results) {
    assert.equal(
      r.pass,
      true,
      `Scenario "${r.name}" failed: expected ${r.expected.decision}/${r.expected.reason}, got ${r.actual.decision}/${r.actual.reason}`
    );
  }
});

test('evaluateWake stops at the first failing check in strict order 1..9', () => {
  // Check 1 beats Check 2 (AI message during quiet hours -> bad_message, not rules_blocked)
  const input1 = makeBaseInput();
  input1.message.aiId = 'ai_other';
  input1.chat.rules.quietHours = { on: true, start: '00:00', end: '23:59', tz: 'UTC' };
  assert.deepEqual(evaluateWake(input1, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'bad_message',
  });

  // Check 2 beats Check 3 (aiMentionOnly without mention on inactive AI -> rules_blocked)
  const input2 = makeBaseInput();
  input2.chat.rules.aiMentionOnly = true;
  input2.message.text = 'hello everyone';
  input2.message.mentions = [];
  input2.chatAi.status = 'pending';
  assert.deepEqual(evaluateWake(input2, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'rules_blocked',
  });

  // Check 4 beats Check 5 (owner offline + daily limit reached -> owner_offline)
  const input3 = makeBaseInput();
  input3.owner.lastActiveAtMs = FIXED_GATE_NOW_MS - 1_000_000;
  input3.ai.usedToday = 100;
  assert.deepEqual(evaluateWake(input3, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'owner_offline',
  });

  // Check 5 limit beats key_error
  const input4 = makeBaseInput();
  input4.ai.usedToday = 100;
  input4.ai.keyStatus = 'error';
  assert.deepEqual(evaluateWake(input4, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'limit',
  });

  // Check 6 sender_blocked beats no_consent
  const input5 = makeBaseInput();
  input5.sender.blockedByOwner = true;
  input5.chatAi.consents = { u_lena: 'yes', u_maya: 'no' };
  assert.deepEqual(evaluateWake(input5, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'sender_blocked',
  });
});

test('built-in HAI Platform AIs remain retryable after transient error status while BYO providers skip with key_error', () => {
  // Built-in HAI AI with prior transient 'error' retries cleanly
  const haiRetry = makeBaseInput();
  haiRetry.ai.provider = 'hai';
  haiRetry.ai.status = 'error';
  assert.deepEqual(evaluateWake(haiRetry, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'reply',
    reason: 'ok',
  });

  // Built-in HAI AI that is deleted is still blocked
  const haiDeleted = makeBaseInput();
  haiDeleted.ai.provider = 'hai';
  haiDeleted.ai.status = 'deleted';
  assert.deepEqual(evaluateWake(haiDeleted, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'key_error',
  });

  // BYO provider AI in 'error' status skips with key_error until owner fixes key
  const byoError = makeBaseInput();
  byoError.ai.provider = 'openai';
  byoError.ai.status = 'error';
  byoError.ai.keyStatus = 'ok';
  assert.deepEqual(evaluateWake(byoError, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'key_error',
  });
});

test('isInQuietHours handles both overnight wrap and same-day windows', () => {
  // Overnight 22:00 - 07:00 UTC
  const at23 = Date.UTC(2026, 4, 10, 23, 15, 0);
  const at03 = Date.UTC(2026, 4, 10, 3, 0, 0);
  const at12 = Date.UTC(2026, 4, 10, 12, 0, 0);
  const overnight = { on: true, start: '22:00', end: '07:00', tz: 'UTC' };
  assert.equal(isInQuietHours(overnight, at23), true);
  assert.equal(isInQuietHours(overnight, at03), true);
  assert.equal(isInQuietHours(overnight, at12), false);

  // Same-day 13:00 - 15:00 UTC
  const sameDay = { on: true, start: '13:00', end: '15:00', tz: 'UTC' };
  assert.equal(isInQuietHours(sameDay, Date.UTC(2026, 4, 10, 14, 0, 0)), true);
  assert.equal(isInQuietHours(sameDay, Date.UTC(2026, 4, 10, 15, 0, 0)), false);
});

test('matchesAnyWholeWordKeyword requires whole-word boundaries (case-insensitive)', () => {
  assert.equal(matchesAnyWholeWordKeyword('Please review the BUDGET!', ['budget']), true);
  assert.equal(matchesAnyWholeWordKeyword('We are budgeting carefully', ['budget']), false);
  assert.equal(matchesAnyWholeWordKeyword('sub-budgeting', ['budget']), false);
  assert.equal(matchesAnyWholeWordKeyword('Check Q4 budget?', ['budget']), true);
});

test('botMode.replyUnaddressed only allows unaddressed ? messages unanswered for 60s when random < 0.2', () => {
  const input = makeBaseInput();
  input.message.text = 'Did anyone bring the keys?';
  input.message.mentions = [];
  input.message.unansweredFor60s = true;
  input.chatAi.triggerMode = 'mention';
  input.chatAi.botMode = { on: true, replyUnaddressed: true };

  // Passes when random < 0.2
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.1), {
    decision: 'reply',
    reason: 'ok',
  });

  // Skips when random >= 0.2
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.2), {
    decision: 'skip',
    reason: 'not_addressed',
  });

  // Skips when not unanswered for 60s
  input.message.unansweredFor60s = false;
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.05), {
    decision: 'skip',
    reason: 'not_addressed',
  });

  // Skips when message does not end with '?'
  input.message.unansweredFor60s = true;
  input.message.text = 'Just chatting casually here';
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.05), {
    decision: 'skip',
    reason: 'not_addressed',
  });

  // Trigger mode 'every' requires botMode.on === true
  input.chatAi.triggerMode = 'every';
  input.chatAi.botMode = { on: false, replyUnaddressed: false };
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'skip',
    reason: 'not_addressed',
  });

  input.chatAi.botMode = { on: true, replyUnaddressed: false };
  assert.deepEqual(evaluateWake(input, FIXED_GATE_NOW_MS, () => 0.5), {
    decision: 'reply',
    reason: 'ok',
  });
});

test('extractVisibleMessageText excludes hidden blocks and buildApprovalSnippet caps at 200 chars', () => {
  const text = extractVisibleMessageText({
    blocks: [
      { id: 'b1', type: 'text', text: 'Visible note' },
      { id: 'b2', type: 'hidden', label: 'Secret', hiddenId: 'hid_1', previewLength: 6 },
    ],
  });
  assert.equal(text, 'Visible note');
  assert.equal(text.includes('Secret'), false);

  const longSnippet = buildApprovalSnippet('a'.repeat(300));
  assert.equal(longSnippet.length, 200);
});

test('computePacingFromRecentMessages counts aiOnlyStreak, hourCount, and lastReplyAtMs accurately', () => {
  const now = FIXED_GATE_NOW_MS;
  const makeMsg = (id: string, aiId: string | null, createdAtMs: number) => ({
    id,
    data: {
      senderId: aiId ? 'u_lena' : 'u_maya',
      aiId,
      kind: 'msg' as const,
      blocks: [],
      replyTo: null,
      clientId: `c_${id}`,
      createdAt: new Date(createdAtMs).toISOString(),
      editedAt: null,
      deletedAt: null,
      aiHandled: true,
    },
  });
  const pacing = computePacingFromRecentMessages(
    [
      makeMsg('m_cur', null, now),
      makeMsg('m1', 'ai_atlas', now - 10_000),
      makeMsg('m2', 'ai_sage', now - 20_000),
      makeMsg('m3', null, now - 30_000),
      makeMsg('m4', 'ai_atlas', now - 3_700_000),
    ],
    'm_cur',
    'ai_atlas',
    now,
    null
  );
  assert.equal(pacing.aiOnlyStreak, 2);
  assert.equal(pacing.hourCount, 2);
  assert.equal(pacing.lastReplyAtMs, now - 10_000);
});

test('runAfterSend creates approval once per messageId on approval decision and never calls a model', async () => {
  const createdApprovals = new Map<string, { ownerId: string; snippet: string }>();
  const scheduledReplies: Array<{ chatId: string; messageId: string; aiId: string }> = [];

  const approvalCandidate: LoadedWakeCandidate = {
    aiId: 'ai_atlas',
    aiName: 'Atlas',
    ownerId: 'u_lena',
    ownerName: 'Lena',
    snippet: '@Atlas compare both vendor quotes',
    input: (() => {
      const inp = makeBaseInput();
      inp.chatAi.approvalPolicy = 'everyone';
      return inp;
    })(),
  };

  const replyCandidate: LoadedWakeCandidate = {
    aiId: 'ai_sage',
    aiName: 'Sage',
    ownerId: 'u_lena',
    ownerName: 'Lena',
    snippet: '@Sage summarize',
    input: (() => {
      const inp = makeBaseInput();
      inp.chatAi.aiId = 'ai_sage';
      inp.chatAi.aiName = 'Sage';
      inp.message.mentions = ['Sage'];
      inp.chatAi.approvalPolicy = 'nobody';
      return inp;
    })(),
  };

  const msg: StoredMessageWithId = {
    id: 'msg_42',
    senderId: 'u_maya',
    aiId: null,
    kind: 'msg',
    blocks: [{ id: 'b1', type: 'text', text: '@Atlas @Sage help' }],
    replyTo: null,
    clientId: 'c_42',
    createdAt: new Date(FIXED_GATE_NOW_MS).toISOString(),
    editedAt: null,
    deletedAt: null,
    aiHandled: false,
  };

  const deps = {
    loadCandidates: async () => [approvalCandidate, replyCandidate],
    createReplyApproval: async (params: {
      messageId: string;
      aiId: string;
      ownerId: string;
      snippet: string;
    }) => {
      const approvalId = buildReplyApprovalId(params.messageId, params.aiId);
      if (createdApprovals.has(approvalId)) {
        return { created: false, approvalId };
      }
      createdApprovals.set(approvalId, { ownerId: params.ownerId, snippet: params.snippet });
      return { created: true, approvalId };
    },
    scheduleReply: async (params: { chatId: string; messageId: string; aiId: string }) => {
      scheduledReplies.push(params);
    },
    now: () => FIXED_GATE_NOW_MS,
    random: () => 0.5,
  };

  // Run twice for the same messageId — approval must be created only once
  const firstRun = await afterSend('chat_1', msg, deps);
  const secondRun = await afterSend('chat_1', msg, deps);

  assert.equal(firstRun.length, 2);
  assert.deepEqual(firstRun[0], {
    aiId: 'ai_atlas',
    decision: 'approval',
    reason: 'approval_required',
    approvalId: 'reply_msg_42_ai_atlas',
  });
  assert.deepEqual(firstRun[1], {
    aiId: 'ai_sage',
    decision: 'reply',
    reason: 'ok',
  });

  // Idempotent: still only 1 approval stored for msg_42/ai_atlas
  assert.equal(createdApprovals.size, 1);
  assert.equal(secondRun[0].approvalId, 'reply_msg_42_ai_atlas');

  // Task 13: scheduleReply stub invoked for reply candidate (no model called)
  assert.equal(scheduledReplies.length, 2);
  assert.equal(scheduledReplies[0].aiId, 'ai_sage');
});
