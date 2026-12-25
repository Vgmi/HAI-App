import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_ENCRYPTION_SECRET_NAME } from '../../src/config';
import type { ProviderKeyDoc } from '../../src/types';
import { encryptText, type CryptoEnv } from './crypto';
import { AppError } from './errors';
import {
  extractKeyLast4,
  getKey,
  sanitizeErrorMessage,
  serializeKeyMeta,
  validateProviderKeyFormat,
} from './keys';

const TEST_ENV: CryptoEnv = {
  KEY_ENCRYPTION_SECRET: 'test-key-encryption-secret-at-least-32-chars-long-0123456789',
};

test('validateProviderKeyFormat accepts valid OpenAI, Anthropic, and Google keys', () => {
  const openai = validateProviderKeyFormat('openai', 'sk-proj-abc123DEF456ghi789JKL012');
  assert.equal(openai.ok, true);
  if (openai.ok) {
    assert.equal(openai.last4, 'L012');
    assert.equal(openai.provider, 'openai');
  }

  const anthropic = validateProviderKeyFormat('anthropic', 'sk-ant-api03-abcdef1234567890XYZ9');
  assert.equal(anthropic.ok, true);
  if (anthropic.ok) {
    assert.equal(anthropic.last4, 'XYZ9');
  }

  const google = validateProviderKeyFormat('google', 'AIzaSyB1234567890abcdefghijklmnopQRS9');
  assert.equal(google.ok, true);
  if (google.ok) {
    assert.equal(google.last4, 'QRS9');
  }
});

test('validateProviderKeyFormat rejects malformed keys without ever echoing raw key text', () => {
  const badOpenAi = 'not-an-openai-key-secret-value-12345';
  const r1 = validateProviderKeyFormat('openai', badOpenAi);
  assert.equal(r1.ok, false);
  if (!r1.ok) {
    assert.equal(r1.code, 'invalid_key_format');
    assert.equal(r1.message.includes(badOpenAi), false);
  }

  const badAnthropic = 'sk-wrongprefix-999999999999999999';
  const r2 = validateProviderKeyFormat('anthropic', badAnthropic);
  assert.equal(r2.ok, false);
  if (!r2.ok) {
    assert.equal(r2.message.includes(badAnthropic), false);
  }

  const badGoogle = 'AIzaShort';
  const r3 = validateProviderKeyFormat('google', badGoogle);
  assert.equal(r3.ok, false);
  if (!r3.ok) {
    assert.equal(r3.message.includes(badGoogle), false);
  }

  const withSpaces = ' sk-proj-abc123DEF456ghi789JKL012 ';
  const r4 = validateProviderKeyFormat('openai', withSpaces);
  assert.equal(r4.ok, false);
  if (!r4.ok) {
    assert.equal(r4.message.includes('abc123DEF456'), false);
  }
});

test('extractKeyLast4 returns strictly last 4 characters', () => {
  assert.equal(extractKeyLast4('sk-proj-1234567890abcdefWXYZ'), 'WXYZ');
  assert.equal(extractKeyLast4('abc'), '••••');
});

test('serializeKeyMeta strips any unexpected secret fields', () => {
  const dirtyDoc = {
    ownerId: 'u1',
    provider: 'openai',
    last4: 'WXYZ',
    status: 'ok',
    usedByAiIds: ['ai_1'],
    addedAt: '2026-01-01T00:00:00.000Z',
    lastError: null,
    ciphertext: 'SHOULD_NOT_APPEAR',
    iv: 'SHOULD_NOT_APPEAR',
    tag: 'SHOULD_NOT_APPEAR',
    apiKey: 'sk-proj-SECRET-LEAK-TEST-WXYZ',
  } as unknown as Parameters<typeof serializeKeyMeta>[1];

  const serialized = serializeKeyMeta('key_1', dirtyDoc);
  const json = JSON.stringify(serialized);
  assert.equal(json.includes('SHOULD_NOT_APPEAR'), false);
  assert.equal(json.includes('SECRET-LEAK-TEST'), false);
  assert.equal(serialized.last4, 'WXYZ');
  assert.deepEqual(serialized.usedByAiIds, ['ai_1']);
});

test('sanitizeErrorMessage redacts secret key if present', () => {
  const secret = 'sk-proj-supersecretkeyvalue123456';
  const sanitized = sanitizeErrorMessage(`Upstream failed for ${secret}`, secret);
  assert.equal(sanitized.includes(secret), false);
  assert.equal(sanitized.includes('[redacted]'), true);
});

test('getKey decrypts for owner and refuses non-owner, missing, or revoked keys', async () => {
  const plaintext = 'sk-proj-ownerKey1234567890abcdef9999';
  const enc = encryptText(plaintext, KEY_ENCRYPTION_SECRET_NAME, TEST_ENV);

  const storedDoc: ProviderKeyDoc = {
    ownerId: 'uid_owner',
    provider: 'openai',
    ciphertext: enc.ciphertext,
    iv: enc.iv,
    tag: enc.tag,
    keyVersion: enc.keyVersion,
    last4: '9999',
    status: 'ok',
    addedAt: new Date().toISOString() as unknown as ProviderKeyDoc['addedAt'],
  };

  // Owner succeeds and gets exact plaintext
  const decrypted = await getKey('key_abc123', 'uid_owner', {
    env: TEST_ENV,
    readProviderKeyDoc: async (id) => (id === 'key_abc123' ? storedDoc : null),
  });
  assert.equal(decrypted.apiKey, plaintext);
  assert.equal(decrypted.provider, 'openai');
  assert.equal(decrypted.last4, '9999');

  // Non-owner is refused with 403 forbidden
  await assert.rejects(
    () =>
      getKey('key_abc123', 'uid_attacker', {
        env: TEST_ENV,
        readProviderKeyDoc: async () => storedDoc,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.status, 403);
      assert.equal(err.code, 'forbidden');
      assert.equal(err.message.includes(plaintext), false);
      return true;
    }
  );

  // Missing key returns 404 key_not_found
  await assert.rejects(
    () =>
      getKey('key_missing', 'uid_owner', {
        env: TEST_ENV,
        readProviderKeyDoc: async () => null,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.status, 404);
      assert.equal(err.code, 'key_not_found');
      return true;
    }
  );

  // Revoked key returns 400 key_invalid
  await assert.rejects(
    () =>
      getKey('key_revoked', 'uid_owner', {
        env: TEST_ENV,
        readProviderKeyDoc: async () => ({ ...storedDoc, status: 'revoked' }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.status, 400);
      assert.equal(err.code, 'key_invalid');
      return true;
    }
  );
});
