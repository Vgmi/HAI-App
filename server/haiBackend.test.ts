import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  AI_HISTORY_MESSAGES,
  API_JSON_LIMIT_KB,
  PAGE_SIZE,
  PLANS,
} from '../src/config';
import { isSampleMode } from '../src/dev/sample';
import {
  api,
  computeBackoffDelayMs,
  mapHttpErrorCode,
  parseRetryAfterMs,
} from '../src/lib/api';
import {
  constantTimeSecretEquals,
  revealHiddenText,
  sanitizeHistoryForAi,
  sealHiddenText,
  sealProviderKeyFingerprint,
} from './crypto';
import { createApp } from './index';
import { getFirebaseAppletConfig } from './lib/firebaseAdmin';
import { buildServerSystemInstruction } from './personas';

const TEST_CRYPTO_ENV = {
  HIDDEN_TEXT_SECRET: 'test-hidden-text-secret-key-at-least-32-chars-0123456789',
  KEY_ENCRYPTION_SECRET: 'test-provider-key-secret-at-least-32-chars-abcdef012345',
};

test('sealHiddenText and revealHiddenText round-trip with AES-256-GCM', () => {
  const secret = '4819# · Basement B2';
  const sealed = sealHiddenText(secret, TEST_CRYPTO_ENV);
  assert.notEqual(sealed.ciphertext, secret);
  assert.equal(sealed.previewLength, secret.length);
  const revealed = revealHiddenText(sealed, TEST_CRYPTO_ENV);
  assert.equal(revealed, secret);
});

test('revealHiddenText rejects tampered ciphertext', () => {
  const sealed = sealHiddenText('top secret', TEST_CRYPTO_ENV);
  assert.throws(() =>
    revealHiddenText(
      {
        ...sealed,
        tag: Buffer.alloc(16, 1).toString('base64'),
      },
      TEST_CRYPTO_ENV
    )
  );
});

test('sanitizeHistoryForAi strips hidden markers and caps at AI_HISTORY_MESSAGES', () => {
  const turns = Array.from({ length: 20 }, (_, i) => ({
    senderName: 'Maya',
    isAi: false,
    text: i === 18 ? '[HIDDEN] 4819#' : `Message ${i + 1}`,
    time: '14:00',
  }));
  const cleaned = sanitizeHistoryForAi(turns);
  assert.equal(cleaned.length, AI_HISTORY_MESSAGES);
  assert.ok(cleaned.every((t) => !t.text.includes('4819#')));
  assert.equal(cleaned[cleaned.length - 1].text, 'Message 20');
});

test('buildServerSystemInstruction includes server persona, owner attribution, and privacy rule', () => {
  const instr = buildServerSystemInstruction({
    aiId: 'atlas',
    aiName: 'Atlas',
    ownerName: 'Lena Hartmann',
    personality: 'Planner',
    learningEnabled: true,
    chatName: 'Flat 4B',
  });
  assert.match(instr, /Atlas/);
  assert.match(instr, /Lena Hartmann/);
  assert.match(instr, /never see hidden text/i);
});

test('sealProviderKeyFingerprint never leaks raw label and constantTimeSecretEquals matches safely', () => {
  const fp = sealProviderKeyFingerprint('pixel', 'DALL·E 3', 'super-secret-value', TEST_CRYPTO_ENV);
  assert.match(fp, /^enc_[a-f0-9]{16}$/);
  assert.ok(!fp.includes('super-secret'));
  assert.equal(constantTimeSecretEquals('abc123', 'abc123'), true);
  assert.equal(constantTimeSecretEquals('abc123', 'abc124'), false);
  assert.equal(constantTimeSecretEquals(undefined, 'abc123'), false);
});

test('Task 1 config, sample mode gating, and API retry/error mapping helpers work cleanly', () => {
  assert.equal(PAGE_SIZE, 30);
  assert.equal(API_JSON_LIMIT_KB, 100);
  assert.deepEqual(PLANS, {
    free: { ais: 2, messagesPerDay: 100, publish: false },
    plus: { ais: 10, messagesPerDay: 1000, publish: true },
  });

  assert.equal(isSampleMode('?sample=1', true), true);
  assert.equal(isSampleMode('', true), false);
  assert.equal(isSampleMode('?sample=1', false), false);

  assert.equal(parseRetryAfterMs('2'), 2000);
  assert.equal(parseRetryAfterMs('invalid'), null);
  assert.equal(computeBackoffDelayMs(0, 1500, () => 0), 1500);
  assert.equal(computeBackoffDelayMs(0, null, () => 0), 250);
  assert.equal(computeBackoffDelayMs(2, null, () => 0), 1000);

  assert.equal(mapHttpErrorCode('/api/chats', 503), 'ERR_SYNC_503');
  assert.equal(mapHttpErrorCode('/api/messages', 504), 'ERR_HISTORY_TIMEOUT');
  assert.equal(mapHttpErrorCode('/api/projects', 502), 'ERR_PROJECTS_502');
  assert.equal(mapHttpErrorCode('/api/ais', 500), 'ERR_AI_LIST_500');
  assert.equal(mapHttpErrorCode('/api/session', 401), 'unauthenticated');
});

test('Express app serves /api/health, returns unauthenticated on missing token, enforces 100 KB limit, and protects /api/tick', async () => {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as {
      ok: boolean;
      data: { status: string; firebaseProjectId: string };
    };
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.data.status, 'ok');
    assert.equal(healthBody.data.firebaseProjectId, getFirebaseAppletConfig().projectId);
    assert.ok(healthRes.headers.get('x-request-id'));

    const unauthRes = await fetch(`${baseUrl}/api/session`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = (await unauthRes.json()) as { ok: boolean; code: string };
    assert.equal(unauthBody.ok, false);
    assert.equal(unauthBody.code, 'unauthenticated');

    // Verify 100 KB body limit returns 413 JSON without stack trace
    const oversized = JSON.stringify({ data: 'x'.repeat(110 * 1024) });
    const bigRes = await fetch(`${baseUrl}/api/ai/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    });
    assert.equal(bigRes.status, 413);
    const bigBody = (await bigRes.json()) as { ok: boolean; code: string };
    assert.equal(bigBody.ok, false);
    assert.equal(bigBody.code, 'payload_too_large');

    const prevTick = process.env.TICK_SECRET;
    process.env.TICK_SECRET = 'test-tick-secret-999';
    try {
      const badTick = await fetch(`${baseUrl}/api/tick`, { method: 'POST' });
      assert.equal(badTick.status, 401);
      const badTickBody = (await badTick.json()) as { ok: boolean; code: string };
      assert.equal(badTickBody.code, 'unauthenticated');

      const goodTick = await fetch(`${baseUrl}/api/tick`, {
        method: 'POST',
        headers: { 'x-tick-secret': 'test-tick-secret-999' },
      });
      assert.equal(goodTick.status, 200);
      const tickBody = (await goodTick.json()) as { ok: boolean; data: { tickedAt: string } };
      assert.equal(tickBody.ok, true);
      assert.ok(tickBody.data.tickedAt);
    } finally {
      if (prevTick === undefined) delete process.env.TICK_SECRET;
      else process.env.TICK_SECRET = prevTick;
    }

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
    const notFoundBody = (await notFound.json()) as { ok: boolean; code: string };
    assert.equal(notFoundBody.ok, false);
    assert.equal(notFoundBody.code, 'not_found');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('api() retries 429 and 503 up to 4 times honoring Retry-After and maps persistent 503 to ERR_SYNC_503', async () => {
  const slept: number[] = [];
  let calls = 0;

  const mockFetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ ok: false, code: 'rate_limited', message: 'Slow down' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
      });
    }
    if (calls === 2) {
      return new Response(JSON.stringify({ ok: false, code: 'ERR_SYNC_503', message: 'Busy' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true, data: { recovered: true } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const recovered = await api<{ recovered: boolean }>('/api/health', undefined, {
    requireAuth: false,
    fetchImpl: mockFetch,
    sleepImpl: async (ms) => {
      slept.push(ms);
    },
    randomImpl: () => 0,
  });

  assert.equal(recovered.ok, true);
  if (recovered.ok) {
    assert.equal(recovered.data.recovered, true);
  }
  assert.equal(calls, 3);
  assert.deepEqual(slept, [1000, 500]);

  let always503Calls = 0;
  const always503Fetch = (async () => {
    always503Calls += 1;
    return new Response(JSON.stringify({ ok: false, code: 'temporary', message: 'Unavailable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const failed = await api('/api/chats', undefined, {
    requireAuth: false,
    fetchImpl: always503Fetch,
    sleepImpl: async () => {},
    randomImpl: () => 0,
  });

  assert.equal(failed.ok, false);
  if (!failed.ok) {
    assert.equal(failed.code, 'ERR_SYNC_503');
  }
  assert.equal(always503Calls, 5); // 1 initial + 4 retries
});

