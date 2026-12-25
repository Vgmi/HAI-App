import React, { useEffect, useState } from 'react';
import { Ban, CheckCircle2, Flag, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { REPORT_EVIDENCE_MESSAGES, REPORT_REASONS, type ReportReason } from '../config';
import type { ReportTargetType } from '../types';
import { SheetFrame } from './Overlays';

/* ============================================================================
 * 1. Report Sheet
 * Serves: reporting a user, AI, message, group chat, or marketplace listing.
 * ============================================================================ */

export interface ReportSheetTarget {
  targetType: ReportTargetType;
  targetId: string;
  targetName: string;
  chatId: string | null;
}

export const ReportSheet: React.FC<{
  target: ReportSheetTarget | null;
  onClose: () => void;
  onSubmitReport: (payload: {
    targetType: ReportTargetType;
    targetId: string;
    chatId: string | null;
    reason: ReportReason;
    includeLast5: boolean;
    tellOwner: boolean;
  }) => Promise<{ ok: boolean; confirmation?: string; mutedAi?: boolean; error?: string }>;
}> = ({ target, onClose, onSubmitReport }) => {
  const [reason, setReason] = useState<ReportReason>(REPORT_REASONS[0]);
  const [includeLast5, setIncludeLast5] = useState(true);
  const [tellOwner, setTellOwner] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [didMuteAi, setDidMuteAi] = useState(false);

  useEffect(() => {
    if (!target) return;
    setReason(REPORT_REASONS[0]);
    setIncludeLast5(target.targetType !== 'listing');
    setTellOwner(false);
    setSubmitting(false);
    setError(null);
    setDoneMessage(null);
    setDidMuteAi(false);
  }, [target]);

  const showChatEvidenceOption = Boolean(target && target.chatId && target.targetType !== 'listing');
  const showTellOwnerOption = Boolean(target && target.targetType === 'ai');

  return (
    <SheetFrame
      open={Boolean(target)}
      title={target ? `Report ${target.targetName}` : 'Report'}
      subtitle="Your name is never shown to the person or AI owner you report."
      onClose={onClose}
    >
      {target && (
        doneMessage ? (
          <div className="space-y-4 py-2">
            <div className="rounded-[12px] bg-[var(--accent-soft)]/70 border border-[var(--accent)]/25 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[var(--accent)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-[14.5px] font-semibold text-[var(--fg)]">{doneMessage}</p>
                <p className="text-[13px] text-[var(--fg2)] leading-relaxed">
                  {didMuteAi
                    ? `${target.targetName} has also been muted for you in this chat.`
                    : 'Thank you for helping keep HAI calm and safe.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              setError(null);
              try {
                const res = await onSubmitReport({
                  targetType: target.targetType,
                  targetId: target.targetId,
                  chatId: target.chatId,
                  reason,
                  includeLast5: showChatEvidenceOption ? includeLast5 : false,
                  tellOwner: showTellOwnerOption ? tellOwner : false,
                });
                if (res.ok) {
                  setDoneMessage(res.confirmation || "We'll review it");
                  setDidMuteAi(Boolean(res.mutedAi));
                } else {
                  setError(res.error || 'Could not submit report. Please try again.');
                }
              } finally {
                setSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            <fieldset className="space-y-1.5">
              <legend className="text-[12.5px] font-semibold text-[var(--fg2)] mb-1.5">
                Why are you reporting this?
              </legend>
              {REPORT_REASONS.map((opt) => (
                <label
                  key={opt}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-[10px] border cursor-pointer transition-colors ${
                    reason === opt
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                      : 'border-[var(--line)] hover:bg-[var(--fill)]/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="report-reason"
                    value={opt}
                    checked={reason === opt}
                    onChange={() => setReason(opt)}
                    className="w-4 h-4 accent-[var(--accent)] shrink-0"
                  />
                  <span className="text-[13.5px] font-medium text-[var(--fg)]">{opt}</span>
                </label>
              ))}
            </fieldset>

            {showChatEvidenceOption && (
              <label className="flex items-start gap-2.5 rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLast5}
                  onChange={(e) => setIncludeLast5(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[var(--accent)] shrink-0"
                />
                <span className="text-[12.5px] text-[var(--fg)] leading-snug">
                  Include the last {REPORT_EVIDENCE_MESSAGES} visible messages from this chat
                  <span className="block text-[11.5px] text-[var(--fg2)] mt-0.5">
                    Text, tables, and tasks only. Hidden text, media, phone numbers, and emails are
                    never included.
                  </span>
                </span>
              </label>
            )}

            {showTellOwnerOption && (
              <label className="flex items-start gap-2.5 rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tellOwner}
                  onChange={(e) => setTellOwner(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[var(--accent)] shrink-0"
                />
                <span className="text-[12.5px] text-[var(--fg)] leading-snug">
                  Also let the AI&apos;s owner know anonymously
                  <span className="block text-[11.5px] text-[var(--fg2)] mt-0.5">
                    They will only see that someone reported {target.targetName} and the reason —
                    never who reported it. Reporting also mutes {target.targetName} for you here.
                  </span>
                </span>
              </label>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
              >
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="px-3.5 h-10 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 h-10 rounded-[10px] bg-[var(--danger)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                <span>{submitting ? 'Sending…' : 'Send report'}</span>
              </button>
            </div>
          </form>
        )
      )}
    </SheetFrame>
  );
};

/* ============================================================================
 * 2. Mute in this chat Sheet (AI only)
 * ============================================================================ */

export interface MuteAiSheetTarget {
  chatId: string;
  aiId: string;
  aiName: string;
  currentlyMuted: boolean;
}

export const MuteAiSheet: React.FC<{
  target: MuteAiSheetTarget | null;
  onClose: () => void;
  onConfirmMute: (chatId: string, aiId: string, on: boolean) => Promise<boolean> | boolean;
}> = ({ target, onClose, onConfirmMute }) => {
  const [busy, setBusy] = useState(false);

  return (
    <SheetFrame
      open={Boolean(target)}
      title={target?.currentlyMuted ? `Unmute ${target.aiName}` : 'Mute in this chat'}
      subtitle={
        target
          ? target.currentlyMuted
            ? `Show ${target.aiName}'s messages in this chat again.`
            : `Hide ${target.aiName}'s messages in this chat for you only.`
          : undefined
      }
      onClose={onClose}
    >
      {target && (
        <div className="space-y-4">
          <div className="rounded-[12px] bg-[var(--fill)]/80 px-3.5 py-3 text-[13px] text-[var(--fg2)] leading-relaxed space-y-1.5">
            <p className="text-[var(--fg)] font-medium">
              {target.currentlyMuted
                ? `${target.aiName} is currently muted for you in this chat.`
                : `Muting ${target.aiName} hides its messages only for you.`}
            </p>
            <p>
              Other members still see it, and muting never changes what {target.aiName} may read.
              To stop {target.aiName} from reading your messages, withdraw consent or block it
              everywhere.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 h-10 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const ok = await onConfirmMute(target.chatId, target.aiId, !target.currentlyMuted);
                  if (ok) onClose();
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {target.currentlyMuted ? (
                <>
                  <Volume2 className="w-4 h-4" />
                  <span>{busy ? 'Saving…' : 'Unmute in this chat'}</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4" />
                  <span>{busy ? 'Saving…' : 'Mute in this chat'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </SheetFrame>
  );
};

/* ============================================================================
 * 3. Block and Report Screen (Sheet)
 * Serves: blocking a person, blocking an AI everywhere, or leaving & blocking a group,
 * with direct transition into ReportSheet.
 * ============================================================================ */

export interface BlockAndReportTarget {
  targetType: 'user' | 'ai' | 'chat';
  targetId: string;
  targetName: string;
  chatId: string | null;
  alreadyBlocked?: boolean;
}

export const BlockAndReportSheet: React.FC<{
  target: BlockAndReportTarget | null;
  onClose: () => void;
  onConfirmBlock: (target: BlockAndReportTarget) => Promise<boolean> | boolean;
  onUnblock?: (targetId: string) => Promise<boolean> | boolean;
  onOpenReport: (reportTarget: ReportSheetTarget) => void;
}> = ({ target, onClose, onConfirmBlock, onUnblock, onOpenReport }) => {
  const [busy, setBusy] = useState(false);

  const heading = !target
    ? 'Block and report'
    : target.targetType === 'user'
      ? `Block or report ${target.targetName}`
      : target.targetType === 'ai'
        ? `Block or report ${target.targetName}`
        : `Leave & block ${target.targetName}`;

  const blockButtonLabel = !target
    ? 'Block'
    : target.alreadyBlocked
      ? 'Unblock'
      : target.targetType === 'user'
        ? `Block ${target.targetName}`
        : target.targetType === 'ai'
          ? `Block ${target.targetName} everywhere`
          : 'Leave and block group';

  const blockExplanation = !target
    ? ''
    : target.targetType === 'user'
      ? 'Blocking is silent. Their direct messages are hidden from you with no unread count or alerts, their messages in groups are collapsed, and they can never wake your AIs.'
      : target.targetType === 'ai'
        ? `Blocking ${target.targetName} everywhere withdraws your consent in every shared chat and hides all of its messages for you.`
        : 'You will leave this group immediately and cannot be added back to it unless you unblock it in Settings → Privacy → Blocked.';

  return (
    <SheetFrame
      open={Boolean(target)}
      title={heading}
      subtitle="Choose how you want to handle this."
      onClose={onClose}
    >
      {target && (
        <div className="space-y-3.5">
          <div className="rounded-[12px] border border-[var(--line)] p-3.5 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <Ban className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-[14px] font-semibold text-[var(--fg)]">{blockButtonLabel}</p>
                <p className="text-[12.5px] text-[var(--fg2)] leading-relaxed">
                  {blockExplanation}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const ok =
                    target.alreadyBlocked && onUnblock
                      ? await onUnblock(target.targetId)
                      : await onConfirmBlock(target);
                  if (ok) onClose();
                } finally {
                  setBusy(false);
                }
              }}
              className={`w-full h-9 rounded-[9px] text-[13px] font-semibold cursor-pointer disabled:opacity-50 ${
                target.alreadyBlocked
                  ? 'bg-[var(--fill)] text-[var(--fg)] hover:opacity-85'
                  : 'bg-[var(--danger)] text-white hover:opacity-90'
              }`}
            >
              {busy ? 'Working…' : blockButtonLabel}
            </button>
          </div>

          <div className="rounded-[12px] border border-[var(--line)] p-3.5 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-[var(--warn)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-[14px] font-semibold text-[var(--fg)]">
                  Report {target.targetName}
                </p>
                <p className="text-[12.5px] text-[var(--fg2)] leading-relaxed">
                  Send a private report for moderation review. Your identity is never shared with
                  the reported account.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const next: ReportSheetTarget = {
                  targetType: target.targetType,
                  targetId: target.targetId,
                  targetName: target.targetName,
                  chatId: target.chatId,
                };
                onClose();
                onOpenReport(next);
              }}
              className="w-full h-9 rounded-[9px] border border-[var(--line)] bg-[var(--bg)] text-[13px] font-semibold text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
            >
              Report {target.targetName}
            </button>
          </div>
        </div>
      )}
    </SheetFrame>
  );
};
