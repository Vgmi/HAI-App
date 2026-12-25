import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  AI_HISTORY_MESSAGES,
  CLIENT_TICK_INTERVAL_MS,
  DEFAULT_MONTHLY_CAP_EUR,
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
  EXPORTS_PER_DAY,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_SECONDS,
  MAX_KEYS_PER_USER,
  MODEL_ALLOWLIST,
  PLANS,
  PRESENCE_SEEN_MAX_UIDS,
  TYPING_FRESH_MS,
  type ReportReason,
} from './config';
import type {
  AIMember,
  AIPersonality,
  AiUsageResponse,
  ApiResponse,
  AppearanceSettings,
  ApprovalRequest,
  BlockEntryItem,
  ChatFilter,
  ChatMemberRole,
  ChatMemoryItem,
  ChatMessage,
  ChatReminderItem,
  ChatSummaryItem,
  AiTriggerMode,
  ChatThread,
  CreateAiRequest,
  CreateChatReminderRequest,
  DeviceListItem,
  ExportChatResponse,
  ExportProfileResponse,
  FightSession,
  GameType,
  HistoryTurnInput,
  HydratedAiProfile,
  KeyMetaDoc,
  KeyMetaItem,
  KeyProvider,
  AiCardResponse,
  LiveChatGame,
  LiveChatRunItem,
  MarketInstallResponse,
  MarketplaceListingItem,
  MessageBlock,
  ModelOutputBlock,
  NavTab,
  NotificationSettingsPatch,
  OwnerNoticeItem,
  PeopleLookupResponse,
  PersonalityItem,
  PlanStatusResponse,
  PresenceSeenEntry,
  PrivacySettingsPatch,
  ProjectItem,
  ProjectNote,
  ReportTargetType,
  TaskItem,
  ThemeMode,
  UpdateAiLimitsRequest,
  UpdateAiRequest,
  UpdateChatAiBotModeRequest,
  UpdateChatRulesRequest,
  UpdateChatSummariesSettingsRequest,
  UsageSummaryResponse,
  UserNotificationSettings,
  UserPlan,
  UserPrivacySettings,
  UserProfile,
} from './types';
import {
  useAIs,
  useApprovals,
  useChats,
  useOnlineState,
  useProjects,
  useSampleFights,
  useSampleMessagesMap,
  useSampleMode,
  useSampleProfile,
} from './data/hooks';
import {
  computeUnreadSummary,
  evaluateTicTacToe,
  filterChats,
  resolveMentionedAi,
} from './utils/haiLogic';
import { auth, signInWithGoogle, signOutFirebase } from './lib/firebase';
import {
  addChatAiApi,
  addProjectTaskApi,
  addProviderKeyApi,
  agreeDecisionBlock,
  answerChatAiConsentApi,
  castVoteBlock,
  clearChatHistory,
  closeVoteBlock,
  createAiApi,
  createChatGameApi,
  createChatInvite,
  createDirectChat,
  createGroupChat,
  createPersonalityApi,
  createProjectApi,
  decideApprovalApi,
  deleteAiApi,
  deleteChatMemoryApi,
  deleteChatMessage,
  deletePersonalityApi,
  deleteProjectTaskApi,
  dismissNoticeApi,
  draftBlocksApi,
  editChatMessage,
  fetchAiCardApi,
  fetchAiUsageApi,
  fetchMe,
  fetchOwnerAisApi,
  fetchPersonalitiesApi,
  fetchPlanStatusApi,
  fetchPresenceSeenApi,
  fetchProjectsApi,
  fetchUsageSummaryApi,
  forgetAllMemoriesApi,
  joinChatWithCode,
  leaveGroupChat,
  lookupPersonByUsername,
  markAllChatsRead,
  mutateProjectNoteApi,
  removeChatAiApi,
  removeChatMember,
  removeProviderKeyApi,
  replaceProviderKeyApi,
  requestAiReply,
  requestFightTurn,
  requestValidatedTicTacToeMove,
  revealHiddenBlock,
  createChatReminderApi,
  deleteChatReminderApi,
  runChatSummaryApi,
  sendChatMessage,
  sendPresenceHeartbeatApi,
  setChatAiMemoryApi,
  setChatMemberRole,
  signOutAllDevicesApi,
  stopChatRunApi,
  submitGameMoveApi,
  submitProfileSetup,
  triggerTickApi,
  updateAiAlwaysApprovedApi,
  updateAiApi,
  updateAiLimitsApi,
  updateAiPersonaApi,
  updateChatAiBotModeApi,
  updateChatAiSettingsApi,
  updateChatRulesApi,
  updateChatSettings,
  updateChatSummariesSettingsApi,
  updateNotificationSettings,
  updatePersonalityApi,
  updatePrivacySettings,
  updateProjectApi,
  updateProjectTaskApi,
  updateTaskBlock,
  updateUserProfile,
  wakeChatAisApi,
  withdrawChatAiConsentApi,
  createReportApi,
  muteChatAiApi,
  fetchBlocksApi,
  createBlockApi,
  deleteBlockApi,
  leaveAndBlockGroupApi,
  exportProfileDataApi,
  exportChatDataApi,
  requestAccountDeletionApi,
  cancelAccountDeletionApi,
  fetchHealth,
  uploadMediaApi,
  setProfileAvatarApi,
} from './lib/apiClient';
import {
  subscribeChatTyping,
  subscribeUserDevices,
  writeChatTypingDirect,
  type LiveTypingRecord,
} from './lib/presenceClient';
import {
  canShowTypingForChat,
  detectDeviceLabelAndPlatform,
  getOrCreateLocalDeviceId,
  isTypingTimestampFresh,
  shouldHideNotificationBadges,
  shouldRunClientTick,
  shouldSendTypingWrite,
} from './utils/presenceNotifications';
import {
  loadAppearanceSettings,
  saveAppearanceSettings,
} from './lib/appearance';
import {
  markChatReadDirect,
  updateChatMemberPrefs,
  updateMultipleChatMemberPrefs,
} from './lib/chatPrefs';
import {
  fetchDmPartnerReadState,
  fetchHiddenMessageIds,
  fetchLiveChatMembers,
  fetchSingleLiveMessage,
  hideMessageForMeDirect,
  loadOlderLiveMessages,
  storedBlocksToUiBlock,
  subscribeLiveApprovals,
  subscribeLiveChatGames,
  subscribeLiveChatMemories,
  subscribeLiveChatMessages,
  subscribeLiveChatReminders,
  subscribeLiveChatRuns,
  subscribeLiveChatSummaries,
  subscribeLiveChats,
  subscribeLiveNotices,
  uiBlockToStoredBlocks,
  type MessagePageCursor,
} from './lib/liveChatsRepo';
import {
  formatProjectTimestamp,
  subscribeLiveProjectDetails,
  subscribeLiveProjects,
  type LiveProjectDetails,
} from './lib/liveProjectsRepo';
import { generateClientId, outbox, type OutboxItem } from './data/outbox';
import {
  appendFightRoundInDb,
  appendMessageInDb,
  createAiWithChatInDb,
  deleteApprovalInDb,
  incrementAiUsageAndSpendTransaction,
  playTicTacToeTransaction,
  raiseAiLimitInDb,
  resetTicTacToeInDb,
  saveFightSessionInDb,
  updateChatConsentMembersInDb,
  updateChatRulesInDb,
  updateMonthlyCapInDb,
  voteFightInDb,
} from './lib/firestoreRepo';
import { HaiShell } from './shell';
import { ChatListPane } from './components/ChatListPane';
import { ConversationPane } from './components/ConversationPane';
import { ProjectsView } from './components/ProjectsView';
import { AIsView } from './components/AIsView';
import { SettingsView } from './components/SettingsView';
import { LandingPage } from './components/LandingPage';
import { FirstRunSetup } from './components/FirstRunSetup';
import {
  AiInspectorSheet,
  ApprovalsSheet,
  BlockBuilderSheet,
  ChooseAiSheet,
  ConsentSheet,
  CreateAiSheet,
  CreateProjectSheet,
  EditProfileSheet,
  FixKeySheet,
  LimitSheet,
  type ConsentSheetTarget,
} from './components/Overlays';
import {
  ChatMenuSheet,
  JoinWithCodeSheet,
  NewChatPickerSheet,
} from './components/ChatTask5Sheets';
import { AddKeySheet, validateKeyFormatClient } from './components/AiKeysSheets';
import {
  BlockAndReportSheet,
  MuteAiSheet,
  ReportSheet,
  type BlockAndReportTarget,
  type MuteAiSheetTarget,
  type ReportSheetTarget,
} from './components/SafetyModerationSheets';
import { AdminReportsPage } from './components/AdminReportsPage';
import {
  DeleteAccountSheet,
  ExportDataSheet,
  PendingDeletionScreen,
} from './components/AccountDataSheets';
import { isDevMode } from './dev/dataModelTable';
import { DataModelDevPanel } from './dev/DataModelDevPanel';

const DEFAULT_CLIENT_PRIVACY: UserPrivacySettings = {
  lastSeen: 'contacts',
  addToGroups: 'contacts',
  messageMe: 'everyone',
  readReceipts: true,
  aisJoinMyChats: 'ask',
  aisRememberFacts: true,
};

const DEFAULT_CLIENT_NOTIFICATIONS: UserNotificationSettings = {
  messages: true,
  privateChats: true,
  aiReplies: true,
  aiOwnerAlerts: true,
  approvals: true,
  limitWarnings: true,
  keyErrors: true,
  quietHours: { on: false, start: '22:00', end: '07:00' },
  paused: false,
};

function currentTimeStr(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

const DEFAULT_BUILTIN_PERSONALITIES: PersonalityItem[] = [
  {
    id: 'builtin_concise',
    name: 'Concise',
    desc: 'Short, direct answers with no filler or preamble.',
    instructions:
      'Answer in plain, direct language. Keep replies brief and structured. Lead with the key answer, skip pleasantries and throat-clearing, and use short bullet points only when comparing multiple items.',
    builtin: true,
    usedByCount: 0,
  },
  {
    id: 'builtin_planner',
    name: 'Planner',
    desc: 'Breaks topics into clear steps, owners, and realistic timelines.',
    instructions:
      'Turn open-ended discussions into clear, actionable steps. Identify dependencies, missing decisions, and realistic timelines. Suggest owners or concrete next steps without overwhelming the group.',
    builtin: true,
    usedByCount: 0,
  },
  {
    id: 'builtin_editor',
    name: 'Editor',
    desc: 'Tightens wording, fixes structure, and keeps the author’s voice.',
    instructions:
      'Focus on clarity, precision, and tone. Tighten redundant phrasing, fix structural gaps, and point out ambiguities while preserving the writer’s original intent and voice.',
    builtin: true,
    usedByCount: 0,
  },
  {
    id: 'builtin_patient_tutor',
    name: 'Patient tutor',
    desc: 'Explains step by step using concrete examples and gentle checks.',
    instructions:
      'Explain concepts step by step in accessible language. Start from what the group already knows, use concrete everyday examples, avoid unnecessary jargon, and check understanding before advancing.',
    builtin: true,
    usedByCount: 0,
  },
  {
    id: 'builtin_devils_advocate',
    name: "Devil's advocate",
    desc: 'Stress-tests assumptions and surfaces blind spots constructively.',
    instructions:
      'Constructively challenge prevailing assumptions. Surface hidden risks, edge cases, and strong counter-arguments clearly and respectfully so the group makes resilient decisions.',
    builtin: true,
    usedByCount: 0,
  },
];

function triggerLabel(trigger: AiTriggerMode): string {
  if (trigger === 'ask') return 'asks for approval';
  if (trigger === 'always' || trigger === 'every') return 'replies freely';
  return 'when mentioned';
}

function hydratedAiToMember(item: HydratedAiProfile, ownerName: string): AIMember {
  const personalityFallback: AIPersonality =
    item.personalityName === 'Concise' ? 'Concise' : 'Planner';
  return {
    id: item.id,
    name: item.name,
    role: item.role,
    about: item.about,
    provider: item.provider,
    model: item.model,
    ownerName,
    ownerId: item.ownerId,
    isMine: true,
    pattern: 'custom',
    avatarSeed: item.avatarSeed,
    usedToday: item.usedToday,
    dailyLimit: item.dailyLimit,
    warnAtPercent: item.warnAtPercent,
    resetIn: item.resets,
    resetAt: item.resetsAt,
    status: item.status === 'ok' ? 'active' : item.status,
    errorReason: item.error ?? undefined,
    chatsCount: item.chatsCount,
    replyRule: triggerLabel(item.defaultTrigger),
    defaultTrigger: item.defaultTrigger,
    personality: personalityFallback,
    personalityId: item.personalityId,
    personalityName: item.personalityName,
    memoryMode: item.memoryDefault ? 'Remembers facts' : 'No memory between days',
    memoryDefault: item.memoryDefault,
    whoCanAsk: item.whoCanAsk,
    keyId: item.keyId,
    privateChatId: item.privateChatId,
    costEstimateToday: item.costEstimateToday,
    alwaysApprovedUids: Array.isArray(item.alwaysApprovedUids) ? item.alwaysApprovedUids : [],
    installedFromListingId: item.installedFromListingId ?? null,
    installedFromCreatorName: item.installedFromCreatorName ?? null,
    pinnedVersion: item.pinnedVersion ?? null,
    marketplaceOfficial: item.marketplaceOfficial ?? false,
    marketplaceLatestVersion: item.marketplaceLatestVersion ?? null,
    marketplaceUpdateAvailable: item.marketplaceUpdateAvailable ?? false,
    marketplaceRemovedByAdmin: item.marketplaceRemovedByAdmin ?? false,
    marketListingId: item.marketListingId ?? null,
  };
}

function extractVisibleHistory(messages: ChatMessage[]): HistoryTurnInput[] {
  return messages
    .filter((m) => (m.type === 'human' || m.type === 'ai') && m.block?.kind !== 'hidden')
    .map((m) => {
      let text = m.text?.trim() || '';
      if (!text && m.block) {
        if (m.block.kind === 'vote') text = `[Vote: ${m.block.question}]`;
        else if (m.block.kind === 'tasks') text = `[Tasks: ${m.block.title}]`;
        else if (m.block.kind === 'decision') text = `[Decision: ${m.block.statement}]`;
        else if (m.block.kind === 'table') text = `[Table: ${m.block.title || 'Summary'}]`;
      }
      return {
        senderName: m.senderName,
        isAi: m.type === 'ai',
        aiName: m.aiName,
        text,
        time: m.time,
      };
    })
    .filter((t) => t.text.length > 0)
    .slice(-AI_HISTORY_MESSAGES);
}

export default function App() {
  const [devMode] = useState<boolean>(() => isDevMode());
  const sampleMode = useSampleMode();
  const isOnline = useOnlineState();
  const chatsHook = useChats();
  const aisHook = useAIs();
  const approvalsHook = useApprovals();
  const projectsHook = useProjects();
  const fightsHook = useSampleFights();
  const sampleMessagesHook = useSampleMessagesMap();
  const initialProfile = useSampleProfile();

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [meStatus, setMeStatus] = useState<
    'idle' | 'loading' | 'needs_setup' | 'ready' | 'suspended' | 'deleted' | 'error'
  >('idle');
  const [meError, setMeError] = useState<string | null>(null);
  const [pendingDeletionAt, setPendingDeletionAt] = useState<string | null>(null);
  const [cancelDeletionBusy, setCancelDeletionBusy] = useState(false);
  const [cancelDeletionError, setCancelDeletionError] = useState<string | null>(null);
  const [exportDataOpen, setExportDataOpen] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const sampleExportsUsedRef = useRef(0);
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.replace(/\/+$/, '');
    return p === '/admin';
  });
  const [blockedItems, setBlockedItems] = useState<BlockEntryItem[]>([]);
  const [reportSheetTarget, setReportSheetTarget] = useState<ReportSheetTarget | null>(null);
  const [muteAiSheetTarget, setMuteAiSheetTarget] = useState<MuteAiSheetTarget | null>(null);
  const [blockAndReportTarget, setBlockAndReportTarget] = useState<BlockAndReportTarget | null>(null);
  const [setupBusy, setSetupBusy] = useState<boolean>(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [userPlan, setUserPlan] = useState<UserPlan>(sampleMode ? 'plus' : 'free');
  const [personalities, setPersonalities] = useState<PersonalityItem[]>(
    DEFAULT_BUILTIN_PERSONALITIES
  );
  const [availableKeys, setAvailableKeys] = useState<KeyMetaItem[]>(() =>
    sampleMode
      ? [
          {
            id: 'key_sample_openai',
            ownerId: 'me',
            provider: 'openai',
            last4: '9f4a',
            status: 'error',
            usedByAiIds: ['pixel'],
            addedAt: new Date().toISOString() as unknown as KeyMetaDoc['addedAt'],
            lastError: 'Provider key rejected',
          },
        ]
      : []
  );
  const [addKeySheetOpen, setAddKeySheetOpen] = useState(false);
  const [addKeyDefaultProvider, setAddKeyDefaultProvider] = useState<KeyProvider>('openai');
  const addKeyOnCreatedRef = useRef<((newKeyId: string) => void) | null>(null);
  const [planStatus, setPlanStatus] = useState<PlanStatusResponse | null>(null);
  const [usageSummary, setUsageSummary] = useState<UsageSummaryResponse | null>(() =>
    sampleMode
      ? {
          month: new Date().toISOString().slice(0, 7).replace('-', ''),
          tz: 'Europe/Berlin',
          daysScanned: new Date().getDate(),
          cached: false,
          computedAt: new Date().toISOString(),
          costIsEstimate: true,
          totals: {
            messages: 1184,
            tokensIn: 642_000,
            tokensOut: 218_500,
            tokensTotal: 860_500,
            costEstimate: 14.2,
          },
          ais: [
            {
              aiId: 'atlas',
              aiName: 'Atlas',
              provider: 'openai',
              model: 'GPT-4o',
              messages: 612,
              tokensIn: 340_000,
              tokensOut: 112_000,
              tokensTotal: 452_000,
              costEstimate: 7.45,
              costIsEstimate: true,
            },
            {
              aiId: 'orbit',
              aiName: 'Orbit',
              provider: 'hai',
              model: 'Gemini 1.5 Pro',
              messages: 380,
              tokensIn: 198_000,
              tokensOut: 64_500,
              tokensTotal: 262_500,
              costEstimate: 3.95,
              costIsEstimate: true,
            },
            {
              aiId: 'quill',
              aiName: 'Quill',
              provider: 'anthropic',
              model: 'Claude 3.5 Sonnet',
              messages: 164,
              tokensIn: 88_000,
              tokensOut: 34_000,
              tokensTotal: 122_000,
              costEstimate: 2.35,
              costIsEstimate: true,
            },
            {
              aiId: 'pixel',
              aiName: 'Pixel',
              provider: 'openai',
              model: 'DALL·E 3',
              messages: 28,
              tokensIn: 16_000,
              tokensOut: 8_000,
              tokensTotal: 24_000,
              costEstimate: 0.45,
              costIsEstimate: true,
            },
          ],
        }
      : null
  );
  const [pendingAiSubScreen, setPendingAiSubScreen] = useState<
    'home' | 'detail' | 'personalities' | 'plans' | 'keys' | 'arena' | 'market' | null
  >(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [privacySettings, setPrivacySettings] = useState<UserPrivacySettings>(
    DEFAULT_CLIENT_PRIVACY
  );
  const [notificationSettings, setNotificationSettings] = useState<UserNotificationSettings>(
    DEFAULT_CLIENT_NOTIFICATIONS
  );
  const [savingSettingsSection, setSavingSettingsSection] = useState<
    'privacy' | 'notifications' | null
  >(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [appearance, setAppearance] = useState<AppearanceSettings>(() => loadAppearanceSettings());
  const theme = appearance.theme;
  const [activeTab, setActiveTab] = useState<NavTab>('chats');
  const [chats, setChats] = useState<ChatThread[]>(() => chatsHook.data);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>(
    () => sampleMessagesHook.data
  );
  const [ais, setAis] = useState<AIMember[]>(() =>
    sampleMode
      ? aisHook.data.map((a) =>
          a.id === 'pixel'
            ? { ...a, provider: 'openai', keyId: 'key_sample_openai' }
            : a
        )
      : aisHook.data
  );
  const [approvals, setApprovals] = useState<ApprovalRequest[]>(() => approvalsHook.data);
  const [projects, setProjects] = useState<ProjectItem[]>(() => projectsHook.data);
  const [fights, setFights] = useState<Record<string, FightSession>>(() => fightsHook.data);
  const [profile, setProfile] = useState<UserProfile>(() => initialProfile);

  const [selectedChatId, setSelectedChatId] = useState<string | null>(
    () => chatsHook.data[0]?.id ?? null
  );
  const [mobileChatOpen, setMobileChatOpen] = useState<boolean>(false);
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewingArchived, setViewingArchived] = useState<boolean>(false);
  const [selectMode, setSelectMode] = useState<boolean>(false);
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);

  // Composer AI controls (Task 14: persisted per chat on device in localStorage)
  const [aiEnabled, setAiEnabled] = useState<boolean>(true);
  const [activeAiId, setActiveAiId] = useState<string>('atlas');
  const [personality, setPersonality] = useState<AIPersonality>('Planner');
  const [selectedPersonalityId, setSelectedPersonalityId] = useState<string>('builtin_planner');
  const [learningEnabled, setLearningEnabled] = useState<boolean>(true);
  const [respondingAi, setRespondingAi] = useState<{ chatId: string; aiName: string } | null>(null);
  const [liveRunsByChat, setLiveRunsByChat] = useState<Record<string, LiveChatRunItem[]>>({});
  const [ownerNotices, setOwnerNotices] = useState<OwnerNoticeItem[]>(() =>
    sampleMode
      ? [
          {
            id: 'limit_orbit_sample',
            kind: 'daily_limit_reached',
            tone: 'warn',
            title: 'Daily limit reached',
            body: 'Orbit used all 200 messages for today. It will answer again in 3h 20m (18:00).',
            action: 'see-plans',
            aiId: 'orbit',
            chatId: 'ai-orbit',
            createdAtMs: Date.now() - 12 * 60_000,
          },
        ]
      : []
  );
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState<Record<string, boolean>>({});
  const [pendingDraftBlocksByChat, setPendingDraftBlocksByChat] = useState<
    Record<string, ModelOutputBlock[]>
  >({});
  const [chatMemoriesByChat, setChatMemoriesByChat] = useState<Record<string, ChatMemoryItem[]>>(
    (): Record<string, ChatMemoryItem[]> =>
      sampleMode
        ? {
            'flat-4b': [
              {
                id: 'mem-sample-1',
                chatId: 'flat-4b',
                aiId: 'atlas',
                key: 'inspection_date',
                text: 'Flat 4B inspection is Tuesday the 28th at 10:00.',
                sourceMessageId: 'm1',
                sourceUid: 'maya',
                sourceName: 'Maya Chen',
                whenLabel: 'today',
                createdAtMs: Date.now() - 10 * 60 * 1000,
                updatedAtMs: Date.now() - 10 * 60 * 1000,
              },
              {
                id: 'mem-sample-2',
                chatId: 'flat-4b',
                aiId: 'atlas',
                key: 'october_split',
                text: 'October rent and utilities split is €412.85 each.',
                sourceMessageId: 'm2',
                sourceUid: 'daniel',
                sourceName: 'Daniel Okafor',
                whenLabel: 'today',
                createdAtMs: Date.now() - 25 * 60 * 1000,
                updatedAtMs: Date.now() - 25 * 60 * 1000,
              },
            ],
          }
        : {}
  );
  const [chatSummariesByChat, setChatSummariesByChat] = useState<
    Record<string, ChatSummaryItem[]>
  >((): Record<string, ChatSummaryItem[]> =>
    sampleMode
      ? {
          'flat-4b': [
            {
              id: '20261212',
              dateKey: '20261212',
              writerAiId: 'atlas',
              writerAiName: 'Atlas',
              summary:
                'The flat finalised October bills at €412.85 per person, reviewed the inspection checklist for Tuesday the 28th, and opened a vote for Friday dinner.',
              decisions: ['Split October bills equally at €412.85 each'],
              tasks: ['Book kitchen deep clean before Tuesday', 'Confirm meter photo upload'],
              skippedCount: 1,
              messageCount: 14,
              includeVotes: true,
              createdAtMs: Date.now() - 24 * 60 * 60 * 1000,
            },
          ],
        }
      : {}
  );
  const [chatRemindersByChat, setChatRemindersByChat] = useState<
    Record<string, ChatReminderItem[]>
  >((): Record<string, ChatReminderItem[]> =>
    sampleMode
      ? {
          'flat-4b': [
            {
              id: 'rem-sample-1',
              aiId: 'atlas',
              aiName: 'Atlas',
              ownerId: 'me',
              fireAtMs: Date.now() + 3 * 60 * 60 * 1000,
              text: 'Send landlord the electricity meter reading photo',
              status: 'pending',
              createdAtMs: Date.now() - 60 * 60 * 1000,
              postedAtMs: null,
            },
          ],
        }
      : {}
  );
  const [pendingAiSettingsId, setPendingAiSettingsId] = useState<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const lastHeartbeatRef = useRef<number>(0);

  // Task 18: Presence, typing, devices, lazy tick, and notification badge suppression
  const localDeviceIdRef = useRef<string | null>(null);
  if (!localDeviceIdRef.current) {
    localDeviceIdRef.current = getOrCreateLocalDeviceId();
  }
  const [userTz, setUserTz] = useState<string>(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  });
  const [presenceSeenMap, setPresenceSeenMap] = useState<Record<string, PresenceSeenEntry>>({});
  const [typingRecords, setTypingRecords] = useState<LiveTypingRecord[]>([]);
  const [typingNowMs, setTypingNowMs] = useState<number>(() => Date.now());
  const lastTypingWriteRef = useRef<number>(0);
  const [userDevices, setUserDevices] = useState<DeviceListItem[]>(() =>
    sampleMode
      ? [
          {
            id: localDeviceIdRef.current || 'dev_sample_current',
            label: detectDeviceLabelAndPlatform().label,
            platform: detectDeviceLabelAndPlatform().platform,
            lastActiveAt: new Date().toISOString(),
            isCurrent: true,
          },
          {
            id: 'dev_sample_phone',
            label: 'Safari on iOS',
            platform: 'iOS',
            lastActiveAt: new Date(Date.now() - 14 * 60 * 1000).toISOString(),
            isCurrent: false,
          },
        ]
      : []
  );
  const [signingOutEverywhere, setSigningOutEverywhere] = useState<boolean>(false);
  const [signOutEverywhereStatus, setSignOutEverywhereStatus] = useState<string | null>(null);
  const [badgeClockMs, setBadgeClockMs] = useState<number>(() => Date.now());
  const [mediaEnabled, setMediaEnabled] = useState<boolean>(false);

  // Task 24: Detect whether optional S3-compatible media storage is configured on the server
  useEffect(() => {
    if (sampleMode) return;
    let active = true;
    void fetchHealth().then((res) => {
      if (!active) return;
      if (res.ok) {
        setMediaEnabled(Boolean(res.data.mediaEnabled));
      }
    });
    return () => {
      active = false;
    };
  }, [sampleMode]);

  const readStoredChatChoice = (chatId: string) => {
    try {
      const raw = window.localStorage.getItem('hai.chatChoices.v1');
      if (!raw) return null;
      const map = JSON.parse(raw) as Record<
        string,
        {
          aiEnabled?: boolean;
          activeAiId?: string;
          personalityId?: string;
          personality?: AIPersonality;
          learning?: boolean;
        }
      >;
      return map[chatId] ?? null;
    } catch {
      return null;
    }
  };

  const writeStoredChatChoice = (
    chatId: string,
    patch: {
      aiEnabled?: boolean;
      activeAiId?: string;
      personalityId?: string;
      personality?: AIPersonality;
      learning?: boolean;
    }
  ) => {
    try {
      const raw = window.localStorage.getItem('hai.chatChoices.v1');
      const map = raw ? (JSON.parse(raw) as Record<string, Record<string, unknown>>) : {};
      map[chatId] = { ...(map[chatId] || {}), ...patch };
      window.localStorage.setItem('hai.chatChoices.v1', JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  };

  // Task 6: Pagination, hidden marks ('Delete for me'), DM-only seen marks, outbox, and ?highlight=
  const [olderMessagesByChat, setOlderMessagesByChat] = useState<Record<string, ChatMessage[]>>({});
  const [oldestCursorByChat, setOldestCursorByChat] = useState<
    Record<string, MessagePageCursor | null>
  >({});
  const [hasOlderByChat, setHasOlderByChat] = useState<Record<string, boolean>>({});
  const [loadingOlder, setLoadingOlder] = useState<boolean>(false);
  const [hiddenMessageIdsByChat, setHiddenMessageIdsByChat] = useState<Record<string, string[]>>({});
  const [dmPartnerLastReadByChat, setDmPartnerLastReadByChat] = useState<
    Record<string, number | null>
  >({});
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return new URLSearchParams(window.location.search).get('highlight')?.trim() || null;
    } catch {
      return null;
    }
  });
  const [highlightedDocByChat, setHighlightedDocByChat] = useState<
    Record<string, ChatMessage | null>
  >({});

  // Spend state
  const [monthlySpend, setMonthlySpend] = useState<number>(sampleMode ? 13.1 : 0);
  const [monthlyCap, setMonthlyCap] = useState<number>(DEFAULT_MONTHLY_CAP_EUR);

  // Overlays
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentTarget, setConsentTarget] = useState<ConsentSheetTarget | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [chooseAiOpen, setChooseAiOpen] = useState(false);
  const [chooseAiChatId, setChooseAiChatId] = useState<string | null>(null);
  const [chooseAiBusy, setChooseAiBusy] = useState(false);
  const [chooseAiError, setChooseAiError] = useState<string | null>(null);
  const [blockBuilderOpen, setBlockBuilderOpen] = useState(false);
  const [inspectedAiMessage, setInspectedAiMessage] = useState<ChatMessage | null>(null);
  const [limitModalAi, setLimitModalAi] = useState<AIMember | null>(null);
  const [fixKeyModalAi, setFixKeyModalAi] = useState<AIMember | null>(null);
  const [createAiOpen, setCreateAiOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [createProjectDefaultChatId, setCreateProjectDefaultChatId] = useState<string | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    () => projectsHook.data[0]?.id ?? null
  );
  const [activeInChatProjectId, setActiveInChatProjectId] = useState<string | null>(null);
  const [projectDetailsById, setProjectDetailsById] = useState<
    Record<string, Partial<LiveProjectDetails>>
  >({});
  const chatsRef = useRef<ChatThread[]>(chats);
  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);
  const selectedChatIdRef = useRef<string | null>(selectedChatId);
  useEffect(() => {
    selectedChatIdRef.current = selectedChatId;
  }, [selectedChatId]);
  const activeTabRef = useRef<NavTab>(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  const mobileChatOpenRef = useRef<boolean>(mobileChatOpen);
  useEffect(() => {
    mobileChatOpenRef.current = mobileChatOpen;
  }, [mobileChatOpen]);
  const lastMarkedReadMsByChatRef = useRef<Record<string, number>>({});

  // Task 19: Live server-refereed games per chat
  const [liveGamesByChat, setLiveGamesByChat] = useState<
    Record<string, Record<string, LiveChatGame>>
  >({});
  const [busyGameId, setBusyGameId] = useState<string | null>(null);

  const isChatActivelyViewed = (chatId: string | null | undefined): boolean => {
    if (!chatId) return false;
    if (activeTabRef.current !== 'chats') return false;
    if (selectedChatIdRef.current !== chatId) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    const isDesktop = typeof window === 'undefined' ? true : window.innerWidth >= 768;
    return isDesktop || mobileChatOpenRef.current;
  };

  const markActiveChatReadIfNeeded = (chatId: string, latestActivityMs: number) => {
    if (devMode || sampleMode || !firebaseUser) return;
    if (!isChatActivelyViewed(chatId)) return;
    const prevMarked = lastMarkedReadMsByChatRef.current[chatId] ?? 0;
    const effectiveMs = latestActivityMs > 0 ? latestActivityMs : Date.now();
    if (effectiveMs <= prevMarked) return;
    const nextMarkMs = Math.max(effectiveMs, Date.now());
    lastMarkedReadMsByChatRef.current[chatId] = nextMarkMs;
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId && (c.unread > 0 || c.unreadLabel)
          ? { ...c, unread: 0, unreadLabel: undefined, lastReadAtMs: nextMarkMs }
          : c
      )
    );
    void markChatReadDirect(chatId, firebaseUser.uid).catch(() => {
      // Allow retry if direct write failed
      lastMarkedReadMsByChatRef.current[chatId] = prevMarked;
    });
  };
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatInitialKind, setNewChatInitialKind] = useState<'dm' | 'group'>('dm');
  const [creatingChatBusy, setCreatingChatBusy] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [joinCodeBusy, setJoinCodeBusy] = useState(false);
  const [joinCodeError, setJoinCodeError] = useState<string | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);

  // Subtle ephemeral status banner
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  // Sync localStorage appearance preferences to document root
  useEffect(() => {
    const root = document.documentElement;
    if (appearance.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.dataset.textSize = appearance.textSize;
    root.dataset.compactList = appearance.compactList ? 'true' : 'false';
    root.dataset.showSeenMarks = appearance.showSeenMarks ? 'true' : 'false';
  }, [appearance]);

  // Firebase Authentication listener (guarded to prevent redundant sign-out state resets)
  const wasSignedInRef = useRef<boolean>(false);
  useEffect(() => {
    if (devMode) return;
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        wasSignedInRef.current = true;
        return;
      }
      if (!wasSignedInRef.current) return;
      wasSignedInRef.current = false;
      setMeStatus('idle');
      setMeError(null);
      setSetupError(null);
      if (!sampleMode) {
        setChats([]);
        setMessagesByChat({});
        setAis([]);
        setApprovals([]);
        setProjects([]);
        setProjectDetailsById({});
        setSelectedProjectId(null);
        setActiveInChatProjectId(null);
        setFights({});
        setProfile(initialProfile);
        setPrivacySettings(DEFAULT_CLIENT_PRIVACY);
        setNotificationSettings(DEFAULT_CLIENT_NOTIFICATIONS);
        setUserPlan('free');
        setPersonalities(DEFAULT_BUILTIN_PERSONALITIES);
        setAvailableKeys([]);
        setPlanStatus(null);
        setSelectedChatId(null);
        setMonthlySpend(0);
        setMonthlyCap(DEFAULT_MONTHLY_CAP_EUR);
      }
    });
    return () => unsub();
  }, [devMode, sampleMode, initialProfile]);

  const loadAccountFromServer = React.useCallback(async (user: User) => {
    setMeStatus('loading');
    setMeError(null);
    const res = await fetchMe();
    if (!res.ok) {
      if (res.code === 'account_suspended') {
        setMeStatus('suspended');
        setMeError(res.message || 'This account has been suspended.');
        return;
      }
      if (res.code === 'account_deleted') {
        setMeStatus('deleted');
        setMeError(res.message || 'This account has been deleted.');
        return;
      }
      setMeStatus('error');
      setMeError(res.message || 'Could not load your HAI account.');
      return;
    }

    if (res.data.needsSetup) {
      setPendingDeletionAt(null);
      setMeStatus('needs_setup');
      return;
    }

    const { user: serverUser, profile: serverProfile, plan, privacy, notifications } = res.data;
    const nameParts = serverProfile.displayName.trim().split(/\s+/);
    setUserPlan(plan);
    setPrivacySettings(privacy);
    setNotificationSettings(notifications);
    if (serverUser?.tz) {
      setUserTz(serverUser.tz);
    }
    if (serverUser?.status === 'pending_deletion') {
      const rawDel = serverUser.deleteAt as unknown;
      let delIso: string | null = null;
      if (typeof rawDel === 'string') {
        delIso = rawDel;
      } else if (rawDel && typeof rawDel === 'object') {
        if ('_seconds' in rawDel && typeof (rawDel as { _seconds?: unknown })._seconds === 'number') {
          delIso = new Date((rawDel as { _seconds: number })._seconds * 1000).toISOString();
        } else if ('seconds' in rawDel && typeof (rawDel as { seconds?: unknown }).seconds === 'number') {
          delIso = new Date((rawDel as { seconds: number }).seconds * 1000).toISOString();
        }
      }
      setPendingDeletionAt(
        delIso || new Date(Date.now() + DELETION_GRACE_DAYS * 86_400_000).toISOString()
      );
    } else {
      setPendingDeletionAt(null);
    }
    setProfile((prev) => ({
      ...prev,
      name: serverProfile.displayName,
      firstName: nameParts[0] || serverProfile.displayName,
      lastName: nameParts.slice(1).join(' '),
      username: `@${serverProfile.username}`,
      avatarUrl: serverProfile.photoUrl ?? '',
      avatarMediaId: serverProfile.avatarMediaId ?? null,
      email: user.email || prev.email,
    }));
    setMeStatus('ready');
  }, []);

  // Bootstrap account via GET /api/me after Firebase sign-in
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser) return;
    void loadAccountFromServer(firebaseUser);
  }, [devMode, sampleMode, authReady, firebaseUser, loadAccountFromServer]);

  // Task 9 & 17: Load owner's AIs, personalities, plan status, and monthly usage summary from server
  const refreshAiWorkspace = React.useCallback(async () => {
    if (devMode || sampleMode || !firebaseUser) return;
    const [aisRes, persRes, planRes, summaryRes] = await Promise.all([
      fetchOwnerAisApi(),
      fetchPersonalitiesApi(),
      fetchPlanStatusApi(),
      fetchUsageSummaryApi(),
    ]);
    if (aisRes.ok) {
      setAis(aisRes.data.ais.map((item) => hydratedAiToMember(item, 'You')));
      setAvailableKeys(aisRes.data.keys);
    }
    if (persRes.ok) {
      setPersonalities(persRes.data.personalities);
    }
    if (planRes.ok) {
      setPlanStatus(planRes.data);
      setUserPlan(planRes.data.plan);
      if (!summaryRes.ok) {
        setMonthlySpend(planRes.data.usage.costEstimateToday);
      }
    }
    if (summaryRes.ok) {
      setUsageSummary(summaryRes.data);
      setMonthlySpend(summaryRes.data.totals.costEstimate);
    }
  }, [devMode, sampleMode, firebaseUser]);

  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;
    void refreshAiWorkspace();
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus, refreshAiWorkspace]);

  // Task 22: Load caller's blocked people, AIs, and groups
  const refreshBlocks = React.useCallback(async () => {
    if (devMode || sampleMode || !firebaseUser) return;
    const res = await fetchBlocksApi();
    if (res.ok) {
      setBlockedItems(res.data.items);
    }
  }, [devMode, sampleMode, firebaseUser]);

  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;
    void refreshBlocks();
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus, refreshBlocks]);

  const blockedUserIds = useMemo(
    () => new Set(blockedItems.filter((b) => b.targetType === 'user').map((b) => b.targetId)),
    [blockedItems]
  );

  const blockedAiIds = useMemo(
    () => new Set(blockedItems.filter((b) => b.targetType === 'ai').map((b) => b.targetId)),
    [blockedItems]
  );

  // Real-time Firebase Firestore subscriptions (Task 4/5 rules-compliant top-level chats)
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;

    const unsub = subscribeLiveChats(
      firebaseUser.uid,
      (nextChats) => {
        const resolvedSelectedId =
          selectedChatIdRef.current && nextChats.some((c) => c.id === selectedChatIdRef.current)
            ? selectedChatIdRef.current
            : nextChats.find((c) => !c.archived)?.id ?? nextChats[0]?.id ?? null;

        setChats((prev) => {
          const prevById = new Map(prev.map((c) => [c.id, c]));
          return nextChats.map((c) => {
            const existing = prevById.get(c.id);
            let merged =
              existing && existing.members.length > 0 && c.members.length === 0
                ? { ...c, members: existing.members }
                : c;
            const isOpenActive =
              activeTabRef.current === 'chats' &&
              resolvedSelectedId === merged.id &&
              ((typeof window === 'undefined' ? true : window.innerWidth >= 768) ||
                mobileChatOpenRef.current) &&
              (typeof document === 'undefined' || document.visibilityState !== 'hidden');
            if (isOpenActive) {
              const hasUnreadOnServer =
                merged.unread > 0 ||
                Boolean(
                  merged.lastMessageAtMs &&
                    (!merged.lastReadAtMs || merged.lastMessageAtMs > merged.lastReadAtMs)
                );
              if (hasUnreadOnServer) {
                const activityMs = merged.lastMessageAtMs || Date.now();
                if (activityMs > (lastMarkedReadMsByChatRef.current[merged.id] ?? 0)) {
                  const markMs = Math.max(activityMs, Date.now());
                  lastMarkedReadMsByChatRef.current[merged.id] = markMs;
                  void markChatReadDirect(merged.id, firebaseUser.uid).catch(() => {
                    delete lastMarkedReadMsByChatRef.current[merged.id];
                  });
                }
              }
              merged = {
                ...merged,
                unread: 0,
                unreadLabel: undefined,
                lastReadAtMs: Math.max(merged.lastReadAtMs ?? 0, merged.lastMessageAtMs ?? 0) || merged.lastReadAtMs,
              };
            }
            return merged;
          });
        });
        setSelectedChatId((prev) => {
          if (prev && nextChats.some((c) => c.id === prev)) return prev;
          return resolvedSelectedId;
        });
      },
      () => {
        showToast('Could not sync chats (ERR_SYNC_503)');
      }
    );

    return () => unsub();
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus]);

  // Keep the currently open active chat marked as read (auto-selected on load, tab switches, or returning visibility)
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;
    const syncOpenChatRead = () => {
      const chatId = selectedChatIdRef.current;
      if (!chatId || !isChatActivelyViewed(chatId)) return;
      const openChat = chatsRef.current.find((c) => c.id === chatId);
      if (!openChat) return;
      const needsServerRead =
        openChat.unread > 0 ||
        Boolean(
          openChat.lastMessageAtMs &&
            (!openChat.lastReadAtMs || openChat.lastMessageAtMs > openChat.lastReadAtMs)
        );
      if (needsServerRead) {
        markActiveChatReadIfNeeded(chatId, openChat.lastMessageAtMs || Date.now());
      }
    };
    syncOpenChatRead();
    const onVis = () => {
      if (document.visibilityState === 'visible') syncOpenChatRead();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus, selectedChatId, activeTab, mobileChatOpen]);

  // Task 12: Live approvals subscription on top-level approvals/{uid}/items
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;

    const unsub = subscribeLiveApprovals(
      firebaseUser.uid,
      (chatId) => chatsRef.current.find((c) => c.id === chatId)?.name || 'Chat',
      (nextApprovals) => {
        setApprovals(nextApprovals);
      },
      () => {
        // Silent fallback if approvals collection is not yet populated
      }
    );

    return () => unsub();
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus]);

  // Task 14: Live owner-only notices subscription on notices/{uid}/items
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;

    const unsub = subscribeLiveNotices(
      firebaseUser.uid,
      (nextNotices) => {
        setOwnerNotices(nextNotices);
      },
      () => {
        // Silent fallback if notices collection is empty
      }
    );

    return () => unsub();
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus]);

  // Task 14: Restore per-chat AI & personality choices when switching chats
  useEffect(() => {
    if (!selectedChatId) return;
    const saved = readStoredChatChoice(selectedChatId);
    if (saved) {
      if (typeof saved.aiEnabled === 'boolean') setAiEnabled(saved.aiEnabled);
      if (saved.activeAiId) setActiveAiId(saved.activeAiId);
      if (saved.personalityId) setSelectedPersonalityId(saved.personalityId);
      if (saved.personality) setPersonality(saved.personality);
      if (typeof saved.learning === 'boolean') setLearningEnabled(saved.learning);
    }
  }, [selectedChatId]);

  // Task 8: Clients read projects with ONE bounded query on memberUids (with server fallback)
  useEffect(() => {
    if (devMode || sampleMode || !authReady || !firebaseUser || meStatus !== 'ready') return;

    let cancelled = false;
    const resolveChatName = (chatId: string | null) => {
      if (!chatId) return 'Personal';
      const match = chatsRef.current.find((c) => c.id === chatId);
      return match?.name || 'Linked chat';
    };

    const unsub = subscribeLiveProjects(
      firebaseUser.uid,
      resolveChatName,
      (nextProjects) => {
        if (cancelled) return;
        setProjects(nextProjects);
        setSelectedProjectId((prev) => {
          if (prev && nextProjects.some((p) => p.id === prev)) return prev;
          return nextProjects[0]?.id ?? null;
        });
      },
      () => {
        void fetchProjectsApi().then((res) => {
          if (cancelled) return;
          if (res.ok) {
            const fallbackItems: ProjectItem[] = res.data.projects.map((p) => {
              const rawUpdated = p.updatedAt as unknown;
              const updatedAtMs =
                typeof rawUpdated === 'number'
                  ? rawUpdated
                  : typeof rawUpdated === 'string'
                    ? Date.parse(rawUpdated) || 0
                    : 0;
              return {
                id: p.id,
                title: p.name || 'Untitled project',
                chatId: p.chatId ?? null,
                chatName: resolveChatName(p.chatId ?? null),
                createdBy: p.createdBy,
                memberUids: Array.isArray(p.memberUids) ? p.memberUids : [firebaseUser.uid],
                updatedAt: formatProjectTimestamp(updatedAtMs),
                updatedAtMs,
                dueDate: p.due ?? undefined,
                membersCount: Array.isArray(p.memberUids) ? p.memberUids.length : 1,
                rules: {
                  collectTasks: Boolean(p.rules?.collectTasks),
                  decisionsToNotes: Boolean(p.rules?.decisionsToNotes),
                  saveFiles: Boolean(p.rules?.saveFiles),
                },
                counts: {
                  tasksDone: Math.max(0, Number(p.counts?.tasksDone ?? 0) || 0),
                  tasksTotal: Math.max(0, Number(p.counts?.tasksTotal ?? 0) || 0),
                  notes: Math.max(0, Number(p.counts?.notes ?? 0) || 0),
                  files: Math.max(0, Number(p.counts?.files ?? 0) || 0),
                },
                tasks: [],
                notes: [],
                files: [],
              };
            });
            setProjects(fallbackItems);
            setSelectedProjectId((prev) => {
              if (prev && fallbackItems.some((item) => item.id === prev)) return prev;
              return fallbackItems[0]?.id ?? null;
            });
            return;
          }
          showToast('Could not sync projects (ERR_PROJ_SYNC)');
        });
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [devMode, sampleMode, authReady, firebaseUser, meStatus]);

  const activeProjectIdForLiveDetails =
    activeTab === 'projects'
      ? selectedProjectId
      : activeTab === 'chats'
        ? activeInChatProjectId
        : null;

  // Task 8: Read the active project screen's task, note, and file lists with bounded queries
  useEffect(() => {
    if (
      devMode ||
      sampleMode ||
      !authReady ||
      !firebaseUser ||
      meStatus !== 'ready' ||
      !activeProjectIdForLiveDetails
    ) {
      return;
    }

    const projectId = activeProjectIdForLiveDetails;
    const localMemberNames = new Map<string, string>();
    localMemberNames.set(firebaseUser.uid, profile.firstName || profile.name || 'You');
    for (const c of chatsRef.current) {
      for (const m of c.members) {
        if (!m.isAi && m.name) {
          localMemberNames.set(m.id, m.name.replace(/\s*\(You\)$/, ''));
        }
      }
    }

    const unsub = subscribeLiveProjectDetails(
      projectId,
      localMemberNames,
      (partial) => {
        setProjectDetailsById((prev) => ({
          ...prev,
          [projectId]: {
            ...prev[projectId],
            ...partial,
          },
        }));
      },
      () => {
        showToast('Could not sync project details');
      }
    );

    return () => unsub();
  }, [
    devMode,
    sampleMode,
    authReady,
    firebaseUser,
    meStatus,
    activeProjectIdForLiveDetails,
    profile.firstName,
    profile.name,
  ]);

  const selectedChatClearedAtMs = useMemo(() => {
    if (!selectedChatId) return null;
    return chats.find((c) => c.id === selectedChatId)?.clearedAtMs ?? null;
  }, [chats, selectedChatId]);

  const selectedChatKind = useMemo(() => {
    if (!selectedChatId) return null;
    return chats.find((c) => c.id === selectedChatId)?.kind ?? null;
  }, [chats, selectedChatId]);

  // Task 6: Subscribe to IndexedDB outbox state and drain at <= 1/sec when online returns
  useEffect(() => {
    const unsub = outbox.subscribe((items) => {
      setOutboxItems(items);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isOnline) return;
    if (!sampleMode && (!authReady || !firebaseUser || meStatus !== 'ready')) return;

    void outbox.flush(async (item) => {
      if (item.kind === 'message') {
        if (sampleMode || !firebaseUser) {
          const textPart = item.payload.request.blocks
            .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
            .map((b) => b.text)
            .join('\n');
          const msg: ChatMessage = {
            id: `msg-${Date.now()}-${item.clientId.slice(-4)}`,
            chatId: item.payload.chatId,
            clientId: item.clientId,
            type: 'human',
            senderId: 'me',
            senderName: 'You',
            isOwn: true,
            text: textPart || item.payload.previewText || '',
            time: currentTimeStr(),
            createdAtMs: Date.now(),
            deliveryStatus: 'sent',
            seen: false,
          };
          setMessagesByChat((prev) => ({
            ...prev,
            [item.payload.chatId]: [...(prev[item.payload.chatId] || []), msg],
          }));
          return { status: 'sent' };
        }

        const res = await sendChatMessage(item.payload.chatId, item.payload.request);
        if (res.ok) return { status: 'sent' };
        if (
          res.code === 'validation_error' ||
          res.code === 'media_disabled' ||
          res.code === 'block_type_not_allowed' ||
          res.code === 'forbidden' ||
          res.code === 'banned' ||
          res.code === 'blocked'
        ) {
          showToast(res.message || 'Queued message could not be delivered');
          return { status: 'drop', reason: res.code };
        }
        return { status: 'retry', reason: res.code };
      }

      if (item.kind === 'setting') {
        if (sampleMode || !firebaseUser) return { status: 'sent' };
        const res =
          item.payload.kind === 'privacy'
            ? await updatePrivacySettings(item.payload.patch)
            : await updateNotificationSettings(item.payload.patch);
        if (res.ok) {
          if (item.payload.kind === 'privacy' && 'privacy' in res.data) {
            setPrivacySettings(res.data.privacy);
          } else if (item.payload.kind === 'notifications' && 'notifications' in res.data) {
            setNotificationSettings(res.data.notifications);
          }
          return { status: 'sent' };
        }
        return res.code === 'validation_error'
          ? { status: 'drop', reason: res.code }
          : { status: 'retry', reason: res.code };
      }

      // Task 13: Approval decision queued offline drains through POST /api/approvals/decide
      if (item.kind === 'approval') {
        if (sampleMode || !firebaseUser) return { status: 'sent' };
        const rawDecision = item.payload.decision;
        const decision: 'approve' | 'always' | 'dismiss' =
          rawDecision === 'always'
            ? 'always'
            : rawDecision === 'dismiss' || rawDecision === 'rejected'
              ? 'dismiss'
              : 'approve';
        const res = await decideApprovalApi({
          id: item.payload.approvalId,
          decision,
        });
        if (res.ok) return { status: 'sent' };
        if (
          res.code === 'not_found' ||
          res.code === 'expired' ||
          res.code === 'already_decided' ||
          res.code === 'forbidden' ||
          res.code === 'validation_error'
        ) {
          return { status: 'drop', reason: res.code };
        }
        return { status: 'retry', reason: res.code };
      }

      return { status: 'sent' };
    });
  }, [isOnline, sampleMode, authReady, firebaseUser, meStatus]);

  // Task 6: In sample mode, if ?highlight=<messageId> is provided, select the chat containing it
  useEffect(() => {
    if (!sampleMode || !highlightedMessageId) return;
    for (const [chatId, msgs] of Object.entries(messagesByChat)) {
      if (msgs.some((m) => m.id === highlightedMessageId)) {
        setSelectedChatId(chatId);
        setMobileChatOpen(true);
        break;
      }
    }
  }, [sampleMode, highlightedMessageId]);

  // Subscribe ONLY to the active chat's newest PAGE_SIZE messages + load members & hidden marks
  useEffect(() => {
    if (
      devMode ||
      sampleMode ||
      !authReady ||
      !firebaseUser ||
      meStatus !== 'ready' ||
      !selectedChatId
    ) {
      return;
    }

    let cancelled = false;

    void fetchLiveChatMembers(selectedChatId, firebaseUser.uid).then((members) => {
      if (cancelled || members.length === 0) return;
      setChats((prev) =>
        prev.map((c) => (c.id === selectedChatId ? { ...c, members } : c))
      );

      // Seen marks are ONLY in DMs: one-shot getDoc on the other member (NO listener on members)
      if (selectedChatKind === 'dm' && privacySettings.readReceipts) {
        const partner = members.find((m) => !m.isAi && m.id !== firebaseUser.uid);
        if (partner) {
          void fetchDmPartnerReadState(selectedChatId, partner.id).then((state) => {
            if (cancelled) return;
            setDmPartnerLastReadByChat((prev) => ({
              ...prev,
              [selectedChatId]: state.lastReadAtMs,
            }));
          });
        }
      }
    });

    void fetchHiddenMessageIds(selectedChatId, firebaseUser.uid).then((hiddenSet) => {
      if (cancelled) return;
      setHiddenMessageIdsByChat((prev) => ({
        ...prev,
        [selectedChatId]: Array.from(hiddenSet),
      }));
    });

    const unsub = subscribeLiveChatMessages(
      selectedChatId,
      firebaseUser.uid,
      selectedChatClearedAtMs,
      (page) => {
        if (cancelled) return;
        setMessagesByChat((prev) => ({
          ...prev,
          [selectedChatId]: page.messages,
        }));
        setOldestCursorByChat((prev) => ({
          ...prev,
          [selectedChatId]: prev[selectedChatId] ?? page.oldestCursor,
        }));
        setHasOlderByChat((prev) => ({
          ...prev,
          [selectedChatId]:
            prev[selectedChatId] === undefined
              ? page.hasMore
              : prev[selectedChatId] && page.hasMore,
        }));
        const latestMsgMs = page.messages.reduce(
          (max, m) => Math.max(max, m.createdAtMs ?? 0),
          0
        );
        if (latestMsgMs > 0 && isChatActivelyViewed(selectedChatId)) {
          markActiveChatReadIfNeeded(selectedChatId, latestMsgMs);
        }
      },
      () => {
        showToast('Could not load chat history (ERR_HISTORY_TIMEOUT)');
      }
    );

    // Task 14: Subscribe to live AI runs for the open chat ('writing...' and Stop)
    const unsubRuns = subscribeLiveChatRuns(
      selectedChatId,
      (runs) => {
        if (cancelled) return;
        setLiveRunsByChat((prev) => ({
          ...prev,
          [selectedChatId]: runs,
        }));
      },
      () => {
        // Non-fatal
      }
    );

    // Task 15: Subscribe to saved chat memories (readable by every member in the chat)
    const memoryMemberNames = new Map<string, string>();
    memoryMemberNames.set(firebaseUser.uid, profile.firstName || profile.name || 'You');
    const currentOpenChat = chatsRef.current.find((c) => c.id === selectedChatId);
    if (currentOpenChat) {
      for (const m of currentOpenChat.members) {
        if (!m.isAi && m.name) {
          memoryMemberNames.set(m.id, m.name.replace(/\s*\(You\)$/, ''));
        }
      }
    }
    const unsubMemories = subscribeLiveChatMemories(
      selectedChatId,
      memoryMemberNames,
      (facts) => {
        if (cancelled) return;
        setChatMemoriesByChat((prev) => ({
          ...prev,
          [selectedChatId]: facts,
        }));
      },
      () => {
        // Non-fatal
      }
    );

    // Task 16: Subscribe to chat summaries and reminders (member-read)
    const unsubSummaries = subscribeLiveChatSummaries(
      selectedChatId,
      (items) => {
        if (cancelled) return;
        setChatSummariesByChat((prev) => ({
          ...prev,
          [selectedChatId]: items,
        }));
      },
      () => {
        // Non-fatal
      }
    );
    const unsubReminders = subscribeLiveChatReminders(
      selectedChatId,
      (items) => {
        if (cancelled) return;
        setChatRemindersByChat((prev) => ({
          ...prev,
          [selectedChatId]: items,
        }));
      },
      () => {
        // Non-fatal
      }
    );

    // Task 19: Subscribe to live server-refereed games for the open chat
    const unsubGames = subscribeLiveChatGames(
      selectedChatId,
      (gamesById) => {
        if (cancelled) return;
        setLiveGamesByChat((prev) => ({
          ...prev,
          [selectedChatId]: gamesById,
        }));
      },
      () => {
        // Non-fatal
      }
    );

    // Task 6: ?highlight=<messageId> reads that single message document directly
    if (highlightedMessageId) {
      void fetchSingleLiveMessage(selectedChatId, highlightedMessageId, firebaseUser.uid).then(
        (docMsg) => {
          if (cancelled || !docMsg) return;
          setHighlightedDocByChat((prev) => ({
            ...prev,
            [selectedChatId]: docMsg,
          }));
        }
      );
    }

    return () => {
      cancelled = true;
      unsub();
      unsubRuns();
      unsubMemories();
      unsubSummaries();
      unsubReminders();
      unsubGames();
    };
  }, [
    devMode,
    sampleMode,
    authReady,
    firebaseUser,
    meStatus,
    selectedChatId,
    selectedChatClearedAtMs,
    selectedChatKind,
    privacySettings.readReceipts,
    highlightedMessageId,
  ]);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const maybeTouchHeartbeat = () => {
    if (!firebaseUser) return;
    const now = Date.now();
    if (now - lastHeartbeatRef.current >= HEARTBEAT_INTERVAL_MS) {
      lastHeartbeatRef.current = now;
      // Direct client writes to users/{uid} are denied by Task 4 Firestore rules;
      // server routes refresh activity timestamps safely via firebase-admin.
    }
  };

  const handleSignInGoogle = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const user = await signInWithGoogle();
      showToast(`Signed in as ${user.displayName || user.email || 'Google user'}`);
    } catch {
      setAuthError('Google sign-in popup was closed or blocked. Allow popups and try again.');
      showToast('Google sign-in was cancelled or blocked');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutFirebase();
      showToast('Signed out of Firebase');
    } catch {
      showToast('Could not sign out right now');
    } finally {
      setAuthBusy(false);
    }
  };

  // Task 18: Revoke refresh tokens across all devices and prompt Google sign-in on this device
  const handleSignOutEverywhere = async () => {
    setSigningOutEverywhere(true);
    setSignOutEverywhereStatus(null);
    try {
      if (sampleMode || !firebaseUser) {
        setUserDevices((prev) => prev.filter((d) => d.isCurrent));
        setSignOutEverywhereStatus(
          'Signed out everywhere. Sign in with Google again on your devices.'
        );
        showToast('Signed out everywhere');
        return;
      }

      const res = await signOutAllDevicesApi();
      if (!res.ok) {
        setSignOutEverywhereStatus(res.message || 'Could not sign out other devices right now.');
        showToast(res.message || 'Could not sign out everywhere');
        return;
      }

      await signOutFirebase();
      setUserDevices([]);
      showToast('Signed out everywhere — sign in again with Google');
      try {
        await signInWithGoogle();
      } catch {
        // User can sign in from the landing screen if popup was dismissed
      }
    } finally {
      setSigningOutEverywhere(false);
    }
  };

  // Task 13 & 17: Compute per-chat 'Approval' tag AND owner-private AI limit ring / status preview
  // strictly on the owner's device (never stored on shared chats documents).
  const chatsWithApprovalTags = useMemo(() => {
    const approvalByChatId = new Map<string, ApprovalRequest>();
    for (const item of approvals) {
      if (!approvalByChatId.has(item.chatId)) {
        approvalByChatId.set(item.chatId, item);
      }
    }
    const myAiById = new Map<string, AIMember>();
    for (const a of ais) {
      if (a.isMine) myAiById.set(a.id, a);
    }

    const isDesktop = typeof window === 'undefined' ? true : window.innerWidth >= 768;
    const myUid = firebaseUser?.uid ?? 'me';

    // Task 22: Silent blocking hides DMs with blocked users completely (no row, no unread, no notification)
    const visibleChats = chats.filter((c) => {
      if (c.kind !== 'dm' || blockedUserIds.size === 0) return true;
      if (c.dmPartnerUid && blockedUserIds.has(c.dmPartnerUid)) return false;
      const otherHuman = c.members.find((m) => !m.isAi && m.id !== myUid && m.id !== 'me');
      if (otherHuman && blockedUserIds.has(otherHuman.id)) return false;
      return true;
    });

    return visibleChats.map((c) => {
      let next = c;
      if (
        activeTab === 'chats' &&
        selectedChatId === c.id &&
        (isDesktop || mobileChatOpen) &&
        (c.unread > 0 || c.unreadLabel)
      ) {
        next = {
          ...next,
          unread: 0,
          unreadLabel: undefined,
        };
      }
      if (c.kind === 'ai' && c.aiId) {
        const ownedAi = myAiById.get(c.aiId);
        if (ownedAi) {
          if (ownedAi.status === 'limit') {
            next = {
              ...next,
              limitRing: true,
              needsAttention: true,
              previewTone: 'warn',
              previewPrefix: undefined,
              preview: `Daily limit reached · resets ${ownedAi.resetIn || 'at 00:00'}`,
            };
          } else if (ownedAi.status === 'error') {
            next = {
              ...next,
              limitRing: false,
              needsAttention: true,
              previewTone: 'danger',
              previewPrefix: undefined,
              preview:
                ownedAi.errorReason ||
                (ownedAi.provider === 'hai'
                  ? 'Last reply failed — send a message to retry'
                  : 'Provider key rejected — replace key'),
            };
          } else {
            next = {
              ...next,
              limitRing: false,
            };
          }
        }
      }

      const pending = approvalByChatId.get(next.id);
      if (pending) {
        return {
          ...next,
          needsAttention: true,
          previewTone: 'approval' as const,
          previewPrefix: 'Approval',
          preview: pending.title || next.preview,
        };
      }
      return next;
    });
  }, [chats, approvals, ais, activeTab, selectedChatId, mobileChatOpen, blockedUserIds, firebaseUser?.uid]);

  const filteredChats = useMemo(
    () => filterChats(chatsWithApprovalTags, chatFilter, searchQuery, viewingArchived),
    [chatsWithApprovalTags, chatFilter, searchQuery, viewingArchived]
  );

  const archivedCount = useMemo(() => chats.filter((c) => c.archived).length, [chats]);

  const summary = useMemo(
    () => computeUnreadSummary(chatsWithApprovalTags, approvals),
    [chatsWithApprovalTags, approvals]
  );

  const selectedChat = useMemo<ChatThread | null>(
    () =>
      selectedChatId
        ? chatsWithApprovalTags.find((c) => c.id === selectedChatId) ?? null
        : chatsWithApprovalTags[0] ?? null,
    [chatsWithApprovalTags, selectedChatId]
  );

  // Task 18: Keep quiet-hours notification badge clock fresh (every 60s)
  useEffect(() => {
    const id = window.setInterval(() => setBadgeClockMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const badgesSuppressed = useMemo(
    () => shouldHideNotificationBadges(notificationSettings, badgeClockMs, userTz),
    [notificationSettings, badgeClockMs, userTz]
  );

  // Task 18: Visibility-aware presence heartbeat every HEARTBEAT_SECONDS (never while hidden)
  useEffect(() => {
    if (devMode || sampleMode || !firebaseUser || meStatus !== 'ready') return;

    const deviceId = localDeviceIdRef.current || getOrCreateLocalDeviceId();
    const { label } = detectDeviceLabelAndPlatform();
    let timerId: number | null = null;

    const sendHeartbeat = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      lastHeartbeatRef.current = Date.now();
      void sendPresenceHeartbeatApi({ deviceId, label });
    };

    const startLoop = () => {
      if (timerId !== null) return;
      sendHeartbeat();
      timerId = window.setInterval(sendHeartbeat, HEARTBEAT_SECONDS * 1000);
    };

    const stopLoop = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        startLoop();
      } else {
        stopLoop();
      }
    };

    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      startLoop();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [devMode, sampleMode, firebaseUser, meStatus]);

  // Task 18: Subscribe to live devices/{uid}/items for Settings > Account > Devices
  useEffect(() => {
    if (devMode || sampleMode || !firebaseUser) return;
    const currentId = localDeviceIdRef.current || getOrCreateLocalDeviceId();
    const unsub = subscribeUserDevices(firebaseUser.uid, currentId, (items) => {
      setUserDevices(items);
    });
    return () => unsub();
  }, [devMode, sampleMode, firebaseUser]);

  // Task 18: Fetch /api/presence/seen ONLY when a DM opens or chat Overview/info opens (never on a timer)
  const fetchSeenForChatMembers = React.useCallback(
    async (chat: ChatThread | null) => {
      if (!chat) return;
      const myUid = firebaseUser?.uid ?? 'me';
      const targetUids = chat.members
        .filter((m) => !m.isAi && m.id !== myUid)
        .map((m) => m.id)
        .slice(0, PRESENCE_SEEN_MAX_UIDS);

      if (targetUids.length === 0) return;

      if (sampleMode || !firebaseUser) {
        const sampleSeen: Record<string, PresenceSeenEntry> = {};
        for (const uid of targetUids) {
          if (uid === 'maya') {
            sampleSeen[uid] = { uid, status: 'online', label: 'online' };
          } else if (uid === 'daniel') {
            sampleSeen[uid] = { uid, status: 'recent', label: 'last seen recently' };
          } else if (uid === 'jonas') {
            sampleSeen[uid] = { uid, status: 'approximate', label: 'last seen 2h ago' };
          } else {
            sampleSeen[uid] = { uid, status: 'recent', label: 'last seen recently' };
          }
        }
        setPresenceSeenMap((prev) => ({ ...prev, ...sampleSeen }));
        return;
      }

      const res = await fetchPresenceSeenApi({ uids: targetUids });
      if (res.ok && res.data?.seen) {
        setPresenceSeenMap((prev) => ({ ...prev, ...res.data.seen }));
      }
    },
    [firebaseUser, sampleMode]
  );

  // Trigger presence seen ONCE when a DM opens (never on a timer)
  useEffect(() => {
    if (!selectedChat || selectedChat.kind !== 'dm') return;
    void fetchSeenForChatMembers(selectedChat);
  }, [selectedChat?.id, selectedChat?.kind, fetchSeenForChatMembers]);

  const handleOpenChatOverview = React.useCallback(
    (chatId: string) => {
      const target = chats.find((c) => c.id === chatId) ?? selectedChat;
      void fetchSeenForChatMembers(target ?? null);
    },
    [chats, selectedChat, fetchSeenForChatMembers]
  );

  // Task 18: Typing live subscription (DMs only unless TYPING_GROUPS is true)
  useEffect(() => {
    setTypingRecords([]);
    if (
      devMode ||
      sampleMode ||
      !firebaseUser ||
      !selectedChat ||
      !canShowTypingForChat(selectedChat.kind)
    ) {
      return;
    }

    const unsub = subscribeChatTyping(selectedChat.id, (records) => {
      setTypingRecords(records);
      setTypingNowMs(Date.now());
    });
    return () => unsub();
  }, [devMode, sampleMode, firebaseUser, selectedChat?.id, selectedChat?.kind]);

  // Schedule a single timeout to clear typing automatically once the 6s freshness window expires
  useEffect(() => {
    if (!selectedChat || typingRecords.length === 0) return;
    const myUid = firebaseUser?.uid ?? 'me';
    const freshOthers = typingRecords.filter(
      (r) => r.uid !== myUid && isTypingTimestampFresh(r.atMs, typingNowMs)
    );
    if (freshOthers.length === 0) return;
    const soonestExpiry = Math.min(...freshOthers.map((r) => r.atMs + TYPING_FRESH_MS));
    const delayMs = Math.max(250, soonestExpiry - Date.now() + 100);
    const id = window.setTimeout(() => setTypingNowMs(Date.now()), delayMs);
    return () => window.clearTimeout(id);
  }, [selectedChat, typingRecords, typingNowMs, firebaseUser?.uid]);

  const liveTypingText = useMemo<string | null>(() => {
    if (!selectedChat || !canShowTypingForChat(selectedChat.kind)) return null;
    const myUid = firebaseUser?.uid ?? 'me';
    const activeTypers = typingRecords
      .filter((r) => r.uid !== myUid && isTypingTimestampFresh(r.atMs, typingNowMs))
      .map((r) => selectedChat.members.find((m) => m.id === r.uid)?.name.split(' ')[0] || 'Someone');
    if (activeTypers.length === 0) return null;
    if (selectedChat.kind === 'dm') return 'typing…';
    if (activeTypers.length === 1) return `${activeTypers[0]} is typing…`;
    return `${activeTypers.slice(0, 2).join(', ')} typing…`;
  }, [selectedChat, typingRecords, typingNowMs, firebaseUser?.uid]);

  const handleComposerTyping = React.useCallback(() => {
    if (!firebaseUser || !selectedChat || !canShowTypingForChat(selectedChat.kind)) return;
    const now = Date.now();
    if (!shouldSendTypingWrite(lastTypingWriteRef.current, now)) return;
    lastTypingWriteRef.current = now;
    void writeChatTypingDirect(selectedChat.id, firebaseUser.uid).catch(() => {
      // Non-fatal typing write failure
    });
  }, [firebaseUser, selectedChat]);

  // Task 18: Lazy client tick every 3 minutes while visible, ONLY if owning an AI or administering a group with summaries.on
  const ownsAnyAi = useMemo(() => ais.some((a) => a.isMine), [ais]);
  const administersSummaryGroup = useMemo(
    () =>
      chats.some(
        (c) =>
          c.kind === 'group' &&
          (c.myRole === 'owner' || c.myRole === 'admin') &&
          Boolean(c.summariesConfig?.on)
      ),
    [chats]
  );

  useEffect(() => {
    if (devMode || sampleMode || !firebaseUser || meStatus !== 'ready') return;
    if (!shouldRunClientTick({ ownsAnyAi, administersSummaryGroup })) return;

    let timerId: number | null = null;

    const invokeTick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void triggerTickApi();
    };

    const startLoop = () => {
      if (timerId !== null) return;
      timerId = window.setInterval(invokeTick, CLIENT_TICK_INTERVAL_MS);
    };

    const stopLoop = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        startLoop();
      } else {
        stopLoop();
      }
    };

    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      startLoop();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [devMode, sampleMode, firebaseUser, meStatus, ownsAnyAi, administersSummaryGroup]);

  const activeMessages = useMemo<ChatMessage[]>(() => {
    if (!selectedChat) return [];
    const chatId = selectedChat.id;
    const hiddenSet = new Set(hiddenMessageIdsByChat[chatId] || []);
    const older = olderMessagesByChat[chatId] || [];
    const newest = messagesByChat[chatId] || [];
    const highlightedExtra = highlightedDocByChat[chatId];

    // Merge older + newest + optional highlighted single-doc fetch, deduplicated by id
    const merged: ChatMessage[] = [];
    const seenIds = new Set<string>();
    const seenClientIds = new Set<string>();

    const pushIfNew = (m: ChatMessage) => {
      if (hiddenSet.has(m.id)) return;
      if (seenIds.has(m.id)) return;
      if (m.clientId && seenClientIds.has(m.clientId)) return;
      seenIds.add(m.id);
      if (m.clientId) seenClientIds.add(m.clientId);
      merged.push(m);
    };

    if (highlightedExtra && !older.some((m) => m.id === highlightedExtra.id) && !newest.some((m) => m.id === highlightedExtra.id)) {
      pushIfNew(highlightedExtra);
    }
    for (const m of older) pushIfNew(m);
    for (const m of newest) pushIfNew(m);

    // Append queued/sending outbox messages for this chat if not yet confirmed by Firestore
    for (const item of outboxItems) {
      if (item.kind !== 'message' || item.payload.chatId !== chatId) continue;
      if (seenClientIds.has(item.clientId)) continue;
      const textPart = item.payload.request.blocks
        .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      pushIfNew({
        id: `outbox-${item.clientId}`,
        chatId,
        clientId: item.clientId,
        type: 'human',
        senderId: firebaseUser?.uid || 'me',
        senderName: 'You',
        isOwn: true,
        text: textPart || item.payload.previewText || 'Structured block',
        time: currentTimeStr(),
        createdAtMs: item.createdAtMs,
        deliveryStatus: item.status === 'sending' ? 'sending' : 'queued',
        seen: false,
      });
    }

    // Derive seen marks ONLY for DMs; groups never show per-message seen state
    const dmPartnerReadMs =
      selectedChat.kind === 'dm' ? dmPartnerLastReadByChat[chatId] ?? null : null;
    const allowDmSeen =
      selectedChat.kind === 'dm' && privacySettings.readReceipts && appearance.showSeenMarks;

    return merged.map((m) => {
      if (selectedChat.kind !== 'dm') {
        return m.seen ? { ...m, seen: false } : m;
      }
      if (!allowDmSeen) {
        return m.seen ? { ...m, seen: false } : m;
      }
      if (!sampleMode && firebaseUser) {
        const isSeen = Boolean(
          m.isOwn &&
            m.deliveryStatus !== 'sending' &&
            m.deliveryStatus !== 'queued' &&
            dmPartnerReadMs &&
            m.createdAtMs &&
            m.createdAtMs <= dmPartnerReadMs
        );
        return { ...m, seen: isSeen };
      }
      return m;
    });
  }, [
    selectedChat,
    hiddenMessageIdsByChat,
    olderMessagesByChat,
    messagesByChat,
    highlightedDocByChat,
    outboxItems,
    firebaseUser,
    dmPartnerLastReadByChat,
    privacySettings.readReceipts,
    appearance.showSeenMarks,
    sampleMode,
  ]);

  const mergedProjects = useMemo<ProjectItem[]>(() => {
    if (sampleMode || !firebaseUser) return projects;
    const chatNameById = new Map(chats.map((c) => [c.id, c.name]));
    return projects.map((p) => {
      const details = projectDetailsById[p.id];
      const resolvedChatName = p.chatId ? chatNameById.get(p.chatId) || p.chatName : 'Personal';
      return {
        ...p,
        chatName: resolvedChatName,
        tasks: details?.tasks ?? p.tasks,
        notes: details?.notes ?? p.notes,
        files: details?.files ?? p.files,
      };
    });
  }, [sampleMode, firebaseUser, projects, projectDetailsById, chats]);

  const linkedProjects = useMemo(
    () => (selectedChat ? mergedProjects.filter((p) => p.chatId === selectedChat.id) : []),
    [mergedProjects, selectedChat]
  );

  const linkedProject = linkedProjects[0];

  const handleSelectChat = (chatId: string) => {
    setSelectedChatId(chatId);
    setMobileChatOpen(true);
    setActiveTab('chats');
    maybeTouchHeartbeat();
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId ? { ...c, unread: 0, unreadLabel: undefined, lastReadAtMs: Date.now() } : c
      )
    );
    if (!sampleMode && firebaseUser) {
      void markChatReadDirect(chatId, firebaseUser.uid).catch(() => {
        // Non-blocking direct read-receipt update
      });
    }
  };

  const handleStopAi = () => {
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
    if (respondingAi) {
      showToast(`You stopped ${respondingAi.aiName} · nothing was posted`);
      setRespondingAi(null);
    }
  };

  const handleStopRun = async (chatId: string, runId: string) => {
    if (sampleMode || !firebaseUser) {
      handleStopAi();
      return;
    }
    const res = await stopChatRunApi(chatId, runId);
    if (!res.ok) {
      showToast(res.message || 'Could not stop AI run');
      return;
    }
    showToast(`You stopped ${res.data.aiName} · nothing was posted`);
  };

  const handleDraftBlocksWithAi = async (
    aiId: string,
    instruction: string
  ): Promise<
    { ok: true; blocks: ModelOutputBlock[]; aiName: string } | { ok: false; message: string }
  > => {
    if (sampleMode || !firebaseUser) {
      const targetAi = ais.find((a) => a.id === aiId);
      const aiName = targetAi?.name || 'Atlas';
      const cleaned = instruction.trim();
      const blocks: ModelOutputBlock[] = [
        {
          id: `txt_${Date.now().toString(36)}`,
          type: 'text',
          text: `Draft based on: ${cleaned}`,
        },
        {
          id: `tsk_${Date.now().toString(36)}`,
          type: 'tasks',
          title: 'Draft checklist',
          items: [
            { id: `ti_${Date.now().toString(36)}_1`, text: `Review "${cleaned.slice(0, 48)}"`, done: false, who: null },
            { id: `ti_${Date.now().toString(36)}_2`, text: 'Confirm owners and timing', done: false, who: null },
          ],
        },
      ];
      return { ok: true, blocks, aiName };
    }

    const res = await draftBlocksApi({ aiId, instruction });
    if (!res.ok) {
      return {
        ok: false,
        message: res.message || 'Could not draft blocks right now.',
      };
    }
    return {
      ok: true,
      blocks: res.data.blocks,
      aiName: res.data.aiName,
    };
  };

  const handleSendPendingDraftBlocks = async (chatId: string) => {
    const chat = chats.find((c) => c.id === chatId);
    const blocks = pendingDraftBlocksByChat[chatId] ?? [];
    if (!chat || blocks.length === 0) return;

    setPendingDraftBlocksByChat((prev) => {
      const next = { ...prev };
      delete next[chatId];
      return next;
    });

    if (!sampleMode && firebaseUser) {
      const clientId = generateClientId('draft');
      const res = await sendChatMessage(chatId, {
        clientId,
        blocks: blocks.map((b) =>
          b.type === 'text'
            ? { type: 'text', text: b.text }
            : b.type === 'table'
              ? { type: 'table', title: b.title, headers: b.headers, rows: b.rows }
              : {
                  type: 'tasks',
                  title: b.title,
                  items: b.items.map((it) => ({
                    text: it.text,
                    done: it.done,
                    who: it.who ?? null,
                  })),
                }
        ),
      });
      if (!res.ok) {
        showToast(res.message || 'Could not send drafted blocks');
        return;
      }
      const chatHasActiveAi =
        chat.kind === 'ai' ||
        Boolean(chat.hasAI) ||
        chat.members.some((m) => m.isAi && m.status === 'active');
      if (chatHasActiveAi && !res.data.duplicate) {
        void wakeChatAisApi(chatId, { messageId: res.data.message.id });
      }
      showToast('Drafted blocks sent');
      return;
    }

    const firstText = blocks.find((b) => b.type === 'text');
    const uiBlock = storedBlocksToUiBlock(blocks, firebaseUser?.uid || 'me');
    appendMessage(chat, {
      id: `draft-${Date.now()}`,
      chatId,
      type: 'human',
      senderId: firebaseUser?.uid || 'me',
      senderName: 'You',
      isOwn: true,
      text: firstText && firstText.type === 'text' ? firstText.text : undefined,
      block: uiBlock?.block,
      blockIndex: uiBlock?.blockIndex,
      time: currentTimeStr(),
      createdAtMs: Date.now(),
      deliveryStatus: 'sent',
    });
    showToast('Drafted blocks sent');
  };

  const handleLoadAiCard = async (aiId: string): Promise<AiCardResponse | null> => {
    if (!sampleMode && firebaseUser) {
      const res = await fetchAiCardApi(aiId);
      if (res.ok) return res.data;
    }
    const localAi = ais.find((a) => a.id === aiId);
    if (localAi) {
      return {
        id: localAi.id,
        name: localAi.name,
        role: localAi.role,
        model: localAi.model,
        about: localAi.about || '',
        ownerDisplayName: localAi.ownerName,
      };
    }
    return null;
  };

  const handleNoticeAction = (notice: OwnerNoticeItem) => {
    if (notice.action === 'see-plans') {
      setPendingAiSubScreen('plans');
      setActiveTab('ais');
      return;
    }
    if (notice.action === 'raise-limit' && notice.aiId) {
      const match = ais.find((a) => a.id === notice.aiId) ?? null;
      if (match) {
        setLimitModalAi(match);
        return;
      }
    }
    if (notice.action === 'fix-key' && notice.aiId) {
      const match = ais.find((a) => a.id === notice.aiId) ?? null;
      if (match) {
        setFixKeyModalAi(match);
        return;
      }
    }
    if (notice.aiId) {
      setPendingAiSettingsId(notice.aiId);
    }
    setActiveTab('ais');
  };

  const handleDismissNotice = (noticeId: string) => {
    setDismissedNoticeIds((prev) => ({ ...prev, [noticeId]: true }));
    if (!sampleMode && firebaseUser) {
      void dismissNoticeApi(noticeId);
    }
  };

  const appendMessage = (chat: ChatThread, msg: ChatMessage, previewOverride?: string) => {
    const existingList = messagesByChat[chat.id] || [];
    const nextOrder = existingList.length + 1 + (Date.now() % 1000) / 1000;

    setMessagesByChat((prev) => ({
      ...prev,
      [chat.id]: [...(prev[chat.id] || []), msg],
    }));

    setChats((prev) =>
      prev.map((c) => {
        if (c.id !== chat.id) return c;
        if (msg.type === 'limit-notice' || msg.type === 'error-notice') return c;
        return {
          ...c,
          time: msg.time,
          previewPrefix:
            msg.type === 'ai'
              ? msg.aiName
              : msg.isOwn
                ? undefined
                : c.kind === 'group'
                  ? msg.senderName.split(' ')[0]
                  : undefined,
          previewPrefixAi: msg.type === 'ai',
          preview: previewOverride || msg.text || 'Structured block',
          previewTone: 'default',
          seen: c.kind === 'dm' && Boolean(msg.isOwn),
        };
      })
    );

    if (firebaseUser) {
      void appendMessageInDb(firebaseUser.uid, chat, msg, nextOrder, previewOverride);
    }
  };

  const handleSendMessage = async (text: string) => {
    if (!selectedChat) return;
    const chat = selectedChat;
    const now = currentTimeStr();
    const clientId = generateClientId('msg');
    maybeTouchHeartbeat();

    // Task 6: Offline outbox queuing (both live and sample mode)
    if (!isOnline) {
      await outbox.enqueueMessage({
        chatId: chat.id,
        request: {
          clientId,
          blocks: [{ type: 'text', text }],
        },
        previewText: text,
      });
      showToast('Offline — message queued in outbox');
      return;
    }

    // Live Firebase/server-backed send via POST /api/chats/:id/messages
    if (!sampleMode && firebaseUser) {
      const optimisticMsg: ChatMessage = {
        id: `pending-${clientId}`,
        chatId: chat.id,
        clientId,
        type: 'human',
        senderId: firebaseUser.uid,
        senderName: 'You',
        isOwn: true,
        text,
        time: now,
        createdAtMs: Date.now(),
        deliveryStatus: 'sending',
        seen: false,
      };
      setMessagesByChat((prev) => ({
        ...prev,
        [chat.id]: [...(prev[chat.id] || []), optimisticMsg],
      }));

      const askAiIdForChat =
        chat.kind === 'ai'
          ? chat.aiId || activeAiId
          : aiEnabled && activeAiId
            ? activeAiId
            : null;
      const askPayload = askAiIdForChat
        ? {
            aiId: askAiIdForChat,
            ...(selectedPersonalityId ? { personalityId: selectedPersonalityId } : {}),
            learning: learningEnabled,
          }
        : undefined;

      const res = await sendChatMessage(chat.id, {
        clientId,
        blocks: [{ type: 'text', text }],
        ask: askPayload,
      });

      if (!res.ok) {
        // Remove pending optimistic bubble; if transient/rate-limited, queue in outbox
        setMessagesByChat((prev) => ({
          ...prev,
          [chat.id]: (prev[chat.id] || []).filter((m) => m.clientId !== clientId),
        }));
        if (
          res.code === 'rate_limited' ||
          res.code === 'chat_busy' ||
          res.code === 'offline' ||
          res.code === 'ERR_SYNC_503'
        ) {
          await outbox.enqueueMessage({
            chatId: chat.id,
            request: {
              clientId,
              blocks: [{ type: 'text', text }],
            },
            previewText: text,
          });
          showToast(res.message || 'Queued message to retry');
        } else {
          showToast(res.message || 'Could not send message');
        }
        return;
      }

      setMessagesByChat((prev) => ({
        ...prev,
        [chat.id]: (prev[chat.id] || []).map((m) =>
          m.clientId === clientId
            ? {
                ...m,
                id: res.data.message.id,
                deliveryStatus: 'sent',
                mentions: res.data.message.mentions,
              }
            : m
        ),
      }));

      // Task 14: Call POST /api/chats/:id/ai-wake ONLY when this chat has an active AI
      const chatHasActiveAi =
        chat.kind === 'ai' ||
        Boolean(chat.hasAI) ||
        chat.members.some((m) => m.isAi && m.status === 'active');

      if (chatHasActiveAi && !res.data.duplicate) {
        void wakeChatAisApi(chat.id, { messageId: res.data.message.id });
      }
      return;
    }

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      chatId: chat.id,
      clientId,
      type: 'human',
      senderId: firebaseUser?.uid || 'me',
      senderName: 'You',
      isOwn: true,
      text,
      time: now,
      createdAtMs: Date.now(),
      deliveryStatus: 'sent',
      seen: chat.kind === 'dm',
    };
    appendMessage(chat, userMsg);

    const mentionedAi = resolveMentionedAi(
      text,
      ais,
      chat.kind === 'ai' ? chat.aiId : undefined
    );
    const hasExplicitMention = text.includes('@');
    const targetAi =
      chat.kind === 'ai'
        ? ais.find((a) => a.id === chat.aiId) ?? mentionedAi
        : aiEnabled && hasExplicitMention
          ? mentionedAi
          : null;

    if (!targetAi) return;

    if (targetAi.status === 'limit') {
      appendMessage(chat, {
        id: `lim-${Date.now()}`,
        chatId: chat.id,
        type: 'limit-notice',
        senderId: targetAi.id,
        senderName: targetAi.name,
        aiId: targetAi.id,
        noticeTitle: `${targetAi.name} reached today’s limit`,
        noticeBody: `${targetAi.name} can’t reply in this chat until the limit resets in ${targetAi.resetIn || '3h 20m'} (${targetAi.resetAt || '18:00'}).`,
        ownerOnlyNote: 'Only you can see this',
        actionLabel: 'Raise limit',
        actionType: 'raise-orbit',
        time: now,
      });
      return;
    }

    if (targetAi.status === 'error' && targetAi.provider !== 'hai') {
      appendMessage(chat, {
        id: `err-${Date.now()}`,
        chatId: chat.id,
        type: 'error-notice',
        senderId: targetAi.id,
        senderName: targetAi.name,
        aiId: targetAi.id,
        noticeTitle: `${targetAi.name} couldn’t reply`,
        noticeBody:
          targetAi.errorReason ||
          'Provider rejected credentials (401). Reconnect in AIs, then retry.',
        actionLabel: 'Fix key',
        actionType: 'fix-pixel',
        time: now,
      });
      return;
    }

    if (!firebaseUser) {
      showToast(`Sign in with Google to get live Gemini replies from ${targetAi.name}`);
      return;
    }

    // Real server-side Gemini reply with AbortController for the Stop button
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setRespondingAi({ chatId: chat.id, aiName: targetAi.name });

    const history = extractVisibleHistory([...activeMessages, userMsg]);
    const projectSummary = linkedProject
      ? `${linkedProject.title} (${linkedProject.tasks.filter((t) => t.done).length}/${linkedProject.tasks.length} tasks done)`
      : undefined;

    const result = await requestAiReply(
      {
        chatId: chat.id,
        chatName: chat.name,
        aiId: targetAi.id,
        aiName: targetAi.name,
        aiRole: targetAi.role,
        ownerName: targetAi.isMine ? profile.name : targetAi.ownerName,
        personality,
        learningEnabled,
        prompt: text,
        history,
        projectSummary,
      },
      controller.signal
    );

    if (aiAbortRef.current === controller) {
      aiAbortRef.current = null;
    }
    setRespondingAi(null);

    if (!result.ok) {
      if (result.code === 'ABORTED') return;
      appendMessage(chat, {
        id: `err-${Date.now()}`,
        chatId: chat.id,
        type: 'error-notice',
        senderId: targetAi.id,
        senderName: targetAi.name,
        aiId: targetAi.id,
        noticeTitle: `${targetAi.name} couldn’t reply`,
        noticeBody: result.message,
        time: currentTimeStr(),
      });
      showToast(result.message);
      return;
    }

    const replyMsg: ChatMessage = {
      id: `ai-${Date.now()}`,
      chatId: chat.id,
      type: 'ai',
      senderId: targetAi.id,
      senderName: targetAi.name,
      aiId: targetAi.id,
      aiName: targetAi.name,
      aiOwnerName: targetAi.isMine ? 'You' : targetAi.ownerName,
      aiModel: result.data.model,
      aiPattern: targetAi.pattern,
      text: result.data.replyText,
      time: currentTimeStr(),
    };
    appendMessage(chat, replyMsg);

    await incrementAiUsageAndSpendTransaction(
      firebaseUser.uid,
      targetAi.id,
      result.data.estimatedCostEur
    );
  };

  const handleSendBlock = async (block: MessageBlock, introText?: string) => {
    if (!selectedChat) return;
    const now = currentTimeStr();

    // Live Firebase/server-backed block send via POST /api/chats/:id/messages
    if (!sampleMode && firebaseUser) {
      if (block.kind === 'files') {
        showToast('File and voice blocks are not enabled yet (media_disabled).');
        return;
      }

      const storedBlocks = uiBlockToStoredBlocks(block, introText);
      if (storedBlocks) {
        const clientId = generateClientId('blk');
        if (!isOnline) {
          await outbox.enqueueMessage({
            chatId: selectedChat.id,
            request: { clientId, blocks: storedBlocks },
            previewText: introText || (block.kind === 'image' ? 'Photo' : `Block (${block.kind})`),
          });
          showToast('Offline — block queued in outbox');
          return;
        }
        const res = await sendChatMessage(selectedChat.id, {
          clientId,
          blocks: storedBlocks,
        });
        if (!res.ok) {
          showToast(res.message || 'Could not send block');
          return;
        }
        const chatHasActiveAi =
          selectedChat.kind === 'ai' ||
          Boolean(selectedChat.hasAI) ||
          selectedChat.members.some((m) => m.isAi && m.status === 'active');
        // Task 24: Images never go to an AI in this version — skip waking AIs for image-only posts
        const isImageOnly = block.kind === 'image' && !introText?.trim();
        if (chatHasActiveAi && !res.data.duplicate && !isImageOnly) {
          void wakeChatAisApi(selectedChat.id, { messageId: res.data.message.id });
        }
        showToast(block.kind === 'image' ? 'Photo sent' : 'Block sent');
        return;
      }

      // Game blocks are reserved for their dedicated route in Task 19
      showToast('Game blocks will be enabled in an upcoming task.');
      return;
    }

    let finalBlock: MessageBlock = block;
    if (block.kind === 'decision') {
      const humanCount = Math.max(1, selectedChat.members.filter((m) => !m.isAi).length || 1);
      finalBlock = {
        ...block,
        of: humanCount,
        totalCount: humanCount,
        agreedCount: 0,
        agreeUids: [],
        decided: false,
        proposedBy: profile.firstName || profile.name || 'You',
      };
    }

    const previewMap: Record<MessageBlock['kind'], string> = {
      vote: `Vote · ${block.kind === 'vote' ? block.question : ''}`,
      tasks: 'Task list shared',
      hidden: 'Hidden text',
      decision: 'Decision proposed',
      tictactoe: 'Tic-tac-toe game',
      game: block.kind === 'game' ? block.title : 'Game started',
      table: 'Table shared',
      files: 'Files shared',
      image: 'Photo',
    };

    const msgId = `blk-${Date.now()}`;
    appendMessage(
      selectedChat,
      {
        id: msgId,
        chatId: selectedChat.id,
        type: 'human',
        senderId: firebaseUser?.uid || 'me',
        senderName: 'You',
        isOwn: true,
        text: introText,
        block: finalBlock,
        blockIndex: introText && introText.trim() ? 1 : 0,
        time: now,
        createdAtMs: Date.now(),
        deliveryStatus: 'sent',
        seen: selectedChat.kind === 'dm',
      },
      previewMap[block.kind]
    );

    // Sample-mode parity for Task 8 collectTasks rule
    if (finalBlock.kind === 'tasks' && finalBlock.items.length > 0) {
      const chatId = selectedChat.id;
      const itemsToCollect = finalBlock.items;
      setProjects((prev) =>
        prev.map((proj) => {
          if (proj.chatId !== chatId || !proj.rules?.collectTasks) return proj;
          const existingRefKeys = new Set(
            proj.tasks
              .filter((t) => t.ref)
              .map((t) => `${t.ref!.messageId}:${t.ref!.itemId}`)
          );
          const added: TaskItem[] = [];
          for (const item of itemsToCollect) {
            const refKey = `${msgId}:${item.id}`;
            if (existingRefKeys.has(refKey)) continue;
            added.push({
              id: `msg_${msgId}_${item.id}`,
              title: item.title,
              done: Boolean(item.done),
              who: item.who ?? null,
              assignee: item.assignee,
              due: item.due,
              from: msgId,
              ref: { chatId, messageId: msgId, itemId: item.id },
              meta: 'From chat',
            });
          }
          if (added.length === 0) return proj;
          const nextTasks = [...proj.tasks, ...added];
          const doneCount = nextTasks.filter((t) => t.done).length;
          return {
            ...proj,
            tasks: nextTasks,
            updatedAt: 'Just now',
            counts: {
              tasksDone: doneCount,
              tasksTotal: nextTasks.length,
              notes: proj.counts?.notes ?? proj.notes.length,
              files: proj.counts?.files ?? proj.files.length,
            },
          };
        })
      );
    }

    showToast(block.kind === 'hidden' ? 'Hidden block sent' : block.kind === 'image' ? 'Photo sent' : 'Block sent');
  };

  // Task 24: Upload a sanitized image to private storage and post an image block in the active chat
  const handleUploadAndSendImage = async (
    file: File
  ): Promise<{ ok: boolean; message?: string }> => {
    if (!selectedChat) {
      return { ok: false, message: 'Open a chat first.' };
    }
    if (sampleMode || !firebaseUser) {
      return { ok: false, message: 'Image uploads require a signed-in account with storage configured.' };
    }
    if (!mediaEnabled) {
      return { ok: false, message: 'Image uploads are not configured on this server.' };
    }
    if (!isOnline) {
      return { ok: false, message: 'You are offline. Reconnect to upload an image.' };
    }
    const uploadRes = await uploadMediaApi(file);
    if (!uploadRes.ok) {
      return { ok: false, message: uploadRes.message || 'Could not upload image.' };
    }
    const { mediaId, w, h } = uploadRes.data;
    const sendRes = await sendChatMessage(selectedChat.id, {
      clientId: generateClientId('img'),
      blocks: [{ type: 'image', t: 'image', mediaId, w, h }],
    });
    if (!sendRes.ok) {
      return { ok: false, message: sendRes.message || 'Could not send image.' };
    }
    showToast('Photo sent');
    return { ok: true };
  };

  /* Task 6 — Edit, Delete for everyone, Delete for me, and Load older messages */

  const handleEditMessage = async (messageId: string, newText: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;

    if (!sampleMode && firebaseUser) {
      const res = await editChatMessage({
        chatId,
        messageId,
        blocks: [{ type: 'text', text: newText }],
      });
      if (!res.ok) {
        showToast(res.message || 'Could not edit message');
        return;
      }
      const editedAtMs = Date.now();
      setOlderMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          m.id === messageId ? { ...m, text: newText, editedAtMs } : m
        ),
      }));
      showToast('Message edited');
      return;
    }

    const editedAtMs = Date.now();
    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((m) =>
        m.id === messageId ? { ...m, text: newText, editedAtMs } : m
      ),
    }));
    showToast('Message edited');
  };

  const handleDeleteMessageForEveryone = async (messageId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;

    if (!sampleMode && firebaseUser) {
      const res = await deleteChatMessage({ chatId, messageId });
      if (!res.ok) {
        showToast(res.message || 'Could not delete message');
        return;
      }
      const deletedAtMs = Date.now();
      setOlderMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          m.id === messageId ? { ...m, text: '', block: undefined, deletedAtMs } : m
        ),
      }));
      showToast('Message deleted for everyone');
      return;
    }

    const deletedAtMs = Date.now();
    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((m) =>
        m.id === messageId ? { ...m, text: '', block: undefined, deletedAtMs } : m
      ),
    }));
    showToast('Message deleted for everyone');
  };

  const handleDeleteMessageForMe = async (messageId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;

    setHiddenMessageIdsByChat((prev) => {
      const current = prev[chatId] || [];
      if (current.includes(messageId)) return prev;
      return { ...prev, [chatId]: [...current, messageId] };
    });

    if (!sampleMode && firebaseUser) {
      try {
        await hideMessageForMeDirect(chatId, firebaseUser.uid, messageId);
      } catch {
        showToast('Could not hide message on server');
        return;
      }
    }
    showToast('Message hidden for you');
  };

  const handleLoadOlderMessages = async () => {
    if (!selectedChat || !firebaseUser || sampleMode || loadingOlder) return;
    const chatId = selectedChat.id;
    const cursor = oldestCursorByChat[chatId];
    if (!cursor) return;

    setLoadingOlder(true);
    try {
      const page = await loadOlderLiveMessages(
        chatId,
        firebaseUser.uid,
        cursor,
        selectedChatClearedAtMs
      );
      setOlderMessagesByChat((prev) => ({
        ...prev,
        [chatId]: [...page.messages, ...(prev[chatId] || [])],
      }));
      setOldestCursorByChat((prev) => ({
        ...prev,
        [chatId]: page.oldestCursor,
      }));
      setHasOlderByChat((prev) => ({
        ...prev,
        [chatId]: page.hasMore,
      }));
    } catch {
      showToast('Could not load older messages');
    } finally {
      setLoadingOlder(false);
    }
  };

  const [localAnonVotes, setLocalAnonVotes] = useState<Record<string, string>>({});

  const applyUpdatedServerBlock = (
    chatId: string,
    messageId: string,
    updatedBlocks: import('./types').StoredBlock[],
    myUid: string
  ) => {
    const mapped = storedBlocksToUiBlock(updatedBlocks, myUid);
    if (!mapped) return;
    const patchMsg = (msg: ChatMessage) =>
      msg.id === messageId
        ? { ...msg, block: mapped.block, blockIndex: mapped.blockIndex }
        : msg;

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map(patchMsg),
    }));
    setOlderMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map(patchMsg),
    }));
  };

  const findMessageInActiveChat = (messageId: string): ChatMessage | undefined =>
    activeMessages.find((m) => m.id === messageId);

  const handleRevealHiddenById = async (hiddenId: string): Promise<string | null> => {
    if (!selectedChat) return null;
    const res = await revealHiddenBlock({
      chatId: selectedChat.id,
      hiddenId,
    });
    if (!res.ok) {
      showToast(res.message || 'Could not reveal hidden text');
      return null;
    }
    return res.data.text;
  };

  const handleVote = async (messageId: string, optionId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const targetMsg = findMessageInActiveChat(messageId);
    if (!targetMsg || targetMsg.block?.kind !== 'vote') return;
    if (targetMsg.block.closed) {
      showToast('This vote is closed');
      return;
    }

    const optionIndex = targetMsg.block.options.findIndex((o) => o.id === optionId);
    if (optionIndex === -1) return;

    if (!sampleMode && firebaseUser) {
      const blockIndex = targetMsg.blockIndex ?? (targetMsg.text ? 1 : 0);
      const res = await castVoteBlock({
        chatId,
        messageId,
        blockIndex,
        optionIndex,
      });
      if (!res.ok) {
        showToast(res.message || 'Could not record vote');
        return;
      }
      setLocalAnonVotes((prev) => ({ ...prev, [`${chatId}:${messageId}`]: optionId }));
      applyUpdatedServerBlock(chatId, messageId, res.data.message.blocks, firebaseUser.uid);
      return;
    }

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'vote') return msg;
        if (msg.block.closed) return msg;
        const prevVote = msg.block.votedOptionId;
        if (prevVote === optionId) return msg;
        const nextOptions = msg.block.options.map((opt) => {
          if (opt.id === optionId) return { ...opt, votes: opt.votes + 1 };
          if (opt.id === prevVote) return { ...opt, votes: Math.max(0, opt.votes - 1) };
          return opt;
        });
        return {
          ...msg,
          block: {
            ...msg.block,
            votedOptionId: optionId,
            options: nextOptions,
          },
        };
      }),
    }));
  };

  const handleCloseVote = async (messageId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const targetMsg = findMessageInActiveChat(messageId);
    if (!targetMsg || targetMsg.block?.kind !== 'vote') return;

    if (!sampleMode && firebaseUser) {
      const blockIndex = targetMsg.blockIndex ?? (targetMsg.text ? 1 : 0);
      const res = await closeVoteBlock({ chatId, messageId, blockIndex });
      if (!res.ok) {
        showToast(res.message || 'Could not close vote');
        return;
      }
      applyUpdatedServerBlock(chatId, messageId, res.data.message.blocks, firebaseUser.uid);
      showToast('Vote closed');
      return;
    }

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'vote') return msg;
        return {
          ...msg,
          block: { ...msg.block, closed: true, closedAtMs: Date.now() },
        };
      }),
    }));
    showToast('Vote closed');
  };

  const handleToggleTask = async (messageId: string, taskId: string, projectId?: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const targetMsg = findMessageInActiveChat(messageId);
    const currentTask =
      targetMsg?.block?.kind === 'tasks'
        ? targetMsg.block.items.find((i) => i.id === taskId)
        : undefined;
    const nextDoneState = currentTask ? !currentTask.done : true;

    if (!sampleMode && firebaseUser) {
      const blockIndex = targetMsg?.blockIndex ?? (targetMsg?.text ? 1 : 0);
      const res = await updateTaskBlock({
        chatId,
        messageId,
        blockIndex,
        itemId: taskId,
        done: nextDoneState,
      });
      if (!res.ok) {
        showToast(res.message || 'Could not update task');
        return;
      }
      applyUpdatedServerBlock(chatId, messageId, res.data.message.blocks, firebaseUser.uid);
      return;
    }

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'tasks') return msg;
        return {
          ...msg,
          block: {
            ...msg.block,
            items: msg.block.items.map((item) =>
              item.id === taskId ? { ...item, done: nextDoneState } : item
            ),
          },
        };
      }),
    }));

    // Sync matching tasks in linked projects (both explicitly referenced and collected)
    setProjects((prev) =>
      prev.map((proj) => {
        if (projectId && proj.id !== projectId && proj.chatId !== chatId) return proj;
        if (!projectId && proj.chatId !== chatId) return proj;
        let touched = false;
        const nextTasks = proj.tasks.map((t) => {
          const matchesItem =
            t.id === taskId ||
            (t.ref?.chatId === chatId &&
              t.ref?.itemId === taskId &&
              (!t.ref.messageId || t.ref.messageId === messageId));
          if (!matchesItem) return t;
          touched = true;
          return {
            ...t,
            done: nextDoneState,
          };
        });
        if (!touched) return proj;
        const doneCount = nextTasks.filter((t) => t.done).length;
        return {
          ...proj,
          tasks: nextTasks,
          updatedAt: 'Just now',
          counts: {
            tasksDone: doneCount,
            tasksTotal: nextTasks.length,
            notes: proj.counts?.notes ?? proj.notes.length,
            files: proj.counts?.files ?? proj.files.length,
          },
        };
      })
    );
  };

  const handleAssignTask = async (messageId: string, taskId: string, who: string | null) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const targetMsg = findMessageInActiveChat(messageId);

    if (!sampleMode && firebaseUser) {
      const blockIndex = targetMsg?.blockIndex ?? (targetMsg?.text ? 1 : 0);
      const res = await updateTaskBlock({
        chatId,
        messageId,
        blockIndex,
        itemId: taskId,
        who,
      });
      if (!res.ok) {
        showToast(res.message || 'Could not assign task');
        return;
      }
      applyUpdatedServerBlock(chatId, messageId, res.data.message.blocks, firebaseUser.uid);
      return;
    }

    const assigneeName = who
      ? selectedChat.members.find((m) => m.id === who)?.name.replace(/\s*\(You\)$/, '') ?? who
      : undefined;

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'tasks') return msg;
        return {
          ...msg,
          block: {
            ...msg.block,
            items: msg.block.items.map((item) =>
              item.id === taskId
                ? { ...item, who, assignee: assigneeName }
                : item
            ),
          },
        };
      }),
    }));

    setProjects((prev) =>
      prev.map((proj) => {
        if (proj.chatId !== chatId) return proj;
        let touched = false;
        const nextTasks = proj.tasks.map((t) => {
          if (
            t.id !== taskId &&
            !(t.ref?.chatId === chatId && t.ref?.itemId === taskId)
          ) {
            return t;
          }
          touched = true;
          return { ...t, who, assignee: assigneeName };
        });
        if (!touched) return proj;
        return { ...proj, tasks: nextTasks, updatedAt: 'Just now' };
      })
    );
  };

  const handleAgreeDecision = async (messageId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const targetMsg = findMessageInActiveChat(messageId);
    if (!targetMsg || targetMsg.block?.kind !== 'decision') return;

    if (!sampleMode && firebaseUser) {
      const blockIndex = targetMsg.blockIndex ?? (targetMsg.text ? 1 : 0);
      const res = await agreeDecisionBlock({ chatId, messageId, blockIndex });
      if (!res.ok) {
        showToast(res.message || 'Could not record agreement');
        return;
      }
      applyUpdatedServerBlock(chatId, messageId, res.data.message.blocks, firebaseUser.uid);
      showToast(res.data.noteAdded ? 'Decision reached and saved to project notes' : 'Agreement recorded');
      return;
    }

    const myUid = firebaseUser?.uid ?? 'me';
    const existingUids = targetMsg.block.agreeUids ?? [];
    if (existingUids.includes(myUid)) {
      showToast('Already agreed');
      return;
    }
    const nextUids = [...existingUids, myUid];
    const totalNeeded = Math.max(1, targetMsg.block.of ?? targetMsg.block.totalCount ?? 1);
    const nextAgreedCount = Math.max(targetMsg.block.agreedCount + 1, nextUids.length);
    const wasDecided = Boolean(targetMsg.block.decided);
    const decided = nextAgreedCount >= totalNeeded;
    const statement = targetMsg.block.statement;

    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'decision') return msg;
        return {
          ...msg,
          block: {
            ...msg.block,
            agreeUids: nextUids,
            agreedCount: nextAgreedCount,
            decided,
            decidedAtMs: decided ? Date.now() : null,
          },
        };
      }),
    }));

    // Sample-mode parity for Task 8 decisionsToNotes rule
    let savedToNotes = false;
    if (!wasDecided && decided) {
      const decisionNoteId = `dec_${messageId}`;
      setProjects((prev) =>
        prev.map((proj) => {
          if (proj.chatId !== chatId || !proj.rules?.decisionsToNotes) return proj;
          if (proj.notes.some((n) => n.id === decisionNoteId)) return proj;
          savedToNotes = true;
          const nextNotes: ProjectNote[] = [
            {
              id: decisionNoteId,
              title: 'Decision reached',
              body: statement,
              by: myUid,
              ai: false,
              author: profile.firstName || profile.name || 'You',
              updatedAt: 'Just now',
            },
            ...proj.notes,
          ];
          return {
            ...proj,
            notes: nextNotes,
            updatedAt: 'Just now',
            counts: {
              tasksDone: proj.counts?.tasksDone ?? proj.tasks.filter((t) => t.done).length,
              tasksTotal: proj.counts?.tasksTotal ?? proj.tasks.length,
              notes: nextNotes.length,
              files: proj.counts?.files ?? proj.files.length,
            },
          };
        })
      );
    }

    showToast(
      savedToNotes ? 'Decision reached and saved to project notes' : 'Agreement recorded'
    );
  };

  /* Task 8 — Projects (Create, Update, Tasks, Notes) */

  const resolveMemberLabel = (chatId: string | null, uid: string | null | undefined): string | undefined => {
    if (!uid) return undefined;
    if (uid === (firebaseUser?.uid ?? 'me') || uid === 'me') {
      return profile.firstName || profile.name || 'You';
    }
    if (chatId) {
      const chat = chats.find((c) => c.id === chatId);
      const member = chat?.members.find((m) => m.id === uid);
      if (member) return member.name.replace(/\s*\(You\)$/, '');
    }
    return uid;
  };

  const handleToggleProjectTask = async (projectId: string, taskId: string) => {
    const targetProject = mergedProjects.find((p) => p.id === projectId);
    const targetTask = targetProject?.tasks.find((t) => t.id === taskId);
    const nextDone = targetTask ? !targetTask.done : true;

    if (!sampleMode && firebaseUser) {
      const res = await updateProjectTaskApi(projectId, { taskId, done: nextDone });
      if (!res.ok) {
        showToast(res.message || 'Could not update project task');
      }
      return;
    }

    const syncChatId = targetTask?.ref?.chatId ?? targetProject?.chatId ?? null;
    const syncMessageId = targetTask?.ref?.messageId ?? null;
    const syncItemId = targetTask?.ref?.itemId ?? taskId;

    setProjects((prev) =>
      prev.map((proj) => {
        if (proj.id !== projectId) return proj;
        const nextTasks = proj.tasks.map((t) =>
          t.id === taskId ? { ...t, done: nextDone } : t
        );
        const doneCount = nextTasks.filter((t) => t.done).length;
        return {
          ...proj,
          tasks: nextTasks,
          updatedAt: 'Just now',
          counts: {
            tasksDone: doneCount,
            tasksTotal: nextTasks.length,
            notes: proj.counts?.notes ?? proj.notes.length,
            files: proj.counts?.files ?? proj.files.length,
          },
        };
      })
    );

    if (syncChatId) {
      setMessagesByChat((prev) => ({
        ...prev,
        [syncChatId]: (prev[syncChatId] || []).map((msg) => {
          if (msg.block?.kind !== 'tasks') return msg;
          if (syncMessageId && msg.id !== syncMessageId) return msg;
          const hasMatch = msg.block.items.some((item) => item.id === syncItemId);
          if (!hasMatch) return msg;
          return {
            ...msg,
            block: {
              ...msg.block,
              items: msg.block.items.map((item) =>
                item.id === syncItemId ? { ...item, done: nextDone } : item
              ),
            },
          };
        }),
      }));
    }
  };

  const handleUpdateProjectTask = async (
    projectId: string,
    payload: { taskId: string; done?: boolean; who?: string | null; due?: string | null }
  ) => {
    const targetProject = mergedProjects.find((p) => p.id === projectId);
    const targetTask = targetProject?.tasks.find((t) => t.id === payload.taskId);

    if (!sampleMode && firebaseUser) {
      const res = await updateProjectTaskApi(projectId, payload);
      if (!res.ok) {
        showToast(res.message || 'Could not update task');
      }
      return;
    }

    const resolvedAssignee =
      payload.who !== undefined
        ? resolveMemberLabel(targetProject?.chatId ?? null, payload.who)
        : undefined;

    setProjects((prev) =>
      prev.map((proj) => {
        if (proj.id !== projectId) return proj;
        const nextTasks = proj.tasks.map((t) => {
          if (t.id !== payload.taskId) return t;
          return {
            ...t,
            ...(payload.done !== undefined ? { done: payload.done } : {}),
            ...(payload.who !== undefined
              ? { who: payload.who, assignee: resolvedAssignee }
              : {}),
            ...(payload.due !== undefined ? { due: payload.due ?? undefined } : {}),
          };
        });
        const doneCount = nextTasks.filter((t) => t.done).length;
        return {
          ...proj,
          tasks: nextTasks,
          updatedAt: 'Just now',
          counts: {
            tasksDone: doneCount,
            tasksTotal: nextTasks.length,
            notes: proj.counts?.notes ?? proj.notes.length,
            files: proj.counts?.files ?? proj.files.length,
          },
        };
      })
    );

    const syncChatId = targetTask?.ref?.chatId ?? targetProject?.chatId ?? null;
    const syncMessageId = targetTask?.ref?.messageId ?? null;
    const syncItemId = targetTask?.ref?.itemId ?? payload.taskId;
    if (syncChatId && (payload.done !== undefined || payload.who !== undefined)) {
      setMessagesByChat((prev) => ({
        ...prev,
        [syncChatId]: (prev[syncChatId] || []).map((msg) => {
          if (msg.block?.kind !== 'tasks') return msg;
          if (syncMessageId && msg.id !== syncMessageId) return msg;
          const hasMatch = msg.block.items.some((item) => item.id === syncItemId);
          if (!hasMatch) return msg;
          return {
            ...msg,
            block: {
              ...msg.block,
              items: msg.block.items.map((item) =>
                item.id === syncItemId
                  ? {
                      ...item,
                      ...(payload.done !== undefined ? { done: payload.done } : {}),
                      ...(payload.who !== undefined
                        ? { who: payload.who, assignee: resolvedAssignee }
                        : {}),
                    }
                  : item
              ),
            },
          };
        }),
      }));
    }
  };

  const handleAddProjectTask = async (
    projectId: string,
    payload: { text: string; who?: string | null; due?: string | null }
  ) => {
    const trimmed = payload.text.trim();
    if (!trimmed) return;

    if (!sampleMode && firebaseUser) {
      const res = await addProjectTaskApi(projectId, {
        text: trimmed,
        who: payload.who ?? null,
        due: payload.due ?? null,
      });
      if (!res.ok) {
        showToast(res.message || 'Could not add task');
        return;
      }
      showToast('Task added');
      return;
    }

    const targetProject = mergedProjects.find((p) => p.id === projectId);
    const assignee = resolveMemberLabel(targetProject?.chatId ?? null, payload.who);

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextTasks: TaskItem[] = [
          ...p.tasks,
          {
            id: `pt-${Date.now()}`,
            title: trimmed,
            done: false,
            who: payload.who ?? null,
            assignee,
            due: payload.due?.trim() || undefined,
            from: null,
            ref: null,
          },
        ];
        const doneCount = nextTasks.filter((t) => t.done).length;
        return {
          ...p,
          tasks: nextTasks,
          updatedAt: 'Just now',
          counts: {
            tasksDone: doneCount,
            tasksTotal: nextTasks.length,
            notes: p.counts?.notes ?? p.notes.length,
            files: p.counts?.files ?? p.files.length,
          },
        };
      })
    );
    showToast('Task added');
  };

  const handleDeleteProjectTask = async (projectId: string, taskId: string) => {
    if (!sampleMode && firebaseUser) {
      const res = await deleteProjectTaskApi(projectId, { taskId });
      if (!res.ok) {
        showToast(res.message || 'Could not delete task');
        return;
      }
      showToast('Task deleted');
      return;
    }

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextTasks = p.tasks.filter((t) => t.id !== taskId);
        const doneCount = nextTasks.filter((t) => t.done).length;
        return {
          ...p,
          tasks: nextTasks,
          updatedAt: 'Just now',
          counts: {
            tasksDone: doneCount,
            tasksTotal: nextTasks.length,
            notes: p.counts?.notes ?? p.notes.length,
            files: p.counts?.files ?? p.files.length,
          },
        };
      })
    );
    showToast('Task deleted');
  };

  const handleAddProjectNote = async (
    projectId: string,
    payload: { title: string; body: string }
  ) => {
    const title = payload.title.trim();
    const body = payload.body.trim();
    if (!title || !body) return;

    if (!sampleMode && firebaseUser) {
      const res = await mutateProjectNoteApi(projectId, { action: 'add', title, body });
      if (!res.ok) {
        showToast(res.message || 'Could not add note');
        return;
      }
      showToast('Note added');
      return;
    }

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextNotes: ProjectNote[] = [
          {
            id: `pn-${Date.now()}`,
            title,
            body,
            by: firebaseUser?.uid ?? 'me',
            ai: false,
            author: profile.firstName || profile.name || 'You',
            updatedAt: 'Just now',
          },
          ...p.notes,
        ];
        return {
          ...p,
          notes: nextNotes,
          updatedAt: 'Just now',
          counts: {
            tasksDone: p.counts?.tasksDone ?? p.tasks.filter((t) => t.done).length,
            tasksTotal: p.counts?.tasksTotal ?? p.tasks.length,
            notes: nextNotes.length,
            files: p.counts?.files ?? p.files.length,
          },
        };
      })
    );
    showToast('Note added');
  };

  const handleEditProjectNote = async (
    projectId: string,
    payload: { noteId: string; title: string; body: string }
  ) => {
    const title = payload.title.trim();
    const body = payload.body.trim();
    if (!title || !body) return;

    if (!sampleMode && firebaseUser) {
      const res = await mutateProjectNoteApi(projectId, {
        action: 'edit',
        noteId: payload.noteId,
        title,
        body,
      });
      if (!res.ok) {
        showToast(res.message || 'Could not update note');
        return;
      }
      showToast('Note updated');
      return;
    }

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        return {
          ...p,
          notes: p.notes.map((n) =>
            n.id === payload.noteId
              ? { ...n, title, body, updatedAt: 'Just now' }
              : n
          ),
          updatedAt: 'Just now',
        };
      })
    );
    showToast('Note updated');
  };

  const handleDeleteProjectNote = async (projectId: string, noteId: string) => {
    if (!sampleMode && firebaseUser) {
      const res = await mutateProjectNoteApi(projectId, { action: 'delete', noteId });
      if (!res.ok) {
        showToast(res.message || 'Could not delete note');
        return;
      }
      showToast('Note deleted');
      return;
    }

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const nextNotes = p.notes.filter((n) => n.id !== noteId);
        return {
          ...p,
          notes: nextNotes,
          updatedAt: 'Just now',
          counts: {
            tasksDone: p.counts?.tasksDone ?? p.tasks.filter((t) => t.done).length,
            tasksTotal: p.counts?.tasksTotal ?? p.tasks.length,
            notes: nextNotes.length,
            files: p.counts?.files ?? p.files.length,
          },
        };
      })
    );
    showToast('Note deleted');
  };

  const handleUpdateProject = async (
    projectId: string,
    patch: {
      name?: string;
      due?: string | null;
      rules?: { collectTasks: boolean; decisionsToNotes: boolean; saveFiles: boolean };
    }
  ) => {
    if (!sampleMode && firebaseUser) {
      const res = await updateProjectApi(projectId, patch);
      if (!res.ok) {
        showToast(res.message || 'Could not update project');
        return;
      }
      showToast('Project updated');
      return;
    }

    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        return {
          ...p,
          ...(patch.name !== undefined ? { title: patch.name.trim() } : {}),
          ...(patch.due !== undefined ? { dueDate: patch.due ?? undefined } : {}),
          ...(patch.rules !== undefined ? { rules: patch.rules } : {}),
          updatedAt: 'Just now',
        };
      })
    );
    showToast('Project updated');
  };

  const handlePlayTicTacToe = async (messageId: string, cellIndex: number) => {
    const targetMsg = activeMessages.find((m) => m.id === messageId);
    if (!targetMsg || targetMsg.block?.kind !== 'tictactoe') return;
    if (targetMsg.block.cells[cellIndex] !== null) return;

    if (firebaseUser) {
      const validated = await requestValidatedTicTacToeMove({
        cells: targetMsg.block.cells,
        cellIndex,
      });
      if (!validated.ok) {
        showToast(validated.message);
        return;
      }
      await playTicTacToeTransaction(firebaseUser.uid, selectedChat!.id, messageId, cellIndex);
      return;
    }

    if (!selectedChat) return;
    const chatId = selectedChat.id;
    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'tictactoe') return msg;
        if (msg.block.cells[cellIndex]) return msg;
        const evalBefore = evaluateTicTacToe(msg.block.cells);
        if (evalBefore.winner || evalBefore.isDraw) return msg;
        const nextCells = [...msg.block.cells];
        nextCells[cellIndex] = evalBefore.nextTurn;
        const evalAfter = evaluateTicTacToe(nextCells);
        return {
          ...msg,
          block: {
            ...msg.block,
            cells: nextCells,
            turn: evalAfter.nextTurn,
          },
        };
      }),
    }));
  };

  const handleResetTicTacToe = (messageId: string) => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] || []).map((msg) => {
        if (msg.id !== messageId || msg.block?.kind !== 'tictactoe') return msg;
        return {
          ...msg,
          block: {
            ...msg.block,
            cells: Array(9).fill(null),
            turn: 'X',
          },
        };
      }),
    }));
    if (firebaseUser) {
      void resetTicTacToeInDb(firebaseUser.uid, chatId, messageId);
    }
  };

  // Task 19: Start a server-refereed game (Tic-tac-toe or Rock Paper Scissors)
  const handleStartGame = async (payload: {
    type: GameType;
    opponentUid: string;
    title?: string;
  }): Promise<{ ok: boolean; message?: string }> => {
    if (!selectedChat || !firebaseUser || sampleMode || devMode) {
      return { ok: false, message: 'Sign in to start a live game.' };
    }
    const chatId = selectedChat.id;
    const res = await createChatGameApi(chatId, payload);
    if (!res.ok) {
      if (res.code === 'games_busy') {
        return {
          ok: false,
          message: res.message || 'This chat already has the maximum number of active games.',
        };
      }
      return { ok: false, message: res.message || 'Could not start game.' };
    }
    setLiveGamesByChat((prev) => ({
      ...prev,
      [chatId]: {
        ...(prev[chatId] ?? {}),
        [res.data.game.id]: res.data.game,
      },
    }));
    showToast(`Started ${res.data.game.title}`);
    return { ok: true };
  };

  // Task 19: Submit a server-refereed move with optimistic version check
  const handlePlayGameMove = async (
    gameId: string,
    move: Record<string, unknown>,
    version: number
  ) => {
    if (!selectedChat || !firebaseUser || sampleMode || devMode) return;
    const chatId = selectedChat.id;
    setBusyGameId(gameId);
    try {
      const res = await submitGameMoveApi(chatId, gameId, { move, version });
      if (!res.ok) {
        if (res.code === 'stale') {
          const refreshed = (res.data as { game?: LiveChatGame } | undefined)?.game;
          if (refreshed) {
            setLiveGamesByChat((prev) => ({
              ...prev,
              [chatId]: {
                ...(prev[chatId] ?? {}),
                [refreshed.id]: refreshed,
              },
            }));
          }
          showToast('Game updated — try your move again');
          return;
        }
        showToast(res.message || 'Move could not be played');
        return;
      }
      setLiveGamesByChat((prev) => ({
        ...prev,
        [chatId]: {
          ...(prev[chatId] ?? {}),
          [res.data.game.id]: res.data.game,
        },
      }));
    } finally {
      setBusyGameId((cur) => (cur === gameId ? null : cur));
    }
  };

  const refreshChatMembersList = async (chatId: string) => {
    if (!firebaseUser || sampleMode || devMode) return;
    try {
      const refreshed = await fetchLiveChatMembers(chatId, firebaseUser.uid);
      setChats((prev) =>
        prev.map((c) => (c.id === chatId ? { ...c, members: refreshed } : c))
      );
    } catch {
      // Non-fatal refresh error
    }
  };

  const handleAddAiToChat = async (chatId: string, aiId: string) => {
    setChooseAiError(null);
    const targetChat = chats.find((c) => c.id === chatId);
    const targetAi = ais.find((a) => a.id === aiId);
    if (!targetChat || !targetAi) return;

    if (!sampleMode && !devMode && firebaseUser) {
      setChooseAiBusy(true);
      const res = await addChatAiApi(chatId, { aiId });
      setChooseAiBusy(false);
      if (!res.ok) {
        setChooseAiError(res.message);
        return;
      }
      await refreshChatMembersList(chatId);
      setChooseAiOpen(false);
      setChooseAiChatId(null);
      if (res.data.status === 'active') {
        showToast(`${res.data.aiName} joined ${targetChat.name}`);
      } else {
        const pendingCount = res.data.pendingUids.length;
        showToast(
          `Asked ${pendingCount} ${pendingCount === 1 ? 'member' : 'members'} to allow ${res.data.aiName}`
        );
      }
      return;
    }

    // Sample/offline preview mode
    const existingAi = targetChat.members.find(
      (m) =>
        m.isAi &&
        m.status !== 'declined' &&
        m.status !== 'removed' &&
        (m.id === aiId || m.name.trim().toLowerCase() === targetAi.name.trim().toLowerCase())
    );
    if (existingAi) {
      setChooseAiError(`An AI named "${targetAi.name}" is already in this chat.`);
      return;
    }

    const myUid = firebaseUser?.uid ?? 'me';
    const humans = targetChat.members.filter((m) => !m.isAi);
    const consents: Record<string, 'pending' | 'yes' | 'no'> = {};
    for (const h of humans) {
      consents[h.id] = h.id === myUid ? 'yes' : 'pending';
    }
    const pendingHumans = humans.filter((h) => consents[h.id] === 'pending');
    const isActive = pendingHumans.length === 0;
    const nowMs = Date.now();
    const newAiMember: import('./types/hai').ChatMember = {
      id: targetAi.id,
      name: targetAi.name,
      role: targetAi.role || targetAi.model,
      isAi: true,
      ownerName: profile.name,
      ownerId: myUid,
      model: targetAi.model,
      pattern: targetAi.pattern,
      status: isActive ? 'active' : 'pending',
      consents,
      activeSinceMs: isActive ? nowMs : null,
    };

    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              hasAI: c.hasAI || isActive,
              hasPendingAI: !isActive || c.hasPendingAI,
              members: [...c.members, newAiMember],
            }
          : c
      )
    );
    appendMessage(targetChat, {
      id: `sys-add-ai-${nowMs}`,
      chatId,
      type: 'system',
      senderId: 'system',
      senderName: 'System',
      text: isActive
        ? `${profile.name} added ${targetAi.name} · ${targetAi.name} is joining`
        : `${profile.name} added ${targetAi.name} · waiting for ${pendingHumans.length} more ${
            pendingHumans.length === 1 ? 'member' : 'members'
          } to agree`,
      time: currentTimeStr(),
    });
    setChooseAiOpen(false);
    setChooseAiChatId(null);
    showToast(
      isActive
        ? `${targetAi.name} joined ${targetChat.name}`
        : `Consent request sent for ${targetAi.name}`
    );
  };

  const handleAnswerAiConsent = async (
    chatId: string,
    aiId: string,
    answer: 'yes' | 'no'
  ) => {
    const targetChat = chats.find((c) => c.id === chatId) || selectedChat;
    const aiMember = targetChat?.members.find((m) => m.id === aiId);
    const aiName = aiMember?.name || 'AI';

    if (!sampleMode && !devMode && firebaseUser) {
      setConsentBusy(true);
      const res = await answerChatAiConsentApi(chatId, aiId, { answer });
      setConsentBusy(false);
      if (!res.ok) {
        showToast(res.message);
        await refreshChatMembersList(chatId);
        return;
      }
      setApprovals((prev) =>
        prev.filter((a) => !(a.kind === 'consent' && a.chatId === chatId && a.aiId === aiId))
      );
      await refreshChatMembersList(chatId);
      if (answer === 'no') {
        showToast(`${res.data.aiName} won’t join ${targetChat?.name || 'the chat'}`);
      } else if (res.data.status === 'active') {
        showToast(`Everyone agreed · ${res.data.aiName} is joining`);
      } else {
        showToast(`You agreed to ${res.data.aiName}`);
      }
      return;
    }

    // Sample/offline mode
    const myUid = firebaseUser?.uid ?? 'me';
    const now = currentTimeStr();
    const nowMs = Date.now();
    setApprovals((prev) =>
      prev.filter((a) => !(a.kind === 'consent' && a.chatId === chatId && a.aiId === aiId))
    );
    if (!targetChat) return;

    if (answer === 'yes') {
      const nextMembers = targetChat.members.map((m) =>
        m.id === aiId
          ? {
              ...m,
              status: 'active' as const,
              activeSinceMs: m.activeSinceMs ?? nowMs,
              consents: { ...(m.consents || {}), [myUid]: 'yes' as const },
            }
          : m
      );
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? { ...c, hasAI: true, needsAttention: false, members: nextMembers }
            : c
        )
      );
      appendMessage(targetChat, {
        id: `sys-consent-yes-${nowMs}`,
        chatId,
        type: 'system',
        senderId: 'system',
        senderName: 'System',
        text: `Everyone agreed · ${aiName} is joining`,
        time: now,
      });
      showToast(`${aiName} allowed into ${targetChat.name}`);
    } else {
      const nextMembers = targetChat.members.filter((m) => m.id !== aiId);
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                hasAI: nextMembers.some((m) => m.isAi && m.status === 'active'),
                needsAttention: false,
                members: nextMembers,
              }
            : c
        )
      );
      appendMessage(targetChat, {
        id: `sys-consent-no-${nowMs}`,
        chatId,
        type: 'system',
        senderId: 'system',
        senderName: 'System',
        text: `${aiName} won’t join`,
        time: now,
      });
      showToast(`${aiName} won’t join ${targetChat.name}`);
    }
  };

  const handleWithdrawAiConsent = async (chatId: string, aiId: string) => {
    const targetChat = chats.find((c) => c.id === chatId);
    const aiMember = targetChat?.members.find((m) => m.id === aiId);
    const aiName = aiMember?.name || 'AI';

    if (!sampleMode && !devMode && firebaseUser) {
      const res = await withdrawChatAiConsentApi(chatId, aiId);
      if (!res.ok) {
        showToast(res.message);
        return;
      }
      await refreshChatMembersList(chatId);
      showToast(`${res.data.aiName} will no longer read or answer your messages`);
      return;
    }

    const myUid = firebaseUser?.uid ?? 'me';
    if (!targetChat) return;
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              members: c.members.map((m) =>
                m.id === aiId
                  ? { ...m, consents: { ...(m.consents || {}), [myUid]: 'no' as const } }
                  : m
              ),
            }
          : c
      )
    );
    appendMessage(targetChat, {
      id: `sys-withdraw-${Date.now()}`,
      chatId,
      type: 'system',
      senderId: 'system',
      senderName: 'System',
      text: `${profile.name} withdrew consent for ${aiName} · ${aiName} will no longer read or answer their messages`,
      time: currentTimeStr(),
    });
    showToast(`${aiName} will no longer read or answer your messages`);
  };

  const handleRemoveAiFromChat = async (chatId: string, aiId: string) => {
    const targetChat = chats.find((c) => c.id === chatId);
    const aiMember = targetChat?.members.find((m) => m.id === aiId);
    const aiName = aiMember?.name || 'AI';

    if (!sampleMode && !devMode && firebaseUser) {
      const res = await removeChatAiApi(chatId, aiId);
      if (!res.ok) {
        showToast(res.message);
        return;
      }
      setApprovals((prev) =>
        prev.filter((a) => !(a.kind === 'consent' && a.chatId === chatId && a.aiId === aiId))
      );
      await refreshChatMembersList(chatId);
      showToast(`${res.data.aiName} removed from ${targetChat?.name || 'chat'}`);
      return;
    }

    if (!targetChat) return;
    const nextMembers = targetChat.members.filter((m) => m.id !== aiId);
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              hasAI: nextMembers.some((m) => m.isAi && m.status === 'active'),
              members: nextMembers,
            }
          : c
      )
    );
    appendMessage(targetChat, {
      id: `sys-remove-ai-${Date.now()}`,
      chatId,
      type: 'system',
      senderId: 'system',
      senderName: 'System',
      text: `${profile.name} removed ${aiName} from the chat`,
      time: currentTimeStr(),
    });
    showToast(`${aiName} removed`);
  };

  const handleOpenConsentForAi = (
    chatId: string,
    aiMember: import('./types/hai').ChatMember
  ) => {
    const chat = chats.find((c) => c.id === chatId);
    const humanCount = chat ? chat.members.filter((m) => !m.isAi).length : 4;
    const consents = aiMember.consents || {};
    const agreedCount = Object.values(consents).filter((v) => v === 'yes').length;
    setConsentTarget({
      chatId,
      chatName: chat?.name || 'Chat',
      aiId: aiMember.id,
      aiName: aiMember.name,
      aiRole: aiMember.role,
      aiModel: aiMember.model,
      requesterName: aiMember.ownerName || 'Member',
      agreedCount: agreedCount || Math.max(humanCount - 1, 1),
      totalMembers: Math.max(humanCount, 1),
      isDm: chat?.kind === 'dm',
    });
    setConsentOpen(true);
  };

  const handleApproveRequest = async (reqId: string, always = false) => {
    const req = approvals.find((a) => a.id === reqId);
    if (!req) return;

    const decision: 'approve' | 'always' = always && req.kind === 'reply' ? 'always' : 'approve';

    setApprovals((prev) => prev.filter((a) => a.id !== reqId));

    if (!isOnline) {
      await outbox.enqueueApproval({ approvalId: req.id, decision });
      showToast(
        req.kind === 'consent'
          ? 'Offline — consent approval queued'
          : 'Offline — approval decision queued'
      );
      return;
    }

    if (!sampleMode && firebaseUser) {
      const res = await decideApprovalApi({ id: req.id, decision });
      if (!res.ok) {
        // Restore pending item if the decision could not be applied
        setApprovals((prev) => (prev.some((a) => a.id === req.id) ? prev : [req, ...prev]));
        showToast(res.message || 'Could not record approval decision');
        return;
      }

      // Refresh chat members so approvedUids or consent status updates immediately
      if (selectedChatId === req.chatId) {
        const refreshedMembers = await fetchLiveChatMembers(req.chatId, firebaseUser.uid);
        if (refreshedMembers.length > 0) {
          setChats((prev) =>
            prev.map((c) => (c.id === req.chatId ? { ...c, members: refreshedMembers } : c))
          );
        }
      }

      if (res.data.kind === 'reply') {
        if (!res.data.replyScheduled) {
          showToast(
            decision === 'always'
              ? `Always approved ${req.requesterName} — reply skipped (owner inactive or limit reached)`
              : `Approved — reply skipped (owner inactive or limit reached)`
          );
        } else {
          showToast(
            decision === 'always'
              ? `Always approving ${req.requesterName} for ${req.aiName} in ${req.chatName}`
              : `Approved ${req.aiName} in ${req.chatName}`
          );
        }
      } else {
        showToast(`Allowed ${req.aiName} in ${req.chatName}`);
      }
      return;
    }

    // Sample mode local preview (no model call)
    if (req.kind === 'consent') {
      await handleAnswerAiConsent(req.chatId, req.aiId, 'yes');
      return;
    }

    setChats((prev) =>
      prev.map((c) => (c.id === req.chatId ? { ...c, needsAttention: false } : c))
    );
    showToast(
      always
        ? `Always approving ${req.aiName} in ${req.chatName}`
        : `Approved ${req.aiName} in ${req.chatName}`
    );
  };

  const handleDismissRequest = (reqId: string) => {
    const req = approvals.find((a) => a.id === reqId);
    if (!req) return;

    setApprovals((prev) => prev.filter((a) => a.id !== reqId));

    if (!isOnline) {
      void outbox.enqueueApproval({ approvalId: req.id, decision: 'dismiss' });
      showToast(
        req.kind === 'consent'
          ? 'Offline — consent dismissal queued'
          : 'Offline — dismissal queued'
      );
      return;
    }

    if (!sampleMode && firebaseUser) {
      void decideApprovalApi({ id: req.id, decision: 'dismiss' }).then((res) => {
        if (!res.ok) {
          setApprovals((prev) => (prev.some((a) => a.id === req.id) ? prev : [req, ...prev]));
          showToast(res.message || 'Could not dismiss approval');
          return;
        }
        showToast(req.kind === 'consent' ? `Declined ${req.aiName}` : 'Request dismissed');
      });
      return;
    }

    if (req.kind === 'consent') {
      void handleAnswerAiConsent(req.chatId, req.aiId, 'no');
      return;
    }

    setChats((prev) =>
      prev.map((c) => (c.id === req.chatId ? { ...c, needsAttention: false } : c))
    );
    showToast('Request dismissed');
  };

  const handleUpdateChatAiSettings = async (
    chatId: string,
    aiId: string,
    patch: import('./types').UpdateChatAiSettingsRequest
  ): Promise<{ ok: boolean; code?: string; message?: string }> => {
    if (!sampleMode && firebaseUser) {
      const res = await updateChatAiSettingsApi(chatId, aiId, patch);
      if (!res.ok) {
        return { ok: false, code: res.code, message: res.message };
      }
      setChats((prev) =>
        prev.map((c) =>
          c.id !== chatId
            ? c
            : {
                ...c,
                members: c.members.map((m) =>
                  m.id === aiId
                    ? {
                        ...m,
                        triggerMode: res.data.triggerMode,
                        keywords: res.data.keywords,
                        schedule: res.data.schedule,
                        approvalPolicy: res.data.approvalPolicy,
                      }
                    : m
                ),
              }
        )
      );
      showToast('Updated AI triggers and approval policy');
      return { ok: true };
    }

    // Sample mode local update with same needs_bot_mode enforcement
    const targetChat = chats.find((c) => c.id === chatId);
    const targetAi = targetChat?.members.find((m) => m.id === aiId && m.isAi);
    if (patch.triggerMode === 'every' && !targetAi?.botModeOn) {
      return {
        ok: false,
        code: 'needs_bot_mode',
        message: 'Trigger mode "every" requires bot mode to be enabled.',
      };
    }

    setChats((prev) =>
      prev.map((c) =>
        c.id !== chatId
          ? c
          : {
              ...c,
              members: c.members.map((m) =>
                m.id === aiId
                  ? {
                      ...m,
                      triggerMode: patch.triggerMode ?? m.triggerMode,
                      keywords: patch.keywords ?? m.keywords,
                      schedule: patch.schedule !== undefined ? patch.schedule : m.schedule,
                      approvalPolicy: patch.approvalPolicy ?? m.approvalPolicy,
                    }
                  : m
              ),
            }
      )
    );
    showToast('Updated AI triggers and approval policy');
    return { ok: true };
  };

  const handleToggleChatAiMemory = async (
    chatId: string,
    aiId: string,
    on: boolean
  ): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await setChatAiMemoryApi(chatId, aiId, { on });
      if (!res.ok) {
        showToast(res.message || 'Could not update AI memory');
        return;
      }
    }
    setChats((prev) =>
      prev.map((c) =>
        c.id !== chatId
          ? c
          : {
              ...c,
              members: c.members.map((m) => (m.id === aiId ? { ...m, memoryOn: on } : m)),
            }
      )
    );
    showToast(on ? 'Memory turned on for this chat' : 'Memory turned off for this chat');
  };

  const handleDeleteChatMemory = async (chatId: string, memoryId: string): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await deleteChatMemoryApi(chatId, { id: memoryId });
      if (!res.ok) {
        showToast(res.message || 'Could not delete memory fact');
        return;
      }
    }
    setChatMemoriesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] ?? []).filter((f) => f.id !== memoryId),
    }));
    showToast('Memory fact deleted');
  };

  const handleForgetAllMemories = async (chatId: string, aiId: string): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await forgetAllMemoriesApi(chatId, { aiId });
      if (!res.ok) {
        showToast(res.message || 'Could not forget AI memories');
        return;
      }
    }
    setChatMemoriesByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] ?? []).filter((f) => f.aiId !== aiId),
    }));
    showToast('Forgot all saved facts for this AI');
  };

  // Task 16 handlers: Group rules, summaries, bot mode, and reminders
  const handleSaveChatRules = async (
    chatId: string,
    patch: UpdateChatRulesRequest
  ): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await updateChatRulesApi(chatId, patch);
      if (!res.ok) {
        showToast(res.message || 'Could not update group rules');
        return;
      }
      const nextRules = res.data.rules;
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                rules: {
                  replyMode: nextRules.aiMentionOnly
                    ? 'AIs reply only when mentioned'
                    : 'AIs can reply freely',
                  quietHours: nextRules.quietHours.on
                    ? `${nextRules.quietHours.start} – ${nextRules.quietHours.end}`
                    : 'Off',
                  requireConsent: true,
                  onlyAdminsAddAIs: nextRules.onlyAdminsAddAIs,
                },
                rulesConfig: nextRules,
              }
            : c
        )
      );
      showToast('Group rules saved');
      return;
    }

    setChats((prev) =>
      prev.map((c) => {
        if (c.id !== chatId) return c;
        const base = c.rulesConfig ?? {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00', tz: 'UTC' },
          allowFights: true,
          onlyAdminsAddAIs: false,
          aiPerHour: 10,
          instructions: '',
        };
        const nextRules = {
          ...base,
          ...patch,
          quietHours: patch.quietHours ? { ...base.quietHours, ...patch.quietHours } : base.quietHours,
        };
        return {
          ...c,
          rules: {
            replyMode: nextRules.aiMentionOnly
              ? 'AIs reply only when mentioned'
              : 'AIs can reply freely',
            quietHours: nextRules.quietHours.on
              ? `${nextRules.quietHours.start} – ${nextRules.quietHours.end}`
              : 'Off',
            requireConsent: true,
            onlyAdminsAddAIs: nextRules.onlyAdminsAddAIs,
          },
          rulesConfig: nextRules,
        };
      })
    );
    showToast('Group rules saved');
  };

  const handleSaveSummariesSettings = async (
    chatId: string,
    settings: UpdateChatSummariesSettingsRequest
  ): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await updateChatSummariesSettingsApi(chatId, settings);
      if (!res.ok) {
        showToast(res.message || 'Could not update summary settings');
        return;
      }
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                summariesConfig: {
                  on: res.data.summaries.on,
                  time: res.data.summaries.time,
                  writerAiId: res.data.summaries.writerAiId,
                  includeVotes: res.data.summaries.includeVotes,
                  lastSummaryAtMs: c.summariesConfig?.lastSummaryAtMs ?? null,
                  lastSummaryDateKey: c.summariesConfig?.lastSummaryDateKey ?? null,
                },
              }
            : c
        )
      );
      showToast('Summary settings saved');
      return;
    }

    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              summariesConfig: {
                ...c.summariesConfig,
                ...settings,
              },
            }
          : c
      )
    );
    showToast('Summary settings saved');
  };

  const handleRunChatSummary = async (chatId: string): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await runChatSummaryApi(chatId);
      if (!res.ok) {
        showToast(res.message || 'Could not run summary');
        return;
      }
      const { summary, skippedCount, dateKey } = res.data;
      setChatSummariesByChat((prev) => {
        const existing = (prev[chatId] ?? []).filter((s) => s.id !== dateKey);
        return {
          ...prev,
          [chatId]: [
            {
              id: dateKey,
              dateKey,
              writerAiId: summary.writerAiId,
              writerAiName: summary.writerAiName,
              summary: summary.summary,
              decisions: summary.decisions,
              tasks: summary.tasks,
              skippedCount: summary.skippedCount,
              messageCount: summary.messageCount,
              includeVotes: summary.includeVotes,
              createdAtMs: Date.now(),
            },
            ...existing,
          ],
        };
      });
      showToast(
        skippedCount > 0
          ? `Summary ready (${skippedCount} hidden/non-consenting skipped)`
          : 'Summary ready'
      );
      return;
    }

    const targetChat = chats.find((c) => c.id === chatId);
    const writer = targetChat?.members.find(
      (m) => m.isAi && m.id === targetChat.summariesConfig?.writerAiId
    );
    const now = new Date();
    const dateKey = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
      now.getUTCDate()
    ).padStart(2, '0')}`;
    const sampleItem: ChatSummaryItem = {
      id: dateKey,
      dateKey,
      writerAiId: writer?.id || 'atlas',
      writerAiName: writer?.name || 'Atlas',
      summary:
        'Reviewed October flat costs (€412.85 per person), confirmed Tuesday 10:00 inspection tasks, and queued the dinner vote.',
      decisions: ['October split confirmed at €412.85 each'],
      tasks: ['Share meter photo before Tuesday', 'Finalise Friday dinner choice'],
      skippedCount: 1,
      messageCount: (messagesByChat[chatId] ?? []).length,
      includeVotes: Boolean(targetChat?.summariesConfig?.includeVotes),
      createdAtMs: Date.now(),
    };
    setChatSummariesByChat((prev) => ({
      ...prev,
      [chatId]: [sampleItem, ...(prev[chatId] ?? []).filter((s) => s.id !== dateKey)],
    }));
    showToast('Summary ready (1 hidden message skipped)');
  };

  const handleSaveChatAiBotMode = async (
    chatId: string,
    aiId: string,
    payload: UpdateChatAiBotModeRequest
  ): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await updateChatAiBotModeApi(chatId, aiId, payload);
      if (!res.ok) {
        showToast(res.message || 'Could not update bot mode');
        return;
      }
      const nextBot = res.data.botMode;
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                members: c.members.map((m) =>
                  m.id === aiId ? { ...m, botModeOn: nextBot.on, botMode: nextBot } : m
                ),
              }
            : c
        )
      );
      showToast(res.data.announcedBotMode ? 'Bot mode enabled' : 'Bot mode updated');
      return;
    }

    const targetChat = chats.find((c) => c.id === chatId);
    const aiMember = targetChat?.members.find((m) => m.id === aiId);
    const wasOn = Boolean(aiMember?.botMode?.on ?? aiMember?.botModeOn);
    const turningOn = !wasOn && payload.on;
    const nextBot = { ...payload, reactVotes: false };

    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              members: c.members.map((m) =>
                m.id === aiId ? { ...m, botModeOn: nextBot.on, botMode: nextBot } : m
              ),
            }
          : c
      )
    );

    if (turningOn) {
      const line = `${aiMember?.name || 'AI'} is in bot mode`;
      const sysMsg: ChatMessage = {
        id: `sys-bot-${Date.now()}`,
        chatId,
        type: 'system',
        senderId: 'system',
        senderName: 'System',
        text: line,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: [...(prev[chatId] ?? []), sysMsg],
      }));
    }
    showToast(turningOn ? `${aiMember?.name || 'AI'} is in bot mode` : 'Bot mode updated');
  };

  const handleCreateChatReminder = async (
    chatId: string,
    payload: CreateChatReminderRequest
  ): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await createChatReminderApi(chatId, payload);
      if (!res.ok) {
        showToast(res.message || 'Could not create reminder');
        return;
      }
      showToast('Reminder scheduled');
      return;
    }

    const targetChat = chats.find((c) => c.id === chatId);
    const aiMember = targetChat?.members.find((m) => m.id === payload.aiId);
    const fireAtMs =
      typeof payload.fireAt === 'number' ? payload.fireAt : Date.parse(payload.fireAt);
    const newItem: ChatReminderItem = {
      id: `rem-${Date.now()}`,
      aiId: payload.aiId,
      aiName: aiMember?.name || 'AI',
      ownerId: firebaseUser?.uid ?? 'me',
      fireAtMs: Number.isFinite(fireAtMs) ? fireAtMs : Date.now() + 3600_000,
      text: payload.text.trim(),
      status: 'pending',
      createdAtMs: Date.now(),
      postedAtMs: null,
    };
    setChatRemindersByChat((prev) => ({
      ...prev,
      [chatId]: [...(prev[chatId] ?? []), newItem],
    }));
    showToast('Reminder scheduled');
  };

  const handleDeleteChatReminder = async (chatId: string, reminderId: string): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      const res = await deleteChatReminderApi(chatId, { id: reminderId });
      if (!res.ok) {
        showToast(res.message || 'Could not remove reminder');
        return;
      }
    }
    setChatRemindersByChat((prev) => ({
      ...prev,
      [chatId]: (prev[chatId] ?? []).filter((r) => r.id !== reminderId),
    }));
    showToast('Reminder removed');
  };

  const handleUpdateAlwaysApproved = async (
    aiId: string,
    targetUid: string,
    action: 'add' | 'remove'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!sampleMode && firebaseUser) {
      const res = await updateAiAlwaysApprovedApi(aiId, { uid: targetUid, action });
      if (!res.ok) {
        return { ok: false, error: res.message || 'Could not update Always approved list.' };
      }
      setAis((prev) =>
        prev.map((a) =>
          a.id === aiId ? { ...a, alwaysApprovedUids: res.data.alwaysApprovedUids } : a
        )
      );
      showToast(
        action === 'add' ? `Added ${targetUid} to Always approved` : `Removed ${targetUid}`
      );
      return { ok: true };
    }

    setAis((prev) =>
      prev.map((a) => {
        if (a.id !== aiId) return a;
        const current = a.alwaysApprovedUids || [];
        const next =
          action === 'add'
            ? current.includes(targetUid)
              ? current
              : [...current, targetUid]
            : current.filter((u) => u !== targetUid);
        return { ...a, alwaysApprovedUids: next };
      })
    );
    showToast(action === 'add' ? `Added ${targetUid} to Always approved` : `Removed ${targetUid}`);
    return { ok: true };
  };

  const handleJumpToApprovalChat = (req: ApprovalRequest) => {
    handleSelectChat(req.chatId);
    if (req.targetMessageId) {
      setHighlightedMessageId(req.targetMessageId);
      setMessagesByChat((prev) => ({
        ...prev,
        [req.chatId]: (prev[req.chatId] || []).map((m) => ({
          ...m,
          highlighted: m.id === req.targetMessageId,
        })),
      }));
      window.setTimeout(() => {
        setHighlightedMessageId((cur) => (cur === req.targetMessageId ? null : cur));
        setMessagesByChat((prev) => ({
          ...prev,
          [req.chatId]: (prev[req.chatId] || []).map((m) => ({ ...m, highlighted: false })),
        }));
      }, 2200);
    }
  };

  const handleConsentDecision = (allow: boolean, target?: ConsentSheetTarget | null) => {
    const activeTarget = target || consentTarget;
    if (activeTarget) {
      void handleAnswerAiConsent(activeTarget.chatId, activeTarget.aiId, allow ? 'yes' : 'no');
      setConsentTarget(null);
      return;
    }
    const sageReq = approvals.find((a) => a.kind === 'consent');
    if (sageReq) {
      void handleAnswerAiConsent(sageReq.chatId, sageReq.aiId, allow ? 'yes' : 'no');
      return;
    }
    const flat4b = chats.find((c) => c.id === 'flat-4b') || selectedChat;
    if (flat4b) {
      void handleAnswerAiConsent(flat4b.id, 'sage', allow ? 'yes' : 'no');
    }
  };

  const handleUpdateAiLimits = async (
    aiId: string,
    payload: UpdateAiLimitsRequest
  ): Promise<{ ok: boolean; code?: string; message?: string }> => {
    const planMax =
      userPlan === 'plus' || userPlan === 'team'
        ? PLANS.plus.messagesPerDay
        : PLANS.free.messagesPerDay;

    if (!sampleMode && firebaseUser) {
      const res = await updateAiLimitsApi(aiId, payload);
      if (!res.ok) {
        return {
          ok: false,
          code: res.code,
          message: res.message || 'Could not update AI limits.',
        };
      }
      const updated = res.data.ai;
      setAis((prev) =>
        prev.map((a) =>
          a.id === aiId
            ? {
                ...a,
                dailyLimit: updated.dailyLimit,
                warnAtPercent: updated.warnAtPercent,
                status: updated.status === 'ok' ? 'active' : updated.status,
                resetIn: updated.resets || undefined,
                resetAt: updated.resetsAt || undefined,
              }
            : a
        )
      );
      setChats((prev) =>
        prev.map((c) =>
          c.aiId === aiId
            ? {
                ...c,
                limitRing: updated.status === 'limit',
                needsAttention: updated.status !== 'ok',
              }
            : c
        )
      );
      void refreshAiWorkspace();
      showToast(`Limits saved (${updated.dailyLimit}/day · warn at ${updated.warnAtPercent}%)`);
      return { ok: true };
    }

    // Sample-mode parity with server plan_limit enforcement
    if (payload.dailyLimit > planMax) {
      return {
        ok: false,
        code: 'plan_limit',
        message: `Your ${userPlan} plan allows at most ${planMax} messages per day per AI.`,
      };
    }

    setAis((prev) =>
      prev.map((a) =>
        a.id === aiId
          ? {
              ...a,
              dailyLimit: payload.dailyLimit,
              warnAtPercent: payload.warnAtPercent ?? a.warnAtPercent ?? 80,
              status:
                a.status === 'error'
                  ? 'error'
                  : a.usedToday < payload.dailyLimit
                    ? 'active'
                    : 'limit',
            }
          : a
      )
    );
    setChats((prev) =>
      prev.map((c) => {
        if (c.aiId !== aiId) return c;
        const target = ais.find((a) => a.id === aiId);
        const stillAtLimit = target ? target.usedToday >= payload.dailyLimit : false;
        return {
          ...c,
          limitRing: stillAtLimit,
          needsAttention: stillAtLimit,
          preview: stillAtLimit
            ? c.preview
            : `Daily limit raised to ${payload.dailyLimit}/day`,
          previewTone: stillAtLimit ? 'warn' : 'default',
        };
      })
    );
    showToast(
      `Limits saved (${payload.dailyLimit}/day${payload.warnAtPercent ? ` · warn at ${payload.warnAtPercent}%` : ''})`
    );
    return { ok: true };
  };

  const handleSaveLimit = (aiId: string, newLimit: number) => {
    const targetAi = ais.find((a) => a.id === aiId);
    void handleUpdateAiLimits(aiId, { dailyLimit: newLimit }).then((res) => {
      if (!res.ok) {
        showToast(res.message || 'Could not update daily limit');
      } else if (sampleMode && firebaseUser && targetAi) {
        void raiseAiLimitInDb(firebaseUser.uid, targetAi, newLimit);
      }
    });
  };

  const openAddKeySheet = (
    defaultProvider: KeyProvider = 'openai',
    onCreated?: (newKeyId: string) => void
  ) => {
    setAddKeyDefaultProvider(defaultProvider);
    addKeyOnCreatedRef.current = onCreated ?? null;
    setAddKeySheetOpen(true);
  };

  const handleAddKey = async (payload: {
    provider: KeyProvider;
    apiKey: string;
  }): Promise<{ ok: boolean; error?: string; key?: KeyMetaItem }> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await addProviderKeyApi(payload);
        if (!res.ok) {
          return { ok: false, error: res.message || 'Could not save provider key.' };
        }
        const saved = res.data.key;
        setAvailableKeys((prev) => [saved, ...prev.filter((k) => k.id !== saved.id)]);
        void refreshAiWorkspace();
        addKeyOnCreatedRef.current?.(saved.id);
        addKeyOnCreatedRef.current = null;
        showToast(`Saved ${saved.provider} key (••••${saved.last4})`);
        return { ok: true, key: saved };
      } finally {
        setAiBusy(false);
      }
    }

    // Sample-mode parity: validate format, enforce 10-key cap, store only last4 (never raw key)
    if (availableKeys.length >= MAX_KEYS_PER_USER) {
      return { ok: false, error: `You can store at most ${MAX_KEYS_PER_USER} provider keys.` };
    }
    const formatErr = validateKeyFormatClient(payload.provider, payload.apiKey);
    if (formatErr) {
      return { ok: false, error: formatErr };
    }
    const newKey: KeyMetaItem = {
      id: `key_${Date.now()}`,
      ownerId: 'me',
      provider: payload.provider,
      last4: payload.apiKey.slice(-4),
      status: 'ok',
      usedByAiIds: [],
      addedAt: new Date().toISOString() as unknown as KeyMetaDoc['addedAt'],
      lastError: null,
    };
    setAvailableKeys((prev) => [newKey, ...prev]);
    addKeyOnCreatedRef.current?.(newKey.id);
    addKeyOnCreatedRef.current = null;
    showToast(`Saved ${newKey.provider} key (••••${newKey.last4})`);
    return { ok: true, key: newKey };
  };

  const handleReplaceKey = async (
    keyId: string,
    apiKey: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await replaceProviderKeyApi(keyId, { apiKey });
        if (!res.ok) {
          return { ok: false, error: res.message || 'Could not replace provider key.' };
        }
        const updatedKey = res.data.key;
        const clearedSet = new Set(res.data.clearedAiIds);
        setAvailableKeys((prev) =>
          prev.map((k) => (k.id === keyId ? updatedKey : k))
        );
        if (clearedSet.size > 0) {
          setChats((prev) =>
            prev.map((c) =>
              c.aiId && clearedSet.has(c.aiId)
                ? {
                    ...c,
                    needsAttention: false,
                    preview: 'Provider key replaced · ready to reply',
                    previewTone: 'default',
                  }
                : c
            )
          );
        }
        await refreshAiWorkspace();
        showToast(`Replaced key (••••${updatedKey.last4})`);
        return { ok: true };
      } finally {
        setAiBusy(false);
      }
    }

    const existing = availableKeys.find((k) => k.id === keyId);
    if (!existing) {
      return { ok: false, error: 'Provider key not found.' };
    }
    const prov = (
      existing.provider === 'openai' ||
      existing.provider === 'anthropic' ||
      existing.provider === 'google'
        ? existing.provider
        : 'openai'
    ) as KeyProvider;
    const formatErr = validateKeyFormatClient(prov, apiKey);
    if (formatErr) {
      return { ok: false, error: formatErr };
    }
    const last4 = apiKey.slice(-4);
    const affectedAiIds = ais.filter((a) => a.keyId === keyId).map((a) => a.id);
    const affectedSet = new Set(affectedAiIds);

    setAvailableKeys((prev) =>
      prev.map((k) =>
        k.id === keyId
          ? { ...k, last4, status: 'ok', lastError: null, usedByAiIds: affectedAiIds }
          : k
      )
    );
    setAis((prev) =>
      prev.map((a) =>
        a.keyId === keyId ? { ...a, status: 'active', errorReason: undefined } : a
      )
    );
    setChats((prev) =>
      prev.map((c) =>
        (c.aiId && affectedSet.has(c.aiId)) || affectedSet.has(c.id)
          ? {
              ...c,
              needsAttention: false,
              preview: 'Provider key replaced · ready to reply',
              previewTone: 'default',
            }
          : c
      )
    );
    showToast(`Replaced key (••••${last4})`);
    return { ok: true };
  };

  const handleRemoveKey = async (
    keyId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await removeProviderKeyApi(keyId);
        if (!res.ok) {
          showToast(res.message || 'Could not remove provider key.');
          return { ok: false, error: res.message || 'Could not remove provider key.' };
        }
        setAvailableKeys((prev) => prev.filter((k) => k.id !== keyId));
        await refreshAiWorkspace();
        showToast(
          res.data.affectedAiIds.length > 0
            ? `Key removed (${res.data.affectedAiIds.length} AI set to No key)`
            : 'Key removed'
        );
        return { ok: true };
      } finally {
        setAiBusy(false);
      }
    }

    const affected = ais.filter((a) => a.keyId === keyId);
    setAvailableKeys((prev) => prev.filter((k) => k.id !== keyId));
    setAis((prev) =>
      prev.map((a) =>
        a.keyId === keyId
          ? { ...a, keyId: null, status: 'error', errorReason: 'No key' }
          : a
      )
    );
    showToast(
      affected.length > 0
        ? `Key removed (${affected.length} AI set to No key)`
        : 'Key removed'
    );
    return { ok: true };
  };

  const handleAddAndLinkKey = async (
    aiId: string,
    provider: KeyProvider,
    apiKey: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const added = await handleAddKey({ provider, apiKey });
    if (!added.ok || !added.key) {
      return { ok: false, error: added.error || 'Could not save provider key.' };
    }
    const linked = await handleUpdateAi(aiId, { provider, keyId: added.key.id });
    if (!linked) {
      return { ok: false, error: 'Key saved, but could not link it to this AI.' };
    }
    setChats((prev) =>
      prev.map((c) =>
        c.aiId === aiId || c.id === aiId
          ? {
              ...c,
              needsAttention: false,
              preview: 'Provider key linked · ready to reply',
              previewTone: 'default',
            }
          : c
      )
    );
    return { ok: true };
  };

  const handleLinkExistingKey = async (
    aiId: string,
    keyId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const linked = await handleUpdateAi(aiId, { keyId });
    if (!linked) {
      return { ok: false, error: 'Could not link selected key.' };
    }
    setChats((prev) =>
      prev.map((c) =>
        c.aiId === aiId || c.id === aiId
          ? {
              ...c,
              needsAttention: false,
              preview: 'Provider key linked · ready to reply',
              previewTone: 'default',
            }
          : c
      )
    );
    return { ok: true };
  };

  const handleCreateAi = async (payload: CreateAiRequest): Promise<boolean> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await createAiApi(payload);
        if (!res.ok) {
          showToast(res.message || 'Could not create AI.');
          return false;
        }
        await refreshAiWorkspace();
        showToast(`Created ${res.data.ai.name} with its private chat`);
        return true;
      } finally {
        setAiBusy(false);
      }
    }

    // Sample-mode parity enforcing Task 9 plan limits & private AI chat creation
    const planLimits = userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
    const currentMine = ais.filter((a) => a.isMine).length;
    if (currentMine >= planLimits.ais) {
      showToast(`Your ${userPlan} plan allows up to ${planLimits.ais} active AIs.`);
      return false;
    }

    const clampedLimit = Math.min(planLimits.messagesPerDay, Math.max(1, Math.floor(payload.dailyLimit)));
    const id = `ai-${Date.now()}`;
    const privateChatId = `chat-${id}`;
    const chosenPers = personalities.find((p) => p.id === payload.personalityId);
    const needsKeyWarning = payload.provider !== 'hai' && !payload.keyId;

    const newAi: AIMember = {
      id,
      name: payload.name,
      role: payload.role || 'Assistant',
      about: payload.about || '',
      provider: payload.provider,
      model: payload.model,
      ownerName: 'You',
      ownerId: 'me',
      isMine: true,
      pattern: 'custom',
      avatarSeed: id,
      usedToday: 0,
      dailyLimit: clampedLimit,
      resetIn: 'in 12h',
      status: needsKeyWarning ? 'error' : 'active',
      errorReason: needsKeyWarning ? 'No key' : undefined,
      chatsCount: 1,
      replyRule: triggerLabel(payload.defaultTrigger),
      defaultTrigger: payload.defaultTrigger,
      personality: chosenPers?.name === 'Concise' ? 'Concise' : 'Planner',
      personalityId: payload.personalityId,
      personalityName: chosenPers?.name || 'Planner',
      memoryMode: payload.memoryDefault ? 'Remembers facts' : 'No memory between days',
      memoryDefault: payload.memoryDefault,
      whoCanAsk: payload.whoCanAsk,
      keyId: payload.provider === 'hai' ? null : payload.keyId ?? null,
      privateChatId,
      costEstimateToday: 0,
    };

    const newChat: ChatThread = {
      id: privateChatId,
      name: payload.name,
      kind: 'ai',
      aiId: id,
      aiPattern: 'custom',
      time: currentTimeStr(),
      preview: `Private chat with ${payload.name}`,
      unread: 0,
      subtitle: `Private AI chat · ${payload.role || 'Assistant'} · ${payload.model}`,
      members: [
        {
          id: 'me',
          name: `${profile.name} (You)`,
          username: profile.username,
          isAi: false,
          avatarUrl: profile.avatarUrl,
        },
        {
          id,
          name: payload.name,
          isAi: true,
          ownerName: 'You',
          role: `${payload.role || 'Assistant'} · ${payload.model}`,
          pattern: 'custom',
          status: needsKeyWarning ? 'error' : 'active',
        },
      ],
    };

    const welcomeMsg: ChatMessage = {
      id: `welcome-${id}`,
      chatId: privateChatId,
      type: 'ai',
      senderId: id,
      senderName: payload.name,
      aiId: id,
      aiName: payload.name,
      aiOwnerName: 'You',
      aiModel: payload.model,
      aiPattern: 'custom',
      text: `Private chat ready. I will never join another chat unless everyone agrees.`,
      time: currentTimeStr(),
    };

    setAis((prev) => [newAi, ...prev]);
    setChats((prev) => [newChat, ...prev]);
    setMessagesByChat((prev) => ({ ...prev, [privateChatId]: [welcomeMsg] }));
    showToast(`Created ${payload.name}`);
    return true;
  };

  const handleUpdateAi = async (aiId: string, patch: UpdateAiRequest): Promise<boolean> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await updateAiApi(aiId, patch);
        if (!res.ok) {
          showToast(res.message || 'Could not update AI.');
          return false;
        }
        await refreshAiWorkspace();
        showToast(`Updated ${res.data.ai.name}`);
        return true;
      } finally {
        setAiBusy(false);
      }
    }

    const planLimits = userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
    const chosenPers = patch.personalityId
      ? personalities.find((p) => p.id === patch.personalityId)
      : undefined;
    setAis((prev) =>
      prev.map((a) => {
        if (a.id !== aiId) return a;
        const nextLimit =
          patch.dailyLimit !== undefined
            ? Math.min(planLimits.messagesPerDay, Math.max(1, Math.floor(patch.dailyLimit)))
            : a.dailyLimit;
        const nextProvider = patch.provider ?? a.provider ?? 'hai';
        const nextKeyId =
          nextProvider === 'hai' ? null : patch.keyId !== undefined ? patch.keyId : a.keyId ?? null;
        const needsKey = nextProvider !== 'hai' && !nextKeyId;
        return {
          ...a,
          name: patch.name ?? a.name,
          role: patch.role ?? a.role,
          about: patch.about ?? a.about,
          provider: nextProvider,
          model: patch.model ?? a.model,
          keyId: nextKeyId,
          personalityId: patch.personalityId ?? a.personalityId,
          personalityName: chosenPers?.name ?? a.personalityName,
          dailyLimit: nextLimit,
          memoryDefault: patch.memoryDefault ?? a.memoryDefault,
          memoryMode:
            (patch.memoryDefault ?? a.memoryDefault) ? 'Remembers facts' : 'No memory between days',
          defaultTrigger: patch.defaultTrigger ?? a.defaultTrigger,
          replyRule: patch.defaultTrigger ? triggerLabel(patch.defaultTrigger) : a.replyRule,
          whoCanAsk: patch.whoCanAsk ?? a.whoCanAsk,
          status: needsKey ? 'error' : a.usedToday >= nextLimit ? 'limit' : 'active',
          errorReason: needsKey ? 'No key' : undefined,
        };
      })
    );
    if (patch.name) {
      setChats((prev) =>
        prev.map((c) => (c.kind === 'ai' && (c.aiId === aiId || c.id === aiId) ? { ...c, name: patch.name! } : c))
      );
    }
    showToast('AI profile saved');
    return true;
  };

  const handleDeleteAi = async (aiId: string): Promise<boolean> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await deleteAiApi(aiId);
        if (!res.ok) {
          showToast(res.message || 'Could not delete AI.');
          return false;
        }
        await refreshAiWorkspace();
        showToast('AI deleted and removed from chats');
        return true;
      } finally {
        setAiBusy(false);
      }
    }

    const target = ais.find((a) => a.id === aiId);
    const aiName = target?.name || 'AI';
    setAis((prev) => prev.filter((a) => a.id !== aiId));
    setChats((prev) =>
      prev.map((c) => {
        const hadAi = c.aiId === aiId || c.members.some((m) => m.isAi && m.id === aiId);
        if (!hadAi) return c;
        return {
          ...c,
          members: c.members.filter((m) => !(m.isAi && m.id === aiId)),
          preview: `${aiName} was removed from this chat.`,
        };
      })
    );
    // Append system message in chats where this AI participated; old messages preserve their aiId
    setMessagesByChat((prev) => {
      const next = { ...prev };
      for (const c of chats) {
        const hadAi = c.aiId === aiId || c.members.some((m) => m.isAi && m.id === aiId);
        if (!hadAi) continue;
        const sysMsg: ChatMessage = {
          id: `sys-del-${aiId}-${Date.now()}`,
          chatId: c.id,
          type: 'system',
          senderId: 'system',
          senderName: 'System',
          text: `${aiName} was removed from this chat.`,
          time: currentTimeStr(),
          createdAtMs: Date.now(),
        };
        next[c.id] = [...(next[c.id] || []), sysMsg];
      }
      return next;
    });
    showToast(`${aiName} deleted`);
    return true;
  };

  const handleInstalledFromMarket = (result: MarketInstallResponse): void => {
    const member = hydratedAiToMember(result.ai, profile.name || 'You');
    setAis((prev) => [member, ...prev.filter((a) => a.id !== member.id)]);
    if (result.personality) {
      setPersonalities((prev) => [
        result.personality,
        ...prev.filter((p) => p.id !== result.personality.id),
      ]);
    }
    showToast(
      result.needsKeySetup
        ? `Added ${result.ai.name}. Pick your key and model to start chatting.`
        : `Added ${result.ai.name} to your AIs.`
    );
    if (!sampleMode && firebaseUser) {
      void refreshAiWorkspace();
    }
  };

  const handleSampleInstallListing = (listing: MarketplaceListingItem) => {
    const id = `ai-mkt-${Date.now()}`;
    const privateChatId = `c-${id}`;
    const isOfficial = listing.official;
    const provider: 'hai' | 'google' = isOfficial ? 'hai' : 'google';
    const model = MODEL_ALLOWLIST[provider][0];
    const planLimits = userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
    const persId = `pers-mkt-${Date.now()}`;

    const newPers: PersonalityItem = {
      id: persId,
      name: `${listing.aiName} persona`,
      desc: listing.about.slice(0, 120),
      instructions: `Copied from Marketplace listing ${listing.aiName} by ${listing.creatorName}.`,
      builtin: false,
      usedByCount: 1,
    };

    const newAi: AIMember = {
      id,
      name: listing.aiName,
      role: `${listing.tag} persona`,
      about: listing.about,
      provider,
      model,
      ownerName: 'You',
      ownerId: 'me',
      isMine: true,
      pattern: 'custom',
      avatarSeed: id,
      usedToday: 0,
      dailyLimit: planLimits.messagesPerDay,
      resetIn: 'in 12h',
      status: isOfficial ? 'active' : 'error',
      errorReason: isOfficial ? undefined : 'No key',
      chatsCount: 1,
      replyRule: 'when mentioned',
      defaultTrigger: 'mention',
      personality: 'Planner',
      personalityId: persId,
      personalityName: newPers.name,
      memoryMode: 'Remembers facts',
      memoryDefault: true,
      whoCanAsk: 'chats',
      keyId: null,
      privateChatId,
      costEstimateToday: 0,
      installedFromListingId: listing.id,
      installedFromCreatorName: listing.creatorName,
      pinnedVersion: listing.version,
      marketplaceOfficial: isOfficial,
      marketplaceLatestVersion: listing.version,
      marketplaceUpdateAvailable: false,
      marketplaceRemovedByAdmin: false,
    };

    const newChat: ChatThread = {
      id: privateChatId,
      name: listing.aiName,
      kind: 'ai',
      aiId: id,
      aiPattern: 'custom',
      time: currentTimeStr(),
      preview: `Private chat with ${listing.aiName}`,
      unread: 0,
      subtitle: `Private AI chat · ${listing.tag} · ${model}`,
      members: [
        {
          id: 'me',
          name: `${profile.name} (You)`,
          username: profile.username,
          isAi: false,
          avatarUrl: profile.avatarUrl,
        },
        {
          id,
          name: listing.aiName,
          isAi: true,
          ownerName: 'You',
          role: `${listing.tag} persona · ${model}`,
          pattern: 'custom',
          status: isOfficial ? 'active' : 'error',
        },
      ],
    };

    setPersonalities((prev) => [newPers, ...prev]);
    setAis((prev) => [newAi, ...prev]);
    setChats((prev) => [newChat, ...prev]);
    setMessagesByChat((prev) => ({
      ...prev,
      [privateChatId]: [
        {
          id: `welcome-${id}`,
          chatId: privateChatId,
          type: 'ai',
          senderId: id,
          senderName: listing.aiName,
          aiId: id,
          aiName: listing.aiName,
          aiOwnerName: 'You',
          aiModel: model,
          text: isOfficial
            ? `Hi! I'm ${listing.aiName} (by ${listing.creatorName}). Ready to help under your daily limits.`
            : `Hi! I'm ${listing.aiName}. Link your own provider key to start chatting.`,
          time: currentTimeStr(),
          createdAtMs: Date.now(),
        },
      ],
    }));

    showToast(
      isOfficial
        ? `Added ${listing.aiName} to your AIs.`
        : `Added ${listing.aiName}. Pick your key and model to finish setup.`
    );

    return {
      id,
      name: listing.aiName,
      provider,
      model,
      needsKeySetup: !isOfficial,
    };
  };

  const handleUpdateAiPersona = async (
    aiId: string
  ): Promise<{ ok: boolean; message?: string }> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await updateAiPersonaApi(aiId);
        if (!res.ok) {
          const msg = res.message || 'Could not update persona.';
          showToast(msg);
          return { ok: false, message: msg };
        }
        const updated = hydratedAiToMember(res.data.ai, profile.name || 'You');
        setAis((prev) => prev.map((a) => (a.id === aiId ? updated : a)));
        await refreshAiWorkspace();
        const msg = res.data.updated
          ? `Updated to v${res.data.pinnedVersion}.`
          : `Already on v${res.data.pinnedVersion}.`;
        showToast(msg);
        return { ok: true, message: msg };
      } finally {
        setAiBusy(false);
      }
    }

    setAis((prev) =>
      prev.map((a) =>
        a.id === aiId
          ? {
              ...a,
              pinnedVersion: a.marketplaceLatestVersion ?? (a.pinnedVersion ?? 1),
              marketplaceUpdateAvailable: false,
            }
          : a
      )
    );
    showToast('Persona updated.');
    return { ok: true, message: 'Persona updated.' };
  };

  const handleLoadAiUsage = React.useCallback(
    async (aiId: string, days = 7): Promise<AiUsageResponse | null> => {
      if (!sampleMode && firebaseUser) {
        const res = await fetchAiUsageApi(aiId, days);
        return res.ok ? res.data : null;
      }
      const target = ais.find((a) => a.id === aiId);
      const todayUsed = target?.usedToday ?? 0;
      const now = Date.now();
      const series = Array.from({ length: days }, (_, idx) => {
        const d = new Date(now - (days - 1 - idx) * 86_400_000);
        const date = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
        const messages = idx === days - 1 ? todayUsed : Math.max(0, Math.round((todayUsed * ((idx % 3) + 1)) / 4));
        const tokensIn = messages * 320;
        const tokensOut = messages * 180;
        const costEstimate = Number(((tokensIn * 0.15 + tokensOut * 0.6) / 1_000_000).toFixed(6));
        return { date, label, messages, tokensIn, tokensOut, costEstimate };
      });
      const totals = series.reduce(
        (acc, day) => ({
          messages: acc.messages + day.messages,
          tokensIn: acc.tokensIn + day.tokensIn,
          tokensOut: acc.tokensOut + day.tokensOut,
          costEstimate: Number((acc.costEstimate + day.costEstimate).toFixed(6)),
        }),
        { messages: 0, tokensIn: 0, tokensOut: 0, costEstimate: 0 }
      );
      return { aiId, days, series, totals, costIsEstimate: true };
    },
    [sampleMode, firebaseUser, ais]
  );

  const handleSavePersonality = async (payload: {
    id?: string;
    name: string;
    desc: string;
    instructions: string;
  }): Promise<boolean> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = payload.id
          ? await updatePersonalityApi(payload.id, {
              name: payload.name,
              desc: payload.desc,
              instructions: payload.instructions,
            })
          : await createPersonalityApi({
              name: payload.name,
              desc: payload.desc,
              instructions: payload.instructions,
            });
        if (!res.ok) {
          showToast(res.message || 'Could not save personality.');
          return false;
        }
        await refreshAiWorkspace();
        showToast(payload.id ? 'Personality updated' : 'Personality created');
        return true;
      } finally {
        setAiBusy(false);
      }
    }

    if (payload.id) {
      setPersonalities((prev) =>
        prev.map((p) =>
          p.id === payload.id
            ? { ...p, name: payload.name, desc: payload.desc, instructions: payload.instructions }
            : p
        )
      );
      showToast('Personality updated');
    } else {
      const created: PersonalityItem = {
        id: `pers_${Date.now()}`,
        name: payload.name,
        desc: payload.desc,
        instructions: payload.instructions,
        builtin: false,
        usedByCount: 0,
        createdAt: new Date().toISOString(),
      };
      setPersonalities((prev) => [...prev, created]);
      showToast('Personality created');
    }
    return true;
  };

  const handleDeletePersonality = async (personalityId: string): Promise<void> => {
    if (!sampleMode && firebaseUser) {
      setAiBusy(true);
      try {
        const res = await deletePersonalityApi(personalityId);
        if (!res.ok) {
          showToast(res.message || 'Could not delete personality.');
          return;
        }
        await refreshAiWorkspace();
        showToast('Personality deleted');
      } finally {
        setAiBusy(false);
      }
      return;
    }

    const inUse = ais.some((a) => a.isMine && a.personalityId === personalityId);
    if (inUse) {
      showToast('Cannot delete a personality while an active AI uses it.');
      return;
    }
    setPersonalities((prev) => prev.filter((p) => p.id !== personalityId));
    showToast('Personality deleted');
  };

  const handleOpenAiPrivateChat = (aiId: string) => {
    const targetAi = ais.find((a) => a.id === aiId);
    const matchingChat = chats.find(
      (c) =>
        (targetAi?.privateChatId && c.id === targetAi.privateChatId) ||
        (c.kind === 'ai' && c.aiId === aiId) ||
        c.id === aiId
    );
    if (matchingChat) {
      handleSelectChat(matchingChat.id);
    } else {
      showToast('Private AI chat will appear once synced.');
    }
  };

  const personalitiesWithLiveCounts = useMemo<PersonalityItem[]>(() => {
    if (!sampleMode && firebaseUser) return personalities;
    const counts = new Map<string, number>();
    for (const ai of ais) {
      if (!ai.isMine) continue;
      const pid =
        ai.personalityId ||
        (ai.personality === 'Concise' ? 'builtin_concise' : 'builtin_planner');
      counts.set(pid, (counts.get(pid) ?? 0) + 1);
    }
    return personalities.map((p) => ({
      ...p,
      usedByCount: counts.get(p.id) ?? 0,
    }));
  }, [personalities, ais, sampleMode, firebaseUser]);

  const effectivePlanStatus = useMemo<PlanStatusResponse>(() => {
    if (planStatus && !sampleMode && firebaseUser) return planStatus;
    const limits = userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
    const myAis = ais.filter((a) => a.isMine);
    const messagesToday = myAis.reduce((s, a) => s + (a.usedToday || 0), 0);
    const costEstimateToday = myAis.reduce((s, a) => s + (a.costEstimateToday || 0), 0);
    return {
      plan: userPlan,
      limits: { ...limits },
      usage: {
        aisUsed: myAis.length,
        aisLimit: limits.ais,
        messagesToday,
        messagesLimit: limits.messagesPerDay,
        costEstimateToday,
        costIsEstimate: true,
      },
    };
  }, [planStatus, sampleMode, firebaseUser, userPlan, ais]);

  const handleCreateProject = async (payload: {
    name: string;
    chatId: string | null;
    due: string | null;
    rules: { collectTasks: boolean; decisionsToNotes: boolean; saveFiles: boolean };
  }) => {
    const trimmedName = payload.name.trim();
    if (!trimmedName) return;

    if (!sampleMode && firebaseUser) {
      setProjectBusy(true);
      try {
        const res = await createProjectApi({
          name: trimmedName,
          chatId: payload.chatId,
          due: payload.due,
          rules: payload.rules,
        });
        if (!res.ok) {
          showToast(res.message || 'Could not create project');
          return;
        }
        setSelectedProjectId(res.data.project.id);
        showToast(`Created project “${trimmedName}”`);
      } finally {
        setProjectBusy(false);
      }
      return;
    }

    const linkedChat = payload.chatId ? chats.find((c) => c.id === payload.chatId) : undefined;
    const memberUids = linkedChat
      ? linkedChat.members.filter((m) => !m.isAi).map((m) => m.id)
      : [firebaseUser?.uid ?? 'me'];
    const newId = `proj-${Date.now()}`;
    const newProj: ProjectItem = {
      id: newId,
      title: trimmedName,
      chatId: linkedChat ? linkedChat.id : null,
      chatName: linkedChat ? linkedChat.name : 'Personal',
      createdBy: firebaseUser?.uid ?? 'me',
      memberUids: memberUids.length > 0 ? memberUids : ['me'],
      updatedAt: 'Just now',
      updatedAtMs: Date.now(),
      dueDate: payload.due ?? undefined,
      membersCount: Math.max(1, memberUids.length),
      rules: payload.rules,
      counts: { tasksDone: 0, tasksTotal: 0, notes: 0, files: 0 },
      tasks: [],
      notes: [],
      files: [],
    };
    setProjects((prev) => [newProj, ...prev]);
    setSelectedProjectId(newId);
    showToast(`Created project “${trimmedName}”`);
  };

  /* Task 5 — Chat creation, exact @username lookup, invites, preferences, roles & clear */

  const handleLookupUsername = async (
    rawUsername: string
  ): Promise<ApiResponse<PeopleLookupResponse>> => {
    if (!sampleMode && firebaseUser) {
      return lookupPersonByUsername(rawUsername);
    }

    const cleaned = rawUsername.trim().replace(/^@+/, '').toLowerCase();
    for (const c of chats) {
      for (const m of c.members) {
        if (m.isAi || !m.username) continue;
        if (m.username.replace(/^@+/, '').toLowerCase() === cleaned) {
          return {
            ok: true,
            data: {
              uid: m.id,
              profile: {
                displayName: m.name.replace(/\s*\(You\)$/, ''),
                username: cleaned,
                photoUrl: m.avatarUrl ?? null,
                deleted: false,
              },
            },
          };
        }
      }
    }

    return {
      ok: false,
      code: 'not_found',
      message: 'No user found with that exact @username.',
    };
  };

  const handleCreateDirectChat = async (person: PeopleLookupResponse): Promise<string | null> => {
    setCreatingChatBusy(true);
    try {
      if (!sampleMode && firebaseUser) {
        const res = await createDirectChat(person.uid);
        if (!res.ok) {
          if (res.code === 'blocked') {
            return 'You cannot message this person because one of you has blocked the other.';
          }
          if (res.code === 'not_allowed') {
            return 'This person only accepts direct messages from existing contacts.';
          }
          return res.message || 'Could not start direct chat.';
        }
        setViewingArchived(false);
        setSelectedChatId(res.data.chatId);
        setMobileChatOpen(true);
        showToast(
          res.data.existing
            ? `Opened chat with ${person.profile.displayName}`
            : `Started chat with ${person.profile.displayName}`
        );
        return null;
      }

      // Sample-mode local behavior
      const existing = chats.find(
        (c) => c.kind === 'dm' && c.members.some((m) => m.id === person.uid)
      );
      if (existing) {
        setViewingArchived(false);
        handleSelectChat(existing.id);
        showToast(`Opened chat with ${person.profile.displayName}`);
        return null;
      }

      const id = `dm-${Date.now()}`;
      const newThread: ChatThread = {
        id,
        name: person.profile.displayName,
        kind: 'dm',
        avatarUrl: person.profile.photoUrl ?? undefined,
        time: currentTimeStr(),
        preview: 'Direct chat started',
        unread: 0,
        myRole: 'member',
        subtitle: `@${person.profile.username}`,
        members: [
          {
            id: 'me',
            name: `${profile.name} (You)`,
            username: profile.username,
            isAi: false,
            memberRole: 'member',
            avatarUrl: profile.avatarUrl,
          },
          {
            id: person.uid,
            name: person.profile.displayName,
            username: `@${person.profile.username}`,
            isAi: false,
            memberRole: 'member',
            avatarUrl: person.profile.photoUrl ?? undefined,
          },
        ],
      };
      const welcomeMsg: ChatMessage = {
        id: `sys-${id}`,
        chatId: id,
        type: 'system',
        senderId: 'system',
        senderName: 'System',
        text: 'Direct chat started',
        time: currentTimeStr(),
      };
      setChats((prev) => [newThread, ...prev]);
      setMessagesByChat((prev) => ({ ...prev, [id]: [welcomeMsg] }));
      setViewingArchived(false);
      handleSelectChat(id);
      showToast(`Started chat with ${person.profile.displayName}`);
      return null;
    } finally {
      setCreatingChatBusy(false);
    }
  };

  const handleCreateGroupChat = async (
    title: string,
    members: PeopleLookupResponse[]
  ): Promise<string | null> => {
    setCreatingChatBusy(true);
    try {
      if (!sampleMode && firebaseUser) {
        const res = await createGroupChat(
          title,
          members.map((m) => m.uid)
        );
        if (!res.ok) {
          return res.message || 'Could not create group.';
        }
        setViewingArchived(false);
        setSelectedChatId(res.data.chatId);
        setMobileChatOpen(true);
        if (res.data.skipped.length > 0) {
          showToast(
            `Created “${title}” · ${res.data.skipped.length} member(s) skipped due to privacy or blocks`
          );
        } else {
          showToast(`Created group “${title}”`);
        }
        return null;
      }

      const id = `group-${Date.now()}`;
      const newThread: ChatThread = {
        id,
        name: title,
        kind: 'group',
        time: currentTimeStr(),
        preview: 'Group created',
        unread: 0,
        myRole: 'owner',
        subtitle: `${members.length + 1} ${members.length + 1 === 1 ? 'member' : 'members'}, 0 AIs`,
        rules: {
          replyMode: 'AIs reply only when mentioned',
          quietHours: 'Off',
          requireConsent: true,
        },
        members: [
          {
            id: 'me',
            name: `${profile.name} (You)`,
            username: profile.username,
            isAi: false,
            memberRole: 'owner',
            avatarUrl: profile.avatarUrl,
          },
          ...members.map((m) => ({
            id: m.uid,
            name: m.profile.displayName,
            username: `@${m.profile.username}`,
            isAi: false,
            memberRole: 'member' as ChatMemberRole,
            avatarUrl: m.profile.photoUrl ?? undefined,
          })),
        ],
      };
      const welcomeMsg: ChatMessage = {
        id: `sys-${id}`,
        chatId: id,
        type: 'system',
        senderId: 'system',
        senderName: 'System',
        text: `Group “${title}” created`,
        time: currentTimeStr(),
      };
      setChats((prev) => [newThread, ...prev]);
      setMessagesByChat((prev) => ({ ...prev, [id]: [welcomeMsg] }));
      setViewingArchived(false);
      handleSelectChat(id);
      showToast(`Created group “${title}”`);
      return null;
    } finally {
      setCreatingChatBusy(false);
    }
  };

  const handleJoinWithCode = async (code: string) => {
    setJoinCodeBusy(true);
    setJoinCodeError(null);
    try {
      if (!sampleMode && firebaseUser) {
        const res = await joinChatWithCode(code);
        if (!res.ok) {
          setJoinCodeError(res.message || 'Could not join with that invite code.');
          return;
        }
        setJoinCodeOpen(false);
        setViewingArchived(false);
        setSelectedChatId(res.data.chatId);
        setMobileChatOpen(true);
        showToast(res.data.alreadyMember ? 'Already a member of this group' : 'Joined group');
        return;
      }

      setJoinCodeError('Sign in with Google to redeem live group invite codes.');
    } finally {
      setJoinCodeBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    const now = Date.now();
    setChats((prev) =>
      prev.map((c) =>
        c.archived ? c : { ...c, unread: 0, unreadLabel: undefined, lastReadAtMs: now }
      )
    );
    if (!sampleMode && firebaseUser) {
      const res = await markAllChatsRead();
      if (!res.ok) {
        showToast(res.message || 'Could not mark all chats as read');
        return;
      }
      showToast(
        res.data.updatedCount > 0
          ? `Marked ${res.data.updatedCount} chats as read`
          : 'All chats already read'
      );
      return;
    }
    showToast('Marked all chats as read');
  };

  const handleUpdateChatPref = (
    chatId: string,
    patch: { pinned?: boolean; favourite?: boolean; muted?: boolean; archived?: boolean }
  ) => {
    const previous = chats;
    setChats((prev) => {
      const updated = prev.map((c) => (c.id === chatId ? { ...c, ...patch } : c));
      if ('pinned' in patch) {
        updated.sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0);
        });
      }
      return updated;
    });

    if (!sampleMode && firebaseUser) {
      void updateChatMemberPrefs(chatId, firebaseUser.uid, patch).catch(() => {
        setChats(previous);
        showToast('Could not save chat preference');
      });
    }
  };

  const handleToggleSelectChatId = (chatId: string) => {
    setSelectedChatIds((prev) =>
      prev.includes(chatId) ? prev.filter((id) => id !== chatId) : [...prev, chatId]
    );
  };

  const handleBulkUpdatePrefs = (patch: {
    pinned?: boolean;
    favourite?: boolean;
    muted?: boolean;
    archived?: boolean;
  }) => {
    if (selectedChatIds.length === 0) return;
    const ids = [...selectedChatIds];
    const previous = chats;
    setChats((prev) => {
      const updated = prev.map((c) => (ids.includes(c.id) ? { ...c, ...patch } : c));
      if ('pinned' in patch) {
        updated.sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0);
        });
      }
      return updated;
    });
    setSelectedChatIds([]);
    setSelectMode(false);

    if (!sampleMode && firebaseUser) {
      void updateMultipleChatMemberPrefs(ids, firebaseUser.uid, patch).catch(() => {
        setChats(previous);
        showToast('Could not update selected chats');
      });
    }
    showToast(`Updated ${ids.length} ${ids.length === 1 ? 'chat' : 'chats'}`);
  };

  const handleRenameGroup = async (chatId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    if (!sampleMode && firebaseUser) {
      const res = await updateChatSettings(chatId, { title: trimmed });
      if (!res.ok) {
        showToast(res.message || 'Could not rename group');
        return;
      }
    }
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, name: trimmed } : c)));
    showToast(`Renamed group to “${trimmed}”`);
  };

  const handleCreateInvite = async (
    chatId: string
  ): Promise<{ code: string; expiresAt: string; maxUses: number } | null> => {
    if (!sampleMode && firebaseUser) {
      const res = await createChatInvite(chatId);
      if (!res.ok) {
        showToast(res.message || 'Could not create invite code');
        return null;
      }
      showToast(`Invite code ${res.data.code} created`);
      return {
        code: res.data.code,
        expiresAt: res.data.expiresAt,
        maxUses: res.data.maxUses,
      };
    }

    const demoExpires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    showToast('Sample invite code generated');
    return { code: 'K7M9P2QX', expiresAt: demoExpires, maxUses: 50 };
  };

  const handleSetMemberRole = async (chatId: string, uid: string, role: ChatMemberRole) => {
    if (!sampleMode && firebaseUser) {
      const res = await setChatMemberRole(chatId, uid, role);
      if (!res.ok) {
        showToast(res.message || 'Could not change member role');
        return;
      }
      const refreshed = await fetchLiveChatMembers(chatId, firebaseUser.uid);
      if (refreshed.length > 0) {
        setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, members: refreshed } : c)));
      }
      showToast(`Updated role to ${role}`);
      return;
    }

    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              members: c.members.map((m) => (m.id === uid ? { ...m, memberRole: role, role } : m)),
            }
          : c
      )
    );
    showToast(`Updated role to ${role}`);
  };

  const handleRemoveMember = async (chatId: string, uid: string) => {
    if (!sampleMode && firebaseUser) {
      const res = await removeChatMember(chatId, uid);
      if (!res.ok) {
        showToast(res.message || 'Could not remove member');
        return;
      }
      const refreshed = await fetchLiveChatMembers(chatId, firebaseUser.uid);
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, members: refreshed } : c)));
      showToast('Member removed from group');
      return;
    }

    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? { ...c, members: c.members.filter((m) => m.id !== uid) }
          : c
      )
    );
    showToast('Member removed from group');
  };

  const handleLeaveGroup = async (chatId: string) => {
    if (!sampleMode && firebaseUser) {
      const res = await leaveGroupChat(chatId);
      if (!res.ok) {
        if (res.code === 'owner_required') {
          showToast('Name another owner before leaving this group.');
          return;
        }
        showToast(res.message || 'Could not leave group');
        return;
      }
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setSelectedChatId((prev) => (prev === chatId ? null : prev));
      setMobileChatOpen(false);
      showToast('Left group');
      return;
    }

    const target = chats.find((c) => c.id === chatId);
    if (target?.myRole === 'owner') {
      const otherOwner = target.members.some(
        (m) => !m.isAi && m.id !== 'me' && m.memberRole === 'owner'
      );
      if (!otherOwner) {
        showToast('Name another owner before leaving this group.');
        return;
      }
    }
    setChats((prev) => prev.filter((c) => c.id !== chatId));
    setSelectedChatId((prev) => (prev === chatId ? null : prev));
    setMobileChatOpen(false);
    showToast('Left group');
  };

  const handleClearChat = async (chatId: string) => {
    const now = Date.now();
    if (!sampleMode && firebaseUser) {
      const res = await clearChatHistory(chatId);
      if (!res.ok) {
        showToast(res.message || 'Could not clear chat');
        return;
      }
    }
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? { ...c, clearedAtMs: now, preview: 'Chat cleared', previewPrefix: undefined, unread: 0 }
          : c
      )
    );
    setMessagesByChat((prev) => ({ ...prev, [chatId]: [] }));
    showToast('Chat history cleared for you');
  };

  const handleVoteFight = (chatId: string, side: 'A' | 'B') => {
    const f = fights[chatId];
    if (!f || f.userVote === side) return;
    const nextVotesA = f.votesA + (side === 'A' ? 1 : f.userVote === 'A' ? -1 : 0);
    const nextVotesB = f.votesB + (side === 'B' ? 1 : f.userVote === 'B' ? -1 : 0);

    setFights((prev) => ({
      ...prev,
      [chatId]: { ...f, votesA: nextVotesA, votesB: nextVotesB, userVote: side },
    }));
    if (firebaseUser) {
      void voteFightInDb(firebaseUser.uid, f.id, nextVotesA, nextVotesB, side);
    }
  };

  const handleRunNextFightRound = async (chatId: string) => {
    const f = fights[chatId];
    if (!f || f.rounds.length === 0) return;
    const nextNum = f.rounds.length + 1;
    const base = f.rounds[0];

    let sideAArg = `Round ${nextNum} rebuttal: Paying €55 each buys certainty before Tuesday’s 10:00 inspection and frees Sunday evening for packing and meter photos.`;
    let sideBArg = `Round ${nextNum} rebuttal: Dividing the flat into 4 zones takes under 2.5 hours, keeps €220 in everyone’s pocket, and we already have cleaning supplies on hand.`;

    if (firebaseUser) {
      showToast(`Running Round ${nextNum} with Gemini…`);
      const res = await requestFightTurn({
        chatId,
        topic: f.topic,
        roundNumber: nextNum,
        sideA: {
          aiId: base.sideA.aiId,
          aiName: base.sideA.aiName,
          ownerName: base.sideA.ownerName,
          pattern: base.sideA.pattern,
        },
        sideB: {
          aiId: base.sideB.aiId,
          aiName: base.sideB.aiName,
          ownerName: base.sideB.ownerName,
          pattern: base.sideB.pattern,
        },
        previousRounds: f.rounds.map((r) => ({
          roundNumber: r.roundNumber,
          sideAArgument: r.sideA.argument,
          sideBArgument: r.sideB.argument,
        })),
      });
      if (!res.ok) {
        showToast(res.message);
        return;
      }
      sideAArg = res.data.sideAArgument;
      sideBArg = res.data.sideBArgument;
    }

    const nextRounds = [
      ...f.rounds,
      {
        id: `r-${Date.now()}`,
        roundNumber: nextNum,
        sideA: { ...base.sideA, argument: sideAArg },
        sideB: { ...base.sideB, argument: sideBArg },
      },
    ];
    setFights((prev) => ({
      ...prev,
      [chatId]: { ...f, rounds: nextRounds },
    }));
    if (firebaseUser) {
      void appendFightRoundInDb(firebaseUser.uid, f.id, nextRounds);
    }
  };

  const handleStartNewFight = async (chatId: string, topic: string) => {
    let sideAArg = `Opening case for option A on “${topic}”: prioritise predictability, low coordination overhead, and clear deadlines everyone can sign off on today.`;
    let sideBArg = `Opening case for option B on “${topic}”: optimise for lower total cost and fairness per person based on actual usage rather than flat assumptions.`;

    if (firebaseUser) {
      showToast('Starting live AI Fight with Gemini…');
      const res = await requestFightTurn({
        chatId,
        topic,
        roundNumber: 1,
        sideA: { aiId: 'atlas', aiName: 'Atlas', ownerName: 'You', pattern: 'atlas' },
        sideB: { aiId: 'ledger', aiName: 'Ledger', ownerName: 'Daniel Okafor', pattern: 'ledger' },
        previousRounds: [],
      });
      if (!res.ok) {
        showToast(res.message);
        return;
      }
      sideAArg = res.data.sideAArgument;
      sideBArg = res.data.sideBArgument;
    }

    const session: FightSession = {
      id: `fight-${Date.now()}`,
      chatId,
      topic,
      status: 'live',
      votesA: 0,
      votesB: 0,
      userVote: null,
      rounds: [
        {
          id: `fr-${Date.now()}`,
          roundNumber: 1,
          sideA: {
            aiId: 'atlas',
            aiName: 'Atlas',
            ownerName: 'You',
            pattern: 'atlas',
            argument: sideAArg,
          },
          sideB: {
            aiId: 'ledger',
            aiName: 'Ledger',
            ownerName: 'Daniel Okafor',
            pattern: 'ledger',
            argument: sideBArg,
          },
        },
      ],
    };

    setFights((prev) => ({ ...prev, [chatId]: session }));
    if (firebaseUser) {
      void saveFightSessionInDb(firebaseUser.uid, session);
    }
    showToast('Started new AI fight');
  };

  const handleToggleGroupRule = (chatId: string, key: 'requireConsent') => {
    let updatedRules: ChatThread['rules'] | undefined;
    setChats((prev) =>
      prev.map((c) => {
        if (c.id !== chatId || !c.rules) return c;
        updatedRules = { ...c.rules, [key]: !c.rules[key] };
        return { ...c, rules: updatedRules };
      })
    );
    if (firebaseUser && updatedRules) {
      void updateChatRulesInDb(firebaseUser.uid, chatId, updatedRules);
    }
  };

  const handleChangeAppearance = (patch: Partial<AppearanceSettings>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAppearanceSettings(next);
      return next;
    });
  };

  const handleChangeTheme = (nextTheme: ThemeMode) => {
    handleChangeAppearance({ theme: nextTheme });
  };

  const handleCompleteFirstRunSetup = async (payload: {
    displayName: string;
    username: string;
    confirmAdult: boolean;
    tz?: string;
  }) => {
    setSetupBusy(true);
    setSetupError(null);
    let browserTz = payload.tz;
    if (!browserTz) {
      try {
        browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        browserTz = 'UTC';
      }
    }
    const res = await submitProfileSetup({ ...payload, tz: browserTz });
    setSetupBusy(false);

    if (!res.ok) {
      if (res.code === 'username_taken') {
        setSetupError('That username is already taken. Try another one.');
      } else if (res.code === 'adult_required') {
        setSetupError('You must confirm you are 18 or older to use HAI.');
      } else if (res.code === 'already_setup' && firebaseUser) {
        void loadAccountFromServer(firebaseUser);
      } else {
        setSetupError(res.message || 'Could not complete setup.');
      }
      return;
    }

    const { profile: serverProfile, plan, privacy, notifications } = res.data;
    const nameParts = serverProfile.displayName.trim().split(/\s+/);
    setUserPlan(plan);
    setPrivacySettings(privacy);
    setNotificationSettings(notifications);
    setProfile((prev) => ({
      ...prev,
      name: serverProfile.displayName,
      firstName: nameParts[0] || serverProfile.displayName,
      lastName: nameParts.slice(1).join(' '),
      username: `@${serverProfile.username}`,
      avatarUrl: serverProfile.photoUrl ?? '',
      avatarMediaId: serverProfile.avatarMediaId ?? null,
      email: firebaseUser?.email || prev.email,
    }));
    setMeStatus('ready');
    showToast('Welcome to HAI');
  };

  const handleUpdateProfile = async (next: { displayName: string; photoUrl?: string | null }) => {
    if (sampleMode || !firebaseUser) {
      setProfile((p) => ({
        ...p,
        name: next.displayName,
        ...(next.photoUrl !== undefined
          ? { avatarUrl: next.photoUrl ?? '', avatarMediaId: next.photoUrl === null ? null : p.avatarMediaId }
          : {}),
      }));
      showToast('Profile saved');
      return;
    }

    const res = await updateUserProfile(next);
    if (!res.ok) {
      showToast(res.message || 'Could not save profile');
      return;
    }

    const updated = res.data.profile;
    const nameParts = updated.displayName.trim().split(/\s+/);
    setProfile((prev) => ({
      ...prev,
      name: updated.displayName,
      firstName: nameParts[0] || updated.displayName,
      lastName: nameParts.slice(1).join(' '),
      username: `@${updated.username}`,
      avatarUrl: updated.photoUrl ?? '',
      avatarMediaId: updated.avatarMediaId ?? null,
    }));
    showToast('Profile saved');
  };

  // Task 24: Upload a profile avatar via POST /api/media + POST /api/profile/avatar
  const handleUploadAvatar = async (
    file: File
  ): Promise<{ ok: boolean; message?: string }> => {
    if (sampleMode || !firebaseUser) {
      return { ok: false, message: 'Sign in with storage configured to upload a profile photo.' };
    }
    if (!mediaEnabled) {
      return { ok: false, message: 'Image uploads are not configured on this server.' };
    }
    if (!isOnline) {
      return { ok: false, message: 'You are offline. Reconnect to upload a photo.' };
    }
    const uploadRes = await uploadMediaApi(file);
    if (!uploadRes.ok) {
      return { ok: false, message: uploadRes.message || 'Could not upload photo.' };
    }
    const avatarRes = await setProfileAvatarApi(uploadRes.data.mediaId);
    if (!avatarRes.ok) {
      return { ok: false, message: avatarRes.message || 'Could not save profile photo.' };
    }
    setProfile((prev) => ({
      ...prev,
      avatarUrl: '',
      avatarMediaId: avatarRes.data.avatarMediaId,
    }));
    showToast('Profile photo updated');
    return { ok: true };
  };

  const handleUpdatePrivacy = async (patch: PrivacySettingsPatch) => {
    const previous = privacySettings;
    setPrivacySettings((prev) => ({ ...prev, ...patch }));
    if (sampleMode || !firebaseUser) {
      showToast('Privacy settings updated');
      return;
    }

    if (!isOnline) {
      await outbox.enqueueSetting({ kind: 'privacy', patch });
      showToast('Offline — privacy change queued');
      return;
    }

    setSavingSettingsSection('privacy');
    const res = await updatePrivacySettings(patch);
    setSavingSettingsSection(null);
    if (!res.ok) {
      setPrivacySettings(previous);
      showToast(res.message || 'Could not update privacy settings');
      return;
    }
    setPrivacySettings(res.data.privacy);
    showToast('Privacy settings saved');
  };

  const handleUpdateNotifications = async (patch: NotificationSettingsPatch) => {
    const previous = notificationSettings;
    setNotificationSettings((prev) => ({
      ...prev,
      ...patch,
      quietHours: patch.quietHours ? { ...patch.quietHours } : prev.quietHours,
    }));
    if (sampleMode || !firebaseUser) {
      showToast('Notification settings updated');
      return;
    }

    if (!isOnline) {
      await outbox.enqueueSetting({ kind: 'notifications', patch });
      showToast('Offline — notification change queued');
      return;
    }

    setSavingSettingsSection('notifications');
    const res = await updateNotificationSettings(patch);
    setSavingSettingsSection(null);
    if (!res.ok) {
      setNotificationSettings(previous);
      showToast(res.message || 'Could not update notification settings');
      return;
    }
    setNotificationSettings(res.data.notifications);
    showToast('Notification settings saved');
  };

  const handleTriggerMessageAction = (actionType: ChatMessage['actionType']) => {
    if (actionType === 'consent-sage') setConsentOpen(true);
    if (actionType === 'raise-orbit') {
      const orbit = ais.find((a) => a.id === 'orbit');
      if (orbit) setLimitModalAi(orbit);
    }
    if (actionType === 'fix-pixel' || actionType === 'retry-pixel') {
      const pixel = ais.find((a) => a.id === 'pixel');
      if (pixel) setFixKeyModalAi(pixel);
    }
  };

  // Task 22: Reports, mute AI, blocks, leave-and-block handlers
  const handleSubmitReport = async (payload: {
    targetType: ReportTargetType;
    targetId: string;
    chatId: string | null;
    reason: ReportReason;
    includeLast5: boolean;
    tellOwner: boolean;
  }): Promise<{ ok: boolean; confirmation?: string; mutedAi?: boolean; error?: string }> => {
    if (sampleMode || !firebaseUser) {
      let mutedAi = false;
      if (payload.targetType === 'ai' && payload.chatId) {
        mutedAi = true;
        setChats((prev) =>
          prev.map((c) => {
            if (c.id !== payload.chatId) return c;
            const cur = c.mutedAiIds ?? [];
            return {
              ...c,
              mutedAiIds: cur.includes(payload.targetId) ? cur : [...cur, payload.targetId],
            };
          })
        );
      }
      return { ok: true, confirmation: "We'll review it", mutedAi };
    }

    const res = await createReportApi(payload);
    if (!res.ok) {
      return { ok: false, error: res.message || 'Could not submit report.' };
    }
    if (res.data.mutedAi && payload.chatId && payload.targetType === 'ai') {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== payload.chatId) return c;
          const cur = c.mutedAiIds ?? [];
          return {
            ...c,
            mutedAiIds: cur.includes(payload.targetId) ? cur : [...cur, payload.targetId],
          };
        })
      );
    }
    return {
      ok: true,
      confirmation: res.data.confirmation || "We'll review it",
      mutedAi: res.data.mutedAi,
    };
  };

  const handleMuteChatAi = async (chatId: string, aiId: string, on: boolean): Promise<boolean> => {
    if (sampleMode || !firebaseUser) {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const cur = c.mutedAiIds ?? [];
          const next = on ? (cur.includes(aiId) ? cur : [...cur, aiId]) : cur.filter((id) => id !== aiId);
          return { ...c, mutedAiIds: next };
        })
      );
      showToast(on ? 'AI muted in this chat' : 'AI unmuted in this chat');
      return true;
    }

    const res = await muteChatAiApi(chatId, { aiId, on });
    if (!res.ok) {
      showToast(res.message || 'Could not update mute setting');
      return false;
    }
    setChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, mutedAiIds: res.data.mutedAiIds } : c))
    );
    showToast(on ? 'AI muted in this chat' : 'AI unmuted in this chat');
    return true;
  };

  const handleConfirmBlock = async (target: BlockAndReportTarget): Promise<boolean> => {
    if (sampleMode || !firebaseUser) {
      const nextItem: BlockEntryItem = {
        id: target.targetId,
        targetType: target.targetType,
        targetId: target.targetId,
        targetName: target.targetName,
        targetUsername: null,
        createdAtMs: Date.now(),
      };
      setBlockedItems((prev) => [nextItem, ...prev.filter((b) => b.targetId !== target.targetId)]);
      if (target.targetType === 'chat') {
        setChats((prev) => prev.filter((c) => c.id !== target.targetId));
        setSelectedChatId((prev) => (prev === target.targetId ? null : prev));
        showToast('Left and blocked group');
      } else if (target.targetType === 'ai') {
        showToast(`${target.targetName} blocked everywhere`);
      } else {
        showToast(`${target.targetName} blocked`);
      }
      return true;
    }

    if (target.targetType === 'chat') {
      const res = await leaveAndBlockGroupApi(target.targetId);
      if (!res.ok) {
        showToast(res.message || 'Could not leave and block group');
        return false;
      }
      setChats((prev) => prev.filter((c) => c.id !== target.targetId));
      setSelectedChatId((prev) => (prev === target.targetId ? null : prev));
      void refreshBlocks();
      showToast('Left and blocked group');
      return true;
    }

    const payload =
      target.targetType === 'user' ? { uid: target.targetId } : { aiId: target.targetId };
    const res = await createBlockApi(payload);
    if (!res.ok) {
      showToast(res.message || 'Could not block');
      return false;
    }
    setBlockedItems((prev) => [
      res.data.item,
      ...prev.filter((b) => b.targetId !== res.data.item.targetId),
    ]);
    showToast(
      target.targetType === 'ai'
        ? `${target.targetName} blocked everywhere`
        : `${target.targetName} blocked`
    );
    return true;
  };

  const handleUnblockTarget = async (targetId: string): Promise<boolean> => {
    if (sampleMode || !firebaseUser) {
      setBlockedItems((prev) => prev.filter((b) => b.targetId !== targetId));
      showToast('Unblocked');
      return true;
    }

    const res = await deleteBlockApi(targetId);
    if (!res.ok) {
      showToast(res.message || 'Could not unblock');
      return false;
    }
    setBlockedItems((prev) => prev.filter((b) => b.targetId !== targetId));
    showToast('Unblocked');
    return true;
  };

  const handleExportProfile = async (): Promise<
    { ok: true; data: ExportProfileResponse } | { ok: false; message: string }
  > => {
    if (sampleMode || !firebaseUser) {
      if (sampleExportsUsedRef.current >= EXPORTS_PER_DAY) {
        return {
          ok: false,
          message: `You can export your data up to ${EXPORTS_PER_DAY} times per day. Try again tomorrow.`,
        };
      }
      sampleExportsUsedRef.current += 1;
      const sampleData: ExportProfileResponse = {
        exportedAt: new Date().toISOString(),
        note: EXPORT_DATA_COPY,
        profile: {
          uid: 'sample_me',
          displayName: profile.name,
          username: profile.username.replace(/^@/, ''),
          photoUrl: profile.avatarUrl || null,
          plan: userPlan,
          tz: userTz,
          createdAt: new Date().toISOString(),
        },
        privacy: privacySettings,
        notifications: notificationSettings,
        ais: ais
          .filter((a) => a.isMine)
          .map((a) => ({
            id: a.id,
            name: a.name,
            role: a.role,
            about: a.about || '',
            provider: a.provider || 'hai',
            model: a.model,
            dailyLimit: a.dailyLimit,
            warnAtPercent: a.warnAtPercent ?? 85,
            maxTokens: 1024,
            memoryDefault: Boolean(a.memoryDefault),
            defaultTrigger: a.defaultTrigger || 'mention',
            whoCanAsk: a.whoCanAsk || 'me',
            personalityId: a.personalityId || 'concise',
            status: a.status,
          })),
        personalities: personalities
          .filter((p) => !p.builtin)
          .map((p) => ({
            id: p.id,
            name: p.name,
            description: p.desc,
            instructions: p.instructions,
          })),
        blocks: blockedItems.map((b) => ({
          targetType: b.targetType,
          targetId: b.targetId,
          targetName: b.targetName,
          createdAt: new Date(b.createdAtMs).toISOString(),
        })),
        memories: [],
        exportsUsedToday: sampleExportsUsedRef.current,
        exportsLimitPerDay: EXPORTS_PER_DAY,
      };
      return { ok: true, data: sampleData };
    }

    const res = await exportProfileDataApi();
    if (!res.ok) {
      return { ok: false, message: res.message || 'Could not export profile data.' };
    }
    return { ok: true, data: res.data };
  };

  const handleExportChat = async (
    chatId: string,
    after?: string | null
  ): Promise<{ ok: true; data: ExportChatResponse } | { ok: false; message: string }> => {
    if (sampleMode || !firebaseUser) {
      if (sampleExportsUsedRef.current >= EXPORTS_PER_DAY) {
        return {
          ok: false,
          message: `You can export your data up to ${EXPORTS_PER_DAY} times per day. Try again tomorrow.`,
        };
      }
      sampleExportsUsedRef.current += 1;
      const targetChat = chats.find((c) => c.id === chatId);
      const msgs = messagesByChat[chatId] ?? [];
      const sampleChatExport: ExportChatResponse = {
        exportedAt: new Date().toISOString(),
        chat: {
          id: chatId,
          kind: targetChat?.kind ?? 'group',
          title: targetChat?.name ?? 'Chat',
        },
        messages: msgs
          .filter((m) => !m.deletedAtMs && m.type !== 'limit-notice' && m.type !== 'error-notice')
          .map((m) => ({
            id: m.id,
            createdAt: m.createdAtMs ? new Date(m.createdAtMs).toISOString() : null,
            editedAt: m.editedAtMs ? new Date(m.editedAtMs).toISOString() : null,
            sender: {
              id: m.senderId,
              name: m.senderDeleted ? 'Deleted account' : m.senderName,
              isAi: m.type === 'ai',
              ...(m.type === 'ai' ? { aiId: m.aiId, aiName: m.aiName || m.senderName } : {}),
            },
            blocks: m.text ? [{ type: 'text' as const, text: m.text }] : [],
          })),
        memories: [],
        nextCursor: null,
        hasMore: false,
        exportsUsedToday: sampleExportsUsedRef.current,
        exportsLimitPerDay: EXPORTS_PER_DAY,
      };
      return { ok: true, data: sampleChatExport };
    }

    const res = await exportChatDataApi(chatId, after);
    if (!res.ok) {
      return { ok: false, message: res.message || 'Could not export chat.' };
    }
    return { ok: true, data: res.data };
  };

  const handleRequestAccountDeletion = async (payload: {
    confirm: 'DELETE';
    alsoDeleteMessages: boolean;
  }): Promise<{ ok: true } | { ok: false; message: string }> => {
    if (sampleMode || !firebaseUser) {
      const scheduledIso = new Date(
        Date.now() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000
      ).toISOString();
      setPendingDeletionAt(scheduledIso);
      showToast('Account scheduled for deletion');
      return { ok: true };
    }

    const res = await requestAccountDeletionApi(payload);
    if (!res.ok) {
      return { ok: false, message: res.message || 'Could not schedule account deletion.' };
    }
    setPendingDeletionAt(res.data.deleteAt);
    showToast('Account scheduled for deletion');
    return { ok: true };
  };

  const handleCancelAccountDeletion = async () => {
    setCancelDeletionBusy(true);
    setCancelDeletionError(null);
    try {
      if (sampleMode || !firebaseUser) {
        setPendingDeletionAt(null);
        showToast('Account deletion cancelled');
        return;
      }
      const res = await cancelAccountDeletionApi();
      if (!res.ok) {
        setCancelDeletionError(res.message || 'Could not cancel account deletion.');
        return;
      }
      setPendingDeletionAt(null);
      showToast('Welcome back — your account is active');
      await loadAccountFromServer(firebaseUser);
    } finally {
      setCancelDeletionBusy(false);
    }
  };

  const handleExitAdminRoute = () => {
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
    setIsAdminRoute(false);
  };

  // Developer-only data model test panel (?dev=1 in dev mode only)
  if (devMode) {
    return <DataModelDevPanel />;
  }

  // Task 22: Minimal /admin Reports moderation page (never linked from normal navigation)
  if (isAdminRoute) {
    if (!authReady) {
      return (
        <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--fg)] gap-2">
          <p className="text-[22px] font-bold tracking-tight">HAI</p>
          <p className="text-[13px] text-[var(--fg2)]">Checking access…</p>
        </div>
      );
    }
    return (
      <AdminReportsPage
        isSignedIn={Boolean(firebaseUser)}
        onSignInGoogle={() => void handleSignInGoogle()}
        onExitAdmin={handleExitAdminRoute}
      />
    );
  }

  // Strict Auth Gate:
  // - In dev with ?sample=1, show the sample workspace matching the approved UI directly.
  // - Otherwise wait for Firebase auth resolution and show the HAI website/sign-in screen until signed in.
  if (!sampleMode && !authReady) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--fg)] gap-2">
        <p className="text-[22px] font-bold tracking-tight">HAI</p>
        <p className="text-[13px] text-[var(--fg2)]">Checking your session…</p>
      </div>
    );
  }

  if (!sampleMode && !firebaseUser) {
    return (
      <LandingPage
        theme={theme}
        authBusy={authBusy}
        authError={authError}
        onSignInGoogle={() => void handleSignInGoogle()}
        onToggleTheme={() => handleChangeTheme(theme === 'dark' ? 'light' : 'dark')}
      />
    );
  }

  if (!sampleMode && firebaseUser && (meStatus === 'idle' || meStatus === 'loading')) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--fg)] gap-2">
        <p className="text-[22px] font-bold tracking-tight">HAI</p>
        <p className="text-[13px] text-[var(--fg2)]">Loading your profile…</p>
      </div>
    );
  }

  if (!sampleMode && firebaseUser && meStatus === 'needs_setup') {
    const suggestedName = firebaseUser.displayName?.trim() || 'HAI Member';
    const suggestedUsername = (firebaseUser.email?.split('@')[0] || suggestedName)
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 20);
    return (
      <FirstRunSetup
        initialDisplayName={suggestedName}
        initialUsername={suggestedUsername}
        email={firebaseUser.email || ''}
        busy={setupBusy}
        error={setupError}
        onSubmit={(payload) => void handleCompleteFirstRunSetup(payload)}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (!sampleMode && firebaseUser && meStatus === 'suspended') {
    return (
      <main className="min-h-[100dvh] w-full flex items-center justify-center bg-[var(--surface)] text-[var(--fg)] px-4">
        <div className="w-full max-w-[400px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 space-y-4">
          <div>
            <p className="text-[13px] font-bold">HAI</p>
            <h1 className="text-[18px] font-semibold mt-1">Account suspended</h1>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              {meError || 'This account has been suspended and can no longer access HAI.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full h-9 rounded-[10px] border border-[var(--line)] text-[13.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </main>
    );
  }

  // Task 23: Finalized deleted account screen
  if (!sampleMode && firebaseUser && meStatus === 'deleted') {
    return (
      <main className="min-h-[100dvh] w-full flex items-center justify-center bg-[var(--surface)] text-[var(--fg)] px-4">
        <div className="w-full max-w-[400px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 space-y-4">
          <div>
            <p className="text-[13px] font-bold">HAI</p>
            <h1 className="text-[18px] font-semibold mt-1">Account deleted</h1>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              {meError || 'This account has been permanently deleted.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full h-9 rounded-[10px] border border-[var(--line)] text-[13.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </main>
    );
  }

  // Task 23: Grace-period screen shown when signing in while pending_deletion
  if (pendingDeletionAt) {
    return (
      <PendingDeletionScreen
        deleteAt={pendingDeletionAt}
        cancelling={cancelDeletionBusy}
        error={cancelDeletionError}
        onKeepAccount={() => void handleCancelAccountDeletion()}
        onSignOut={() => {
          setPendingDeletionAt(null);
          void handleSignOut();
        }}
      />
    );
  }

  if (!sampleMode && firebaseUser && meStatus === 'error') {
    return (
      <main className="min-h-[100dvh] w-full flex items-center justify-center bg-[var(--surface)] text-[var(--fg)] px-4">
        <div className="w-full max-w-[400px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] p-6 space-y-4">
          <div>
            <p className="text-[13px] font-bold">HAI</p>
            <h1 className="text-[18px] font-semibold mt-1">Could not reach your account</h1>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              {meError || 'Please check your connection and try again.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAccountFromServer(firebaseUser)}
              className="flex-1 h-9 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="h-9 px-3.5 rounded-[10px] border border-[var(--line)] text-[13.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <HaiShell
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setActiveTab(tab);
        if (tab !== 'chats') setMobileChatOpen(false);
      }}
      totalUnread={summary.totalUnreadMessages}
      pendingApprovals={summary.pendingApprovalsCount}
      suppressBadges={badgesSuppressed}
      profile={profile}
      theme={theme}
      onToggleTheme={() => handleChangeTheme(theme === 'dark' ? 'light' : 'dark')}
      hideMobileBar={activeTab === 'chats' && mobileChatOpen}
      offline={!isOnline}
      overlays={
        <>
          <ApprovalsSheet
            open={approvalsOpen}
            approvals={approvals}
            onClose={() => setApprovalsOpen(false)}
            onApprove={(id, always) => void handleApproveRequest(id, always)}
            onDismiss={handleDismissRequest}
            onJumpToChat={handleJumpToApprovalChat}
          />

          <ConsentSheet
            open={consentOpen}
            target={consentTarget}
            busy={consentBusy}
            onClose={() => {
              setConsentOpen(false);
              setConsentTarget(null);
            }}
            onDecide={handleConsentDecision}
          />

          <ChooseAiSheet
            open={chooseAiOpen}
            chats={chats.map((c) => ({
              id: c.id,
              name: c.name,
              kind: c.kind,
              members: c.members,
              onlyAdminsAddAIs: c.rules?.onlyAdminsAddAIs,
              myRole: c.myRole,
            }))}
            defaultChatId={chooseAiChatId ?? selectedChat?.id ?? null}
            myAis={ais.filter((a) => a.isMine)}
            busy={chooseAiBusy}
            error={chooseAiError}
            onClose={() => {
              setChooseAiOpen(false);
              setChooseAiError(null);
            }}
            onAddAi={handleAddAiToChat}
            onOpenCreateAi={() => setCreateAiOpen(true)}
          />

          <BlockBuilderSheet
            open={blockBuilderOpen}
            onClose={() => setBlockBuilderOpen(false)}
            onSendBlock={(blk, intro) => void handleSendBlock(blk, intro)}
            myAis={ais.filter((a) => a.isMine)}
            chatKind={selectedChat?.kind}
            humanMembers={selectedChat?.members.filter((m) => !m.isAi) ?? []}
            currentUid={firebaseUser?.uid ?? 'me'}
            onStartGame={!sampleMode && !devMode && firebaseUser ? handleStartGame : undefined}
            onDraftBlocksWithAi={handleDraftBlocksWithAi}
            mediaEnabled={mediaEnabled}
            onUploadAndSendImage={handleUploadAndSendImage}
            onAcceptDraftBlocks={(blocks) => {
              if (!selectedChat) return;
              setPendingDraftBlocksByChat((prev) => ({
                ...prev,
                [selectedChat.id]: blocks,
              }));
              showToast('Placed drafted blocks in composer');
            }}
          />

          <AiInspectorSheet
            message={inspectedAiMessage}
            chatAiMember={
              inspectedAiMessage && selectedChat
                ? selectedChat.members.find(
                    (m) => m.isAi && (m.id === inspectedAiMessage.aiId || m.name === inspectedAiMessage.aiName)
                  ) ?? null
                : null
            }
            isOwner={Boolean(
              inspectedAiMessage &&
                ((inspectedAiMessage.aiId &&
                  ais.some((a) => a.id === inspectedAiMessage.aiId && a.isMine)) ||
                  (firebaseUser && inspectedAiMessage.senderId === firebaseUser.uid))
            )}
            isMuted={Boolean(
              inspectedAiMessage?.aiId &&
                selectedChat?.mutedAiIds?.includes(inspectedAiMessage.aiId)
            )}
            onLoadAiCard={handleLoadAiCard}
            onOpenAiSettings={(aiId) => {
              setPendingAiSettingsId(aiId);
              setActiveTab('ais');
            }}
            onOpenMuteAi={(aiId, aiName, currentlyMuted) => {
              if (!selectedChat) return;
              setMuteAiSheetTarget({
                chatId: selectedChat.id,
                aiId,
                aiName,
                currentlyMuted,
              });
            }}
            onOpenBlockOrReportAi={(aiId, aiName) => {
              if (!selectedChat) return;
              setBlockAndReportTarget({
                targetType: 'ai',
                targetId: aiId,
                targetName: aiName,
                chatId: selectedChat.id,
                alreadyBlocked: blockedAiIds.has(aiId),
              });
            }}
            onClose={() => setInspectedAiMessage(null)}
          />

          <ReportSheet
            target={reportSheetTarget}
            onClose={() => setReportSheetTarget(null)}
            onSubmitReport={handleSubmitReport}
          />

          <MuteAiSheet
            target={muteAiSheetTarget}
            onClose={() => setMuteAiSheetTarget(null)}
            onConfirmMute={handleMuteChatAi}
          />

          <BlockAndReportSheet
            target={blockAndReportTarget}
            onClose={() => setBlockAndReportTarget(null)}
            onConfirmBlock={handleConfirmBlock}
            onUnblock={handleUnblockTarget}
            onOpenReport={(rep) => setReportSheetTarget(rep)}
          />

          <ExportDataSheet
            open={exportDataOpen}
            onClose={() => setExportDataOpen(false)}
            chats={chats}
            onExportProfile={handleExportProfile}
            onExportChat={handleExportChat}
          />

          <DeleteAccountSheet
            open={deleteAccountOpen}
            onClose={() => setDeleteAccountOpen(false)}
            onConfirmDelete={handleRequestAccountDeletion}
          />

          <LimitSheet
            ai={limitModalAi}
            onClose={() => setLimitModalAi(null)}
            onSaveLimit={handleSaveLimit}
          />

          <FixKeySheet
            ai={fixKeyModalAi}
            availableKeys={availableKeys}
            busy={aiBusy}
            onClose={() => setFixKeyModalAi(null)}
            onReplaceKey={handleReplaceKey}
            onAddAndLinkKey={handleAddAndLinkKey}
            onLinkExistingKey={handleLinkExistingKey}
          />

          <AddKeySheet
            open={addKeySheetOpen}
            defaultProvider={addKeyDefaultProvider}
            keyCount={availableKeys.length}
            busy={aiBusy}
            onClose={() => {
              setAddKeySheetOpen(false);
              addKeyOnCreatedRef.current = null;
            }}
            onSaveKey={handleAddKey}
          />

          <CreateAiSheet
            open={createAiOpen}
            userPlan={userPlan}
            activeAiCount={ais.filter((a) => a.isMine).length}
            personalities={personalitiesWithLiveCounts}
            availableKeys={availableKeys}
            busy={aiBusy}
            onClose={() => setCreateAiOpen(false)}
            onCreateAi={handleCreateAi}
            onOpenAddKey={(prov, onCreated) => openAddKeySheet(prov, onCreated)}
          />

          <CreateProjectSheet
            open={createProjectOpen}
            chats={chats.map((c) => ({ id: c.id, name: c.name, kind: c.kind }))}
            defaultChatId={createProjectDefaultChatId}
            busy={projectBusy}
            onClose={() => {
              setCreateProjectOpen(false);
              setCreateProjectDefaultChatId(null);
            }}
            onCreate={(payload) => handleCreateProject(payload)}
          />

          <ChatMenuSheet
            open={chatMenuOpen}
            archivedCount={archivedCount}
            unreadCount={summary.unreadChatsCount}
            onClose={() => setChatMenuOpen(false)}
            onOpenNewDm={() => {
              setNewChatInitialKind('dm');
              setNewChatOpen(true);
            }}
            onOpenNewGroup={() => {
              setNewChatInitialKind('group');
              setNewChatOpen(true);
            }}
            onOpenJoinCode={() => {
              setJoinCodeError(null);
              setJoinCodeOpen(true);
            }}
            onOpenAddAiToChat={() => {
              setChooseAiError(null);
              setChooseAiChatId(selectedChat?.kind !== 'ai' ? selectedChat?.id ?? null : null);
              setChooseAiOpen(true);
            }}
            onMarkAllRead={() => void handleMarkAllRead()}
            onStartSelectMode={() => {
              setSelectMode(true);
              setSelectedChatIds([]);
            }}
            onOpenArchived={() => setViewingArchived(true)}
          />

          <JoinWithCodeSheet
            open={joinCodeOpen}
            busy={joinCodeBusy}
            error={joinCodeError}
            onClose={() => {
              setJoinCodeOpen(false);
              setJoinCodeError(null);
            }}
            onJoin={handleJoinWithCode}
          />

          <NewChatPickerSheet
            open={newChatOpen}
            initialKind={newChatInitialKind}
            busy={creatingChatBusy}
            onClose={() => setNewChatOpen(false)}
            onLookupUsername={handleLookupUsername}
            onCreateDirect={handleCreateDirectChat}
            onCreateGroup={handleCreateGroupChat}
          />

          <EditProfileSheet
            open={editProfileOpen}
            profile={profile}
            mediaEnabled={mediaEnabled}
            onUploadAvatar={handleUploadAvatar}
            onClose={() => setEditProfileOpen(false)}
            onSave={(next) => void handleUpdateProfile(next)}
          />

          <AnimatePresence>
            {toast && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.16 }}
                role="status"
                aria-live="polite"
                className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[13px] font-medium shadow-lg pointer-events-none"
              >
                {toast}
              </motion.div>
            )}
          </AnimatePresence>
        </>
      }
    >
      {activeTab === 'chats' && (
        <>
          <div className={`${mobileChatOpen ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full`}>
            <ChatListPane
              chats={filteredChats}
              selectedChatId={selectedChat?.id ?? null}
              activeFilter={chatFilter}
              searchQuery={searchQuery}
              unreadChatsCount={summary.unreadChatsCount}
              attentionCount={summary.attentionChatsCount}
              pendingApprovalsCount={summary.pendingApprovalsCount}
              suppressBadges={badgesSuppressed}
              archivedCount={archivedCount}
              viewingArchived={viewingArchived}
              selectMode={selectMode}
              selectedIds={selectedChatIds}
              onSelectChat={handleSelectChat}
              onChangeFilter={setChatFilter}
              onChangeSearch={setSearchQuery}
              onOpenApprovals={() => setApprovalsOpen(true)}
              onOpenNewChat={() => {
                setNewChatInitialKind('dm');
                setNewChatOpen(true);
              }}
              onOpenMenu={() => setChatMenuOpen(true)}
              onToggleArchivedView={(open) => setViewingArchived(open)}
              onToggleSelectId={handleToggleSelectChatId}
              onExitSelectMode={() => {
                setSelectMode(false);
                setSelectedChatIds([]);
              }}
              onBulkUpdatePrefs={handleBulkUpdatePrefs}
              isSignedIn={Boolean(firebaseUser)}
              authBusy={authBusy}
              onSignInGoogle={() => void handleSignInGoogle()}
            />
          </div>

          <div
            className={`${
              mobileChatOpen ? 'flex' : 'hidden md:flex'
            } flex-1 min-w-0 h-full overflow-hidden`}
          >
            {selectedChat ? (
              <ConversationPane
                chat={selectedChat}
                messages={activeMessages}
                ais={ais}
                linkedProject={linkedProject}
                linkedProjects={linkedProjects}
                fight={fights[selectedChat.id]}
                aiEnabled={aiEnabled}
                activeAiId={activeAiId}
                personality={personality}
                learningEnabled={learningEnabled}
                isAiResponding={respondingAi?.chatId === selectedChat.id}
                respondingAiName={respondingAi?.aiName}
                onBackMobile={() => setMobileChatOpen(false)}
                onToggleAiEnabled={() => {
                  setAiEnabled((v) => {
                    const next = !v;
                    writeStoredChatChoice(selectedChat.id, { aiEnabled: next });
                    return next;
                  });
                }}
                onSelectActiveAi={(nextAiId) => {
                  setActiveAiId(nextAiId);
                  writeStoredChatChoice(selectedChat.id, { activeAiId: nextAiId });
                }}
                onSelectPersonality={(nextPers) => {
                  setPersonality(nextPers);
                  writeStoredChatChoice(selectedChat.id, { personality: nextPers });
                }}
                onToggleLearning={() => {
                  setLearningEnabled((v) => {
                    const next = !v;
                    writeStoredChatChoice(selectedChat.id, { learning: next });
                    return next;
                  });
                }}
                onStopAi={handleStopAi}
                liveRuns={liveRunsByChat[selectedChat.id] ?? []}
                onStopRun={(runId) => void handleStopRun(selectedChat.id, runId)}
                ownerNotices={ownerNotices.filter((n) => !dismissedNoticeIds[n.id])}
                onNoticeAction={handleNoticeAction}
                onDismissNotice={handleDismissNotice}
                personalities={personalitiesWithLiveCounts}
                selectedPersonalityId={selectedPersonalityId}
                onSelectPersonalityId={(pId, pName) => {
                  setSelectedPersonalityId(pId);
                  writeStoredChatChoice(selectedChat.id, { personalityId: pId });
                  const asLegacy = (
                    ['Planner', 'Concise', 'Critical', 'Creative', 'Warm'] as const
                  ).find((name) => name.toLowerCase() === pName.toLowerCase());
                  if (asLegacy) {
                    setPersonality(asLegacy);
                    writeStoredChatChoice(selectedChat.id, { personality: asLegacy });
                  }
                }}
                pendingDraftBlocks={pendingDraftBlocksByChat[selectedChat.id] ?? []}
                onSendPendingDraftBlocks={() => void handleSendPendingDraftBlocks(selectedChat.id)}
                onClearPendingDraftBlocks={() =>
                  setPendingDraftBlocksByChat((prev) => {
                    const next = { ...prev };
                    delete next[selectedChat.id];
                    return next;
                  })
                }
                onSendMessage={(txt) => void handleSendMessage(txt)}
                onOpenBlockBuilder={() => setBlockBuilderOpen(true)}
                onVote={(mId, optId) => void handleVote(mId, optId)}
                onCloseVote={(mId) => void handleCloseVote(mId)}
                onToggleTask={(mId, tId, pId) => void handleToggleTask(mId, tId, pId)}
                onAssignTask={(mId, tId, who) => void handleAssignTask(mId, tId, who)}
                onAgreeDecision={(mId) => void handleAgreeDecision(mId)}
                onToggleProjectTask={(pId, tId) => void handleToggleProjectTask(pId, tId)}
                onAddProjectTask={(pId, payload) => void handleAddProjectTask(pId, payload)}
                onDeleteProjectTask={(pId, tId) => void handleDeleteProjectTask(pId, tId)}
                onAddProjectNote={(pId, payload) => void handleAddProjectNote(pId, payload)}
                onEditProjectNote={(pId, payload) => void handleEditProjectNote(pId, payload)}
                onDeleteProjectNote={(pId, nId) => void handleDeleteProjectNote(pId, nId)}
                onOpenCreateProjectForChat={(chatId) => {
                  setCreateProjectDefaultChatId(chatId);
                  setCreateProjectOpen(true);
                }}
                onActiveInChatProjectChange={setActiveInChatProjectId}
                onPlayTicTacToe={(mId, idx) => void handlePlayTicTacToe(mId, idx)}
                onResetTicTacToe={handleResetTicTacToe}
                liveGamesById={liveGamesByChat[selectedChat.id]}
                busyGameId={busyGameId}
                onPlayGameMove={handlePlayGameMove}
                onInspectAiMessage={setInspectedAiMessage}
                onTriggerMessageAction={handleTriggerMessageAction}
                onVoteFight={handleVoteFight}
                onRunNextFightRound={(cId) => void handleRunNextFightRound(cId)}
                onStartNewFight={(cId, topic) => void handleStartNewFight(cId, topic)}
                onToggleGroupRule={handleToggleGroupRule}
                onRevealHiddenById={handleRevealHiddenById}
                localAnonVotes={localAnonVotes}
                currentUid={firebaseUser?.uid ?? 'me'}
                onUpdateChatPref={handleUpdateChatPref}
                onRenameGroup={handleRenameGroup}
                onCreateInvite={handleCreateInvite}
                onSetMemberRole={handleSetMemberRole}
                onRemoveMember={handleRemoveMember}
                onLeaveGroup={handleLeaveGroup}
                onClearChat={handleClearChat}
                hasOlderMessages={Boolean(hasOlderByChat[selectedChat.id])}
                loadingOlderMessages={loadingOlder}
                onLoadOlderMessages={() => void handleLoadOlderMessages()}
                highlightedMessageId={highlightedMessageId}
                showDmSeenMarks={
                  selectedChat.kind === 'dm' &&
                  privacySettings.readReceipts &&
                  appearance.showSeenMarks
                }
                onEditMessage={handleEditMessage}
                onDeleteMessageForEveryone={handleDeleteMessageForEveryone}
                onDeleteMessageForMe={handleDeleteMessageForMe}
                pendingOutboxCount={outboxItems.length}
                onOpenChooseAi={(chatId) => {
                  setChooseAiError(null);
                  setChooseAiChatId(chatId);
                  setChooseAiOpen(true);
                }}
                onOpenConsentForAi={handleOpenConsentForAi}
                onAnswerAiConsent={handleAnswerAiConsent}
                onWithdrawAiConsent={handleWithdrawAiConsent}
                onRemoveAiFromChat={handleRemoveAiFromChat}
                onUpdateChatAiSettings={handleUpdateChatAiSettings}
                chatMemories={chatMemoriesByChat[selectedChat.id] ?? []}
                ownerAisRememberFacts={privacySettings.aisRememberFacts}
                onToggleChatAiMemory={handleToggleChatAiMemory}
                onDeleteChatMemory={handleDeleteChatMemory}
                onForgetAllMemories={handleForgetAllMemories}
                currentUserFirstName={profile.firstName || profile.name.split(' ')[0] || 'You'}
                chatSummaries={chatSummariesByChat[selectedChat.id] ?? []}
                chatReminders={chatRemindersByChat[selectedChat.id] ?? []}
                onSaveChatRules={handleSaveChatRules}
                onSaveSummariesSettings={handleSaveSummariesSettings}
                onRunChatSummary={handleRunChatSummary}
                onSaveChatAiBotMode={handleSaveChatAiBotMode}
                onCreateChatReminder={handleCreateChatReminder}
                onDeleteChatReminder={handleDeleteChatReminder}
                onComposerTyping={handleComposerTyping}
                liveTypingText={liveTypingText}
                memberSeenMap={presenceSeenMap}
                onOpenOverview={handleOpenChatOverview}
                blockedUserIds={blockedUserIds}
                blockedAiIds={blockedAiIds}
                onOpenMuteAi={(chatId, aiId, aiName, currentlyMuted) =>
                  setMuteAiSheetTarget({ chatId, aiId, aiName, currentlyMuted })
                }
                onOpenBlockOrReport={(target) =>
                  setBlockAndReportTarget({
                    ...target,
                    alreadyBlocked:
                      target.targetType === 'user'
                        ? blockedUserIds.has(target.targetId)
                        : target.targetType === 'ai'
                          ? blockedAiIds.has(target.targetId)
                          : false,
                  })
                }
                onOpenReportMessage={(chatId, messageId, senderName) =>
                  setReportSheetTarget({
                    targetType: 'message',
                    targetId: messageId,
                    targetName: `message from ${senderName}`,
                    chatId,
                  })
                }
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center bg-[var(--chat)] px-6 text-center gap-3">
                <p className="text-[16px] font-semibold text-[var(--fg)]">No conversation selected</p>
                <p className="text-[13.5px] text-[var(--fg2)] max-w-[32ch]">
                  Start a new group chat or 1:1 thread to invite people and AI members.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setNewChatInitialKind('dm');
                    setNewChatOpen(true);
                  }}
                  className="h-9 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-92 transition-opacity cursor-pointer"
                >
                  New chat
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'projects' && (
        <ProjectsView
          projects={mergedProjects}
          selectedProjectId={selectedProjectId}
          onSelectProjectId={setSelectedProjectId}
          chats={chats}
          currentUid={firebaseUser?.uid ?? 'me'}
          onToggleTask={(pId, tId) => void handleToggleProjectTask(pId, tId)}
          onAddTask={(pId, payload) => void handleAddProjectTask(pId, payload)}
          onUpdateTask={(pId, payload) => void handleUpdateProjectTask(pId, payload)}
          onDeleteTask={(pId, tId) => void handleDeleteProjectTask(pId, tId)}
          onAddNote={(pId, payload) => void handleAddProjectNote(pId, payload)}
          onEditNote={(pId, payload) => void handleEditProjectNote(pId, payload)}
          onDeleteNote={(pId, nId) => void handleDeleteProjectNote(pId, nId)}
          onUpdateProject={(pId, patch) => void handleUpdateProject(pId, patch)}
          onOpenChat={handleSelectChat}
          onOpenCreateProject={() => {
            setCreateProjectDefaultChatId(null);
            setCreateProjectOpen(true);
          }}
        />
      )}

      {activeTab === 'ais' && (
        <AIsView
          ais={ais}
          approvals={approvals}
          userPlan={userPlan}
          planStatus={effectivePlanStatus}
          personalities={personalitiesWithLiveCounts}
          availableKeys={availableKeys}
          aiBusy={aiBusy}
          monthlySpend={monthlySpend}
          monthlyCap={monthlyCap}
          onApproveRequest={(id, always) => void handleApproveRequest(id, always)}
          onDismissRequest={handleDismissRequest}
          onJumpToApprovalChat={handleJumpToApprovalChat}
          onOpenRaiseLimit={setLimitModalAi}
          onOpenFixKey={setFixKeyModalAi}
          onOpenCreateAi={() => setCreateAiOpen(true)}
          onUpdateMonthlyCap={(cap) => {
            setMonthlyCap(cap);
            if (firebaseUser) void updateMonthlyCapInDb(firebaseUser.uid, cap);
            showToast(`Monthly cap set to $${cap.toFixed(2)} (estimate)`);
          }}
          onOpenAiChat={handleOpenAiPrivateChat}
          onUpdateAi={handleUpdateAi}
          onDeleteAi={handleDeleteAi}
          onLoadAiUsage={handleLoadAiUsage}
          onSavePersonality={handleSavePersonality}
          onDeletePersonality={handleDeletePersonality}
          onOpenAddKey={(prov, onCreated) => openAddKeySheet(prov, onCreated)}
          onReplaceKey={handleReplaceKey}
          onRemoveKey={handleRemoveKey}
          onUpdateAlwaysApproved={handleUpdateAlwaysApproved}
          onUpdateAiLimits={handleUpdateAiLimits}
          usageSummary={usageSummary}
          isLiveMode={!sampleMode && Boolean(firebaseUser)}
          onInstalledFromMarket={handleInstalledFromMarket}
          onSampleInstallListing={handleSampleInstallListing}
          onUpdateAiPersona={handleUpdateAiPersona}
          initialSelectedAiId={pendingAiSettingsId}
          onClearInitialSelectedAi={() => setPendingAiSettingsId(null)}
          initialSubScreen={pendingAiSubScreen}
          onClearInitialSubScreen={() => setPendingAiSubScreen(null)}
          onReportListing={(listing) =>
            setReportSheetTarget({
              targetType: 'listing',
              targetId: listing.id,
              targetName: listing.aiName,
              chatId: null,
            })
          }
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          profile={profile}
          plan={userPlan}
          theme={theme}
          appearance={appearance}
          privacy={privacySettings}
          notifications={notificationSettings}
          savingSection={savingSettingsSection}
          isSignedIn={Boolean(firebaseUser)}
          authBusy={authBusy}
          devices={userDevices}
          signingOutEverywhere={signingOutEverywhere}
          signOutEverywhereStatus={signOutEverywhereStatus}
          onChangeTheme={handleChangeTheme}
          onChangeAppearance={handleChangeAppearance}
          onUpdatePrivacy={(patch) => void handleUpdatePrivacy(patch)}
          onUpdateNotifications={(patch) => void handleUpdateNotifications(patch)}
          onOpenEditProfile={() => setEditProfileOpen(true)}
          onSignInGoogle={() => void handleSignInGoogle()}
          onSignOut={() => void handleSignOut()}
          onSignOutEverywhere={handleSignOutEverywhere}
          blockedItems={blockedItems}
          onUnblock={handleUnblockTarget}
          onOpenExportData={() => setExportDataOpen(true)}
          onOpenDeleteAccount={() => setDeleteAccountOpen(true)}
        />
      )}
    </HaiShell>
  );
}
