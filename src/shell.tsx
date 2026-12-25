import React, { useEffect, useState } from 'react';
import type { NavTab, ThemeMode, UserProfile } from './types';
import { NavRail } from './components/NavRail';

const DESKTOP_BREAKPOINT_PX = 768;

export function useIsDesktopViewport(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= DESKTOP_BREAKPOINT_PX
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia(`(min-width: ${DESKTOP_BREAKPOINT_PX}px)`);
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return isDesktop;
}

interface HaiShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  totalUnread: number;
  pendingApprovals: number;
  suppressBadges?: boolean;
  profile: UserProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  hideMobileBar: boolean;
  offline?: boolean;
  children: React.ReactNode;
  overlays?: React.ReactNode;
}

/**
 * Responsive HAI product shell without prototype device frames or fake status bars.
 * Mounts the phone navigation below 768 px and the three-pane workspace at 768 px and above.
 */
export const HaiShell: React.FC<HaiShellProps> = ({
  activeTab,
  onSelectTab,
  totalUnread,
  pendingApprovals,
  suppressBadges = false,
  profile,
  theme,
  onToggleTheme,
  hideMobileBar,
  offline = false,
  children,
  overlays,
}) => {
  const isDesktop = useIsDesktopViewport();

  return (
    <div
      data-layout={isDesktop ? 'desktop' : 'phone'}
      className="h-[100dvh] w-screen flex bg-[var(--bg)] text-[var(--fg)] overflow-hidden pb-[env(safe-area-inset-bottom)]"
    >
      <NavRail
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        totalUnread={totalUnread}
        pendingApprovals={pendingApprovals}
        suppressBadges={suppressBadges}
        profile={profile}
        theme={theme}
        onToggleTheme={onToggleTheme}
        hideMobileBar={!isDesktop && hideMobileBar}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
        {offline && (
          <div
            role="status"
            aria-live="polite"
            className="px-4 py-1.5 bg-[var(--warn-soft)] text-[var(--warn)] text-[12.5px] font-medium border-b border-[var(--line)] shrink-0"
          >
            You are offline — showing cached state until connection returns.
          </div>
        )}
        <div className="flex-1 flex min-w-0 h-full overflow-hidden relative">{children}</div>
      </div>

      {overlays}
    </div>
  );
};
