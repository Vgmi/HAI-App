import crypto from 'node:crypto';
import { CRYPTO_MIN_SECRET_LENGTH } from '../../src/config';
import { AppError } from './errors';

export const CRYPTO_KEY_VERSION = 1;
const ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12;

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  tag: string;
  keyVersion: number;
}

export type CryptoEnv = Record<string, string | undefined>;

/**
 * Validates that a named server secret exists in the environment, is not a placeholder,
 * and is at least CRYPTO_MIN_SECRET_LENGTH (32) characters long.
 * Throws a clear error if missing or too short — never falls back to a hardcoded default.
 */
export function requireSecret(
  secretName: string,
  env: CryptoEnv = process.env
): string {
  const raw = env[secretName];
  if (typeof raw !== 'string') {
    throw new AppError(
      'crypto_secret_missing',
      `Required server secret ${secretName} is missing.`,
      503
    );
  }

  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('CHANGE_ME')) {
    throw new AppError(
      'crypto_secret_missing',
      `Required server secret ${secretName} is not configured.`,
      503
    );
  }

  if (trimmed.length < CRYPTO_MIN_SECRET_LENGTH) {
    throw new AppError(
      'crypto_secret_too_short',
      `Server secret ${secretName} must be at least ${CRYPTO_MIN_SECRET_LENGTH} characters long.`,
      503
    );
  }

  return trimmed;
}

/**
 * Startup guard: verifies every named secret is configured and >= 32 characters.
 * Call during server bootstrap so the server refuses to start with weak/missing secrets.
 */
export function assertCryptoSecrets(
  secretNames: readonly string[],
  env: CryptoEnv = process.env
): void {
  for (const name of secretNames) {
    requireSecret(name, env);
  }
}

function deriveAes256Key(secretName: string, env: CryptoEnv): Buffer {
  const secret = requireSecret(secretName, env);
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

/**
 * Encrypts UTF-8 text with AES-256-GCM using a fresh 12-byte random IV and keyVersion 1.
 * Takes `secretName` as a parameter so Task 7 (HIDDEN_TEXT_SECRET) and Task 10
 * (KEY_ENCRYPTION_SECRET) share the exact same strict implementation.
 */
export function encryptText(
  plaintext: string,
  secretName: string,
  env: CryptoEnv = process.env
): EncryptedPayload {
  const key = deriveAes256Key(secretName, env);
  const iv = crypto.randomBytes(IV_BYTE_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    keyVersion: CRYPTO_KEY_VERSION,
  };
}

/**
 * Decrypts an AES-256-GCM payload previously produced by `encryptText`.
 */
export function decryptText(
  payload: Pick<EncryptedPayload, 'ciphertext' | 'iv' | 'tag'> & { keyVersion?: number },
  secretName: string,
  env: CryptoEnv = process.env
): string {
  const key = deriveAes256Key(secretName, env);
  const iv = Buffer.from(payload.iv, 'base64');
  if (iv.length !== IV_BYTE_LENGTH) {
    throw new AppError('decryption_failed', 'Invalid encryption IV length.', 400);
  }

  const tag = Buffer.from(payload.tag, 'base64');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64');

  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new AppError(
      'decryption_failed',
      'Encrypted payload could not be decrypted.',
      400
    );
  }
}
