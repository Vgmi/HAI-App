export * from './types/hai';

import type {
  AIMember,
  AIPersonality,
  ApprovalRequest,
  AvatarPattern,
  ChatMember,
  ChatMessage,
  ChatThread,
  MessageBlock,
  ProjectItem,
} from './types/hai';

export type Chat = ChatThread;
export type Msg = ChatMessage;
export type Block = MessageBlock;
export type AI = AIMember;
export type Approval = ApprovalRequest;
export type Project = ProjectItem;
export type Person = ChatMember;

export type ViewState = 'default' | 'empty' | 'loading' | 'error' | 'offline';

export type StableErrorCode =
  | 'ERR_SYNC_503'
  | 'ERR_HISTORY_TIMEOUT'
  | 'ERR_PROJECTS_502'
  | 'ERR_AI_LIST_500'
  | 'unauthenticated'
  | 'not_found'
  | 'offline'
  | string;

export interface HookResult<T> {
  data: T;
  state: ViewState;
  errorCode?: StableErrorCode;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
}

export interface ApiFailure {
  ok: false;
  code: StableErrorCode;
  message: string;
  data?: unknown;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export interface HealthData {
  status: 'ok';
  firebaseProjectId: string;
  firestoreDatabaseId: string;
  hasGeminiKey: boolean;
  mediaEnabled?: boolean;
  timestamp: string;
}

export interface SessionData {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export interface HistoryTurnInput {
  senderName: string;
  isAi: boolean;
  aiName?: string;
  text: string;
  time: string;
}

export interface AiReplyRequest {
  chatId: string;
  chatName: string;
  aiId: string;
  aiName: string;
  aiRole?: string;
  ownerName: string;
  personality: AIPersonality;
  learningEnabled: boolean;
  prompt: string;
  history: HistoryTurnInput[];
  projectSummary?: string;
}

export interface AiReplyData {
  replyText: string;
  model: string;
  estimatedCostEur: number;
  generatedAt: string;
}

export interface FightTurnRequest {
  chatId: string;
  topic: string;
  roundNumber: number;
  sideA: { aiId: string; aiName: string; ownerName: string; pattern: AvatarPattern };
  sideB: { aiId: string; aiName: string; ownerName: string; pattern: AvatarPattern };
  previousRounds: Array<{
    roundNumber: number;
    sideAArgument: string;
    sideBArgument: string;
  }>;
}

export interface FightTurnData {
  roundNumber: number;
  sideAArgument: string;
  sideBArgument: string;
  model: string;
}

export interface SealedSecretPayload {
  ciphertext: string;
  iv: string;
  tag: string;
  previewLength: number;
}

export interface HiddenSealRequest {
  plaintext: string;
  label: string;
}

export interface HiddenRevealRequest {
  ciphertext: string;
  iv: string;
  tag: string;
}

export interface HiddenRevealData {
  plaintext: string;
}

export interface KeySealRequest {
  aiId: string;
  providerModel: string;
  credentialLabel?: string;
}

export interface KeySealData {
  aiId: string;
  keyFingerprint: string;
  status: 'active';
  verifiedAt: string;
}

export interface TicTacToeMoveRequest {
  cells: Array<'X' | 'O' | null>;
  cellIndex: number;
}

export interface TicTacToeMoveData {
  cells: Array<'X' | 'O' | null>;
  turn: 'X' | 'O';
  winner: 'X' | 'O' | null;
  winningLine: number[] | null;
  isDraw: boolean;
}

export interface BlockValidationRequest {
  block: MessageBlock;
}

/* ============================================================================
 * TASK 2 — Canonical Firestore Data Model Types (docs/DATA_MODEL.md)
 * Frontend components continue consuming Chat, Msg, Block, AI, Approval,
 * Project, and Person above; server routes persist these Firestore documents.
 * ============================================================================ */

export type FirestoreTimestamp =
  | string
  | number
  | { seconds: number; nanoseconds: number };

export type CollectionAccessMode = 'CLIENT-READ' | 'SERVER-ONLY';

export interface QuietHoursConfig {
  on: boolean;
  start: string;
  end: string;
  tz?: string;
}

export type UserStatus = 'active' | 'pending_deletion' | 'banned' | 'deleted';
export type UserPlan = 'free' | 'plus' | 'team';
export type PrivacyAudience = 'everyone' | 'contacts' | 'nobody';
export type ContactAudience = 'everyone' | 'contacts';
export type AiJoinPreference = 'ask' | 'auto_favourites';

export interface UserPrivacySettings {
  lastSeen: PrivacyAudience;
  addToGroups: ContactAudience;
  messageMe: ContactAudience;
  readReceipts: boolean;
  aisJoinMyChats: AiJoinPreference;
  aisRememberFacts: boolean;
}

export interface UserNotificationSettings {
  messages: boolean;
  privateChats: boolean;
  aiReplies: boolean;
  aiOwnerAlerts: boolean;
  approvals: boolean;
  limitWarnings: boolean;
  keyErrors: boolean;
  quietHours: QuietHoursConfig;
  paused: boolean;
}

/** users/{uid} — CLIENT-READ (owner reads) */
export interface UserDoc {
  createdAt: FirestoreTimestamp;
  lastActiveAt: FirestoreTimestamp;
  status: UserStatus;
  deleteAt: FirestoreTimestamp | null;
  plan: UserPlan;
  ageConfirmedAt: FirestoreTimestamp | null;
  /** Owner's IANA time zone (e.g. 'America/Los_Angeles', 'Europe/Berlin', 'UTC') stored at setup. */
  tz?: string;
  /** Timestamp when user confirmed marketplace persona authorship responsibility on first publish. */
  marketPublishConfirmedAt?: FirestoreTimestamp | null;
  /** Task 22: Admin ban flag — every later request returns 'account_suspended'. */
  banned?: boolean;
  bannedAt?: FirestoreTimestamp | null;
  /** Task 18/22/23: Firestore-backed session revocation timestamp (ms). */
  tokensRevokedAtMs?: number | null;
  /** Task 23: Whether to also tombstone the user's own messages when deletion finishes. */
  alsoDeleteMessages?: boolean;
  /** Task 23: Idempotent step-by-step account deletion progress state. */
  deletion?: UserDeletionProgress | null;
  privacy: UserPrivacySettings;
  notifications: UserNotificationSettings;
}

export interface UserDeletionProgress {
  step: 1 | 2 | 3 | 4 | 5 | 6;
  cursor: string | null;
  alsoDeleteMessages: boolean;
  startedAt?: FirestoreTimestamp | null;
  updatedAt?: FirestoreTimestamp | null;
}

/** profiles/{uid} — CLIENT-READ (any signed-in user reads) */
export interface ProfileDoc {
  displayName: string;
  username: string;
  photoUrl: string | null;
  avatarMediaId?: string | null;
  deleted: boolean;
}

/** usernames/{lowercase} — SERVER-ONLY */
export interface UsernameDoc {
  uid: string;
}

export type ChatKind = 'dm' | 'group' | 'ai';

export interface ChatLastPreview {
  text: string;
  fromName: string;
  ai: boolean;
}

export interface ChatRulesConfig {
  aiMentionOnly: boolean;
  quietHours: QuietHoursConfig;
  allowFights: boolean;
  onlyAdminsAddAIs: boolean;
  aiPerHour: number;
  instructions: string;
}

export interface ChatSummariesConfig {
  on: boolean;
  time: string;
  writerAiId: string | null;
  includeVotes: boolean;
  lastSummaryAt?: FirestoreTimestamp | null;
  lastSummaryDateKey?: string | null;
}

/** chats/{chatId} — CLIENT-READ (members read) */
export interface ChatDoc {
  kind: ChatKind;
  title: string;
  createdBy: string;
  createdAt: FirestoreTimestamp;
  lastMessageAt: FirestoreTimestamp;
  lastPreview: ChatLastPreview;
  memberUids: string[];
  memberCount: number;
  aiId: string | null;
  hasAI?: boolean;
  hasPendingAI?: boolean;
  rules: ChatRulesConfig;
  summaries: ChatSummariesConfig;
}

export type ChatMemberRole = 'owner' | 'admin' | 'member';

/**
 * chats/{chatId}/members/{uid} — CLIENT-READ (members read)
 * Member may update ONLY: lastReadAt, muted, pinned, favourite, archived.
 */
export interface ChatMemberDoc {
  role: ChatMemberRole;
  joinedAt: FirestoreTimestamp;
  clearedAt: FirestoreTimestamp | null;
  lastReadAt: FirestoreTimestamp | null;
  muted: boolean;
  pinned: boolean;
  favourite: boolean;
  archived: boolean;
  /** Task 22: Per-chat AI IDs muted for this member only (server-written via POST /api/chats/:id/mute-ai). */
  mutedAiIds?: string[];
}

export type ChatMemberClientUpdatableFields = Pick<
  ChatMemberDoc,
  'lastReadAt' | 'muted' | 'pinned' | 'favourite' | 'archived'
>;

export type ChatAiStatus = 'pending' | 'active' | 'declined' | 'removed';
export type AiConsentChoice = 'yes' | 'no' | 'pending';
export type AiTriggerMode =
  | 'mention'
  | 'reply'
  | 'keywords'
  | 'schedule'
  | 'every'
  | 'ask'
  | 'always';
export type AiApprovalPolicy = 'everyone' | 'unapproved' | 'nobody';

export interface ChatAiBotMode {
  on: boolean;
  startConversations: boolean;
  createTasks: boolean;
  reactVotes: boolean;
  replyUnaddressed: boolean;
  postsPerDay: number;
}

export interface AiScheduleConfig {
  days: number[];
  time: string;
  tz: string;
}

/** chats/{chatId}/ais/{aiId} — CLIENT-READ (members read) */
export interface ChatAiDoc {
  aiId: string;
  aiName?: string;
  ownerId: string;
  addedBy: string;
  status: ChatAiStatus;
  consents: Record<string, AiConsentChoice>;
  /** Set when status becomes 'active'. AI never reads messages created before this timestamp. */
  activeSince?: FirestoreTimestamp | null;
  requestedAt?: FirestoreTimestamp | null;
  expiresAt?: FirestoreTimestamp | null;
  declinedReason?: 'declined' | 'expired' | null;
  removedAt?: FirestoreTimestamp | null;
  removedBy?: string | null;
  lastReplyAt?: FirestoreTimestamp | null;
  triggerMode: AiTriggerMode;
  keywords: string[];
  schedule: AiScheduleConfig | string | null;
  approvalPolicy: AiApprovalPolicy;
  approvedUids: string[];
  memoryOn: boolean;
  botMode: ChatAiBotMode;
  mutedUids: string[];
}

export type StoredBlockType =
  | 'text'
  | 'image'
  | 'file'
  | 'table'
  | 'tasks'
  | 'vote'
  | 'decision'
  | 'game'
  | 'hidden';

export interface StoredTextBlock {
  id: string;
  type: 'text';
  text: string;
}

export interface StoredImageBlock {
  id: string;
  type: 'image';
  t?: 'image';
  mediaId?: string;
  w?: number;
  h?: number;
  url?: string;
  alt?: string;
  width?: number;
  height?: number;
}

export interface StoredFileBlock {
  id: string;
  type: 'file';
  name: string;
  size: number;
  mimeType: string;
  ref?: string;
}

export interface StoredTableBlock {
  id: string;
  type: 'table';
  title?: string;
  headers: string[];
  rows: string[][];
  highlightLastRow?: boolean;
}

export interface StoredTasksBlock {
  id: string;
  type: 'tasks';
  projectId?: string | null;
  title: string;
  items: Array<{
    id: string;
    text: string;
    done: boolean;
    who?: string | null;
    due?: string | null;
  }>;
}

export interface StoredVoteBlock {
  id: string;
  type: 'vote';
  question: string;
  subtitle?: string;
  public: boolean;
  anonymous?: boolean;
  options: Array<{ id?: string; label: string; count: number }>;
  closesAt?: FirestoreTimestamp | null;
  closedAt?: FirestoreTimestamp | null;
  totalVotes?: number;
  /** Only populated when `public === true`; NEVER written for anonymous votes. */
  voters?: Record<string, number>;
}

export interface StoredDecisionBlock {
  id: string;
  type: 'decision';
  statement: string;
  text?: string;
  agreedCount: number;
  totalCount: number;
  /** Number of human members in the chat when the decision was posted. */
  of?: number;
  agreeUids?: string[];
  decided?: boolean;
  decidedAt?: FirestoreTimestamp | null;
  proposedBy: string;
}

export type GameType = 'tictactoe' | 'rps';
export type GameStatus = 'active' | 'done' | 'expired';

export interface GameResult {
  winnerUid?: string | null;
  draw?: boolean;
}

export interface StoredGameBlock {
  id: string;
  type: 'game';
  t?: 'game';
  gameId: string;
  gameType?: GameType;
  kind: string;
  title: string;
}

export interface StoredHiddenBlock {
  id: string;
  type: 'hidden';
  hiddenId: string;
  /** Legacy alias kept for compatibility with earlier docs; equals hiddenId. */
  hiddenTextId?: string;
  label: string;
  previewLength: number;
}

export type StoredBlock =
  | StoredTextBlock
  | StoredImageBlock
  | StoredFileBlock
  | StoredTableBlock
  | StoredTasksBlock
  | StoredVoteBlock
  | StoredDecisionBlock
  | StoredGameBlock
  | StoredHiddenBlock;

export type StoredMessageKind = 'msg' | 'system';

export interface MessageAskInput {
  aiId: string;
  personalityId?: string;
  learning?: boolean;
}

/** chats/{chatId}/messages/{id} — CLIENT-READ (members read; server writes) */
export interface MessageDoc {
  senderId: string;
  aiId: string | null;
  kind: StoredMessageKind;
  blocks: StoredBlock[];
  replyTo: string | null;
  clientId: string;
  createdAt: FirestoreTimestamp;
  editedAt: FirestoreTimestamp | null;
  deletedAt: FirestoreTimestamp | null;
  aiHandled: boolean;
  mentions?: string[];
  ask?: MessageAskInput | null;
}

/** chats/{chatId}/members/{uid}/hidden/{messageId} — CLIENT-READ & CLIENT-WRITE (owner member only) */
export interface ChatHiddenMarkDoc {
  hiddenAt: FirestoreTimestamp;
}

/** chats/{chatId}/messages/{id}/votes/{blockId_uid} — CLIENT-READ if vote is public, else SERVER-ONLY */
export interface VoteDoc {
  optionIndex: number;
  at: FirestoreTimestamp;
  public: boolean;
  uid?: string;
  blockId?: string;
}

export type AiRunStatus = 'running' | 'done' | 'stopped' | 'failed';

/** chats/{chatId}/runs/{runId} — CLIENT-READ (members read) */
export interface RunDoc {
  aiId: string;
  aiName?: string;
  ownerId?: string;
  triggeredBy?: string;
  messageId?: string;
  status: AiRunStatus;
  stoppedBy?: string | null;
  startedAt: FirestoreTimestamp;
  finishedAt?: FirestoreTimestamp | null;
}

/** chats/{chatId}/memories/{id} — CLIENT-READ (members read) */
export interface MemoryDoc {
  aiId: string;
  text: string;
  key: string;
  sourceUid: string;
  sourceMessageId: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
  deletedAt: FirestoreTimestamp | null;
}

/** chats/{chatId}/games/{id} — CLIENT-READ (members read; server writes; public state only) */
export interface ChatGameDoc {
  type: GameType;
  /** Legacy alias kept for compatibility */
  kind?: string;
  title: string;
  players: string[];
  playerNames?: Record<string, string>;
  state: Record<string, unknown>;
  turnUid: string | null;
  status: GameStatus;
  result: GameResult | null;
  version: number;
  messageId?: string;
  createdBy?: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
}

export interface LiveChatGame {
  id: string;
  chatId: string;
  type: GameType;
  title: string;
  players: string[];
  playerNames: Record<string, string>;
  state: Record<string, unknown>;
  turnUid: string | null;
  status: GameStatus;
  result: GameResult | null;
  version: number;
  messageId?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CreateChatGameRequest {
  type: GameType;
  opponentUid: string;
  title?: string;
}

export interface CreateChatGameResponse {
  game: LiveChatGame;
  message: StoredMessageWithId;
}

export interface SubmitGameMoveRequest {
  move: Record<string, unknown>;
  version: number;
}

export interface SubmitGameMoveResponse {
  game: LiveChatGame;
  systemMessage?: StoredMessageWithId | null;
}

export type FightStatus = 'live' | 'done';
export type FightRoundStatus = 'answering' | 'voting' | 'closed';
export type FightWinner = 'a' | 'b' | 'draw' | null;
export type FightVoteChoice = 'a' | 'b';

/** chats/{chatId}/fights/{fid} — CLIENT-READ (members read; server writes) */
export interface ChatFightDoc {
  aiA: string;
  aiB: string;
  aiAName: string;
  aiBName: string;
  aiAOwnerId: string;
  aiBOwnerId: string;
  aiAPattern?: AvatarPattern;
  aiBPattern?: AvatarPattern;
  status: FightStatus;
  round: number;
  rounds: number;
  createdBy: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
  /** Legacy optional field kept for backwards compatibility */
  topic?: string;
}

/**
 * chats/{chatId}/fights/{fid}/rounds/{n} — CLIENT-READ (members read; server writes)
 * IMPORTANT: Never store sit-out reasons, limit info, or key errors here.
 */
export interface ChatFightRoundDoc {
  roundNumber: number;
  askedBy: string;
  question: string;
  answerA: string | null;
  answerB: string | null;
  satOutA: boolean;
  satOutB: boolean;
  endsAt: FirestoreTimestamp;
  status: FightRoundStatus;
  winner: FightWinner;
  createdAt: FirestoreTimestamp;
  closedAt: FirestoreTimestamp | null;
}

/** chats/{chatId}/fights/{fid}/rounds/{n}/votes/{uid} — SERVER-ONLY */
export interface ChatFightVoteDoc {
  choice: FightVoteChoice;
  at: FirestoreTimestamp;
}

/** chats/{chatId}/fights/{fid}/rounds/{n}/tally/{docId} — SERVER-ONLY */
export interface ChatFightTallyDoc {
  a: number;
  b: number;
  voters: string[];
  eligibleCount: number;
  updatedAt: FirestoreTimestamp;
}

/** chats/{chatId}/fight_scores/{aiId} — CLIENT-READ (members read; server writes) */
export interface ChatFightScoreDoc {
  aiId: string;
  wins: number;
  rounds: number;
  updatedAt: FirestoreTimestamp;
}

/** arena_practice/{uid}/items/{id} — CLIENT-READ (owner reads; server writes) */
export interface ArenaPracticeDoc {
  aiA: string;
  aiB: string;
  aiAName: string;
  aiBName: string;
  aiAPattern?: AvatarPattern;
  aiBPattern?: AvatarPattern;
  prompt: string;
  answerA: string | null;
  answerB: string | null;
  satOutA: boolean;
  satOutB: boolean;
  winner: FightVoteChoice | null;
  createdAt: FirestoreTimestamp;
  votedAt: FirestoreTimestamp | null;
}

/** chats/{chatId}/summaries/{yyyymmdd} — CLIENT-READ (members read; server writes) */
export interface ChatSummaryDoc {
  dateKey: string;
  writerAiId: string;
  writerAiName: string;
  summary: string;
  decisions: string[];
  tasks: string[];
  skippedCount: number;
  messageCount: number;
  includeVotes: boolean;
  triggeredBy: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
}

export type ChatReminderStatus = 'pending' | 'posted' | 'late' | 'cancelled';

/** chats/{chatId}/reminders/{rid} — CLIENT-READ (members read; server writes) */
export interface ChatReminderDoc {
  aiId: string;
  aiName?: string;
  ownerId: string;
  fireAt: FirestoreTimestamp;
  text: string;
  status: ChatReminderStatus;
  createdBy: string;
  createdAt: FirestoreTimestamp;
  postedAt?: FirestoreTimestamp | null;
  messageId?: string | null;
}

/** invites/{code} — SERVER-ONLY */
export interface InviteDoc {
  chatId: string;
  createdBy: string;
  expiresAt: FirestoreTimestamp;
  maxUses: number;
  uses: number;
}

/** blocks/{uid}/items/{targetId} — CLIENT-READ (owner reads) */
export interface BlockItemDoc {
  targetType: 'user' | 'ai' | 'chat';
  targetId?: string;
  targetName?: string;
  targetUsername?: string | null;
  createdAt: FirestoreTimestamp;
}

/** bans/{chatId_uid} — SERVER-ONLY */
export interface BanDoc {
  reason: string;
  by: string;
  createdAt: FirestoreTimestamp;
}

/** ais/{aiId} — CLIENT-READ (owner reads) */
export interface AiDoc {
  ownerId: string;
  status: 'active' | 'deleted' | 'suspended';
  createdAt: FirestoreTimestamp;
  version: number;
}

export type AiProvider = 'openai' | 'anthropic' | 'google' | 'hai';
export type AiWhoCanAsk = 'me' | 'chats' | 'market';

/** ai_public/{aiId} — CLIENT-READ (any signed-in user reads) */
export interface AiPublicDoc {
  ownerId: string;
  name: string;
  role: string;
  provider?: AiProvider;
  model: string;
  about: string;
  avatarSeed: string;
  whoCanAsk?: AiWhoCanAsk;
  listed: boolean;
}

export type AiPrivateHealthStatus = 'ok' | 'limit' | 'error';

/** ai_private/{aiId} — CLIENT-READ (owner reads) */
export interface AiPrivateDoc {
  ownerId: string;
  provider?: AiProvider;
  personalityId: string;
  defaultTrigger: AiTriggerMode;
  memoryDefault: boolean;
  whoCanAsk?: AiWhoCanAsk;
  dailyLimit: number;
  maxTokens?: number;
  warnAtPercent: number;
  alwaysApprovedUids: string[];
  keyId: string | null;
  privateChatId?: string | null;
  status: AiPrivateHealthStatus;
  error: string | null;
  errorDetail?: { code: number; message: string } | null;
  resetsAt: FirestoreTimestamp | null;
  /** Task 21: Marketplace provenance & version pinning (owner-only) */
  installedFromListingId?: string | null;
  installedFromCreatorName?: string | null;
  pinnedVersion?: number | null;
  marketplaceOfficial?: boolean;
  /** If this AI was published by its owner, points to its marketplace/{listingId} doc. */
  marketListingId?: string | null;
}

export type KeyProvider = 'openai' | 'anthropic' | 'google';
export type ProviderKeyStatus = 'ok' | 'bad' | 'active' | 'invalid' | 'error' | 'revoked';

/** provider_keys/{keyId} — SERVER-ONLY */
export interface ProviderKeyDoc {
  ownerId: string;
  provider: KeyProvider | string;
  ciphertext: string;
  iv: string;
  tag: string;
  keyVersion: number;
  last4: string;
  status: ProviderKeyStatus;
  addedAt: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

/** key_meta/{keyId} — CLIENT-READ (owner reads; NEVER ciphertext) */
export interface KeyMetaDoc {
  ownerId: string;
  provider: KeyProvider | string;
  last4: string;
  status: ProviderKeyStatus;
  usedByAiIds: string[];
  addedAt: FirestoreTimestamp;
  lastError: string | null;
  breakerFailures?: number;
  breakerWindowStartMs?: number | null;
  breakerUntilMs?: number | null;
}

export type BuiltinPersonalityName =
  | 'Concise'
  | 'Planner'
  | 'Editor'
  | 'Patient tutor'
  | "Devil's advocate";

/** personalities/{id} — CLIENT-READ (owner reads) */
export interface PersonalityDoc {
  ownerId: string;
  name: string;
  desc: string;
  instructions: string;
  createdAt: FirestoreTimestamp;
}

/** ai_usage/{aiId_yyyymmdd} — CLIENT-READ (AI owner reads) */
export interface AiUsageDoc {
  ownerId: string;
  messages: number;
  tokensIn: number;
  tokensOut: number;
  costEstimate: number;
}

/** chat_ai_state/{chatId_aiId} — SERVER-ONLY */
export interface ChatAiStateDoc {
  lastReplyAt: FirestoreTimestamp | null;
  aiOnlyStreak: number;
  hourStart: FirestoreTimestamp;
  hourCount: number;
  lastDecision: string | null;
  lastError: string | null;
  repliesSinceMemory?: number;
  botPostsDate?: string | null;
  botPostsToday?: number;
  lastBotPostAt?: FirestoreTimestamp | null;
  lastUnaddressedMessageId?: string | null;
}

export type ApprovalItemStatus = 'pending' | 'approved' | 'always' | 'dismissed' | 'expired';

/** approvals/{uid}/items/{id} — CLIENT-READ (uid reads) */
export interface ApprovalItemDoc {
  kind: 'reply' | 'consent';
  requesterUid: string;
  aiId: string;
  chatId: string;
  messageId: string | null;
  snippet: string;
  status: ApprovalItemStatus;
  createdAt: FirestoreTimestamp;
  decidedAt: FirestoreTimestamp | null;
  expiresAt: FirestoreTimestamp;
}

/** notices/{uid}/items/{id} — CLIENT-READ (uid reads) */
export interface NoticeItemDoc {
  kind: string;
  tone: 'warn' | 'danger';
  title: string;
  body: string;
  action: string | null;
  aiId: string | null;
  chatId: string | null;
  createdAt: FirestoreTimestamp;
  readAt: FirestoreTimestamp | null;
}

/** hidden_texts/{id} — SERVER-ONLY */
export interface HiddenTextDoc {
  chatId: string;
  messageId?: string;
  senderId: string;
  ciphertext: string;
  iv: string;
  tag: string;
  keyVersion: number;
  createdAt: FirestoreTimestamp;
}

export interface ProjectRulesConfig {
  collectTasks: boolean;
  decisionsToNotes: boolean;
  saveFiles: boolean;
}

export interface ProjectCounts {
  tasksDone: number;
  tasksTotal: number;
  notes: number;
  files: number;
}

/** projects/{id} — CLIENT-READ (members of memberUids read) */
export interface ProjectDoc {
  name: string;
  chatId: string | null;
  createdBy: string;
  memberUids: string[];
  due: string | null;
  rules: ProjectRulesConfig;
  counts: ProjectCounts;
  updatedAt: FirestoreTimestamp;
}

export interface ProjectTaskRef {
  chatId: string;
  messageId: string;
  itemId: string;
}

/** projects/{id}/tasks/{taskId} — CLIENT-READ (parent project memberUids read) */
export interface ProjectTaskDoc {
  text: string;
  who: string | null;
  done: boolean;
  due: string | null;
  from: string | null;
  ref: ProjectTaskRef | null;
  createdAt?: FirestoreTimestamp;
}

/** projects/{id}/notes/{noteId} — CLIENT-READ (parent project memberUids read) */
export interface ProjectNoteDoc {
  title: string;
  body: string;
  by: string;
  ai: boolean;
  createdAt: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

/** projects/{id}/files/{fileId} — CLIENT-READ (parent project memberUids read) */
export interface ProjectFileDoc {
  name: string;
  size: number;
  kind: string;
  by: string;
  createdAt: FirestoreTimestamp;
}

/** reports/{id} — SERVER-ONLY */
export interface ReportDoc {
  reporterUid: string;
  targetType: 'user' | 'ai' | 'message' | 'chat' | 'listing';
  targetId: string;
  targetLabel?: string;
  chatId: string | null;
  reason: string;
  context: string[];
  includeLast5?: boolean;
  evidence?: ReportEvidenceMessage[];
  tellOwner: boolean;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed' | 'actioned';
  resolutionAction?: AdminReportAction | null;
  resolvedBy?: string | null;
  resolvedAt?: FirestoreTimestamp | null;
  createdAt: FirestoreTimestamp;
}

/** audit_log/{id} — SERVER-ONLY (Task 22 admin moderation actions) */
export interface AuditLogDoc {
  who: string;
  what: string;
  target: string;
  time: FirestoreTimestamp;
  meta?: Record<string, unknown>;
}

/** listings/{id} — CLIENT-READ (any signed-in user reads) */
export interface ListingDoc {
  authorUid: string;
  name: string;
  about: string;
  tag: string;
  version: number;
  installs: number;
  rating: number;
}

/** listing_private/{id} — SERVER-ONLY */
export interface ListingPrivateDoc {
  persona: string;
}

/** devices/{uid}/items/{deviceId} — CLIENT-READ (uid reads) */
export interface DeviceItemDoc {
  label: string;
  platform: string;
  lastActiveAt: FirestoreTimestamp;
}

/** consents/{id} — CLIENT-READ (owner reads) */
export interface ConsentDoc {
  uid: string;
  type: string;
  chatId: string | null;
  aiId: string | null;
  grantedAt: FirestoreTimestamp;
  revokedAt: FirestoreTimestamp | null;
}

/** rate_limits/{key} — SERVER-ONLY (defined in security/traffic tasks) */
export interface RateLimitDoc {
  count: number;
  windowStart: FirestoreTimestamp;
  expiresAt: FirestoreTimestamp;
}

/** audit/{id} — SERVER-ONLY (defined in security/traffic tasks) */
export interface AuditDoc {
  uid: string | null;
  action: string;
  targetPath: string;
  meta?: Record<string, unknown>;
  createdAt: FirestoreTimestamp;
}

/** platform_usage/{yyyymmdd} — SERVER-ONLY (defined in security/traffic tasks) */
export interface PlatformUsageDoc {
  aiCalls: number;
  tokensIn: number;
  tokensOut: number;
  costEstimate: number;
  updatedAt: FirestoreTimestamp;
}

/** tick_state/{job} — SERVER-ONLY (defined in security/traffic tasks) */
export interface TickStateDoc {
  lastRunAt: FirestoreTimestamp | null;
  lockUntil?: FirestoreTimestamp | null;
  status: 'ok' | 'running' | 'error';
  lastError: string | null;
}

/** chats/{chatId}/typing/{uid} — MEMBER-READ, OWNER-MEMBER-WRITE ({ at: serverTimestamp() }) */
export interface ChatTypingDoc {
  at: FirestoreTimestamp;
}

/** system/flags — SERVER-ONLY (defined in security/traffic tasks) */
export interface SystemFlagsDoc {
  aiRepliesEnabled: boolean;
  signupsEnabled: boolean;
  maintenanceMode: boolean;
  updatedAt: FirestoreTimestamp;
}

export interface DataModelCollectionEntry {
  collection: string;
  access: CollectionAccessMode | 'CLIENT-READ (public) / SERVER-ONLY (anon)';
  whoReads: string;
  whoWrites: string;
  notes?: string;
}

export interface CompositeIndexSpec {
  collection: string;
  fields: string[];
  purpose: string;
}

/* ============================================================================
 * TASK 3 — Profile, Privacy, Notifications & Local Appearance Types
 * ============================================================================ */

export type MeResponseData =
  | {
      needsSetup: true;
    }
  | {
      needsSetup: false;
      user: UserDoc;
      profile: ProfileDoc;
      plan: UserPlan;
      privacy: UserPrivacySettings;
      notifications: UserNotificationSettings;
    };

export interface ProfileSetupRequest {
  displayName: string;
  username: string;
  confirmAdult: boolean;
  /** Browser IANA timezone captured during setup. */
  tz?: string;
}

export interface ProfileUpdateRequest {
  displayName?: string;
  photoUrl?: string | null;
}

export type PrivacySettingsPatch = Partial<UserPrivacySettings>;
export type NotificationSettingsPatch = Partial<UserNotificationSettings>;

export type TextSizeOption = 'sm' | 'md' | 'lg';

export interface AppearanceSettings {
  theme: 'light' | 'dark';
  textSize: TextSizeOption;
  compactList: boolean;
  showSeenMarks: boolean;
}

/* ============================================================================
 * TASK 5 — Chats, Groups, Members, Invites, Lookup & Preferences Types
 * ============================================================================ */

export interface DirectChatResponse {
  chatId: string;
  existing: boolean;
}

export interface GroupChatResponse {
  chatId: string;
  skipped: string[];
}

export interface AiChatResponse {
  chatId: string;
  existing: boolean;
}

export interface InviteCodeResponse {
  code: string;
  expiresAt: string;
  maxUses: number;
}

export interface JoinChatResponse {
  chatId: string;
  alreadyMember: boolean;
}

export interface ReadAllChatsResponse {
  updatedChatIds: string[];
  updatedCount: number;
}

export interface PeopleLookupResponse {
  uid: string;
  profile: ProfileDoc;
}

export interface ChatMemberPreferencePatch {
  lastReadAt?: FirestoreTimestamp | null;
  muted?: boolean;
  pinned?: boolean;
  favourite?: boolean;
  archived?: boolean;
}

/* ============================================================================
 * TASK 6 — Messages Made of Blocks (Send, Edit, Delete, Mentions & Outbox)
 * ============================================================================ */

export interface StoredMessageWithId extends MessageDoc {
  id: string;
}

export type SendBlockInput =
  | { id?: string; type: 'text'; text: string }
  | {
      id?: string;
      type: 'table';
      title?: string;
      headers: string[];
      rows: string[][];
    }
  | {
      id?: string;
      type: 'tasks';
      title?: string;
      items: Array<{ id?: string; text: string; done?: boolean; who?: string | null }>;
    }
  | {
      id?: string;
      type: 'vote';
      question: string;
      options: Array<string | { id?: string; label: string }>;
      anonymous?: boolean;
      public?: boolean;
      closesAt?: string | number | null;
    }
  | { id?: string; type: 'decision'; text: string }
  | { id?: string; type: 'hidden'; label: string; text: string }
  | { id?: string; type: 'image'; t?: 'image'; mediaId: string; w?: number; h?: number; alt?: string };

export interface SendMessageRequest {
  clientId: string;
  blocks: SendBlockInput[];
  replyTo?: string | null;
  ask?: MessageAskInput;
}

export interface SendMessageResponse {
  message: StoredMessageWithId;
  duplicate?: boolean;
}

export interface EditMessageRequest {
  chatId: string;
  messageId: string;
  blocks: Array<{ id?: string; type: 'text'; text: string }>;
}

export interface EditMessageResponse {
  message: StoredMessageWithId;
}

export interface DeleteMessageRequest {
  chatId: string;
  messageId: string;
}

export interface DeleteMessageResponse {
  chatId: string;
  messageId: string;
  deletedAt: FirestoreTimestamp;
}

/* ============================================================================
 * TASK 7 — Live Blocks (Tasks, Votes, Decisions, and Hidden Text)
 * ============================================================================ */

export interface TaskBlockActionRequest {
  chatId: string;
  messageId: string;
  blockIndex: number;
  itemId: string;
  done?: boolean;
  who?: string | null;
}

export interface VoteBlockActionRequest {
  chatId: string;
  messageId: string;
  blockIndex: number;
  optionIndex: number;
}

export interface VoteCloseRequest {
  chatId: string;
  messageId: string;
  blockIndex: number;
}

export interface DecisionAgreeRequest {
  chatId: string;
  messageId: string;
  blockIndex: number;
}

export interface BlockActionResponse {
  message: StoredMessageWithId;
  noteAdded?: boolean;
}

export interface HiddenRevealByIdRequest {
  chatId: string;
  hiddenId: string;
}

export interface HiddenRevealByIdResponse {
  hiddenId: string;
  text: string;
}

/* ============================================================================
 * TASK 8 — Projects, Project Tasks (with bi-directional chat sync), Notes & Files
 * ============================================================================ */

export interface StoredProjectWithId extends ProjectDoc {
  id: string;
}

export interface StoredProjectTaskWithId extends ProjectTaskDoc {
  id: string;
}

export interface StoredProjectNoteWithId extends ProjectNoteDoc {
  id: string;
}

export interface CreateProjectRequest {
  name: string;
  chatId?: string | null;
  due?: string | null;
  rules: ProjectRulesConfig;
}

export interface CreateProjectResponse {
  project: StoredProjectWithId;
}

export interface UpdateProjectRequest {
  name?: string;
  due?: string | null;
  rules?: Partial<ProjectRulesConfig>;
}

export interface UpdateProjectResponse {
  project: StoredProjectWithId;
}

export interface AddProjectTaskRequest {
  text: string;
  who?: string | null;
  due?: string | null;
}

export interface AddProjectTaskResponse {
  task: StoredProjectTaskWithId;
  counts: ProjectCounts;
}

export interface UpdateProjectTaskRequest {
  taskId: string;
  done?: boolean;
  who?: string | null;
  due?: string | null;
}

export interface UpdateProjectTaskResponse {
  task: StoredProjectTaskWithId;
  counts: ProjectCounts;
  syncedChatMessage?: boolean;
}

export interface DeleteProjectTaskRequest {
  taskId: string;
}

export interface DeleteProjectTaskResponse {
  taskId: string;
  counts: ProjectCounts;
}

export type ProjectNoteActionRequest =
  | { action?: 'add'; title: string; body: string }
  | { action: 'edit'; noteId: string; title?: string; body?: string }
  | { action: 'delete'; noteId: string };

export interface ProjectNoteActionResponse {
  action: 'add' | 'edit' | 'delete';
  note?: StoredProjectNoteWithId;
  noteId: string;
  counts: ProjectCounts;
}

/* ============================================================================
 * TASK 9 — AI Profiles, Personalities, Usage & Plans
 * ============================================================================ */

export interface CreateAiRequest {
  name: string;
  role: string;
  about?: string;
  provider: AiProvider;
  model: string;
  keyId?: string | null;
  personalityId: string;
  dailyLimit: number;
  memoryDefault: boolean;
  defaultTrigger: AiTriggerMode;
  whoCanAsk: AiWhoCanAsk;
}

export interface UpdateAiRequest {
  name?: string;
  role?: string;
  about?: string;
  provider?: AiProvider;
  model?: string;
  keyId?: string | null;
  personalityId?: string;
  dailyLimit?: number;
  memoryDefault?: boolean;
  defaultTrigger?: AiTriggerMode;
  whoCanAsk?: AiWhoCanAsk;
}

export interface HydratedAiProfile {
  id: string;
  ownerId: string;
  status: AiPrivateHealthStatus;
  error: string | null;
  resets: string;
  resetsAt: string;
  name: string;
  role: string;
  about: string;
  provider: AiProvider;
  model: string;
  avatarSeed: string;
  listed: boolean;
  personalityId: string;
  personalityName: string;
  defaultTrigger: AiTriggerMode;
  memoryDefault: boolean;
  whoCanAsk: AiWhoCanAsk;
  dailyLimit: number;
  warnAtPercent: number;
  keyId: string | null;
  privateChatId: string | null;
  usedToday: number;
  tokensInToday: number;
  tokensOutToday: number;
  costEstimateToday: number;
  costIsEstimate: true;
  chatsCount: number;
  alwaysApprovedUids?: string[];
  /** Task 21: Marketplace provenance & owner-only update/removal status */
  installedFromListingId?: string | null;
  installedFromCreatorName?: string | null;
  pinnedVersion?: number | null;
  marketplaceOfficial?: boolean;
  marketplaceLatestVersion?: number | null;
  marketplaceUpdateAvailable?: boolean;
  marketplaceRemovedByAdmin?: boolean;
  marketListingId?: string | null;
}

export interface ListAisResponse {
  ais: HydratedAiProfile[];
  keys: Array<KeyMetaDoc & { id: string }>;
  platformAiEnabled: boolean;
}

export interface CreateAiResponse {
  ai: HydratedAiProfile;
  privateChatId: string;
}

export interface UpdateAiResponse {
  ai: HydratedAiProfile;
}

export interface DeleteAiResponse {
  aiId: string;
  removedFromChatIds: string[];
  deletedMemoriesCount: number;
}

export interface AiUsageDayBucket {
  date: string;
  label: string;
  messages: number;
  tokensIn: number;
  tokensOut: number;
  costEstimate: number;
}

export interface AiUsageResponse {
  aiId: string;
  days: number;
  series: AiUsageDayBucket[];
  totals: {
    messages: number;
    tokensIn: number;
    tokensOut: number;
    costEstimate: number;
  };
  costIsEstimate: true;
}

export interface PersonalityItem {
  id: string;
  name: string;
  desc: string;
  instructions: string;
  builtin: boolean;
  usedByCount: number;
  createdAt?: string | null;
}

export interface ListPersonalitiesResponse {
  personalities: PersonalityItem[];
}

export interface CreatePersonalityRequest {
  name: string;
  desc: string;
  instructions: string;
}

export interface UpdatePersonalityRequest {
  id?: string;
  name?: string;
  desc?: string;
  instructions?: string;
}

export interface DeletePersonalityRequest {
  id?: string;
}

export interface PlanStatusResponse {
  plan: UserPlan;
  limits: {
    ais: number;
    messagesPerDay: number;
  };
  usage: {
    aisUsed: number;
    aisLimit: number;
    messagesToday: number;
    messagesLimit: number;
    costEstimateToday: number;
    costIsEstimate: true;
  };
}

export interface AdminPlanChangeRequest {
  uid: string;
  plan: UserPlan;
}

export interface AdminPlanChangeResponse {
  uid: string;
  plan: UserPlan;
  previousPlan: UserPlan;
  auditId: string;
}

// ============================================================================
// Task 10: Provider keys (server-encrypted BYO API keys)
// ============================================================================

export type KeyMetaItem = KeyMetaDoc & { id: string };

export interface AddKeyRequest {
  provider: KeyProvider;
  apiKey: string;
}

export interface ReplaceKeyRequest {
  apiKey: string;
}

export interface ListKeysResponse {
  keys: KeyMetaItem[];
}

export interface AddKeyResponse {
  key: KeyMetaItem;
}

export interface ReplaceKeyResponse {
  key: KeyMetaItem;
  clearedAiIds: string[];
}

export interface RemoveKeyResponse {
  keyId: string;
  affectedAiIds: string[];
}

// ============================================================================
// Task 11: Model gateway & developer test panel (?dev=1)
// ============================================================================

export type GatewayErrorCode =
  | 'provider_auth'
  | 'provider_rate'
  | 'provider_timeout'
  | 'provider_error'
  | 'provider_unavailable'
  | 'platform_limit'
  | 'ai_busy';

export interface DevGatewayTestRequest {
  aiId: string;
  prompt: string;
  wrongKey?: boolean;
}

export interface DevGatewayTestResponse {
  aiId: string;
  aiName: string;
  provider: AiProvider;
  model: string;
  text: string;
  tokensIn: number;
  tokensOut: number;
  costEstimate: number;
  costIsEstimate: true;
  durationMs: number;
}

// ============================================================================
// Task 12: AI membership and consent
// ============================================================================

export interface AddChatAiRequest {
  aiId: string;
}

export interface ChatAiConsentSummary {
  chatId: string;
  aiId: string;
  aiName: string;
  ownerId: string;
  status: ChatAiStatus;
  consents: Record<string, AiConsentChoice>;
  activeSinceMs: number | null;
  expiresAtMs: number | null;
  pendingUids: string[];
  hasAI: boolean;
}

export interface AnswerChatAiConsentRequest {
  answer: 'yes' | 'no';
}

export interface RemoveChatAiResponse {
  chatId: string;
  aiId: string;
  aiName: string;
  status: 'removed';
  hasAI: boolean;
  alreadyRemoved?: boolean;
}

export interface TickExpirySummary {
  expiredCount: number;
  expiredAis: Array<{ chatId: string; aiId: string }>;
}

// ============================================================================
// Task 13: Triggers, approval policy, and the wake gate
// ============================================================================

export type ChatAiTriggerModeStrict = 'mention' | 'reply' | 'keywords' | 'schedule' | 'every';

export interface UpdateChatAiSettingsRequest {
  triggerMode?: ChatAiTriggerModeStrict;
  keywords?: string[];
  schedule?: AiScheduleConfig | null;
  approvalPolicy?: AiApprovalPolicy;
}

export interface UpdateChatAiSettingsResponse {
  chatId: string;
  aiId: string;
  triggerMode: ChatAiTriggerModeStrict;
  keywords: string[];
  schedule: AiScheduleConfig | null;
  approvalPolicy: AiApprovalPolicy;
  approvedUids: string[];
}

export type ApprovalDecisionAction = 'approve' | 'always' | 'dismiss';

export interface DecideApprovalRequest {
  id: string;
  decision: ApprovalDecisionAction;
}

export interface DecideApprovalResponse {
  id: string;
  kind: 'reply' | 'consent';
  decision: ApprovalDecisionAction;
  status: ApprovalItemStatus;
  chatId: string;
  aiId: string;
  replyScheduled?: boolean;
  addedToApprovedUids?: boolean;
}

export interface UpdateAlwaysApprovedRequest {
  uid: string;
  action: 'add' | 'remove';
}

export interface UpdateAlwaysApprovedResponse {
  aiId: string;
  alwaysApprovedUids: string[];
}

// ============================================================================
// Task 14: Context, replies, Stop, draft blocks, and AI cards
// ============================================================================

export interface AiWakeRequest {
  messageId: string;
}

export interface AiWakeResponse {
  handled: true;
}

export interface StopRunResponse {
  chatId: string;
  runId: string;
  aiId: string;
  aiName: string;
  status: 'stopped';
}

export interface DraftBlocksRequest {
  aiId: string;
  instruction: string;
}

export type ModelOutputBlock = StoredTextBlock | StoredTableBlock | StoredTasksBlock;

export interface DraftBlocksResponse {
  aiId: string;
  aiName: string;
  blocks: ModelOutputBlock[];
}

export interface AiCardResponse {
  id: string;
  name: string;
  role: string;
  model: string;
  about: string;
  ownerDisplayName: string;
}

// ============================================================================
// Task 15: Memory (per-chat toggle, extraction, delete, forget-all)
// ============================================================================

export interface SetChatAiMemoryRequest {
  on: boolean;
}

export interface SetChatAiMemoryResponse {
  chatId: string;
  aiId: string;
  memoryOn: boolean;
}

export interface DeleteChatMemoryRequest {
  id: string;
}

export interface DeleteChatMemoryResponse {
  chatId: string;
  id: string;
  deletedAt: string;
}

export interface ForgetAllMemoriesRequest {
  aiId: string;
}

export interface ForgetAllMemoriesResponse {
  chatId: string;
  aiId: string;
  forgottenCount: number;
}

export interface ListProjectsResponse {
  projects: StoredProjectWithId[];
}

// ============================================================================
// Task 16: Group rules, daily summaries, bot mode, and reminders
// ============================================================================

export interface UpdateChatRulesRequest {
  aiMentionOnly?: boolean;
  quietHours?: {
    on: boolean;
    start: string;
    end: string;
    tz?: string;
  };
  allowFights?: boolean;
  onlyAdminsAddAIs?: boolean;
  aiPerHour?: number;
  instructions?: string;
}

export interface UpdateChatRulesResponse {
  chatId: string;
  rules: ChatRulesConfig;
}

export interface UpdateChatSummariesSettingsRequest {
  on: boolean;
  time: string;
  writerAiId: string | null;
  includeVotes: boolean;
}

export interface UpdateChatSummariesSettingsResponse {
  chatId: string;
  summaries: ChatSummariesConfig;
}

export interface RunChatSummaryResponse {
  chatId: string;
  dateKey: string;
  summary: ChatSummaryDoc;
  skippedCount: number;
}

export interface UpdateChatAiBotModeRequest {
  on: boolean;
  startConversations: boolean;
  createTasks: boolean;
  replyUnaddressed: boolean;
  postsPerDay: number;
}

export interface UpdateChatAiBotModeResponse {
  chatId: string;
  aiId: string;
  botMode: ChatAiBotMode;
  announcedBotMode: boolean;
}

export interface CreateChatReminderRequest {
  aiId: string;
  fireAt: string | number;
  text: string;
}

export interface CreateChatReminderResponse {
  chatId: string;
  reminderId: string;
  reminder: ChatReminderDoc;
}

export interface DeleteChatReminderRequest {
  id: string;
}

export interface DeleteChatReminderResponse {
  chatId: string;
  id: string;
  status: 'cancelled';
}

// ============================================================================
// Task 17: Limits, monthly usage summary, owner notices & platform guard
// ============================================================================

export interface UpdateAiLimitsRequest {
  dailyLimit: number;
  warnAtPercent?: number;
}

export interface UpdateAiLimitsResponse {
  ai: HydratedAiProfile;
}

export interface UsageSummaryAiItem {
  aiId: string;
  aiName: string;
  provider: AiProvider;
  model: string;
  messages: number;
  tokensIn: number;
  tokensOut: number;
  tokensTotal: number;
  costEstimate: number;
  costIsEstimate: true;
}

export interface UsageSummaryResponse {
  month: string; // YYYYMM in owner's tz
  tz: string;
  daysScanned: number;
  cached: boolean;
  computedAt: string;
  ais: UsageSummaryAiItem[];
  totals: {
    messages: number;
    tokensIn: number;
    tokensOut: number;
    tokensTotal: number;
    costEstimate: number;
  };
  costIsEstimate: true;
}

/** users/{uid}/stats/month_yyyymm — CLIENT-READ (owner reads), SERVER-WRITES */
export interface UserMonthlyStatsDoc {
  month: string;
  tz: string;
  daysScanned: number;
  computedAtMs: number;
  ais: UsageSummaryAiItem[];
  totals: {
    messages: number;
    tokensIn: number;
    tokensOut: number;
    tokensTotal: number;
    costEstimate: number;
  };
  costIsEstimate: true;
}

export interface DismissNoticeResponse {
  noticeId: string;
  readAt: string;
}

/* ============================================================================
 * TASK 18 — Presence, Devices, Typing, Notifications & Lazy/Scheduled Tick
 * ============================================================================ */

export interface PresenceHeartbeatRequest {
  deviceId: string;
  label?: string;
}

export interface PresenceHeartbeatResponse {
  userUpdated: boolean;
  deviceUpdated: boolean;
  lastActiveAt: string | null;
}

export interface PresenceSeenRequest {
  uids: string[];
}

export type PresenceSeenStatus = 'online' | 'recent' | 'approximate' | 'hidden';

export interface PresenceSeenEntry {
  uid: string;
  status: PresenceSeenStatus;
  label: string | null;
}

export interface PresenceSeenResponse {
  seen: Record<string, PresenceSeenEntry>;
}

export interface DeviceListItem {
  id: string;
  label: string;
  platform: string;
  lastActiveAt: string | null;
  isCurrent?: boolean;
}

export interface SignOutAllDevicesResponse {
  revoked: true;
  revokedAt: string;
}

export interface TickRunResponse {
  ran: boolean;
  reason?: 'locked' | 'too_soon';
  tickedAt: string;
  budgetExceeded?: boolean;
  wakeSweep?: number;
  expiredApprovals?: number;
  expiredConsents?: number;
  summariesRun?: number;
  remindersPosted?: number;
  remindersLate?: number;
  botStartersPosted?: number;
  unaddressedReplies?: number;
  deletedInvites?: number;
  deletedRateLimits?: number;
  deletedAccounts?: number;
  fightsChecked?: number;
  gamesChecked?: number;
  publicGroupsScanned?: number;
}

/* ============================================================================
 * TASK 20 — Fights, Scoreboard, Arena Practice & Leaderboard
 * ============================================================================ */

export interface FightRoundTallyView {
  a: number;
  b: number;
  total: number;
}

export interface LiveFightRound {
  roundNumber: number;
  askedBy: string;
  askedByName?: string;
  question: string;
  answerA: string | null;
  answerB: string | null;
  satOutA: boolean;
  satOutB: boolean;
  endsAtMs: number;
  status: FightRoundStatus;
  winner: FightWinner;
  /** Visible ONLY after the caller has voted or when status === 'closed'. */
  tally: FightRoundTallyView | null;
  userVote: FightVoteChoice | null;
  canVote: boolean;
  ownerInRound: boolean;
  createdAtMs: number;
  closedAtMs: number | null;
}

export interface LiveFight {
  id: string;
  chatId: string;
  aiA: string;
  aiB: string;
  aiAName: string;
  aiBName: string;
  aiAOwnerId: string;
  aiBOwnerId: string;
  aiAPattern?: AvatarPattern;
  aiBPattern?: AvatarPattern;
  status: FightStatus;
  round: number;
  rounds: number;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
  roundItems: LiveFightRound[];
}

export interface FightScoreboardEntry {
  aiId: string;
  aiName: string;
  ownerId: string;
  ownerName: string;
  pattern?: AvatarPattern;
  wins: number;
  rounds: number;
  winPercent: number | null;
  satOutCurrentRound?: boolean;
}

export interface FightEligibilitySummary {
  canStart: boolean;
  allowFights: boolean;
  isGroup: boolean;
  humanMemberCount: number;
  minHumanMembers: number;
  activeAiCount: number;
  hasLiveFight: boolean;
  reason?: string | null;
}

export interface GetChatFightsResponse {
  fight: LiveFight | null;
  recentFights: Array<{
    id: string;
    aiAName: string;
    aiBName: string;
    status: FightStatus;
    round: number;
    rounds: number;
    createdAtMs: number;
  }>;
  scoreboard: FightScoreboardEntry[];
  eligibility: FightEligibilitySummary;
}

export interface StartFightRequest {
  aiA: string;
  aiB: string;
  question: string;
}

export interface StartFightResponse {
  fight: LiveFight;
  scoreboard: FightScoreboardEntry[];
}

export interface NextFightRoundRequest {
  question: string;
}

export interface NextFightRoundResponse {
  fight: LiveFight;
  scoreboard: FightScoreboardEntry[];
}

export interface VoteFightRoundRequest {
  choice: FightVoteChoice;
}

export interface VoteFightRoundResponse {
  fight: LiveFight;
  round: LiveFightRound;
  tally: FightRoundTallyView;
  userVote: FightVoteChoice;
  scoreboard: FightScoreboardEntry[];
}

export interface GetFightResponse {
  fight: LiveFight;
  scoreboard: FightScoreboardEntry[];
}

export interface LiveArenaPracticeItem {
  id: string;
  aiA: string;
  aiB: string;
  aiAName: string;
  aiBName: string;
  aiAPattern?: AvatarPattern;
  aiBPattern?: AvatarPattern;
  prompt: string;
  answerA: string | null;
  answerB: string | null;
  satOutA: boolean;
  satOutB: boolean;
  winner: FightVoteChoice | null;
  createdAtMs: number;
  votedAtMs: number | null;
}

export interface ArenaPracticeRequest {
  aiA: string;
  aiB: string;
  prompt: string;
}

export interface ArenaPracticeResponse {
  practice: LiveArenaPracticeItem;
}

export interface ArenaPracticeVoteRequest {
  practiceId: string;
  choice: FightVoteChoice;
}

export interface ArenaPracticeVoteResponse {
  practice: LiveArenaPracticeItem;
}

export interface ArenaLeaderboardEntry {
  aiId: string;
  aiName: string;
  avatarSeed: string;
  ownerId: string;
  ownerName: string;
  isMine: boolean;
  wins: number;
  rounds: number;
  /** null when rounds < ARENA_MIN_ROUNDS_FOR_PERCENT (rendered as '—'). */
  winPercent: number | null;
  chatsCount: number;
}

/** users/{uid}/stats/arena — CLIENT-READ (owner reads), SERVER-WRITES */
export interface UserArenaStatsDoc {
  computedAtMs: number;
  chatsScanned: number;
  entries: ArenaLeaderboardEntry[];
}

export interface ArenaLeaderboardResponse {
  entries: ArenaLeaderboardEntry[];
  cached: boolean;
  computedAtMs: number;
  chatsScanned: number;
  practices: LiveArenaPracticeItem[];
}

/* ============================================================================
 * TASK 21 — Marketplace (persona copy, pinning, publish, unpublish, updates)
 * ============================================================================ */

export type MarketplaceListingStatus = 'pending' | 'live' | 'removed';

/** marketplace/{listingId} — CLIENT-READ only when status == 'live' (server writes) */
export interface MarketplaceListingDoc {
  creatorUid: string;
  creatorName: string;
  aiName: string;
  aiNameLower: string;
  sourceAiId?: string | null;
  about: string;
  tag: import('./config').MarketCategory;
  version: number;
  status: MarketplaceListingStatus;
  removedBy?: 'creator' | 'admin' | null;
  installs: number;
  official: boolean;
  createdAt: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

/** marketplace_private/{listingId}/versions/{n} — SERVER-ONLY (never client-readable) */
export interface MarketplaceVersionDoc {
  version: number;
  instructions: string;
  personalityName: string;
  suggestedModelNote: string;
  createdAt: FirestoreTimestamp;
}

/** Public listing view returned by GET /api/market (NEVER includes instructions) */
export interface MarketplaceListingItem {
  id: string;
  creatorUid: string;
  creatorName: string;
  aiName: string;
  sourceAiId?: string | null;
  about: string;
  tag: import('./config').MarketCategory;
  version: number;
  status: MarketplaceListingStatus;
  removedBy?: 'creator' | 'admin' | null;
  installs: number;
  official: boolean;
  createdAtMs: number;
  updatedAtMs?: number;
}

export interface MarketListResponse {
  items: MarketplaceListingItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface MarketMyListingsResponse {
  items: MarketplaceListingItem[];
  publishConfirmed: boolean;
  canPublish: boolean;
  maxListings: number;
  activeCount: number;
}

export interface MarketPublishRequest {
  aiId: string;
  about: string;
  tag: import('./config').MarketCategory;
  confirmedResponsibility?: boolean;
  suggestedModelNote?: string;
}

export interface MarketPublishResponse {
  listing: MarketplaceListingItem;
  isNewVersion: boolean;
  publishConfirmed: boolean;
}

export interface MarketInstallResponse {
  ai: HydratedAiProfile;
  personality: PersonalityItem;
  privateChatId: string;
  needsKeySetup: boolean;
  suggestedModelNote: string;
  listingId: string;
  pinnedVersion: number;
  official: boolean;
}

export interface MarketUnpublishResponse {
  listingId: string;
  status: 'removed';
}

export interface UpdateAiPersonaResponse {
  updated: boolean;
  aiId: string;
  previousVersion: number;
  pinnedVersion: number;
  ai: HydratedAiProfile;
}

// ============================================================================
// Task 22: Reports, mutes, blocks, and admin moderation
// ============================================================================

export type ReportTargetType = 'user' | 'ai' | 'chat' | 'listing' | 'message';

export type AdminReportAction =
  | 'dismiss'
  | 'warn'
  | 'suspend_ai'
  | 'ban_user'
  | 'remove_listing'
  | 'approve_listing';

export type ReportEvidenceBlock =
  | { type: 'text'; text: string }
  | { type: 'table'; title?: string; headers: string[]; rows: string[][] }
  | { type: 'tasks'; title?: string; items: Array<{ text: string; done: boolean }> };

export interface ReportEvidenceMessage {
  messageId: string;
  senderLabel: string;
  isAi: boolean;
  createdAtMs: number;
  blocks: ReportEvidenceBlock[];
}

export interface CreateReportRequest {
  targetType: ReportTargetType;
  targetId: string;
  chatId: string | null;
  reason: import('./config').ReportReason;
  includeLast5: boolean;
  tellOwner: boolean;
}

export interface CreateReportResponse {
  reportId: string;
  status: 'open';
  mutedAi: boolean;
  confirmation: string;
}

export interface MuteChatAiRequest {
  aiId: string;
  on: boolean;
}

export interface MuteChatAiResponse {
  chatId: string;
  aiId: string;
  muted: boolean;
  mutedAiIds: string[];
}

export interface BlockEntryItem {
  id: string;
  targetType: 'user' | 'ai' | 'chat';
  targetId: string;
  targetName: string;
  targetUsername: string | null;
  createdAtMs: number;
}

export interface BlockListResponse {
  items: BlockEntryItem[];
}

export interface CreateBlockRequest {
  uid?: string;
  aiId?: string;
  chatId?: string;
}

export interface CreateBlockResponse {
  item: BlockEntryItem;
  withdrawnChatIds?: string[];
  leftChatId?: string;
}

export interface DeleteBlockResponse {
  targetId: string;
  unblocked: true;
}

export interface LeaveAndBlockGroupResponse {
  chatId: string;
  left: true;
  blocked: true;
}

export interface AdminMeResponse {
  isAdmin: boolean;
}

export interface AdminReportItem {
  id: string;
  targetType: ReportTargetType;
  targetId: string;
  targetLabel: string;
  chatId: string | null;
  reason: string;
  includeLast5: boolean;
  tellOwner: boolean;
  evidence: ReportEvidenceMessage[];
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed' | 'actioned';
  resolutionAction: AdminReportAction | null;
  createdAtMs: number;
}

export interface AdminQueueResponse {
  reports: AdminReportItem[];
  pendingListings: MarketplaceListingItem[];
}

export interface AdminReportActionRequest {
  action: AdminReportAction;
}

export interface AdminReportActionResponse {
  reportId: string;
  action: AdminReportAction;
  status: 'dismissed' | 'actioned';
  target: string;
}

/* ============================================================================
 * Task 23: Data Export & Account Deletion Contracts
 * ============================================================================ */

export type ExportableBlock =
  | { type: 'text'; text: string }
  | { type: 'table'; title?: string; headers: string[]; rows: string[][] }
  | {
      type: 'tasks';
      title?: string;
      items: Array<{ id: string; text: string; done: boolean; who?: string | null }>;
    }
  | {
      type: 'vote';
      question: string;
      options: Array<{ id: string; label: string; count: number }>;
      anonymous: boolean;
      closed: boolean;
    }
  | {
      type: 'decision';
      statement: string;
      agreedCount: number;
      of: number;
      decided: boolean;
    }
  | {
      type: 'game';
      gameId: string;
      gameType: string;
      title: string;
    }
  | {
      type: 'hidden';
      label: string;
      text: string;
    };

export interface ExportProfileAiItem {
  id: string;
  name: string;
  role: string;
  about: string;
  provider: AiProvider;
  model: string;
  dailyLimit: number;
  warnAtPercent: number;
  maxTokens: number;
  memoryDefault: boolean;
  defaultTrigger: AiTriggerMode;
  whoCanAsk: AiWhoCanAsk;
  personalityId: string;
  status: string;
}

export interface ExportProfilePersonalityItem {
  id: string;
  name: string;
  description: string;
  instructions: string;
}

export interface ExportProfileBlockItem {
  targetType: BlockItemDoc['targetType'];
  targetId: string;
  targetName: string;
  createdAt: string | null;
}

export interface ExportMemoryFactItem {
  id: string;
  chatId: string;
  aiId: string;
  aiName: string;
  fact: string;
  createdAt: string | null;
}

export interface ExportProfileResponse {
  exportedAt: string;
  note: string;
  profile: {
    uid: string;
    displayName: string;
    username: string;
    photoUrl: string | null;
    plan: UserPlan;
    tz: string;
    createdAt: string | null;
  };
  privacy: UserPrivacySettings;
  notifications: UserNotificationSettings;
  ais: ExportProfileAiItem[];
  personalities: ExportProfilePersonalityItem[];
  blocks: ExportProfileBlockItem[];
  memories: ExportMemoryFactItem[];
  exportsUsedToday: number;
  exportsLimitPerDay: number;
}

export interface ExportChatMessageItem {
  id: string;
  createdAt: string | null;
  editedAt: string | null;
  sender: {
    id: string | null;
    name: string;
    isAi: boolean;
    aiId?: string;
    aiName?: string;
  };
  blocks: ExportableBlock[];
}

export interface ExportChatResponse {
  exportedAt: string;
  chat: {
    id: string;
    kind: ChatKind;
    title: string;
  };
  messages: ExportChatMessageItem[];
  memories: ExportMemoryFactItem[];
  nextCursor: string | null;
  hasMore: boolean;
  exportsUsedToday: number;
  exportsLimitPerDay: number;
}

export interface DeleteAccountRequest {
  confirm: 'DELETE';
  alsoDeleteMessages?: boolean;
}

export interface DeleteAccountResponse {
  status: 'pending_deletion';
  deleteAt: string;
  alsoDeleteMessages: boolean;
  graceDays: number;
}

export interface CancelDeleteAccountResponse {
  status: 'active';
  deleteAt: null;
}

/* ============================================================================
 * TASK 24 — Optional S3-Compatible Private Media & Avatars
 * ============================================================================ */

export type MediaMimeType = 'image/jpeg' | 'image/png' | 'image/webp';
export type MediaKind = 'unassigned' | 'chat' | 'avatar';

/** media/{mediaId} — SERVER-ONLY */
export interface MediaDoc {
  ownerId: string;
  objectKey: string;
  mimeType: MediaMimeType;
  bytes: number;
  width: number;
  height: number;
  kind: MediaKind;
  chatId: string | null;
  messageId: string | null;
  createdAt: FirestoreTimestamp;
}

export interface UploadMediaResponse {
  mediaId: string;
  w: number;
  h: number;
  mimeType: MediaMimeType;
  bytes: number;
}

export interface SignedMediaUrlResponse {
  mediaId: string;
  url: string;
  expiresAt: string;
  expiresInSeconds: number;
  w: number;
  h: number;
}

export interface SetProfileAvatarRequest {
  mediaId: string;
}

export interface SetProfileAvatarResponse {
  profile: ProfileDoc;
  avatarMediaId: string;
}



