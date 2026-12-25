export type NavTab = 'chats' | 'projects' | 'ais' | 'settings';
export type ChatSubTab = 'chat' | 'projects' | 'fight' | 'overview';
export type ChatFilter = 'all' | 'unread' | 'ai' | 'favourites' | 'groups' | 'attention';
export type ThemeMode = 'light' | 'dark';
export type AIPersonality = 'Planner' | 'Concise' | 'Critical' | 'Creative' | 'Warm';
export type AvatarPattern = 'atlas' | 'orbit' | 'pixel' | 'quill' | 'ledger' | 'sage' | 'custom';

export interface UserProfile {
  name: string;
  firstName: string;
  lastName: string;
  username: string;
  bio: string;
  email: string;
  avatarUrl: string;
  avatarMediaId?: string | null;
  passkeysCount: number;
  twoStepEnabled: boolean;
}

export interface AIMember {
  id: string;
  name: string;
  role: string;
  about?: string;
  provider?: 'openai' | 'anthropic' | 'google' | 'hai';
  model: string;
  ownerName: string;
  ownerId: string;
  isMine: boolean;
  pattern: AvatarPattern;
  avatarSeed?: string;
  usedToday: number;
  dailyLimit: number;
  warnAtPercent?: number;
  resetIn?: string;
  resetAt?: string;
  status: 'active' | 'limit' | 'error';
  errorReason?: string;
  chatsCount: number;
  replyRule: string;
  defaultTrigger?: 'mention' | 'reply' | 'keywords' | 'schedule' | 'every' | 'ask' | 'always';
  personality: AIPersonality;
  personalityId?: string;
  personalityName?: string;
  memoryMode: string;
  memoryDefault?: boolean;
  whoCanAsk?: 'me' | 'chats' | 'market';
  keyId?: string | null;
  keyFingerprint?: string;
  privateChatId?: string | null;
  costEstimateToday?: number;
  alwaysApprovedUids?: string[];
  installedFromListingId?: string | null;
  installedFromCreatorName?: string | null;
  pinnedVersion?: number | null;
  marketplaceOfficial?: boolean;
  marketplaceLatestVersion?: number | null;
  marketplaceUpdateAvailable?: boolean;
  marketplaceRemovedByAdmin?: boolean;
  marketListingId?: string | null;
}

export interface TableBlockData {
  kind: 'table';
  title?: string;
  headers: string[];
  rows: string[][];
  highlightLastRow?: boolean;
}

export interface VoteOption {
  id: string;
  label: string;
  votes: number;
}

export interface VoteBlockData {
  kind: 'vote';
  question: string;
  subtitle: string;
  options: VoteOption[];
  votedOptionId: string | null;
  public?: boolean;
  closed?: boolean;
  closesAtMs?: number | null;
  closedAtMs?: number | null;
  voters?: Record<string, number>;
}

export interface TaskItem {
  id: string;
  title: string;
  done: boolean;
  assignee?: string;
  who?: string | null;
  due?: string;
  meta?: string;
  from?: string | null;
  ref?: {
    chatId: string;
    messageId: string;
    itemId: string;
  } | null;
}

export interface TaskListBlockData {
  kind: 'tasks';
  projectId?: string;
  title: string;
  items: TaskItem[];
}

export interface HiddenTextBlockData {
  kind: 'hidden';
  label: string;
  secretText: string;
  hiddenId?: string;
  previewLength?: number;
  sealed?: {
    ciphertext: string;
    iv: string;
    tag: string;
    previewLength: number;
  };
}

export interface DecisionBlockData {
  kind: 'decision';
  statement: string;
  agreedCount: number;
  totalCount: number;
  proposedBy: string;
  of?: number;
  agreeUids?: string[];
  decided?: boolean;
  decidedAtMs?: number | null;
}

export interface TicTacToeBlockData {
  kind: 'tictactoe';
  title: string;
  playerX: string;
  playerO: string;
  cells: Array<'X' | 'O' | null>;
  turn: 'X' | 'O';
}

export interface GameBlockData {
  kind: 'game';
  gameId: string;
  gameType: 'tictactoe' | 'rps' | string;
  title: string;
}

export interface FileItem {
  id: string;
  name: string;
  size: string;
  type: string;
}

export interface FilesBlockData {
  kind: 'files';
  files: FileItem[];
}

export interface ImageBlockData {
  kind: 'image';
  mediaId: string;
  w: number;
  h: number;
  chatId?: string;
  alt?: string;
}

export type MessageBlock =
  | TableBlockData
  | VoteBlockData
  | TaskListBlockData
  | HiddenTextBlockData
  | DecisionBlockData
  | TicTacToeBlockData
  | GameBlockData
  | FilesBlockData
  | ImageBlockData;

export interface ChatMessage {
  id: string;
  chatId: string;
  type: 'human' | 'ai' | 'system' | 'limit-notice' | 'error-notice';
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  senderAvatarMediaId?: string;
  senderInitials?: string;
  senderDeleted?: boolean;
  isOwn?: boolean;
  aiOwnerName?: string;
  aiName?: string;
  aiId?: string;
  aiModel?: string;
  aiPattern?: AvatarPattern;
  text?: string;
  time: string;
  seen?: boolean;
  block?: MessageBlock;
  blockIndex?: number;
  actionLabel?: string;
  actionType?: 'consent-sage' | 'raise-orbit' | 'fix-pixel' | 'retry-pixel';
  noticeTitle?: string;
  noticeBody?: string;
  ownerOnlyNote?: string;
  highlighted?: boolean;
  clientId?: string;
  createdAtMs?: number;
  editedAtMs?: number | null;
  deletedAtMs?: number | null;
  mentions?: string[];
  deliveryStatus?: 'queued' | 'sending' | 'sent' | 'failed';
  replyTo?: string | null;
}

export interface ChatMember {
  id: string;
  name: string;
  username?: string;
  isAi: boolean;
  ownerId?: string;
  ownerName?: string;
  role?: string;
  model?: string;
  memberRole?: 'owner' | 'admin' | 'member';
  avatarUrl?: string;
  avatarMediaId?: string;
  initials?: string;
  pattern?: AvatarPattern;
  status?: 'active' | 'pending' | 'declined' | 'removed' | 'limit' | 'error';
  consents?: Record<string, 'yes' | 'no' | 'pending'>;
  activeSinceMs?: number | null;
  expiresAtMs?: number | null;
  triggerMode?: 'mention' | 'reply' | 'keywords' | 'schedule' | 'every';
  keywords?: string[];
  schedule?: { days: number[]; time: string; tz: string } | null;
  approvalPolicy?: 'everyone' | 'unapproved' | 'nobody';
  approvedUids?: string[];
  botModeOn?: boolean;
  botMode?: {
    on: boolean;
    startConversations: boolean;
    createTasks: boolean;
    reactVotes: boolean;
    replyUnaddressed: boolean;
    postsPerDay: number;
  };
  memoryOn?: boolean;
}

export interface LiveChatRunItem {
  id: string;
  chatId: string;
  aiId: string;
  aiName: string;
  ownerId: string;
  triggeredBy: string;
  messageId?: string;
  status: 'running' | 'done' | 'stopped' | 'failed';
  stoppedBy?: string | null;
  startedAtMs: number;
  finishedAtMs?: number | null;
}

export interface OwnerNoticeItem {
  id: string;
  kind: string;
  tone: 'warn' | 'danger';
  title: string;
  body: string;
  action: string | null;
  aiId: string | null;
  chatId: string | null;
  createdAtMs: number;
}

export interface ChatMemoryItem {
  id: string;
  chatId: string;
  aiId: string;
  key: string;
  text: string;
  sourceUid: string;
  sourceName: string;
  sourceMessageId: string;
  createdAtMs: number;
  updatedAtMs: number;
  whenLabel: string;
}

export interface ChatSummaryItem {
  id: string;
  dateKey: string;
  writerAiId: string;
  writerAiName: string;
  summary: string;
  decisions: string[];
  tasks: string[];
  skippedCount: number;
  messageCount: number;
  includeVotes: boolean;
  createdAtMs: number;
}

export interface ChatReminderItem {
  id: string;
  aiId: string;
  aiName: string;
  ownerId: string;
  fireAtMs: number;
  text: string;
  status: 'pending' | 'posted' | 'late' | 'cancelled';
  createdAtMs: number;
  postedAtMs?: number | null;
}

export interface ChatThread {
  id: string;
  name: string;
  kind: 'group' | 'dm' | 'ai';
  avatarUrl?: string;
  avatarMediaId?: string;
  initials?: string;
  aiPattern?: AvatarPattern;
  aiId?: string;
  dmPartnerUid?: string;
  hasAI?: boolean;
  hasPendingAI?: boolean;
  time: string;
  preview: string;
  previewPrefix?: string;
  previewPrefixAi?: boolean;
  previewTone?: 'default' | 'typing' | 'approval' | 'warn' | 'danger';
  unread: number;
  unreadLabel?: string;
  pinned?: boolean;
  favourite?: boolean;
  muted?: boolean;
  mutedAiIds?: string[];
  archived?: boolean;
  myRole?: 'owner' | 'admin' | 'member';
  lastMessageAtMs?: number;
  lastReadAtMs?: number | null;
  clearedAtMs?: number | null;
  needsAttention?: boolean;
  seen?: boolean;
  limitRing?: boolean;
  subtitle: string;
  typingText?: string;
  members: ChatMember[];
  rules?: {
    replyMode: string;
    quietHours: string;
    requireConsent: boolean;
    onlyAdminsAddAIs?: boolean;
  };
  rulesConfig?: {
    aiMentionOnly: boolean;
    quietHours: {
      on: boolean;
      start: string;
      end: string;
      tz?: string;
    };
    allowFights: boolean;
    onlyAdminsAddAIs: boolean;
    aiPerHour: number;
    instructions: string;
  };
  summariesConfig?: {
    on: boolean;
    time: string;
    writerAiId: string | null;
    includeVotes: boolean;
    lastSummaryAtMs?: number | null;
    lastSummaryDateKey?: string | null;
  };
}

export interface ApprovalRequest {
  id: string;
  kind: 'reply' | 'consent';
  requesterUid?: string;
  requesterName: string;
  title: string;
  time: string;
  aiId: string;
  aiName: string;
  aiModel?: string;
  aiRole?: string;
  aiPattern: AvatarPattern;
  chatId: string;
  chatName: string;
  messageSnippet: string;
  targetMessageId?: string;
  permissions?: string[];
  agreedSummary?: string;
  expiresAtMs?: number | null;
}

export interface ProjectNote {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
  author: string;
  by?: string;
  ai?: boolean;
}

export interface ProjectItem {
  id: string;
  title: string;
  chatId: string | null;
  chatName: string;
  createdBy?: string;
  memberUids?: string[];
  updatedAt: string;
  updatedAtMs?: number;
  dueDate?: string;
  membersCount: number;
  rules?: {
    collectTasks: boolean;
    decisionsToNotes: boolean;
    saveFiles: boolean;
  };
  counts?: {
    tasksDone: number;
    tasksTotal: number;
    notes: number;
    files: number;
  };
  tasks: TaskItem[];
  notes: ProjectNote[];
  files: FileItem[];
}

export interface FightRound {
  id: string;
  roundNumber: number;
  sideA: {
    aiId: string;
    aiName: string;
    ownerName: string;
    pattern: AvatarPattern;
    argument: string;
  };
  sideB: {
    aiId: string;
    aiName: string;
    ownerName: string;
    pattern: AvatarPattern;
    argument: string;
  };
}

export interface FightSession {
  id: string;
  chatId: string;
  topic: string;
  status: 'live' | 'decided';
  votesA: number;
  votesB: number;
  userVote: 'A' | 'B' | null;
  rounds: FightRound[];
}
