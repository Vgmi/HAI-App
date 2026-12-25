import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  Loader2,
  LogOut,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
  EXPORT_MAX_MESSAGES,
  EXPORTS_PER_DAY,
} from '../config';
import type { ChatThread, ExportChatResponse, ExportProfileResponse } from '../types';

function triggerJsonDownload(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'chat';
}

function todayStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDeletionDate(isoOrDate: string | number | null | undefined): string {
  if (!isoOrDate) return 'soon';
  const parsed = typeof isoOrDate === 'number' ? new Date(isoOrDate) : new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return 'soon';
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/* ============================================================================
 * Export My Data Sheet (JSON per profile & per chat, never a ZIP, never keys)
 * ============================================================================ */

interface ExportDataSheetProps {
  open: boolean;
  onClose: () => void;
  chats: ChatThread[];
  onExportProfile: () => Promise<{ ok: true; data: ExportProfileResponse } | { ok: false; message: string }>;
  onExportChat: (
    chatId: string,
    after?: string | null
  ) => Promise<{ ok: true; data: ExportChatResponse } | { ok: false; message: string }>;
}

export const ExportDataSheet: React.FC<ExportDataSheetProps> = ({
  open,
  onClose,
  chats,
  onExportProfile,
  onExportChat,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportsUsed, setExportsUsed] = useState<number | null>(null);
  const [chatCursors, setChatCursors] = useState<Record<string, { nextCursor: string | null; part: number }>>({});

  useEffect(() => {
    if (!open) {
      setBusyKey(null);
      setError(null);
      setNotice(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyKey) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busyKey, onClose]);

  if (!open) return null;

  const handleDownloadProfile = async () => {
    setBusyKey('profile');
    setError(null);
    setNotice(null);
    try {
      const res = await onExportProfile();
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setExportsUsed(res.data.exportsUsedToday);
      triggerJsonDownload(`hai-profile-${todayStamp()}.json`, res.data);
      setNotice('Downloaded your profile, AI settings, blocks, and memories as JSON.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadChat = async (chat: ChatThread, useCursor: boolean) => {
    const cursorState = chatCursors[chat.id];
    const after = useCursor ? cursorState?.nextCursor ?? null : null;
    const partNumber = useCursor ? (cursorState?.part ?? 1) + 1 : 1;

    setBusyKey(`chat:${chat.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await onExportChat(chat.id, after);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setExportsUsed(res.data.exportsUsedToday);
      const slug = sanitizeFilenameSegment(chat.name);
      const partSuffix = partNumber > 1 ? `-part-${partNumber}` : '';
      triggerJsonDownload(`hai-chat-${slug}-${todayStamp()}${partSuffix}.json`, res.data);
      setChatCursors((prev) => ({
        ...prev,
        [chat.id]: {
          nextCursor: res.data.hasMore ? res.data.nextCursor : null,
          part: partNumber,
        },
      }));
      setNotice(
        res.data.hasMore
          ? `Downloaded part ${partNumber} of ${chat.name} (${res.data.messages.length} messages). Choose "Next part" to continue.`
          : `Downloaded ${chat.name} (${res.data.messages.length} messages) as JSON.`
      );
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-data-title"
    >
      <div className="w-full max-w-[540px] max-h-[86vh] flex flex-col rounded-[16px] bg-[var(--bg)] border border-[var(--line)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileJson className="w-4 h-4 text-[var(--accent)]" />
            <h2 id="export-data-title" className="text-[15.5px] font-semibold text-[var(--fg)]">
              Export my data
            </h2>
          </div>
          <button
            type="button"
            disabled={Boolean(busyKey)}
            onClick={onClose}
            aria-label="Close export data dialog"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <p className="text-[13.5px] text-[var(--fg2)] leading-relaxed">{EXPORT_DATA_COPY}</p>

          <div className="rounded-[12px] bg-[var(--fill)]/70 border border-[var(--line)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[12.5px] text-[var(--fg2)]">
            <span>
              Up to {EXPORT_MAX_MESSAGES.toLocaleString()} messages per chat file · Limit{' '}
              {EXPORTS_PER_DAY} exports/day
            </span>
            {exportsUsed !== null && (
              <span className="font-semibold text-[var(--fg)] tabular-nums shrink-0">
                {exportsUsed}/{EXPORTS_PER_DAY} today
              </span>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[10px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          {notice && (
            <div className="rounded-[10px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2.5 text-[13px] text-[var(--fg)] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {/* Profile & AI settings export */}
          <div className="rounded-[12px] border border-[var(--line)] p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[14px] font-semibold text-[var(--fg)]">
                  Profile, AI settings &amp; memories
                </p>
                <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
                  Profile, privacy and notification settings, AI configurations (provider and model
                  only — never keys), personalities, blocks, and your memory facts.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={() => void handleDownloadProfile()}
              className="h-9 px-3.5 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
            >
              {busyKey === 'profile' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {busyKey === 'profile' ? 'Preparing profile JSON…' : 'Download profile JSON'}
              </span>
            </button>
          </div>

          {/* Per-chat JSON export */}
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-[var(--fg)]">
              Export a chat (one JSON file per chat)
            </p>
            {chats.length === 0 ? (
              <p className="text-[13px] text-[var(--fg3)] py-2">No chats available to export.</p>
            ) : (
              <ul className="divide-y divide-[var(--line)]/70 rounded-[12px] border border-[var(--line)] overflow-hidden">
                {chats.map((chat) => {
                  const isBusy = busyKey === `chat:${chat.id}`;
                  const cursorInfo = chatCursors[chat.id];
                  const hasNextPart = Boolean(cursorInfo?.nextCursor);
                  return (
                    <li
                      key={chat.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[var(--bg)]"
                    >
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-medium text-[var(--fg)] truncate">
                          {chat.name}
                        </p>
                        <p className="text-[12px] text-[var(--fg2)] capitalize">
                          {chat.kind === 'dm'
                            ? 'Direct chat'
                            : chat.kind === 'ai'
                              ? 'AI chat'
                              : 'Group chat'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {hasNextPart && (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleDownloadChat(chat, true)}
                            className="h-8 px-2.5 rounded-[8px] bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-85 disabled:opacity-50 cursor-pointer"
                          >
                            Next part
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleDownloadChat(chat, false)}
                          className="h-8 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>{isBusy ? 'Exporting…' : 'Export JSON'}</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * Delete Account Confirmation Sheet
 * ============================================================================ */

interface DeleteAccountSheetProps {
  open: boolean;
  onClose: () => void;
  onConfirmDelete: (params: {
    confirm: 'DELETE';
    alsoDeleteMessages: boolean;
  }) => Promise<{ ok: true } | { ok: false; message: string }>;
}

export const DeleteAccountSheet: React.FC<DeleteAccountSheetProps> = ({
  open,
  onClose,
  onConfirmDelete,
}) => {
  // Checkbox 'Also delete my messages' is OFF by default per spec
  const [alsoDeleteMessages, setAlsoDeleteMessages] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setAlsoDeleteMessages(false);
      setConfirmText('');
      setSubmitting(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const canSubmit = confirmText.trim() === 'DELETE' && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await onConfirmDelete({
        confirm: 'DELETE',
        alsoDeleteMessages,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
    >
      <div className="w-full max-w-[460px] rounded-[16px] bg-[var(--bg)] border border-[var(--line)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[var(--danger)]">
            <AlertTriangle className="w-4 h-4" />
            <h2 id="delete-account-title" className="text-[15.5px] font-semibold">
              Delete data and account
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close delete account dialog"
            className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-2 text-[13.5px] text-[var(--fg2)] leading-relaxed">
            <p>
              Your account will be scheduled for permanent deletion in{' '}
              <strong className="text-[var(--fg)]">{DELETION_GRACE_DAYS} days</strong>.
            </p>
            <ul className="list-disc pl-5 space-y-1 text-[12.5px]">
              <li>Your AIs stop working immediately.</li>
              <li>Groups still show your name during the {DELETION_GRACE_DAYS}-day grace period.</li>
              <li>
                After {DELETION_GRACE_DAYS} days, your AIs, keys, personalities, memories, and
                hidden text are deleted permanently. Any remaining messages show as “Deleted
                account”.
              </li>
              <li>Sign in any time before that date to cancel and keep your account.</li>
            </ul>
          </div>

          <label className="flex items-start gap-2.5 rounded-[10px] border border-[var(--line)] p-3 cursor-pointer hover:bg-[var(--fill)]/50">
            <input
              type="checkbox"
              checked={alsoDeleteMessages}
              onChange={(e) => setAlsoDeleteMessages(e.target.checked)}
              className="mt-0.5 accent-[var(--danger)]"
            />
            <span className="text-[13px] text-[var(--fg)]">
              <span className="font-medium block">Also delete my messages</span>
              <span className="text-[12px] text-[var(--fg2)]">
                Replace messages you sent with “Message deleted” when deletion finishes. Your
                hidden text is always deleted.
              </span>
            </span>
          </label>

          <div className="space-y-1.5">
            <label htmlFor="delete-confirm-input" className="block text-[12.5px] font-medium text-[var(--fg)]">
              Type <span className="font-mono font-semibold">DELETE</span> to confirm
            </label>
            <input
              id="delete-confirm-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] border border-[var(--line)] text-[14px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--danger)]/40"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[10px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-9 px-3.5 rounded-[9px] border border-[var(--line)] text-[13px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="h-9 px-4 rounded-[9px] bg-[var(--danger)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{submitting ? 'Scheduling deletion…' : 'Delete my account'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * Pending Deletion Grace Period Screen (shown when signing in before deleteAt)
 * ============================================================================ */

interface PendingDeletionScreenProps {
  deleteAt: string;
  cancelling: boolean;
  error?: string | null;
  onKeepAccount: () => void;
  onSignOut: () => void;
}

export const PendingDeletionScreen: React.FC<PendingDeletionScreenProps> = ({
  deleteAt,
  cancelling,
  error,
  onKeepAccount,
  onSignOut,
}) => {
  const formattedDate = formatDeletionDate(deleteAt);

  return (
    <div className="h-[100dvh] w-screen bg-[var(--bg)] text-[var(--fg)] flex items-center justify-center p-6">
      <div className="w-full max-w-[440px] rounded-[18px] border border-[var(--line)] bg-[var(--bg)] p-6 space-y-4 shadow-sm">
        <div className="flex items-center gap-2 text-[var(--danger)]">
          <ShieldAlert className="w-5 h-5" />
          <p className="text-[12px] font-semibold uppercase tracking-wide">Account deletion</p>
        </div>

        <h1 className="text-[20px] font-semibold text-[var(--fg)]">
          Your account will be deleted on {formattedDate}
        </h1>

        <p className="text-[14px] text-[var(--fg2)] leading-relaxed">
          Your AIs are currently paused while your account is scheduled for deletion. You can
          cancel anytime before {formattedDate} to keep your account and resume right away.
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <button
            type="button"
            disabled={cancelling}
            onClick={onKeepAccount}
            className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
          >
            {cancelling && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{cancelling ? 'Restoring account…' : 'Keep my account'}</span>
          </button>

          <button
            type="button"
            disabled={cancelling}
            onClick={onSignOut}
            className="h-10 px-4 rounded-[10px] border border-[var(--line)] text-[14px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
};
