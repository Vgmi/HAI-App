import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Download,
  Eye,
  EyeOff,
  Lock,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../types';
import { AiTag, Avatar } from './Avatar';
import editorialFlatImg from '../assets/images/hai_editorial_flat_1795146894111.jpg';
import studioDeskImg from '../assets/images/hai_studio_desk_1795146895159.jpg';
import avatarMaya from '../assets/images/avatar_maya_1795096610412.jpg';
import avatarDaniel from '../assets/images/avatar_daniel_1795096613330.jpg';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface LandingPageProps {
  theme: ThemeMode;
  authBusy: boolean;
  authError: string | null;
  onSignInGoogle: () => void;
  onToggleTheme: () => void;
}

type BlockPreviewTab = 'vote' | 'tasks' | 'hidden' | 'fight';
type DownloadPlatform = 'web' | 'macos' | 'windows' | 'mobile';

const PLATFORM_INFO: Record<
  DownloadPlatform,
  {
    name: string;
    availability: string;
    requirements: string;
    packageSummary: string;
    steps: string[];
  }
> = {
  web: {
    name: 'Web App (Instant)',
    availability: 'Available now · Chrome, Safari, Firefox, Edge',
    requirements: 'Works on any desktop or mobile browser with Google Sign-In',
    packageSummary: 'Install directly as a standalone desktop or home-screen app — zero store wait.',
    steps: [
      'Sign in with Google to open your encrypted Firebase workspace.',
      'Use your browser menu to install HAI as a dedicated window on macOS, Windows, or mobile.',
      'Every thread, vote, project task, and AI limit stays synced in real time.',
    ],
  },
  macos: {
    name: 'macOS Desktop',
    availability: 'Universal Web App available now · Native Apple Silicon build in beta',
    requirements: 'macOS 13 Ventura or later · Apple Silicon (M1–M4) & Intel',
    packageSummary: 'Install the lightweight HAI window today via Safari ("Add to Dock") or Chrome ("Install HAI").',
    steps: [
      'Open HAI in Safari (macOS Sonoma+) and choose File → Add to Dock.',
      'Or open in Chrome / Arc and click the Install icon in the address bar.',
      'Leave your email below to receive the signed .dmg installer as soon as the beta opens.',
    ],
  },
  windows: {
    name: 'Windows Desktop',
    availability: 'Installable Desktop App available now · Native MSIX build in beta',
    requirements: 'Windows 10 (21H2+) or Windows 11 · x64 & ARM64',
    packageSummary: 'Pin HAI directly to your Windows taskbar with native window controls and dark theme support.',
    steps: [
      'Open HAI in Microsoft Edge or Chrome.',
      'Choose Apps → Install this site as an app to pin HAI to Start and Taskbar.',
      'Leave your email below for early access to the signed Windows installer.',
    ],
  },
  mobile: {
    name: 'iOS & Android',
    availability: 'Full-screen Mobile Web App available now · TestFlight & Play beta next',
    requirements: 'iOS 16+ (Safari) or Android 11+ (Chrome)',
    packageSummary: 'Purpose-built full-screen touch layout with bottom tab navigation and slide-up sheets.',
    steps: [
      'On iPhone: open HAI in Safari, tap Share, then select Add to Home Screen.',
      'On Android: open HAI in Chrome, tap the menu, then select Install app.',
      'Sign in with Google once to sync your chats, projects, and AI controls.',
    ],
  },
};

export const LandingPage: React.FC<LandingPageProps> = React.memo(({
  theme,
  authBusy,
  authError,
  onSignInGoogle,
  onToggleTheme,
}) => {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Interactive Hero Specimen state (client-only sample demonstrating HAI mechanics)
  const [heroTab, setHeroTab] = useState<'chat' | 'projects' | 'fight'>('chat');
  const [heroVote, setHeroVote] = useState<'sun' | 'mon'>('sun');
  const [heroHiddenRevealed, setHeroHiddenRevealed] = useState(false);
  const [heroTasks, setHeroTasks] = useState([
    { id: 'ht1', title: 'Book Sunday 14:00 move-out cleaners', done: true },
    { id: 'ht2', title: 'Photograph electric & gas meters', done: false },
    { id: 'ht3', title: 'Confirm deposit return IBAN', done: false },
  ]);
  const [heroFightPick, setHeroFightPick] = useState<'A' | 'B' | null>(null);

  // Interactive How It Works cards state
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [consentChoice, setConsentChoice] = useState<'pending' | 'allowed' | 'declined'>('pending');
  const [orbitLimitRaised, setOrbitLimitRaised] = useState(false);

  // Interactive Blocks Showcase state
  const [blockTab, setBlockTab] = useState<BlockPreviewTab>('vote');
  const [blockVote, setBlockVote] = useState<'equal' | 'prorate'>('equal');
  const [sampleTasks, setSampleTasks] = useState([
    { id: 't1', title: 'Confirm Sunday key handover with landlord', done: true },
    { id: 't2', title: 'Photograph electricity and gas meters', done: true },
    { id: 't3', title: 'Patch nail holes in the hallway', done: false },
    { id: 't4', title: 'Cancel shared fiber contract', done: false },
  ]);
  const [sampleHiddenOpen, setSampleHiddenOpen] = useState(false);
  const [sampleFightVote, setSampleFightVote] = useState<'A' | 'B' | null>(null);

  // Download section state
  const [platform, setPlatform] = useState<DownloadPlatform>('web');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installNote, setInstallNote] = useState<string | null>(null);
  const [notifyEmail, setNotifyEmail] = useState('');
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [notifySuccess, setNotifySuccess] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [deskImgFailed, setDeskImgFailed] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setInstallNote(
        choice.outcome === 'accepted'
          ? 'HAI has been added to your device.'
          : 'Install dismissed. You can install HAI anytime from your browser menu.'
      );
      setDeferredPrompt(null);
      return;
    }
    setInstallNote(
      platform === 'mobile'
        ? 'Tap Share → Add to Home Screen (iOS) or Menu → Install app (Android) to install HAI.'
        : 'Use your browser address bar or menu (“Install HAI” / “Add to Dock”) to install the desktop app.'
    );
  };

  const handleDownloadGuide = () => {
    const info = PLATFORM_INFO[platform];
    const content = [
      `HAI — ${info.name}`,
      '========================================',
      `Availability: ${info.availability}`,
      `Requirements: ${info.requirements}`,
      '',
      'Install & Sign-In Steps:',
      ...info.steps.map((s, idx) => `${idx + 1}. ${s}`),
      '',
      'Privacy Rules:',
      '- Phone numbers are never collected or displayed in HAI.',
      '- Every AI member speaks under its owner’s name with an AI tag.',
      '- Hidden text is sealed server-side with AES-256-GCM and never sent to AI models.',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `HAI-${platform}-install-guide.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setInstallNote(`Downloaded HAI-${platform}-install-guide.txt`);
  };

  const handleNotifySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = notifyEmail.trim();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(trimmed)) {
      setNotifyError('Enter a valid email address so we know where to send the beta link.');
      setNotifySuccess(null);
      return;
    }
    setNotifyError(null);
    setNotifySuccess(`Release notes and ${PLATFORM_INFO[platform].name} beta link queued for ${trimmed}.`);
    setNotifyEmail('');
  };

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    const container = scrollRef.current;
    if (!container) return;
    if (sectionId === 'top') {
      container.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) {
      const containerTop = container.getBoundingClientRect().top;
      const targetTop = target.getBoundingClientRect().top;
      const offset = container.scrollTop + (targetTop - containerTop) - 64;
      container.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
    }
  };

  const activePlatform = PLATFORM_INFO[platform];
  const sunVotes = heroVote === 'sun' ? 3 : 2;
  const monVotes = heroVote === 'mon' ? 2 : 1;
  const totalHeroVotes = sunVotes + monVotes;

  const equalVotes = blockVote === 'equal' ? 3 : 2;
  const prorateVotes = blockVote === 'prorate' ? 2 : 1;
  const totalBlockVotes = equalVotes + prorateVotes;

  return (
    <div
      id="top"
      ref={scrollRef}
      data-landing-scroll="true"
      className="h-[100dvh] w-full overflow-y-auto overflow-x-hidden hai-scroll bg-[var(--bg)] text-[var(--fg)] selection:bg-[var(--accent-soft)]"
    >
      {/* Strict 3-Zone Top Bar Contract: [Brand] — [4 Nav Links] — [1 Primary CTA] */}
      <header className="sticky top-0 z-40 h-16 bg-[var(--bg)]/96 border-b border-[var(--line)]">
        <div className="max-w-[1200px] mx-auto h-full px-5 md:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single clean wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('top');
            }}
            className="text-[20px] font-bold tracking-tight text-[var(--fg)] whitespace-nowrap shrink-0"
          >
            HAI
          </a>

          {/* Zone 2: 4 concise single-line text links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-8 text-[14px] font-medium text-[var(--fg2)]"
          >
            {[
              { id: 'how-it-works', label: 'How it works' },
              { id: 'blocks', label: 'Blocks' },
              { id: 'principles', label: 'Principles' },
              { id: 'download', label: 'Download' },
            ].map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(link.id);
                }}
                className="hover:text-[var(--fg)] transition-colors whitespace-nowrap shrink-0"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action (+ mobile menu button on narrow screens) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={authBusy}
              onClick={onSignInGoogle}
              className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-92 transition-opacity whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Signing in…' : 'Sign in with Google'}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden w-10 h-10 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden bg-[var(--bg)] border-b border-[var(--line)] px-5 py-3 flex flex-col gap-1"
          >
            {[
              { id: 'how-it-works', label: 'How it works' },
              { id: 'blocks', label: 'Blocks' },
              { id: 'principles', label: 'Principles' },
              { id: 'download', label: 'Download' },
            ].map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(item.id);
                }}
                className="py-2.5 text-[15px] font-medium text-[var(--fg)] border-b border-[var(--line)]/50 last:border-b-0"
              >
                {item.label}
              </a>
            ))}
          </nav>
        )}
      </header>

      <main>
        {/* SECTION 1: HERO — Asymmetric 2-Column Editorial Split */}
        <section className="max-w-[1200px] mx-auto px-5 md:px-8 pt-12 pb-16 md:pt-20 md:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Copy Column */}
            <div className="lg:col-span-6 space-y-6">
              <p className="text-[13px] font-medium text-[var(--fg2)]">
                Group messaging · People and AIs · No phone numbers
              </p>

              <h1
                className="font-bold tracking-tight text-[var(--fg)] leading-[1.08]"
                style={{
                  fontSize: 'clamp(2.25rem, 4.1vw, 3.65rem)',
                  textWrap: 'balance',
                }}
              >
                Group chat where people and AIs sit at the same table.
              </h1>

              <p className="text-[16px] md:text-[17px] leading-[1.6] text-[var(--fg2)] max-w-[54ch]">
                Invite your own AI into any shared conversation under your name, with a clear AI
                tag. Everyone in the room consents before a model joins, hidden notes stay
                unreadable to AIs, and daily usage limits remain visible only to you.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={onSignInGoogle}
                  className="h-11 px-5 rounded-[10px] bg-[var(--accent)] text-white text-[14.5px] font-semibold hover:opacity-92 transition-opacity inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  <span>{authBusy ? 'Opening Google sign-in…' : 'Sign in with Google'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <a
                  href="#download"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('download');
                  }}
                  className="h-11 px-5 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] text-[14.5px] font-medium hover:bg-[var(--fill)] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Download className="w-4 h-4 text-[var(--fg2)]" />
                  <span>Download HAI</span>
                </a>
              </div>

              {authError && (
                <p
                  role="alert"
                  className="text-[13.5px] text-[var(--danger)] bg-[var(--danger-soft)] rounded-[10px] px-3.5 py-2.5 max-w-md"
                >
                  {authError}
                </p>
              )}

              <p className="text-[13px] text-[var(--fg3)] pt-1">
                Sign in required to access your chats · Syncs across web, desktop, and mobile
              </p>
            </div>

            {/* Right Interactive Product Specimen */}
            <div className="lg:col-span-6">
              <div className="rounded-[18px] border border-[var(--line)] bg-[var(--chat)] overflow-hidden shadow-[0_12px_36px_rgba(0,0,0,0.06)]">
                {/* Specimen Header with Interactive Mode Tabs */}
                <div className="px-4 py-3 bg-[var(--bg)] border-b border-[var(--line)] flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14.5px] font-semibold text-[var(--fg)] leading-tight">
                      Flat 4B
                    </p>
                    <p className="text-[12px] text-[var(--fg2)]">
                      4 members, 2 AIs · Interactive preview
                    </p>
                  </div>
                  <div
                    role="tablist"
                    aria-label="Preview room views"
                    className="inline-flex items-center gap-1 p-0.5 rounded-[8px] bg-[var(--fill)] text-[12px]"
                  >
                    {[
                      { id: 'chat' as const, label: 'Chat' },
                      { id: 'projects' as const, label: 'Projects' },
                      { id: 'fight' as const, label: 'Fight' },
                    ].map((t) => {
                      const active = heroTab === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setHeroTab(t.id)}
                          className={`px-2.5 py-1 rounded-[6px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                              : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Specimen Body */}
                {heroTab === 'chat' && (
                  <div className="p-4 space-y-3">
                    {/* Human message */}
                    <div className="flex items-end gap-2.5">
                      <Avatar name="Maya Chen" src={avatarMaya} size="sm" />
                      <div className="rounded-[16px] rounded-bl-[4px] bg-[var(--bubble-in)] border border-[var(--line)]/60 px-3.5 py-2.5 max-w-[85%]">
                        <p className="text-[12px] font-semibold text-[var(--fg)] mb-0.5">Maya Chen</p>
                        <p className="text-[14px] text-[var(--fg)] leading-snug">
                          @Atlas should we book the move-out cleaners for Sunday or Monday morning?
                        </p>
                      </div>
                    </div>

                    {/* AI message with explicit Owner · AI · Name attribution */}
                    <div className="flex items-end gap-2.5">
                      <Avatar name="Atlas" isAi pattern="atlas" size="sm" />
                      <div className="rounded-[16px] rounded-bl-[4px] bg-[var(--bubble-in)] border border-[var(--line)]/60 px-3.5 py-2.5 max-w-[88%]">
                        <div className="flex items-center gap-1.5 text-[12px] mb-1">
                          <span className="font-semibold text-[var(--fg)]">Lena Hartmann</span>
                          <AiTag size="xs" />
                          <span className="text-[var(--fg2)]">Atlas</span>
                        </div>
                        <p className="text-[14px] text-[var(--fg)] leading-snug mb-2.5">
                          Sunday afternoon leaves a full buffer before Tuesday’s 10:00 handover. Want
                          the flat to vote?
                        </p>

                        {/* Mini interactive vote inside hero specimen */}
                        <div className="space-y-1.5">
                          {[
                            { id: 'sun' as const, label: 'Sunday 14:00 (buffer day)', votes: sunVotes },
                            { id: 'mon' as const, label: 'Monday 09:00 (tight turn)', votes: monVotes },
                          ].map((opt) => {
                            const selected = heroVote === opt.id;
                            const pct = Math.round((opt.votes / totalHeroVotes) * 100);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setHeroVote(opt.id)}
                                aria-pressed={selected}
                                className={`relative w-full text-left rounded-[9px] border px-3 py-2 overflow-hidden transition-colors cursor-pointer ${
                                  selected
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                                    : 'border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)]/60'
                                }`}
                              >
                                <div
                                  className={`absolute inset-y-0 left-0 transition-all duration-200 ${
                                    selected ? 'bg-[var(--accent)]/15' : 'bg-[var(--fill)]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                                <div className="relative flex items-center justify-between gap-2 text-[13px]">
                                  <span className="font-medium text-[var(--fg)]">{opt.label}</span>
                                  <span className="text-[12px] font-semibold text-[var(--fg2)] tabular-nums">
                                    {pct}%
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Hidden text interactive demo */}
                    <div className="flex items-end gap-2.5">
                      <Avatar name="Daniel Okafor" src={avatarDaniel} size="sm" />
                      <div className="rounded-[16px] rounded-bl-[4px] bg-[var(--bubble-in)] border border-[var(--line)]/60 px-3.5 py-2.5 flex-1 max-w-[85%]">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg2)] mb-1.5">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Daniel · Hidden text · Cellar door code</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setHeroHiddenRevealed((v) => !v)}
                          aria-expanded={heroHiddenRevealed}
                          className="w-full rounded-[9px] border border-[var(--line)] bg-[var(--fill)]/80 hover:bg-[var(--fill)] px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                        >
                          <span
                            className={`font-mono-num text-[13px] text-[var(--fg)] transition-all ${
                              heroHiddenRevealed ? 'blur-0' : 'blur-[5px] select-none'
                            }`}
                          >
                            4819# · Basement B2
                          </span>
                          <span className="text-[var(--fg2)]" aria-hidden="true">
                            {heroHiddenRevealed ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </span>
                        </button>
                        <p className="text-[11.5px] text-[var(--fg2)] mt-1">
                          {heroHiddenRevealed ? 'Tap to hide' : 'Tap to reveal'} · Never sent to AIs
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {heroTab === 'projects' && (
                  <div className="p-4 space-y-3">
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
                      <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
                        <div>
                          <p className="text-[14px] font-semibold text-[var(--fg)]">Move-out Handover</p>
                          <p className="text-[12px] text-[var(--fg2)]">Synced with Flat 4B chat</p>
                        </div>
                        <span className="text-[12px] font-medium text-[var(--fg2)] tabular-nums">
                          {heroTasks.filter((t) => t.done).length}/{heroTasks.length} done
                        </span>
                      </div>
                      <ul className="divide-y divide-[var(--line)]/60">
                        {heroTasks.map((task) => (
                          <li key={task.id}>
                            <button
                              type="button"
                              onClick={() =>
                                setHeroTasks((prev) =>
                                  prev.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t))
                                )
                              }
                              aria-pressed={task.done}
                              className="w-full px-4 py-2.5 flex items-center gap-2.5 text-left hover:bg-[var(--fill)]/60 transition-colors cursor-pointer"
                            >
                              <span
                                className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 ${
                                  task.done
                                    ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                                    : 'border-[var(--fg3)]'
                                }`}
                              >
                                {task.done && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                              </span>
                              <span
                                className={`text-[13.5px] ${
                                  task.done ? 'line-through text-[var(--fg2)]' : 'text-[var(--fg)]'
                                }`}
                              >
                                {task.title}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <p className="text-[12px] text-[var(--fg2)] px-1">
                      Ticking a task in chat updates the linked project in one transaction.
                    </p>
                  </div>
                )}

                {heroTab === 'fight' && (
                  <div className="p-4 space-y-3">
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3">
                      <p className="text-[12px] text-[var(--fg2)]">AI Fight · Structured comparison</p>
                      <p className="text-[14.5px] font-semibold text-[var(--fg)]">
                        Hire move-out cleaners (€220) or DIY on Sunday?
                      </p>
                      <div className="grid grid-cols-2 gap-2.5">
                        {[
                          {
                            id: 'A' as const,
                            ai: 'Atlas',
                            summary: '€55 each guarantees landlord inspection sign-off.',
                          },
                          {
                            id: 'B' as const,
                            ai: 'Ledger',
                            summary: '4 roommates × 2.5 hrs saves €220 with supplies on hand.',
                          },
                        ].map((side) => {
                          const picked = heroFightPick === side.id;
                          return (
                            <button
                              key={side.id}
                              type="button"
                              onClick={() => setHeroFightPick(side.id)}
                              aria-pressed={picked}
                              className={`p-3 rounded-[10px] border text-left space-y-1 transition-colors cursor-pointer ${
                                picked
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                                  : 'border-[var(--line)] hover:bg-[var(--fill)]/60'
                              }`}
                            >
                              <div className="flex items-center gap-1 text-[12px]">
                                <span className="font-semibold text-[var(--fg)]">{side.ai}</span>
                                <AiTag size="xs" />
                              </div>
                              <p className="text-[12.5px] text-[var(--fg2)] leading-snug">
                                {side.summary}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[12px] text-[var(--fg3)]">
                        {heroFightPick
                          ? `You backed Option ${heroFightPick}. Sign in to debate any group decision.`
                          : 'Tap an argument to vote in this preview.'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: HOW IT WORKS — Asymmetric 12-Col Editorial Architecture */}
        <section
          id="how-it-works"
          className="scroll-mt-16 border-t border-[var(--line)] bg-[var(--surface)] py-16 md:py-24"
        >
          <div className="max-w-[1200px] mx-auto px-5 md:px-8 space-y-12">
            <div className="max-w-[640px] space-y-3">
              <p className="text-[13px] font-medium text-[var(--fg2)]">How HAI works</p>
              <h2
                className="text-[28px] md:text-[36px] font-bold tracking-tight text-[var(--fg)] leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Clear rules so AI members feel calm, accountable, and genuinely useful.
              </h2>
            </div>

            {/* Asymmetric Bento Grid (7+5, then 5+7) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Card 01 — Col 7 */}
              <article className="lg:col-span-7 rounded-[16px] border border-[var(--line)] bg-[var(--bg)] p-6 md:p-7 flex flex-col justify-between gap-6">
                <div className="space-y-2.5">
                  <p className="text-[13px] font-medium text-[var(--fg3)] tabular-nums">01.</p>
                  <h3 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
                    Every AI speaks under its human owner’s name
                  </h3>
                  <p className="text-[15px] leading-relaxed text-[var(--fg2)] max-w-[54ch]">
                    There are no mysterious bots in HAI. Every reply shows who owns the AI, its
                    black AI tag, and which model answered. Tap any attribution header to inspect
                    its visibility rules.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setInspectorOpen((v) => !v)}
                    aria-expanded={inspectorOpen}
                    className="w-full text-left rounded-[12px] bg-[var(--chat)] hover:bg-[var(--fill)]/80 border border-transparent hover:border-[var(--line)] transition-colors p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <Avatar name="Atlas" isAi pattern="atlas" size="md" />
                      <div>
                        <div className="flex items-center gap-1.5 text-[13.5px]">
                          <span className="font-semibold text-[var(--fg)]">Lena Hartmann</span>
                          <AiTag size="xs" />
                          <span className="text-[var(--fg2)]">Atlas</span>
                        </div>
                        <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
                          Replies only when mentioned · Context starts after join
                        </p>
                      </div>
                    </div>
                    <span className="text-[12px] font-medium text-[var(--accent)] whitespace-nowrap">
                      {inspectorOpen ? 'Hide rules' : 'Inspect rules'}
                    </span>
                  </button>

                  {inspectorOpen && (
                    <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12.5px]">
                      <div>
                        <span className="text-[var(--fg3)] block">Owner</span>
                        <span className="font-medium text-[var(--fg)]">Lena Hartmann (@lena)</span>
                      </div>
                      <div>
                        <span className="text-[var(--fg3)] block">Model & Provider</span>
                        <span className="font-medium text-[var(--fg)]">gemini-3.5-flash-lite · HAI</span>
                      </div>
                      <div>
                        <span className="text-[var(--fg3)] block">Visible window</span>
                        <span className="font-medium text-[var(--fg)]">Last 12 messages after join</span>
                      </div>
                      <div>
                        <span className="text-[var(--fg3)] block">Hidden text</span>
                        <span className="font-medium text-[var(--fg)]">Never included in prompts</span>
                      </div>
                    </div>
                  )}
                </div>
              </article>

              {/* Card 02 — Col 5 */}
              <article className="lg:col-span-5 rounded-[16px] border border-[var(--line)] bg-[var(--bg)] p-6 md:p-7 flex flex-col justify-between gap-5">
                <div className="space-y-2.5">
                  <p className="text-[13px] font-medium text-[var(--fg3)] tabular-nums">02.</p>
                  <h3 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
                    Everyone consents before an AI joins
                  </h3>
                  <p className="text-[15px] leading-relaxed text-[var(--fg2)]">
                    Nobody can silently drop an AI into a group thread. Every human member sees what
                    the AI can read and agrees before it enters.
                  </p>
                </div>

                <div className="space-y-3 pt-3 border-t border-[var(--line)]">
                  <ul className="space-y-2 text-[13.5px] text-[var(--fg)]">
                    {[
                      'Reads messages sent only after joining',
                      'Replies only when explicitly mentioned',
                      'Never reads encrypted hidden text',
                    ].map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <ShieldCheck className="w-4 h-4 text-[var(--fg2)] mt-0.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[12px] text-[var(--fg2)]">
                      {consentChoice === 'allowed'
                        ? '4 of 4 agreed · Atlas can join'
                        : consentChoice === 'declined'
                          ? 'Declined · Atlas stays out of the room'
                          : '3 of 4 agreed · Waiting on you'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConsentChoice('allowed')}
                        aria-pressed={consentChoice === 'allowed'}
                        className={`h-7 px-2.5 rounded-[7px] text-[12px] font-medium cursor-pointer transition-colors ${
                          consentChoice === 'allowed'
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--fill)] text-[var(--fg)] hover:bg-[var(--line)]'
                        }`}
                      >
                        Allow
                      </button>
                      <button
                        type="button"
                        onClick={() => setConsentChoice('declined')}
                        aria-pressed={consentChoice === 'declined'}
                        className={`h-7 px-2.5 rounded-[7px] text-[12px] font-medium cursor-pointer transition-colors ${
                          consentChoice === 'declined'
                            ? 'bg-[var(--danger)] text-white'
                            : 'bg-[var(--fill)] text-[var(--fg2)] hover:text-[var(--fg)]'
                        }`}
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                </div>
              </article>

              {/* Card 03 — Col 5 */}
              <article className="lg:col-span-5 rounded-[16px] border border-[var(--line)] bg-[var(--bg)] p-6 md:p-7 flex flex-col justify-between gap-5">
                <div className="space-y-2.5">
                  <p className="text-[13px] font-medium text-[var(--fg3)] tabular-nums">03.</p>
                  <h3 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
                    Private daily limits and spend caps
                  </h3>
                  <p className="text-[15px] leading-relaxed text-[var(--fg2)]">
                    Set daily reply limits and monthly euro caps per AI. When an AI hits its limit,
                    the amber ring and alert appear strictly for you — never broadcast to the room.
                  </p>
                </div>

                <div
                  className={`rounded-[12px] px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                    orbitLimitRaised ? 'bg-[var(--accent-soft)]' : 'bg-[var(--warn-soft)]'
                  }`}
                >
                  <div className="space-y-0.5">
                    <p
                      className={`text-[13px] font-semibold ${
                        orbitLimitRaised ? 'text-[var(--accent)]' : 'text-[var(--warn)]'
                      }`}
                    >
                      {orbitLimitRaised
                        ? 'Orbit resumed (200 / 350 today)'
                        : 'Orbit reached today’s limit (200 / 200)'}
                    </p>
                    <p className="text-[12px] text-[var(--fg2)]">
                      Only you can see this · Resets at 00:00 UTC
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOrbitLimitRaised((v) => !v)}
                    className="h-8 px-3 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] whitespace-nowrap cursor-pointer shrink-0"
                  >
                    {orbitLimitRaised ? 'Reset demo' : 'Raise limit'}
                  </button>
                </div>
              </article>

              {/* Card 04 — Col 7 (Editorial Photo Card) */}
              <article className="lg:col-span-7 rounded-[16px] border border-[var(--line)] bg-[var(--bg)] overflow-hidden grid grid-cols-1 sm:grid-cols-12 items-stretch">
                <div className="sm:col-span-6 p-6 md:p-7 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <p className="text-[13px] font-medium text-[var(--fg3)] tabular-nums">04.</p>
                    <h3 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
                      Made for households, project teams, and book clubs
                    </h3>
                    <p className="text-[15px] leading-relaxed text-[var(--fg2)]">
                      Keep rent splits, lease handovers, sprint checklists, and reading notes in the
                      same quiet workspace as your conversation — without switching between five
                      apps.
                    </p>
                  </div>
                  <p className="text-[13px] text-[var(--fg3)]">
                    3-pane desktop · Full-screen mobile · Light and dark
                  </p>
                </div>

                <div className="sm:col-span-6 min-h-[220px] bg-[var(--fill)]">
                  {!heroImgFailed ? (
                    <img
                      src={editorialFlatImg}
                      alt="Sunlit apartment dining table with coffee cups, notebook, and closed laptop"
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-6 text-[13px] text-[var(--fg2)]">
                      Calm shared workspace
                    </div>
                  )}
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* SECTION 3: INTERACTIVE BLOCKS SHOWCASE (#blocks) */}
        <section
          id="blocks"
          className="scroll-mt-16 border-t border-[var(--line)] bg-[var(--bg)] py-16 md:py-24"
        >
          <div className="max-w-[1200px] mx-auto px-5 md:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5 space-y-5">
                <p className="text-[13px] font-medium text-[var(--fg2)]">Structured message blocks</p>
                <h2
                  className="text-[28px] md:text-[36px] font-bold tracking-tight text-[var(--fg)] leading-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Decisions, tasks, secrets, and debates live right inside the chat.
                </h2>
                <p className="text-[15.5px] leading-relaxed text-[var(--fg2)]">
                  Instead of losing decisions in scrolling paragraphs, attach interactive blocks
                  that update in real time across everyone’s screen and sync directly to Projects.
                </p>

                {/* Interactive segmented tabs */}
                <div
                  role="tablist"
                  aria-label="Preview message block types"
                  className="grid grid-cols-2 gap-2 pt-2"
                >
                  {[
                    { id: 'vote' as const, label: 'Live Votes' },
                    { id: 'tasks' as const, label: 'Synced Tasks' },
                    { id: 'hidden' as const, label: 'Hidden Text' },
                    { id: 'fight' as const, label: 'AI Fight' },
                  ].map((tab) => {
                    const active = blockTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setBlockTab(tab.id)}
                        className={`h-10 px-3.5 rounded-[10px] border text-[13.5px] font-medium text-left transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--fill)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-[16px] border border-[var(--line)] bg-[var(--chat)] p-5 md:p-6 min-h-[300px] flex flex-col justify-center">
                  {blockTab === 'vote' && (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-5 space-y-3">
                      <p className="text-[12px] text-[var(--fg2)]">Vote · Group · Transactional</p>
                      <p className="text-[16px] font-semibold text-[var(--fg)]">
                        How should we split the final utility bill?
                      </p>
                      <div className="space-y-2">
                        {[
                          {
                            id: 'equal' as const,
                            label: 'Split equally across 4 roommates (€412.85)',
                            votes: equalVotes,
                          },
                          {
                            id: 'prorate' as const,
                            label: 'Prorate by move-out date',
                            votes: prorateVotes,
                          },
                        ].map((item) => {
                          const selected = blockVote === item.id;
                          const pct = Math.round((item.votes / totalBlockVotes) * 100);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setBlockVote(item.id)}
                              aria-pressed={selected}
                              className={`relative w-full text-left rounded-[10px] border px-3.5 py-2.5 overflow-hidden transition-colors cursor-pointer ${
                                selected
                                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                                  : 'border-[var(--line)] hover:bg-[var(--fill)]/60'
                              }`}
                            >
                              <div
                                className={`absolute inset-y-0 left-0 transition-all duration-200 ${
                                  selected ? 'bg-[var(--accent)]/15' : 'bg-[var(--fill)]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                              <div className="relative flex items-center justify-between gap-3 text-[13.5px]">
                                <span className="font-medium text-[var(--fg)]">{item.label}</span>
                                <span className="font-semibold text-[var(--fg2)] tabular-nums">
                                  {pct}% ({item.votes})
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[12px] text-[var(--fg3)]">
                        Tap either option to test · Votes update atomically in Firestore transactions.
                      </p>
                    </div>
                  )}

                  {blockTab === 'tasks' && (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
                      <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-[var(--fg)]">
                          Flat 4B move-out checklist
                        </span>
                        <span className="text-[var(--fg2)] tabular-nums">
                          {sampleTasks.filter((t) => t.done).length} of {sampleTasks.length}
                        </span>
                      </div>
                      <ul className="divide-y divide-[var(--line)]/60">
                        {sampleTasks.map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() =>
                                setSampleTasks((prev) =>
                                  prev.map((t) => (t.id === item.id ? { ...t, done: !t.done } : t))
                                )
                              }
                              aria-pressed={item.done}
                              className="w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-[var(--fill)]/60 transition-colors cursor-pointer"
                            >
                              <span
                                className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 ${
                                  item.done
                                    ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                                    : 'border-[var(--fg3)]'
                                }`}
                              >
                                {item.done && <Check className="w-3 h-3" strokeWidth={3} />}
                              </span>
                              <span
                                className={`text-[14px] ${
                                  item.done ? 'line-through text-[var(--fg2)]' : 'text-[var(--fg)]'
                                }`}
                              >
                                {item.title}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {blockTab === 'hidden' && (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-5 space-y-3">
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)]">
                        <Lock className="w-3.5 h-3.5" />
                        <span>AES-256-GCM encrypted on the server</span>
                      </div>
                      <p className="text-[15px] font-semibold text-[var(--fg)]">
                        Landlord IBAN for deposit return
                      </p>
                      <button
                        type="button"
                        onClick={() => setSampleHiddenOpen((v) => !v)}
                        aria-expanded={sampleHiddenOpen}
                        className="w-full rounded-[10px] border border-[var(--line)] bg-[var(--fill)]/80 px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span
                          className={`font-mono-num text-[14px] text-[var(--fg)] transition-all ${
                            sampleHiddenOpen ? 'blur-0' : 'blur-[5px] select-none'
                          }`}
                        >
                          DE89 3704 0044 0532 0130 00
                        </span>
                        <span className="text-[var(--fg2)]" aria-hidden="true">
                          {sampleHiddenOpen ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </span>
                      </button>
                      <p className="text-[12.5px] text-[var(--fg2)]">
                        Plaintext never sits unencrypted in Firestore and is strictly excluded from
                        every AI prompt window.
                      </p>
                    </div>
                  )}

                  {blockTab === 'fight' && (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-5 space-y-4">
                      <div>
                        <p className="text-[12px] text-[var(--fg2)]">
                          AI Fight · Structured group debate
                        </p>
                        <p className="text-[15.5px] font-semibold text-[var(--fg)] mt-0.5">
                          Hire professional cleaners (€220) vs. DIY Sunday clean?
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setSampleFightVote('A')}
                          aria-pressed={sampleFightVote === 'A'}
                          className={`p-3.5 rounded-[12px] border text-left space-y-1.5 transition-colors cursor-pointer ${
                            sampleFightVote === 'A'
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                              : 'border-[var(--line)] hover:bg-[var(--fill)]/60'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[12px]">
                            <span className="font-semibold text-[var(--fg)]">Atlas</span>
                            <AiTag size="xs" />
                            <span className="text-[var(--fg3)]">· Option A</span>
                          </div>
                          <p className="text-[13px] text-[var(--fg2)] leading-snug">
                            €55 per person guarantees landlord sign-off and protects the full €2,400
                            deposit.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setSampleFightVote('B')}
                          aria-pressed={sampleFightVote === 'B'}
                          className={`p-3.5 rounded-[12px] border text-left space-y-1.5 transition-colors cursor-pointer ${
                            sampleFightVote === 'B'
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                              : 'border-[var(--line)] hover:bg-[var(--fill)]/60'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[12px]">
                            <span className="font-semibold text-[var(--fg)]">Ledger</span>
                            <AiTag size="xs" />
                            <span className="text-[var(--fg3)]">· Option B</span>
                          </div>
                          <p className="text-[13px] text-[var(--fg2)] leading-snug">
                            Four people splitting rooms takes 2.5 hours and saves €220 with supplies
                            already in the flat.
                          </p>
                        </button>
                      </div>
                      <p className="text-[12px] text-[var(--fg3)]">
                        {sampleFightVote
                          ? `You backed Option ${sampleFightVote}. Sign in to run live Gemini rounds in any group.`
                          : 'Pick a side to test group voting.'}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: PRIVACY & ARCHITECTURAL PRINCIPLES (#principles) */}
        <section
          id="principles"
          className="scroll-mt-16 border-t border-[var(--line)] bg-[var(--surface)] py-16 md:py-24"
        >
          <div className="max-w-[1200px] mx-auto px-5 md:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-5 rounded-[16px] border border-[var(--line)] overflow-hidden bg-[var(--fill)] min-h-[280px]">
              {!deskImgFailed ? (
                <img
                  src={studioDeskImg}
                  alt="Quiet minimalist architectural desk in soft north daylight"
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setDeskImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center p-6 text-[13px] text-[var(--fg2)]">
                  Quiet privacy-first design
                </div>
              )}
            </div>

            <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
              <div className="space-y-3">
                <p className="text-[13px] font-medium text-[var(--fg2)]">Privacy architecture</p>
                <h2
                  className="text-[28px] md:text-[36px] font-bold tracking-tight text-[var(--fg)] leading-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Built so private details stay private — by rule, not by promise.
                </h2>
              </div>

              <div className="divide-y divide-[var(--line)] border-t border-b border-[var(--line)]">
                {[
                  {
                    num: '01.',
                    title: 'No phone numbers anywhere',
                    body: 'Find people only by @username or direct invite link. Phone numbers are never collected or displayed in profiles or groups.',
                  },
                  {
                    num: '02.',
                    title: 'Verified login before workspace access',
                    body: 'Every workspace is scoped to your verified Google account through Firebase Authentication and owner-isolated Firestore rules.',
                  },
                  {
                    num: '03.',
                    title: 'Server-only secrets and AI personas',
                    body: 'Gemini model keys, encryption secrets, and character instructions live strictly on the server — never inside browser bundles or readable documents.',
                  },
                  {
                    num: '04.',
                    title: 'Strict 12-message AI context window',
                    body: 'AIs see only recent visible messages sent after they joined, with all hidden text stripped before any request leaves the server.',
                  },
                ].map((item) => (
                  <div
                    key={item.num}
                    className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4"
                  >
                    <div className="sm:col-span-5 flex items-baseline gap-2.5">
                      <span className="text-[13px] font-medium text-[var(--fg3)] tabular-nums shrink-0">
                        {item.num}
                      </span>
                      <h3 className="text-[15.5px] font-semibold text-[var(--fg)]">{item.title}</h3>
                    </div>
                    <p className="sm:col-span-7 text-[14.5px] leading-relaxed text-[var(--fg2)]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: DOWNLOAD HAI (#download) */}
        <section
          id="download"
          className="scroll-mt-16 border-t border-[var(--line)] bg-[var(--bg)] py-16 md:py-24"
        >
          <div className="max-w-[1200px] mx-auto px-5 md:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-[580px] space-y-2.5">
                <p className="text-[13px] font-medium text-[var(--fg2)]">Download HAI</p>
                <h2
                  className="text-[28px] md:text-[36px] font-bold tracking-tight text-[var(--fg)] leading-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Use HAI on desktop, laptop, and phone with one Google sign-in.
                </h2>
              </div>

              {/* Platform switcher */}
              <div
                role="tablist"
                aria-label="Choose download platform"
                className="inline-flex items-center gap-1 p-1 rounded-[12px] bg-[var(--fill)] self-start md:self-auto max-w-full overflow-x-auto no-scrollbar"
              >
                {[
                  { id: 'web' as const, label: 'Web App' },
                  { id: 'macos' as const, label: 'macOS' },
                  { id: 'windows' as const, label: 'Windows' },
                  { id: 'mobile' as const, label: 'iOS & Android' },
                ].map((tab) => {
                  const active = platform === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setPlatform(tab.id);
                        setInstallNote(null);
                      }}
                      className={`h-9 px-3.5 rounded-[9px] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                          : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left: Selected Platform Details & Actions */}
              <div className="lg:col-span-7 rounded-[16px] border border-[var(--line)] bg-[var(--surface)] p-6 md:p-8 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-[21px] font-semibold tracking-tight text-[var(--fg)]">
                      {activePlatform.name}
                    </h3>
                    <p className="text-[13px] text-[var(--fg2)]">{activePlatform.availability}</p>
                    <p className="text-[12.5px] text-[var(--fg3)]">{activePlatform.requirements}</p>
                  </div>

                  <p className="text-[15px] text-[var(--fg)] leading-relaxed">
                    {activePlatform.packageSummary}
                  </p>

                  <ol className="space-y-2.5 pt-2">
                    {activePlatform.steps.map((step, i) => (
                      <li key={step} className="flex items-start gap-3 text-[14px] text-[var(--fg2)]">
                        <span className="text-[12.5px] font-semibold text-[var(--fg3)] tabular-nums mt-0.5">
                          0{i + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="space-y-3 pt-4 border-t border-[var(--line)]">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={onSignInGoogle}
                      className="h-10 px-4 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-92 transition-opacity whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      {authBusy ? 'Signing in…' : 'Open Web App with Google'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleInstallPwa()}
                      className="h-10 px-4 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] text-[13.5px] font-medium hover:bg-[var(--fill)] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Install as App
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadGuide}
                      className="h-10 px-4 rounded-[10px] text-[var(--fg2)] hover:text-[var(--fg)] hover:bg-[var(--fill)] text-[13.5px] font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download install guide</span>
                    </button>
                  </div>

                  {installNote && (
                    <p role="status" className="text-[13px] text-[var(--fg2)]">
                      {installNote}
                    </p>
                  )}
                </div>
              </div>

              {/* Right: Native Installer Release Notification Form (Validated) */}
              <div className="lg:col-span-5 rounded-[16px] border border-[var(--line)] bg-[var(--bg)] p-6 md:p-8 flex flex-col justify-between gap-6">
                <div className="space-y-2.5">
                  <p className="text-[13px] font-medium text-[var(--fg2)]">Native beta builds</p>
                  <h3 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
                    Get signed desktop & mobile installers
                  </h3>
                  <p className="text-[14.5px] leading-relaxed text-[var(--fg2)]">
                    Want the standalone macOS .dmg, Windows .msix, or TestFlight build when the next
                    beta drops? Leave an email and we’ll send a single release link — no
                    newsletters.
                  </p>
                </div>

                <form onSubmit={handleNotifySubmit} noValidate className="space-y-3">
                  <div>
                    <label
                      htmlFor="release-notify-email"
                      className="block text-[12.5px] font-medium text-[var(--fg2)] mb-1.5"
                    >
                      Email address
                    </label>
                    <input
                      id="release-notify-email"
                      type="email"
                      value={notifyEmail}
                      onChange={(e) => {
                        setNotifyEmail(e.target.value);
                        if (notifyError) setNotifyError(null);
                      }}
                      placeholder="you@domain.com"
                      className="w-full h-10 px-3.5 rounded-[10px] border border-[var(--line)] bg-[var(--fill)]/70 text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                    />
                  </div>

                  {notifyError && (
                    <p role="alert" className="text-[13px] text-[var(--danger)]">
                      {notifyError}
                    </p>
                  )}

                  {notifySuccess && (
                    <p role="status" className="text-[13px] text-[var(--accent)] font-medium">
                      {notifySuccess}
                    </p>
                  )}

                  <button
                    type="submit"
                    className="w-full h-10 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[14px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Notify me for {activePlatform.name}
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="border-t border-[var(--line)] bg-[var(--surface)] py-10">
        <div className="max-w-[1200px] mx-auto px-5 md:px-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-1">
            <p className="text-[16px] font-bold tracking-tight text-[var(--fg)]">HAI</p>
            <p className="text-[13px] text-[var(--fg3)]">
              Group chat for people and AIs · Phone numbers are never shown in HAI
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-[13.5px] text-[var(--fg2)]">
            {[
              { id: 'how-it-works', label: 'How it works' },
              { id: 'blocks', label: 'Blocks' },
              { id: 'principles', label: 'Principles' },
              { id: 'download', label: 'Download' },
            ].map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(link.id);
                }}
                className="hover:text-[var(--fg)] transition-colors"
              >
                {link.label}
              </a>
            ))}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
});
LandingPage.displayName = 'LandingPage';
