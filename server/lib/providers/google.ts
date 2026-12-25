import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { PROVIDER_HOSTS } from '../../../src/config';
import {
  assertAllowedProviderUrl,
  createAttemptSignal,
  ProviderAdapterError,
  type ProviderCallInput,
  type ProviderCallResult,
} from './types';

export const GOOGLE_BASE_URL = `https://${PROVIDER_HOSTS.google}`;

/**
 * Transparently maps retired Gemini model IDs stored on existing AI profiles
 * to their active replacements so existing AIs keep replying without 404 NOT_FOUND.
 */
const LEGACY_GOOGLE_MODEL_MAP: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-4-hydrogen',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-thinking': 'gemini-4-hydrogen',
  'gemini-2.0-pro': 'gemini-4-hydrogen',
  'gemini-1.5-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-pro': 'gemini-4-hydrogen',
  'gemini-pro': 'gemini-4-hydrogen',
};

export function resolveActiveGoogleModel(model: string): string {
  const trimmed = model.trim();
  const normalized = trimmed.toLowerCase();
  return LEGACY_GOOGLE_MODEL_MAP[normalized] ?? trimmed;
}

export interface GoogleAdapterDeps {
  createClient?: (apiKey: string, timeoutMs: number) => GoogleGenAI;
}

function defaultCreateClient(apiKey: string, timeoutMs: number): GoogleGenAI {
  const verifiedUrl = assertAllowedProviderUrl('google', GOOGLE_BASE_URL);
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      baseUrl: verifiedUrl.origin,
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractNumericStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const obj = err as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof obj.status === 'number') return obj.status;
  if (typeof obj.statusCode === 'number') return obj.statusCode;
  if (typeof obj.code === 'number') return obj.code;
  return undefined;
}

export function mapGoogleSdkError(err: unknown, didTimeout: boolean): ProviderAdapterError {
  if (err instanceof ProviderAdapterError) return err;
  const status = extractNumericStatus(err);
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const upper = raw.toUpperCase();

  if (
    didTimeout ||
    (err instanceof Error && err.name === 'AbortError') ||
    upper.includes('TIMED OUT') ||
    upper.includes('TIMEOUT') ||
    upper.includes('DEADLINE_EXCEEDED')
  ) {
    return new ProviderAdapterError('provider_timeout', 'Google request timed out.', 504);
  }

  if (
    status === 401 ||
    status === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('INVALID API KEY') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED') ||
    raw.includes(' 401') ||
    raw.includes(' 403')
  ) {
    return new ProviderAdapterError(
      'provider_auth',
      'Google rejected the API key.',
      status === 403 ? 403 : 401
    );
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return new ProviderAdapterError('provider_rate', 'Google rate limit reached.', 429);
  }

  return new ProviderAdapterError(
    'provider_error',
    status === 404 || upper.includes('NOT_FOUND')
      ? 'Google model is unavailable or retired.'
      : 'Google returned an upstream error.',
    status ?? 502
  );
}

export async function callGoogle(
  input: ProviderCallInput,
  deps: GoogleAdapterDeps = {}
): Promise<ProviderCallResult> {
  // Enforce exact hostname allowlist before every call
  assertAllowedProviderUrl('google', GOOGLE_BASE_URL);

  const resolvedModel = resolveActiveGoogleModel(input.model);
  const attempt = createAttemptSignal(input.timeoutMs, input.signal);
  try {
    const client = (deps.createClient ?? defaultCreateClient)(input.apiKey, input.timeoutMs);

    const contents = input.messages.map((m) => ({
      role: m.role === 'model' ? 'model' : 'user',
      parts: [{ text: m.text }],
    }));

    const config: Record<string, unknown> = {
      maxOutputTokens: Math.max(1, Math.floor(input.maxTokens)),
      abortSignal: attempt.signal,
    };
    if (input.system && input.system.trim()) {
      config.systemInstruction = input.system;
    }
    // Gemini 4 models default to HIGH thinking which shares maxOutputTokens;
    // set LOW thinking so concise chat replies are not starved of output tokens.
    if (resolvedModel.startsWith('gemini-4-')) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    const response = await client.models.generateContent({
      model: resolvedModel,
      contents,
      config,
    });

    const text = (response.text ?? '').trim();
    const usage = response.usageMetadata;
    const tokensIn = Math.max(0, Number(usage?.promptTokenCount ?? 0) || 0);
    const tokensOut = Math.max(0, Number(usage?.candidatesTokenCount ?? 0) || 0);

    return {
      text,
      tokensIn,
      tokensOut,
    };
  } catch (err) {
    throw mapGoogleSdkError(err, attempt.didTimeout());
  } finally {
    attempt.cleanup();
  }
}
