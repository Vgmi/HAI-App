import { PROVIDER_HOSTS } from '../../../src/config';
import type { KeyProvider } from '../../../src/types';

export type ProviderAdapterErrorCode =
  | 'provider_auth'
  | 'provider_rate'
  | 'provider_timeout'
  | 'provider_error';

export class ProviderAdapterError extends Error {
  readonly code: ProviderAdapterErrorCode;
  readonly httpStatus?: number;

  constructor(code: ProviderAdapterErrorCode, message: string, httpStatus?: number) {
    super(message);
    this.name = 'ProviderAdapterError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface GatewayMessage {
  role: 'user' | 'model';
  text: string;
}

export interface ProviderCallInput {
  apiKey: string;
  model: string;
  system?: string;
  messages: GatewayMessage[];
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ProviderCallResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

/**
 * Verifies that an outbound provider URL uses HTTPS and matches the exact hostname
 * configured in PROVIDER_HOSTS for the given provider. Refuses subdomains, custom ports,
 * credentials in URL, or any non-allowlisted host.
 */
export function assertAllowedProviderUrl(provider: KeyProvider, rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ProviderAdapterError('provider_error', 'Invalid provider endpoint URL.');
  }

  const expectedHost = PROVIDER_HOSTS[provider];
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== expectedHost ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new ProviderAdapterError(
      'provider_error',
      `Blocked request to disallowed host for provider ${provider}.`
    );
  }

  return parsed;
}

/**
 * Combines a per-attempt timeout with an optional caller AbortSignal.
 * Distinguishes internal timeout from external cancellation.
 */
export function createAttemptSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Caller aborted request'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Provider request timed out'));
  }, Math.max(1, timeoutMs));

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}
