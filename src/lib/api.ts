import {
  API_BASE_BACKOFF_MS,
  API_MAX_BACKOFF_MS,
  API_MAX_RETRIES,
} from '../config';
import type { ApiResponse, StableErrorCode } from '../types';
import { auth } from './firebase';

export interface ApiCallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  requireAuth?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

/**
 * Parses an HTTP Retry-After header (seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(headerValue: string | null, nowMs = Date.now()): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : null;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isNaN(parsedDate)) return null;
  return Math.max(0, parsedDate - nowMs);
}

/**
 * Computes exponential backoff with random jitter, honouring Retry-After when present.
 */
export function computeBackoffDelayMs(
  attempt: number,
  retryAfterMs: number | null,
  randomFn: () => number = Math.random
): number {
  if (retryAfterMs !== null && retryAfterMs >= 0) {
    return Math.min(retryAfterMs, API_MAX_BACKOFF_MS);
  }
  const exp = Math.min(API_BASE_BACKOFF_MS * 2 ** attempt, API_MAX_BACKOFF_MS);
  const jitter = Math.floor(randomFn() * Math.max(50, Math.floor(exp * 0.4)));
  return Math.min(exp + jitter, API_MAX_BACKOFF_MS);
}

/**
 * Maps HTTP statuses / network failures to the stable error codes shown in HAI screens.
 */
export function mapHttpErrorCode(path: string, status: number, serverCode?: string): StableErrorCode {
  if (status === 401 || serverCode === 'unauthenticated') return 'unauthenticated';
  if (status === 404 || serverCode === 'not_found') return 'not_found';
  if (status === 408 && serverCode === 'ai_timeout') return 'ai_timeout';
  if (status === 408 || status === 504) return 'ERR_HISTORY_TIMEOUT';
  if (status === 429 && (serverCode === 'rate_limited' || serverCode === 'chat_busy')) {
    return serverCode;
  }
  if (status === 502 || (path.includes('/projects') && status >= 500)) return 'ERR_PROJECTS_502';
  if (path.includes('/ai') && status >= 500) return 'ERR_AI_LIST_500';
  if (status === 429 || status === 503 || status >= 500) return 'ERR_SYNC_503';
  return serverCode || 'ERR_SYNC_503';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Authenticated HAI API client.
 * - Checks navigator.onLine (returns 'offline' immediately when offline)
 * - Attaches Authorization: Bearer <Firebase ID token>
 * - Retries HTTP 429 and 503 up to API_MAX_RETRIES (4) with exponential backoff + jitter (honouring Retry-After)
 * - Normalizes failures to stable HAI error codes (ERR_SYNC_503, ERR_HISTORY_TIMEOUT, ERR_PROJECTS_502, ERR_AI_LIST_500)
 */
export async function api<T>(
  path: string,
  body?: unknown,
  options: ApiCallOptions = {}
): Promise<ApiResponse<T>> {
  const {
    method = body !== undefined ? 'POST' : 'GET',
    requireAuth = true,
    signal,
    retries = API_MAX_RETRIES,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
    randomImpl = Math.random,
  } = options;

  if (!isBrowserOnline()) {
    return {
      ok: false,
      code: 'offline',
      message: 'You are currently offline.',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (requireAuth) {
    const user = auth.currentUser;
    if (!user) {
      return {
        ok: false,
        code: 'unauthenticated',
        message: 'Sign in with Google to continue.',
      };
    }
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }

  const maxRetries = Math.max(0, retries);
  let refreshedTokenOnce = false;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchImpl(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });

      // If the cached Firebase ID token expired, force-refresh once and retry seamlessly
      if (response.status === 401 && requireAuth && !refreshedTokenOnce && auth.currentUser) {
        refreshedTokenOnce = true;
        try {
          const freshToken = await auth.currentUser.getIdToken(true);
          if (freshToken) {
            headers.Authorization = `Bearer ${freshToken}`;
            continue;
          }
        } catch {
          // Fall through and return the 401 response
        }
      }

      if ((response.status === 429 || response.status === 503) && attempt < maxRetries) {
        const retryAfter = parseRetryAfterMs(response.headers.get('Retry-After'));
        const delayMs = computeBackoffDelayMs(attempt, retryAfter, randomImpl);
        await sleepImpl(delayMs);
        continue;
      }

      const contentType = response.headers?.get?.('content-type') || '';
      let parsed: ApiResponse<T> | null = null;
      try {
        parsed = (await response.json()) as ApiResponse<T>;
      } catch {
        parsed = null;
      }

      if (response.ok && parsed && parsed.ok) {
        return parsed;
      }

      // If a proxy, cold start, or SPA fallback returned an HTML/non-JSON 200 page,
      // retry with backoff before reporting a clear diagnostic error.
      if (response.ok && parsed === null) {
        if (attempt < maxRetries) {
          const delayMs = computeBackoffDelayMs(attempt, null, randomImpl);
          await sleepImpl(delayMs);
          continue;
        }
        const looksHtml = contentType.includes('text/html');
        return {
          ok: false,
          code: 'ERR_SYNC_503',
          message: looksHtml
            ? 'The API returned a web page instead of JSON (status 200). Refresh the page or open the app in a new tab so the backend session can connect.'
            : `Unexpected non-JSON response from server (status ${response.status}).`,
        };
      }

      const rawCode = parsed && !parsed.ok ? parsed.code : undefined;
      const mappedCode = mapHttpErrorCode(path, response.status, rawCode);
      const message =
        (parsed && !parsed.ok && parsed.message) ||
        `Request failed with status ${response.status}.`;
      const errorData =
        parsed && !parsed.ok && 'data' in parsed ? parsed.data : undefined;

      return {
        ok: false,
        code: mappedCode,
        message,
        ...(errorData !== undefined ? { data: errorData } : {}),
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          ok: false,
          code: 'ERR_HISTORY_TIMEOUT',
          message: 'Request timed out or was stopped.',
        };
      }

      if (!isBrowserOnline()) {
        return {
          ok: false,
          code: 'offline',
          message: 'Connection lost. You are offline.',
        };
      }

      if (attempt < maxRetries) {
        const delayMs = computeBackoffDelayMs(attempt, null, randomImpl);
        await sleepImpl(delayMs);
        continue;
      }

      return {
        ok: false,
        code: mapHttpErrorCode(path, 503),
        message: 'Could not reach the HAI server.',
      };
    }
  }

  return {
    ok: false,
    code: 'ERR_SYNC_503',
    message: 'Service temporarily unavailable.',
  };
}

/**
 * Authenticated multipart/form-data upload helper (Task 24).
 * Leaves Content-Type unset so the browser attaches the multipart boundary automatically.
 */
export async function apiMultipart<T>(
  path: string,
  formData: FormData,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<ApiResponse<T>> {
  const { signal, fetchImpl = fetch } = options;

  if (!isBrowserOnline()) {
    return {
      ok: false,
      code: 'offline',
      message: 'You are currently offline.',
    };
  }

  const user = auth.currentUser;
  if (!user) {
    return {
      ok: false,
      code: 'unauthenticated',
      message: 'Sign in with Google to continue.',
    };
  }

  let token = await user.getIdToken();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchImpl(path, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: formData,
        signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });

      if (response.status === 401 && attempt === 0 && auth.currentUser) {
        try {
          token = await auth.currentUser.getIdToken(true);
          continue;
        } catch {
          // fall through
        }
      }

      let parsed: ApiResponse<T> | null = null;
      try {
        parsed = (await response.json()) as ApiResponse<T>;
      } catch {
        parsed = null;
      }

      if (response.ok && parsed && parsed.ok) {
        return parsed;
      }

      const rawCode = parsed && !parsed.ok ? parsed.code : undefined;
      const mappedCode = mapHttpErrorCode(path, response.status, rawCode);
      const message =
        (parsed && !parsed.ok && parsed.message) ||
        `Upload failed with status ${response.status}.`;
      return { ok: false, code: mappedCode, message };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, code: 'ERR_HISTORY_TIMEOUT', message: 'Upload timed out or was cancelled.' };
      }
      return {
        ok: false,
        code: isBrowserOnline() ? 'ERR_SYNC_503' : 'offline',
        message: isBrowserOnline() ? 'Could not upload image.' : 'You are currently offline.',
      };
    }
  }

  return { ok: false, code: 'ERR_SYNC_503', message: 'Upload failed.' };
}

