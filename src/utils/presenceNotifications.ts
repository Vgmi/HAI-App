import {
  TYPING_FRESH_MS,
  TYPING_GROUPS,
  TYPING_WRITE_THROTTLE_MS,
} from '../config';
import type { UserNotificationSettings } from '../types';

const DEVICE_ID_STORAGE_KEY = 'hai_device_id';

function parseHhMmToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function getMinutesOfDayInTz(nowMs: number, tz?: string): number {
  const date = new Date(nowMs);
  if (tz && tz.trim()) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz.trim(),
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(date);
      const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
      const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
      if (Number.isFinite(hh) && Number.isFinite(mm)) {
        return hh * 60 + mm;
      }
    } catch {
      // Fallback to local runtime time
    }
  }
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Pure helper for Task 18 in-app notifications:
 * Quiet hours and 'Pause all notifications' hide in-app badges on the tab bar and notices lists.
 */
export function shouldHideNotificationBadges(
  notifications: Pick<UserNotificationSettings, 'paused' | 'quietHours'>,
  nowMs: number = Date.now(),
  tz?: string
): boolean {
  if (notifications.paused) return true;
  if (!notifications.quietHours?.on) return false;

  const startMin = parseHhMmToMinutes(notifications.quietHours.start);
  const endMin = parseHhMmToMinutes(notifications.quietHours.end);
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }

  const currentMin = getMinutesOfDayInTz(nowMs, tz);
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight window, e.g., 22:00 -> 07:00
  return currentMin >= startMin || currentMin < endMin;
}

/**
 * Typing is shown only in DMs (and in groups only when TYPING_GROUPS is true).
 */
export function canShowTypingForChat(
  chatKind: 'dm' | 'group' | 'ai',
  typingGroupsEnabled: boolean = TYPING_GROUPS
): boolean {
  if (chatKind === 'dm') return true;
  if (chatKind === 'group') return Boolean(typingGroupsEnabled);
  return false;
}

/**
 * Returns true if a typing document timestamp is newer than 6 seconds (TYPING_FRESH_MS).
 */
export function isTypingTimestampFresh(
  atMs: number | null | undefined,
  nowMs: number,
  freshWindowMs: number = TYPING_FRESH_MS
): boolean {
  if (typeof atMs !== 'number' || !Number.isFinite(atMs) || atMs <= 0) return false;
  const ageMs = nowMs - atMs;
  return ageMs < freshWindowMs && ageMs >= -30_000;
}

/**
 * Throttles typing indicator writes to at most once every 3 seconds (TYPING_WRITE_THROTTLE_MS).
 */
export function shouldSendTypingWrite(
  lastSentMs: number | null,
  nowMs: number,
  throttleMs: number = TYPING_WRITE_THROTTLE_MS
): boolean {
  if (lastSentMs === null) return true;
  return nowMs - lastSentMs >= throttleMs;
}

/**
 * Client calls /api/tick only if the person owns an AI or administers a group with summaries on.
 */
export function shouldRunClientTick(params: {
  ownsAnyAi: boolean;
  administersSummaryGroup: boolean;
}): boolean {
  return Boolean(params.ownsAnyAi || params.administersSummaryGroup);
}

let inMemoryFallbackDeviceId: string | null = null;

function generateRandomDeviceId(): string {
  try {
    if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(12);
      globalThis.crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `dev_${hex}`;
    }
  } catch {
    // Fallback below
  }
  const part = Math.random().toString(36).slice(2, 14);
  return `dev_${Date.now().toString(36)}_${part}`;
}

/**
 * Random device ID kept in localStorage inside try/catch (safe in private/restricted browsers).
 */
export function getOrCreateLocalDeviceId(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): string {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;

  try {
    const existing = store?.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing && /^[a-zA-Z0-9_\-]{6,64}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore storage read error
  }

  const nextId = inMemoryFallbackDeviceId ?? generateRandomDeviceId();
  inMemoryFallbackDeviceId = nextId;

  try {
    store?.setItem(DEVICE_ID_STORAGE_KEY, nextId);
  } catch {
    // Ignore storage write error
  }

  return nextId;
}

/**
 * Builds a clean, privacy-respecting device label and platform name from User-Agent.
 */
export function detectDeviceLabelAndPlatform(userAgent?: string): {
  label: string;
  platform: string;
} {
  const ua =
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';

  let platform = 'Web';
  if (/iPhone|iPad|iPod/i.test(ua)) platform = 'iOS';
  else if (/Android/i.test(ua)) platform = 'Android';
  else if (/Macintosh|Mac OS X/i.test(ua)) platform = 'macOS';
  else if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Linux|CrOS/i.test(ua)) platform = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  return {
    label: `${browser} on ${platform}`,
    platform,
  };
}

/**
 * Formats a device's lastActiveAt ISO timestamp into a concise label for Settings > Account > Devices.
 */
export function formatDeviceLastActive(
  iso: string | null,
  nowMs: number = Date.now(),
  isCurrent: boolean = false
): string {
  if (isCurrent) return 'this session';
  if (!iso) return 'active recently';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'active recently';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 180) return 'active now';
  if (diffSec < 3600) return `active ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `active ${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'active yesterday';
  if (days < 7) return `active ${days}d ago`;
  return `active ${new Date(ts).toLocaleDateString()}`;
}
