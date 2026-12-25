import React, { useState } from 'react';
import {
  Archive,
  Bot,
  CheckCheck,
  CheckSquare,
  KeyRound,
  MessageSquarePlus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { GROUP_MAX_MEMBERS, GROUP_TITLE_MAX_CHARS, INVITE_CODE_LENGTH } from '../config';
import type { ApiResponse, PeopleLookupResponse } from '../types';
import { Avatar } from './Avatar';

interface MinimalSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

const MinimalSheet: React.FC<MinimalSheetProps> = ({ open, title, subtitle, onClose, children }) => (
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
          <div className="md:hidden w-9 h-1 rounded-full bg-[var(--line)] mx-auto mt-2.5" />
          <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-[var(--line)] shrink-0">
            <div className="min-w-0">
              <h2 className="text-[16.5px] font-semibold text-[var(--fg)] leading-tight">{title}</h2>
              {subtitle && <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">{subtitle}</p>}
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

/* 1. Chat Menu Sheet */
export const ChatMenuSheet: React.FC<{
  open: boolean;
  archivedCount: number;
  unreadCount: number;
  onClose: () => void;
  onOpenNewDm: () => void;
  onOpenNewGroup: () => void;
  onOpenJoinCode: () => void;
  onOpenAddAiToChat?: () => void;
  onMarkAllRead: () => void;
  onStartSelectMode: () => void;
  onOpenArchived: () => void;
}> = ({
  open,
  archivedCount,
  unreadCount,
  onClose,
  onOpenNewDm,
  onOpenNewGroup,
  onOpenJoinCode,
  onOpenAddAiToChat,
  onMarkAllRead,
  onStartSelectMode,
  onOpenArchived,
}) => (
  <MinimalSheet open={open} title="Chats menu" onClose={onClose}>
    <div className="divide-y divide-[var(--line)]/70 rounded-[12px] border border-[var(--line)] bg-[var(--bg)] overflow-hidden">
      {[
        {
          id: 'new-dm',
          label: 'New chat',
          sub: 'Find someone by exact @username',
          icon: MessageSquarePlus,
          onClick: () => {
            onClose();
            onOpenNewDm();
          },
        },
        {
          id: 'new-group',
          label: 'New group',
          sub: `Up to ${GROUP_MAX_MEMBERS} members`,
          icon: Users,
          onClick: () => {
            onClose();
            onOpenNewGroup();
          },
        },
        ...(onOpenAddAiToChat
          ? [
              {
                id: 'add-ai-to-chat',
                label: 'Add an AI to a chat',
                sub: 'Invite one of your AIs with member consent',
                icon: Bot,
                onClick: () => {
                  onClose();
                  onOpenAddAiToChat();
                },
              },
            ]
          : []),
        {
          id: 'join-code',
          label: 'Join with a code',
          sub: `Enter an ${INVITE_CODE_LENGTH}-character group invite code`,
          icon: KeyRound,
          onClick: () => {
            onClose();
            onOpenJoinCode();
          },
        },
        {
          id: 'mark-read',
          label: 'Mark all as read',
          sub: unreadCount > 0 ? `${unreadCount} unread chats` : 'All caught up',
          icon: CheckCheck,
          onClick: () => {
            onClose();
            onMarkAllRead();
          },
        },
        {
          id: 'select-chats',
          label: 'Select chats',
          sub: 'Pin, favourite, mute or archive multiple chats',
          icon: CheckSquare,
          onClick: () => {
            onClose();
            onStartSelectMode();
          },
        },
        {
          id: 'archived',
          label: 'Archived chats',
          sub: `${archivedCount} archived`,
          icon: Archive,
          onClick: () => {
            onClose();
            onOpenArchived();
          },
        },
      ].map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-[var(--fill)]/70 transition-colors cursor-pointer"
          >
            <Icon className="w-4 h-4 text-[var(--fg2)] shrink-0" strokeWidth={1.9} />
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-medium text-[var(--fg)]">{item.label}</p>
              <p className="text-[12px] text-[var(--fg2)]">{item.sub}</p>
            </div>
          </button>
        );
      })}
    </div>
  </MinimalSheet>
);

/* 2. Minimal 'Join with a code' Sheet */
export const JoinWithCodeSheet: React.FC<{
  open: boolean;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onJoin: (code: string) => Promise<void>;
}> = ({ open, busy = false, error = null, onClose, onJoin }) => {
  const [code, setCode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase().replace(/[\s-]+/g, '');
    if (cleaned.length !== INVITE_CODE_LENGTH) return;
    await onJoin(cleaned);
  };

  return (
    <MinimalSheet
      open={open}
      title="Join with a code"
      subtitle={`Enter the ${INVITE_CODE_LENGTH}-character invite code shared by a group admin or owner.`}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div>
          <label
            htmlFor="join-invite-code"
            className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
          >
            Invite code
          </label>
          <input
            id="join-invite-code"
            type="text"
            maxLength={12}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="e.g. K7M9P2QX"
            autoComplete="off"
            className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[15px] font-mono tracking-widest uppercase text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
          />
        </div>

        {error && (
          <p className="text-[12.5px] text-[var(--danger)]" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || code.trim().replace(/[\s-]+/g, '').length !== INVITE_CODE_LENGTH}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Joining group…' : 'Join group'}
        </button>
      </form>
    </MinimalSheet>
  );
};

/* 3. Picker for 'New chat' (exact @username lookup) and 'New group' */
export const NewChatPickerSheet: React.FC<{
  open: boolean;
  initialKind: 'dm' | 'group';
  busy?: boolean;
  onClose: () => void;
  onLookupUsername: (username: string) => Promise<ApiResponse<PeopleLookupResponse>>;
  onCreateDirect: (person: PeopleLookupResponse) => Promise<string | null>;
  onCreateGroup: (title: string, members: PeopleLookupResponse[]) => Promise<string | null>;
}> = ({
  open,
  initialKind,
  busy = false,
  onClose,
  onLookupUsername,
  onCreateDirect,
  onCreateGroup,
}) => {
  const [kind, setKind] = useState<'dm' | 'group'>(initialKind);
  const [title, setTitle] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [foundPerson, setFoundPerson] = useState<PeopleLookupResponse | null>(null);
  const [selectedMembers, setSelectedMembers] = useState<PeopleLookupResponse[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setKind(initialKind);
      setTitle('');
      setUsernameInput('');
      setLookupError(null);
      setFoundPerson(null);
      setSelectedMembers([]);
      setSubmitError(null);
    }
  }, [open, initialKind]);

  const handleLookup = async () => {
    const raw = usernameInput.trim();
    if (!raw) return;
    setLookingUp(true);
    setLookupError(null);
    setFoundPerson(null);
    try {
      const res = await onLookupUsername(raw);
      if (!res.ok) {
        setLookupError(
          res.code === 'not_found'
            ? 'No user found with that exact @username.'
            : res.message || 'Lookup failed.'
        );
        return;
      }
      if (kind === 'group') {
        setSelectedMembers((prev) =>
          prev.some((m) => m.uid === res.data.uid) ? prev : [...prev, res.data]
        );
        setUsernameInput('');
      } else {
        setFoundPerson(res.data);
      }
    } finally {
      setLookingUp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (kind === 'dm') {
      if (!foundPerson) {
        setSubmitError('Look up an exact @username first.');
        return;
      }
      const err = await onCreateDirect(foundPerson);
      if (err) {
        setSubmitError(err);
      } else {
        onClose();
      }
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle || trimmedTitle.length > GROUP_TITLE_MAX_CHARS) {
      setSubmitError(`Group title must be 1–${GROUP_TITLE_MAX_CHARS} characters.`);
      return;
    }

    const err = await onCreateGroup(trimmedTitle, selectedMembers);
    if (err) {
      setSubmitError(err);
    } else {
      onClose();
    }
  };

  return (
    <MinimalSheet
      open={open}
      title={kind === 'group' ? 'New group' : 'New chat'}
      subtitle="Exact @username lookup only. People are never searched by phone number."
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['dm', 'group'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setKind(k);
                setLookupError(null);
                setSubmitError(null);
              }}
              className={`h-9 rounded-[9px] border text-[13.5px] font-medium cursor-pointer ${
                kind === k
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--line)] text-[var(--fg)]'
              }`}
            >
              {k === 'dm' ? 'New chat' : 'New group'}
            </button>
          ))}
        </div>

        {kind === 'group' && (
          <div>
            <div className="flex justify-between text-[12px] text-[var(--fg2)] mb-1">
              <label htmlFor="new-group-title">Group title</label>
              <span className="tabular-nums">
                {title.trim().length} / {GROUP_TITLE_MAX_CHARS}
              </span>
            </div>
            <input
              id="new-group-title"
              type="text"
              required
              maxLength={GROUP_TITLE_MAX_CHARS}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Weekend hike"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
            />
          </div>
        )}

        <div>
          <label
            htmlFor="exact-username-lookup"
            className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
          >
            {kind === 'group' ? 'Add member by exact @username' : 'Find person by exact @username'}
          </label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--fg3)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="exact-username-lookup"
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleLookup();
                  }
                }}
                placeholder="@username"
                className="w-full h-10 pl-8 pr-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleLookup()}
              disabled={lookingUp || !usernameInput.trim()}
              className="h-10 px-3.5 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] hover:opacity-85 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{lookingUp ? 'Finding…' : kind === 'group' ? 'Add' : 'Find'}</span>
            </button>
          </div>
          {lookupError && (
            <p className="text-[12px] text-[var(--danger)] mt-1.5" role="alert">
              {lookupError}
            </p>
          )}
        </div>

        {kind === 'dm' && foundPerson && (
          <div className="rounded-[12px] border border-[var(--line)] bg-[var(--bg)] p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                name={foundPerson.profile.displayName}
                src={foundPerson.profile.photoUrl || undefined}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[var(--fg)] truncate">
                  {foundPerson.profile.displayName}
                </p>
                <p className="text-[12px] text-[var(--fg2)] truncate">
                  @{foundPerson.profile.username}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFoundPerson(null)}
              className="text-[12px] text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}

        {kind === 'group' && selectedMembers.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[12px] font-medium text-[var(--fg2)]">
              Selected members ({selectedMembers.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {selectedMembers.map((m) => (
                <span
                  key={m.uid}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg)]"
                >
                  <span>@{m.profile.username}</span>
                  <button
                    type="button"
                    aria-label={`Remove @${m.profile.username}`}
                    onClick={() =>
                      setSelectedMembers((prev) => prev.filter((item) => item.uid !== m.uid))
                    }
                    className="text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {submitError && (
          <p className="text-[12.5px] text-[var(--danger)]" role="alert">
            {submitError}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || (kind === 'dm' ? !foundPerson : !title.trim())}
          className="w-full h-10 rounded-[10px] bg-[var(--accent)] text-white text-[14px] font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Creating…' : kind === 'group' ? 'Create group' : 'Start direct chat'}
        </button>
      </form>
    </MinimalSheet>
  );
};
