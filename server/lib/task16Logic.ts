import { z } from 'zod';
import {
  BOT_POSTS_PER_DAY_MAX,
  CHAT_RULES_INSTRUCTIONS_MAX_CHARS,
  GROUP_AI_HOURLY_CAP,
  ONLINE_WINDOW_SECONDS,
  PROACTIVE_QUIET_MINUTES,
  REMINDER_LATE_GRACE_MINUTES,
  REMINDER_TEXT_MAX_CHARS,
  SUMMARY_COOLDOWN_MINUTES,
  SUMMARY_MAX_ITEMS,
  SUMMARY_MAX_MESSAGES,
  SUMMARY_MAX_WORDS,
} from '../../src/config';
import type {
  AiConsentChoice,
  ChatAiBotMode,
  ChatRulesConfig,
  ChatSummariesConfig,
  StoredBlock,
} from '../../src/types';
import { sanitizeUntrustedTagContent } from './buildPrompt';
import { getMinutesOfDayAt, parseTimeToMinutes } from './wakeGate';

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Strips invisible control characters (except newlines/tabs), collapses excessive blank lines,
 * neutralizes untrusted prompt-isolation tags, and trims whitespace.
 */
export function cleanChatInstructions(raw: string): string {
  const withoutControls = raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sanitizeUntrustedTagContent(withoutControls);
}

/**
 * Validates and cleans a timezone string (IANA format or fallback 'UTC').
 */
export function normalizeTimezone(tz?: string | null): string {
  const candidate = (tz ?? '').trim();
  if (!candidate || candidate.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

export const quietHoursInputSchema = z.object({
  on: z.boolean(),
  start: z.string().regex(HHMM_REGEX, 'Quiet hours start must be HH:MM (00:00–23:59).'),
  end: z.string().regex(HHMM_REGEX, 'Quiet hours end must be HH:MM (00:00–23:59).'),
  tz: z.string().max(64).optional(),
});

export const updateChatRulesSchema = z
  .object({
    aiMentionOnly: z.boolean().optional(),
    quietHours: quietHoursInputSchema.optional(),
    allowFights: z.boolean().optional(),
    onlyAdminsAddAIs: z.boolean().optional(),
    aiPerHour: z
      .number()
      .int('Hourly AI limit must be a whole number.')
      .min(1, 'Hourly AI limit must be at least 1.')
      .max(GROUP_AI_HOURLY_CAP, `Hourly AI limit cannot exceed ${GROUP_AI_HOURLY_CAP}.`)
      .optional(),
    instructions: z
      .string()
      .max(
        CHAT_RULES_INSTRUCTIONS_MAX_CHARS + 200,
        `Instructions must be ${CHAT_RULES_INSTRUCTIONS_MAX_CHARS} characters or fewer.`
      )
      .optional(),
  })
  .strict();

export function mergeAndValidateChatRules(
  existing: Partial<ChatRulesConfig> | undefined,
  rawPatch: unknown
): { ok: true; rules: ChatRulesConfig } | { ok: false; message: string } {
  const parsed = updateChatRulesSchema.safeParse(rawPatch);
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message || 'Invalid group rules payload.',
    };
  }

  const patch = parsed.data;
  const cleanedInstructions =
    patch.instructions !== undefined
      ? cleanChatInstructions(patch.instructions)
      : cleanChatInstructions(existing?.instructions ?? '');

  if (cleanedInstructions.length > CHAT_RULES_INSTRUCTIONS_MAX_CHARS) {
    return {
      ok: false,
      message: `Instructions must be ${CHAT_RULES_INSTRUCTIONS_MAX_CHARS} characters or fewer.`,
    };
  }

  const prevQuiet = existing?.quietHours ?? {
    on: false,
    start: '23:00',
    end: '08:00',
    tz: 'UTC',
  };

  const nextQuiet = patch.quietHours
    ? {
        on: patch.quietHours.on,
        start: patch.quietHours.start,
        end: patch.quietHours.end,
        tz: normalizeTimezone(patch.quietHours.tz ?? prevQuiet.tz),
      }
    : {
        on: Boolean(prevQuiet.on),
        start: HHMM_REGEX.test(prevQuiet.start ?? '') ? prevQuiet.start : '23:00',
        end: HHMM_REGEX.test(prevQuiet.end ?? '') ? prevQuiet.end : '08:00',
        tz: normalizeTimezone(prevQuiet.tz),
      };

  const prevHourly =
    typeof existing?.aiPerHour === 'number' && Number.isFinite(existing.aiPerHour)
      ? Math.min(GROUP_AI_HOURLY_CAP, Math.max(1, Math.round(existing.aiPerHour)))
      : 10;

  return {
    ok: true,
    rules: {
      aiMentionOnly: patch.aiMentionOnly ?? Boolean(existing?.aiMentionOnly),
      quietHours: nextQuiet,
      allowFights: patch.allowFights ?? Boolean(existing?.allowFights),
      onlyAdminsAddAIs: patch.onlyAdminsAddAIs ?? Boolean(existing?.onlyAdminsAddAIs),
      aiPerHour: patch.aiPerHour ?? prevHourly,
      instructions: cleanedInstructions,
    },
  };
}

export const updateSummariesSettingsSchema = z
  .object({
    on: z.boolean(),
    time: z.string().regex(HHMM_REGEX, 'Summary time must be HH:MM (00:00–23:59).'),
    writerAiId: z.string().min(1).max(128).nullable(),
    includeVotes: z.boolean(),
  })
  .strict();

export const updateBotModeSchema = z
  .object({
    on: z.boolean(),
    startConversations: z.boolean(),
    createTasks: z.boolean(),
    replyUnaddressed: z.boolean(),
    postsPerDay: z
      .number()
      .int('Posts per day must be a whole number.')
      .min(1, 'Posts per day must be at least 1.')
      .max(BOT_POSTS_PER_DAY_MAX, `Posts per day cannot exceed ${BOT_POSTS_PER_DAY_MAX}.`),
    // Ignored / forced false: 'Vote and react' is disabled ('Coming later'); an AI never votes.
    reactVotes: z.boolean().optional(),
  })
  .strict();

export function normalizeBotModePayload(
  raw: unknown
): { ok: true; botMode: ChatAiBotMode } | { ok: false; message: string } {
  const parsed = updateBotModeSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message || 'Invalid bot mode settings.',
    };
  }
  return {
    ok: true,
    botMode: {
      on: parsed.data.on,
      startConversations: parsed.data.startConversations,
      createTasks: parsed.data.createTasks,
      reactVotes: false, // Hard invariant: an AI never votes
      replyUnaddressed: parsed.data.replyUnaddressed,
      postsPerDay: parsed.data.postsPerDay,
    },
  };
}

export const createReminderSchema = z
  .object({
    aiId: z.string().min(1).max(128),
    fireAt: z.union([z.number().int().positive(), z.string().min(1).max(64)]),
    text: z
      .string()
      .trim()
      .min(1, 'Reminder text is required.')
      .max(REMINDER_TEXT_MAX_CHARS, `Reminder text must be ${REMINDER_TEXT_MAX_CHARS} characters or fewer.`),
  })
  .strict();

export function parseReminderFireAtMs(fireAt: string | number): number | null {
  if (typeof fireAt === 'number') {
    return Number.isFinite(fireAt) && fireAt > 0 ? Math.trunc(fireAt) : null;
  }
  const parsed = Date.parse(fireAt);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function clampWords(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}…`;
}

export const summaryOutputSchema = z.object({
  summary: z
    .string()
    .trim()
    .min(1, 'Summary text must not be empty.')
    .refine(
      (val) => countWords(val) <= SUMMARY_MAX_WORDS,
      `Summary must be at most ${SUMMARY_MAX_WORDS} words.`
    ),
  decisions: z
    .array(z.string().trim().min(1).max(200))
    .max(SUMMARY_MAX_ITEMS, `At most ${SUMMARY_MAX_ITEMS} decisions allowed.`),
  tasks: z
    .array(z.string().trim().min(1).max(200))
    .max(SUMMARY_MAX_ITEMS, `At most ${SUMMARY_MAX_ITEMS} tasks allowed.`),
});

export type ValidatedSummaryOutput = z.infer<typeof summaryOutputSchema>;

function tryExtractJson(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence && fence[1]) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Validates summary JSON output strictly with zod:
 * { summary (<= 120 words), decisions (<= 5), tasks (<= 5) }.
 */
export function parseAndValidateSummaryJson(
  rawText: string
): { ok: true; data: ValidatedSummaryOutput } | { ok: false; message: string } {
  const parsedJson = tryExtractJson(rawText);
  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return { ok: false, message: 'Summary model response was not valid JSON.' };
  }
  const result = summaryOutputSchema.safeParse(parsedJson);
  if (!result.success) {
    return {
      ok: false,
      message: result.error.issues[0]?.message || 'Summary JSON did not match the required schema.',
    };
  }
  return { ok: true, data: result.data };
}

export interface SummaryCandidateMessage {
  id: string;
  kind: 'msg' | 'system';
  senderId: string | null;
  senderName: string;
  aiId: string | null;
  deleted: boolean;
  createdAtMs: number;
  blocks: StoredBlock[];
}

export interface FilterSummaryMessagesInput {
  messages: SummaryCandidateMessage[];
  sinceMs: number | null;
  activeSinceMs: number | null;
  consents: Record<string, AiConsentChoice>;
  includeVotes: boolean;
  maxMessages?: number;
}

export interface FilteredSummaryMessages {
  lines: string[];
  includedCount: number;
  skippedCount: number;
}

function summarizeBlocksForSummary(
  blocks: StoredBlock[],
  includeVotes: boolean
): { text: string; hadHiddenOnly: boolean; hadSkippedHiddenBlock: boolean } {
  const parts: string[] = [];
  let hadHidden = false;
  let hadNonHidden = false;

  for (const b of blocks) {
    if (b.type === 'hidden') {
      hadHidden = true;
      continue;
    }
    if (b.type === 'image' || b.type === 'file') {
      continue;
    }
    hadNonHidden = true;
    if (b.type === 'text') {
      const t = b.text.trim();
      if (t) parts.push(t);
    } else if (b.type === 'decision') {
      const status = b.decided ? 'agreed' : 'proposed';
      parts.push(`[Decision (${status}): ${b.text}]`);
    } else if (b.type === 'tasks') {
      const items = b.items
        .slice(0, 8)
        .map((it) => `${it.done ? '[x]' : '[ ]'} ${it.text}`)
        .join('; ');
      if (items) parts.push(`[Tasks${b.title ? ` (${b.title})` : ''}: ${items}]`);
    } else if (b.type === 'table') {
      const header = b.headers.join(' | ');
      const rows = b.rows
        .slice(0, 5)
        .map((r) => r.join(' | '))
        .join(' ; ');
      parts.push(`[Table${b.title ? ` (${b.title})` : ''}: ${header}${rows ? ` -> ${rows}` : ''}]`);
    } else if (b.type === 'vote' && includeVotes) {
      const tally = b.options
        .map((opt) => `${opt.label}: ${typeof opt.count === 'number' ? opt.count : 0}`)
        .join(', ');
      parts.push(`[Vote: ${b.question} (${tally})]`);
    }
  }

  return {
    text: parts.join(' ').trim(),
    hadHiddenOnly: hadHidden && !hadNonHidden,
    hadSkippedHiddenBlock: hadHidden,
  };
}

/**
 * Filters up to SUMMARY_MAX_MESSAGES messages since the last summary, skipping:
 * - system messages
 * - deleted messages (counted in skippedCount)
 * - hidden-only messages / hidden blocks (counted in skippedCount)
 * - messages from human senders who have not consented 'yes' (counted in skippedCount)
 */
export function filterMessagesForSummary(
  input: FilterSummaryMessagesInput
): FilteredSummaryMessages {
  const maxMessages = input.maxMessages ?? SUMMARY_MAX_MESSAGES;
  const floorMs = Math.max(input.sinceMs ?? 0, input.activeSinceMs ?? 0);

  // Consider messages created strictly after the last summary (and >= activeSince), newest up to maxMessages
  const inWindow = input.messages
    .filter((m) => m.kind === 'msg' && m.createdAtMs > floorMs)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  const bounded =
    inWindow.length > maxMessages ? inWindow.slice(inWindow.length - maxMessages) : inWindow;

  const lines: string[] = [];
  let skippedCount = 0;

  for (const msg of bounded) {
    if (msg.deleted) {
      skippedCount += 1;
      continue;
    }

    // Human messages require explicit 'yes' consent for the writer AI
    if (!msg.aiId) {
      if (!msg.senderId || input.consents[msg.senderId] !== 'yes') {
        skippedCount += 1;
        continue;
      }
    }

    const rendered = summarizeBlocksForSummary(msg.blocks, input.includeVotes);
    if (rendered.hadHiddenOnly || !rendered.text) {
      if (rendered.hadHiddenOnly) {
        skippedCount += 1;
      }
      continue;
    }

    // Count hidden block skipped even on mixed messages so skippedCount accurately reflects hidden text exclusion
    if (rendered.hadSkippedHiddenBlock) {
      skippedCount += 1;
    }

    lines.push(`${msg.senderName || 'Member'}: ${rendered.text}`);
  }

  return {
    lines,
    includedCount: lines.length,
    skippedCount,
  };
}

/**
 * Formats a UTC YYYYMMDD date key (e.g. '20260615').
 */
export function formatDateKey(nowMs: number, tz?: string): string {
  const date = new Date(nowMs);
  if (tz) {
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      const parts = fmt.formatToParts(date);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}${m}${d}`;
    } catch {
      // fall through to UTC
    }
  }
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * Checks whether the summary cooldown (SUMMARY_COOLDOWN_MINUTES) has elapsed.
 */
export function isSummaryCooldownActive(
  lastSummaryAtMs: number | null | undefined,
  nowMs: number
): boolean {
  if (typeof lastSummaryAtMs !== 'number' || !Number.isFinite(lastSummaryAtMs)) {
    return false;
  }
  return nowMs - lastSummaryAtMs < SUMMARY_COOLDOWN_MINUTES * 60_000;
}

/**
 * Checks whether a chat's scheduled daily summary is due at `nowMs`.
 * Fires once per dateKey after the configured HH:MM time (in the chat's timezone or UTC).
 */
export function isSummaryDueAt(params: {
  config: ChatSummariesConfig;
  nowMs: number;
  tz?: string;
}): { due: boolean; dateKey: string } {
  const dateKey = formatDateKey(params.nowMs, params.tz);
  if (!params.config.on || !params.config.writerAiId) {
    return { due: false, dateKey };
  }
  if (params.config.lastSummaryDateKey === dateKey) {
    return { due: false, dateKey };
  }
  const scheduledMins = parseTimeToMinutes(params.config.time);
  if (scheduledMins === null) {
    return { due: false, dateKey };
  }
  const currentMins = getMinutesOfDayAt(params.nowMs, params.tz);
  return {
    due: currentMins >= scheduledMins,
    dateKey,
  };
}

/**
 * Checks whether an owner is currently active (heartbeat within ONLINE_WINDOW_SECONDS).
 */
export function isOwnerActiveAt(
  ownerLastActiveAtMs: number | null | undefined,
  nowMs: number
): boolean {
  if (typeof ownerLastActiveAtMs !== 'number' || !Number.isFinite(ownerLastActiveAtMs)) {
    return false;
  }
  return nowMs - ownerLastActiveAtMs <= ONLINE_WINDOW_SECONDS * 1000;
}

/**
 * Checks whether a due reminder is firing late (more than REMINDER_LATE_GRACE_MINUTES past fireAt).
 */
export function isReminderLate(
  fireAtMs: number,
  nowMs: number,
  graceMinutes: number = REMINDER_LATE_GRACE_MINUTES
): boolean {
  return nowMs - fireAtMs > graceMinutes * 60_000;
}

/**
 * Checks whether a chat is quiet long enough for startConversations and under postsPerDay.
 */
export function canPostBotStarter(params: {
  lastMessageAtMs: number | null;
  nowMs: number;
  botPostsToday: number;
  postsPerDay: number;
  gateChecks2To7Ok: boolean;
}): { allowed: boolean; reason: string } {
  if (!params.gateChecks2To7Ok) {
    return { allowed: false, reason: 'gate_blocked' };
  }
  const cap = Math.min(BOT_POSTS_PER_DAY_MAX, Math.max(1, params.postsPerDay));
  if (params.botPostsToday >= cap) {
    return { allowed: false, reason: 'bot_daily_cap' };
  }
  if (
    params.lastMessageAtMs === null ||
    !Number.isFinite(params.lastMessageAtMs) ||
    params.nowMs - params.lastMessageAtMs < PROACTIVE_QUIET_MINUTES * 60_000
  ) {
    return { allowed: false, reason: 'not_quiet_enough' };
  }
  return { allowed: true, reason: 'ok' };
}
