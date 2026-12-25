import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowUp,
  Ban,
  BookOpen,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Copy,
  EyeOff,
  FileText,
  Flag,
  FolderKanban,
  Info,
  KeyRound,
  LogOut,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Star,
  Swords,
  Trash2,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { EDIT_WINDOW_MINUTES } from '../config';
import type {
  AIMember,
  AIPersonality,
  ChatMemoryItem,
  ChatMessage,
  ChatReminderItem,
  ChatSubTab,
  ChatSummaryItem,
  ChatThread,
  FightSession,
  LiveChatRunItem,
  OwnerNoticeItem,
  ProjectItem,
} from '../types/hai';
import type {
  CreateChatReminderRequest,
  LiveChatGame,
  ModelOutputBlock,
  PersonalityItem,
  PresenceSeenEntry,
  UpdateChatAiBotModeRequest,
  UpdateChatRulesRequest,
  UpdateChatSummariesSettingsRequest,
} from '../types';
import { canShowTypingForChat } from '../utils/presenceNotifications';
import { AiTag, Avatar } from './Avatar';
import {
  ChatAiBotModeSection,
  ChatRulesSection,
  ChatSummariesSection,
} from './ChatOverviewGovernance';
import { ChatFightPanel } from './ChatFightPanel';
import { MessageBlock } from './MessageBlock';

interface ConversationPaneProps {
  chat: ChatThread;
  messages: ChatMessage[];
  ais: AIMember[];
  linkedProject?: ProjectItem;
  linkedProjects?: ProjectItem[];
  fight?: FightSession;
  aiEnabled: boolean;
  activeAiId: string;
  personality: AIPersonality;
  learningEnabled: boolean;
  isAiResponding: boolean;
  respondingAiName?: string;
  onBackMobile: () => void;
  onToggleAiEnabled: () => void;
  onSelectActiveAi: (aiId: string) => void;
  onSelectPersonality: (p: AIPersonality) => void;
  onToggleLearning: () => void;
  onStopAi: () => void;
  onSendMessage: (text: string) => void;
  onOpenBlockBuilder: () => void;
  onVote: (messageId: string, optionId: string) => void;
  onCloseVote?: (messageId: string) => void;
  onToggleTask: (messageId: string, taskId: string, projectId?: string) => void;
  onAssignTask?: (messageId: string, taskId: string, who: string | null) => void;
  onAgreeDecision?: (messageId: string) => void;
  onToggleProjectTask: (projectId: string, taskId: string) => void;
  onAddProjectTask?: (
    projectId: string,
    payload: { text: string; who?: string | null; due?: string | null }
  ) => void;
  onDeleteProjectTask?: (projectId: string, taskId: string) => void;
  onAddProjectNote?: (projectId: string, payload: { title: string; body: string }) => void;
  onEditProjectNote?: (
    projectId: string,
    payload: { noteId: string; title: string; body: string }
  ) => void;
  onDeleteProjectNote?: (projectId: string, noteId: string) => void;
  onOpenCreateProjectForChat?: (chatId: string) => void;
  onActiveInChatProjectChange?: (projectId: string | null) => void;
  onPlayTicTacToe: (messageId: string, cellIndex: number) => void;
  onResetTicTacToe: (messageId: string) => void;
  onInspectAiMessage: (message: ChatMessage) => void;
  onTriggerMessageAction: (actionType: ChatMessage['actionType']) => void;
  onVoteFight: (chatId: string, side: 'A' | 'B') => void;
  onRunNextFightRound: (chatId: string) => void;
  onStartNewFight: (chatId: string, topic: string) => void;
  onToggleGroupRule: (chatId: string, key: 'requireConsent') => void;
  onRevealHiddenById?: (hiddenId: string) => Promise<string | null>;
  localAnonVotes?: Record<string, string>;
  currentUid?: string | null;
  onUpdateChatPref?: (
    chatId: string,
    patch: { pinned?: boolean; favourite?: boolean; muted?: boolean; archived?: boolean }
  ) => void;
  onRenameGroup?: (chatId: string, title: string) => Promise<void>;
  onCreateInvite?: (chatId: string) => Promise<{ code: string; expiresAt: string; maxUses: number } | null>;
  onSetMemberRole?: (chatId: string, uid: string, role: 'owner' | 'admin' | 'member') => Promise<void>;
  onRemoveMember?: (chatId: string, uid: string) => Promise<void>;
  onLeaveGroup?: (chatId: string) => Promise<void>;
  onClearChat?: (chatId: string) => Promise<void>;
  hasOlderMessages?: boolean;
  loadingOlderMessages?: boolean;
  onLoadOlderMessages?: () => void;
  highlightedMessageId?: string | null;
  showDmSeenMarks?: boolean;
  onEditMessage?: (messageId: string, newText: string) => Promise<void> | void;
  onDeleteMessageForEveryone?: (messageId: string) => Promise<void> | void;
  onDeleteMessageForMe?: (messageId: string) => Promise<void> | void;
  pendingOutboxCount?: number;
  onOpenChooseAi?: (chatId: string) => void;
  onOpenConsentForAi?: (chatId: string, aiMember: import('../types/hai').ChatMember) => void;
  onAnswerAiConsent?: (chatId: string, aiId: string, answer: 'yes' | 'no') => Promise<void> | void;
  onWithdrawAiConsent?: (chatId: string, aiId: string) => Promise<void> | void;
  onRemoveAiFromChat?: (chatId: string, aiId: string) => Promise<void> | void;
  onUpdateChatAiSettings?: (
    chatId: string,
    aiId: string,
    patch: import('../types').UpdateChatAiSettingsRequest
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;
  liveRuns?: LiveChatRunItem[];
  onStopRun?: (runId: string) => void;
  ownerNotices?: OwnerNoticeItem[];
  onNoticeAction?: (notice: OwnerNoticeItem) => void;
  onDismissNotice?: (noticeId: string) => void;
  personalities?: PersonalityItem[];
  selectedPersonalityId?: string;
  onSelectPersonalityId?: (personalityId: string, displayName: string) => void;
  pendingDraftBlocks?: ModelOutputBlock[];
  onSendPendingDraftBlocks?: () => void;
  onClearPendingDraftBlocks?: () => void;
  chatMemories?: ChatMemoryItem[];
  ownerAisRememberFacts?: boolean;
  onToggleChatAiMemory?: (chatId: string, aiId: string, on: boolean) => Promise<void> | void;
  onDeleteChatMemory?: (chatId: string, memoryId: string) => Promise<void> | void;
  onForgetAllMemories?: (chatId: string, aiId: string) => Promise<void> | void;
  currentUserFirstName?: string;
  chatSummaries?: ChatSummaryItem[];
  chatReminders?: ChatReminderItem[];
  onSaveChatRules?: (chatId: string, patch: UpdateChatRulesRequest) => Promise<void> | void;
  onSaveSummariesSettings?: (
    chatId: string,
    settings: UpdateChatSummariesSettingsRequest
  ) => Promise<void> | void;
  onRunChatSummary?: (chatId: string) => Promise<void> | void;
  onSaveChatAiBotMode?: (
    chatId: string,
    aiId: string,
    payload: UpdateChatAiBotModeRequest
  ) => Promise<void> | void;
  onCreateChatReminder?: (
    chatId: string,
    payload: CreateChatReminderRequest
  ) => Promise<void> | void;
  onDeleteChatReminder?: (chatId: string, reminderId: string) => Promise<void> | void;
  onComposerTyping?: () => void;
  liveTypingText?: string | null;
  memberSeenMap?: Record<string, PresenceSeenEntry>;
  onOpenOverview?: (chatId: string) => void;
  liveGamesById?: Record<string, LiveChatGame>;
  busyGameId?: string | null;
  onPlayGameMove?: (
    gameId: string,
    move: Record<string, unknown>,
    version: number
  ) => Promise<void> | void;
  blockedUserIds?: ReadonlySet<string>;
  blockedAiIds?: ReadonlySet<string>;
  onOpenMuteAi?: (chatId: string, aiId: string, aiName: string, currentlyMuted: boolean) => void;
  onOpenBlockOrReport?: (target: {
    targetType: 'user' | 'ai' | 'chat';
    targetId: string;
    targetName: string;
    chatId: string;
  }) => void;
  onOpenReportMessage?: (chatId: string, messageId: string, senderName: string) => void;
}

const TRIGGER_MODE_LABELS: Record<string, string> = {
  mention: 'When @mentioned',
  reply: 'When replying to AI',
  keywords: 'Keywords',
  schedule: 'Schedule',
  every: 'Every message',
};

const APPROVAL_POLICY_LABELS: Record<string, string> = {
  everyone: 'Ask before replying to anyone',
  unapproved: 'Ask for unapproved people',
  nobody: 'Reply straight away',
};

const SCHEDULE_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const ChatAiTriggersSection: React.FC<{
  chatId: string;
  member: import('../types/hai').ChatMember;
  isOwner: boolean;
  onSave?: (
    chatId: string,
    aiId: string,
    patch: import('../types').UpdateChatAiSettingsRequest
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;
}> = ({ chatId, member, isOwner, onSave }) => {
  const initialMode = (
    member.triggerMode === 'mention' ||
    member.triggerMode === 'reply' ||
    member.triggerMode === 'keywords' ||
    member.triggerMode === 'schedule' ||
    member.triggerMode === 'every'
      ? member.triggerMode
      : 'mention'
  ) as import('../types').ChatAiTriggerModeStrict;
  const initialPolicy = (member.approvalPolicy || 'unapproved') as import('../types').AiApprovalPolicy;
  const initialSchedule =
    member.schedule && typeof member.schedule === 'object'
      ? member.schedule
      : { days: [1, 2, 3, 4, 5], time: '09:00', tz: 'UTC' };

  const [editing, setEditing] = useState(false);
  const [triggerMode, setTriggerMode] = useState<import('../types').ChatAiTriggerModeStrict>(initialMode);
  const [keywordsText, setKeywordsText] = useState((member.keywords || []).join(', '));
  const [scheduleDays, setScheduleDays] = useState<number[]>(initialSchedule.days);
  const [scheduleTime, setScheduleTime] = useState(initialSchedule.time);
  const [scheduleTz, setScheduleTz] = useState(initialSchedule.tz || 'UTC');
  const [approvalPolicy, setApprovalPolicy] = useState<import('../types').AiApprovalPolicy>(initialPolicy);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const summarySchedule =
    member.schedule && typeof member.schedule === 'object'
      ? `${member.schedule.days.map((d) => SCHEDULE_DAY_NAMES[d] ?? d).join('/')} ${member.schedule.time} ${member.schedule.tz}`
      : typeof member.schedule === 'string' && member.schedule
        ? member.schedule
        : null;

  return (
    <div className="w-full mt-2 pt-2 border-t border-[var(--line)]/60 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap text-[12px] text-[var(--fg2)]">
        <div className="flex items-center gap-2 flex-wrap">
          <span>
            <strong className="font-semibold text-[var(--fg)]">Trigger mode:</strong>{' '}
            {TRIGGER_MODE_LABELS[initialMode] || initialMode}
          </span>
          {initialMode === 'keywords' && member.keywords && member.keywords.length > 0 && (
            <span>· {member.keywords.join(', ')}</span>
          )}
          {initialMode === 'schedule' && summarySchedule && <span>· {summarySchedule}</span>}
          <span>
            · <strong className="font-semibold text-[var(--fg)]">Approval policy:</strong>{' '}
            {APPROVAL_POLICY_LABELS[initialPolicy] || initialPolicy}
          </span>
        </div>

        {isOwner && onSave && (
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              setErr(null);
            }}
            className="text-[12px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
          >
            {editing ? 'Close' : 'Edit triggers'}
          </button>
        )}
      </div>

      {editing && isOwner && onSave && (
        <div className="rounded-[10px] bg-[var(--fill)]/60 p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11.5px] font-medium text-[var(--fg2)] mb-1">
                Trigger mode
              </label>
              <select
                value={triggerMode}
                onChange={(e) => {
                  setTriggerMode(e.target.value as import('../types').ChatAiTriggerModeStrict);
                  setErr(null);
                }}
                className="w-full h-9 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
              >
                <option value="mention">When @mentioned</option>
                <option value="reply">When replying to AI</option>
                <option value="keywords">Keywords</option>
                <option value="schedule">Schedule</option>
                <option value="every">
                  Every message {member.botModeOn ? '(bot mode on)' : '(needs bot mode)'}
                </option>
              </select>
            </div>

            <div>
              <label className="block text-[11.5px] font-medium text-[var(--fg2)] mb-1">
                Approval policy
              </label>
              <select
                value={approvalPolicy}
                onChange={(e) =>
                  setApprovalPolicy(e.target.value as import('../types').AiApprovalPolicy)
                }
                className="w-full h-9 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
              >
                <option value="everyone">Ask before replying to anyone</option>
                <option value="unapproved">Ask for unapproved people</option>
                <option value="nobody">Reply straight away</option>
              </select>
            </div>
          </div>

          {triggerMode === 'keywords' && (
            <div>
              <label className="block text-[11.5px] font-medium text-[var(--fg2)] mb-1">
                Keywords (comma-separated, up to 10 words, 2–30 chars each)
              </label>
              <input
                type="text"
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                placeholder="budget, timeline, invoice"
                className="w-full h-9 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
              />
            </div>
          )}

          {triggerMode === 'schedule' && (
            <div className="space-y-2">
              <div className="flex items-center gap-1 flex-wrap">
                {SCHEDULE_DAY_NAMES.map((label, dayIdx) => {
                  const active = scheduleDays.includes(dayIdx);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() =>
                        setScheduleDays((prev) =>
                          prev.includes(dayIdx)
                            ? prev.filter((d) => d !== dayIdx)
                            : [...prev, dayIdx].sort((a, b) => a - b)
                        )
                      }
                      className={`h-7 px-2 rounded-[7px] text-[11.5px] font-medium cursor-pointer ${
                        active
                          ? 'bg-[var(--accent)] text-white'
                          : 'bg-[var(--bg)] border border-[var(--line)] text-[var(--fg2)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="h-9 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
                />
                <input
                  type="text"
                  value={scheduleTz}
                  onChange={(e) => setScheduleTz(e.target.value)}
                  placeholder="UTC"
                  className="h-9 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
                />
              </div>
            </div>
          )}

          {err && (
            <p role="alert" className="text-[12px] text-[var(--danger)]">
              {err}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setErr(null);
              }}
              className="h-8 px-3 rounded-[8px] text-[12px] font-medium text-[var(--fg2)] hover:bg-[var(--bg)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setErr(null);
                const parsedKeywords = keywordsText
                  .split(',')
                  .map((k) => k.trim())
                  .filter(Boolean);
                const payload: import('../types').UpdateChatAiSettingsRequest = {
                  triggerMode,
                  approvalPolicy,
                  keywords: triggerMode === 'keywords' ? parsedKeywords : [],
                  schedule:
                    triggerMode === 'schedule'
                      ? {
                          days: scheduleDays.length > 0 ? scheduleDays : [1, 2, 3, 4, 5],
                          time: scheduleTime || '09:00',
                          tz: scheduleTz.trim() || 'UTC',
                        }
                      : null,
                };
                const res = await onSave(chatId, member.id, payload);
                setSaving(false);
                if (res.ok) {
                  setEditing(false);
                } else {
                  setErr(
                    res.code === 'needs_bot_mode'
                      ? 'Every-message trigger requires Bot mode to be turned on for this AI.'
                      : res.message || 'Could not update trigger settings.'
                  );
                }
              }}
              className="h-8 px-3.5 rounded-[8px] bg-[var(--accent)] text-white text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save settings'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const ChatAiMemorySection: React.FC<{
  chatId: string;
  member: import('../types/hai').ChatMember;
  facts: ChatMemoryItem[];
  isOwner: boolean;
  canForgetAll: boolean;
  ownerAisRememberFacts: boolean;
  onToggleMemory?: (chatId: string, aiId: string, on: boolean) => Promise<void> | void;
  onDeleteMemory?: (chatId: string, memoryId: string) => Promise<void> | void;
  onForgetAll?: (chatId: string, aiId: string) => Promise<void> | void;
}> = ({
  chatId,
  member,
  facts,
  isOwner,
  canForgetAll,
  ownerAisRememberFacts,
  onToggleMemory,
  onDeleteMemory,
  onForgetAll,
}) => {
  const [busyToggle, setBusyToggle] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState(false);
  const memoryOn = member.memoryOn !== false;

  return (
    <div
      className="w-full mt-2 pt-2.5 border-t border-[var(--line)]/60 space-y-2"
      data-testid={`chat-ai-memory-${member.id}`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg)]">
          <BookOpen className="w-3.5 h-3.5 text-[var(--fg2)]" />
          <span>Memory</span>
          <span className="text-[var(--fg2)] font-medium">({facts.length})</span>
        </div>
        <div className="flex items-center gap-2">
          {canForgetAll && facts.length > 0 && onForgetAll && (
            <button
              type="button"
              disabled={forgetting}
              onClick={() => {
                setForgetting(true);
                void Promise.resolve(onForgetAll(chatId, member.id)).finally(() =>
                  setForgetting(false)
                );
              }}
              className="h-7 px-2.5 rounded-[7px] text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50 cursor-pointer"
            >
              {forgetting ? 'Forgetting…' : 'Forget all'}
            </button>
          )}
          {isOwner && onToggleMemory ? (
            <button
              type="button"
              role="switch"
              aria-checked={memoryOn}
              aria-label={`Memory for ${member.name}`}
              disabled={busyToggle}
              onClick={() => {
                setBusyToggle(true);
                void Promise.resolve(onToggleMemory(chatId, member.id, !memoryOn)).finally(() =>
                  setBusyToggle(false)
                );
              }}
              className={`h-7 px-2.5 rounded-[7px] border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors ${
                memoryOn
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg2)] hover:text-[var(--fg)]'
              }`}
            >
              <span>{memoryOn ? 'Memory on' : 'Memory off'}</span>
            </button>
          ) : (
            <span className="text-[11.5px] text-[var(--fg2)]">
              {memoryOn ? 'Memory on' : 'Memory off'}
            </span>
          )}
        </div>
      </div>

      {isOwner && !ownerAisRememberFacts && (
        <p className="text-[11.5px] text-[var(--warn)]">
          Paused while “Let my AIs remember facts” is off in Settings &gt; Privacy.
        </p>
      )}

      <p className="text-[11.5px] text-[var(--fg2)]">
        Everyone in this chat can read and delete saved facts. Hidden text and media are never saved.
      </p>

      {facts.length === 0 ? (
        <p className="text-[12px] text-[var(--fg2)] py-1">No saved facts yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {facts.map((fact) => (
            <li
              key={fact.id}
              className="px-3 py-2 rounded-[9px] bg-[var(--bg2)] border border-[var(--line)]/70 flex items-start justify-between gap-2.5"
            >
              <div className="min-w-0">
                <p className="text-[13px] text-[var(--fg)] leading-snug break-words">{fact.text}</p>
                <p className="text-[11.5px] text-[var(--fg2)] mt-0.5">
                  From {fact.sourceName}’s message · {fact.whenLabel}
                </p>
              </div>
              {onDeleteMemory && (
                <button
                  type="button"
                  disabled={deletingId === fact.id}
                  onClick={() => {
                    setDeletingId(fact.id);
                    void Promise.resolve(onDeleteMemory(chatId, fact.id)).finally(() =>
                      setDeletingId((prev) => (prev === fact.id ? null : prev))
                    );
                  }}
                  aria-label={`Delete fact: ${fact.text}`}
                  className="h-6 px-2 rounded-[6px] text-[11.5px] font-medium text-[var(--fg2)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {deletingId === fact.id ? 'Deleting…' : 'Delete'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const PERSONALITIES: AIPersonality[] = ['Planner', 'Concise', 'Critical', 'Creative', 'Warm'];

export const ConversationPane: React.FC<ConversationPaneProps> = ({
  chat,
  messages,
  ais,
  linkedProject,
  linkedProjects,
  fight,
  aiEnabled,
  activeAiId,
  personality,
  learningEnabled,
  isAiResponding,
  respondingAiName,
  onBackMobile,
  onToggleAiEnabled,
  onSelectActiveAi,
  onSelectPersonality,
  onToggleLearning,
  onStopAi,
  onSendMessage,
  onOpenBlockBuilder,
  onVote,
  onCloseVote,
  onToggleTask,
  onAssignTask,
  onAgreeDecision,
  onToggleProjectTask,
  onAddProjectTask,
  onDeleteProjectTask,
  onAddProjectNote,
  onEditProjectNote,
  onDeleteProjectNote,
  onOpenCreateProjectForChat,
  onActiveInChatProjectChange,
  onPlayTicTacToe,
  onResetTicTacToe,
  onInspectAiMessage,
  onTriggerMessageAction,
  onVoteFight,
  onRunNextFightRound,
  onStartNewFight,
  onToggleGroupRule,
  onRevealHiddenById,
  localAnonVotes,
  currentUid,
  onUpdateChatPref,
  onRenameGroup,
  onCreateInvite,
  onSetMemberRole,
  onRemoveMember,
  onLeaveGroup,
  onClearChat,
  hasOlderMessages,
  loadingOlderMessages,
  onLoadOlderMessages,
  highlightedMessageId,
  showDmSeenMarks = true,
  onEditMessage,
  onDeleteMessageForEveryone,
  onDeleteMessageForMe,
  pendingOutboxCount = 0,
  onOpenChooseAi,
  onOpenConsentForAi,
  onAnswerAiConsent,
  onWithdrawAiConsent,
  onRemoveAiFromChat,
  onUpdateChatAiSettings,
  liveRuns = [],
  onStopRun,
  ownerNotices = [],
  onNoticeAction,
  onDismissNotice,
  personalities = [],
  selectedPersonalityId,
  onSelectPersonalityId,
  pendingDraftBlocks = [],
  onSendPendingDraftBlocks,
  onClearPendingDraftBlocks,
  chatMemories = [],
  ownerAisRememberFacts = true,
  onToggleChatAiMemory,
  onDeleteChatMemory,
  onForgetAllMemories,
  currentUserFirstName = 'You',
  chatSummaries = [],
  chatReminders = [],
  onSaveChatRules,
  onSaveSummariesSettings,
  onRunChatSummary,
  onSaveChatAiBotMode,
  onCreateChatReminder,
  onDeleteChatReminder,
  onComposerTyping,
  liveTypingText = null,
  memberSeenMap = {},
  onOpenOverview,
  liveGamesById,
  busyGameId = null,
  onPlayGameMove,
  blockedUserIds,
  blockedAiIds,
  onOpenMuteAi,
  onOpenBlockOrReport,
  onOpenReportMessage,
}) => {
  const [subTab, setSubTab] = useState<ChatSubTab>('chat');
  const [draft, setDraft] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [persMenuOpen, setPersMenuOpen] = useState(false);
  const [projectSubTab, setProjectSubTab] = useState<'tasks' | 'notes' | 'files'>('tasks');
  const [activeInChatProjectId, setActiveInChatProjectId] = useState<string | null>(null);
  const [inChatTaskText, setInChatTaskText] = useState('');
  const [inChatNoteTitle, setInChatNoteTitle] = useState('');
  const [inChatNoteBody, setInChatNoteBody] = useState('');
  const [editingInChatNoteId, setEditingInChatNoteId] = useState<string | null>(null);
  const [editInChatNoteTitle, setEditInChatNoteTitle] = useState('');
  const [editInChatNoteBody, setEditInChatNoteBody] = useState('');
  const [editingTitle, setEditingTitle] = useState(chat.name);
  const [renamingBusy, setRenamingBusy] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [generatedInvite, setGeneratedInvite] = useState<{
    code: string;
    expiresAt: string;
    maxUses: number;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(messages.length);
  const prevChatIdRef = useRef<string>(chat.id);
  const myAis = ais.filter((a) => a.isMine);
  // Active AIs in this chat (including other members' AIs) plus caller's own AIs
  const chatActiveAis = chat.members.filter((m) => m.isAi && m.status === 'active');
  const selectableAis = [
    ...chatActiveAis.map((m) => {
      const full = ais.find((a) => a.id === m.id);
      return {
        id: m.id,
        name: full?.name || m.name,
        model: full?.model || m.model || '',
        role: full?.role || m.role || 'AI',
        ownerName: m.ownerId === currentUid ? 'You' : m.ownerName || 'Member',
        isMine: m.ownerId === currentUid || Boolean(full?.isMine),
        status: full?.status ?? 'active',
        resetIn: full?.resetIn,
        pattern: full?.pattern || m.pattern || ('atlas' as const),
      };
    }),
    ...myAis
      .filter((a) => !chatActiveAis.some((m) => m.id === a.id))
      .map((a) => ({
        id: a.id,
        name: a.name,
        model: a.model,
        role: a.role,
        ownerName: 'You',
        isMine: true,
        status: a.status,
        resetIn: a.resetIn,
        pattern: a.pattern,
      })),
  ];
  const activeAi =
    selectableAis.find((a) => a.id === activeAiId) || selectableAis[0] || myAis[0];
  const runningRuns = liveRuns.filter((r) => r.status === 'running');
  const stoppedRunsByMe = liveRuns.filter(
    (r) => r.status === 'stopped' && r.stoppedBy && r.stoppedBy === currentUid
  );
  const activeRunForStop = runningRuns.find(
    (r) => r.triggeredBy === currentUid || r.ownerId === currentUid
  );
  const effectiveResponding = isAiResponding || runningRuns.length > 0;
  const effectiveRespondingName = runningRuns[0]?.aiName || respondingAiName;
  const chatOwnerNotices = ownerNotices.filter((n) => {
    if (n.chatId) {
      if (n.chatId === chat.id) return true;
      if (chat.kind === 'ai' && chat.aiId && n.aiId === chat.aiId) return true;
      return false;
    }
    if (!n.aiId) return true;
    if (chat.kind === 'ai' && chat.aiId === n.aiId) return true;
    return chat.members.some((m) => m.isAi && m.id === n.aiId);
  });
  const selectedPersonalityObj = personalities.find((p) => p.id === selectedPersonalityId);
  const displayPersonalityName = selectedPersonalityObj?.name || personality;

  const chatProjects =
    linkedProjects && linkedProjects.length > 0
      ? linkedProjects
      : linkedProject
        ? [linkedProject]
        : [];
  const activeChatProject =
    chatProjects.find((p) => p.id === activeInChatProjectId) ?? chatProjects[0] ?? null;

  useEffect(() => {
    setSubTab('chat');
    setInChatSearchOpen(false);
    setInChatQuery('');
    setGeneratedInvite(null);
    setEditingMessageId(null);
    setEditingDraft('');
    setActiveInChatProjectId(null);
    setInChatTaskText('');
    setInChatNoteTitle('');
    setInChatNoteBody('');
    setEditingInChatNoteId(null);
  }, [chat.id]);

  useEffect(() => {
    setEditingTitle(chat.name);
  }, [chat.name]);

  useEffect(() => {
    onActiveInChatProjectChange?.(subTab === 'projects' ? activeChatProject?.id ?? null : null);
  }, [subTab, activeChatProject?.id, onActiveInChatProjectChange]);

  useEffect(() => {
    if (subTab === 'overview') {
      onOpenOverview?.(chat.id);
    }
  }, [subTab, chat.id, onOpenOverview]);

  const effectiveTypingText = canShowTypingForChat(chat.kind)
    ? liveTypingText || chat.typingText || null
    : null;
  const dmPeerMember =
    chat.kind === 'dm'
      ? chat.members.find((m) => !m.isAi && (!currentUid || m.id !== currentUid))
      : undefined;
  const dmPeerSeenLabel = dmPeerMember ? memberSeenMap[dmPeerMember.id]?.label ?? null : null;

  useEffect(() => {
    if (subTab !== 'chat') return;
    if (highlightedMessageId) {
      const container = scrollContainerRef.current;
      const target = container?.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(highlightedMessageId)}"]`
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        prevChatIdRef.current = chat.id;
        prevMsgCountRef.current = messages.length;
        return;
      }
    }
    const container = scrollContainerRef.current;
    if (!container) return;
    const isSameChatNewMessage =
      prevChatIdRef.current === chat.id && messages.length > prevMsgCountRef.current;
    prevChatIdRef.current = chat.id;
    prevMsgCountRef.current = messages.length;

    if (isSameChatNewMessage || isAiResponding) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    } else {
      container.scrollTop = container.scrollHeight;
    }
  }, [chat.id, messages.length, isAiResponding, subTab, highlightedMessageId]);

  const visibleMessages = inChatQuery.trim()
    ? messages.filter(
        (m) =>
          (m.text?.toLowerCase().includes(inChatQuery.toLowerCase()) ?? false) ||
          m.senderName.toLowerCase().includes(inChatQuery.toLowerCase())
      )
    : messages;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
  };

  const groupTabs: Array<{ id: ChatSubTab; label: string }> = [
    { id: 'chat', label: 'Chat' },
    { id: 'projects', label: 'Projects' },
    { id: 'fight', label: 'Fight' },
    { id: 'overview', label: 'Overview' },
  ];

  return (
    <main
      aria-label={`Conversation with ${chat.name}`}
      className="flex-1 flex flex-col h-full min-w-0 bg-[var(--chat)] overflow-hidden"
    >
      {/* Top Conversation Header */}
      <header className="bg-[var(--bg)] border-b border-[var(--line)] shrink-0 z-10">
        <div className="flex items-center justify-between gap-3 px-3 md:px-5 h-[58px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Back to chats"
              className="md:hidden w-10 h-10 -ml-1 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" strokeWidth={2} />
            </button>

            <button
              type="button"
              aria-label={`Open overview for ${chat.name}`}
              onClick={() => setSubTab(subTab === 'overview' ? 'chat' : 'overview')}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
            >
              <Avatar
                name={chat.name}
                src={chat.avatarUrl}
                mediaId={chat.avatarMediaId}
                mediaChatId={chat.id}
                initials={chat.initials}
                isAi={chat.kind === 'ai'}
                pattern={chat.aiPattern}
                limitRing={chat.limitRing}
                size="md"
              />
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold text-[var(--fg)] leading-tight truncate group-hover:text-[var(--accent)] transition-colors">
                  {chat.name}
                </h2>
                <p
                  className={`text-[12.5px] leading-tight mt-0.5 truncate ${
                    effectiveResponding || effectiveTypingText
                      ? 'text-[var(--accent)] font-medium'
                      : 'text-[var(--fg2)]'
                  }`}
                >
                  {effectiveResponding && effectiveRespondingName
                    ? `${effectiveRespondingName} is writing…`
                    : effectiveTypingText || dmPeerSeenLabel || chat.subtitle}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onOpenChooseAi && chat.kind !== 'ai' && (
              <button
                type="button"
                onClick={() => onOpenChooseAi(chat.id)}
                aria-label="Add an AI to this chat"
                title="Add an AI to this chat"
                className="h-9 px-2.5 rounded-[10px] flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)] transition-colors cursor-pointer"
              >
                <Bot className="w-[17px] h-[17px]" strokeWidth={1.9} />
                <span className="hidden sm:inline">Add AI</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setInChatSearchOpen((o) => !o);
                setInChatQuery('');
              }}
              aria-label="Search in conversation"
              className={`w-9 h-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                inChatSearchOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)]'
              }`}
            >
              <Search className="w-[18px] h-[18px]" strokeWidth={1.9} />
            </button>

            <button
              type="button"
              onClick={() => setSubTab(subTab === 'overview' ? 'chat' : 'overview')}
              aria-label="Conversation overview and rules"
              className={`w-9 h-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                subTab === 'overview'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)]'
              }`}
            >
              <Info className="w-[18px] h-[18px]" strokeWidth={1.9} />
            </button>
          </div>
        </div>

        {/* Search in chat drawer */}
        <AnimatePresence>
          {inChatSearchOpen && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15 }}
              className="px-4 pb-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                autoFocus
                value={inChatQuery}
                onChange={(e) => setInChatQuery(e.target.value)}
                placeholder="Search loaded messages on this device…"
                aria-label="Search loaded messages on this device"
                className="flex-1 h-8 px-3 rounded-[8px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
              <button
                type="button"
                onClick={() => {
                  setInChatSearchOpen(false);
                  setInChatQuery('');
                }}
                aria-label="Close message search"
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Group Inner Sub-Tabs (Chat · Projects · Fight · Overview) */}
        <div
          role="tablist"
          aria-label="Conversation sections"
          className="flex items-center gap-6 px-4 md:px-6 overflow-x-auto no-scrollbar"
        >
          {(chat.kind === 'group'
            ? groupTabs
            : [
                { id: 'chat' as ChatSubTab, label: 'Chat' },
                { id: 'projects' as ChatSubTab, label: 'Projects' },
                { id: 'overview' as ChatSubTab, label: 'Overview' },
              ]
          ).map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`relative py-2.5 text-[13.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-[var(--accent)]' : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)] transition-opacity" />
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* BODY CONTENT BY SUB-TAB */}
      {subTab === 'chat' && (
        <>
          <div
            ref={scrollContainerRef}
            className="flex-1 overflow-y-auto hai-scroll px-3 sm:px-5 py-4"
          >
            <div className="max-w-[680px] mx-auto space-y-2.5">
              {/* Load older messages button */}
              {hasOlderMessages && onLoadOlderMessages && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={loadingOlderMessages}
                    onClick={onLoadOlderMessages}
                    className="px-3.5 py-1.5 rounded-full bg-[var(--bg)] border border-[var(--line)] text-[12px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {loadingOlderMessages ? 'Loading older…' : 'Load older messages'}
                  </button>
                </div>
              )}

              {/* Day divider */}
              <div className="flex justify-center py-1">
                <span className="px-3 py-0.5 rounded-full bg-[var(--bg)]/85 border border-[var(--line)] text-[11.5px] font-medium text-[var(--fg2)]">
                  Today
                </span>
              </div>

              {visibleMessages.map((msg) => {
                // System inline notice
                if (msg.type === 'system') {
                  return (
                    <div key={msg.id} className="flex justify-center py-1.5">
                      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[10px] bg-[var(--bg)]/90 border border-[var(--line)] text-[12.5px] text-[var(--fg2)]">
                        <span>{msg.text}</span>
                        {msg.actionLabel && (
                          <button
                            type="button"
                            onClick={() => onTriggerMessageAction(msg.actionType)}
                            className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                          >
                            {msg.actionLabel}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                // Owner-only amber limit notice
                if (msg.type === 'limit-notice') {
                  return (
                    <div
                      key={msg.id}
                      className="max-w-[440px] mx-auto my-2 rounded-[14px] bg-[var(--warn-soft)] border border-[var(--warn)]/25 px-4 py-3"
                    >
                      <div className="flex items-start gap-2.5">
                        <Clock className="w-4 h-4 text-[var(--warn)] mt-0.5 shrink-0" strokeWidth={2} />
                        <div className="flex-1 min-w-0">
                          <p className="text-[13.5px] font-semibold text-[var(--warn)]">
                            {msg.noticeTitle}
                          </p>
                          <p className="text-[13px] text-[var(--fg)] mt-0.5 leading-snug">
                            {msg.noticeBody}
                          </p>
                          <div className="flex items-center justify-between gap-3 mt-2.5 pt-2 border-t border-[var(--warn)]/15 text-[12px]">
                            <span className="text-[var(--fg2)]">
                              {msg.ownerOnlyNote || 'Only you can see this'}
                            </span>
                            {msg.actionLabel && (
                              <button
                                type="button"
                                onClick={() => onTriggerMessageAction(msg.actionType)}
                                className="font-semibold text-[var(--warn)] hover:underline cursor-pointer"
                              >
                                {msg.actionLabel}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                }

                // Red error notice
                if (msg.type === 'error-notice') {
                  return (
                    <div
                      key={msg.id}
                      className="max-w-[440px] mx-auto my-2 rounded-[14px] bg-[var(--danger-soft)] border border-[var(--danger)]/25 px-4 py-3"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertCircle
                          className="w-4 h-4 text-[var(--danger)] mt-0.5 shrink-0"
                          strokeWidth={2}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-[13.5px] font-semibold text-[var(--danger)]">
                            {msg.noticeTitle}
                          </p>
                          <p className="text-[13px] text-[var(--fg)] mt-0.5 leading-snug">
                            {msg.noticeBody}
                          </p>
                          {msg.actionLabel && (
                            <div className="mt-2.5 flex justify-end">
                              <button
                                type="button"
                                onClick={() => onTriggerMessageAction(msg.actionType)}
                                className="px-3 py-1 rounded-[8px] bg-[var(--danger)] text-white text-[12px] font-semibold hover:opacity-90 cursor-pointer"
                              >
                                {msg.actionLabel}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                const isOwn = Boolean(msg.isOwn);
                const isAiMsg = msg.type === 'ai';
                const isDeleted = Boolean(msg.deletedAtMs);

                // Task 22: Hide muted AIs (this chat only) and globally blocked AIs for this caller
                if (isAiMsg && msg.aiId) {
                  const isMutedInChat = Boolean(chat.mutedAiIds?.includes(msg.aiId));
                  const isBlockedAi = Boolean(blockedAiIds?.has(msg.aiId));
                  if (isMutedInChat || isBlockedAi) {
                    return null;
                  }
                }

                // Task 22: In groups, hide blocked person's messages behind 'Message from a blocked person'
                if (
                  !isOwn &&
                  !isAiMsg &&
                  chat.kind === 'group' &&
                  msg.senderId &&
                  blockedUserIds?.has(msg.senderId)
                ) {
                  return (
                    <div
                      key={msg.id}
                      data-message-id={msg.id}
                      className="flex justify-center py-0.5"
                    >
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[10px] bg-[var(--fill)]/80 border border-[var(--line)]/70 text-[12px] text-[var(--fg2)]">
                        <Ban className="w-3.5 h-3.5 text-[var(--fg3)]" />
                        <span>Message from a blocked person</span>
                      </span>
                    </div>
                  );
                }

                const isHighlighted = Boolean(msg.highlighted || highlightedMessageId === msg.id);
                const canEdit =
                  !isDeleted &&
                  isOwn &&
                  msg.type === 'human' &&
                  !msg.block &&
                  Boolean(msg.text) &&
                  Boolean(onEditMessage) &&
                  (!msg.createdAtMs ||
                    Date.now() - msg.createdAtMs <= EDIT_WINDOW_MINUTES * 60_000);
                const canDeleteForEveryone =
                  !isDeleted &&
                  Boolean(onDeleteMessageForEveryone) &&
                  (isOwn ||
                    (chat.kind === 'group' &&
                      (chat.myRole === 'owner' || chat.myRole === 'admin')));
                const isEditingThis = editingMessageId === msg.id;

                return (
                  <div
                    key={msg.id}
                    data-message-id={msg.id}
                    className={`group/msg flex items-end gap-2 ${isOwn ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isOwn && (
                      <div className="shrink-0 mb-0.5">
                        {msg.senderDeleted ? (
                          <div
                            aria-hidden="true"
                            className="w-7 h-7 rounded-full bg-[var(--fill)] border border-[var(--line)] flex items-center justify-center text-[11px] text-[var(--fg3)]"
                          />
                        ) : (
                          <Avatar
                            name={isAiMsg ? msg.aiName || msg.senderName : msg.senderName}
                            src={msg.senderAvatar}
                            mediaId={isAiMsg ? null : msg.senderAvatarMediaId}
                            mediaChatId={chat.id}
                            initials={msg.senderInitials}
                            isAi={isAiMsg}
                            pattern={msg.aiPattern}
                            size="sm"
                          />
                        )}
                      </div>
                    )}

                    {/* Subtle hover/focus message actions on left for own messages */}
                    {isOwn && !isDeleted && !isEditingThis && (canEdit || canDeleteForEveryone || onDeleteMessageForMe) && (
                      <div className="flex items-center gap-0.5 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition-opacity mb-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMessageId(msg.id);
                              setEditingDraft(msg.text || '');
                            }}
                            aria-label="Edit message"
                            title="Edit message"
                            className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--fg)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onDeleteMessageForMe && (
                          <button
                            type="button"
                            onClick={() => void onDeleteMessageForMe(msg.id)}
                            aria-label="Delete for me"
                            title="Delete for me"
                            className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--fg)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteForEveryone && (
                          <button
                            type="button"
                            onClick={() => void onDeleteMessageForEveryone?.(msg.id)}
                            aria-label="Delete for everyone"
                            title="Delete for everyone"
                            className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--danger)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    <div
                      className={`max-w-[85%] sm:max-w-[78%] rounded-[18px] px-3.5 py-2.5 shadow-[0_1px_1px_rgba(0,0,0,0.03)] transition-colors ${
                        isOwn
                          ? 'bg-[var(--bubble-out)] rounded-br-[5px]'
                          : 'bg-[var(--bubble-in)] border border-[var(--line)]/60 rounded-bl-[5px]'
                      } ${isHighlighted ? 'ring-2 ring-[var(--accent)]' : ''}`}
                    >
                      {/* Sender header */}
                      {!isOwn && (
                        <div className="mb-1">
                          {msg.senderDeleted ? (
                            <span className="inline-flex items-center gap-1.5 text-[12.5px] leading-none text-[var(--fg2)]">
                              <span className="font-semibold">Deleted account</span>
                              {isAiMsg && <AiTag size="xs" />}
                            </span>
                          ) : isAiMsg ? (
                            <button
                              type="button"
                              onClick={() => onInspectAiMessage(msg)}
                              aria-label={`Inspect AI attribution for ${msg.aiOwnerName} AI ${msg.aiName}`}
                              className="inline-flex items-center gap-1.5 text-[12.5px] leading-none hover:opacity-80 cursor-pointer"
                            >
                              <span className="font-semibold text-[var(--fg)]">
                                {msg.aiOwnerName}
                              </span>
                              <AiTag size="xs" />
                              <span className="font-medium text-[var(--fg2)]">{msg.aiName}</span>
                            </button>
                          ) : (
                            <span className="text-[12.5px] font-semibold text-[var(--fg)] leading-none">
                              {msg.senderName}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Deleted placeholder, inline edit form, or message body */}
                      {isDeleted ? (
                        <p className="text-[14px] italic text-[var(--fg2)]">
                          {msg.text === 'Message deleted'
                            ? 'Message deleted'
                            : 'This message was deleted'}
                        </p>
                      ) : isEditingThis ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const trimmed = editingDraft.trim();
                            if (!trimmed || !onEditMessage) return;
                            setEditSaving(true);
                            try {
                              await onEditMessage(msg.id, trimmed);
                              setEditingMessageId(null);
                              setEditingDraft('');
                            } finally {
                              setEditSaving(false);
                            }
                          }}
                          className="space-y-2 min-w-[220px]"
                        >
                          <textarea
                            rows={2}
                            autoFocus
                            value={editingDraft}
                            onChange={(e) => setEditingDraft(e.target.value)}
                            aria-label="Edit message text"
                            className="w-full px-2.5 py-1.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[14px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={editSaving}
                              onClick={() => {
                                setEditingMessageId(null);
                                setEditingDraft('');
                              }}
                              className="px-2.5 py-1 rounded-[7px] text-[12px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={editSaving || !editingDraft.trim()}
                              className="px-2.5 py-1 rounded-[7px] bg-[var(--accent)] text-white text-[12px] font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
                            >
                              {editSaving ? 'Saving…' : 'Save'}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          {msg.text && (
                            <p className="text-[15px] leading-[1.42] text-[var(--fg)] whitespace-pre-wrap break-words">
                              {msg.text}
                            </p>
                          )}

                          {/* Rich structured block */}
                          {msg.block && (
                            <MessageBlock
                              messageId={msg.id}
                              block={msg.block}
                              isOwn={isOwn}
                              currentUid={currentUid}
                              canModerateBlock={
                                isOwn ||
                                (chat.kind === 'group' &&
                                  (chat.myRole === 'owner' || chat.myRole === 'admin'))
                              }
                              humanMembers={chat.members.filter((m) => !m.isAi)}
                              localVotedOptionId={localAnonVotes?.[`${chat.id}:${msg.id}`] ?? null}
                              liveGamesById={liveGamesById}
                              busyGameId={busyGameId}
                              onPlayGameMove={onPlayGameMove}
                              onVote={onVote}
                              onCloseVote={onCloseVote}
                              onToggleTask={onToggleTask}
                              onAssignTask={onAssignTask}
                              onAgreeDecision={onAgreeDecision}
                              onPlayTicTacToe={onPlayTicTacToe}
                              onResetTicTacToe={onResetTicTacToe}
                              onRevealHiddenById={onRevealHiddenById}
                            />
                          )}
                        </>
                      )}

                      {/* Timestamp, edited indicator & delivery/seen status (DM-only seen) */}
                      <div className="flex items-center justify-end gap-1 mt-1">
                        {msg.editedAtMs && !isDeleted && (
                          <span className="text-[10.5px] text-[var(--fg3)] leading-none">
                            Edited ·
                          </span>
                        )}
                        <span className="text-[11px] text-[var(--fg2)] tabular-nums leading-none">
                          {msg.time}
                        </span>
                        {isOwn && !isDeleted && (
                          msg.deliveryStatus === 'sending' || msg.deliveryStatus === 'queued' ? (
                            <Clock
                              aria-label={msg.deliveryStatus === 'queued' ? 'Queued offline' : 'Sending'}
                              className="w-3 h-3 text-[var(--fg3)]"
                              strokeWidth={2}
                            />
                          ) : chat.kind === 'dm' && showDmSeenMarks && msg.seen ? (
                            <CheckCheck
                              aria-label="Seen"
                              className="w-3.5 h-3.5 text-[var(--accent)]"
                              strokeWidth={2}
                            />
                          ) : (
                            <Check
                              aria-label="Sent"
                              className="w-3.5 h-3.5 text-[var(--fg2)]"
                              strokeWidth={2}
                            />
                          )
                        )}
                      </div>
                    </div>

                    {/* Subtle hover/focus actions on right for incoming messages */}
                    {!isOwn &&
                      !isDeleted &&
                      (onDeleteMessageForMe || canDeleteForEveryone || onOpenReportMessage) && (
                        <div className="flex items-center gap-0.5 opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 transition-opacity mb-1">
                          {onOpenReportMessage && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenReportMessage(
                                  chat.id,
                                  msg.id,
                                  isAiMsg ? msg.aiName || msg.senderName : msg.senderName
                                )
                              }
                              aria-label="Report message"
                              title="Report message"
                              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--danger)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteMessageForMe && (
                            <button
                              type="button"
                              onClick={() => void onDeleteMessageForMe(msg.id)}
                              aria-label="Delete for me"
                              title="Delete for me"
                              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--fg)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteForEveryone && (
                            <button
                              type="button"
                              onClick={() => void onDeleteMessageForEveryone?.(msg.id)}
                              aria-label="Delete for everyone"
                              title="Delete for everyone"
                              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--danger)] hover:bg-[var(--bg)] border border-transparent hover:border-[var(--line)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                  </div>
                );
              })}

              {/* Task 14 & 17: Owner-only notices merged into this owner's chat view */}
              {chatOwnerNotices.map((notice) => {
                const actionLabel =
                  notice.action === 'see-plans'
                    ? 'See plans'
                    : notice.action === 'raise-limit'
                      ? 'Raise limit'
                      : notice.action === 'fix-key'
                        ? 'Replace key'
                        : 'Manage AI';
                return (
                  <div
                    key={notice.id}
                    data-testid={`owner-notice-${notice.id}`}
                    className={`max-w-[440px] mx-auto my-2 rounded-[14px] px-4 py-3 border ${
                      notice.tone === 'danger'
                        ? 'bg-[var(--danger-soft)] border-[var(--danger)]/25'
                        : 'bg-[var(--warn-soft)] border-[var(--warn)]/25'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {notice.tone === 'danger' ? (
                        <AlertCircle
                          className="w-4 h-4 mt-0.5 shrink-0 text-[var(--danger)]"
                          strokeWidth={2}
                        />
                      ) : (
                        <Clock
                          className="w-4 h-4 mt-0.5 shrink-0 text-[var(--warn)]"
                          strokeWidth={2}
                        />
                      )}
                      <div className="flex-1 min-w-0">
                        <p
                          className={`text-[13.5px] font-semibold ${
                            notice.tone === 'danger' ? 'text-[var(--danger)]' : 'text-[var(--warn)]'
                          }`}
                        >
                          {notice.title}
                        </p>
                        <p className="text-[13px] text-[var(--fg)] mt-0.5 leading-snug">
                          {notice.body}
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-[var(--line)]/40 text-[12px]">
                          <span className="text-[var(--fg2)]">Only you can see this</span>
                          <div className="flex items-center gap-2">
                            {notice.action && onNoticeAction && (
                              <button
                                type="button"
                                onClick={() => onNoticeAction(notice)}
                                className={`font-semibold hover:underline cursor-pointer ${
                                  notice.tone === 'danger'
                                    ? 'text-[var(--danger)]'
                                    : 'text-[var(--warn)]'
                                }`}
                              >
                                {actionLabel}
                              </button>
                            )}
                            {onDismissNotice && (
                              <button
                                type="button"
                                onClick={() => onDismissNotice(notice.id)}
                                className="text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
                              >
                                Dismiss
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Task 14: Stopped runs confirmation banner */}
              {stoppedRunsByMe.slice(0, 2).map((run) => (
                <div key={run.id} className="flex justify-center py-1">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[10px] bg-[var(--bg)]/90 border border-[var(--line)] text-[12.5px] text-[var(--fg2)]">
                    <span>You stopped {run.aiName} · nothing was posted</span>
                  </div>
                </div>
              ))}

              {/* Live AI writing indicator (Firestore runs + local sample responding state) */}
              <AnimatePresence>
                {runningRuns.map((run) => {
                  const canStopThis =
                    run.triggeredBy === currentUid || run.ownerId === currentUid;
                  return (
                    <motion.div
                      key={run.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      className="flex items-end gap-2"
                    >
                      <Avatar name={run.aiName} isAi pattern="atlas" size="sm" />
                      <div className="rounded-[18px] rounded-bl-[5px] bg-[var(--bubble-in)] border border-[var(--line)]/60 px-3.5 py-2.5 flex items-center gap-3">
                        <div className="flex items-center gap-1.5 text-[13.5px] text-[var(--fg2)]">
                          <span>{run.aiName} is writing…</span>
                          <span className="inline-flex gap-0.5">
                            <span className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce" />
                            <span
                              className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce"
                              style={{ animationDelay: '120ms' }}
                            />
                            <span
                              className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce"
                              style={{ animationDelay: '240ms' }}
                            />
                          </span>
                        </div>
                        {canStopThis && onStopRun && (
                          <button
                            type="button"
                            onClick={() => onStopRun(run.id)}
                            className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)] text-[11.5px] font-semibold cursor-pointer"
                          >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            <span>Stop</span>
                          </button>
                        )}
                      </div>
                    </motion.div>
                  );
                })}

                {isAiResponding && runningRuns.length === 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    className="flex items-end gap-2"
                  >
                    <Avatar
                      name={respondingAiName || 'Atlas'}
                      isAi
                      pattern={activeAi?.pattern || 'atlas'}
                      size="sm"
                    />
                    <div className="rounded-[18px] rounded-bl-[5px] bg-[var(--bubble-in)] border border-[var(--line)]/60 px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 text-[12px] mb-1">
                        <span className="font-semibold text-[var(--fg)]">You</span>
                        <AiTag size="xs" />
                        <span className="text-[var(--fg2)]">{respondingAiName || 'Atlas'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[13.5px] text-[var(--fg2)]">
                        <span>{respondingAiName || 'Atlas'} is writing…</span>
                        <span className="inline-flex gap-0.5">
                          <span className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce" />
                          <span
                            className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce"
                            style={{ animationDelay: '120ms' }}
                          />
                          <span
                            className="w-1 h-1 rounded-full bg-[var(--fg2)] animate-bounce"
                            style={{ animationDelay: '240ms' }}
                          />
                        </span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* Bottom AI Control Bar + Composer */}
          <div className="bg-[var(--bg)] border-t border-[var(--line)] shrink-0 px-3 sm:px-5 py-2.5">
            <div className="max-w-[680px] mx-auto space-y-2">
              {/* Task 14: Composer preview for blocks drafted via 'Ask AI to build blocks' */}
              {pendingDraftBlocks.length > 0 && (
                <div className="rounded-[11px] border border-[var(--accent)]/40 bg-[var(--accent-soft)]/45 px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-[var(--fg)]">
                      Drafted blocks ready ({pendingDraftBlocks.length})
                    </p>
                    <p className="text-[11.5px] text-[var(--fg2)] truncate">
                      {pendingDraftBlocks
                        .map((b) =>
                          b.type === 'text'
                            ? b.text.slice(0, 40)
                            : b.type === 'table'
                              ? `Table: ${b.title || b.headers.join(', ')}`
                              : `Tasks: ${b.title || `${b.items.length} items`}`
                        )
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onClearPendingDraftBlocks && (
                      <button
                        type="button"
                        onClick={onClearPendingDraftBlocks}
                        className="h-7 px-2.5 rounded-[7px] text-[12px] text-[var(--fg2)] hover:bg-[var(--bg)] cursor-pointer"
                      >
                        Discard
                      </button>
                    )}
                    {onSendPendingDraftBlocks && (
                      <button
                        type="button"
                        onClick={onSendPendingDraftBlocks}
                        className="h-7 px-3 rounded-[7px] bg-[var(--accent)] text-white text-[12px] font-semibold hover:opacity-90 cursor-pointer"
                      >
                        Send blocks
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* AI Control Bar */}
              <div className="flex items-center gap-1.5 flex-wrap relative">
                {/* AI Toggle */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={aiEnabled}
                  aria-label="Enable AI assistance in composer"
                  onClick={onToggleAiEnabled}
                  className="inline-flex items-center gap-1.5 h-7 px-2 rounded-full border border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)] transition-colors cursor-pointer"
                >
                  <span className="text-[11.5px] font-semibold text-[var(--fg)]">AI</span>
                  <span
                    className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${
                      aiEnabled ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--fg3)] justify-start'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
                  </span>
                </button>

                {/* Active AI selector (includes active AIs in this chat & user's own AIs) */}
                <div className="relative">
                  <button
                    type="button"
                    disabled={!aiEnabled}
                    onClick={() => {
                      setAiMenuOpen((o) => !o);
                      setPersMenuOpen(false);
                    }}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[12px] font-medium transition-colors ${
                      aiEnabled
                        ? 'border-[var(--line)] bg-[var(--fill)]/70 text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer'
                        : 'border-[var(--line)]/60 text-[var(--fg3)] cursor-not-allowed'
                    }`}
                  >
                    <span>{activeAi?.name || 'Atlas'}</span>
                    {activeAi?.status === 'limit' && (
                      <span className="text-[var(--warn)] text-[11px]">· {activeAi.resetIn}</span>
                    )}
                    <ChevronDown className="w-3 h-3 text-[var(--fg2)]" />
                  </button>

                  {aiMenuOpen && (
                    <div className="absolute bottom-9 left-0 z-30 w-56 rounded-[12px] bg-[var(--elevated)] border border-[var(--line)] shadow-lg py-1">
                      {selectableAis.map((ai) => (
                        <button
                          key={ai.id}
                          type="button"
                          onClick={() => {
                            onSelectActiveAi(ai.id);
                            setAiMenuOpen(false);
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-[var(--fill)] text-[13px] cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--fg)] truncate">
                              {ai.name}
                              {!ai.isMine && (
                                <span className="text-[11px] text-[var(--fg2)] font-normal">
                                  {' '}
                                  · {ai.ownerName}
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-[var(--fg2)] truncate">
                              {ai.status === 'limit'
                                ? `Limit · resets in ${ai.resetIn}`
                                : ai.status === 'error'
                                  ? 'API key rejected'
                                  : `${ai.role}${ai.model ? ` · ${ai.model}` : ''}`}
                            </p>
                          </div>
                          {ai.id === activeAi?.id && (
                            <Check className="w-4 h-4 text-[var(--accent)] shrink-0" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Personality selector */}
                <div className="relative">
                  <button
                    type="button"
                    disabled={!aiEnabled}
                    onClick={() => {
                      setPersMenuOpen((o) => !o);
                      setAiMenuOpen(false);
                    }}
                    className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[12px] font-medium transition-colors ${
                      aiEnabled
                        ? 'border-[var(--line)] bg-[var(--fill)]/70 text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer'
                        : 'border-[var(--line)]/60 text-[var(--fg3)] cursor-not-allowed'
                    }`}
                  >
                    <span>{displayPersonalityName}</span>
                    <ChevronDown className="w-3 h-3 text-[var(--fg2)]" />
                  </button>

                  {persMenuOpen && (
                    <div className="absolute bottom-9 left-0 z-30 w-44 rounded-[12px] bg-[var(--elevated)] border border-[var(--line)] shadow-lg py-1">
                      {personalities.length > 0 && onSelectPersonalityId
                        ? personalities.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                onSelectPersonalityId(p.id, p.name);
                                setPersMenuOpen(false);
                              }}
                              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--fill)] text-[13px] text-[var(--fg)] cursor-pointer"
                            >
                              <span className="truncate">{p.name}</span>
                              {p.id === selectedPersonalityId && (
                                <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                              )}
                            </button>
                          ))
                        : PERSONALITIES.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => {
                                onSelectPersonality(p);
                                setPersMenuOpen(false);
                              }}
                              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-[var(--fill)] text-[13px] text-[var(--fg)] cursor-pointer"
                            >
                              <span>{p}</span>
                              {p === personality && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                            </button>
                          ))}
                    </div>
                  )}
                </div>

                {/* Learning toggle (Patient tutor when owner sends) */}
                <button
                  type="button"
                  disabled={!aiEnabled}
                  aria-pressed={learningEnabled}
                  onClick={onToggleLearning}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[12px] font-medium transition-colors ${
                    !aiEnabled
                      ? 'border-[var(--line)]/60 text-[var(--fg3)] cursor-not-allowed'
                      : learningEnabled
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer'
                  }`}
                >
                  <BookOpen className="w-3 h-3" strokeWidth={2} />
                  <span>Learning</span>
                </button>

                {/* Stop AI button */}
                <button
                  type="button"
                  disabled={!isAiResponding && !activeRunForStop}
                  onClick={() => {
                    if (activeRunForStop && onStopRun) {
                      onStopRun(activeRunForStop.id);
                    } else {
                      onStopAi();
                    }
                  }}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[12px] font-medium transition-colors ${
                    isAiResponding || activeRunForStop
                      ? 'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)] cursor-pointer'
                      : 'border-[var(--line)]/60 text-[var(--fg3)] cursor-not-allowed'
                  }`}
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>Stop</span>
                </button>
              </div>

              {/* Composer Input Row */}
              {pendingOutboxCount > 0 && (
                <div className="flex items-center justify-between px-2 text-[11.5px] text-[var(--fg2)]">
                  <span>
                    {pendingOutboxCount} {pendingOutboxCount === 1 ? 'item' : 'items'} queued in outbox
                  </span>
                </div>
              )}
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenBlockBuilder}
                  aria-label="Add structured block to message"
                  className="w-10 h-10 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)] text-[var(--fg)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                >
                  <Plus className="w-5 h-5" strokeWidth={1.9} />
                </button>

                <input
                  type="text"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    if (e.target.value.trim().length > 0) {
                      onComposerTyping?.();
                    }
                  }}
                  placeholder={`Message · @${activeAi?.name || 'Atlas'} to ask`}
                  aria-label="Message input"
                  className="flex-1 h-10 px-4 rounded-full bg-[var(--fill)] text-[14.5px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                />

                <button
                  type="submit"
                  disabled={!draft.trim()}
                  aria-label="Send message"
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    draft.trim()
                      ? 'bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer'
                      : 'bg-[var(--fill)] text-[var(--fg3)] cursor-not-allowed'
                  }`}
                >
                  <ArrowUp className="w-5 h-5" strokeWidth={2.2} />
                </button>
              </form>
            </div>
          </div>
        </>
      )}

      {/* IN-CHAT PROJECTS TAB */}
      {subTab === 'projects' && (
        <div className="flex-1 overflow-y-auto hai-scroll px-4 sm:px-6 py-5 bg-[var(--surface)]">
          <div className="max-w-[680px] mx-auto">
            {activeChatProject ? (
              <div className="space-y-4">
                {chatProjects.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {chatProjects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setActiveInChatProjectId(p.id)}
                        className={`px-3 py-1.5 rounded-[9px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
                          activeChatProject.id === p.id
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg2)] hover:text-[var(--fg)]'
                        }`}
                      >
                        {p.title}
                      </button>
                    ))}
                  </div>
                )}

                <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[17px] font-semibold text-[var(--fg)] truncate">
                        {activeChatProject.title}
                      </h3>
                      <p className="text-[13px] text-[var(--fg2)] mt-0.5 tabular-nums">
                        {activeChatProject.counts?.tasksDone ??
                          activeChatProject.tasks.filter((t) => t.done).length}{' '}
                        of{' '}
                        {activeChatProject.counts?.tasksTotal ?? activeChatProject.tasks.length}{' '}
                        tasks
                        {activeChatProject.dueDate
                          ? ` · ${activeChatProject.dueDate}`
                          : ''}{' '}
                        · {activeChatProject.membersCount}{' '}
                        {activeChatProject.membersCount === 1 ? 'person' : 'people'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onOpenCreateProjectForChat && (
                        <button
                          type="button"
                          onClick={() => onOpenCreateProjectForChat(chat.id)}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] bg-[var(--fill)] text-[12px] font-medium text-[var(--fg)] hover:opacity-85 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>New project</span>
                        </button>
                      )}
                      <FolderKanban className="w-5 h-5 text-[var(--fg2)] shrink-0" />
                    </div>
                  </div>

                  {/* Segmented switcher */}
                  <div className="mt-4 inline-flex items-center gap-1 p-1 rounded-[10px] bg-[var(--fill)]">
                    {(
                      [
                        {
                          id: 'tasks' as const,
                          label: `Tasks (${activeChatProject.counts?.tasksTotal ?? activeChatProject.tasks.length})`,
                        },
                        {
                          id: 'notes' as const,
                          label: `Notes (${activeChatProject.counts?.notes ?? activeChatProject.notes.length})`,
                        },
                        {
                          id: 'files' as const,
                          label: `Files (${activeChatProject.counts?.files ?? activeChatProject.files.length})`,
                        },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setProjectSubTab(st.id)}
                        className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-medium transition-colors cursor-pointer tabular-nums ${
                          projectSubTab === st.id
                            ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                            : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {projectSubTab === 'tasks' && (
                  <div className="space-y-3">
                    {onAddProjectTask && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const text = inChatTaskText.trim();
                          if (!text) return;
                          onAddProjectTask(activeChatProject.id, { text });
                          setInChatTaskText('');
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          maxLength={120}
                          value={inChatTaskText}
                          onChange={(e) => setInChatTaskText(e.target.value)}
                          placeholder="Add a task to this project…"
                          aria-label="New project task in chat"
                          className="flex-1 h-9 px-3 rounded-[9px] bg-[var(--bg)] border border-[var(--line)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--fg3)]"
                        />
                        <button
                          type="submit"
                          disabled={!inChatTaskText.trim()}
                          className="h-9 px-3.5 rounded-[9px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          Add
                        </button>
                      </form>
                    )}

                    {activeChatProject.tasks.length === 0 ? (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center">
                        <p className="text-[14px] font-semibold text-[var(--fg)]">No tasks yet</p>
                        <p className="text-[12.5px] text-[var(--fg2)] mt-1">
                          Add a task above or share a Task list block in Chat.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70 overflow-hidden">
                        {activeChatProject.tasks.map((task) => (
                          <div
                            key={task.id}
                            className="px-4 py-3 flex items-center gap-3 hover:bg-[var(--fill)]/50 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => onToggleProjectTask(activeChatProject.id, task.id)}
                              aria-pressed={task.done}
                              aria-label={`Toggle project task ${task.title}`}
                              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <span
                                className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 ${
                                  task.done
                                    ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                                    : 'border-[var(--fg3)]'
                                }`}
                              >
                                {task.done && <Check className="w-3 h-3" strokeWidth={3} />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-[14.5px] ${
                                    task.done ? 'line-through text-[var(--fg2)]' : 'text-[var(--fg)]'
                                  }`}
                                >
                                  {task.title}
                                </p>
                                <p className="text-[12px] text-[var(--fg2)] mt-0.5">
                                  {task.assignee || 'Unassigned'}
                                  {task.due ? ` · ${task.due}` : ''}
                                  {task.ref
                                    ? ' · Synced with chat'
                                    : task.meta
                                      ? ` · ${task.meta}`
                                      : ''}
                                </p>
                              </div>
                            </button>
                            {onDeleteProjectTask && (
                              <button
                                type="button"
                                onClick={() => onDeleteProjectTask(activeChatProject.id, task.id)}
                                aria-label={`Delete project task ${task.title}`}
                                className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {projectSubTab === 'notes' && (
                  <div className="space-y-2.5">
                    {onAddProjectNote && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const t = inChatNoteTitle.trim();
                          const b = inChatNoteBody.trim();
                          if (!t || !b) return;
                          onAddProjectNote(activeChatProject.id, { title: t, body: b });
                          setInChatNoteTitle('');
                          setInChatNoteBody('');
                        }}
                        className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-3.5 space-y-2"
                      >
                        <input
                          type="text"
                          maxLength={120}
                          value={inChatNoteTitle}
                          onChange={(e) => setInChatNoteTitle(e.target.value)}
                          placeholder="Note title…"
                          aria-label="New project note title in chat"
                          className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                        />
                        <textarea
                          rows={2}
                          maxLength={4000}
                          value={inChatNoteBody}
                          onChange={(e) => setInChatNoteBody(e.target.value)}
                          placeholder="Write a note…"
                          aria-label="New project note body in chat"
                          className="w-full p-2.5 rounded-[9px] bg-[var(--fill)] text-[13px] text-[var(--fg)] resize-none"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={!inChatNoteTitle.trim() || !inChatNoteBody.trim()}
                            className="h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                          >
                            Add note
                          </button>
                        </div>
                      </form>
                    )}

                    {activeChatProject.notes.length === 0 ? (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center">
                        <p className="text-[14px] font-semibold text-[var(--fg)]">No notes yet</p>
                        <p className="text-[12.5px] text-[var(--fg2)] mt-1">
                          Decided decision blocks will also appear here when enabled.
                        </p>
                      </div>
                    ) : (
                      activeChatProject.notes.map((note) => {
                        const isEditing = editingInChatNoteId === note.id;
                        return (
                          <div
                            key={note.id}
                            className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4"
                          >
                            {isEditing && onEditProjectNote ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const t = editInChatNoteTitle.trim();
                                  const b = editInChatNoteBody.trim();
                                  if (!t || !b) return;
                                  onEditProjectNote(activeChatProject.id, {
                                    noteId: note.id,
                                    title: t,
                                    body: b,
                                  });
                                  setEditingInChatNoteId(null);
                                }}
                                className="space-y-2"
                              >
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={editInChatNoteTitle}
                                  onChange={(e) => setEditInChatNoteTitle(e.target.value)}
                                  className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                                />
                                <textarea
                                  rows={2}
                                  maxLength={4000}
                                  value={editInChatNoteBody}
                                  onChange={(e) => setEditInChatNoteBody(e.target.value)}
                                  className="w-full p-2.5 rounded-[9px] bg-[var(--fill)] text-[13px] text-[var(--fg)] resize-none"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingInChatNoteId(null)}
                                    className="h-7 px-2.5 rounded-[7px] text-[12px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="submit"
                                    className="h-7 px-3 rounded-[7px] bg-[var(--accent)] text-white text-[12px] font-semibold cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-[15px] font-semibold text-[var(--fg)]">
                                    {note.title}
                                  </p>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {onEditProjectNote && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingInChatNoteId(note.id);
                                          setEditInChatNoteTitle(note.title);
                                          setEditInChatNoteBody(note.body);
                                        }}
                                        aria-label={`Edit note ${note.title}`}
                                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onDeleteProjectNote && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteProjectNote(activeChatProject.id, note.id)}
                                        aria-label={`Delete note ${note.title}`}
                                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <p className="text-[13.5px] text-[var(--fg2)] mt-1 leading-relaxed whitespace-pre-wrap">
                                  {note.body}
                                </p>
                                <p className="text-[11.5px] text-[var(--fg3)] mt-2">
                                  {note.author} · {note.updatedAt}
                                </p>
                              </>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {projectSubTab === 'files' && (
                  activeChatProject.files.length === 0 ? (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center">
                      <FileText className="w-6 h-6 text-[var(--fg3)] mx-auto mb-2" />
                      <p className="text-[14px] font-semibold text-[var(--fg)]">No files yet</p>
                      <p className="text-[12.5px] text-[var(--fg2)] mt-1">
                        Shared files will appear here once file uploads are enabled.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70">
                      {activeChatProject.files.map((file) => (
                        <div key={file.id} className="px-4 py-3 flex items-center gap-3">
                          <div className="w-9 h-9 rounded-[8px] bg-[var(--fill)] flex items-center justify-center text-[var(--fg2)]">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[14px] font-medium text-[var(--fg)] truncate">
                              {file.name}
                            </p>
                            <p className="text-[12px] text-[var(--fg2)] tabular-nums">
                              {file.size} · {file.type}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </div>
            ) : (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center space-y-2.5">
                <p className="text-[15px] font-semibold text-[var(--fg)]">No project linked yet</p>
                <p className="text-[13px] text-[var(--fg2)]">
                  Create a project for {chat.name} to collect tasks and save decisions as notes.
                </p>
                {onOpenCreateProjectForChat && (
                  <button
                    type="button"
                    onClick={() => onOpenCreateProjectForChat(chat.id)}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>New project</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* IN-CHAT FIGHT (TASK 20: 3-ROUND LIVE FIGHT + SCOREBOARD) */}
      {subTab === 'fight' && (
        <ChatFightPanel
          chat={chat}
          isLiveMode={Boolean(currentUid)}
          sampleFight={fight}
          onSampleVoteFight={onVoteFight}
          onSampleRunNextRound={onRunNextFightRound}
          onSampleStartNewFight={onStartNewFight}
          ownerNotices={ownerNotices}
          onNoticeAction={onNoticeAction}
          onDismissNotice={onDismissNotice}
        />
      )}

      {/* IN-CHAT OVERVIEW TAB */}
      {subTab === 'overview' && (
        <div className="flex-1 overflow-y-auto hai-scroll px-4 sm:px-6 py-5 bg-[var(--surface)]">
          <div className="max-w-[680px] mx-auto space-y-4">
            {/* Group identity */}
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex items-center gap-3.5">
              <Avatar
                name={chat.name}
                src={chat.avatarUrl}
                initials={chat.initials}
                isAi={chat.kind === 'ai'}
                pattern={chat.aiPattern}
                limitRing={chat.limitRing}
                size="xl"
              />
              <div className="min-w-0">
                <h3 className="text-[17px] font-semibold text-[var(--fg)]">{chat.name}</h3>
                <p className="text-[13px] text-[var(--fg2)] mt-0.5">{chat.subtitle}</p>
                <p className="text-[12px] text-[var(--fg3)] mt-1">
                  People are reached by @username · No phone numbers shown
                </p>
              </div>
            </div>

            {/* Group Rules (Task 16: chat-rules) */}
            {chat.kind === 'group' && (
              <ChatRulesSection
                chat={chat}
                canEdit={chat.myRole === 'owner' || chat.myRole === 'admin'}
                onSaveRules={onSaveChatRules}
              />
            )}

            {/* Daily Summaries (Task 16: chat-summaries) */}
            {chat.kind === 'group' && (
              <ChatSummariesSection
                chat={chat}
                summaries={chatSummaries}
                canEdit={chat.myRole === 'owner' || chat.myRole === 'admin'}
                currentUserFirstName={currentUserFirstName}
                onSaveSettings={onSaveSummariesSettings}
                onRunSummary={onRunChatSummary}
              />
            )}

            {/* Chat Preferences (direct client member doc writes) */}
            {onUpdateChatPref && (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  {
                    key: 'pinned' as const,
                    label: chat.pinned ? 'Pinned' : 'Pin',
                    active: Boolean(chat.pinned),
                    icon: Pin,
                  },
                  {
                    key: 'favourite' as const,
                    label: chat.favourite ? 'Favourite' : 'Favourite',
                    active: Boolean(chat.favourite),
                    icon: Star,
                  },
                  {
                    key: 'muted' as const,
                    label: chat.muted ? 'Muted' : 'Mute',
                    active: Boolean(chat.muted),
                    icon: VolumeX,
                  },
                  {
                    key: 'archived' as const,
                    label: chat.archived ? 'Archived' : 'Archive',
                    active: Boolean(chat.archived),
                    icon: Archive,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onUpdateChatPref(chat.id, { [item.key]: !item.active })}
                      className={`h-9 px-3 rounded-[10px] border text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        item.active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Group Admin / Owner Controls: Rename & Invite Code */}
            {chat.kind === 'group' &&
              (chat.myRole === 'owner' || chat.myRole === 'admin') &&
              (onRenameGroup || onCreateInvite) && (
                <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3">
                  {onRenameGroup && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = editingTitle.trim();
                        if (!trimmed || trimmed === chat.name) return;
                        setRenamingBusy(true);
                        void onRenameGroup(chat.id, trimmed).finally(() => setRenamingBusy(false));
                      }}
                      className="space-y-1.5"
                    >
                      <label
                        htmlFor="group-rename-input"
                        className="block text-[12px] font-semibold text-[var(--fg2)]"
                      >
                        Group title
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="group-rename-input"
                          type="text"
                          maxLength={60}
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          className="flex-1 h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                        />
                        <button
                          type="submit"
                          disabled={renamingBusy || !editingTitle.trim() || editingTitle.trim() === chat.name}
                          className="h-9 px-3.5 rounded-[9px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          {renamingBusy ? 'Saving…' : 'Rename'}
                        </button>
                      </div>
                    </form>
                  )}

                  {onCreateInvite && (
                    <div className="pt-2 border-t border-[var(--line)]/70 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[13.5px] font-medium text-[var(--fg)]">Invite code</p>
                        <p className="text-[12px] text-[var(--fg2)]">
                          8 characters · valid 7 days · up to 50 joins
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={inviteBusy}
                        onClick={() => {
                          setInviteBusy(true);
                          void onCreateInvite(chat.id)
                            .then((res) => {
                              if (res) setGeneratedInvite(res);
                            })
                            .finally(() => setInviteBusy(false));
                        }}
                        className="h-9 px-3.5 rounded-[9px] border border-[var(--line)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{inviteBusy ? 'Creating…' : 'Create invite code'}</span>
                      </button>

                      {generatedInvite && (
                        <div className="w-full mt-1 rounded-[10px] bg-[var(--fill)] px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-mono text-[15px] font-bold tracking-widest text-[var(--fg)]">
                              {generatedInvite.code}
                            </p>
                            <p className="text-[11px] text-[var(--fg2)]">
                              Up to {generatedInvite.maxUses} uses · expires{' '}
                              {new Date(generatedInvite.expiresAt).toLocaleDateString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void navigator.clipboard?.writeText(generatedInvite.code)}
                            className="h-8 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12px] font-medium text-[var(--fg)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* Members & AIs (including Task 12 chat-consent controls) */}
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--fg2)]">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  <span>Members and AIs ({chat.members.length})</span>
                </div>
                {onOpenChooseAi && chat.kind !== 'ai' && (
                  <button
                    type="button"
                    onClick={() => onOpenChooseAi(chat.id)}
                    className="h-7 px-2.5 rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-85 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add AI</span>
                  </button>
                )}
              </div>
              <ul className="divide-y divide-[var(--line)]/70">
                {chat.members.map((member) => {
                  const isSelf = Boolean(currentUid && member.id === currentUid);
                  const canChangeRole =
                    chat.kind === 'group' &&
                    !member.isAi &&
                    !isSelf &&
                    chat.myRole === 'owner' &&
                    Boolean(onSetMemberRole);
                  const canKick =
                    chat.kind === 'group' &&
                    !member.isAi &&
                    !isSelf &&
                    Boolean(onRemoveMember) &&
                    (chat.myRole === 'owner' ||
                      (chat.myRole === 'admin' && member.memberRole === 'member'));

                  // Task 12 AI consent & removal state
                  const myConsentKey = currentUid || 'me';
                  const myConsentChoice = member.isAi
                    ? member.consents?.[myConsentKey] ??
                      (member.status === 'pending' ? 'pending' : 'yes')
                    : undefined;
                  const consentEntries = member.consents ? Object.values(member.consents) : [];
                  const agreedCount = consentEntries.filter((c) => c === 'yes').length;
                  const totalConsentCount = consentEntries.length;
                  const canRemoveThisAi =
                    member.isAi &&
                    chat.kind !== 'ai' &&
                    Boolean(onRemoveAiFromChat) &&
                    (member.ownerId === currentUid ||
                      member.ownerName === 'You' ||
                      chat.myRole === 'owner' ||
                      chat.myRole === 'admin');
                  const activeSinceClock =
                    member.isAi && member.activeSinceMs
                      ? new Date(member.activeSinceMs).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : null;

                  return (
                    <li key={member.id} className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={member.name}
                          src={member.avatarUrl}
                          mediaId={member.isAi ? null : member.avatarMediaId}
                          mediaChatId={chat.id}
                          initials={member.initials}
                          isAi={member.isAi}
                          pattern={member.pattern}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[14.5px] font-medium text-[var(--fg)] truncate">
                              {member.name}
                            </span>
                            {member.isAi && <AiTag size="xs" />}
                            {member.isAi && member.status === 'pending' && (
                              <span className="text-[11px] font-semibold text-[var(--warn)]">
                                · Pending consent
                              </span>
                            )}
                            {member.isAi && member.status === 'active' && myConsentChoice === 'no' && (
                              <span className="text-[11px] font-medium text-[var(--fg2)]">
                                · Consent withdrawn
                              </span>
                            )}
                            {!member.isAi && member.memberRole && (
                              <span className="text-[11px] font-medium text-[var(--fg2)] capitalize">
                                · {member.memberRole}
                              </span>
                            )}
                          </div>
                          <p className="text-[12.5px] text-[var(--fg2)] truncate">
                            {member.isAi
                              ? `Owned by ${member.ownerName || 'Member'} · ${member.role || 'AI'}${
                                  totalConsentCount > 0
                                    ? ` · ${agreedCount}/${totalConsentCount} agreed`
                                    : ''
                                }${activeSinceClock ? ` · reads since ${activeSinceClock}` : ''}`
                              : (() => {
                                  const seenEntry = memberSeenMap[member.id];
                                  const parts = [member.username, seenEntry?.label].filter(Boolean);
                                  return parts.join(' · ');
                                })()}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {canChangeRole && onSetMemberRole && (
                          <select
                            aria-label={`Change role for ${member.name}`}
                            value={member.memberRole || 'member'}
                            onChange={(e) =>
                              void onSetMemberRole(
                                chat.id,
                                member.id,
                                e.target.value as 'owner' | 'admin' | 'member'
                              )
                            }
                            className="h-7 px-2 rounded-[7px] bg-[var(--fill)] text-[12px] text-[var(--fg)] cursor-pointer"
                          >
                            <option value="owner">Owner</option>
                            <option value="admin">Admin</option>
                            <option value="member">Member</option>
                          </select>
                        )}
                        {canKick && onRemoveMember && (
                          <button
                            type="button"
                            onClick={() => void onRemoveMember(chat.id, member.id)}
                            className="h-7 px-2.5 rounded-[7px] text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                        {member.isAi &&
                          (member.status === 'pending' || myConsentChoice === 'pending') &&
                          myConsentChoice === 'pending' && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onOpenConsentForAi) {
                                  onOpenConsentForAi(chat.id, member);
                                } else {
                                  onTriggerMessageAction('consent-sage');
                                }
                              }}
                              className="px-3 py-1 rounded-[8px] bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-85 cursor-pointer shrink-0"
                            >
                              Review consent
                            </button>
                          )}
                        {member.isAi &&
                          chat.kind !== 'ai' &&
                          member.status === 'active' &&
                          myConsentChoice === 'yes' &&
                          onWithdrawAiConsent && (
                            <button
                              type="button"
                              onClick={() => void onWithdrawAiConsent(chat.id, member.id)}
                              className="h-7 px-2.5 rounded-[7px] border border-[var(--line)] text-[12px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)] cursor-pointer"
                            >
                              Withdraw consent
                            </button>
                          )}
                        {member.isAi &&
                          chat.kind !== 'ai' &&
                          member.status === 'active' &&
                          myConsentChoice === 'no' &&
                          onAnswerAiConsent && (
                            <button
                              type="button"
                              onClick={() => void onAnswerAiConsent(chat.id, member.id, 'yes')}
                              className="h-7 px-2.5 rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-85 cursor-pointer"
                            >
                              Allow again
                            </button>
                          )}
                        {member.isAi &&
                          chat.kind !== 'ai' &&
                          member.status === 'active' &&
                          onOpenMuteAi && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenMuteAi(
                                  chat.id,
                                  member.id,
                                  member.name,
                                  Boolean(chat.mutedAiIds?.includes(member.id))
                                )
                              }
                              className="h-7 px-2.5 rounded-[7px] border border-[var(--line)] text-[12px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)] cursor-pointer"
                            >
                              {chat.mutedAiIds?.includes(member.id) ? 'Muted' : 'Mute'}
                            </button>
                          )}
                        {onOpenBlockOrReport &&
                          (member.isAi
                            ? chat.kind !== 'ai' &&
                              member.ownerId !== currentUid &&
                              member.ownerName !== 'You'
                            : member.id !== currentUid && member.id !== 'me') && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenBlockOrReport({
                                  targetType: member.isAi ? 'ai' : 'user',
                                  targetId: member.id,
                                  targetName: member.name,
                                  chatId: chat.id,
                                })
                              }
                              className="h-7 px-2.5 rounded-[7px] border border-[var(--line)] text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                            >
                              Block &amp; report
                            </button>
                          )}
                        {canRemoveThisAi && onRemoveAiFromChat && (
                          <button
                            type="button"
                            onClick={() => void onRemoveAiFromChat(chat.id, member.id)}
                            className="h-7 px-2.5 rounded-[7px] text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                          >
                            Remove AI
                          </button>
                        )}
                      </div>
                      {member.isAi && member.status !== 'pending' && (
                        <>
                          <ChatAiTriggersSection
                            chatId={chat.id}
                            member={member}
                            isOwner={
                              Boolean(currentUid && member.ownerId === currentUid) ||
                              member.ownerName === 'You'
                            }
                            onSave={onUpdateChatAiSettings}
                          />
                          <ChatAiMemorySection
                            chatId={chat.id}
                            member={member}
                            facts={chatMemories.filter((f) => f.aiId === member.id)}
                            isOwner={
                              Boolean(currentUid && member.ownerId === currentUid) ||
                              member.ownerName === 'You'
                            }
                            canForgetAll={
                              Boolean(currentUid && member.ownerId === currentUid) ||
                              member.ownerName === 'You' ||
                              chat.myRole === 'owner' ||
                              chat.myRole === 'admin'
                            }
                            ownerAisRememberFacts={ownerAisRememberFacts}
                            onToggleMemory={onToggleChatAiMemory}
                            onDeleteMemory={onDeleteChatMemory}
                            onForgetAll={onForgetAllMemories}
                          />
                          {chat.kind !== 'ai' && (
                            <ChatAiBotModeSection
                              chatId={chat.id}
                              member={member}
                              isOwner={
                                Boolean(currentUid && member.ownerId === currentUid) ||
                                member.ownerName === 'You'
                              }
                              canCancelReminders={
                                Boolean(currentUid && member.ownerId === currentUid) ||
                                member.ownerName === 'You' ||
                                chat.myRole === 'owner' ||
                                chat.myRole === 'admin'
                              }
                              reminders={chatReminders.filter((r) => r.aiId === member.id)}
                              onSaveBotMode={onSaveChatAiBotMode}
                              onCreateReminder={onCreateChatReminder}
                              onDeleteReminder={onDeleteChatReminder}
                            />
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Leave group / Leave & block / Delete chat actions */}
            {chat.kind === 'group' && (
              <div className="space-y-2">
                {onLeaveGroup && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setActionBusy(true);
                      void onLeaveGroup(chat.id).finally(() => setActionBusy(false));
                    }}
                    className="w-full h-10 rounded-[12px] border border-[var(--line)] bg-[var(--bg)] text-[var(--danger)] text-[13.5px] font-semibold hover:bg-[var(--danger-soft)] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{actionBusy ? 'Leaving group…' : 'Leave group'}</span>
                  </button>
                )}

                {onOpenBlockOrReport && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      onOpenBlockOrReport({
                        targetType: 'chat',
                        targetId: chat.id,
                        targetName: chat.name,
                        chatId: chat.id,
                      })
                    }
                    className="w-full h-10 rounded-[12px] border border-[var(--line)] bg-[var(--bg)] text-[var(--danger)] text-[13.5px] font-semibold hover:bg-[var(--danger-soft)] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Ban className="w-4 h-4" />
                    <span>Leave and block or report group</span>
                  </button>
                )}
              </div>
            )}

            {chat.kind === 'dm' && onOpenBlockOrReport && (() => {
              const otherMember = chat.members.find(
                (m) => !m.isAi && m.id !== currentUid && m.id !== 'me'
              );
              if (!otherMember) return null;
              return (
                <button
                  type="button"
                  onClick={() =>
                    onOpenBlockOrReport({
                      targetType: 'user',
                      targetId: otherMember.id,
                      targetName: otherMember.name,
                      chatId: chat.id,
                    })
                  }
                  className="w-full h-10 rounded-[12px] border border-[var(--line)] bg-[var(--bg)] text-[var(--danger)] text-[13.5px] font-semibold hover:bg-[var(--danger-soft)] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Ban className="w-4 h-4" />
                  <span>Block &amp; report {otherMember.name}</span>
                </button>
              );
            })()}

            {(chat.kind === 'dm' || chat.kind === 'ai') && onClearChat && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setActionBusy(true);
                  void onClearChat(chat.id).finally(() => setActionBusy(false));
                }}
                className="w-full h-10 rounded-[12px] border border-[var(--line)] bg-[var(--bg)] text-[var(--danger)] text-[13.5px] font-semibold hover:bg-[var(--danger-soft)] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>{actionBusy ? 'Clearing chat…' : 'Delete chat'}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </main>
  );
};
