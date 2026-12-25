import React from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  Clock,
  MoreVertical,
  Pin,
  Plus,
  Search,
  Star,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import type { ChatFilter, ChatThread } from '../types/hai';
import { AiTag, Avatar } from './Avatar';

interface ChatListPaneProps {
  chats: ChatThread[];
  selectedChatId: string | null;
  activeFilter: ChatFilter;
  searchQuery: string;
  unreadChatsCount: number;
  attentionCount: number;
  pendingApprovalsCount: number;
  suppressBadges?: boolean;
  archivedCount?: number;
  viewingArchived?: boolean;
  selectMode?: boolean;
  selectedIds?: string[];
  onSelectChat: (chatId: string) => void;
  onChangeFilter: (filter: ChatFilter) => void;
  onChangeSearch: (q: string) => void;
  onOpenApprovals: () => void;
  onOpenNewChat: () => void;
  onOpenMenu?: () => void;
  onToggleArchivedView?: (open: boolean) => void;
  onToggleSelectId?: (chatId: string) => void;
  onExitSelectMode?: () => void;
  onBulkUpdatePrefs?: (patch: {
    pinned?: boolean;
    favourite?: boolean;
    muted?: boolean;
    archived?: boolean;
  }) => void;
  isSignedIn?: boolean;
  authBusy?: boolean;
  onSignInGoogle?: () => void;
}

export const ChatListPane: React.FC<ChatListPaneProps> = ({
  chats,
  selectedChatId,
  activeFilter,
  searchQuery,
  unreadChatsCount,
  attentionCount,
  pendingApprovalsCount,
  suppressBadges = false,
  archivedCount = 0,
  viewingArchived = false,
  selectMode = false,
  selectedIds = [],
  onSelectChat,
  onChangeFilter,
  onChangeSearch,
  onOpenApprovals,
  onOpenNewChat,
  onOpenMenu,
  onToggleArchivedView,
  onToggleSelectId,
  onExitSelectMode,
  onBulkUpdatePrefs,
  isSignedIn = false,
  authBusy = false,
  onSignInGoogle,
}) => {
  const filters: Array<{ id: ChatFilter; label: string; count?: number }> = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread', count: unreadChatsCount > 0 ? unreadChatsCount : undefined },
    { id: 'ai', label: 'AI' },
    { id: 'favourites', label: 'Favourites' },
    { id: 'groups', label: 'Groups' },
    {
      id: 'attention',
      label: 'Needs attention',
      count: attentionCount > 0 ? attentionCount : undefined,
    },
  ];

  return (
    <section
      aria-label="Chats list"
      className="flex flex-col h-full w-full md:w-[330px] lg:w-[356px] shrink-0 bg-[var(--bg)] md:border-r border-[var(--line)] overflow-hidden"
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between px-4 pt-3.5 pb-2 shrink-0">
        {viewingArchived && onToggleArchivedView ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleArchivedView(false)}
              aria-label="Back to chats"
              className="w-8 h-8 -ml-1 rounded-[8px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[19px] font-bold tracking-tight text-[var(--fg)] leading-none">
              Archived chats
            </h1>
          </div>
        ) : (
          <h1 className="text-[22px] font-bold tracking-tight text-[var(--fg)] leading-none">
            HAI
          </h1>
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenApprovals}
            aria-label={`Approvals inbox, ${pendingApprovalsCount} waiting`}
            className="relative w-10 h-10 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer"
          >
            <Bell className="w-[20px] h-[20px]" strokeWidth={1.8} />
            {!suppressBadges && pendingApprovalsCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums leading-none">
                {pendingApprovalsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenNewChat}
            aria-label="New chat or group"
            className="w-10 h-10 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer"
          >
            <Plus className="w-[21px] h-[21px]" strokeWidth={1.9} />
          </button>

          {onOpenMenu && (
            <button
              type="button"
              onClick={onOpenMenu}
              aria-label="Chats menu"
              className="w-10 h-10 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer"
            >
              <MoreVertical className="w-[19px] h-[19px]" strokeWidth={1.9} />
            </button>
          )}
        </div>
      </header>

      {/* Select Chats bulk action bar */}
      {selectMode && onExitSelectMode && onBulkUpdatePrefs && (
        <div
          role="region"
          aria-label="Select chats actions"
          className="px-4 py-2 border-b border-[var(--line)] bg-[var(--surface)] flex items-center justify-between gap-2 shrink-0"
        >
          <span className="text-[12.5px] font-semibold text-[var(--fg)] tabular-nums">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => onBulkUpdatePrefs({ pinned: true })}
              title="Pin selected"
              aria-label="Pin selected"
              className="h-7 px-2 rounded-[7px] text-[12px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => onBulkUpdatePrefs({ favourite: true })}
              title="Favourite selected"
              aria-label="Favourite selected"
              className="h-7 px-2 rounded-[7px] text-[12px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <Star className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => onBulkUpdatePrefs({ muted: true })}
              title="Mute selected"
              aria-label="Mute selected"
              className="h-7 px-2 rounded-[7px] text-[12px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <VolumeX className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => onBulkUpdatePrefs({ archived: !viewingArchived })}
              title={viewingArchived ? 'Unarchive selected' : 'Archive selected'}
              aria-label={viewingArchived ? 'Unarchive selected' : 'Archive selected'}
              className="h-7 px-2 rounded-[7px] text-[12px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <Archive className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onExitSelectMode}
              className="h-7 px-2.5 rounded-[7px] text-[12px] font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Search bar */}
      <div className="px-4 pb-2.5 shrink-0">
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 text-[var(--fg3)] absolute left-3 pointer-events-none"
            strokeWidth={1.9}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="Search loaded chats, people, AIs"
            aria-label="Search loaded chats, people, AIs on this device"
            className="w-full h-9 pl-9 pr-8 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 transition-shadow"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              aria-label="Clear search"
              className="absolute right-2 w-6 h-6 rounded-full flex items-center justify-center text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {searchQuery.trim().length > 0 && (
          <p className="text-[11px] text-[var(--fg3)] mt-1.5 px-0.5">
            Searching chats, people and AIs already loaded on this device. Use New chat for exact @username lookup.
          </p>
        )}
      </div>

      {/* Filter Strip (Telegram-like horizontal underline tabs) */}
      {!viewingArchived && (
        <div
          role="tablist"
          aria-label="Filter chats"
          className="flex items-center gap-3.5 px-4 border-b border-[var(--line)] overflow-x-auto no-scrollbar shrink-0"
        >
          {filters.map((f) => {
            const active = activeFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeFilter(f.id)}
                className={`relative py-2.5 text-[13px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active ? 'text-[var(--accent)]' : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                }`}
              >
                <span>{f.label}</span>
                {f.count !== undefined && (
                  <span
                    className={`text-[11px] font-semibold px-1.5 py-[1px] rounded-full tabular-nums ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'bg-[var(--fill)] text-[var(--fg2)]'
                    }`}
                  >
                    {f.count}
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Archived chats shortcut row when archived chats exist */}
      {!viewingArchived && archivedCount > 0 && onToggleArchivedView && (
        <button
          type="button"
          onClick={() => onToggleArchivedView(true)}
          className="w-full px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between text-[13px] text-[var(--fg2)] hover:bg-[var(--fill)]/60 transition-colors cursor-pointer shrink-0"
        >
          <span className="inline-flex items-center gap-2 font-medium text-[var(--fg)]">
            <Archive className="w-4 h-4 text-[var(--fg2)]" />
            <span>Archived chats</span>
          </span>
          <span className="text-[12px] font-semibold tabular-nums text-[var(--fg2)]">
            {archivedCount}
          </span>
        </button>
      )}

      {/* Chat Rows */}
      <div className="flex-1 overflow-y-auto hai-scroll pb-20 md:pb-3">
        {chats.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-[15px] font-medium text-[var(--fg)]">
              {viewingArchived ? 'No archived chats' : 'No matching chats'}
            </p>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              {viewingArchived
                ? 'Chats you archive from Overview or Select chats appear here.'
                : 'Try another search term or switch back to All chats.'}
            </p>
            {!viewingArchived && activeFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  onChangeFilter('all');
                  onChangeSearch('');
                }}
                className="mt-3 px-3.5 py-1.5 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] hover:opacity-85 cursor-pointer"
              >
                Show all chats
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-[var(--line)]/50">
            {chats.map((chat) => {
              const selected = selectedChatId === chat.id;
              const isChecked = selectedIds.includes(chat.id);
              return (
                <li key={chat.id}>
                  <button
                    type="button"
                    onClick={() =>
                      selectMode && onToggleSelectId
                        ? onToggleSelectId(chat.id)
                        : onSelectChat(chat.id)
                    }
                    aria-current={!selectMode && selected ? 'true' : undefined}
                    className={`w-full h-[72px] px-4 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      selectMode && isChecked
                        ? 'bg-[var(--accent-soft)]'
                        : !selectMode && selected
                          ? 'bg-[var(--accent-soft)]'
                          : 'hover:bg-[var(--fill)]/70'
                    }`}
                  >
                    {selectMode && (
                      <span
                        className={`w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 ${
                          isChecked
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                            : 'border-[var(--fg3)] bg-[var(--bg)]'
                        }`}
                      >
                        {isChecked && <Check className="w-3.5 h-3.5" strokeWidth={2.6} />}
                      </span>
                    )}

                    <Avatar
                      name={chat.name}
                      src={chat.avatarUrl}
                      mediaId={chat.avatarMediaId}
                      mediaChatId={chat.id}
                      initials={chat.initials}
                      isAi={chat.kind === 'ai'}
                      pattern={chat.aiPattern}
                      limitRing={chat.limitRing}
                      size="lg"
                    />

                    <div className="flex-1 min-w-0">
                      {/* Top line: Title + Time */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {chat.kind === 'group' && (
                            <Users
                              className="w-3.5 h-3.5 text-[var(--fg2)] shrink-0"
                              strokeWidth={2}
                            />
                          )}
                          <span className="text-[15px] font-semibold text-[var(--fg)] truncate">
                            {chat.name}
                          </span>
                          {chat.muted && (
                            <VolumeX
                              className="w-3.5 h-3.5 text-[var(--fg3)] shrink-0"
                              strokeWidth={1.9}
                            />
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {chat.seen && (
                            <CheckCheck className="w-3.5 h-3.5 text-[var(--accent)]" strokeWidth={2} />
                          )}
                          <span
                            className={`text-[11.5px] tabular-nums ${
                              chat.unread > 0
                                ? 'text-[var(--accent)] font-medium'
                                : 'text-[var(--fg2)]'
                            }`}
                          >
                            {chat.time}
                          </span>
                        </div>
                      </div>

                      {/* Bottom line: Preview + Badge/Pin */}
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <div className="flex items-center gap-1.5 min-w-0 text-[13.5px] leading-snug">
                          {chat.previewTone === 'warn' && (
                            <Clock className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" strokeWidth={2} />
                          )}
                          {chat.previewTone === 'danger' && (
                            <AlertCircle
                              className="w-3.5 h-3.5 text-[var(--danger)] shrink-0"
                              strokeWidth={2}
                            />
                          )}

                          {chat.previewPrefix && (
                            <span
                              className={`inline-flex items-center gap-1 shrink-0 font-medium ${
                                chat.previewTone === 'approval'
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--fg)]'
                              }`}
                            >
                              <span>{chat.previewPrefix}</span>
                              {chat.previewPrefixAi && <AiTag size="xs" />}
                              <span>{chat.previewTone === 'approval' ? '·' : ':'}</span>
                            </span>
                          )}

                          <span
                            className={`truncate ${
                              chat.previewTone === 'typing'
                                ? 'text-[var(--accent)] font-medium'
                                : chat.previewTone === 'warn'
                                  ? 'text-[var(--warn)] font-medium'
                                  : chat.previewTone === 'danger'
                                    ? 'text-[var(--danger)] font-medium'
                                    : 'text-[var(--fg2)]'
                            }`}
                          >
                            {chat.preview}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {chat.pinned && chat.unread === 0 && (
                            <Pin className="w-3.5 h-3.5 text-[var(--fg3)] rotate-45" strokeWidth={1.9} />
                          )}
                          {chat.unread > 0 && (
                            <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[var(--accent)] text-white text-[11px] font-semibold flex items-center justify-center tabular-nums leading-none">
                              {chat.unreadLabel || chat.unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="px-4 py-5 text-center space-y-2.5">
          {!isSignedIn && onSignInGoogle && (
            <button
              type="button"
              disabled={authBusy}
              onClick={onSignInGoogle}
              className="w-full h-9 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Signing in…' : 'Sign in with Google'}
            </button>
          )}
          <p className="text-[12px] text-[var(--fg3)]">
            Phone numbers are never shown in HAI
          </p>
        </div>
      </div>
    </section>
  );
};

