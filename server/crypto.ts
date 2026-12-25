import crypto from 'node:crypto';
import { AI_HISTORY_MESSAGES } from '../src/config';
import type { HistoryTurnInput, SealedSecretPayload } from '../src/types';
import { decryptText, encryptText, requireSecret, type CryptoEnv } from './lib/crypto';

export function sealHiddenText(
  plaintext: string,
  env: CryptoEnv = process.env
): SealedSecretPayload {
  const encrypted = encryptText(plaintext, 'HIDDEN_TEXT_SECRET', env);
  return {
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    tag: encrypted.tag,
    previewLength: plaintext.length,
  };
}

export function revealHiddenText(
  payload: { ciphertext: string; iv: string; tag: string },
  env: CryptoEnv = process.env
): string {
  return decryptText(payload, 'HIDDEN_TEXT_SECRET', env);
}

export function sealProviderKeyFingerprint(
  aiId: string,
  providerModel: string,
  label: string,
  env: CryptoEnv = process.env
): string {
  const secret = requireSecret('KEY_ENCRYPTION_SECRET', env);
  const key = crypto.createHash('sha256').update(secret, 'utf8').digest();
  const hmac = crypto
    .createHmac('sha256', key)
    .update(`${aiId}:${providerModel}:${label}:${Date.now()}`)
    .digest('hex');
  return `enc_${hmac.slice(0, 16)}`;
}

export function constantTimeSecretEquals(
  provided: string | undefined,
  expected: string | undefined
): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Strips any potential hidden text markers and caps history to AI_HISTORY_MESSAGES (12).
 * Guarantees AIs never see hidden text or unbounded history.
 */
export function sanitizeHistoryForAi(history: HistoryTurnInput[]): HistoryTurnInput[] {
  return history
    .filter((turn) => typeof turn.text === 'string' && turn.text.trim().length > 0)
    .filter((turn) => !turn.text.startsWith('[HIDDEN]'))
    .slice(-AI_HISTORY_MESSAGES)
    .map((turn) => ({
      senderName: turn.senderName.slice(0, 80),
      isAi: Boolean(turn.isAi),
      aiName: turn.aiName?.slice(0, 40),
      text: turn.text.trim().slice(0, 1200),
      time: turn.time.slice(0, 32),
    }));
}
