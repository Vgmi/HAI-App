import {
  AI_COOLDOWN_SECONDS,
  AI_LOOP_LIMIT,
  BOT_UNADDRESSED_CHANCE,
  GROUP_AI_HOURLY_CAP,
  ONLINE_WINDOW_SECONDS,
} from '../../src/config';
import type {
  AiApprovalPolicy,
  AiConsentChoice,
  AiProvider,
  AiScheduleConfig,
  AiTriggerMode,
  ChatAiBotMode,
  ChatAiStatus,
  ChatKind,
  ProviderKeyStatus,
  QuietHoursConfig,
  UserStatus,
} from '../../src/types';
import { isOwnerAccountActive } from './dataExportDeletion';

export type WakeDecisionKind = 'reply' | 'approval' | 'skip';

export type WakeDecisionReason =
  | 'ok'
  | 'bad_message'
  | 'rules_blocked'
  | 'not_member'
  | 'owner_offline'
  | 'limit'
  | 'key_error'
  | 'sender_blocked'
  | 'no_consent'
  | 'loop_limit'
  | 'cooldown'
  | 'group_cap'
  | 'not_addressed'
  | 'approval_required';

export interface WakeDecision {
  decision: WakeDecisionKind;
  reason: WakeDecisionReason;
}

export interface WakeGateInput {
  chat: {
    id: string;
    kind: ChatKind;
    rules: {
      aiMentionOnly: boolean;
      quietHours: QuietHoursConfig & { tz?: string };
      aiPerHour: number;
    };
  };
  message: {
    id: string;
    kind: 'msg' | 'system';
    senderId: string | null;
    aiId: string | null;
    deleted: boolean;
    text: string;
    mentions: string[];
    askAiId: string | null;
    replyToAiId: string | null;
    /** True when at least BOT_UNADDRESSED_WAIT_SECONDS (60s) passed with no reply in the chat. */
    unansweredFor60s?: boolean;
  };
  chatAi: {
    aiId: string;
    aiName: string;
    ownerId: string;
    status: ChatAiStatus;
    consents: Record<string, AiConsentChoice>;
    triggerMode: AiTriggerMode;
    keywords: string[];
    schedule?: AiScheduleConfig | string | null;
    approvalPolicy: AiApprovalPolicy;
    approvedUids: string[];
    botMode: Pick<ChatAiBotMode, 'on' | 'replyUnaddressed'>;
  };
  ai: {
    status: 'active' | 'ok' | 'limit' | 'error' | 'deleted' | 'suspended';
    provider: AiProvider;
    dailyLimit: number;
    usedToday: number;
    keyStatus: ProviderKeyStatus | 'missing';
    breakerUntilMs?: number | null;
    alwaysApprovedUids: string[];
  };
  owner: {
    lastActiveAtMs: number | null;
    status?: UserStatus;
    banned?: boolean;
  };
  sender: {
    isMember: boolean;
    banned: boolean;
    blockedByOwner: boolean;
  };
  pacing: {
    aiOnlyStreak: number;
    lastReplyAtMs: number | null;
    hourCount: number;
  };
}

/**
 * Parses an 'HH:MM' string into minutes since midnight (0..1439).
 */
export function parseTimeToMinutes(hhmm: string | undefined | null): number | null {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Returns minutes since midnight at `nowMs` in the given IANA timezone (falling back to UTC).
 */
export function getMinutesOfDayAt(nowMs: number, tz?: string): number {
  const date = new Date(nowMs);
  if (tz) {
    try {
      const fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
      const parts = fmt.formatToParts(date);
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
      if (Number.isFinite(h) && Number.isFinite(m)) {
        return (h % 24) * 60 + m;
      }
    } catch {
      // Fall back to UTC if timezone string is invalid
    }
  }
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

/**
 * Checks whether `nowMs` falls inside configured quiet hours.
 * Supports both same-day windows (e.g. 13:00..17:00) and overnight windows (e.g. 22:00..07:00).
 */
export function isInQuietHours(
  quietHours: (QuietHoursConfig & { tz?: string }) | undefined | null,
  nowMs: number
): boolean {
  if (!quietHours || !quietHours.on) return false;
  const start = parseTimeToMinutes(quietHours.start);
  const end = parseTimeToMinutes(quietHours.end);
  if (start === null || end === null || start === end) return false;

  const current = getMinutesOfDayAt(nowMs, quietHours.tz);
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight window (e.g. 22:00 -> 07:00)
  return current >= start || current < end;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Checks whether the message explicitly mentions the AI (via parsed mentions array or @name token)
 * or carries ask.aiId equal to the AI's id.
 */
export function isMessageMentioningOrAskingAi(
  message: WakeGateInput['message'],
  aiId: string,
  aiName: string
): boolean {
  if (message.askAiId && message.askAiId === aiId) return true;

  const normName = aiName.trim().toLowerCase();
  if (
    message.mentions.some((m) => {
      const clean = m.trim().replace(/^@+/, '').toLowerCase();
      return clean === aiId.toLowerCase() || (normName.length > 0 && clean === normName);
    })
  ) {
    return true;
  }

  if (normName.length > 0 && message.text) {
    const pattern = new RegExp(`(^|[\\s(])@${escapeRegExp(normName)}(?=$|[\\s.,!?;:)])`, 'i');
    if (pattern.test(message.text)) return true;
  }

  return false;
}

/**
 * Whole-word, case-insensitive keyword matcher for triggerMode === 'keywords'.
 */
export function matchesAnyWholeWordKeyword(text: string, keywords: string[]): boolean {
  if (!text || !Array.isArray(keywords) || keywords.length === 0) return false;
  for (const raw of keywords) {
    const kw = raw.trim();
    if (!kw) continue;
    const escaped = escapeRegExp(kw);
    // Match whole word / phrase bounded by non-word characters or string boundaries
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`, 'iu');
    if (re.test(text)) return true;
  }
  return false;
}

/**
 * Pure check for whether an AI's provider key and status allow a model call.
 * Built-in HAI Platform AIs ('hai') have no personal key to replace, so a prior
 * transient error ('error') remains retryable (and clears on the next success);
 * only 'deleted' or an open circuit breaker blocks them. BYO providers require
 * both keyStatus === 'ok' and status 'active' | 'ok'.
 */
export function isAiKeyAndStatusReady(
  ai: Pick<WakeGateInput['ai'], 'provider' | 'status' | 'keyStatus' | 'breakerUntilMs'>,
  nowMs: number
): boolean {
  if (ai.status === 'suspended' || ai.status === 'deleted') return false;
  const breakerOpen =
    typeof ai.breakerUntilMs === 'number' && ai.breakerUntilMs > nowMs;
  if (breakerOpen) return false;
  if (ai.provider === 'hai') {
    return ai.status === 'active' || ai.status === 'ok' || ai.status === 'error';
  }
  return ai.keyStatus === 'ok' && (ai.status === 'active' || ai.status === 'ok');
}

/**
 * Task 13 PURE wake gate.
 * Touches no database and performs no I/O.
 * Evaluates checks 1 through 9 in strict order and stops at the first failure.
 */
export function evaluateWake(
  input: WakeGateInput,
  now: number,
  random: () => number = Math.random
): WakeDecision {
  const { chat, message, chatAi, ai, owner, sender, pacing } = input;

  // 1. Human message that is not deleted ('bad_message')
  if (
    message.kind !== 'msg' ||
    !message.senderId ||
    Boolean(message.aiId) ||
    message.deleted
  ) {
    return { decision: 'skip', reason: 'bad_message' };
  }

  const mentionedOrAsked = isMessageMentioningOrAskingAi(message, chatAi.aiId, chatAi.aiName);

  // 2. Chat rules allow it: not in quiet hours; and if rules.aiMentionOnly is on, must mention or ask ('rules_blocked')
  if (isInQuietHours(chat.rules.quietHours, now)) {
    return { decision: 'skip', reason: 'rules_blocked' };
  }
  if (chat.kind !== 'ai' && chat.rules.aiMentionOnly && !mentionedOrAsked) {
    return { decision: 'skip', reason: 'rules_blocked' };
  }

  // 3. The AI is active in this chat ('not_member')
  if (chatAi.status !== 'active') {
    return { decision: 'skip', reason: 'not_member' };
  }

  // 4. The AI's owner is active (account active + heartbeat within ONLINE_WINDOW_SECONDS) ('owner_offline')
  if (
    !isOwnerAccountActive(owner.status, owner.banned) ||
    owner.lastActiveAtMs === null ||
    !Number.isFinite(owner.lastActiveAtMs) ||
    now - owner.lastActiveAtMs > ONLINE_WINDOW_SECONDS * 1000
  ) {
    return { decision: 'skip', reason: 'owner_offline' };
  }

  // 5. Daily limit not reached ('limit') and key + status are ok ('key_error')
  if (ai.usedToday >= ai.dailyLimit || ai.status === 'limit') {
    return { decision: 'skip', reason: 'limit' };
  }
  if (!isAiKeyAndStatusReady(ai, now)) {
    return { decision: 'skip', reason: 'key_error' };
  }

  // 6. Sender is a member, not banned, not blocked by owner ('sender_blocked'); consent is 'yes' ('no_consent')
  if (!sender.isMember || sender.banned || sender.blockedByOwner) {
    return { decision: 'skip', reason: 'sender_blocked' };
  }
  if (chatAi.consents[message.senderId] !== 'yes') {
    return { decision: 'skip', reason: 'no_consent' };
  }

  // 7. Loop breaker, cooldown, and group hourly cap
  if (pacing.aiOnlyStreak >= AI_LOOP_LIMIT) {
    return { decision: 'skip', reason: 'loop_limit' };
  }
  if (
    pacing.lastReplyAtMs !== null &&
    Number.isFinite(pacing.lastReplyAtMs) &&
    now - pacing.lastReplyAtMs < AI_COOLDOWN_SECONDS * 1000
  ) {
    return { decision: 'skip', reason: 'cooldown' };
  }
  if (chat.kind === 'group') {
    const effectiveCap = Math.min(GROUP_AI_HOURLY_CAP, Math.max(0, chat.rules.aiPerHour));
    if (pacing.hourCount >= effectiveCap) {
      return { decision: 'skip', reason: 'group_cap' };
    }
  }

  // 8. Is the message addressed to this AI?
  let addressed = false;
  if (chat.kind === 'ai') {
    addressed = true;
  } else if (mentionedOrAsked) {
    addressed = true;
  } else if (chatAi.triggerMode === 'reply' && message.replyToAiId === chatAi.aiId) {
    addressed = true;
  } else if (
    chatAi.triggerMode === 'keywords' &&
    matchesAnyWholeWordKeyword(message.text, chatAi.keywords)
  ) {
    addressed = true;
  } else if (chatAi.triggerMode === 'every' && chatAi.botMode.on) {
    addressed = true;
  }

  if (!addressed) {
    const endsWithQuestion = message.text.trim().endsWith('?');
    const allowUnaddressed = Boolean(
      chatAi.botMode.on &&
        chatAi.botMode.replyUnaddressed &&
        endsWithQuestion &&
        message.unansweredFor60s === true &&
        random() < BOT_UNADDRESSED_CHANCE
    );
    if (!allowUnaddressed) {
      return { decision: 'skip', reason: 'not_addressed' };
    }
  }

  // 9. Approval policy
  if (message.senderId !== chatAi.ownerId) {
    const inChatApproved = chatAi.approvedUids.includes(message.senderId);
    const inAlwaysApproved = ai.alwaysApprovedUids.includes(message.senderId);

    if (chatAi.approvalPolicy === 'everyone' && !inChatApproved) {
      return { decision: 'approval', reason: 'approval_required' };
    }
    if (chatAi.approvalPolicy === 'unapproved' && !inChatApproved && !inAlwaysApproved) {
      return { decision: 'approval', reason: 'approval_required' };
    }
  }

  return { decision: 'reply', reason: 'ok' };
}

export interface BotProactiveCheckInput {
  chat: WakeGateInput['chat'];
  chatAi: Pick<WakeGateInput['chatAi'], 'aiId' | 'ownerId' | 'status' | 'consents'>;
  ai: WakeGateInput['ai'];
  owner: WakeGateInput['owner'];
  pacing: WakeGateInput['pacing'];
}

/**
 * Pure wake-gate checks 2 through 7 for proactive bot conversation starters (Task 16).
 * Check 2: not in quiet hours (and not blocked by mention-only if group restricts unsolicited AI posts).
 * Check 3: AI is active in chat.
 * Check 4: owner is active within ONLINE_WINDOW_SECONDS.
 * Check 5: daily limit not reached, status ok, key ok, breaker closed.
 * Check 6: at least one active consenting member (owner consented 'yes').
 * Check 7: loop breaker, cooldown, and group hourly cap pass.
 */
export function evaluateBotProactiveChecks2To7(
  input: BotProactiveCheckInput,
  now: number
): WakeDecision {
  const { chat, chatAi, ai, owner, pacing } = input;

  // 2. Chat rules allow it: not in quiet hours; if aiMentionOnly is enabled in a group, do not post unsolicited
  if (isInQuietHours(chat.rules.quietHours, now)) {
    return { decision: 'skip', reason: 'rules_blocked' };
  }
  if (chat.kind !== 'ai' && chat.rules.aiMentionOnly) {
    return { decision: 'skip', reason: 'rules_blocked' };
  }

  // 3. AI is active in this chat
  if (chatAi.status !== 'active') {
    return { decision: 'skip', reason: 'not_member' };
  }

  // 4. AI's owner is active (account active + heartbeat within ONLINE_WINDOW_SECONDS)
  if (
    !isOwnerAccountActive(owner.status, owner.banned) ||
    owner.lastActiveAtMs === null ||
    !Number.isFinite(owner.lastActiveAtMs) ||
    now - owner.lastActiveAtMs > ONLINE_WINDOW_SECONDS * 1000
  ) {
    return { decision: 'skip', reason: 'owner_offline' };
  }

  // 5. Daily limit not reached and key + status ok
  if (ai.usedToday >= ai.dailyLimit || ai.status === 'limit') {
    return { decision: 'skip', reason: 'limit' };
  }
  if (!isAiKeyAndStatusReady(ai, now)) {
    return { decision: 'skip', reason: 'key_error' };
  }

  // 6. Owner/member consent intact
  if (chatAi.consents[chatAi.ownerId] !== 'yes') {
    return { decision: 'skip', reason: 'no_consent' };
  }

  // 7. Loop breaker, cooldown, and group hourly cap
  if (pacing.aiOnlyStreak >= AI_LOOP_LIMIT) {
    return { decision: 'skip', reason: 'loop_limit' };
  }
  if (
    pacing.lastReplyAtMs !== null &&
    Number.isFinite(pacing.lastReplyAtMs) &&
    now - pacing.lastReplyAtMs < AI_COOLDOWN_SECONDS * 1000
  ) {
    return { decision: 'skip', reason: 'cooldown' };
  }
  if (chat.kind === 'group') {
    const effectiveCap = Math.min(GROUP_AI_HOURLY_CAP, Math.max(0, chat.rules.aiPerHour));
    if (pacing.hourCount >= effectiveCap) {
      return { decision: 'skip', reason: 'group_cap' };
    }
  }

  return { decision: 'reply', reason: 'ok' };
}

/* ============================================================================
 * Task 13 Developer Page — 18 Deterministic Gate Scenarios (Fixed Clock & Random)
 * ============================================================================ */

/** Fixed deterministic clock: 2026-06-15T14:00:00.000Z (14:00 UTC) */
export const FIXED_GATE_NOW_MS = Date.UTC(2026, 5, 15, 14, 0, 0);

export interface GateScenarioResult {
  id: number;
  name: string;
  expected: WakeDecision;
  actual: WakeDecision;
  pass: boolean;
}

function createBaseScenarioInput(): WakeGateInput {
  return {
    chat: {
      id: 'chat_flat4b',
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
      text: '@Atlas can you summarize our rent split?',
      mentions: ['Atlas'],
      askAiId: null,
      replyToAiId: null,
    },
    chatAi: {
      aiId: 'ai_atlas',
      aiName: 'Atlas',
      ownerId: 'u_lena',
      status: 'active',
      consents: { u_lena: 'yes', u_maya: 'yes', u_stranger: 'yes' },
      triggerMode: 'mention',
      keywords: ['budget', 'invoice'],
      schedule: null,
      approvalPolicy: 'nobody',
      approvedUids: [],
      botMode: { on: false, replyUnaddressed: false },
    },
    ai: {
      status: 'active',
      provider: 'google',
      dailyLimit: 100,
      usedToday: 12,
      keyStatus: 'ok',
      breakerUntilMs: null,
      alwaysApprovedUids: [],
    },
    owner: {
      lastActiveAtMs: FIXED_GATE_NOW_MS - 30_000, // 30s ago (within 180s window)
    },
    sender: {
      isMember: true,
      banned: false,
      blockedByOwner: false,
    },
    pacing: {
      aiOnlyStreak: 0,
      lastReplyAtMs: FIXED_GATE_NOW_MS - 60_000, // 60s ago (> 20s cooldown)
      hourCount: 2,
    },
  };
}

/**
 * Runs all 18 Task 13 gate scenarios with a fixed clock and fixed random function.
 * Never calls any model or touches any database.
 */
export function runGateScenarios(): GateScenarioResult[] {
  const fixedRandom = () => 0.5;

  const specs: Array<{
    name: string;
    build: () => WakeGateInput;
    expected: WakeDecision;
  }> = [
    {
      name: '1. Owner offline',
      build: () => {
        const input = createBaseScenarioInput();
        input.owner.lastActiveAtMs = FIXED_GATE_NOW_MS - (ONLINE_WINDOW_SECONDS + 60) * 1000;
        return input;
      },
      expected: { decision: 'skip', reason: 'owner_offline' },
    },
    {
      name: '2. Limit reached',
      build: () => {
        const input = createBaseScenarioInput();
        input.ai.usedToday = input.ai.dailyLimit;
        return input;
      },
      expected: { decision: 'skip', reason: 'limit' },
    },
    {
      name: '3. Key rejected',
      build: () => {
        const input = createBaseScenarioInput();
        input.ai.keyStatus = 'bad';
        return input;
      },
      expected: { decision: 'skip', reason: 'key_error' },
    },
    {
      name: '4. Chat in quiet hours',
      build: () => {
        const input = createBaseScenarioInput();
        // FIXED_GATE_NOW_MS is 14:00 UTC -> falls inside 13:00..16:00 UTC
        input.chat.rules.quietHours = { on: true, start: '13:00', end: '16:00', tz: 'UTC' };
        return input;
      },
      expected: { decision: 'skip', reason: 'rules_blocked' },
    },
    {
      name: '5. Mention-only rule with unmentioned message',
      build: () => {
        const input = createBaseScenarioInput();
        input.chat.rules.aiMentionOnly = true;
        input.message.text = 'Hello everyone, what time is dinner?';
        input.message.mentions = [];
        input.chatAi.triggerMode = 'keywords';
        input.chatAi.keywords = ['dinner'];
        return input;
      },
      expected: { decision: 'skip', reason: 'rules_blocked' },
    },
    {
      name: '6. Sender without consent',
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.consents.u_maya = 'no';
        return input;
      },
      expected: { decision: 'skip', reason: 'no_consent' },
    },
    {
      name: '7. Blocked sender',
      build: () => {
        const input = createBaseScenarioInput();
        input.sender.blockedByOwner = true;
        return input;
      },
      expected: { decision: 'skip', reason: 'sender_blocked' },
    },
    {
      name: '8. Loop limit 3',
      build: () => {
        const input = createBaseScenarioInput();
        input.pacing.aiOnlyStreak = 3;
        return input;
      },
      expected: { decision: 'skip', reason: 'loop_limit' },
    },
    {
      name: '9. Cooldown 5 seconds ago',
      build: () => {
        const input = createBaseScenarioInput();
        input.pacing.lastReplyAtMs = FIXED_GATE_NOW_MS - 5_000;
        return input;
      },
      expected: { decision: 'skip', reason: 'cooldown' },
    },
    {
      name: '10. Group cap reached',
      build: () => {
        const input = createBaseScenarioInput();
        input.chat.rules.aiPerHour = 10;
        input.pacing.hourCount = 10;
        return input;
      },
      expected: { decision: 'skip', reason: 'group_cap' },
    },
    {
      name: "11. Mention in 'mention' mode",
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.triggerMode = 'mention';
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
    {
      name: "12. Reply to AI's message in 'reply' mode",
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.triggerMode = 'reply';
        input.message.text = 'Can you break that down by room?';
        input.message.mentions = [];
        input.message.replyToAiId = 'ai_atlas';
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
    {
      name: '13. Keyword hit',
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.triggerMode = 'keywords';
        input.chatAi.keywords = ['budget', 'invoice'];
        input.message.text = 'Did anyone check the October budget yet?';
        input.message.mentions = [];
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
    {
      name: '14. Keyword miss',
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.triggerMode = 'keywords';
        input.chatAi.keywords = ['budget', 'invoice'];
        input.message.text = 'We are budgeting carefully for the trip.'; // 'budgeting' is not whole word 'budget'
        input.message.mentions = [];
        return input;
      },
      expected: { decision: 'skip', reason: 'not_addressed' },
    },
    {
      name: "15. Owner's own message with policy 'everyone'",
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.approvalPolicy = 'everyone';
        input.message.senderId = 'u_lena';
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
    {
      name: "16. Stranger with policy 'everyone'",
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.approvalPolicy = 'everyone';
        input.message.senderId = 'u_stranger';
        input.chatAi.approvedUids = [];
        return input;
      },
      expected: { decision: 'approval', reason: 'approval_required' },
    },
    {
      name: "17. Approved person with policy 'unapproved'",
      build: () => {
        const input = createBaseScenarioInput();
        input.chatAi.approvalPolicy = 'unapproved';
        input.message.senderId = 'u_maya';
        input.ai.alwaysApprovedUids = ['u_maya'];
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
    {
      name: '18. AI chat message',
      build: () => {
        const input = createBaseScenarioInput();
        input.chat.kind = 'ai';
        input.message.senderId = 'u_lena';
        input.message.text = 'Draft a packing list for Berlin';
        input.message.mentions = [];
        input.chatAi.approvalPolicy = 'everyone';
        return input;
      },
      expected: { decision: 'reply', reason: 'ok' },
    },
  ];

  return specs.map((spec, idx) => {
    const actual = evaluateWake(spec.build(), FIXED_GATE_NOW_MS, fixedRandom);
    const pass =
      actual.decision === spec.expected.decision &&
      actual.reason === spec.expected.reason;
    return {
      id: idx + 1,
      name: spec.name,
      expected: spec.expected,
      actual,
      pass,
    };
  });
}
