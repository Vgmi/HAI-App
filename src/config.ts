/**
 * Single source of truth for all HAI limits, pagination sizes, plan quotas, and model defaults.
 * Never duplicate a numeric limit outside this file.
 */

export const PAGE_SIZE = 30;
export const MESSAGE_MAX_CHARS = 4000;
export const BLOCKS_PER_MESSAGE_MAX = 8;
export const GROUP_MAX_MEMBERS = 50;
export const GROUP_TITLE_MAX_CHARS = 60;
export const INVITE_CODE_LENGTH = 8;
export const INVITE_EXPIRY_DAYS = 7;
export const INVITE_MAX_USES = 50;
export const UNREAD_COUNT_CAP = 100;
export const UNREAD_VISIBLE_CHATS_MAX = 10;
export const MIN_AGE = 18;

export const HEARTBEAT_SECONDS = 60;
export const ONLINE_WINDOW_SECONDS = 180;
export const DEVICE_UPSERT_INTERVAL_SECONDS = 600;
export const PRESENCE_SEEN_MAX_UIDS = 30;
export const TYPING_GROUPS = false;
export const TYPING_WRITE_THROTTLE_MS = 3_000;
export const TYPING_FRESH_MS = 6_000;
export const TICK_MIN_SECONDS = 120;
export const TICK_LOCK_SECONDS = 60;
export const TICK_BATCH_LIMIT = 20;
export const TICK_TIME_BUDGET_MS = 20_000;
export const TICK_WAKE_SWEEP_WINDOW_MS = 5 * 60 * 1000;
export const CLIENT_TICK_INTERVAL_MS = 3 * 60 * 1000;
export const EDIT_WINDOW_MINUTES = 15;

export const SEND_LIMIT_PER_MINUTE = 20;
export const CHAT_MSGS_PER_MINUTE = 90;
export const HIDDEN_REVEAL_LIMIT_PER_MINUTE = 30;
export const CRYPTO_MIN_SECRET_LENGTH = 32;

export const TABLE_MAX_COLS = 6;
export const TABLE_MAX_ROWS = 30;
export const TABLE_CELL_MAX_CHARS = 200;
export const TASKS_MAX_ITEMS = 30;
export const TASK_ITEM_MAX_CHARS = 120;
export const VOTE_QUESTION_MAX_CHARS = 200;
export const VOTE_MIN_OPTIONS = 2;
export const VOTE_MAX_OPTIONS = 6;
export const VOTE_OPTION_MAX_CHARS = 80;
export const DECISION_MAX_CHARS = 200;
export const HIDDEN_LABEL_MAX_CHARS = 80;
export const PROJECT_DUE_MAX_CHARS = 40;
export const PROJECT_NOTE_TITLE_MAX_CHARS = 120;
export const PROJECT_NOTE_BODY_MAX_CHARS = 4000;
export const PROJECT_TASKS_QUERY_LIMIT = 100;
export const PROJECT_NOTES_QUERY_LIMIT = 50;
export const PROJECT_FILES_QUERY_LIMIT = 50;

export const AI_HISTORY_MESSAGES = 12;
export const AI_REPLIES_PER_MESSAGE = 2;
export const MEMORY_FACTS_IN_PROMPT = 10;
export const MEMORY_EVERY_N_REPLIES = 5;
export const MEMORY_MAX_FACTS = 60;
export const MEMORY_MAX_LEN = 120;
export const AI_LOOP_LIMIT = 3;
export const AI_COOLDOWN_SECONDS = 20;
export const AI_TIMEOUT_SECONDS = 30;
export const AI_MAX_CONCURRENT = 6;
export const AI_QUEUE_MAX = 10;
export const AI_QUEUE_WAIT_MS = 5_000;
export const AI_RETRY_DELAY_MS = 1_000;
export const AI_CIRCUIT_BREAKER_FAILURES = 5;
export const AI_CIRCUIT_BREAKER_WINDOW_MS = 60_000;
export const AI_CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;
export const AI_DEFAULT_MAX_TOKENS = 1024;
export const KEY_TEST_MAX_TOKENS = 5;
export const GROUP_AI_HOURLY_CAP = 30;
export const PLATFORM_TOKEN_CAP_PER_REPLY = 400;
export const PLATFORM_USER_DAILY_TOKENS = 30000;
export const PLATFORM_TOTAL_DAILY_TOKENS = 300000;
export const USAGE_SUMMARY_CACHE_MS = 10 * 60 * 1000;
export const USAGE_SUMMARY_MAX_DAYS = 31;
export const WARN_AT_PERCENT_MIN = 10;
export const WARN_AT_PERCENT_MAX = 99;

export const SUMMARY_MAX_MESSAGES = 100;
export const SUMMARY_COOLDOWN_MINUTES = 10;
export const SUMMARY_MAX_WORDS = 120;
export const SUMMARY_MAX_ITEMS = 5;
export const CHAT_RULES_INSTRUCTIONS_MAX_CHARS = 800;
export const BOT_POSTS_PER_DAY_MAX = 10;
export const PROACTIVE_QUIET_MINUTES = 120;
export const BOT_UNADDRESSED_CHANCE = 0.2;
export const BOT_UNADDRESSED_WAIT_SECONDS = 60;
export const REMINDERS_MAX_PER_AI = 20;
export const REMINDER_TEXT_MAX_CHARS = 200;
export const REMINDER_LATE_GRACE_MINUTES = 5;

export const GAMES_ACTIVE_PER_CHAT_MAX = 5;
export const GAME_IDLE_HOURS = 24;
export const GAME_MOVE_MAX_BYTES = 200;
export const GAME_TITLE_MAX_CHARS = 80;

export const FIGHT_ROUNDS = 3;
export const FIGHT_ROUND_MINUTES = 30;
export const FIGHT_QUESTION_MAX = 300;
export const FIGHT_ANSWER_MAX_TOKENS = 300;
export const FIGHTS_ACTIVE_PER_CHAT = 1;
export const FIGHT_MIN_HUMAN_MEMBERS = 3;
export const FIGHT_POLL_INTERVAL_MS = 10_000;
export const ARENA_PROMPT_MAX = 500;
export const ARENA_MIN_ROUNDS_FOR_PERCENT = 3;
export const ARENA_LEADERBOARD_CACHE_MS = 10 * 60 * 1000;
export const ARENA_LEADERBOARD_RECENT_CHATS = 20;

export const MARKET_LISTINGS_PER_USER = 5;
export const MARKET_PAGE = 20;
export const MARKET_CATEGORIES = [
  'Work',
  'Learning',
  'Food',
  'Legal',
  'Travel',
  'Fun',
  'Other',
] as const;
export type MarketCategory = (typeof MARKET_CATEGORIES)[number];
export const MARKET_ABOUT_MAX_CHARS = 200;

export const REPORTS_PER_DAY = 10;
export const REPORT_EVIDENCE_MESSAGES = 5;
export const REPORT_REASONS = [
  'Spam or scam',
  'Harassment or hate',
  'Harmful or dangerous advice',
  'Wrong information stated as fact',
  'Shares private information',
  'Something else',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * Exact hostnames allowed for outbound AI provider requests (Task 11).
 * Provider adapters refuse any URL whose hostname does not exactly match this map.
 */
export const PROVIDER_HOSTS = {
  openai: 'api.openai.com',
  anthropic: 'api.anthropic.com',
  google: 'generativelanguage.googleapis.com',
} as const;

export const WARN_AT_PERCENT = 85;
export const APPROVAL_EXPIRY_HOURS = 24;
export const DELETION_GRACE_DAYS = 14;
export const EXPORT_MAX_MESSAGES = 2000;
export const EXPORTS_PER_DAY = 3;
export const DELETE_CHATS_PER_STEP = 3;
export const DELETE_BATCH_DOCS = 20;
export const EXPORT_DATA_COPY =
  'Includes your profile, AI settings, memories, and one file per chat you choose. Keys are never exported.';

export const MEDIA_MAX_BYTES = 2000000;
export const MEDIA_PER_DAY = 20;
export const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedMediaMimeType = (typeof MEDIA_TYPES)[number];
export const MEDIA_MAX_DIMENSION = 1600;
export const MEDIA_SIGNED_URL_SECONDS = 300;

export const PLANS = {
  free: { ais: 2, messagesPerDay: 100, publish: false },
  plus: { ais: 10, messagesPerDay: 1000, publish: true },
} as const;

export const AI_NAME_MIN_CHARS = 1;
export const AI_NAME_MAX_CHARS = 30;
export const AI_ROLE_MAX_CHARS = 60;
export const AI_ABOUT_MAX_CHARS = 200;
export const PERSONALITY_NAME_MIN_CHARS = 1;
export const PERSONALITY_NAME_MAX_CHARS = 40;
export const PERSONALITY_DESC_MAX_CHARS = 160;
export const PERSONALITY_INSTRUCTIONS_MAX_CHARS = 1500;
export const AI_USAGE_DEFAULT_DAYS = 7;
export const AI_USAGE_MAX_DAYS = 31;

export const MAX_KEYS_PER_USER = 10;
export const KEY_PROVIDERS = ['openai', 'anthropic', 'google'] as const;
export const KEY_ENCRYPTION_SECRET_NAME = 'KEY_ENCRYPTION_SECRET';

/**
 * Enable or disable HAI's platform-hosted Gemini provider ('hai').
 * Guarded by platform spend/quota controls (task 17).
 */
export const PLATFORM_AI_ENABLED = true;

/**
 * EDIT MODELS HERE:
 * Each provider lists one cheaper model first and one stronger model second,
 * matching each provider's current API documentation.
 */
export const MODEL_ALLOWLIST = {
  openai: ['gpt-4.1-mini', 'gpt-4.1'],
  anthropic: ['claude-3-5-haiku-20241022', 'claude-sonnet-4-20250514'],
  google: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  hai: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
} as const;

export type AiProviderKey = keyof typeof MODEL_ALLOWLIST;

/**
 * EDIT MODEL PRICES HERE:
 * Estimated USD price per 1,000,000 input / output tokens.
 * Displayed costs are always labelled as an 'estimate' in the UI.
 * Entries set to 0 have a TODO until verified against the provider's billing sheet.
 */
export const MODEL_PRICES: Record<
  string,
  { inputPerMillion: number; outputPerMillion: number }
> = {
  // OpenAI (USD per 1M tokens — estimate)
  'gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6 },
  'gpt-4.1': { inputPerMillion: 2.0, outputPerMillion: 8.0 },
  // Anthropic (USD per 1M tokens — estimate)
  'claude-3-5-haiku-20241022': { inputPerMillion: 0.8, outputPerMillion: 4.0 },
  'claude-sonnet-4-20250514': { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  // Google Gemini / HAI platform (USD per 1M tokens — estimate)
  // TODO: verify current Gemini 3.5 / 4 billing sheet rates
  'gemini-3.5-flash-lite': { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  'gemini-4-hydrogen': { inputPerMillion: 0.3, outputPerMillion: 1.2 },
  // Legacy Gemini model pricing kept for historical usage records
  'gemini-2.5-flash': { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10.0 },
  // TODO: fill pricing when custom/future models are added (0 = unknown estimate)
};

/**
 * Admin UIDs permitted to call POST /api/admin/plan.
 * Can also be extended on the server via the comma-separated ADMIN_UIDS env var.
 */
export const ADMIN_UIDS: readonly string[] = [];

export const API_JSON_LIMIT_KB = 100;
export const API_MAX_RETRIES = 4;
export const API_BASE_BACKOFF_MS = 250;
export const API_MAX_BACKOFF_MS = 8_000;
export const RECONNECT_SEND_INTERVAL_MS = 1_000;

// Derived / existing schema aliases referencing canonical constants above
export const LIST_PAGE_SIZE = PAGE_SIZE;
export const MAX_MESSAGE_LENGTH = MESSAGE_MAX_CHARS;
export const MAX_VOTE_OPTIONS = BLOCKS_PER_MESSAGE_MAX;
export const MAX_MEMBERS_PER_CHAT = GROUP_MAX_MEMBERS;
export const HEARTBEAT_INTERVAL_MS = HEARTBEAT_SECONDS * 1_000;

export const MAX_ID_LENGTH = 128;
export const MAX_CHAT_NAME_LENGTH = 80;
export const MAX_SUBTITLE_LENGTH = 140;
export const MAX_PREVIEW_LENGTH = 240;
export const MAX_PROJECT_TITLE_LENGTH = 100;
export const MAX_TASK_TITLE_LENGTH = 200;
export const MAX_BIO_LENGTH = 140;
export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MAX_USERNAME_LENGTH = 40;
export const MAX_AI_NAME_LENGTH = AI_NAME_MAX_CHARS;
export const MAX_AI_ROLE_LENGTH = AI_ROLE_MAX_CHARS;
export const MAX_HIDDEN_TEXT_LENGTH = 1000;
export const MAX_TASKS_PER_BLOCK = 25;
export const MAX_FIGHT_ROUNDS = AI_HISTORY_MESSAGES;

export const MIN_DAILY_AI_LIMIT = 1;
export const MAX_DAILY_AI_LIMIT = PLANS.plus.messagesPerDay;
export const DEFAULT_MONTHLY_CAP_EUR = 15.0;
export const MAX_MONTHLY_CAP_EUR = 500.0;
export const ESTIMATED_REPLY_COST_EUR = 0.02;

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const SAFE_ID_PATTERN = '^[a-zA-Z0-9_\\-]+$';
