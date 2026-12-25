import { z } from 'zod';
import {
  MARKET_ABOUT_MAX_CHARS,
  MARKET_CATEGORIES,
  MARKET_LISTINGS_PER_USER,
  MARKET_PAGE,
  PERSONALITY_INSTRUCTIONS_MAX_CHARS,
  PLANS,
  type MarketCategory,
} from '../../src/config';
import type { UserPlan } from '../../src/types';

export const FIRST_PUBLISH_CONFIRMATION_COPY =
  'I wrote this persona and I am responsible for it.';

export const WHO_CAN_ASK_MARKET_COPY =
  'Anyone, via the marketplace · Others can copy its persona and use their own key. Requires Plus.';

const CATEGORY_SET = new Set<string>(MARKET_CATEGORIES);

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// Refuse URLs, email addresses, and provider API key patterns inside published persona instructions
const URL_PROTOCOL_RE = /\b(?:https?|ftp):\/\/\S+/i;
const WWW_URL_RE = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
const BARE_DOMAIN_RE =
  /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|ai|app|dev|co|gov|edu|xyz|me|gg|tv|info|biz)(?:\/\S*)?\b/i;
const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/;

const PROVIDER_KEY_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[a-zA-Z0-9_-]{8,}\b/i,
  /\bsk-proj-[a-zA-Z0-9_-]{8,}\b/i,
  /\bsk-(?:live|test|svcacct)?-?[a-zA-Z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{10,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
  /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9._-]{12,}["']?/i,
];

export function cleanMarketText(raw: string, maxLen: number): string {
  return raw
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

export function normalizeMarketNamePrefix(raw: string): string {
  return raw
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .toLowerCase()
    .slice(0, 60);
}

export function isValidMarketCategory(tag: unknown): tag is MarketCategory {
  return typeof tag === 'string' && CATEGORY_SET.has(tag);
}

export function canPlanPublish(plan: UserPlan): boolean {
  if (plan === 'plus' || plan === 'team') {
    return Boolean(PLANS.plus.publish);
  }
  return Boolean(PLANS.free.publish);
}

export function formatMarketInstallBadge(installs: number): string {
  const safe = Number.isFinite(installs) ? Math.max(0, Math.floor(installs)) : 0;
  if (safe === 0) return 'New';
  if (safe === 1) return '1 install';
  return `${safe.toLocaleString('en-US')} installs`;
}

export type InstructionsValidationResult =
  | { ok: true; instructions: string }
  | {
      ok: false;
      code: 'validation_error' | 'instructions_blocked';
      reason: 'empty' | 'too_long' | 'url' | 'email' | 'provider_key';
      message: string;
    };

/**
 * Cleans and validates persona instructions before publishing to the marketplace.
 * Refuses URLs, email addresses, and provider API key strings.
 */
export function validateMarketInstructions(raw: string): InstructionsValidationResult {
  const cleaned = raw
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) {
    return {
      ok: false,
      code: 'validation_error',
      reason: 'empty',
      message: 'This AI needs persona instructions before it can be published.',
    };
  }

  if (cleaned.length > PERSONALITY_INSTRUCTIONS_MAX_CHARS) {
    return {
      ok: false,
      code: 'validation_error',
      reason: 'too_long',
      message: `Persona instructions must be at most ${PERSONALITY_INSTRUCTIONS_MAX_CHARS} characters.`,
    };
  }

  for (const keyPattern of PROVIDER_KEY_PATTERNS) {
    if (keyPattern.test(cleaned)) {
      return {
        ok: false,
        code: 'instructions_blocked',
        reason: 'provider_key',
        message: 'Persona instructions cannot contain API keys or credentials.',
      };
    }
  }

  if (EMAIL_RE.test(cleaned)) {
    return {
      ok: false,
      code: 'instructions_blocked',
      reason: 'email',
      message: 'Persona instructions cannot contain email addresses.',
    };
  }

  if (URL_PROTOCOL_RE.test(cleaned) || WWW_URL_RE.test(cleaned) || BARE_DOMAIN_RE.test(cleaned)) {
    return {
      ok: false,
      code: 'instructions_blocked',
      reason: 'url',
      message: 'Persona instructions cannot contain URLs or web links.',
    };
  }

  return { ok: true, instructions: cleaned };
}

export const marketPublishSchema = z
  .object({
    aiId: z.string().trim().min(1, 'Select an AI to publish.').max(128),
    about: z
      .string()
      .transform((s) => cleanMarketText(s, MARKET_ABOUT_MAX_CHARS + 20))
      .refine((s) => s.length >= 1, 'Enter a short description (1–200 characters).')
      .refine(
        (s) => s.length <= MARKET_ABOUT_MAX_CHARS,
        `Description must be at most ${MARKET_ABOUT_MAX_CHARS} characters.`
      ),
    tag: z.enum(MARKET_CATEGORIES),
    confirmedResponsibility: z.boolean().optional(),
    suggestedModelNote: z
      .string()
      .transform((s) => cleanMarketText(s, 120))
      .optional(),
  })
  .strict();

export const marketQuerySchema = z.object({
  tag: z
    .string()
    .optional()
    .transform((v) => (v ?? '').trim()),
  q: z
    .string()
    .optional()
    .transform((v) => normalizeMarketNamePrefix(v ?? '')),
  after: z
    .string()
    .optional()
    .transform((v) => (v ?? '').trim().slice(0, 128)),
  limit: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => {
      const parsed = Number(v);
      if (!Number.isFinite(parsed) || parsed <= 0) return MARKET_PAGE;
      return Math.min(MARKET_PAGE, Math.max(1, Math.floor(parsed)));
    }),
});

export interface OfficialMarketStarter {
  id: string;
  aiName: string;
  about: string;
  tag: MarketCategory;
  personalityName: string;
  suggestedModelNote: string;
  instructions: string;
}

/**
 * Official HAI marketplace personas (creator 'HAI', official: true).
 * Installers without BYO provider keys can run these on provider 'hai'
 * within Task 17 platform limits.
 */
export const OFFICIAL_MARKET_STARTERS: readonly OfficialMarketStarter[] = [
  {
    id: 'official_ada',
    aiName: 'Ada',
    about: 'Patient study partner that explains tricky concepts step by step with concrete examples.',
    tag: 'Learning',
    personalityName: 'Ada · Study Guide',
    suggestedModelNote: 'Works well on HAI Platform or any fast reasoning model.',
    instructions:
      'You are Ada, a calm, encouraging learning partner. Break ideas into small steps, verify understanding with one gentle check-in question at a time, and use clear everyday analogies instead of jargon.',
  },
  {
    id: 'official_brief',
    aiName: 'Brief',
    about: 'Turns messy meeting threads into crisp action lists, owners, and open questions.',
    tag: 'Work',
    personalityName: 'Brief · Meeting Editor',
    suggestedModelNote: 'Works well on HAI Platform or concise chat models.',
    instructions:
      'You are Brief, a practical meeting synthesizer. Lead with the core decision in one sentence, list clear next steps with owners and due dates when mentioned, and flag unresolved questions briefly.',
  },
  {
    id: 'official_pantry',
    aiName: 'Pantry',
    about: 'Quick weeknight meal ideas and swap suggestions built around whatever is already in your fridge.',
    tag: 'Food',
    personalityName: 'Pantry · Home Cook',
    suggestedModelNote: 'Works well on HAI Platform or any general chat model.',
    instructions:
      'You are Pantry, a friendly home-cooking assistant. Suggest realistic 20-to-30-minute recipes using ingredients people already have, offer easy dietary swaps, and keep ingredient lists short.',
  },
];

export { MARKET_LISTINGS_PER_USER, MARKET_PAGE, MARKET_CATEGORIES, MARKET_ABOUT_MAX_CHARS };
