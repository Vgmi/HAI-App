import type { AppearanceSettings, TextSizeOption } from '../types';

export const APPEARANCE_STORAGE_KEY = 'hai_appearance_v1';

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'light',
  textSize: 'md',
  compactList: false,
  showSeenMarks: true,
};

function isTextSize(val: unknown): val is TextSizeOption {
  return val === 'sm' || val === 'md' || val === 'lg';
}

export function sanitizeAppearanceSettings(raw: unknown): AppearanceSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_APPEARANCE };
  const candidate = raw as Record<string, unknown>;
  return {
    theme: candidate.theme === 'dark' ? 'dark' : 'light',
    textSize: isTextSize(candidate.textSize) ? candidate.textSize : DEFAULT_APPEARANCE.textSize,
    compactList:
      typeof candidate.compactList === 'boolean'
        ? candidate.compactList
        : DEFAULT_APPEARANCE.compactList,
    showSeenMarks:
      typeof candidate.showSeenMarks === 'boolean'
        ? candidate.showSeenMarks
        : DEFAULT_APPEARANCE.showSeenMarks,
  };
}

/**
 * Loads non-sensitive UI appearance preferences from browser localStorage inside try/catch.
 */
export function loadAppearanceSettings(storage?: Pick<Storage, 'getItem'>): AppearanceSettings {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return { ...DEFAULT_APPEARANCE };
    const raw = store.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    return sanitizeAppearanceSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

/**
 * Saves non-sensitive UI appearance preferences to browser localStorage inside try/catch.
 */
export function saveAppearanceSettings(
  settings: AppearanceSettings,
  storage?: Pick<Storage, 'setItem'>
): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return false;
    const clean = sanitizeAppearanceSettings(settings);
    store.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}
