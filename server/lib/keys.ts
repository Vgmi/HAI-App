import { z } from 'zod';
import { KEY_ENCRYPTION_SECRET_NAME, KEY_PROVIDERS } from '../../src/config';
import type { KeyMetaDoc, KeyMetaItem, KeyProvider, ProviderKeyDoc } from '../../src/types';
import { isValidEntityId } from './chatValidation';
import { decryptText, type CryptoEnv } from './crypto';
import { AppError } from './errors';
import { db } from './firebaseAdmin';

export const keyProviderSchema = z.enum(KEY_PROVIDERS);

export const addKeyRequestSchema = z.object({
  provider: keyProviderSchema,
  apiKey: z.string(),
});

export const replaceKeyRequestSchema = z.object({
  apiKey: z.string(),
});

export interface ValidatedProviderKey {
  ok: true;
  provider: KeyProvider;
  key: string;
  last4: string;
}

export interface InvalidProviderKey {
  ok: false;
  code: 'invalid_key_format';
  message: string;
}

export type ProviderKeyValidationResult = ValidatedProviderKey | InvalidProviderKey;

const PROVIDER_KEY_RULES: Record<
  KeyProvider,
  { regex: RegExp; hint: string }
> = {
  openai: {
    // Supports sk-..., sk-proj-..., sk-svcacct-...
    regex: /^sk-[A-Za-z0-9_-]{16,240}$/,
    hint: 'OpenAI keys must start with "sk-" and contain only letters, numbers, hyphens, or underscores.',
  },
  anthropic: {
    // Supports sk-ant-api03-... and standard Anthropic keys
    regex: /^sk-ant-[A-Za-z0-9_-]{16,240}$/,
    hint: 'Anthropic keys must start with "sk-ant-" and contain only letters, numbers, hyphens, or underscores.',
  },
  google: {
    // Standard Google AI Studio / Gemini API key format
    regex: /^AIza[A-Za-z0-9_-]{28,120}$/,
    hint: 'Google Gemini keys must start with "AIza" and be at least 32 characters with no spaces.',
  },
};

/**
 * Extracts strictly the last 4 characters of a provider key.
 * Never returns more than 4 characters.
 */
export function extractKeyLast4(apiKey: string): string {
  if (!apiKey || apiKey.length < 4) return '••••';
  return apiKey.slice(-4);
}

/**
 * Validates the format of a provider API key without ever echoing the key
 * into an error message.
 * Note: Task 11 adds a live 5-token provider test call before saving; until then
 * this performs strict format validation only.
 */
export function validateProviderKeyFormat(
  provider: KeyProvider,
  rawKey: unknown
): ProviderKeyValidationResult {
  if (typeof rawKey !== 'string') {
    return {
      ok: false,
      code: 'invalid_key_format',
      message: 'API key must be a non-empty string.',
    };
  }

  // Reject leading/trailing whitespace, spaces, newlines, or control characters
  if (rawKey.length === 0 || rawKey.trim() !== rawKey || /[\s\x00-\x1f\x7f]/.test(rawKey)) {
    return {
      ok: false,
      code: 'invalid_key_format',
      message: 'API key cannot be empty or contain spaces or line breaks.',
    };
  }

  if (rawKey.length > 256) {
    return {
      ok: false,
      code: 'invalid_key_format',
      message: 'API key is too long.',
    };
  }

  const rule = PROVIDER_KEY_RULES[provider];
  if (!rule || !rule.regex.test(rawKey)) {
    return {
      ok: false,
      code: 'invalid_key_format',
      message: rule?.hint || 'API key format is not valid for the selected provider.',
    };
  }

  return {
    ok: true,
    provider,
    key: rawKey,
    last4: extractKeyLast4(rawKey),
  };
}

/**
 * Explicitly allowlists only client-safe key_meta fields so ciphertext, iv, tag,
 * or raw API keys can never be serialized into a response.
 */
export function serializeKeyMeta(id: string, doc: KeyMetaDoc): KeyMetaItem {
  return {
    id,
    ownerId: doc.ownerId,
    provider: doc.provider,
    last4: doc.last4,
    status: doc.status,
    usedByAiIds: Array.isArray(doc.usedByAiIds) ? [...doc.usedByAiIds] : [],
    addedAt: doc.addedAt,
    lastError: doc.lastError ?? null,
  };
}

/**
 * Defensively redacts any accidental occurrence of a raw key inside an error message.
 */
export function sanitizeErrorMessage(message: string, secretKey?: string): string {
  if (!secretKey || secretKey.length < 6) return message;
  if (!message.includes(secretKey)) return message;
  return message.split(secretKey).join('[redacted]');
}

export interface DecryptedProviderKey {
  keyId: string;
  ownerId: string;
  provider: KeyProvider;
  apiKey: string;
  last4: string;
}

export interface GetKeyDeps {
  readProviderKeyDoc?: (keyId: string) => Promise<ProviderKeyDoc | null>;
  env?: CryptoEnv;
}

async function defaultReadProviderKeyDoc(keyId: string): Promise<ProviderKeyDoc | null> {
  const snap = await db.collection('provider_keys').doc(keyId).get();
  if (!snap.exists) return null;
  return snap.data() as ProviderKeyDoc;
}

/**
 * Server-only helper for decrypting a user's stored provider API key.
 *
 * SECURITY CONTRACT:
 * - Only the AI gateway calls getKey().
 * - Refuses unless provider_keys/{keyId}.ownerId === ownerId.
 * - Callers must NEVER return, log, serialize, or embed the returned apiKey in any error.
 */
export async function getKey(
  keyId: string,
  ownerId: string,
  deps: GetKeyDeps = {}
): Promise<DecryptedProviderKey> {
  if (!isValidEntityId(keyId)) {
    throw new AppError('validation_error', 'Invalid provider key id.', 400);
  }
  if (!ownerId || typeof ownerId !== 'string') {
    throw new AppError('forbidden', 'Key owner is required.', 403);
  }

  const reader = deps.readProviderKeyDoc ?? defaultReadProviderKeyDoc;
  const doc = await reader(keyId);
  if (!doc) {
    throw new AppError('key_not_found', 'Provider key not found.', 404);
  }

  if (doc.ownerId !== ownerId) {
    throw new AppError('forbidden', 'Provider key does not belong to this owner.', 403);
  }

  if (doc.status === 'revoked' || doc.status === 'invalid') {
    throw new AppError('key_invalid', 'Provider key is no longer active.', 400);
  }

  const parsedProvider = keyProviderSchema.safeParse(doc.provider);
  if (!parsedProvider.success) {
    throw new AppError('key_invalid', 'Stored provider key has an unsupported provider.', 500);
  }

  const apiKey = decryptText(
    {
      ciphertext: doc.ciphertext,
      iv: doc.iv,
      tag: doc.tag,
      keyVersion: doc.keyVersion,
    },
    KEY_ENCRYPTION_SECRET_NAME,
    deps.env
  );

  return {
    keyId,
    ownerId: doc.ownerId,
    provider: parsedProvider.data,
    apiKey,
    last4: doc.last4,
  };
}
