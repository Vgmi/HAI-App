import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { KEY_ENCRYPTION_SECRET_NAME, MAX_KEYS_PER_USER } from '../src/config';
import type {
  AuditDoc,
  KeyMetaDoc,
  KeyProvider,
  ProviderKeyDoc,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { encryptText, type CryptoEnv } from './lib/crypto';
import { AppError, errorHandler } from './lib/errors';
import {
  getKey,
  serializeKeyMeta,
  validateProviderKeyFormat,
} from './lib/keys';
import { createKeyRouter, type KeyStore } from './routes/keyRoutes';

const TEST_ENV: CryptoEnv = {
  KEY_ENCRYPTION_SECRET: 'route-test-key-encryption-secret-32-chars-minimum-9876543210',
};

interface MockAiRecord {
  id: string;
  ownerId: string;
  keyId: string | null;
  status: 'ok' | 'limit' | 'error';
  error: string | null;
}

class InMemoryKeyStore implements KeyStore {
  providerKeys = new Map<string, ProviderKeyDoc>();
  keyMetas = new Map<string, KeyMetaDoc>();
  ais = new Map<string, MockAiRecord>();
  audits: AuditDoc[] = [];
  private seq = 1;

  async listKeys({ uid }: { uid: string }) {
    const keys = Array.from(this.keyMetas.entries())
      .filter(([, meta]) => meta.ownerId === uid && meta.status !== 'revoked')
      .map(([id, meta]) => serializeKeyMeta(id, meta));
    return { keys };
  }

  async addKey({
    uid,
    provider,
    apiKey,
    nowMs,
    env,
  }: {
    uid: string;
    provider: KeyProvider;
    apiKey: string;
    nowMs: number;
    env?: CryptoEnv;
  }) {
    const check = validateProviderKeyFormat(provider, apiKey);
    if (!check.ok) {
      throw new AppError(check.code, check.message, 400);
    }

    const existingCount = Array.from(this.keyMetas.values()).filter(
      (k) => k.ownerId === uid && k.status !== 'revoked'
    ).length;
    if (existingCount >= MAX_KEYS_PER_USER) {
      throw new AppError(
        'key_limit',
        `You can store at most ${MAX_KEYS_PER_USER} provider keys.`,
        400
      );
    }

    const encrypted = encryptText(check.key, KEY_ENCRYPTION_SECRET_NAME, env ?? TEST_ENV);
    const id = `key_${this.seq++}`;
    const nowIso = new Date(nowMs).toISOString() as unknown as KeyMetaDoc['addedAt'];

    this.providerKeys.set(id, {
      ownerId: uid,
      provider,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      tag: encrypted.tag,
      keyVersion: encrypted.keyVersion,
      last4: check.last4,
      status: 'ok',
      addedAt: nowIso,
      updatedAt: nowIso,
    });

    const meta: KeyMetaDoc = {
      ownerId: uid,
      provider,
      last4: check.last4,
      status: 'ok',
      usedByAiIds: [],
      addedAt: nowIso,
      lastError: null,
    };
    this.keyMetas.set(id, meta);

    this.audits.push({
      uid,
      action: 'key_add',
      targetPath: `provider_keys/${id}`,
      meta: { keyId: id, provider, last4: check.last4 },
      createdAt: nowIso,
    });

    return { key: serializeKeyMeta(id, meta) };
  }

  async replaceKey({
    uid,
    keyId,
    apiKey,
    nowMs,
    env,
  }: {
    uid: string;
    keyId: string;
    apiKey: string;
    nowMs: number;
    env?: CryptoEnv;
  }) {
    const meta = this.keyMetas.get(keyId);
    const secret = this.providerKeys.get(keyId);
    if (!meta || !secret) {
      throw new AppError('not_found', 'Provider key not found.', 404);
    }
    if (meta.ownerId !== uid || secret.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may replace this key.', 403);
    }

    const provider = meta.provider as KeyProvider;
    const check = validateProviderKeyFormat(provider, apiKey);
    if (!check.ok) {
      throw new AppError(check.code, check.message, 400);
    }

    const encrypted = encryptText(check.key, KEY_ENCRYPTION_SECRET_NAME, env ?? TEST_ENV);
    const nowIso = new Date(nowMs).toISOString() as unknown as KeyMetaDoc['addedAt'];

    const clearedAiIds: string[] = [];
    for (const ai of this.ais.values()) {
      if (ai.ownerId === uid && ai.keyId === keyId) {
        ai.status = 'ok';
        ai.error = null;
        clearedAiIds.push(ai.id);
      }
    }

    this.providerKeys.set(keyId, {
      ...secret,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      tag: encrypted.tag,
      keyVersion: encrypted.keyVersion,
      last4: check.last4,
      status: 'ok',
      updatedAt: nowIso,
    });

    const updatedMeta: KeyMetaDoc = {
      ...meta,
      last4: check.last4,
      status: 'ok',
      lastError: null,
      usedByAiIds: clearedAiIds,
    };
    this.keyMetas.set(keyId, updatedMeta);

    this.audits.push({
      uid,
      action: 'key_replace',
      targetPath: `provider_keys/${keyId}`,
      meta: { keyId, provider, last4: check.last4, clearedAiCount: clearedAiIds.length },
      createdAt: nowIso,
    });

    return {
      key: serializeKeyMeta(keyId, updatedMeta),
      clearedAiIds,
    };
  }

  async removeKey({ uid, keyId, nowMs }: { uid: string; keyId: string; nowMs: number }) {
    const meta = this.keyMetas.get(keyId);
    if (!meta) {
      throw new AppError('not_found', 'Provider key not found.', 404);
    }
    if (meta.ownerId !== uid) {
      throw new AppError('forbidden', 'Only the owner may remove this key.', 403);
    }

    const affectedAiIds: string[] = [];
    for (const ai of this.ais.values()) {
      if (ai.ownerId === uid && ai.keyId === keyId) {
        ai.keyId = null;
        ai.status = 'error';
        ai.error = 'No key';
        affectedAiIds.push(ai.id);
      }
    }

    this.providerKeys.delete(keyId);
    this.keyMetas.delete(keyId);

    this.audits.push({
      uid,
      action: 'key_remove',
      targetPath: `provider_keys/${keyId}`,
      meta: {
        keyId,
        provider: meta.provider,
        last4: meta.last4,
        affectedAiCount: affectedAiIds.length,
      },
      createdAt: new Date(nowMs).toISOString() as unknown as KeyMetaDoc['addedAt'],
    });

    return { keyId, affectedAiIds };
  }
}

async function createTestServer(
  store: InMemoryKeyStore,
  verifyKeyLive?: (params: { provider: KeyProvider; apiKey: string }) => Promise<unknown>
) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createKeyRouter({
      store,
      env: TEST_ENV,
      nowFn: () => Date.UTC(2026, 4, 1, 12, 0, 0),
      verifyKeyLive: verifyKeyLive ?? (async () => ({ text: 'OK', tokensIn: 4, tokensOut: 1 })),
      authMiddleware: (req, res, next) => {
        const uid = req.header('x-test-uid');
        if (!uid) {
          res.status(401).json({ ok: false, code: 'unauthorized', message: 'Login required.' });
          return;
        }
        (req as AuthenticatedRequest).user = {
          uid,
          email: `${uid}@hai.test`,
          emailVerified: true,
          name: uid,
          picture: null,
        };
        (req as AuthenticatedRequest).uid = uid;
        next();
      },
    })
  );
  app.use('/api', errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function request(
    method: string,
    path: string,
    opts: { uid?: string; body?: unknown } = {}
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.uid ? { 'x-test-uid': opts.uid } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const json = JSON.parse(text);
    return { status: res.status, json, rawText: text };
  }

  return { server, request };
}

test('Task 10 provider key routes: add, enforce 10-key cap, replace clears AI errors, remove sets No key, zero key leakage & audit logs', async () => {
  const store = new InMemoryKeyStore();
  const { server, request } = await createTestServer(store);

  try {
    // 1. Unauthenticated request rejected
    const unauth = await request('POST', '/api/keys', {
      body: { provider: 'openai', apiKey: 'sk-proj-11112222333344445555ABCD' },
    });
    assert.equal(unauth.status, 401);

    // 2. Invalid provider rejected
    const badProv = await request('POST', '/api/keys', {
      uid: 'u1',
      body: { provider: 'hai', apiKey: 'sk-proj-11112222333344445555ABCD' },
    });
    assert.equal(badProv.status, 400);
    assert.equal(badProv.json.code, 'invalid_provider');
    assert.equal(badProv.rawText.includes('11112222333344445555'), false);

    // 3. Invalid key format rejected and never echoed in response
    const badSecret = 'bad-format-super-secret-value-xyz';
    const badFmt = await request('POST', '/api/keys', {
      uid: 'u1',
      body: { provider: 'openai', apiKey: badSecret },
    });
    assert.equal(badFmt.status, 400);
    assert.equal(badFmt.json.code, 'invalid_key_format');
    assert.equal(badFmt.rawText.includes(badSecret), false);

    // 4. Add valid OpenAI key -> encrypted into provider_keys, returns ONLY key_meta (last4, status 'ok')
    const firstSecret = 'sk-proj-firstOpenAiSecret1234567890A1B2';
    const addRes = await request('POST', '/api/keys', {
      uid: 'u1',
      body: { provider: 'openai', apiKey: firstSecret },
    });
    assert.equal(addRes.status, 201);
    assert.equal(addRes.json.ok, true);
    const keyId = addRes.json.data.key.id as string;
    assert.equal(addRes.json.data.key.provider, 'openai');
    assert.equal(addRes.json.data.key.last4, 'A1B2');
    assert.equal(addRes.json.data.key.status, 'ok');
    assert.deepEqual(addRes.json.data.key.usedByAiIds, []);
    // Response MUST NEVER contain raw key, ciphertext, iv, or tag
    assert.equal(addRes.rawText.includes(firstSecret), false);
    assert.equal(addRes.rawText.includes('ciphertext'), false);
    assert.equal(addRes.rawText.includes('"iv"'), false);

    // Stored provider_keys document uses AES-256-GCM keyVersion 1 and decrypts via getKey for owner only
    const storedSecret = store.providerKeys.get(keyId);
    assert.ok(storedSecret);
    assert.equal(storedSecret.keyVersion, 1);
    assert.notEqual(storedSecret.ciphertext, firstSecret);
    const firstIv = storedSecret.iv;

    const decrypted1 = await getKey(keyId, 'u1', {
      env: TEST_ENV,
      readProviderKeyDoc: async (id) => store.providerKeys.get(id) ?? null,
    });
    assert.equal(decrypted1.apiKey, firstSecret);

    // Link two AIs in error state to this key
    store.ais.set('ai_1', {
      id: 'ai_1',
      ownerId: 'u1',
      keyId,
      status: 'error',
      error: 'Provider rejected key',
    });
    store.ais.set('ai_2', {
      id: 'ai_2',
      ownerId: 'u1',
      keyId,
      status: 'error',
      error: 'Provider rejected key',
    });

    // 5. Non-owner cannot replace or remove key
    const otherReplace = await request('POST', `/api/keys/${keyId}/replace`, {
      uid: 'u2',
      body: { apiKey: 'sk-proj-attackerKey1234567890ZZZZ' },
    });
    assert.equal(otherReplace.status, 403);
    assert.equal(otherReplace.rawText.includes('attackerKey'), false);

    const otherRemove = await request('POST', `/api/keys/${keyId}/remove`, {
      uid: 'u2',
      body: {},
    });
    assert.equal(otherRemove.status, 403);

    // 6. Owner replaces key -> fresh IV, updated last4, status 'ok', clears error on EVERY AI using it
    const replacementSecret = 'sk-proj-secondOpenAiSecret9876543210C3D4';
    const replaceRes = await request('POST', `/api/keys/${keyId}/replace`, {
      uid: 'u1',
      body: { apiKey: replacementSecret },
    });
    assert.equal(replaceRes.status, 200);
    assert.equal(replaceRes.json.data.key.last4, 'C3D4');
    assert.equal(replaceRes.json.data.key.status, 'ok');
    assert.deepEqual(replaceRes.json.data.clearedAiIds.sort(), ['ai_1', 'ai_2']);
    assert.equal(replaceRes.rawText.includes(replacementSecret), false);

    const storedAfterReplace = store.providerKeys.get(keyId);
    assert.ok(storedAfterReplace);
    assert.notEqual(storedAfterReplace.iv, firstIv); // Fresh 12-byte IV
    assert.equal(store.ais.get('ai_1')?.status, 'ok');
    assert.equal(store.ais.get('ai_1')?.error, null);
    assert.equal(store.ais.get('ai_2')?.status, 'ok');
    assert.equal(store.ais.get('ai_2')?.error, null);

    const decrypted2 = await getKey(keyId, 'u1', {
      env: TEST_ENV,
      readProviderKeyDoc: async (id) => store.providerKeys.get(id) ?? null,
    });
    assert.equal(decrypted2.apiKey, replacementSecret);

    // 7. Owner removes key -> deletes provider_keys & key_meta, leaves AIs in error 'No key'
    const removeRes = await request('POST', `/api/keys/${keyId}/remove`, {
      uid: 'u1',
      body: {},
    });
    assert.equal(removeRes.status, 200);
    assert.deepEqual(removeRes.json.data.affectedAiIds.sort(), ['ai_1', 'ai_2']);
    assert.equal(store.providerKeys.has(keyId), false);
    assert.equal(store.keyMetas.has(keyId), false);
    assert.equal(store.ais.get('ai_1')?.keyId, null);
    assert.equal(store.ais.get('ai_1')?.status, 'error');
    assert.equal(store.ais.get('ai_1')?.error, 'No key');
    assert.equal(store.ais.get('ai_2')?.error, 'No key');

    // 8. Audit entries exist for add, replace, remove — and NONE contain any raw key text
    assert.deepEqual(
      store.audits.map((a) => a.action),
      ['key_add', 'key_replace', 'key_remove']
    );
    const auditBlob = JSON.stringify(store.audits);
    assert.equal(auditBlob.includes(firstSecret), false);
    assert.equal(auditBlob.includes(replacementSecret), false);
    assert.equal(auditBlob.includes('firstOpenAiSecret'), false);
    assert.equal(auditBlob.includes('secondOpenAiSecret'), false);

    // 9. Enforce max 10 keys per user
    for (let i = 0; i < MAX_KEYS_PER_USER; i++) {
      const r = await request('POST', '/api/keys', {
        uid: 'u1',
        body: {
          provider: i % 3 === 0 ? 'openai' : i % 3 === 1 ? 'anthropic' : 'google',
          apiKey:
            i % 3 === 0
              ? `sk-proj-captest000000000000000${String(i).padStart(2, '0')}`
              : i % 3 === 1
                ? `sk-ant-captest000000000000000${String(i).padStart(2, '0')}`
                : `AIzaSyCapTest000000000000000000000${String(i).padStart(2, '0')}`,
        },
      });
      assert.equal(r.status, 201);
    }

    const overCap = await request('POST', '/api/keys', {
      uid: 'u1',
      body: {
        provider: 'openai',
        apiKey: 'sk-proj-eleventhKeyShouldFail0011',
      },
    });
    assert.equal(overCap.status, 400);
    assert.equal(overCap.json.code, 'key_limit');
    assert.equal(overCap.rawText.includes('eleventhKeyShouldFail'), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Task 11 integration: POST /api/keys runs 5-token test before saving and returns provider_auth when refused', async () => {
  const store = new InMemoryKeyStore();
  let verifyCalls = 0;
  const { server, request } = await createTestServer(store, async () => {
    verifyCalls += 1;
    throw new AppError(
      'provider_auth',
      'OpenAI returned 401 for key ····8888 at 12:00. The API key was refused.',
      400
    );
  });

  try {
    const refusedSecret = 'sk-proj-refusedLiveKey12345678908888';
    const res = await request('POST', '/api/keys', {
      uid: 'u1',
      body: { provider: 'openai', apiKey: refusedSecret },
    });
    assert.equal(verifyCalls, 1);
    assert.equal(res.status, 400);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.code, 'provider_auth');
    assert.equal(res.rawText.includes(refusedSecret), false);
    // Must NOT have saved anything to provider_keys or key_meta
    assert.equal(store.providerKeys.size, 0);
    assert.equal(store.keyMetas.size, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
