import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertCryptoSecrets,
  CRYPTO_KEY_VERSION,
  decryptText,
  encryptText,
  requireSecret,
} from './crypto';
import { verifyStartupSecrets } from '../index';

const VALID_HIDDEN_SECRET = 'hidden-secret-value-with-more-than-32-chars-0123456789';
const VALID_KEY_SECRET = 'provider-key-secret-value-with-more-than-32-chars-abcdef';

describe('Task 7: server/lib/crypto.ts (parameterized AES-256-GCM + strict secret length)', () => {
  it('refuses missing, placeholder, or < 32-character secrets', () => {
    assert.throws(
      () => requireSecret('HIDDEN_TEXT_SECRET', {}),
      (err: unknown) => (err as { code?: string })?.code === 'crypto_secret_missing'
    );

    assert.throws(
      () => requireSecret('HIDDEN_TEXT_SECRET', { HIDDEN_TEXT_SECRET: 'CHANGE_ME_32_BYTE_SECRET_PLACEHOLDER_VALUE' }),
      (err: unknown) => (err as { code?: string })?.code === 'crypto_secret_missing'
    );

    assert.throws(
      () => requireSecret('HIDDEN_TEXT_SECRET', { HIDDEN_TEXT_SECRET: 'short-secret-31-chars-123456789' }),
      (err: unknown) => (err as { code?: string })?.code === 'crypto_secret_too_short'
    );

    assert.throws(
      () => assertCryptoSecrets(['HIDDEN_TEXT_SECRET', 'KEY_ENCRYPTION_SECRET'], { HIDDEN_TEXT_SECRET: VALID_HIDDEN_SECRET }),
      (err: unknown) => (err as { code?: string })?.code === 'crypto_secret_missing'
    );
  });

  it('verifyStartupSecrets refuses to start in strict/production mode when HIDDEN_TEXT_SECRET or KEY_ENCRYPTION_SECRET is missing or short', () => {
    assert.throws(() => verifyStartupSecrets({}, true));
    assert.throws(() => verifyStartupSecrets({ HIDDEN_TEXT_SECRET: 'too-short' }, true));
    assert.throws(() => verifyStartupSecrets({ HIDDEN_TEXT_SECRET: VALID_HIDDEN_SECRET }, true));
    assert.equal(
      verifyStartupSecrets(
        { HIDDEN_TEXT_SECRET: VALID_HIDDEN_SECRET, KEY_ENCRYPTION_SECRET: VALID_KEY_SECRET },
        true
      ),
      true
    );
  });

  it('encrypts and decrypts with AES-256-GCM, fresh 12-byte IV every call, and keyVersion 1', () => {
    const env = {
      HIDDEN_TEXT_SECRET: VALID_HIDDEN_SECRET,
      KEY_ENCRYPTION_SECRET: VALID_KEY_SECRET,
    };

    const a = encryptText('Door code 4829#', 'HIDDEN_TEXT_SECRET', env);
    const b = encryptText('Door code 4829#', 'HIDDEN_TEXT_SECRET', env);

    assert.equal(a.keyVersion, CRYPTO_KEY_VERSION);
    assert.equal(a.keyVersion, 1);
    assert.equal(Buffer.from(a.iv, 'base64').length, 12);
    assert.equal(Buffer.from(b.iv, 'base64').length, 12);
    assert.notEqual(a.iv, b.iv, 'Each encryption must use a fresh random 12-byte IV');
    assert.notEqual(a.ciphertext, b.ciphertext);

    assert.equal(decryptText(a, 'HIDDEN_TEXT_SECRET', env), 'Door code 4829#');
    assert.equal(decryptText(b, 'HIDDEN_TEXT_SECRET', env), 'Door code 4829#');

    // Reusable with Task 10 KEY_ENCRYPTION_SECRET and domain-separated across keys
    const keyEnc = encryptText('sk-live-example-payload', 'KEY_ENCRYPTION_SECRET', env);
    assert.equal(decryptText(keyEnc, 'KEY_ENCRYPTION_SECRET', env), 'sk-live-example-payload');
    assert.throws(
      () => decryptText(keyEnc, 'HIDDEN_TEXT_SECRET', env),
      (err: unknown) => (err as { code?: string })?.code === 'decryption_failed'
    );
  });

  it('rejects tampered ciphertext, tag, or invalid IV length', () => {
    const env = { HIDDEN_TEXT_SECRET: VALID_HIDDEN_SECRET };
    const sealed = encryptText('Sensitive note', 'HIDDEN_TEXT_SECRET', env);

    const flipped = Buffer.from(sealed.ciphertext, 'base64');
    flipped[0] ^= 0xff;
    assert.throws(
      () => decryptText({ ...sealed, ciphertext: flipped.toString('base64') }, 'HIDDEN_TEXT_SECRET', env),
      (err: unknown) => (err as { code?: string })?.code === 'decryption_failed'
    );

    assert.throws(
      () => decryptText({ ...sealed, iv: Buffer.alloc(8).toString('base64') }, 'HIDDEN_TEXT_SECRET', env),
      (err: unknown) => (err as { code?: string })?.code === 'decryption_failed'
    );
  });
});
