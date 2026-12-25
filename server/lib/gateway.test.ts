import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_CIRCUIT_BREAKER_COOLDOWN_MS,
  AI_CIRCUIT_BREAKER_FAILURES,
  KEY_TEST_MAX_TOKENS,
  PLATFORM_TOKEN_CAP_PER_REPLY,
} from '../../src/config';
import type { AiPrivateDoc, AiPublicDoc, KeyMetaDoc } from '../../src/types';
import { AppError } from './errors';
import {
  callModel,
  computeNextCircuitBreakerState,
  formatOwnerGatewayError,
  GatewayLoadLimiter,
  resolveMaxTokens,
  shouldIncrementMessages,
  testProviderKeyLive,
  type GatewayLogEntry,
  type GatewayStore,
  type LoadedAiContext,
} from './gateway';
import { callAnthropic } from './providers/anthropic';
import { callGoogle } from './providers/google';
import { callOpenAi } from './providers/openai';
import { assertAllowedProviderUrl, ProviderAdapterError } from './providers/types';

class InMemoryGatewayStore implements GatewayStore {
  contexts = new Map<string, LoadedAiContext>();
  authFailures: Array<{
    aiId: string;
    keyId: string | null;
    httpStatus: number;
    ownerMessage: string;
  }> = [];
  usageRecords: Array<{
    aiId: string;
    ownerId: string;
    dateKey: string;
    incrementMessages: boolean;
    tokensIn: number;
    tokensOut: number;
    costEstimate: number;
  }> = [];

  async loadAiContext(aiId: string): Promise<LoadedAiContext | null> {
    return this.contexts.get(aiId) ?? null;
  }

  async recordAuthFailure(params: {
    aiId: string;
    keyId: string | null;
    httpStatus: number;
    ownerMessage: string;
    nowMs: number;
  }): Promise<void> {
    this.authFailures.push({
      aiId: params.aiId,
      keyId: params.keyId,
      httpStatus: params.httpStatus,
      ownerMessage: params.ownerMessage,
    });
    const ctx = this.contexts.get(params.aiId);
    if (ctx) {
      ctx.aiPrivate.status = 'error';
      ctx.aiPrivate.error = params.ownerMessage;
      ctx.aiPrivate.errorDetail = {
        code: params.httpStatus === 403 ? 403 : 401,
        message: 'API key was rejected',
      };
      if (ctx.keyMeta && params.keyId === ctx.keyMeta.id) {
        const nextBreaker = computeNextCircuitBreakerState(ctx.keyMeta, params.nowMs);
        ctx.keyMeta.status = 'bad';
        ctx.keyMeta.lastError = 'API key was rejected';
        ctx.keyMeta.breakerFailures = nextBreaker.breakerFailures;
        ctx.keyMeta.breakerWindowStartMs = nextBreaker.breakerWindowStartMs;
        ctx.keyMeta.breakerUntilMs = nextBreaker.breakerUntilMs;
      }
    }
  }

  async recordKeyFailure(params: {
    keyId: string;
    nowMs: number;
  }): Promise<{ failures: number; breakerUntilMs: number | null }> {
    for (const ctx of this.contexts.values()) {
      if (ctx.keyMeta && ctx.keyMeta.id === params.keyId) {
        const nextBreaker = computeNextCircuitBreakerState(ctx.keyMeta, params.nowMs);
        ctx.keyMeta.breakerFailures = nextBreaker.breakerFailures;
        ctx.keyMeta.breakerWindowStartMs = nextBreaker.breakerWindowStartMs;
        ctx.keyMeta.breakerUntilMs = nextBreaker.breakerUntilMs;
        return {
          failures: nextBreaker.breakerFailures,
          breakerUntilMs: nextBreaker.breakerUntilMs,
        };
      }
    }
    return { failures: 0, breakerUntilMs: null };
  }

  async resetKeyBreaker(params: { keyId: string }): Promise<void> {
    for (const ctx of this.contexts.values()) {
      if (ctx.keyMeta && ctx.keyMeta.id === params.keyId) {
        ctx.keyMeta.breakerFailures = 0;
        ctx.keyMeta.breakerWindowStartMs = null;
        ctx.keyMeta.breakerUntilMs = null;
      }
    }
  }

  async recordUsageSuccess(params: {
    aiId: string;
    ownerId: string;
    dateKey: string;
    incrementMessages: boolean;
    tokensIn: number;
    tokensOut: number;
    costEstimate: number;
  }): Promise<void> {
    this.usageRecords.push(params);
  }
}

function makeAiContext(opts: {
  aiId: string;
  name: string;
  ownerId: string;
  provider: 'openai' | 'anthropic' | 'google' | 'hai';
  model: string;
  keyId?: string | null;
  keyLast4?: string;
  maxTokens?: number;
}): LoadedAiContext {
  const aiPublic: AiPublicDoc = {
    ownerId: opts.ownerId,
    name: opts.name,
    role: 'Assistant',
    provider: opts.provider,
    model: opts.model,
    about: '',
    avatarSeed: 'seed',
    whoCanAsk: 'chats',
    listed: false,
  };
  const aiPrivate: AiPrivateDoc = {
    ownerId: opts.ownerId,
    provider: opts.provider,
    personalityId: 'builtin_concise',
    defaultTrigger: 'mention',
    memoryDefault: true,
    dailyLimit: 100,
    maxTokens: opts.maxTokens,
    warnAtPercent: 85,
    alwaysApprovedUids: [opts.ownerId],
    keyId: opts.keyId ?? null,
    status: 'ok',
    error: null,
    resetsAt: null,
  };
  const keyMeta: (KeyMetaDoc & { id: string }) | null = opts.keyId
    ? {
        id: opts.keyId,
        ownerId: opts.ownerId,
        provider: opts.provider,
        last4: opts.keyLast4 ?? '71bc',
        status: 'ok',
        usedByAiIds: [opts.aiId],
        addedAt: new Date().toISOString() as unknown as KeyMetaDoc['addedAt'],
        lastError: null,
      }
    : null;
  return { aiId: opts.aiId, aiPublic, aiPrivate, keyMeta };
}

test('assertAllowedProviderUrl permits only exact PROVIDER_HOSTS over HTTPS', () => {
  assert.equal(
    assertAllowedProviderUrl('openai', 'https://api.openai.com/v1/chat/completions').hostname,
    'api.openai.com'
  );
  assert.equal(
    assertAllowedProviderUrl('anthropic', 'https://api.anthropic.com/v1/messages').hostname,
    'api.anthropic.com'
  );
  assert.equal(
    assertAllowedProviderUrl('google', 'https://generativelanguage.googleapis.com').hostname,
    'generativelanguage.googleapis.com'
  );

  // Rejects subdomains, HTTP, custom ports, and SSRF targets
  assert.throws(() => assertAllowedProviderUrl('openai', 'http://api.openai.com/v1/chat/completions'));
  assert.throws(() => assertAllowedProviderUrl('openai', 'https://evil.api.openai.com/v1/chat/completions'));
  assert.throws(() => assertAllowedProviderUrl('openai', 'https://api.openai.com:8443/v1/chat/completions'));
  assert.throws(() => assertAllowedProviderUrl('anthropic', 'https://169.254.169.254/latest/meta-data'));
  assert.throws(() => assertAllowedProviderUrl('google', 'https://api.openai.com/v1/chat/completions'));
});

test('OpenAI, Anthropic, and Google adapters parse replies/tokens and map typed errors', async () => {
  // OpenAI success
  const openaiRes = await callOpenAi(
    {
      apiKey: 'sk-proj-testkey00000000000071bc',
      model: 'gpt-4.1-mini',
      system: 'Be crisp.',
      messages: [{ role: 'user', text: 'Hi' }],
      maxTokens: 64,
      timeoutMs: 5_000,
    },
    {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Hello from OpenAI' } }],
            usage: { prompt_tokens: 12, completion_tokens: 7 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.deepEqual(openaiRes, { text: 'Hello from OpenAI', tokensIn: 12, tokensOut: 7 });

  // OpenAI 401 -> provider_auth
  await assert.rejects(
    () =>
      callOpenAi(
        {
          apiKey: 'sk-proj-bad000000000000071bc',
          model: 'gpt-4.1-mini',
          messages: [{ role: 'user', text: 'Hi' }],
          maxTokens: 10,
          timeoutMs: 5_000,
        },
        { fetchFn: async () => new Response('Unauthorized', { status: 401 }) }
      ),
    (err: unknown) => err instanceof ProviderAdapterError && err.code === 'provider_auth'
  );

  // Anthropic success + 429 -> provider_rate
  const anthRes = await callAnthropic(
    {
      apiKey: 'sk-ant-testkey0000000000009999',
      model: 'claude-3-5-haiku-20241022',
      system: 'Be concise.',
      messages: [{ role: 'user', text: 'Hi' }],
      maxTokens: 64,
      timeoutMs: 5_000,
    },
    {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            content: [{ type: 'text', text: 'Hello from Claude' }],
            usage: { input_tokens: 15, output_tokens: 9 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.deepEqual(anthRes, { text: 'Hello from Claude', tokensIn: 15, tokensOut: 9 });

  await assert.rejects(
    () =>
      callAnthropic(
        {
          apiKey: 'sk-ant-testkey0000000000009999',
          model: 'claude-3-5-haiku-20241022',
          messages: [{ role: 'user', text: 'Hi' }],
          maxTokens: 10,
          timeoutMs: 5_000,
        },
        { fetchFn: async () => new Response('Rate limited', { status: 429 }) }
      ),
    (err: unknown) => err instanceof ProviderAdapterError && err.code === 'provider_rate'
  );

  // Google adapter via mocked @google/genai client (also verifies legacy gemini-2.5-flash -> gemini-3.5-flash-lite remap)
  let capturedGoogleModel = '';
  const googleRes = await callGoogle(
    {
      apiKey: 'AIzaSyTestGoogleKey0000000000000000000',
      model: 'gemini-2.5-flash',
      messages: [{ role: 'user', text: 'Hi' }],
      maxTokens: 50,
      timeoutMs: 5_000,
    },
    {
      createClient: () =>
        ({
          models: {
            generateContent: async (req: { model: string }) => {
              capturedGoogleModel = req.model;
              return {
                text: 'Hello from Gemini',
                usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 6 },
              };
            },
          },
        }) as unknown as import('@google/genai').GoogleGenAI,
    }
  );
  assert.equal(capturedGoogleModel, 'gemini-3.5-flash-lite');
  assert.deepEqual(googleRes, { text: 'Hello from Gemini', tokensIn: 11, tokensOut: 6 });

  // Gemini 2.5 Pro remaps to gemini-4-hydrogen with LOW thinkingConfig
  let capturedProReq: { model?: string; config?: { thinkingConfig?: { thinkingLevel?: string } } } = {};
  await callGoogle(
    {
      apiKey: 'AIzaSyTestGoogleKey0000000000000000000',
      model: 'gemini-2.5-pro',
      messages: [{ role: 'user', text: 'Hi' }],
      maxTokens: 200,
      timeoutMs: 5_000,
    },
    {
      createClient: () =>
        ({
          models: {
            generateContent: async (req: {
              model?: string;
              config?: { thinkingConfig?: { thinkingLevel?: string } };
            }) => {
              capturedProReq = req;
              return {
                text: 'OK',
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
              };
            },
          },
        }) as unknown as import('@google/genai').GoogleGenAI,
    }
  );
  assert.equal(capturedProReq.model, 'gemini-4-hydrogen');
  assert.equal(capturedProReq.config?.thinkingConfig?.thinkingLevel, 'LOW');

  // Google API_KEY_INVALID -> provider_auth
  await assert.rejects(
    () =>
      callGoogle(
        {
          apiKey: 'AIzaSyBadGoogleKey00000000000000000000',
          model: 'gemini-2.5-flash',
          messages: [{ role: 'user', text: 'Hi' }],
          maxTokens: 5,
          timeoutMs: 5_000,
        },
        {
          createClient: () =>
            ({
              models: {
                generateContent: async () => {
                  throw Object.assign(new Error('API_KEY_INVALID'), { status: 400 });
                },
              },
            }) as unknown as import('@google/genai').GoogleGenAI,
        }
      ),
    (err: unknown) => err instanceof ProviderAdapterError && err.code === 'provider_auth'
  );
});

test('resolveMaxTokens clamps to requested, AI cap, and PLATFORM_TOKEN_CAP_PER_REPLY for hai', () => {
  assert.equal(resolveMaxTokens({ requested: 800, aiCap: 600, provider: 'hai' }), PLATFORM_TOKEN_CAP_PER_REPLY);
  assert.equal(resolveMaxTokens({ requested: 150, aiCap: 600, provider: 'hai' }), 150);
  assert.equal(resolveMaxTokens({ requested: 800, aiCap: 600, provider: 'openai' }), 600);
  assert.equal(shouldIncrementMessages('reply'), true);
  assert.equal(shouldIncrementMessages('summary'), true);
  assert.equal(shouldIncrementMessages('decide'), false);
  assert.equal(shouldIncrementMessages('memory'), false);
});

test('formatOwnerGatewayError produces clear owner-facing messages', () => {
  const ts = Date.UTC(2026, 4, 1, 11, 20, 0);
  assert.equal(
    formatOwnerGatewayError({
      code: 'provider_auth',
      provider: 'openai',
      aiName: 'Pixel',
      keyLast4: '71bc',
      httpStatus: 401,
      nowMs: ts,
    }),
    "OpenAI returned 401 for key ····71bc at 11:20. Pixel can't reply until you replace it."
  );

  assert.equal(
    formatOwnerGatewayError({
      code: 'provider_timeout',
      provider: 'openai',
      aiName: 'Pixel',
      nowMs: ts,
      timeoutSeconds: 30,
    }),
    'The request timed out after 30 s. Nothing was sent.'
  );
});

test('callModel uses GEMINI_API_KEY for hai, increments usage by purpose, and logs zero secrets or prompts', async () => {
  const store = new InMemoryGatewayStore();
  store.contexts.set(
    'ai_hai',
    makeAiContext({
      aiId: 'ai_hai',
      name: 'Atlas',
      ownerId: 'u1',
      provider: 'hai',
      model: 'gemini-2.5-flash',
      maxTokens: 900,
    })
  );

  const logs: GatewayLogEntry[] = [];
  let seenMaxTokens = 0;
  let seenApiKey = '';

  const secretSystem = 'TOP_SECRET_PERSONA_INSTRUCTIONS_XYZ';
  const secretPrompt = 'PRIVATE_USER_MESSAGE_ABC';
  const platformKey = 'AIzaSyPlatformSecretKey0000000000000001';

  const res = await callModel(
    {
      aiId: 'ai_hai',
      system: secretSystem,
      messages: [{ role: 'user', text: secretPrompt }],
      maxTokens: 800,
      purpose: 'reply',
    },
    {
      store,
      env: { GEMINI_API_KEY: platformKey },
      loadLimiter: new GatewayLoadLimiter(),
      logFn: (entry) => logs.push(entry),
      adapters: {
        google: async (input) => {
          seenMaxTokens = input.maxTokens;
          seenApiKey = input.apiKey;
          return { text: 'Done.', tokensIn: 100, tokensOut: 40 };
        },
      },
    }
  );

  assert.equal(seenApiKey, platformKey);
  assert.equal(seenMaxTokens, PLATFORM_TOKEN_CAP_PER_REPLY);
  assert.equal(res.text, 'Done.');
  assert.equal(store.usageRecords.length, 1);
  assert.equal(store.usageRecords[0].incrementMessages, true);
  assert.equal(store.usageRecords[0].tokensIn, 100);
  assert.equal(store.usageRecords[0].tokensOut, 40);
  assert.ok(store.usageRecords[0].costEstimate > 0);

  // Silent purpose ('decide') does NOT increment messages
  await callModel(
    {
      aiId: 'ai_hai',
      messages: [{ role: 'user', text: 'Should I reply?' }],
      maxTokens: 20,
      purpose: 'decide',
    },
    {
      store,
      env: { GEMINI_API_KEY: platformKey },
      loadLimiter: new GatewayLoadLimiter(),
      logFn: (entry) => logs.push(entry),
      adapters: {
        google: async () => ({ text: 'no', tokensIn: 20, tokensOut: 2 }),
      },
    }
  );
  assert.equal(store.usageRecords[1].incrementMessages, false);

  // Logs NEVER contain keys, system text, or message text
  const logBlob = JSON.stringify(logs);
  assert.equal(logBlob.includes(platformKey), false);
  assert.equal(logBlob.includes(secretSystem), false);
  assert.equal(logBlob.includes(secretPrompt), false);
});

test('callModel retries once after 429 or timeout, and never retries 401 auth failure', async () => {
  const store = new InMemoryGatewayStore();
  store.contexts.set(
    'ai_pixel',
    makeAiContext({
      aiId: 'ai_pixel',
      name: 'Pixel',
      ownerId: 'u1',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      keyId: 'key_1',
      keyLast4: '71bc',
    })
  );

  const sleepDelays: number[] = [];
  let rateAttempts = 0;

  const rateResult = await callModel(
    {
      aiId: 'ai_pixel',
      messages: [{ role: 'user', text: 'Retry me' }],
      maxTokens: 50,
      purpose: 'reply',
    },
    {
      store,
      loadLimiter: new GatewayLoadLimiter(),
      retryDelayMs: 1_000,
      sleepFn: async (ms) => {
        sleepDelays.push(ms);
      },
      logFn: () => {},
      getKeyFn: async () => ({
        keyId: 'key_1',
        ownerId: 'u1',
        provider: 'openai',
        apiKey: 'sk-proj-secret00000000000071bc',
        last4: '71bc',
      }),
      adapters: {
        openai: async () => {
          rateAttempts += 1;
          if (rateAttempts === 1) {
            throw new ProviderAdapterError('provider_rate', '429', 429);
          }
          return { text: 'Recovered after 429', tokensIn: 10, tokensOut: 5 };
        },
      },
    }
  );

  assert.equal(rateAttempts, 2);
  assert.deepEqual(sleepDelays, [1_000]);
  assert.equal(rateResult.text, 'Recovered after 429');

  // 401 does NOT retry, marks key 'bad', marks AI error with {code:401, message:'API key was rejected'}
  let authAttempts = 0;
  const nowMs = Date.UTC(2026, 4, 1, 11, 20, 0);
  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_pixel',
          system: 'SECRET_PERSONA_SHOULD_NEVER_LEAK',
          messages: [{ role: 'user', text: 'Hello' }],
          maxTokens: 50,
          purpose: 'reply',
        },
        {
          store,
          loadLimiter: new GatewayLoadLimiter(),
          nowFn: () => nowMs,
          logFn: () => {},
          getKeyFn: async () => ({
            keyId: 'key_1',
            ownerId: 'u1',
            provider: 'openai',
            apiKey: 'sk-proj-rejectedSecret000071bc',
            last4: '71bc',
          }),
          adapters: {
            openai: async () => {
              authAttempts += 1;
              throw new ProviderAdapterError('provider_auth', 'Unauthorized', 401);
            },
          },
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, 'provider_auth');
      assert.equal(
        err.message,
        "OpenAI returned 401 for key ····71bc at 11:20. Pixel can't reply until you replace it."
      );
      assert.equal(err.message.includes('SECRET_PERSONA'), false);
      assert.equal(err.message.includes('rejectedSecret'), false);
      return true;
    }
  );

  assert.equal(authAttempts, 1);
  const ctx = store.contexts.get('ai_pixel')!;
  assert.equal(ctx.keyMeta?.status, 'bad');
  assert.equal(ctx.aiPrivate.status, 'error');
  assert.deepEqual(ctx.aiPrivate.errorDetail, {
    code: 401,
    message: 'API key was rejected',
  });
});

test('Circuit breaker trips after 5 failures in 60s and rejects immediately with provider_unavailable', async () => {
  const store = new InMemoryGatewayStore();
  store.contexts.set(
    'ai_cb',
    makeAiContext({
      aiId: 'ai_cb',
      name: 'Orbit',
      ownerId: 'u1',
      provider: 'anthropic',
      model: 'claude-3-5-haiku-20241022',
      keyId: 'key_cb',
      keyLast4: '44ef',
    })
  );

  let nowMs = Date.UTC(2026, 4, 1, 12, 0, 0);
  let adapterCalls = 0;

  for (let i = 0; i < AI_CIRCUIT_BREAKER_FAILURES; i++) {
    nowMs += 2_000;
    await assert.rejects(
      () =>
        callModel(
          {
            aiId: 'ai_cb',
            messages: [{ role: 'user', text: 'Ping' }],
            maxTokens: 20,
            purpose: 'reply',
          },
          {
            store,
            loadLimiter: new GatewayLoadLimiter(),
            nowFn: () => nowMs,
            logFn: () => {},
            getKeyFn: async () => ({
              keyId: 'key_cb',
              ownerId: 'u1',
              provider: 'anthropic',
              apiKey: 'sk-ant-breakerTest0000000044ef',
              last4: '44ef',
            }),
            adapters: {
              anthropic: async () => {
                adapterCalls += 1;
                throw new ProviderAdapterError('provider_error', '500', 500);
              },
            },
          }
        ),
      (err: unknown) => err instanceof AppError && err.code === 'provider_error'
    );
  }

  const ctx = store.contexts.get('ai_cb')!;
  assert.equal(ctx.keyMeta?.breakerFailures, AI_CIRCUIT_BREAKER_FAILURES);
  assert.equal(ctx.keyMeta?.breakerUntilMs, nowMs + AI_CIRCUIT_BREAKER_COOLDOWN_MS);

  // Next call within 60 s fails immediately with 'provider_unavailable' without touching provider
  const callsBefore = adapterCalls;
  nowMs += 5_000;
  await assert.rejects(
    () =>
      callModel(
        {
          aiId: 'ai_cb',
          messages: [{ role: 'user', text: 'Ping during cooldown' }],
          maxTokens: 20,
          purpose: 'reply',
        },
        {
          store,
          loadLimiter: new GatewayLoadLimiter(),
          nowFn: () => nowMs,
          logFn: () => {},
          getKeyFn: async () => {
            throw new Error('Should not decrypt key while circuit breaker is open');
          },
          adapters: {
            anthropic: async () => {
              adapterCalls += 1;
              return { text: 'Should not run', tokensIn: 1, tokensOut: 1 };
            },
          },
        }
      ),
    (err: unknown) => err instanceof AppError && err.code === 'provider_unavailable'
  );
  assert.equal(adapterCalls, callsBefore);
});

test('GatewayLoadLimiter enforces concurrency, queue cap, and max queue wait with ai_busy', async () => {
  const limiter = new GatewayLoadLimiter({
    maxConcurrent: 1,
    maxQueue: 1,
    maxQueueWaitMs: 30,
  });

  const release1 = await limiter.acquire();

  // Second caller enters queue (1 queued)
  const pending2 = limiter.acquire();
  assert.deepEqual(limiter.getStats(), { active: 1, queued: 1 });

  // Third caller exceeds queue cap -> fails IMMEDIATELY with 'ai_busy'
  await assert.rejects(
    () => limiter.acquire(),
    (err: unknown) => err instanceof AppError && err.code === 'ai_busy'
  );

  // Second caller waits > 30ms -> rejects with 'ai_busy'
  await assert.rejects(
    () => pending2,
    (err: unknown) => err instanceof AppError && err.code === 'ai_busy'
  );

  release1();
  assert.deepEqual(limiter.getStats(), { active: 0, queued: 0 });
});

test('testProviderKeyLive runs 5-token test and throws provider_auth when refused', async () => {
  let observedMaxTokens = 0;
  await testProviderKeyLive(
    { provider: 'openai', apiKey: 'sk-proj-validTestKey00000000001234' },
    {
      loadLimiter: new GatewayLoadLimiter(),
      logFn: () => {},
      adapters: {
        openai: async (input) => {
          observedMaxTokens = input.maxTokens;
          return { text: 'OK', tokensIn: 4, tokensOut: 1 };
        },
      },
    }
  );
  assert.equal(observedMaxTokens, KEY_TEST_MAX_TOKENS);

  await assert.rejects(
    () =>
      testProviderKeyLive(
        { provider: 'openai', apiKey: 'sk-proj-refusedTestKey000000009999' },
        {
          loadLimiter: new GatewayLoadLimiter(),
          logFn: () => {},
          adapters: {
            openai: async () => {
              throw new ProviderAdapterError('provider_auth', 'Unauthorized', 401);
            },
          },
        }
      ),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.code, 'provider_auth');
      assert.equal(err.status, 400);
      assert.equal(err.message.includes('refusedTestKey'), false);
      return true;
    }
  );
});
