import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  CheckCircle2,
  FileText,
  Flag,
  Gamepad2,
  Image as ImageIcon,
  KeyRound,
  ListTodo,
  Lock,
  Settings2,
  ShieldCheck,
  Sparkles,
  Table2,
  Upload,
  Volume2,
  VolumeX,
  Vote,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AI_ABOUT_MAX_CHARS,
  AI_NAME_MAX_CHARS,
  AI_ROLE_MAX_CHARS,
  FIGHT_QUESTION_MAX,
  FIGHT_ROUNDS,
  MEDIA_MAX_BYTES,
  MODEL_ALLOWLIST,
  MODEL_PRICES,
  PLANS,
} from '../config';
import type {
  AIMember,
  ApprovalRequest,
  ChatMember,
  ChatMessage,
  MessageBlock,
  UserProfile,
} from '../types/hai';
import type { AiCardResponse, GameType, ModelOutputBlock } from '../types';
import { AiTag, Avatar } from './Avatar';

interface SheetFrameProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const SheetFrame: React.FC<SheetFrameProps> = ({ open, title, subtitle, onClose, children }) => {
  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full md:max-w-[480px] max-h-[86vh] flex flex-col rounded-t-[20px] md:rounded-[16px] bg-[var(--elevated)] border border-[var(--line)] shadow-2xl overflow-hidden"
          >
            {/* Mobile drag handle */}
            <div className="md:hidden w-9 h-1 rounded-full bg-[var(--line)] mx-auto mt-2.5" />

            <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-[var(--line)] shrink-0">
              <div className="min-w-0">
                <h2 className="text-[16.5px] font-semibold text-[var(--fg)] leading-tight">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={`Close ${title}`}
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto hai-scroll p-5">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

/* 1. Approvals Inbox Sheet */
export const ApprovalsSheet: React.FC<{
  open: boolean;
  approvals: ApprovalRequest[];
  onClose: () => void;
  onApprove: (id: string, always?: boolean) => void;
  onDismiss: (id: string) => void;
  onJumpToChat: (req: ApprovalRequest) => void;
}> = ({ open, approvals, onClose, onApprove, onDismiss, onJumpToChat }) => (
  <SheetFrame
    open={open}
    title="Approvals"
    subtitle={
      approvals.length > 0
        ? `${approvals.length} waiting for your decision`
        : 'All requests handled'
    }
    onClose={onClose}
  >
    {approvals.length === 0 ? (
      <div className="py-8 text-center">
        <p className="text-[15px] font-semibold text-[var(--fg)]">You’re all caught up</p>
        <p className="text-[13px] text-[var(--fg2)] mt-1">
          When someone asks one of your AIs to reply, it shows up here.
        </p>
      </div>
    ) : (
      <div className="space-y-3">
        {approvals.map((req) => (
          <div
            key={req.id}
            className="rounded-[12px] border border-[var(--line)] bg-[var(--bg)] p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  onJumpToChat(req);
                  onClose();
                }}
                className="text-left group cursor-pointer"
              >
                <p className="text-[14px] font-semibold text-[var(--fg)] group-hover:text-[var(--accent)]">
                  {req.title}
                </p>
                <p className="text-[12px] text-[var(--fg2)]">
                  {req.aiName} · in {req.chatName}
                </p>
              </button>
              <span className="text-[11.5px] text-[var(--fg3)] tabular-nums">{req.time}</span>
            </div>

            <p className="text-[13px] text-[var(--fg)] bg-[var(--fill)]/70 rounded-[8px] px-3 py-2">
              {req.messageSnippet}
            </p>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onApprove(req.id, false)}
                className="px-3.5 py-1.5 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer"
              >
                {req.kind === 'consent' ? 'Approve' : 'Approve'}
              </button>
              {req.kind !== 'consent' && (
                <button
                  type="button"
                  onClick={() => onApprove(req.id, true)}
                  className="px-3 py-1.5 rounded-[8px] bg-[var(--fill)] text-[var(--fg)] text-[12.5px] font-medium hover:opacity-85 cursor-pointer"
                >
                  Always approve
                </button>
              )}
              <button
                type="button"
                onClick={() => onDismiss(req.id)}
                className="px-3 py-1.5 rounded-[8px] text-[var(--fg2)] hover:bg-[var(--fill)] text-[12.5px] font-medium cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}
      </div>
    )}
  </SheetFrame>
);

export interface ConsentSheetTarget {
  chatId: string;
  chatName: string;
  aiId: string;
  aiName: string;
  aiRole?: string;
  aiModel?: string;
  requesterName: string;
  agreedCount: number;
  totalMembers: number;
  approvalId?: string;
  isDm?: boolean;
}

/* 2. Consent Request Sheet */
export const ConsentSheet: React.FC<{
  open: boolean;
  target?: ConsentSheetTarget | null;
  busy?: boolean;
  onClose: () => void;
  onDecide: (allow: boolean, target?: ConsentSheetTarget | null) => void;
}> = ({ open, target, busy = false, onClose, onDecide }) => {
  const aiName = target?.aiName || 'Sage';
  const chatName = target?.chatName || 'Flat 4B';
  const requesterName = target?.requesterName || 'Maya Chen';
  const roleLabel = target?.aiRole || 'Research';
  const modelLabel = target?.aiModel || 'Gemini';
  const agreedCount = target?.agreedCount ?? 3;
  const totalMembers = Math.max(target?.totalMembers ?? 4, 1);
  const waitingCount = Math.max(totalMembers - agreedCount, 0);

  return (
    <SheetFrame
      open={open}
      title={`${requesterName} wants to add ${aiName} to ${chatName}`}
      subtitle={
        target?.isDm
          ? `${aiName} is ${requesterName}’s AI. Both people in a private chat have to agree before it joins.`
          : `${aiName} is ${requesterName}’s AI. Every member has to agree before it joins.`
      }
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 p-3 rounded-[12px] bg-[var(--fill)]/60">
          <Avatar name={aiName} isAi pattern="sage" size="md" />
          <div>
            <div className="flex items-center gap-1.5 text-[13.5px]">
              <span className="font-semibold text-[var(--fg)]">{requesterName}</span>
              <AiTag size="xs" />
              <span className="text-[var(--fg2)]">{aiName}</span>
            </div>
            <p className="text-[12px] text-[var(--fg2)]">
              {roleLabel} · {modelLabel}
            </p>
          </div>
        </div>

        <ul className="space-y-2.5 text-[13.5px] text-[var(--fg)]">
          {[
            'Reads messages sent only after everyone agrees',
            'Never sees earlier messages or history from before it joins',
            'Can’t read hidden text blocks or messages from members who withdraw consent',
            'You can withdraw consent or remove this AI at any time from chat settings',
          ].map((line) => (
            <li key={line} className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[var(--fg2)] mt-0.5 shrink-0" />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <p className="text-[12.5px] text-[var(--fg2)] pt-2 border-t border-[var(--line)]">
          {agreedCount} of {totalMembers} agreed
          {waitingCount > 0 ? ` · waiting for ${waitingCount} more` : ' · ready to join'}
        </p>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onDecide(false, target);
              onClose();
            }}
            className="h-10 rounded-[10px] border border-[var(--line)] text-[14px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 cursor-pointer"
          >
            Don’t allow
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onDecide(true, target);
              onClose();
            }}
            className="h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Saving…' : 'Allow'}
          </button>
        </div>
      </div>
    </SheetFrame>
  );
};

/* 2b. Choose AI Sheet ('Add an AI to a chat') */
export const ChooseAiSheet: React.FC<{
  open: boolean;
  chats: Array<{
    id: string;
    name: string;
    kind: 'group' | 'dm' | 'ai';
    members: Array<{ id: string; name: string; isAi?: boolean; status?: string }>;
    onlyAdminsAddAIs?: boolean;
    myRole?: 'owner' | 'admin' | 'member';
  }>;
  defaultChatId?: string | null;
  myAis: AIMember[];
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onAddAi: (chatId: string, aiId: string) => Promise<void> | void;
  onOpenCreateAi?: () => void;
}> = ({
  open,
  chats,
  defaultChatId,
  myAis,
  busy = false,
  error,
  onClose,
  onAddAi,
  onOpenCreateAi,
}) => {
  const eligibleChats = chats.filter((c) => c.kind !== 'ai');
  const [selectedChatId, setSelectedChatId] = useState<string>('');
  const [selectedAiId, setSelectedAiId] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setLocalError(null);
    const initialChat =
      (defaultChatId && eligibleChats.some((c) => c.id === defaultChatId)
        ? defaultChatId
        : eligibleChats[0]?.id) || '';
    setSelectedChatId(initialChat);
    setSelectedAiId(myAis[0]?.id || '');
  }, [open, defaultChatId, eligibleChats.length, myAis.length]);

  const activeChat = eligibleChats.find((c) => c.id === selectedChatId) || null;
  const existingAiIds = new Set(
    (activeChat?.members || [])
      .filter((m) => m.isAi && m.status !== 'declined' && m.status !== 'removed')
      .map((m) => m.id)
  );
  const existingAiNames = new Set(
    (activeChat?.members || [])
      .filter((m) => m.isAi && m.status !== 'declined' && m.status !== 'removed')
      .map((m) => m.name.trim().toLowerCase())
  );
  const adminBlocked =
    Boolean(activeChat?.onlyAdminsAddAIs) &&
    activeChat?.myRole !== 'admin' &&
    activeChat?.myRole !== 'owner';

  const handleSubmit = async () => {
    setLocalError(null);
    if (!selectedChatId) {
      setLocalError('Pick a chat first.');
      return;
    }
    if (!selectedAiId) {
      setLocalError('Pick one of your AIs.');
      return;
    }
    if (adminBlocked) {
      setLocalError('Only chat admins can add an AI to this chat.');
      return;
    }
    await onAddAi(selectedChatId, selectedAiId);
  };

  return (
    <SheetFrame
      open={open}
      title="Add an AI to a chat"
      subtitle="Every human member must agree before the AI can join. In direct messages, the other person is always asked."
      onClose={onClose}
    >
      <div className="space-y-4">
        {eligibleChats.length === 0 ? (
          <p className="text-[13.5px] text-[var(--fg2)] py-4 text-center">
            Create a group or direct chat first before adding an AI.
          </p>
        ) : (
          <div>
            <label className="block text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--fg3)] mb-1.5">
              Chat
            </label>
            <select
              value={selectedChatId}
              onChange={(e) => {
                setSelectedChatId(e.target.value);
                setLocalError(null);
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] border border-[var(--line)] focus:outline-none focus:border-[var(--accent)]"
            >
              {eligibleChats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.kind === 'dm' ? 'Direct message' : 'Group'})
                </option>
              ))}
            </select>
            {adminBlocked && (
              <p className="mt-1.5 text-[12px] text-[var(--danger)]">
                Only admins can add AIs to {activeChat?.name}.
              </p>
            )}
          </div>
        )}

        <div>
          <label className="block text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--fg3)] mb-1.5">
            Your AIs
          </label>
          {myAis.length === 0 ? (
            <div className="p-3.5 rounded-[12px] border border-[var(--line)] bg-[var(--fill)]/40 text-center space-y-2.5">
              <p className="text-[13px] text-[var(--fg2)]">You haven’t created an AI yet.</p>
              {onOpenCreateAi && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCreateAi();
                  }}
                  className="px-3.5 py-1.5 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  Create an AI
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-0.5">
              {myAis.map((ai) => {
                const alreadyIn = existingAiIds.has(ai.id);
                const nameCollision = !alreadyIn && existingAiNames.has(ai.name.trim().toLowerCase());
                const disabled = alreadyIn || nameCollision;
                const isSelected = selectedAiId === ai.id && !disabled;

                return (
                  <button
                    key={ai.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setSelectedAiId(ai.id);
                      setLocalError(null);
                    }}
                    className={`w-full flex items-center gap-3 p-2.5 rounded-[10px] border text-left transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                        : 'border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)]/50'
                    } disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
                  >
                    <Avatar name={ai.name} isAi pattern={ai.pattern} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-[var(--fg)] truncate">
                          {ai.name}
                        </span>
                        <AiTag size="xs" />
                      </div>
                      <p className="text-[12px] text-[var(--fg2)] truncate">
                        {alreadyIn
                          ? 'Already in this chat'
                          : nameCollision
                            ? 'Another AI in this chat already uses this name'
                            : `${ai.role || 'Assistant'} · ${ai.model}`}
                      </p>
                    </div>
                    {isSelected && <Bot className="w-4 h-4 text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {(localError || error) && (
          <p className="text-[12.5px] text-[var(--danger)]">{localError || error}</p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-[10px] border border-[var(--line)] text-[13px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              busy ||
              adminBlocked ||
              !selectedChatId ||
              !selectedAiId ||
              existingAiIds.has(selectedAiId)
            }
            onClick={() => void handleSubmit()}
            className="h-9 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Sending request…' : 'Send consent request'}
          </button>
        </div>
      </div>
    </SheetFrame>
  );
};

/* 3. Structured Block Builder Sheet (including Task 14 'Ask AI to build blocks' & Task 19 Games) */
export const BlockBuilderSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  onSendBlock: (block: MessageBlock, introText?: string) => void;
  myAis?: AIMember[];
  chatKind?: 'group' | 'dm' | 'ai';
  humanMembers?: ChatMember[];
  currentUid?: string | null;
  onStartGame?: (payload: {
    type: GameType;
    opponentUid: string;
    title?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  onDraftBlocksWithAi?: (
    aiId: string,
    instruction: string
  ) => Promise<{ ok: true; blocks: ModelOutputBlock[]; aiName: string } | { ok: false; message: string }>;
  onAcceptDraftBlocks?: (blocks: ModelOutputBlock[]) => void;
  mediaEnabled?: boolean;
  onUploadAndSendImage?: (file: File) => Promise<{ ok: boolean; message?: string }>;
}> = ({
  open,
  onClose,
  onSendBlock,
  myAis = [],
  chatKind = 'group',
  humanMembers = [],
  currentUid = null,
  onStartGame,
  onDraftBlocksWithAi,
  onAcceptDraftBlocks,
  mediaEnabled = false,
  onUploadAndSendImage,
}) => {
  const [kind, setKind] = useState<
    'vote' | 'tasks' | 'hidden' | 'decision' | 'tictactoe' | 'table' | 'image' | 'ai-draft'
  >('vote');
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [question, setQuestion] = useState('Friday dinner before move-out?');
  const [opt1, setOpt1] = useState('Ramen on Oranienstraße');
  const [opt2, setOpt2] = useState('Cook together at Flat 4B');
  const [voteAnonymous, setVoteAnonymous] = useState(false);
  const [taskLines, setTaskLines] = useState('Drop off spare keys\nCancel Wi-Fi auto-renew\nFinal meter photo');
  const [hiddenLabel, setHiddenLabel] = useState('Door code for storage cellar');
  const [hiddenSecret, setHiddenSecret] = useState('4819# · Basement B2');
  const [decisionText, setDecisionText] = useState('Everyone shares move-out photos in Projects before 18:00.');

  // Task 19: Game composer state (Tic-tac-toe or Rock Paper Scissors vs human member)
  const opponentCandidates = humanMembers.filter(
    (m) => !m.isAi && (!currentUid || m.id !== currentUid) && !/\(You\)$/i.test(m.name)
  );
  const [gameType, setGameType] = useState<GameType>('tictactoe');
  const [opponentUid, setOpponentUid] = useState<string>(() => opponentCandidates[0]?.id ?? '');
  const [gameTitle, setGameTitle] = useState('');
  const [gameBusy, setGameBusy] = useState(false);
  const [gameError, setGameError] = useState<string | null>(null);

  // Task 14: Ask AI to build blocks state
  const [draftAiId, setDraftAiId] = useState<string>(() => myAis[0]?.id ?? '');
  const [draftInstruction, setDraftInstruction] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftResult, setDraftResult] = useState<{ aiName: string; blocks: ModelOutputBlock[] } | null>(
    null
  );

  useEffect(() => {
    if (!draftAiId && myAis[0]?.id) {
      setDraftAiId(myAis[0].id);
    }
  }, [myAis, draftAiId]);

  useEffect(() => {
    if (opponentCandidates.length === 0) {
      if (opponentUid) setOpponentUid('');
      return;
    }
    if (!opponentCandidates.some((m) => m.id === opponentUid)) {
      setOpponentUid(opponentCandidates[0].id);
    }
  }, [opponentCandidates, opponentUid]);

  useEffect(() => {
    if (!open) {
      setDraftError(null);
      setDraftBusy(false);
      setGameError(null);
      setGameBusy(false);
      setSelectedImageFile(null);
      setImageError(null);
      setImageBusy(false);
    }
  }, [open]);

  const handleGenerateDraft = async () => {
    const trimmed = draftInstruction.trim();
    if (!trimmed) {
      setDraftError('Enter an instruction for the AI.');
      return;
    }
    if (!draftAiId) {
      setDraftError('Create or pick one of your own AIs first.');
      return;
    }
    if (!onDraftBlocksWithAi) return;
    setDraftBusy(true);
    setDraftError(null);
    const res = await onDraftBlocksWithAi(draftAiId, trimmed);
    setDraftBusy(false);
    if (!res.ok) {
      setDraftError(res.message);
      setDraftResult(null);
      return;
    }
    setDraftResult({ aiName: res.aiName, blocks: res.blocks });
  };

  const handleInsert = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === 'ai-draft') {
      void handleGenerateDraft();
      return;
    }
    if (kind === 'image') {
      if (!mediaEnabled || !onUploadAndSendImage) {
        setImageError('Image storage is not configured.');
        return;
      }
      if (!selectedImageFile) {
        setImageError('Choose a JPEG, PNG, or WebP image first.');
        return;
      }
      if (selectedImageFile.size > MEDIA_MAX_BYTES) {
        setImageError('Image must be 2 MB or smaller.');
        return;
      }
      setImageBusy(true);
      setImageError(null);
      void onUploadAndSendImage(selectedImageFile).then((res) => {
        setImageBusy(false);
        if (!res.ok) {
          setImageError(res.message || 'Could not upload image.');
          return;
        }
        setSelectedImageFile(null);
        onClose();
      });
      return;
    }
    if (kind === 'vote' && question.trim()) {
      onSendBlock({
        kind: 'vote',
        question: question.trim(),
        subtitle: voteAnonymous ? 'Anonymous vote' : 'Public vote',
        public: !voteAnonymous,
        votedOptionId: null,
        options: [
          { id: 'v1', label: opt1.trim() || 'Option A', votes: 0 },
          { id: 'v2', label: opt2.trim() || 'Option B', votes: 0 },
        ],
      });
    } else if (kind === 'tasks') {
      const items = taskLines
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((title, i) => ({ id: `bt-${Date.now()}-${i}`, title, done: false, who: null }));
      if (items.length === 0) return;
      onSendBlock(
        { kind: 'tasks', title: 'Task list', items },
        'Shared a checklist:'
      );
    } else if (kind === 'hidden' && hiddenSecret.trim()) {
      onSendBlock({
        kind: 'hidden',
        label: hiddenLabel.trim() || 'Private note',
        secretText: hiddenSecret.trim(),
      });
    } else if (kind === 'decision' && decisionText.trim()) {
      onSendBlock({
        kind: 'decision',
        statement: decisionText.trim(),
        agreedCount: 0,
        totalCount: 1,
        of: 1,
        agreeUids: [],
        decided: false,
        proposedBy: 'You',
      });
    } else if (kind === 'tictactoe') {
      if (onStartGame) {
        if (chatKind === 'ai' || !opponentUid) {
          setGameError('Pick another person in this chat to play against.');
          return;
        }
        setGameBusy(true);
        setGameError(null);
        void onStartGame({
          type: gameType,
          opponentUid,
          title: gameTitle.trim() || undefined,
        }).then((res) => {
          setGameBusy(false);
          if (!res.ok) {
            setGameError(res.message || 'Could not start game.');
            return;
          }
          setGameTitle('');
          onClose();
        });
        return;
      }
      const selectedOpp = opponentCandidates.find((m) => m.id === opponentUid);
      const oppFirst =
        selectedOpp?.name.replace(/\s*\(You\)$/, '').split(/\s+/)[0] || 'Maya';
      onSendBlock({
        kind: 'tictactoe',
        title:
          gameTitle.trim() ||
          `${gameType === 'rps' ? 'Rock Paper Scissors' : 'Tic-tac-toe'} · you vs ${oppFirst}`,
        playerX: 'You',
        playerO: oppFirst,
        cells: Array(9).fill(null),
        turn: 'X',
      });
    } else if (kind === 'table') {
      onSendBlock({
        kind: 'table',
        title: 'Table',
        headers: ['Item', 'Owner', 'Status'],
        rows: [
          ['Hallway paint', 'Daniel', 'In progress'],
          ['Router box', 'Lena', 'Packed'],
          ['Keys', 'Jonas', 'Ready'],
        ],
      });
    }
    onClose();
  };

  const types = [
    { id: 'vote' as const, label: 'Vote', icon: Vote },
    { id: 'tasks' as const, label: 'Tasks', icon: ListTodo },
    { id: 'hidden' as const, label: 'Hidden', icon: Lock },
    { id: 'decision' as const, label: 'Decision', icon: CheckCircle2 },
    { id: 'tictactoe' as const, label: 'Game', icon: Gamepad2 },
    { id: 'table' as const, label: 'Table', icon: Table2 },
  ];

  return (
    <SheetFrame
      open={open}
      title="Build a message"
      subtitle="Attach a structured block or ask one of your AIs to draft blocks for your composer."
      onClose={onClose}
    >
      <form onSubmit={handleInsert} className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {types.map((t) => {
            const Icon = t.icon;
            const active = kind === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setKind(t.id)}
                className={`py-2.5 px-2 rounded-[10px] border text-[12.5px] font-medium flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
                }`}
              >
                <Icon className="w-4 h-4" strokeWidth={1.9} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!mediaEnabled}
            onClick={() => {
              if (!mediaEnabled) return;
              setKind('image');
              setImageError(null);
            }}
            className={`py-2 px-3 rounded-[10px] border text-[12.5px] font-medium flex items-center justify-between gap-2 transition-colors ${
              !mediaEnabled
                ? 'border-[var(--line)] bg-[var(--fill)]/50 text-[var(--fg3)] cursor-not-allowed'
                : kind === 'image'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer'
                  : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4" strokeWidth={1.9} />
              <span>Image</span>
            </span>
            {!mediaEnabled && <span className="text-[11px] text-[var(--fg3)]">Coming later</span>}
          </button>

          <button
            type="button"
            disabled
            className="py-2 px-3 rounded-[10px] border border-[var(--line)] bg-[var(--fill)]/50 text-[12.5px] font-medium text-[var(--fg3)] flex items-center justify-between gap-2 cursor-not-allowed"
          >
            <span className="flex items-center gap-1.5">
              <FileText className="w-4 h-4" strokeWidth={1.9} />
              <span>File</span>
            </span>
            <span className="text-[11px] text-[var(--fg3)]">Coming later</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setKind('ai-draft');
            setDraftError(null);
          }}
          className={`w-full py-2.5 px-3 rounded-[10px] border text-[13px] font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            kind === 'ai-draft'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
          }`}
        >
          <Sparkles className="w-4 h-4" strokeWidth={1.9} />
          <span>Ask AI to build blocks</span>
        </button>

        {kind === 'ai-draft' && (
          <div className="space-y-3">
            <p className="text-[12.5px] text-[var(--fg2)] leading-snug">
              Your AI sees only this instruction — never any chat messages. Counts as 1 message of
              its daily limit. Nothing is posted until you send it.
            </p>

            <div>
              <label
                htmlFor="draft-blocks-ai"
                className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
              >
                Your AI
              </label>
              {myAis.length === 0 ? (
                <p className="text-[12.5px] text-[var(--fg2)] rounded-[9px] bg-[var(--fill)] px-3 py-2">
                  You don’t have an AI yet. Create one in the AIs tab first.
                </p>
              ) : (
                <select
                  id="draft-blocks-ai"
                  value={draftAiId}
                  onChange={(e) => setDraftAiId(e.target.value)}
                  className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                >
                  {myAis.map((ai) => (
                    <option key={ai.id} value={ai.id}>
                      {ai.name} ({ai.model})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label
                htmlFor="draft-blocks-instruction"
                className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
              >
                Instruction
              </label>
              <textarea
                id="draft-blocks-instruction"
                rows={3}
                value={draftInstruction}
                onChange={(e) => setDraftInstruction(e.target.value)}
                placeholder="e.g. Build a 3-column packing table for Berlin and a short checklist"
                className="w-full p-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] resize-none"
              />
            </div>

            {draftError && (
              <p
                role="alert"
                className="text-[12.5px] text-[var(--danger)] rounded-[9px] bg-[var(--danger-soft)] px-3 py-2"
              >
                {draftError}
              </p>
            )}

            {draftResult && (
              <div className="rounded-[11px] border border-[var(--line)] bg-[var(--fill)]/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between text-[12px] text-[var(--fg2)]">
                  <span className="font-semibold text-[var(--fg)]">
                    Drafted by {draftResult.aiName} ({draftResult.blocks.length}{' '}
                    {draftResult.blocks.length === 1 ? 'block' : 'blocks'})
                  </span>
                  <span>Not sent yet</span>
                </div>
                <div className="space-y-2 max-h-[190px] overflow-y-auto">
                  {draftResult.blocks.map((blk, i) => (
                    <div
                      key={blk.id || i}
                      className="rounded-[9px] bg-[var(--bg)] border border-[var(--line)]/80 px-3 py-2 text-[12.5px] text-[var(--fg)]"
                    >
                      {blk.type === 'text' && <p className="whitespace-pre-wrap">{blk.text}</p>}
                      {blk.type === 'table' && (
                        <div>
                          <p className="font-semibold text-[12px] mb-1">
                            {blk.title || 'Table'} ({blk.headers.length} cols · {blk.rows.length} rows)
                          </p>
                          <p className="text-[11.5px] text-[var(--fg2)] truncate">
                            {blk.headers.join(' · ')}
                          </p>
                        </div>
                      )}
                      {blk.type === 'tasks' && (
                        <div>
                          <p className="font-semibold text-[12px] mb-1">
                            {blk.title || 'Tasks'} ({blk.items.length} items)
                          </p>
                          <ul className="space-y-0.5 text-[11.5px] text-[var(--fg2)]">
                            {blk.items.slice(0, 4).map((it) => (
                              <li key={it.id} className="truncate">
                                • {it.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {onAcceptDraftBlocks && (
                  <button
                    type="button"
                    onClick={() => {
                      onAcceptDraftBlocks(draftResult.blocks);
                      setDraftResult(null);
                      setDraftInstruction('');
                      onClose();
                    }}
                    className="w-full h-9 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer"
                  >
                    Place in composer
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {kind === 'vote' && (
          <div className="space-y-2.5">
            <label className="block text-[12px] font-medium text-[var(--fg2)]">Question</label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
            <label className="block text-[12px] font-medium text-[var(--fg2)]">Options</label>
            <input
              type="text"
              value={opt1}
              onChange={(e) => setOpt1(e.target.value)}
              className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
            <input
              type="text"
              value={opt2}
              onChange={(e) => setOpt2(e.target.value)}
              className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
            <label className="flex items-center gap-2 pt-1 text-[13px] text-[var(--fg)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={voteAnonymous}
                onChange={(e) => setVoteAnonymous(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent)] rounded"
              />
              <span>Anonymous vote (hide who voted for what)</span>
            </label>
          </div>
        )}

        {kind === 'tasks' && (
          <div className="space-y-2">
            <label className="block text-[12px] font-medium text-[var(--fg2)]">
              One task per line
            </label>
            <textarea
              rows={4}
              value={taskLines}
              onChange={(e) => setTaskLines(e.target.value)}
              className="w-full p-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] resize-none"
            />
          </div>
        )}

        {kind === 'hidden' && (
          <div className="space-y-2.5">
            <p className="text-[12.5px] text-[var(--fg2)]">
              Hidden text is blurred until tapped and is never sent to any AI in this chat.
            </p>
            <label className="block text-[12px] font-medium text-[var(--fg2)]">Visible label</label>
            <input
              type="text"
              value={hiddenLabel}
              onChange={(e) => setHiddenLabel(e.target.value)}
              className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
            <label className="block text-[12px] font-medium text-[var(--fg2)]">Hidden text</label>
            <input
              type="text"
              value={hiddenSecret}
              onChange={(e) => setHiddenSecret(e.target.value)}
              className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] font-mono-num"
            />
          </div>
        )}

        {kind === 'decision' && (
          <div className="space-y-2">
            <label className="block text-[12px] font-medium text-[var(--fg2)]">
              Decision statement
            </label>
            <textarea
              rows={3}
              value={decisionText}
              onChange={(e) => setDecisionText(e.target.value)}
              className="w-full p-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] resize-none"
            />
          </div>
        )}

        {kind === 'tictactoe' && (() => {
          const selectedOpp = opponentCandidates.find((m) => m.id === opponentUid);
          const oppFirst =
            selectedOpp?.name.replace(/\s*\(You\)$/, '').split(/\s+/)[0] || 'Daniel';
          const gameLabel =
            gameType === 'rps' ? 'Rock Paper Scissors' : 'Tic-tac-toe';
          const defaultPlaceholder = `${gameLabel} · you vs ${oppFirst}`;
          const canPlayHere = chatKind !== 'ai' && (opponentCandidates.length > 0 || !onStartGame);

          return (
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1.5">
                  Game
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'tictactoe' as const, name: 'Tic-tac-toe', desc: '3×3 grid · X & O' },
                      {
                        id: 'rps' as const,
                        name: 'Rock Paper Scissors',
                        desc: 'Best of 3 · hidden picks',
                      },
                    ]
                  ).map((g) => {
                    const selected = gameType === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setGameType(g.id);
                          setGameError(null);
                        }}
                        className={`text-left px-3 py-2.5 rounded-[10px] border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)]/70'
                        }`}
                      >
                        <p className="text-[13px] font-semibold text-[var(--fg)]">{g.name}</p>
                        <p className="text-[11px] text-[var(--fg2)] mt-0.5">{g.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {!canPlayHere ? (
                <div className="rounded-[10px] border border-[var(--line)] bg-[var(--fill)]/60 p-3 text-[12.5px] text-[var(--fg2)]">
                  Games are played between two people in a DM or group chat. AIs don’t take part in
                  games.
                </div>
              ) : (
                <>
                  {opponentCandidates.length > 0 && (
                    <div>
                      <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
                        Opponent
                      </label>
                      <select
                        value={opponentUid}
                        onChange={(e) => {
                          setOpponentUid(e.target.value);
                          setGameError(null);
                        }}
                        className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
                      >
                        {opponentCandidates.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
                      Title (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={gameTitle}
                      onChange={(e) => setGameTitle(e.target.value)}
                      placeholder={defaultPlaceholder}
                      className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)]"
                    />
                  </div>
                </>
              )}

              {gameError && (
                <p className="text-[12.5px] text-red-600 dark:text-red-400">{gameError}</p>
              )}
            </div>
          );
        })()}

        {kind === 'table' && (
          <p className="text-[13px] text-[var(--fg2)]">
            Inserts a clean 3-column handover status table directly into the thread.
          </p>
        )}

        {kind === 'image' && (
          <div className="space-y-2.5">
            <p className="text-[12.5px] text-[var(--fg2)] leading-snug">
              JPEG, PNG, or WebP up to 2 MB. Images are re-encoded to at most 1600 px with all
              metadata removed. Images are never sent to AIs.
            </p>
            <label className="flex items-center justify-center gap-2 w-full py-3 px-3 rounded-[10px] border border-dashed border-[var(--line)] bg-[var(--fill)]/50 hover:bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] cursor-pointer transition-colors">
              <Upload className="w-4 h-4 text-[var(--fg2)]" />
              <span className="truncate">
                {selectedImageFile ? selectedImageFile.name : 'Choose JPEG, PNG, or WebP image'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedImageFile(file);
                  setImageError(null);
                }}
              />
            </label>
            {imageError && (
              <p role="alert" className="text-[12.5px] text-[var(--danger)]">
                {imageError}
              </p>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={
            (kind === 'ai-draft' && (draftBusy || myAis.length === 0)) ||
            (kind === 'image' && (imageBusy || !mediaEnabled || !selectedImageFile)) ||
            (kind === 'tictactoe' &&
              (gameBusy ||
                (Boolean(onStartGame) && (chatKind === 'ai' || opponentCandidates.length === 0))))
          }
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {kind === 'ai-draft'
            ? draftBusy
              ? 'Drafting blocks…'
              : 'Draft blocks'
            : kind === 'image'
              ? imageBusy
                ? 'Uploading image…'
                : 'Send image'
              : kind === 'tictactoe'
                ? gameBusy
                  ? 'Starting game…'
                  : 'Start game'
                : 'Send block'}
        </button>
      </form>
    </SheetFrame>
  );
};

const INSPECTOR_TRIGGER_LABELS: Record<string, string> = {
  mention: 'When @mentioned',
  reply: 'When replying to AI',
  keywords: 'Keywords',
  schedule: 'Schedule',
  every: 'Every message',
};

/* 4. AI Info Sheet (Task 14: GET /api/ais/:id/card + chat membership info + Mute + owner-only AI settings) */
export const AiInspectorSheet: React.FC<{
  message: ChatMessage | null;
  chatAiMember?: ChatMember | null;
  isOwner?: boolean;
  isMuted?: boolean;
  onLoadAiCard?: (aiId: string) => Promise<AiCardResponse | null>;
  onOpenAiSettings?: (aiId: string) => void;
  onOpenMuteAi?: (aiId: string, aiName: string, currentlyMuted: boolean) => void;
  onOpenBlockOrReportAi?: (aiId: string, aiName: string) => void;
  onClose: () => void;
}> = ({
  message,
  chatAiMember,
  isOwner = false,
  isMuted = false,
  onLoadAiCard,
  onOpenAiSettings,
  onOpenMuteAi,
  onOpenBlockOrReportAi,
  onClose,
}) => {
  const [card, setCard] = useState<AiCardResponse | null>(null);
  const [loadingCard, setLoadingCard] = useState(false);

  const aiId = message?.aiId || chatAiMember?.id || null;

  useEffect(() => {
    let cancelled = false;
    if (!message || !aiId || !onLoadAiCard) {
      setCard(null);
      setLoadingCard(false);
      return;
    }
    setLoadingCard(true);
    void onLoadAiCard(aiId).then((loaded) => {
      if (cancelled) return;
      setCard(loaded);
      setLoadingCard(false);
    });
    return () => {
      cancelled = true;
    };
  }, [message, aiId, onLoadAiCard]);

  const displayName = card?.name || message?.aiName || chatAiMember?.name || 'AI';
  const ownerDisplayName =
    card?.ownerDisplayName || message?.aiOwnerName || chatAiMember?.ownerName || 'Member';
  const modelName = card?.model || message?.aiModel || chatAiMember?.model || 'Gemini';
  const roleLabel = card?.role || chatAiMember?.role || '';
  const aboutText = card?.about || '';
  const triggerLabel =
    INSPECTOR_TRIGGER_LABELS[chatAiMember?.triggerMode || 'mention'] ||
    chatAiMember?.triggerMode ||
    'When @mentioned';
  const repliesStatusText =
    chatAiMember?.status === 'pending'
      ? 'Waiting for consent'
      : 'Replies: On in this chat';
  const memoryStateText = chatAiMember?.memoryOn ? 'On in this chat' : 'Off';

  return (
    <SheetFrame
      open={Boolean(message)}
      title="AI info"
      subtitle="Every AI message is attributed to its human owner."
      onClose={onClose}
    >
      {message && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Avatar
              name={displayName}
              isAi
              pattern={message.aiPattern || chatAiMember?.pattern || 'atlas'}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[15px]">
                <span className="font-semibold text-[var(--fg)] truncate">{ownerDisplayName}</span>
                <AiTag size="xs" />
                <span className="text-[var(--fg2)] truncate">{displayName}</span>
              </div>
              <p className="text-[12.5px] text-[var(--fg2)] mt-0.5 truncate">
                {roleLabel ? `${roleLabel} · ` : ''}
                {modelName}
                {message.time ? ` · Sent at ${message.time}` : ''}
              </p>
            </div>
          </div>

          {loadingCard && (
            <p className="text-[12.5px] text-[var(--fg2)]">Loading AI card…</p>
          )}

          {aboutText && (
            <p className="text-[13px] text-[var(--fg)] leading-relaxed rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-2.5">
              {aboutText}
            </p>
          )}

          <div className="rounded-[12px] border border-[var(--line)] divide-y divide-[var(--line)]/70 text-[13.5px]">
            <div className="px-3.5 py-2.5 flex justify-between gap-3">
              <span className="text-[var(--fg2)]">Owner</span>
              <span className="font-medium text-[var(--fg)]">{ownerDisplayName}</span>
            </div>
            <div className="px-3.5 py-2.5 flex justify-between gap-3">
              <span className="text-[var(--fg2)]">Status</span>
              <span className="font-medium text-[var(--fg)]">{repliesStatusText}</span>
            </div>
            <div className="px-3.5 py-2.5 flex justify-between gap-3">
              <span className="text-[var(--fg2)]">Trigger mode</span>
              <span className="font-medium text-[var(--fg)]">{triggerLabel}</span>
            </div>
            <div className="px-3.5 py-2.5 flex justify-between gap-3">
              <span className="text-[var(--fg2)]">Memory</span>
              <span className="font-medium text-[var(--fg)]">{memoryStateText}</span>
            </div>
            <div className="px-3.5 py-2.5 flex justify-between gap-3">
              <span className="text-[var(--fg2)]">Hidden text</span>
              <span className="font-medium text-[var(--fg)]">Never readable</span>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1 flex-wrap">
            {aiId && onOpenMuteAi && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMuteAi(aiId, displayName, isMuted);
                }}
                className="flex-1 h-9 px-3 rounded-[9px] border border-[var(--line)] text-[13px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {isMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                <span>{isMuted ? 'Unmute in this chat' : 'Mute in this chat'}</span>
              </button>
            )}

            {aiId && !isOwner && onOpenBlockOrReportAi && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBlockOrReportAi(aiId, displayName);
                }}
                className="flex-1 h-9 px-3 rounded-[9px] border border-[var(--line)] text-[13px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                <span>Block &amp; report</span>
              </button>
            )}

            {isOwner && aiId && onOpenAiSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAiSettings(aiId);
                }}
                className="flex-1 h-9 px-3 rounded-[9px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Settings2 className="w-4 h-4" />
                <span>AI settings</span>
              </button>
            )}
          </div>

          <p className="text-[12px] text-[var(--fg2)]">
            Set by {ownerDisplayName}. Only an AI’s owner can change its triggers, personality, or
            daily limits.
          </p>
        </div>
      )}
    </SheetFrame>
  );
};

/* 5. Raise Daily Limit Sheet */
export const LimitSheet: React.FC<{
  ai: AIMember | null;
  onClose: () => void;
  onSaveLimit: (aiId: string, newLimit: number) => void;
}> = ({ ai, onClose, onSaveLimit }) => {
  const [limitVal, setLimitVal] = useState(300);

  return (
    <SheetFrame
      open={Boolean(ai)}
      title={ai ? `${ai.name} · Daily limit` : 'Daily limit'}
      subtitle="Only you can see this limit. Others only see a quiet AI."
      onClose={onClose}
    >
      {ai && (
        <div className="space-y-4">
          <div className="rounded-[12px] bg-[var(--warn-soft)] px-3.5 py-3 text-[13px] text-[var(--warn)]">
            Used {ai.usedToday} of {ai.dailyLimit} replies today.
            {ai.resetIn ? ` Resets in ${ai.resetIn} (${ai.resetAt || '18:00'}).` : ''}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[250, 350, 500].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setLimitVal(preset)}
                className={`py-2.5 rounded-[10px] border text-[14px] font-semibold tabular-nums cursor-pointer ${
                  limitVal === preset
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
                }`}
              >
                {preset}/day
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              onSaveLimit(ai.id, limitVal);
              onClose();
            }}
            className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 cursor-pointer"
          >
            Raise limit to {limitVal}/day
          </button>
        </div>
      )}
    </SheetFrame>
  );
};

/* 6. Replace / Link Provider Key Sheet (Task 10: chat error notice & ai-detail) */
export const FixKeySheet: React.FC<{
  ai: AIMember | null;
  availableKeys?: Array<import('../types').KeyMetaDoc & { id: string }>;
  busy?: boolean;
  onClose: () => void;
  onReplaceKey: (
    keyId: string,
    apiKey: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onAddAndLinkKey: (
    aiId: string,
    provider: import('../types').KeyProvider,
    apiKey: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onLinkExistingKey: (aiId: string, keyId: string) => Promise<{ ok: boolean; error?: string }>;
}> = ({
  ai,
  availableKeys = [],
  busy = false,
  onClose,
  onReplaceKey,
  onAddAndLinkKey,
  onLinkExistingKey,
}) => {
  const [apiKey, setApiKey] = useState('');
  const [selectedExistingKeyId, setSelectedExistingKeyId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inferredProvider: import('../types').KeyProvider = (() => {
    if (ai?.provider === 'openai' || ai?.provider === 'anthropic' || ai?.provider === 'google') {
      return ai.provider;
    }
    const model = (ai?.model || '').toLowerCase();
    if (model.includes('claude')) return 'anthropic';
    if (model.includes('gemini')) return 'google';
    return 'openai';
  })();

  const linkedKey = ai?.keyId
    ? availableKeys.find((k) => k.id === ai.keyId && k.status !== 'revoked') ?? null
    : null;
  const matchingKeys = availableKeys.filter(
    (k) => k.provider === inferredProvider && k.status !== 'revoked'
  );

  React.useEffect(() => {
    setApiKey('');
    setSelectedExistingKeyId('');
    setError(null);
    setSubmitting(false);
  }, [ai?.id, ai?.keyId]);

  const providerLabel =
    inferredProvider === 'openai'
      ? 'OpenAI'
      : inferredProvider === 'anthropic'
        ? 'Anthropic'
        : 'Google Gemini';
  const placeholder =
    inferredProvider === 'openai'
      ? 'sk-...'
      : inferredProvider === 'anthropic'
        ? 'sk-ant-...'
        : 'AIza...';

  return (
    <SheetFrame
      open={Boolean(ai)}
      title={
        ai
          ? linkedKey
            ? `${ai.name} · Replace ${providerLabel} key`
            : `${ai.name} · Add or link ${providerLabel} key`
          : 'Replace provider key'
      }
      subtitle="Keys are encrypted on the server (AES-256-GCM) and cleared from this form as soon as you save."
      onClose={() => {
        setApiKey('');
        setError(null);
        onClose();
      }}
    >
      {ai && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);

            if (!linkedKey && selectedExistingKeyId && !apiKey) {
              setSubmitting(true);
              try {
                const res = await onLinkExistingKey(ai.id, selectedExistingKeyId);
                if (res.ok) {
                  setApiKey('');
                  onClose();
                } else {
                  setError(res.error || 'Could not link key.');
                }
              } finally {
                setSubmitting(false);
              }
              return;
            }

            const keyToSubmit = apiKey;
            if (!keyToSubmit || keyToSubmit.trim() !== keyToSubmit || /\s/.test(keyToSubmit)) {
              setError('API key cannot be empty or contain spaces.');
              return;
            }

            setSubmitting(true);
            try {
              const res = linkedKey
                ? await onReplaceKey(linkedKey.id, keyToSubmit)
                : await onAddAndLinkKey(ai.id, inferredProvider, keyToSubmit);
              if (res.ok) {
                setApiKey('');
                setError(null);
                onClose();
              } else {
                setError(res.error || 'Could not save key.');
              }
            } finally {
              setSubmitting(false);
            }
          }}
          className="space-y-4"
        >
          {ai.status === 'error' && (
            <div className="rounded-[12px] bg-[var(--danger-soft)] px-3.5 py-3 text-[13px] text-[var(--danger)]">
              {ai.errorReason || 'No key'}
            </div>
          )}

          {linkedKey && (
            <div className="rounded-[10px] bg-[var(--fill)]/75 px-3.5 py-2.5 text-[12.5px] text-[var(--fg2)]">
              Replacing <span className="font-semibold text-[var(--fg)]">{providerLabel}</span>{' '}
              <span className="font-mono text-[var(--fg)]">••••{linkedKey.last4}</span> clears
              errors on every AI using this key.
            </div>
          )}

          {!linkedKey && matchingKeys.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-[12.5px] font-medium text-[var(--fg2)]">
                Use an existing {providerLabel} key
              </label>
              <select
                value={selectedExistingKeyId}
                onChange={(e) => setSelectedExistingKeyId(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
              >
                <option value="">Or paste a new key below…</option>
                {matchingKeys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {providerLabel} ••••{k.last4} ({k.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="fix-key-secret-input"
              className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg2)]"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {linkedKey ? `New ${providerLabel} API key` : `${providerLabel} API key`}
              </span>
            </label>
            <input
              id="fix-key-secret-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (e.target.value) setSelectedExistingKeyId('');
                if (error) setError(null);
              }}
              placeholder={placeholder}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] font-mono focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)] font-medium"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || submitting || (!apiKey && !selectedExistingKeyId)}
            className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy || submitting
              ? 'Saving…'
              : linkedKey
                ? 'Replace key'
                : selectedExistingKeyId && !apiKey
                  ? 'Link selected key'
                  : 'Save & link key'}
          </button>
        </form>
      )}
    </SheetFrame>
  );
};

/* 7. Create AI Sheet (Task 9) */
export const CreateAiSheet: React.FC<{
  open: boolean;
  userPlan?: import('../types').UserPlan;
  activeAiCount?: number;
  personalities?: import('../types').PersonalityItem[];
  availableKeys?: Array<import('../types').KeyMetaDoc & { id: string }>;
  busy?: boolean;
  onClose: () => void;
  onCreateAi: (payload: import('../types').CreateAiRequest) => Promise<boolean> | boolean | void;
  onOpenAddKey?: (
    provider: import('../types').KeyProvider,
    onCreated?: (newKeyId: string) => void
  ) => void;
}> = ({
  open,
  userPlan = 'free',
  activeAiCount = 0,
  personalities = [],
  availableKeys = [],
  busy = false,
  onClose,
  onCreateAi,
  onOpenAddKey,
}) => {
  const planLimits =
    userPlan === 'plus' || userPlan === 'team' ? PLANS.plus : PLANS.free;
  const atPlanLimit = activeAiCount >= planLimits.ais;

  const [name, setName] = useState('');
  const [role, setRole] = useState('Assistant');
  const [about, setAbout] = useState('');
  const [provider, setProvider] = useState<import('../types').AiProvider>('hai');
  const [model, setModel] = useState<string>(MODEL_ALLOWLIST.hai[0]);
  const [keyId, setKeyId] = useState<string>('');
  const [personalityId, setPersonalityId] = useState<string>(
    personalities[0]?.id || 'builtin_planner'
  );
  const [dailyLimit, setDailyLimit] = useState<number>(Math.min(100, planLimits.messagesPerDay));
  const [memoryDefault, setMemoryDefault] = useState<boolean>(true);
  const [defaultTrigger, setDefaultTrigger] =
    useState<import('../types').AiTriggerMode>('mention');
  const [whoCanAsk, setWhoCanAsk] = useState<import('../types').AiWhoCanAsk>('chats');
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName('');
    setRole('Assistant');
    setAbout('');
    setProvider('hai');
    setModel(MODEL_ALLOWLIST.hai[0]);
    setKeyId('');
    setPersonalityId(personalities[0]?.id || 'builtin_planner');
    setDailyLimit(Math.min(100, planLimits.messagesPerDay));
    setMemoryDefault(true);
    setDefaultTrigger('mention');
    setWhoCanAsk('chats');
    setError(null);
  }, [open, planLimits.messagesPerDay]);

  const providerModels = MODEL_ALLOWLIST[provider];
  const matchingKeys = availableKeys.filter(
    (k) => k.provider === provider && k.status !== 'revoked'
  );
  const priceInfo = MODEL_PRICES[model];

  return (
    <SheetFrame
      open={open}
      title="Create AI"
      subtitle={`Your new AI gets its own private chat and never joins other chats automatically (${activeAiCount}/${planLimits.ais} on ${userPlan} plan).`}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (atPlanLimit) {
            setError(
              `Your ${userPlan} plan allows up to ${planLimits.ais} active AIs.`
            );
            return;
          }
          const cleanName = name.trim();
          if (!cleanName || cleanName.length > AI_NAME_MAX_CHARS) {
            setError(`Enter an AI name (1–${AI_NAME_MAX_CHARS} characters).`);
            return;
          }
          setError(null);
          const result = await onCreateAi({
            name: cleanName,
            role: role.trim() || 'Assistant',
            about: about.trim(),
            provider,
            model,
            keyId: provider === 'hai' ? null : keyId || null,
            personalityId: personalityId || 'builtin_planner',
            dailyLimit: Math.min(planLimits.messagesPerDay, Math.max(1, Math.floor(dailyLimit))),
            memoryDefault,
            defaultTrigger,
            whoCanAsk,
          });
          if (result !== false) {
            setName('');
            onClose();
          }
        }}
        className="space-y-3.5"
      >
        {atPlanLimit && (
          <div
            role="alert"
            className="rounded-[10px] bg-[var(--warn-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--warn)] font-medium"
          >
            Plan limit reached ({activeAiCount}/{planLimits.ais} AIs on {userPlan} plan). Delete an
            existing AI to create a new one.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Name (1–{AI_NAME_MAX_CHARS} chars)
            </label>
            <input
              type="text"
              required
              maxLength={AI_NAME_MAX_CHARS}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Echo"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Role</label>
            <input
              type="text"
              maxLength={AI_ROLE_MAX_CHARS}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Planner"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[12px] font-medium text-[var(--fg2)]">About (optional)</label>
            <span className="text-[11px] text-[var(--fg3)] tabular-nums">
              {about.length}/{AI_ABOUT_MAX_CHARS}
            </span>
          </div>
          <input
            type="text"
            maxLength={AI_ABOUT_MAX_CHARS}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder="What this AI helps with"
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Provider</label>
            <select
              value={provider}
              onChange={(e) => {
                const nextProv = e.target.value as import('../types').AiProvider;
                setProvider(nextProv);
                setModel(MODEL_ALLOWLIST[nextProv][0]);
                setKeyId('');
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="hai">HAI Platform (Gemini)</option>
              <option value="google">Google Gemini (BYO key)</option>
              <option value="openai">OpenAI (BYO key)</option>
              <option value="anthropic">Anthropic (BYO key)</option>
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Model</label>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {providerModels.map((m, idx) => (
                <option key={m} value={m}>
                  {m} {idx === 0 ? '(cheaper)' : '(stronger)'}
                </option>
              ))}
            </select>
            {priceInfo && (
              <p className="text-[11px] text-[var(--fg3)] mt-1">
                Est. ${priceInfo.inputPerMillion.toFixed(2)} / ${priceInfo.outputPerMillion.toFixed(2)} per 1M tokens (estimate)
              </p>
            )}
          </div>
        </div>

        {provider !== 'hai' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-[12px] font-medium text-[var(--fg2)]">
                Provider key ({provider})
              </label>
              {onOpenAddKey && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenAddKey(
                      provider as import('../types').KeyProvider,
                      (newKeyId) => setKeyId(newKeyId)
                    )
                  }
                  className="text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  + Add key
                </button>
              )}
            </div>
            <select
              value={keyId}
              onChange={(e) => setKeyId(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="">No key linked yet</option>
              {matchingKeys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.provider} ••••{k.last4} ({k.status})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Personality
            </label>
            <select
              value={personalityId}
              onChange={(e) => setPersonalityId(e.target.value)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {personalities.length > 0 ? (
                personalities.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              ) : (
                <>
                  <option value="builtin_concise">Concise</option>
                  <option value="builtin_planner">Planner</option>
                  <option value="builtin_editor">Editor</option>
                  <option value="builtin_patient_tutor">Patient tutor</option>
                  <option value="builtin_devils_advocate">Devil&apos;s advocate</option>
                </>
              )}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Daily limit (max {planLimits.messagesPerDay})
            </label>
            <input
              type="number"
              min={1}
              max={planLimits.messagesPerDay}
              value={dailyLimit}
              onChange={(e) =>
                setDailyLimit(
                  Math.min(planLimits.messagesPerDay, Math.max(1, Number(e.target.value) || 1))
                )
              }
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Default trigger
            </label>
            <select
              value={defaultTrigger}
              onChange={(e) =>
                setDefaultTrigger(e.target.value as import('../types').AiTriggerMode)
              }
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="mention">Only when @mentioned</option>
              <option value="ask">Ask me first</option>
              <option value="always">Reply freely</option>
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
              Who can ask it
            </label>
            <select
              value={whoCanAsk}
              onChange={(e) => setWhoCanAsk(e.target.value as import('../types').AiWhoCanAsk)}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              <option value="me">Only me</option>
              <option value="chats">My chats</option>
              <option value="market">
                Anyone, via the marketplace · Others can copy its persona and use their own key. Requires Plus.
              </option>
            </select>
            {whoCanAsk === 'market' && (
              <p className="text-[11.5px] text-[var(--fg2)] mt-1">
                Others can copy its persona and run it on their own key. Requires Plus to publish in AIs → Marketplace.
              </p>
            )}
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-[10px] bg-[var(--fill)]/70 px-3.5 py-2.5 cursor-pointer">
          <span className="text-[13px] font-medium text-[var(--fg)]">
            Remember facts by default (hidden text excluded)
          </span>
          <input
            type="checkbox"
            checked={memoryDefault}
            onChange={(e) => setMemoryDefault(e.target.checked)}
            className="w-4 h-4 accent-[var(--accent)]"
          />
        </label>

        {error && (
          <p role="alert" className="text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || atPlanLimit}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {busy ? 'Creating…' : 'Create AI'}
        </button>
      </form>
    </SheetFrame>
  );
};

/* 8. Create Project / New Chat / Edit Profile Sheets */
export const CreateProjectSheet: React.FC<{
  open: boolean;
  chats?: Array<{ id: string; name: string; kind: 'group' | 'dm' | 'ai' }>;
  defaultChatId?: string | null;
  busy?: boolean;
  onClose: () => void;
  onCreate: (payload: {
    name: string;
    chatId: string | null;
    due: string | null;
    rules: { collectTasks: boolean; decisionsToNotes: boolean; saveFiles: boolean };
  }) => Promise<void> | void;
}> = ({ open, chats = [], defaultChatId = null, busy = false, onClose, onCreate }) => {
  const [name, setName] = useState('');
  const [chatId, setChatId] = useState<string>(defaultChatId ?? '');
  const [due, setDue] = useState('');
  const [collectTasks, setCollectTasks] = useState(true);
  const [decisionsToNotes, setDecisionsToNotes] = useState(true);
  const [saveFiles, setSaveFiles] = useState(false);

  React.useEffect(() => {
    if (open) {
      setName('');
      setChatId(defaultChatId ?? '');
      setDue('');
      setCollectTasks(true);
      setDecisionsToNotes(true);
      setSaveFiles(false);
    }
  }, [open, defaultChatId]);

  return (
    <SheetFrame
      open={open}
      title="Create new project"
      subtitle="Link a chat to collect tasks and decisions, or keep it personal."
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmedName = name.trim();
          if (!trimmedName || busy) return;
          await onCreate({
            name: trimmedName,
            chatId: chatId ? chatId : null,
            due: due.trim() || null,
            rules: {
              collectTasks,
              decisionsToNotes,
              saveFiles,
            },
          });
          setName('');
          setDue('');
          onClose();
        }}
        className="space-y-4"
      >
        <div>
          <label
            htmlFor="new-project-name"
            className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
          >
            Project name
          </label>
          <input
            id="new-project-name"
            type="text"
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Winter studio sublet"
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
        </div>

        <div>
          <label
            htmlFor="new-project-chat"
            className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
          >
            Linked chat
          </label>
          <select
            id="new-project-chat"
            value={chatId}
            onChange={(e) => setChatId(e.target.value)}
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          >
            <option value="">Personal (no linked chat)</option>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.kind === 'group' ? 'Group' : c.kind === 'ai' ? 'AI' : 'DM'})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="new-project-due"
            className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
          >
            Due date (optional)
          </label>
          <input
            id="new-project-due"
            type="text"
            maxLength={40}
            value={due}
            onChange={(e) => setDue(e.target.value)}
            placeholder="e.g. Due Nov 10"
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
        </div>

        <fieldset className="rounded-[12px] border border-[var(--line)] bg-[var(--bg)] p-3.5 space-y-2.5">
          <legend className="px-1 text-[11.5px] font-semibold text-[var(--fg2)]">
            Project rules
          </legend>
          <label className="flex items-start gap-2.5 text-[13px] text-[var(--fg)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={collectTasks}
              onChange={(e) => setCollectTasks(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-[var(--accent)]"
            />
            <span>
              <span className="font-medium block">Collect tasks from chat</span>
              <span className="text-[12px] text-[var(--fg2)]">
                Copy posted Task list blocks into this project and keep ticks in sync.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-[13px] text-[var(--fg)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={decisionsToNotes}
              onChange={(e) => setDecisionsToNotes(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-[var(--accent)]"
            />
            <span>
              <span className="font-medium block">Save decisions as notes</span>
              <span className="text-[12px] text-[var(--fg2)]">
                Record a note automatically when everyone agrees on a decision block.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-[13px] text-[var(--fg)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveFiles}
              onChange={(e) => setSaveFiles(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-[var(--accent)]"
            />
            <span>
              <span className="font-medium block">Save shared files</span>
              <span className="text-[12px] text-[var(--fg2)]">
                Preference saved now; activates automatically when file uploads launch.
              </span>
            </span>
          </label>
        </fieldset>

        <button
          type="submit"
          disabled={!name.trim() || busy}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {busy ? 'Creating…' : 'Create project'}
        </button>
      </form>
    </SheetFrame>
  );
};

export const NewChatSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreateChat: (name: string, kind: 'group' | 'dm') => void;
}> = ({ open, onClose, onCreateChat }) => {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'group' | 'dm'>('group');

  return (
    <SheetFrame
      open={open}
      title="New chat"
      subtitle="People are added by @username. No phone numbers needed."
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onCreateChat(name.trim(), kind);
          setName('');
          onClose();
        }}
        className="space-y-3.5"
      >
        <div className="grid grid-cols-2 gap-2">
          {(['group', 'dm'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`h-9 rounded-[9px] border text-[13.5px] font-medium cursor-pointer ${
                kind === k
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--line)] text-[var(--fg)]'
              }`}
            >
              {k === 'group' ? 'Group chat' : 'Direct message'}
            </button>
          ))}
        </div>
        <div>
          <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">
            {kind === 'group' ? 'Group name' : 'Name or @username'}
          </label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === 'group' ? 'e.g. Weekend hike' : 'e.g. @lukasb'}
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
          />
        </div>
        <button
          type="submit"
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 cursor-pointer"
        >
          Start chat
        </button>
      </form>
    </SheetFrame>
  );
};

export const EditProfileSheet: React.FC<{
  open: boolean;
  profile: UserProfile;
  mediaEnabled?: boolean;
  onUploadAvatar?: (file: File) => Promise<{ ok: boolean; message?: string }>;
  onClose: () => void;
  onSave: (next: { displayName: string; photoUrl?: string | null }) => void;
}> = ({ open, profile, mediaEnabled = false, onUploadAvatar, onClose, onSave }) => {
  const [name, setName] = useState(profile.name);
  const [clearPhoto, setClearPhoto] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setName(profile.name);
      setClearPhoto(false);
      setAvatarBusy(false);
      setAvatarError(null);
    }
  }, [open, profile.name]);

  const hasPhoto = Boolean(profile.avatarUrl || profile.avatarMediaId);

  return (
    <SheetFrame
      open={open}
      title="Profile"
      subtitle="People can find you by @username."
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = name.trim();
          if (!trimmed || trimmed.length > 40) return;
          onSave({
            displayName: trimmed,
            ...(clearPhoto ? { photoUrl: null } : {}),
          });
          onClose();
        }}
        className="space-y-3.5"
      >
        <div className="flex items-center gap-3">
          <Avatar
            name={profile.name}
            src={profile.avatarUrl}
            mediaId={profile.avatarMediaId}
            size="lg"
          />
          {mediaEnabled && onUploadAvatar ? (
            <div className="space-y-1">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] border border-[var(--line)] bg-[var(--fill)]/70 hover:bg-[var(--fill)] text-[12.5px] font-medium text-[var(--fg)] cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>{avatarBusy ? 'Uploading…' : 'Upload photo'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={avatarBusy}
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > MEDIA_MAX_BYTES) {
                      setAvatarError('Photo must be 2 MB or smaller.');
                      return;
                    }
                    setAvatarBusy(true);
                    setAvatarError(null);
                    void onUploadAvatar(file).then((res) => {
                      setAvatarBusy(false);
                      if (!res.ok) {
                        setAvatarError(res.message || 'Could not upload avatar.');
                      } else {
                        setClearPhoto(false);
                      }
                    });
                  }}
                />
              </label>
              <p className="text-[11px] text-[var(--fg3)]">JPEG, PNG, or WebP · max 2 MB</p>
            </div>
          ) : (
            <p className="text-[12px] text-[var(--fg3)]">Custom photo upload: Coming later</p>
          )}
        </div>
        {avatarError && (
          <p role="alert" className="text-[12px] text-[var(--danger)]">
            {avatarError}
          </p>
        )}

        <div>
          <div className="flex justify-between text-[12px] text-[var(--fg2)] mb-1">
            <label htmlFor="edit-profile-name">Display name</label>
            <span className="tabular-nums">{name.trim().length} / 40</span>
          </div>
          <input
            id="edit-profile-name"
            type="text"
            required
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-[var(--fg2)] mb-1">Username</label>
          <input
            type="text"
            readOnly
            value={profile.username}
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg2)] opacity-80 cursor-not-allowed"
          />
        </div>
        {hasPhoto && (
          <label className="flex items-center gap-2 text-[13px] text-[var(--fg2)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={clearPhoto}
              onChange={(e) => setClearPhoto(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]"
            />
            <span>Remove profile photo</span>
          </label>
        )}
        <button
          type="submit"
          disabled={avatarBusy}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Check className="w-4 h-4" />
          <span>Save profile</span>
        </button>
      </form>
    </SheetFrame>
  );
};

/* 9. Start a Fight Sheet (Task 20) */
export const StartFightSheet: React.FC<{
  open: boolean;
  activeAis: Array<{ id: string; name: string; ownerName?: string }>;
  busy?: boolean;
  onClose: () => void;
  onStartFight: (payload: {
    aiA: string;
    aiB: string;
    question: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}> = ({ open, activeAis, busy = false, onClose, onStartFight }) => {
  const [aiA, setAiA] = useState('');
  const [aiB, setAiB] = useState('');
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAiA(activeAis[0]?.id ?? '');
    setAiB(activeAis[1]?.id ?? '');
    setQuestion('');
    setError(null);
    setSubmitting(false);
  }, [open, activeAis]);

  const canSubmit =
    !busy &&
    !submitting &&
    Boolean(aiA) &&
    Boolean(aiB) &&
    aiA !== aiB &&
    question.trim().length > 0 &&
    question.trim().length <= FIGHT_QUESTION_MAX;

  return (
    <SheetFrame
      open={open}
      title="Start a fight"
      subtitle={`Pick two active AIs in this chat and write the round 1 question (${FIGHT_ROUNDS} rounds total).`}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = question.trim();
          if (!aiA || !aiB || aiA === aiB) {
            setError('Choose two different active AIs.');
            return;
          }
          if (!trimmed || trimmed.length > FIGHT_QUESTION_MAX) {
            setError(`Write a question up to ${FIGHT_QUESTION_MAX} characters.`);
            return;
          }
          setError(null);
          setSubmitting(true);
          try {
            const res = await onStartFight({ aiA, aiB, question: trimmed });
            if (res.ok) {
              setQuestion('');
              onClose();
            } else {
              setError(res.error || 'Could not start fight.');
            }
          } finally {
            setSubmitting(false);
          }
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="start-fight-ai-a"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              First AI
            </label>
            <select
              id="start-fight-ai-a"
              value={aiA}
              onChange={(e) => {
                setAiA(e.target.value);
                if (error) setError(null);
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {activeAis.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.ownerName ? ` (${a.ownerName})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="start-fight-ai-b"
              className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
            >
              Second AI
            </label>
            <select
              id="start-fight-ai-b"
              value={aiB}
              onChange={(e) => {
                setAiB(e.target.value);
                if (error) setError(null);
              }}
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
            >
              {activeAis.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.ownerName ? ` (${a.ownerName})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="start-fight-question"
              className="text-[12px] font-medium text-[var(--fg2)]"
            >
              Round 1 question
            </label>
            <span className="text-[11px] text-[var(--fg3)] tabular-nums">
              {question.trim().length}/{FIGHT_QUESTION_MAX}
            </span>
          </div>
          <textarea
            id="start-fight-question"
            rows={3}
            maxLength={FIGHT_QUESTION_MAX}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. What is the smartest way to split our weekend cabin costs?"
            className="w-full px-3 py-2.5 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 resize-none"
          />
          <p className="text-[11.5px] text-[var(--fg3)] mt-1">
            Both AIs answer in plain text without seeing chat history or memories. Their owners
            cannot vote.
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)] font-medium"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {submitting || busy ? 'Running round 1…' : 'Start round 1'}
        </button>
      </form>
    </SheetFrame>
  );
};
