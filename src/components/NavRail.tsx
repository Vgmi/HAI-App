import React from 'react';
import { FolderKanban, MessageSquare, Moon, Settings, Sun } from 'lucide-react';
import type { NavTab, UserProfile } from '../types/hai';
import { Avatar } from './Avatar';

interface NavRailProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  totalUnread: number;
  pendingApprovals: number;
  suppressBadges?: boolean;
  profile: UserProfile;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  hideMobileBar?: boolean;
}

function AiGlyph({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center w-[22px] h-[20px] rounded-[5px] text-[10px] font-bold tracking-tight border-[1.7px] transition-colors ${
        active
          ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
          : 'border-current text-current'
      }`}
    >
      AI
    </span>
  );
}

export const NavRail: React.FC<NavRailProps> = ({
  activeTab,
  onSelectTab,
  totalUnread,
  pendingApprovals,
  suppressBadges = false,
  profile,
  theme,
  onToggleTheme,
  hideMobileBar = false,
}) => {
  const effectiveUnread = suppressBadges ? 0 : totalUnread;
  const effectiveApprovals = suppressBadges ? 0 : pendingApprovals;

  const items: Array<{
    id: NavTab;
    label: string;
    ariaLabel: string;
    badge?: number;
    badgeTone?: 'accent' | 'danger';
  }> = [
    {
      id: 'chats',
      label: 'Chats',
      ariaLabel: effectiveUnread > 0 ? `Chats, ${effectiveUnread} unread` : 'Chats',
      badge: effectiveUnread > 0 ? effectiveUnread : undefined,
      badgeTone: 'accent',
    },
    { id: 'projects', label: 'Projects', ariaLabel: 'Projects' },
    {
      id: 'ais',
      label: 'AIs',
      ariaLabel: effectiveApprovals > 0 ? `AIs, ${effectiveApprovals} waiting` : 'AIs',
      badge: effectiveApprovals > 0 ? effectiveApprovals : undefined,
      badgeTone: 'danger',
    },
    { id: 'settings', label: 'Settings', ariaLabel: 'Settings' },
  ];

  const renderIcon = (id: NavTab, active: boolean) => {
    switch (id) {
      case 'chats':
        return <MessageSquare className="w-[21px] h-[21px]" strokeWidth={active ? 2.1 : 1.8} />;
      case 'projects':
        return <FolderKanban className="w-[21px] h-[21px]" strokeWidth={active ? 2.1 : 1.8} />;
      case 'ais':
        return <AiGlyph active={active} />;
      case 'settings':
        return <Settings className="w-[21px] h-[21px]" strokeWidth={active ? 2.1 : 1.8} />;
    }
  };

  return (
    <>
      {/* Desktop & Tablet Left Rail */}
      <aside
        aria-label="Primary navigation"
        className="hidden md:flex flex-col items-center justify-between w-[68px] shrink-0 bg-[var(--rail)] border-r border-[var(--line)] py-3 select-none z-20"
      >
        <div className="flex flex-col items-center gap-1.5 w-full px-1.5">
          {/* HAI Mark */}
          <button
            type="button"
            onClick={() => onSelectTab('chats')}
            aria-label="HAI Home"
            className="w-10 h-10 mb-2 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[13px] font-bold tracking-tight flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
          >
            HAI
          </button>

          {items.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-label={item.ariaLabel}
                aria-current={active ? 'page' : undefined}
                className={`relative w-full py-2 px-1 rounded-[10px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)]'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  {renderIcon(item.id, active)}
                  {item.badge !== undefined && (
                    <span
                      aria-hidden="true"
                      className={`absolute -top-1.5 -right-2.5 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-semibold text-white flex items-center justify-center tabular-nums leading-none ${
                        item.badgeTone === 'danger' ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-medium leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-9 h-9 rounded-[10px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] hover:text-[var(--fg)] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-[18px] h-[18px]" strokeWidth={1.9} />
            ) : (
              <Moon className="w-[18px] h-[18px]" strokeWidth={1.9} />
            )}
          </button>

          {/* Bottom user avatar */}
          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            aria-label={`Open profile for ${profile.name}`}
            className="rounded-full p-0.5 hover:ring-2 hover:ring-[var(--line)] transition-all cursor-pointer"
          >
            <Avatar name={profile.name} src={profile.avatarUrl} size="sm" />
          </button>
        </div>
      </aside>

      {/* Mobile Fixed Bottom Tab Bar */}
      {!hideMobileBar && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[62px] bg-[var(--bg)]/95 backdrop-blur-md border-t border-[var(--line)] grid grid-cols-4 items-center px-2 select-none"
        >
          {items.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-label={item.ariaLabel}
                aria-current={active ? 'page' : undefined}
                className={`relative min-h-[46px] flex flex-col items-center justify-center gap-1 rounded-[10px] transition-colors cursor-pointer ${
                  active ? 'text-[var(--accent)]' : 'text-[var(--fg2)]'
                }`}
              >
                <div className="relative flex items-center justify-center">
                  {renderIcon(item.id, active)}
                  {item.badge !== undefined && (
                    <span
                      aria-hidden="true"
                      className={`absolute -top-1.5 -right-3 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-semibold text-white flex items-center justify-center tabular-nums leading-none ${
                        item.badgeTone === 'danger' ? 'bg-[var(--danger)]' : 'bg-[var(--accent)]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-medium leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
};
