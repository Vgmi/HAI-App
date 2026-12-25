import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MODEL_ALLOWLIST,
  MODEL_PRICES,
  PERSONALITY_INSTRUCTIONS_MAX_CHARS,
  PLATFORM_AI_ENABLED,
  PLANS,
} from '../../src/config';
import {
  BUILTIN_PERSONALITIES,
  buildUsageDayRange,
  clampDailyLimit,
  cleanText,
  computeAiRuntimeState,
  computeEstimatedCostUsd,
  createAiSchema,
  createPersonalitySchema,
  getAdminUids,
  isAllowedModel,
} from './aiValidation';

test('config defines MODEL_ALLOWLIST for all four providers with cheaper and stronger models', () => {
  assert.equal(PLATFORM_AI_ENABLED, true);
  for (const provider of ['openai', 'anthropic', 'google', 'hai'] as const) {
    assert.ok(MODEL_ALLOWLIST[provider].length >= 2, `${provider} should have at least 2 models`);
    for (const model of MODEL_ALLOWLIST[provider]) {
      assert.ok(
        model in MODEL_PRICES,
        `MODEL_PRICES should include an entry for ${provider}/${model}`
      );
      assert.equal(typeof MODEL_PRICES[model].inputPerMillion, 'number');
      assert.equal(typeof MODEL_PRICES[model].outputPerMillion, 'number');
    }
  }
});

test('BUILTIN_PERSONALITIES includes all 5 required personalities under 1,500 chars', () => {
  const names = BUILTIN_PERSONALITIES.map((p) => p.name);
  assert.deepEqual(names, [
    'Concise',
    'Planner',
    'Editor',
    'Patient tutor',
    "Devil's advocate",
  ]);
  for (const p of BUILTIN_PERSONALITIES) {
    assert.ok(p.instructions.length > 10);
    assert.ok(p.instructions.length <= PERSONALITY_INSTRUCTIONS_MAX_CHARS);
    assert.equal(p.builtin, true);
  }
});

test('cleanText strips control characters and normalises whitespace', () => {
  assert.equal(cleanText('  Atlas\t\n\x07  Helper  '), 'Atlas Helper');
  assert.equal(cleanText('Line 1\r\n\r\n\r\nLine 2\x00', true), 'Line 1\n\nLine 2');
});

test('clampDailyLimit enforces plan ceilings and minimum of 1', () => {
  assert.equal(clampDailyLimit(500, 'free'), PLANS.free.messagesPerDay);
  assert.equal(clampDailyLimit(500, 'plus'), 500);
  assert.equal(clampDailyLimit(5000, 'plus'), PLANS.plus.messagesPerDay);
  assert.equal(clampDailyLimit(0, 'free'), 1);
  assert.equal(clampDailyLimit(-20, 'plus'), 1);
});

test('isAllowedModel rejects models outside the chosen provider allowlist', () => {
  assert.equal(isAllowedModel('hai', MODEL_ALLOWLIST.hai[0]), true);
  assert.equal(isAllowedModel('openai', MODEL_ALLOWLIST.openai[1]), true);
  assert.equal(isAllowedModel('openai', MODEL_ALLOWLIST.anthropic[0]), false);
  assert.equal(isAllowedModel('hai', 'unknown-model-x'), false);
});

test('createAiSchema validates name length, about length, and provider/model pair', () => {
  const valid = createAiSchema.safeParse({
    name: '  Atlas\tPlanner ',
    role: 'Coordinator',
    about: 'Helps organise tasks',
    provider: 'hai',
    model: MODEL_ALLOWLIST.hai[0],
    personalityId: 'builtin_planner',
    dailyLimit: 250,
    memoryDefault: true,
    defaultTrigger: 'mention',
    whoCanAsk: 'chats',
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.name, 'Atlas Planner');
  }

  const badModel = createAiSchema.safeParse({
    name: 'Atlas',
    role: 'Coordinator',
    provider: 'anthropic',
    model: MODEL_ALLOWLIST.openai[0],
    personalityId: 'builtin_concise',
    dailyLimit: 50,
    memoryDefault: false,
    defaultTrigger: 'mention',
    whoCanAsk: 'me',
  });
  assert.equal(badModel.success, false);

  const tooLongName = createAiSchema.safeParse({
    name: 'A'.repeat(31),
    role: 'Helper',
    provider: 'hai',
    model: MODEL_ALLOWLIST.hai[0],
    personalityId: 'builtin_concise',
    dailyLimit: 50,
    memoryDefault: false,
    defaultTrigger: 'mention',
    whoCanAsk: 'me',
  });
  assert.equal(tooLongName.success, false);
});

test('createPersonalitySchema enforces 1,500 character instruction ceiling', () => {
  const ok = createPersonalitySchema.safeParse({
    name: 'Calm Coach',
    desc: 'Structured feedback',
    instructions: 'Be clear and encouraging.',
  });
  assert.equal(ok.success, true);

  const tooLong = createPersonalitySchema.safeParse({
    name: 'Too Verbose',
    desc: 'Overflow',
    instructions: 'x'.repeat(1501),
  });
  assert.equal(tooLong.success, false);
});

test('computeAiRuntimeState derives ok, limit, error, and reset countdown cleanly', () => {
  const now = Date.UTC(2026, 4, 10, 18, 30, 0); // 5h 30m before UTC midnight

  const okState = computeAiRuntimeState(
    { dailyLimit: 100, status: 'ok', error: null, resetsAt: null },
    { messages: 40 },
    now
  );
  assert.equal(okState.status, 'ok');
  assert.equal(okState.usedToday, 40);
  assert.equal(okState.resets, 'in 5h 30m');

  const limitState = computeAiRuntimeState(
    { dailyLimit: 100, status: 'ok', error: null, resetsAt: null },
    { messages: 100 },
    now
  );
  assert.equal(limitState.status, 'limit');

  const errorState = computeAiRuntimeState(
    { dailyLimit: 100, status: 'error', error: 'Key rejected', resetsAt: null },
    { messages: 12 },
    now
  );
  assert.equal(errorState.status, 'error');
  assert.equal(errorState.error, 'Key rejected');
});

test('computeEstimatedCostUsd and buildUsageDayRange produce deterministic estimates', () => {
  const cost = computeEstimatedCostUsd('gemini-2.5-flash', 1_000_000, 1_000_000);
  assert.equal(cost, 0.75);
  assert.equal(computeEstimatedCostUsd('nonexistent-model', 1000, 1000), 0);

  const days = buildUsageDayRange(7, Date.UTC(2026, 4, 10, 12, 0, 0));
  assert.equal(days.length, 7);
  assert.equal(days[0].date, '2026-05-04');
  assert.equal(days[6].date, '2026-05-10');
});

test('getAdminUids parses comma-separated env values', () => {
  const admins = getAdminUids('uid_admin_1, uid_admin_2 , ');
  assert.equal(admins.has('uid_admin_1'), true);
  assert.equal(admins.has('uid_admin_2'), true);
  assert.equal(admins.has('uid_regular'), false);
});
