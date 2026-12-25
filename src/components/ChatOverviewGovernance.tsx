import React, { useEffect, useState } from 'react';
import {
  Bell,
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Lock,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOT_POSTS_PER_DAY_MAX,
  CHAT_RULES_INSTRUCTIONS_MAX_CHARS,
  GROUP_AI_HOURLY_CAP,
  REMINDER_TEXT_MAX_CHARS,
} from '../config';
import type {
  ChatMember,
  ChatReminderItem,
  ChatSummaryItem,
  ChatThread,
} from '../types/hai';
import type {
  CreateChatReminderRequest,
  UpdateChatAiBotModeRequest,
  UpdateChatRulesRequest,
  UpdateChatSummariesSettingsRequest,
} from '../types';

/* ============================================================================
 * 1. Minimal 'Edit instructions' Sheet (from kit.tsx modal/sheet design tokens)
 * ============================================================================ */

interface EditInstructionsSheetProps {
  open: boolean;
  initialValue: string;
  saving?: boolean;
  onClose: () => void;
  onSave: (instructions: string) => Promise<void> | void;
}

export const EditInstructionsSheet: React.FC<EditInstructionsSheetProps> = ({
  open,
  initialValue,
  saving = false,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState(initialValue);

  useEffect(() => {
    if (open) setDraft(initialValue);
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedLen = draft.trim().length;
  const overLimit = trimmedLen > CHAT_RULES_INSTRUCTIONS_MAX_CHARS;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit instructions"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] shadow-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[15.5px] font-semibold text-[var(--fg)]">Edit instructions</h3>
            <p className="text-[12px] text-[var(--fg2)]">
              Shared with every AI in this group beneath safety rules.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Edit instructions"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (overLimit || saving) return;
            void onSave(draft);
          }}
          className="p-4 space-y-3"
        >
          <label className="block">
            <span className="sr-only">Instructions for every AI</span>
            <textarea
              rows={5}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="e.g. Keep replies short, use euros for shared bills, and always list open tasks."
              className="w-full px-3 py-2.5 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 resize-none"
            />
          </label>
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-[var(--fg2)]">
              Cannot override HAI safety or privacy rules.
            </span>
            <span
              className={`tabular-nums font-medium ${
                overLimit ? 'text-[var(--danger)]' : 'text-[var(--fg2)]'
              }`}
            >
              {trimmedLen}/{CHAT_RULES_INSTRUCTIONS_MAX_CHARS}
            </span>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-[9px] text-[13px] font-medium text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={overLimit || saving}
              className="h-9 px-4 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save instructions'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Group Rules Section (chat-rules)
 * ============================================================================ */

interface ToggleSwitchProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  disabled = false,
  label,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => !disabled && onChange(!checked)}
    className={`w-10 h-6 rounded-full p-0.5 flex items-center transition-colors shrink-0 ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
    } ${checked ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--fg3)] justify-start'}`}
  >
    <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
  </button>
);

export interface ChatRulesSectionProps {
  chat: ChatThread;
  canEdit: boolean;
  onSaveRules?: (chatId: string, patch: UpdateChatRulesRequest) => Promise<void> | void;
}

export const ChatRulesSection: React.FC<ChatRulesSectionProps> = ({
  chat,
  canEdit,
  onSaveRules,
}) => {
  const cfg = chat.rulesConfig ?? {
    aiMentionOnly: chat.rules?.replyMode?.toLowerCase().includes('mentioned') ?? true,
    quietHours: { on: false, start: '23:00', end: '08:00', tz: 'UTC' },
    allowFights: true,
    onlyAdminsAddAIs: Boolean(chat.rules?.onlyAdminsAddAIs),
    aiPerHour: 10,
    instructions: '',
  };

  const [busy, setBusy] = useState(false);
  const [quietStart, setQuietStart] = useState(cfg.quietHours.start);
  const [quietEnd, setQuietEnd] = useState(cfg.quietHours.end);
  const [quietTz, setQuietTz] = useState(cfg.quietHours.tz || 'UTC');
  const [aiPerHour, setAiPerHour] = useState(cfg.aiPerHour);
  const [instructionsOpen, setInstructionsOpen] = useState(false);

  useEffect(() => {
    setQuietStart(cfg.quietHours.start);
    setQuietEnd(cfg.quietHours.end);
    setQuietTz(cfg.quietHours.tz || 'UTC');
    setAiPerHour(cfg.aiPerHour);
  }, [cfg.quietHours.start, cfg.quietHours.end, cfg.quietHours.tz, cfg.aiPerHour]);

  const applyPatch = async (patch: UpdateChatRulesRequest) => {
    if (!canEdit || !onSaveRules) return;
    setBusy(true);
    try {
      await onSaveRules(chat.id, patch);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--fg2)]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4" />
          <span>Group rules</span>
        </div>
        {!canEdit && <span className="text-[11px] font-normal text-[var(--fg3)]">Admins only</span>}
      </div>

      <div className="divide-y divide-[var(--line)]/70">
        {/* AIs reply only when mentioned */}
        <div className="px-4 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[var(--fg)]">
              AIs reply only when mentioned
            </p>
            <p className="text-[12.5px] text-[var(--fg2)]">
              Blocks unmentioned keyword triggers and unsolicited replies.
            </p>
          </div>
          <ToggleSwitch
            label="AIs reply only when mentioned"
            checked={cfg.aiMentionOnly}
            disabled={!canEdit || busy}
            onChange={(next) => void applyPatch({ aiMentionOnly: next })}
          />
        </div>

        {/* Quiet hours */}
        <div className="px-4 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-[var(--fg)]">Quiet hours</p>
              <p className="text-[12.5px] text-[var(--fg2)] tabular-nums">
                {cfg.quietHours.on
                  ? `${cfg.quietHours.start} – ${cfg.quietHours.end} (${cfg.quietHours.tz || 'UTC'})`
                  : 'Off — AIs can reply at any hour'}
              </p>
            </div>
            <ToggleSwitch
              label="Quiet hours"
              checked={cfg.quietHours.on}
              disabled={!canEdit || busy}
              onChange={(next) =>
                void applyPatch({
                  quietHours: {
                    on: next,
                    start: quietStart,
                    end: quietEnd,
                    tz: quietTz || 'UTC',
                  },
                })
              }
            />
          </div>
          {canEdit && cfg.quietHours.on && (
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <label className="text-[12px] text-[var(--fg2)] inline-flex items-center gap-1.5">
                <span>Start</span>
                <input
                  type="time"
                  aria-label="Quiet hours start"
                  value={quietStart}
                  onChange={(e) => setQuietStart(e.target.value)}
                  className="h-8 px-2 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg)] tabular-nums"
                />
              </label>
              <label className="text-[12px] text-[var(--fg2)] inline-flex items-center gap-1.5">
                <span>End</span>
                <input
                  type="time"
                  aria-label="Quiet hours end"
                  value={quietEnd}
                  onChange={(e) => setQuietEnd(e.target.value)}
                  className="h-8 px-2 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg)] tabular-nums"
                />
              </label>
              <input
                type="text"
                aria-label="Quiet hours timezone"
                value={quietTz}
                onChange={(e) => setQuietTz(e.target.value)}
                placeholder="UTC"
                className="h-8 w-32 px-2 rounded-[8px] bg-[var(--fill)] text-[12px] text-[var(--fg)]"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void applyPatch({
                    quietHours: {
                      on: true,
                      start: quietStart,
                      end: quietEnd,
                      tz: quietTz.trim() || 'UTC',
                    },
                  })
                }
                className="h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12px] font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                Save hours
              </button>
            </div>
          )}
        </div>

        {/* Allow AI fights */}
        <div className="px-4 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[var(--fg)]">Allow AI fights</p>
            <p className="text-[12.5px] text-[var(--fg2)]">
              Let members start structured side-by-side AI debates in this group.
            </p>
          </div>
          <ToggleSwitch
            label="Allow AI fights"
            checked={cfg.allowFights}
            disabled={!canEdit || busy}
            onChange={(next) => void applyPatch({ allowFights: next })}
          />
        </div>

        {/* Only admins add AIs */}
        <div className="px-4 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[var(--fg)]">Only admins can add AIs</p>
            <p className="text-[12.5px] text-[var(--fg2)]">
              Everyone still consents before a new AI joins.
            </p>
          </div>
          <ToggleSwitch
            label="Only admins can add AIs"
            checked={cfg.onlyAdminsAddAIs}
            disabled={!canEdit || busy}
            onChange={(next) => void applyPatch({ onlyAdminsAddAIs: next })}
          />
        </div>

        {/* Max AI replies per hour */}
        <div className="px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[var(--fg)]">AI replies per hour</p>
            <p className="text-[12.5px] text-[var(--fg2)] tabular-nums">
              Group cap across all AIs (1–{GROUP_AI_HOURLY_CAP})
            </p>
          </div>
          {canEdit ? (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={GROUP_AI_HOURLY_CAP}
                aria-label="AI replies per hour"
                value={aiPerHour}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) setAiPerHour(v);
                }}
                onBlur={() => {
                  const clamped = Math.min(
                    GROUP_AI_HOURLY_CAP,
                    Math.max(1, Math.round(aiPerHour || 1))
                  );
                  setAiPerHour(clamped);
                  if (clamped !== cfg.aiPerHour) {
                    void applyPatch({ aiPerHour: clamped });
                  }
                }}
                className="h-8 w-20 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] text-right tabular-nums"
              />
              {aiPerHour !== cfg.aiPerHour && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const clamped = Math.min(
                      GROUP_AI_HOURLY_CAP,
                      Math.max(1, Math.round(aiPerHour || 1))
                    );
                    setAiPerHour(clamped);
                    void applyPatch({ aiPerHour: clamped });
                  }}
                  className="h-8 px-2.5 rounded-[8px] bg-[var(--accent)] text-white text-[12px] font-medium cursor-pointer"
                >
                  Save
                </button>
              )}
            </div>
          ) : (
            <span className="text-[13.5px] font-medium text-[var(--fg)] tabular-nums">
              {cfg.aiPerHour} / hr
            </span>
          )}
        </div>

        {/* Instructions for every AI */}
        <div className="px-4 py-3 flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium text-[var(--fg)]">
              Instructions for every AI
            </p>
            <p className="text-[12.5px] text-[var(--fg2)] mt-0.5 whitespace-pre-wrap break-words">
              {cfg.instructions
                ? cfg.instructions
                : 'No group-wide instructions set.'}
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => setInstructionsOpen(true)}
              className="h-8 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit instructions</span>
            </button>
          )}
        </div>

        {/* Always-on privacy invariants (NOT settings) */}
        <div className="px-4 py-3 bg-[var(--surface)]/60 space-y-1.5">
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--fg2)]">
            <Lock className="w-3.5 h-3.5 text-[var(--fg3)] shrink-0" />
            <span>AIs can’t read hidden text</span>
          </div>
          <div className="flex items-center gap-2 text-[12.5px] text-[var(--fg2)]">
            <Lock className="w-3.5 h-3.5 text-[var(--fg3)] shrink-0" />
            <span>Phone numbers are never shared</span>
          </div>
        </div>
      </div>

      <EditInstructionsSheet
        open={instructionsOpen}
        initialValue={cfg.instructions}
        saving={busy}
        onClose={() => setInstructionsOpen(false)}
        onSave={async (nextText) => {
          await applyPatch({ instructions: nextText });
          setInstructionsOpen(false);
        }}
      />
    </div>
  );
};

/* ============================================================================
 * 3. Daily Summaries Section (chat-summaries)
 * ============================================================================ */

export interface ChatSummariesSectionProps {
  chat: ChatThread;
  summaries: ChatSummaryItem[];
  canEdit: boolean;
  currentUserFirstName?: string;
  onSaveSettings?: (
    chatId: string,
    settings: UpdateChatSummariesSettingsRequest
  ) => Promise<void> | void;
  onRunSummary?: (chatId: string) => Promise<void> | void;
}

function formatSummaryDateKey(dateKey: string): string {
  if (/^\d{8}$/.test(dateKey)) {
    const y = Number(dateKey.slice(0, 4));
    const m = Number(dateKey.slice(4, 6)) - 1;
    const d = Number(dateKey.slice(6, 8));
    const dt = new Date(Date.UTC(y, m, d));
    return dt.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  return dateKey;
}

export const ChatSummariesSection: React.FC<ChatSummariesSectionProps> = ({
  chat,
  summaries,
  canEdit,
  currentUserFirstName = 'You',
  onSaveSettings,
  onRunSummary,
}) => {
  const activeAis = chat.members.filter((m) => m.isAi && m.status === 'active');
  const cfg = chat.summariesConfig ?? {
    on: false,
    time: '21:00',
    writerAiId: activeAis[0]?.id ?? null,
    includeVotes: true,
  };

  const [time, setTime] = useState(cfg.time || '21:00');
  const [writerAiId, setWriterAiId] = useState<string>(
    cfg.writerAiId ?? activeAis[0]?.id ?? ''
  );
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setTime(cfg.time || '21:00');
    setWriterAiId(cfg.writerAiId ?? activeAis[0]?.id ?? '');
  }, [cfg.time, cfg.writerAiId, activeAis.length]);

  const selectedWriter = activeAis.find((a) => a.id === (cfg.writerAiId || writerAiId)) ?? null;
  const resolvedOwnerName = selectedWriter
    ? selectedWriter.ownerName === 'You'
      ? currentUserFirstName
      : (selectedWriter.ownerName || 'its owner').split(' ')[0]
    : 'the AI’s owner';

  const save = async (next: UpdateChatSummariesSettingsRequest) => {
    if (!canEdit || !onSaveSettings) return;
    setBusy(true);
    try {
      await onSaveSettings(chat.id, next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--fg2)]">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4" />
          <span>Daily summaries</span>
        </div>
        {onRunSummary && (
          <button
            type="button"
            disabled={running || !selectedWriter}
            onClick={() => {
              setRunning(true);
              void Promise.resolve(onRunSummary(chat.id)).finally(() => setRunning(false));
            }}
            className="h-7 px-2.5 rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-85 disabled:opacity-45 inline-flex items-center gap-1 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{running ? 'Summarising…' : 'Run summary now'}</span>
          </button>
        )}
      </div>

      <div className="divide-y divide-[var(--line)]/70">
        {/* Enable toggle + exact schedule copy */}
        <div className="px-4 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] font-medium text-[var(--fg)]">Daily recap</p>
            <p className="text-[12.5px] text-[var(--fg2)]">
              {selectedWriter
                ? `posts after ${cfg.time || time} once ${resolvedOwnerName} is online`
                : 'Add an active AI to enable daily summaries'}
            </p>
          </div>
          <ToggleSwitch
            label="Daily summaries"
            checked={cfg.on}
            disabled={!canEdit || busy || activeAis.length === 0}
            onChange={(nextOn) =>
              void save({
                on: nextOn,
                time,
                writerAiId: nextOn ? (writerAiId || activeAis[0]?.id || null) : cfg.writerAiId,
                includeVotes: cfg.includeVotes,
              })
            }
          />
        </div>

        {/* Settings row (time, writer AI, include votes) */}
        <div className="px-4 py-3 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[11.5px] font-medium text-[var(--fg2)] mb-1">
                Summary time
              </span>
              <input
                type="time"
                aria-label="Daily summary time"
                disabled={!canEdit || busy}
                value={time}
                onChange={(e) => {
                  const val = e.target.value;
                  setTime(val);
                  if (/^\d{2}:\d{2}$/.test(val)) {
                    void save({
                      on: cfg.on,
                      time: val,
                      writerAiId: writerAiId || activeAis[0]?.id || null,
                      includeVotes: cfg.includeVotes,
                    });
                  }
                }}
                className="w-full h-8 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] tabular-nums disabled:opacity-60"
              />
            </label>

            <label className="block">
              <span className="block text-[11.5px] font-medium text-[var(--fg2)] mb-1">
                Writer AI
              </span>
              <select
                aria-label="Summary writer AI"
                disabled={!canEdit || busy || activeAis.length === 0}
                value={writerAiId}
                onChange={(e) => {
                  const nextId = e.target.value || null;
                  setWriterAiId(e.target.value);
                  void save({
                    on: nextId ? cfg.on : false,
                    time,
                    writerAiId: nextId,
                    includeVotes: cfg.includeVotes,
                  });
                }}
                className="w-full h-8 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] disabled:opacity-60"
              >
                {activeAis.length === 0 ? (
                  <option value="">No active AIs</option>
                ) : (
                  activeAis.map((ai) => (
                    <option key={ai.id} value={ai.id}>
                      {ai.name} ({ai.ownerName === 'You' ? currentUserFirstName : ai.ownerName})
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              <p className="text-[13px] font-medium text-[var(--fg)]">Include votes</p>
              <p className="text-[11.5px] text-[var(--fg2)]">
                Include poll tallies in the recap. Hidden and non-consenting messages are always skipped.
              </p>
            </div>
            <ToggleSwitch
              label="Include votes in summary"
              checked={cfg.includeVotes}
              disabled={!canEdit || busy}
              onChange={(nextIncludeVotes) =>
                void save({
                  on: cfg.on,
                  time,
                  writerAiId: writerAiId || activeAis[0]?.id || null,
                  includeVotes: nextIncludeVotes,
                })
              }
            />
          </div>
        </div>

        {/* Latest stored summaries (never posted as chat messages) */}
        <div className="px-4 py-3 space-y-3">
          {summaries.length === 0 ? (
            <p className="text-[12.5px] text-[var(--fg2)]">
              No summaries yet. Summaries appear here for group members and are not posted into the chat stream.
            </p>
          ) : (
            summaries.slice(0, 3).map((item) => (
              <div
                key={item.id}
                className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--fg2)]">
                  <span className="font-semibold text-[var(--fg)]">
                    {formatSummaryDateKey(item.dateKey)} · by {item.writerAiName}
                  </span>
                  <span className="tabular-nums">
                    {item.messageCount} msgs
                    {item.skippedCount > 0 ? ` · ${item.skippedCount} skipped` : ''}
                  </span>
                </div>
                <p className="text-[13px] text-[var(--fg)] leading-relaxed">{item.summary}</p>
                {item.decisions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg2)] mb-1">
                      Decisions
                    </p>
                    <ul className="space-y-1">
                      {item.decisions.map((d, idx) => (
                        <li
                          key={idx}
                          className="text-[12.5px] text-[var(--fg)] flex items-start gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)] mt-0.5 shrink-0" />
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {item.tasks.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--fg2)] mb-1">
                      Tasks
                    </p>
                    <ul className="space-y-1">
                      {item.tasks.map((t, idx) => (
                        <li key={idx} className="text-[12.5px] text-[var(--fg)]">
                          • {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Per-AI Bot Mode & Reminders Section (chat-botmode)
 * ============================================================================ */

export interface ChatAiBotModeSectionProps {
  chatId: string;
  member: ChatMember;
  isOwner: boolean;
  canCancelReminders: boolean;
  reminders: ChatReminderItem[];
  onSaveBotMode?: (
    chatId: string,
    aiId: string,
    payload: UpdateChatAiBotModeRequest
  ) => Promise<void> | void;
  onCreateReminder?: (
    chatId: string,
    payload: CreateChatReminderRequest
  ) => Promise<void> | void;
  onDeleteReminder?: (chatId: string, reminderId: string) => Promise<void> | void;
}

export const ChatAiBotModeSection: React.FC<ChatAiBotModeSectionProps> = ({
  chatId,
  member,
  isOwner,
  canCancelReminders,
  reminders,
  onSaveBotMode,
  onCreateReminder,
  onDeleteReminder,
}) => {
  const bot = member.botMode ?? {
    on: Boolean(member.botModeOn),
    startConversations: false,
    createTasks: false,
    reactVotes: false,
    replyUnaddressed: false,
    postsPerDay: 3,
  };

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [postsPerDay, setPostsPerDay] = useState(bot.postsPerDay);
  const [remText, setRemText] = useState('');
  const [remTime, setRemTime] = useState(() => {
    const soon = new Date(Date.now() + 60 * 60 * 1000);
    return soon.toISOString().slice(0, 16);
  });

  useEffect(() => {
    setPostsPerDay(bot.postsPerDay);
  }, [bot.postsPerDay]);

  const updateBot = async (next: UpdateChatAiBotModeRequest) => {
    if (!isOwner || !onSaveBotMode) return;
    setBusy(true);
    try {
      await onSaveBotMode(chatId, member.id, next);
    } finally {
      setBusy(false);
    }
  };

  const activeReminders = reminders.filter((r) => r.status !== 'cancelled');

  return (
    <div className="w-full mt-2 pt-2 border-t border-[var(--line)]/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={`Bot mode for ${member.name}`}
        className="w-full flex items-center justify-between gap-2 text-left text-[12px] text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Bot className="w-3.5 h-3.5" />
          <span>
            Bot mode · {bot.on ? `On (max ${bot.postsPerDay}/day)` : 'Off'}
            {activeReminders.length > 0 ? ` · ${activeReminders.length} reminders` : ''}
          </span>
        </span>
        {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {expanded && (
        <div className="mt-2.5 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] p-3 space-y-3">
          <p className="text-[11.5px] text-[var(--fg2)]">
            {isOwner
              ? 'Works only while you are online. Turning bot mode on posts a notice to the chat.'
              : `Managed by ${member.ownerName || 'its owner'}. Works only while they are online.`}
          </p>

          <div className="space-y-2.5">
            {/* Master Bot Mode switch */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">Bot mode</p>
                <p className="text-[11.5px] text-[var(--fg2)]">
                  Allow proactive check-ins, reminders, and unaddressed replies.
                </p>
              </div>
              <ToggleSwitch
                label={`Toggle Bot mode for ${member.name}`}
                checked={bot.on}
                disabled={!isOwner || busy}
                onChange={(nextOn) =>
                  void updateBot({
                    on: nextOn,
                    startConversations: bot.startConversations,
                    createTasks: bot.createTasks,
                    replyUnaddressed: bot.replyUnaddressed,
                    postsPerDay,
                  })
                }
              />
            </div>

            {/* Start conversations */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">Start conversations</p>
                <p className="text-[11.5px] text-[var(--fg2)]">
                  Post one short check-in after 2 hours of quiet.
                </p>
              </div>
              <ToggleSwitch
                label={`Start conversations for ${member.name}`}
                checked={bot.startConversations}
                disabled={!isOwner || !bot.on || busy}
                onChange={(next) =>
                  void updateBot({
                    on: bot.on,
                    startConversations: next,
                    createTasks: bot.createTasks,
                    replyUnaddressed: bot.replyUnaddressed,
                    postsPerDay,
                  })
                }
              />
            </div>

            {/* Create tasks & reminders */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">
                  Create tasks &amp; reminders
                </p>
                <p className="text-[11.5px] text-[var(--fg2)]">
                  Schedule reminders that post when you are online.
                </p>
              </div>
              <ToggleSwitch
                label={`Create tasks and reminders for ${member.name}`}
                checked={bot.createTasks}
                disabled={!isOwner || !bot.on || busy}
                onChange={(next) =>
                  void updateBot({
                    on: bot.on,
                    startConversations: bot.startConversations,
                    createTasks: next,
                    replyUnaddressed: bot.replyUnaddressed,
                    postsPerDay,
                  })
                }
              />
            </div>

            {/* Reply to unaddressed questions */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">
                  Reply to unaddressed questions
                </p>
                <p className="text-[11.5px] text-[var(--fg2)]">
                  Occasionally answer questions ending in “?” left unanswered for 60s.
                </p>
              </div>
              <ToggleSwitch
                label={`Reply to unaddressed questions for ${member.name}`}
                checked={bot.replyUnaddressed}
                disabled={!isOwner || !bot.on || busy}
                onChange={(next) =>
                  void updateBot({
                    on: bot.on,
                    startConversations: bot.startConversations,
                    createTasks: bot.createTasks,
                    replyUnaddressed: next,
                    postsPerDay,
                  })
                }
              />
            </div>

            {/* Vote and react — ALWAYS DISABLED ('Coming later'); an AI never votes */}
            <div className="flex items-center justify-between gap-3 opacity-70">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-[13px] font-medium text-[var(--fg)]">Vote and react</p>
                  <span className="text-[11px] font-medium text-[var(--fg2)]">Coming later</span>
                </div>
                <p className="text-[11.5px] text-[var(--fg2)]">
                  AIs cannot cast votes in group polls.
                </p>
              </div>
              <ToggleSwitch
                label={`Vote and react for ${member.name} (Coming later)`}
                checked={false}
                disabled
                onChange={() => {}}
              />
            </div>

            {/* Max bot posts per day */}
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--line)]/60">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">Max bot posts per day</p>
                <p className="text-[11.5px] text-[var(--fg2)] tabular-nums">
                  1–{BOT_POSTS_PER_DAY_MAX} proactive posts/day
                </p>
              </div>
              {isOwner ? (
                <input
                  type="number"
                  min={1}
                  max={BOT_POSTS_PER_DAY_MAX}
                  aria-label={`Max bot posts per day for ${member.name}`}
                  disabled={!bot.on || busy}
                  value={postsPerDay}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setPostsPerDay(v);
                  }}
                  onBlur={() => {
                    const clamped = Math.min(
                      BOT_POSTS_PER_DAY_MAX,
                      Math.max(1, Math.round(postsPerDay || 1))
                    );
                    setPostsPerDay(clamped);
                    if (clamped !== bot.postsPerDay) {
                      void updateBot({
                        on: bot.on,
                        startConversations: bot.startConversations,
                        createTasks: bot.createTasks,
                        replyUnaddressed: bot.replyUnaddressed,
                        postsPerDay: clamped,
                      });
                    }
                  }}
                  className="h-8 w-16 px-2 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[13px] text-[var(--fg)] text-right tabular-nums disabled:opacity-50"
                />
              ) : (
                <span className="text-[13px] font-medium text-[var(--fg)] tabular-nums">
                  {bot.postsPerDay} / day
                </span>
              )}
            </div>
          </div>

          {/* Reminders list & creator */}
          {(activeReminders.length > 0 || (isOwner && bot.on && bot.createTasks)) && (
            <div className="pt-2.5 border-t border-[var(--line)]/60 space-y-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--fg2)]">
                <Bell className="w-3.5 h-3.5" />
                <span>Scheduled reminders</span>
              </div>

              {activeReminders.length > 0 && (
                <ul className="space-y-1.5">
                  {activeReminders.map((rem) => (
                    <li
                      key={rem.id}
                      className="rounded-[8px] bg-[var(--bg)] border border-[var(--line)] px-2.5 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] text-[var(--fg)] truncate">{rem.text}</p>
                        <p className="text-[11px] text-[var(--fg2)] inline-flex items-center gap-1.5 tabular-nums">
                          <CalendarClock className="w-3 h-3" />
                          <span>
                            {new Date(rem.fireAtMs).toLocaleString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {rem.status === 'late' && (
                            <span className="text-[var(--warn)] font-semibold">· late</span>
                          )}
                          {rem.status === 'posted' && (
                            <span className="text-[var(--fg3)]">· posted</span>
                          )}
                        </p>
                      </div>
                      {rem.status === 'pending' && canCancelReminders && onDeleteReminder && (
                        <button
                          type="button"
                          aria-label={`Remove reminder ${rem.text}`}
                          onClick={() => void onDeleteReminder(chatId, rem.id)}
                          className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg2)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {isOwner && bot.on && bot.createTasks && onCreateReminder && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = remText.trim();
                    if (!clean || !remTime) return;
                    const fireMs = Date.parse(remTime);
                    if (!Number.isFinite(fireMs)) return;
                    setBusy(true);
                    void Promise.resolve(
                      onCreateReminder(chatId, {
                        aiId: member.id,
                        fireAt: fireMs,
                        text: clean,
                      })
                    )
                      .then(() => setRemText(''))
                      .finally(() => setBusy(false));
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="text"
                    maxLength={REMINDER_TEXT_MAX_CHARS}
                    value={remText}
                    onChange={(e) => setRemText(e.target.value)}
                    placeholder="Reminder text…"
                    aria-label={`Reminder text for ${member.name}`}
                    className="flex-1 h-8 px-2.5 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] text-[var(--fg)]"
                  />
                  <input
                    type="datetime-local"
                    value={remTime}
                    onChange={(e) => setRemTime(e.target.value)}
                    aria-label={`Reminder date and time for ${member.name}`}
                    className="h-8 px-2 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12px] text-[var(--fg)] tabular-nums"
                  />
                  <button
                    type="submit"
                    disabled={busy || !remText.trim()}
                    className="h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12px] font-medium hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
