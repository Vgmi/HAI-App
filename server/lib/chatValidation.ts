import crypto from 'node:crypto';
import {
  GROUP_MAX_MEMBERS,
  GROUP_TITLE_MAX_CHARS,
  INVITE_CODE_LENGTH,
  MAX_ID_LENGTH,
  SAFE_ID_PATTERN,
} from '../../src/config';
import type { ChatMemberRole } from '../../src/types';

const SAFE_ID_REGEX = new RegExp(SAFE_ID_PATTERN);
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_REGEX = new RegExp(`^[A-Z0-9]{${INVITE_CODE_LENGTH}}$`);
const ALLOWED_ROLES = new Set<ChatMemberRole>(['owner', 'admin', 'member']);
const ALLOWED_CHAT_SETTINGS_KEYS = new Set(['title']);

export function isValidEntityId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_ID_LENGTH &&
    SAFE_ID_REGEX.test(value)
  );
}

export function buildDirectChatId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `dm_${first}_${second}`;
}

export function buildAiChatId(ownerUid: string, aiId: string): string {
  return `ai_${ownerUid}_${aiId}`;
}

export function validateGroupTitle(
  raw: unknown
): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Group title must be a string.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > GROUP_TITLE_MAX_CHARS) {
    return {
      ok: false,
      message: `Group title must be between 1 and ${GROUP_TITLE_MAX_CHARS} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function validateGroupMemberUids(
  raw: unknown,
  creatorUid: string
): { ok: true; memberUids: string[] } | { ok: false; code: string; message: string } {
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: 'validation_error',
      message: 'memberUids must be an array.',
    };
  }

  const deduped: string[] = [];
  const seen = new Set<string>([creatorUid]);

  for (const item of raw) {
    if (!isValidEntityId(item)) {
      return {
        ok: false,
        code: 'validation_error',
        message: 'Every member UID must be a valid identifier.',
      };
    }
    if (!seen.has(item)) {
      seen.add(item);
      deduped.push(item);
    }
  }

  if (deduped.length + 1 > GROUP_MAX_MEMBERS) {
    return {
      ok: false,
      code: 'group_full',
      message: `Groups can have at most ${GROUP_MAX_MEMBERS} members.`,
    };
  }

  return { ok: true, memberUids: deduped };
}

export function generateInviteCode(randomBytesFn: (n: number) => Buffer = crypto.randomBytes): string {
  const bytes = randomBytesFn(INVITE_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

export function normalizeInviteCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!INVITE_CODE_REGEX.test(normalized)) return null;
  return normalized;
}

export function validateChatMemberRole(raw: unknown): ChatMemberRole | null {
  if (typeof raw !== 'string') return null;
  return ALLOWED_ROLES.has(raw as ChatMemberRole) ? (raw as ChatMemberRole) : null;
}

export function validateChatSettingsPatch(
  raw: unknown
): { ok: true; patch: { title?: string } } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Settings payload must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (!ALLOWED_CHAT_SETTINGS_KEYS.has(key)) {
      return { ok: false, message: `Unknown chat setting field: ${key}` };
    }
  }
  const patch: { title?: string } = {};
  if ('title' in obj) {
    const titleCheck = validateGroupTitle(obj.title);
    if (!titleCheck.ok) return titleCheck;
    patch.title = titleCheck.value;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, message: 'No chat setting changes provided.' };
  }
  return { ok: true, patch };
}

export function canManageGroup(role: ChatMemberRole | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function canRemoveMember(
  actorRole: ChatMemberRole | undefined,
  targetRole: ChatMemberRole | undefined
): boolean {
  if (!actorRole || !targetRole) return false;
  if (actorRole === 'owner') return true;
  if (actorRole === 'admin') return targetRole === 'member';
  return false;
}

export function normalizeLookupUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(cleaned)) return null;
  return cleaned;
}
