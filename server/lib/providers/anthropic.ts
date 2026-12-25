import { PROVIDER_HOSTS } from '../../../src/config';
import {
  assertAllowedProviderUrl,
  createAttemptSignal,
  ProviderAdapterError,
  type FetchLike,
  type ProviderCallInput,
  type ProviderCallResult,
} from './types';

export const ANTHROPIC_MESSAGES_URL = `https://${PROVIDER_HOSTS.anthropic}/v1/messages`;
const ANTHROPIC_API_VERSION = '2023-06-01';

export interface AnthropicAdapterDeps {
  fetchFn?: FetchLike;
  endpointUrl?: string;
}

interface AnthropicMessagesResponse {
  content?: Array<{ type?: string; text?: string }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
}

export async function callAnthropic(
  input: ProviderCallInput,
  deps: AnthropicAdapterDeps = {}
): Promise<ProviderCallResult> {
  const url = assertAllowedProviderUrl(
    'anthropic',
    deps.endpointUrl ?? ANTHROPIC_MESSAGES_URL
  );
  const fetchFn: FetchLike = deps.fetchFn ?? fetch;
  const attempt = createAttemptSignal(input.timeoutMs, input.signal);

  try {
    const body: Record<string, unknown> = {
      model: input.model,
      max_tokens: Math.max(1, Math.floor(input.maxTokens)),
      messages: input.messages.map((m) => ({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.text,
      })),
    };
    if (input.system && input.system.trim()) {
      body.system = input.system;
    }

    const res = await fetchFn(url.toString(), {
      method: 'POST',
      headers: {
        'x-api-key': input.apiKey,
        'anthropic-version': ANTHROPIC_API_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: attempt.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new ProviderAdapterError(
        'provider_auth',
        'Anthropic rejected the API key.',
        res.status
      );
    }
    if (res.status === 429) {
      throw new ProviderAdapterError('provider_rate', 'Anthropic rate limit reached.', 429);
    }
    if (!res.ok) {
      throw new ProviderAdapterError(
        'provider_error',
        `Anthropic returned HTTP ${res.status}.`,
        res.status
      );
    }

    const data = (await res.json()) as AnthropicMessagesResponse;
    const text = Array.isArray(data.content)
      ? data.content
          .filter((b) => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join('')
          .trim()
      : '';

    return {
      text,
      tokensIn: Math.max(0, Number(data.usage?.input_tokens ?? 0) || 0),
      tokensOut: Math.max(0, Number(data.usage?.output_tokens ?? 0) || 0),
    };
  } catch (err) {
    if (err instanceof ProviderAdapterError) throw err;
    if (attempt.didTimeout() || (err instanceof Error && err.name === 'AbortError')) {
      throw new ProviderAdapterError('provider_timeout', 'Anthropic request timed out.', 504);
    }
    throw new ProviderAdapterError('provider_error', 'Anthropic request failed.', 502);
  } finally {
    attempt.cleanup();
  }
}
