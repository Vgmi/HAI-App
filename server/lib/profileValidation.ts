import { z } from 'zod';
import { MIN_AGE } from '../../src/config';
import type {
  NotificationSettingsPatch,
  PrivacySettingsPatch,
  UserNotificationSettings,
  UserPrivacySettings,
} from '../../src/types';
import { AppError } from './errors';

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 40;
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_REGEX = /^[a-z0-9_]{3,20}$/;
export const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_PRIVACY_SETTINGS: UserPrivacySettings = {
  lastSeen: 'contacts',
  addToGroups: 'contacts',
  messageMe: 'everyone',
  readReceipts: true,
  aisJoinMyChats: 'ask',
  aisRememberFacts: true,
};

export const DEFAULT_NOTIFICATION_SETTINGS: UserNotificationSettings = {
  messages: true,
  privateChats: true,
  aiReplies: true,
  aiOwnerAlerts: true,
  approvals: true,
  limitWarnings: true,
  keyErrors: true,
  quietHours: {
    on: false,
    start: '22:00',
    end: '07:00',
  },
  paused: false,
};

/**
 * Accepts ONLY an HTTPS URL hosted on lh3.googleusercontent.com with no credentials or custom port.
 * Returns null for anything else.
 */
export function sanitizeGooglePhotoUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'lh3.googleusercontent.com') return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function cleanDisplayName(value: string): string {
  // Strip ASCII control characters and collapse surrounding whitespace
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

const profileSetupBaseSchema = z
  .object({
    displayName: z.string(),
    username: z.string(),
    confirmAdult: z.unknown(),
    tz: z.string().max(64).optional(),
  })
  .strict();

export interface ValidatedProfileSetup {
  displayName: string;
  username: string;
  confirmAdult: true;
  tz: string;
}

function normalizeSetupTimeZone(raw?: string): string {
  if (typeof raw !== 'string') return 'UTC';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    return 'UTC';
  }
}

export function validateProfileSetupInput(body: unknown): ValidatedProfileSetup {
  const parsed = profileSetupBaseSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid profile setup payload.',
      400
    );
  }

  if (parsed.data.confirmAdult !== true) {
    throw new AppError(
      'adult_required',
      `You must confirm you are at least ${MIN_AGE} years old to use HAI.`,
      400
    );
  }

  const displayName = cleanDisplayName(parsed.data.displayName);
  if (displayName.length < DISPLAY_NAME_MIN || displayName.length > DISPLAY_NAME_MAX) {
    throw new AppError(
      'validation_error',
      `Display name must be ${DISPLAY_NAME_MIN}–${DISPLAY_NAME_MAX} characters.`,
      400
    );
  }

  const username = parsed.data.username.trim().toLowerCase();
  if (!USERNAME_REGEX.test(username)) {
    throw new AppError(
      'validation_error',
      `Username must be ${USERNAME_MIN}–${USERNAME_MAX} characters using only a-z, 0-9, and underscore.`,
      400
    );
  }

  return {
    displayName,
    username,
    confirmAdult: true,
    tz: normalizeSetupTimeZone(parsed.data.tz),
  };
}

const profileUpdateSchema = z
  .object({
    displayName: z.string().optional(),
    photoUrl: z.string().nullable().optional(),
  })
  .strict();

export interface ValidatedProfileUpdate {
  displayName?: string;
  photoUrl?: string | null;
}

export function validateProfileUpdateInput(body: unknown): ValidatedProfileUpdate {
  const parsed = profileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid profile update payload.',
      400
    );
  }

  const result: ValidatedProfileUpdate = {};

  if (parsed.data.displayName !== undefined) {
    const displayName = cleanDisplayName(parsed.data.displayName);
    if (displayName.length < DISPLAY_NAME_MIN || displayName.length > DISPLAY_NAME_MAX) {
      throw new AppError(
        'validation_error',
        `Display name must be ${DISPLAY_NAME_MIN}–${DISPLAY_NAME_MAX} characters.`,
        400
      );
    }
    result.displayName = displayName;
  }

  if (parsed.data.photoUrl !== undefined) {
    if (parsed.data.photoUrl === null) {
      result.photoUrl = null;
    } else {
      const safeUrl = sanitizeGooglePhotoUrl(parsed.data.photoUrl);
      if (!safeUrl) {
        throw new AppError(
          'validation_error',
          'Photo URL must be null or a valid https://lh3.googleusercontent.com address.',
          400
        );
      }
      result.photoUrl = safeUrl;
    }
  }

  if (result.displayName === undefined && result.photoUrl === undefined) {
    throw new AppError(
      'validation_error',
      'Provide at least displayName or photoUrl to update.',
      400
    );
  }

  return result;
}

const privacyPatchSchema = z
  .object({
    lastSeen: z.enum(['everyone', 'contacts', 'nobody']).optional(),
    addToGroups: z.enum(['everyone', 'contacts']).optional(),
    messageMe: z.enum(['everyone', 'contacts']).optional(),
    readReceipts: z.boolean().optional(),
    aisJoinMyChats: z.enum(['ask', 'auto_favourites']).optional(),
    aisRememberFacts: z.boolean().optional(),
  })
  .strict();

export function validatePrivacyPatch(body: unknown): PrivacySettingsPatch {
  const parsed = privacyPatchSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid privacy settings payload.',
      400
    );
  }
  if (Object.keys(parsed.data).length === 0) {
    throw new AppError('validation_error', 'At least one privacy setting is required.', 400);
  }
  return parsed.data;
}

const quietHoursSchema = z
  .object({
    on: z.boolean(),
    start: z.string().regex(HHMM_REGEX, 'Quiet hours start must be HH:MM (24-hour).'),
    end: z.string().regex(HHMM_REGEX, 'Quiet hours end must be HH:MM (24-hour).'),
  })
  .strict();

const notificationsPatchSchema = z
  .object({
    messages: z.boolean().optional(),
    privateChats: z.boolean().optional(),
    aiReplies: z.boolean().optional(),
    aiOwnerAlerts: z.boolean().optional(),
    approvals: z.boolean().optional(),
    limitWarnings: z.boolean().optional(),
    keyErrors: z.boolean().optional(),
    quietHours: quietHoursSchema.optional(),
    paused: z.boolean().optional(),
  })
  .strict();

export function validateNotificationsPatch(body: unknown): NotificationSettingsPatch {
  const parsed = notificationsPatchSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid notification settings payload.',
      400
    );
  }
  if (Object.keys(parsed.data).length === 0) {
    throw new AppError('validation_error', 'At least one notification setting is required.', 400);
  }
  return parsed.data;
}
