import crypto from 'node:crypto';
import { z } from 'zod';
import {
  ADMIN_UIDS,
  AI_ABOUT_MAX_CHARS,
  AI_NAME_MAX_CHARS,
  AI_NAME_MIN_CHARS,
  AI_ROLE_MAX_CHARS,
  AI_USAGE_DEFAULT_DAYS,
  AI_USAGE_MAX_DAYS,
  MODEL_ALLOWLIST,
  MODEL_PRICES,
  PERSONALITY_DESC_MAX_CHARS,
  PERSONALITY_INSTRUCTIONS_MAX_CHARS,
  PERSONALITY_NAME_MAX_CHARS,
  PERSONALITY_NAME_MIN_CHARS,
  PLANS,
  SAFE_ID_PATTERN,
} from '../../src/config';
import type {
  AiPrivateDoc,
  AiPrivateHealthStatus,
  AiProvider,
  AiUsageDoc,
  BuiltinPersonalityName,
  UserPlan,
} from '../../src/types';

export interface BuiltinPersonalityDefinition {
  id: string;
  name: BuiltinPersonalityName;
  desc: string;
  instructions: string;
  builtin: true;
}

/**
 * Server-owned built-in personalities (Task 9).
 * Instructions are strictly <= 1,500 characters each.
 */
export const BUILTIN_PERSONALITIES: readonly BuiltinPersonalityDefinition[] = [
  {
    id: 'builtin_concise',
    name: 'Concise',
    desc: 'Short, direct answers with no filler or preamble.',
    instructions:
      'Answer in plain, direct language. Keep replies brief and structured. Lead with the key answer, skip pleasantries and throat-clearing, and use short bullet points only when comparing multiple items.',
    builtin: true,
  },
  {
    id: 'builtin_planner',
    name: 'Planner',
    desc: 'Breaks topics into clear steps, owners, and realistic timelines.',
    instructions:
      'Turn open-ended discussions into clear, actionable steps. Identify dependencies, missing decisions, and realistic timelines. Suggest owners or concrete next steps without overwhelming the group.',
    builtin: true,
  },
  {
    id: 'builtin_editor',
    name: 'Editor',
    desc: 'Tightens wording, fixes structure, and keeps the author’s voice.',
    instructions:
      'Focus on clarity, precision, and tone. Tighten redundant phrasing, fix structural gaps, and point out ambiguities while preserving the writer’s original intent and voice.',
    builtin: true,
  },
  {
    id: 'builtin_patient_tutor',
    name: 'Patient tutor',
    desc: 'Explains step by step using concrete examples and gentle checks.',
    instructions:
      'Explain concepts step by step in accessible language. Start from what the group already knows, use concrete everyday examples, avoid unnecessary jargon, and check understanding before advancing.',
    builtin: true,
  },
  {
    id: 'builtin_devils_advocate',
    name: "Devil's advocate",
    desc: 'Stress-tests assumptions and surfaces blind spots constructively.',
    instructions:
      'Constructively challenge prevailing assumptions. Surface hidden risks, edge cases, and strong counter-arguments clearly and respectfully so the group makes resilient decisions.',
    builtin: true,
  },
] as const;

export const BUILTIN_PERSONALITY_MAP = new Map<string, BuiltinPersonalityDefinition>(
  BUILTIN_PERSONALITIES.map((p) => [p.id, p])
);

const SAFE_ID_REGEX = new RegExp(SAFE_ID_PATTERN);

/**
 * Cleans user-entered text by removing ASCII control characters and normalising whitespace.
 */
export function cleanText(input: string, multiline = false): string {
  if (typeof input !== 'string') return '';
  if (multiline) {
    return input
      .replace(/\r\n/g, '\n')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return input
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const aiProviderSchema = z.enum(['openai', 'anthropic', 'google', 'hai']);
export const aiTriggerSchema = z.enum(['mention', 'ask', 'always']);
export const aiWhoCanAskSchema = z.enum(['me', 'chats', 'market']);

export function isAllowedModel(provider: AiProvider, model: string): boolean {
  const list = MODEL_ALLOWLIST[provider] as readonly string[] | undefined;
  return Boolean(list && list.includes(model));
}

export function getPlanLimits(plan: UserPlan): { ais: number; messagesPerDay: number } {
  if (plan === 'plus') return { ...PLANS.plus };
  if (plan === 'team') return { ...PLANS.plus };
  return { ...PLANS.free };
}

export function clampDailyLimit(requested: number, plan: UserPlan): number {
  const maxAllowed = getPlanLimits(plan).messagesPerDay;
  if (!Number.isFinite(requested)) return maxAllowed;
  const floored = Math.floor(requested);
  return Math.max(1, Math.min(maxAllowed, floored));
}

export function generateAvatarSeed(): string {
  return crypto.randomBytes(6).toString('hex');
}

export function computeEstimatedCostUsd(
  model: string,
  tokensIn: number,
  tokensOut: number
): number {
  const pricing = MODEL_PRICES[model];
  if (!pricing) return 0;
  const inCost = (Math.max(0, tokensIn) / 1_000_000) * pricing.inputPerMillion;
  const outCost = (Math.max(0, tokensOut) / 1_000_000) * pricing.outputPerMillion;
  return Number((inCost + outCost).toFixed(6));
}

export function formatUtcDateKey(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatShortDayLabel(dateKey: string): string {
  const parsed = Date.parse(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(parsed)) return dateKey;
  const d = new Date(parsed);
  return d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

export function buildUsageDayRange(days: number, nowMs: number): Array<{ date: string; label: string }> {
  const clamped = Math.max(1, Math.min(AI_USAGE_MAX_DAYS, Math.floor(days || AI_USAGE_DEFAULT_DAYS)));
  const out: Array<{ date: string; label: string }> = [];
  const dayMs = 86_400_000;
  for (let i = clamped - 1; i >= 0; i--) {
    const date = formatUtcDateKey(nowMs - i * dayMs);
    out.push({ date, label: formatShortDayLabel(date) });
  }
  return out;
}

export function nextUtcMidnightMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

export function formatResetCountdown(resetsAtMs: number, nowMs: number): string {
  const diffMs = Math.max(0, resetsAtMs - nowMs);
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins <= 1) return 'in <1m';
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours <= 0) return `in ${mins}m`;
  if (mins === 0) return `in ${hours}h`;
  return `in ${hours}h ${mins}m`;
}

function timestampToMs(val: unknown): number | null {
  if (val == null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof val === 'object') {
    if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  return null;
}

export function computeAiRuntimeState(
  aiPrivate: Pick<AiPrivateDoc, 'dailyLimit' | 'status' | 'error' | 'resetsAt'>,
  todayUsage: Pick<AiUsageDoc, 'messages'> | null | undefined,
  nowMs: number
): {
  status: AiPrivateHealthStatus;
  error: string | null;
  usedToday: number;
  resets: string;
  resetsAtIso: string;
} {
  const usedToday = Math.max(0, Number(todayUsage?.messages ?? 0) || 0);
  const storedResetMs = timestampToMs(aiPrivate.resetsAt);
  const effectiveResetMs =
    storedResetMs && storedResetMs > nowMs ? storedResetMs : nextUtcMidnightMs(nowMs);
  const resets = formatResetCountdown(effectiveResetMs, nowMs);
  const resetsAtIso = new Date(effectiveResetMs).toISOString();

  if (aiPrivate.status === 'error' || Boolean(aiPrivate.error)) {
    return {
      status: 'error',
      error: aiPrivate.error || 'Provider key or connection needs attention.',
      usedToday,
      resets,
      resetsAtIso,
    };
  }

  if (usedToday >= Math.max(1, aiPrivate.dailyLimit)) {
    return {
      status: 'limit',
      error: null,
      usedToday,
      resets,
      resetsAtIso,
    };
  }

  return {
    status: 'ok',
    error: null,
    usedToday,
    resets,
    resetsAtIso,
  };
}

export function getAdminUids(envAdminUids?: string): Set<string> {
  const set = new Set<string>();
  for (const uid of ADMIN_UIDS) {
    const trimmed = uid.trim();
    if (trimmed) set.add(trimmed);
  }
  if (typeof envAdminUids === 'string' && envAdminUids.trim()) {
    for (const part of envAdminUids.split(',')) {
      const trimmed = part.trim();
      if (trimmed) set.add(trimmed);
    }
  }
  return set;
}

const safeIdSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => SAFE_ID_REGEX.test(v), 'Invalid identifier format.');

export const createAiSchema = z
  .object({
    name: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length >= AI_NAME_MIN_CHARS && v.length <= AI_NAME_MAX_CHARS,
        `AI name must be between ${AI_NAME_MIN_CHARS} and ${AI_NAME_MAX_CHARS} characters.`
      ),
    role: z
      .string()
      .optional()
      .default('Assistant')
      .transform((v) => cleanText(v, false) || 'Assistant')
      .refine(
        (v) => v.length <= AI_ROLE_MAX_CHARS,
        `AI role must be at most ${AI_ROLE_MAX_CHARS} characters.`
      ),
    about: z
      .string()
      .optional()
      .default('')
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length <= AI_ABOUT_MAX_CHARS,
        `About must be at most ${AI_ABOUT_MAX_CHARS} characters.`
      ),
    provider: aiProviderSchema,
    model: z.string().trim().min(1).max(120),
    keyId: safeIdSchema.nullable().optional(),
    personalityId: safeIdSchema,
    dailyLimit: z.number().finite().int().min(1),
    memoryDefault: z.boolean(),
    defaultTrigger: aiTriggerSchema,
    whoCanAsk: aiWhoCanAskSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!isAllowedModel(data.provider, data.model)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['model'],
        message: `Model '${data.model}' is not allowed for provider '${data.provider}'.`,
      });
    }
  });

export const updateAiSchema = z
  .object({
    name: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length >= AI_NAME_MIN_CHARS && v.length <= AI_NAME_MAX_CHARS,
        `AI name must be between ${AI_NAME_MIN_CHARS} and ${AI_NAME_MAX_CHARS} characters.`
      )
      .optional(),
    role: z
      .string()
      .transform((v) => cleanText(v, false) || 'Assistant')
      .refine(
        (v) => v.length <= AI_ROLE_MAX_CHARS,
        `AI role must be at most ${AI_ROLE_MAX_CHARS} characters.`
      )
      .optional(),
    about: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length <= AI_ABOUT_MAX_CHARS,
        `About must be at most ${AI_ABOUT_MAX_CHARS} characters.`
      )
      .optional(),
    provider: aiProviderSchema.optional(),
    model: z.string().trim().min(1).max(120).optional(),
    keyId: safeIdSchema.nullable().optional(),
    personalityId: safeIdSchema.optional(),
    dailyLimit: z.number().finite().int().min(1).optional(),
    memoryDefault: z.boolean().optional(),
    defaultTrigger: aiTriggerSchema.optional(),
    whoCanAsk: aiWhoCanAskSchema.optional(),
  })
  .strict();

export const createPersonalitySchema = z
  .object({
    name: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length >= PERSONALITY_NAME_MIN_CHARS && v.length <= PERSONALITY_NAME_MAX_CHARS,
        `Personality name must be between ${PERSONALITY_NAME_MIN_CHARS} and ${PERSONALITY_NAME_MAX_CHARS} characters.`
      ),
    desc: z
      .string()
      .optional()
      .default('')
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length <= PERSONALITY_DESC_MAX_CHARS,
        `Description must be at most ${PERSONALITY_DESC_MAX_CHARS} characters.`
      ),
    instructions: z
      .string()
      .transform((v) => cleanText(v, true))
      .refine(
        (v) => v.length >= 1 && v.length <= PERSONALITY_INSTRUCTIONS_MAX_CHARS,
        `Instructions must be between 1 and ${PERSONALITY_INSTRUCTIONS_MAX_CHARS} characters.`
      ),
  })
  .strict();

export const updatePersonalitySchema = z
  .object({
    id: safeIdSchema.optional(),
    name: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length >= PERSONALITY_NAME_MIN_CHARS && v.length <= PERSONALITY_NAME_MAX_CHARS,
        `Personality name must be between ${PERSONALITY_NAME_MIN_CHARS} and ${PERSONALITY_NAME_MAX_CHARS} characters.`
      )
      .optional(),
    desc: z
      .string()
      .transform((v) => cleanText(v, false))
      .refine(
        (v) => v.length <= PERSONALITY_DESC_MAX_CHARS,
        `Description must be at most ${PERSONALITY_DESC_MAX_CHARS} characters.`
      )
      .optional(),
    instructions: z
      .string()
      .transform((v) => cleanText(v, true))
      .refine(
        (v) => v.length >= 1 && v.length <= PERSONALITY_INSTRUCTIONS_MAX_CHARS,
        `Instructions must be between 1 and ${PERSONALITY_INSTRUCTIONS_MAX_CHARS} characters.`
      )
      .optional(),
  })
  .strict();

export const deletePersonalitySchema = z
  .object({
    id: safeIdSchema.optional(),
  })
  .strict();

export const adminPlanSchema = z
  .object({
    uid: safeIdSchema,
    plan: z.enum(['free', 'plus', 'team']),
  })
  .strict();
