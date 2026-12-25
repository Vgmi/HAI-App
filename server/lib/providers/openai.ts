import { PROVIDER_HOSTS } from '../../../src/config';
import {
  assertAllowedProviderUrl,
  createAttemptSignal,
  ProviderAdapterError,
  type FetchLike,
  type ProviderCallInput,
  type ProviderCallResult,
} from './types';

export const OPENAI_CHAT_COMPLETIONS_URL = `https://${PROVIDER_HOSTS.openai}/v1/chat/completions`;

export interface OpenAiAdapterDeps {
  fetchFn?: FetchLike;
  endpointUrl?: string;
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

function extractOpenAiText(payload: OpenAiChatResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

export async function callOpenAi(
  input: ProviderCallInput,
  deps: OpenAiAdapterDeps = {}
): Promise<ProviderCallResult> {
  const url = assertAllowedProviderUrl(
    'openai',
    deps.endpointUrl ?? OPENAI_CHAT_COMPLETIONS_URL
  );
  const fetchFn: FetchLike = deps.fetchFn ?? fetch;
  const attempt = createAttemptSignal(input.timeoutMs, input.signal);

  try {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
    if (input.system && input.system.trim()) {
      messages.push({ role: 'system', content: input.system });
    }
    for (const m of input.messages) {
      messages.push({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.text,
      });
    }

    const res = await fetchFn(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: Math.max(1, Math.floor(input.maxTokens)),
        messages,
      }),
      signal: attempt.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new ProviderAdapterError('provider_auth', 'OpenAI rejected the API key.', res.status);
    }
    if (res.status === 429) {
      throw new ProviderAdapterError('provider_rate', 'OpenAI rate limit reached.', 429);
    }
    if (!res.ok) {
      throw new ProviderAdapterError(
        'provider_error',
        `OpenAI returned HTTP ${res.status}.`,
        res.status
      );
    }

    const data = (await res.json()) as OpenAiChatResponse;
    return {
      text: extractOpenAiText(data),
      tokensIn: Math.max(0, Number(data.usage?.prompt_tokens ?? 0) || 0),
      tokensOut: Math.max(0, Number(data.usage?.completion_tokens ?? 0) || 0),
    };
  } catch (err) {
    if (err instanceof ProviderAdapterError) throw err;
    if (attempt.didTimeout() || (err instanceof Error && err.name === 'AbortError')) {
      throw new ProviderAdapterError('provider_timeout', 'OpenAI request timed out.', 504);
    }
    throw new ProviderAdapterError('provider_error', 'OpenAI request failed.', 502);
  } finally {
    attempt.cleanup();
  }
}
