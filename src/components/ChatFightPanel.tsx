import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Clock, Swords, Trophy } from 'lucide-react';
import { FIGHT_POLL_INTERVAL_MS, FIGHT_QUESTION_MAX } from '../config';
import {
  fetchChatFightsApi,
  nextFightRoundApi,
  startChatFightApi,
  voteFightRoundApi,
} from '../lib/apiClient';
import type {
  FightEligibilitySummary,
  FightScoreboardEntry,
  FightVoteChoice,
  LiveFight,
  LiveFightRound,
} from '../types';
import type { ChatThread, FightSession, OwnerNoticeItem } from '../types/hai';
import { AiTag, Avatar } from './Avatar';
import { StartFightSheet } from './Overlays';

interface ChatFightPanelProps {
  chat: ChatThread;
  isLiveMode: boolean;
  /** Legacy sample-mode fallback fight session */
  sampleFight?: FightSession;
  onSampleVoteFight: (chatId: string, side: 'A' | 'B') => void;
  onSampleRunNextRound: (chatId: string) => void;
  onSampleStartNewFight: (chatId: string, topic: string) => void;
  /** Owner-only private notices (Task 17) for this chat */
  ownerNotices?: OwnerNoticeItem[];
  onNoticeAction?: (notice: OwnerNoticeItem) => void;
  onDismissNotice?: (noticeId: string) => void;
}

function formatTimeRemaining(endsAtMs: number, nowMs: number): string {
  const diff = Math.max(0, endsAtMs - nowMs);
  const totalSec = Math.floor(diff / 1000);
  if (totalSec <= 0) return 'Closing…';
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 1) return `${mins}m left`;
  return `${secs}s left`;
}

export const ChatFightPanel: React.FC<ChatFightPanelProps> = ({
  chat,
  isLiveMode,
  sampleFight,
  onSampleVoteFight,
  onSampleRunNextRound,
  onSampleStartNewFight,
  ownerNotices = [],
  onNoticeAction,
  onDismissNotice,
}) => {
  const [loading, setLoading] = useState(isLiveMode);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [liveFight, setLiveFight] = useState<LiveFight | null>(null);
  const [scoreboard, setScoreboard] = useState<FightScoreboardEntry[]>([]);
  const [eligibility, setEligibility] = useState<FightEligibilitySummary | null>(null);
  const [startSheetOpen, setStartSheetOpen] = useState(false);
  const [nextQuestion, setNextQuestion] = useState('');
  const [nextBusy, setNextBusy] = useState(false);
  const [nextError, setNextError] = useState<string | null>(null);
  const [votingRound, setVotingRound] = useState<number | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Sample mode state
  const [showSampleForm, setShowSampleForm] = useState(false);
  const [sampleTopic, setSampleTopic] = useState('');

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshFights = useCallback(
    async (silent = false) => {
      if (!isLiveMode) return;
      if (!silent) setLoading(true);
      const res = await fetchChatFightsApi(chat.id);
      if (!mountedRef.current) return;
      if (res.ok) {
        setLiveFight(res.data.fight);
        setScoreboard(res.data.scoreboard);
        setEligibility(res.data.eligibility);
        setLoadError(null);
      } else if (!silent) {
        setLoadError(res.message || 'Could not load fight status.');
      }
      setNowMs(Date.now());
      if (!silent) setLoading(false);
    },
    [chat.id, isLiveMode]
  );

  // Poll every 10 seconds ONLY while this Fight sub-tab is mounted AND document is visible
  useEffect(() => {
    if (!isLiveMode) return;
    void refreshFights(false);

    let timer: number | null = null;

    const startPollingIfVisible = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      if (document.visibilityState === 'visible') {
        timer = window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            void refreshFights(true);
          }
        }, FIGHT_POLL_INTERVAL_MS);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshFights(true);
      }
      startPollingIfVisible();
    };

    startPollingIfVisible();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isLiveMode, refreshFights]);

  // Active AIs in this chat for the 'Start a fight' sheet
  const activeChatAis = chat.members
    .filter((m) => m.isAi && m.id && (!m.status || m.status === 'active'))
    .map((m) => ({
      id: m.id,
      name: m.name,
      ownerName: m.ownerName,
    }));

  const fightNotices = ownerNotices.filter(
    (n) => n.kind === 'fight_sit_out' || n.kind === 'daily_limit' || n.kind === 'key_error'
  );

  if (!isLiveMode) {
    // Preserve clean sample/demo mode behavior
    return (
      <div className="flex-1 overflow-y-auto hai-scroll px-4 sm:px-6 py-5 bg-[var(--surface)]">
        <div className="max-w-[680px] mx-auto space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--fg)]">AI Fight</h3>
              <p className="text-[13px] text-[var(--fg2)]">
                Two AIs answer the same question across 3 rounds, and the group votes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSampleForm((v) => !v)}
              className="px-3.5 py-2 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[12.5px] font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
            >
              Start a fight
            </button>
          </div>

          {showSampleForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!sampleTopic.trim()) return;
                onSampleStartNewFight(chat.id, sampleTopic.trim());
                setSampleTopic('');
                setShowSampleForm(false);
              }}
              className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3"
            >
              <label className="block text-[12.5px] font-medium text-[var(--fg2)]">
                Round 1 question
              </label>
              <input
                type="text"
                value={sampleTopic}
                onChange={(e) => setSampleTopic(e.target.value)}
                placeholder="e.g. Split deposit equally vs. per room size"
                className="w-full h-9 px-3 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSampleForm(false)}
                  className="px-3 py-1.5 rounded-[8px] text-[13px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-[8px] bg-[var(--accent)] text-white text-[13px] font-medium hover:opacity-90 cursor-pointer"
                >
                  Start round 1
                </button>
              </div>
            </form>
          )}

          {sampleFight ? (
            <div className="space-y-3">
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4">
                <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--fg)]">
                    <Swords className="w-3.5 h-3.5" />
                    <span>Sample fight</span>
                  </span>
                  <span className="tabular-nums">
                    {sampleFight.rounds.length}{' '}
                    {sampleFight.rounds.length === 1 ? 'round' : 'rounds'}
                  </span>
                </div>
                <p className="text-[16px] font-semibold text-[var(--fg)] mt-1">
                  {sampleFight.topic}
                </p>
              </div>

              {sampleFight.rounds.map((round) => (
                <div key={round.id} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4">
                    <div className="flex items-center gap-2 mb-2">
                      <Avatar name={round.sideA.aiName} isAi pattern={round.sideA.pattern} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12.5px]">
                          <span className="font-semibold text-[var(--fg)]">{round.sideA.aiName}</span>
                          <AiTag size="xs" />
                        </div>
                        <p className="text-[11px] text-[var(--fg2)]">{round.sideA.ownerName}</p>
                      </div>
                    </div>
                    <p className="text-[14px] text-[var(--fg)] leading-relaxed">
                      {round.sideA.argument}
                    </p>
                  </div>
                  <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4">
                    <div className="flex items-center gap-2 mb-2">
                      <Avatar name={round.sideB.aiName} isAi pattern={round.sideB.pattern} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12.5px]">
                          <span className="font-semibold text-[var(--fg)]">{round.sideB.aiName}</span>
                          <AiTag size="xs" />
                        </div>
                        <p className="text-[11px] text-[var(--fg2)]">{round.sideB.ownerName}</p>
                      </div>
                    </div>
                    <p className="text-[14px] text-[var(--fg)] leading-relaxed">
                      {round.sideB.argument}
                    </p>
                  </div>
                </div>
              ))}

              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSampleVoteFight(chat.id, 'A')}
                    className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-medium tabular-nums cursor-pointer ${
                      sampleFight.userVote === 'A'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    Vote {sampleFight.rounds[0]?.sideA.aiName} ({sampleFight.votesA})
                  </button>
                  <button
                    type="button"
                    onClick={() => onSampleVoteFight(chat.id, 'B')}
                    className={`px-3.5 py-2 rounded-[10px] border text-[13px] font-medium tabular-nums cursor-pointer ${
                      sampleFight.userVote === 'B'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] text-[var(--fg)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    Vote {sampleFight.rounds[0]?.sideB.aiName} ({sampleFight.votesB})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onSampleRunNextRound(chat.id)}
                  className="px-3.5 py-2 rounded-[10px] bg-[var(--fill)] text-[var(--fg)] text-[13px] font-medium hover:opacity-85 cursor-pointer"
                >
                  Run round {sampleFight.rounds.length + 1}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center">
              <p className="text-[15px] font-semibold text-[var(--fg)]">No active fight</p>
              <p className="text-[13px] text-[var(--fg2)] mt-1">
                Start a fight to compare two AIs side by side.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const handleStartFight = async (payload: { aiA: string; aiB: string; question: string }) => {
    const res = await startChatFightApi(chat.id, payload);
    if (res.ok) {
      setLiveFight(res.data.fight);
      setScoreboard(res.data.scoreboard);
      setEligibility((prev) =>
        prev ? { ...prev, canStart: false, hasLiveFight: true, reason: 'A fight is already live in this chat.' } : prev
      );
      setNowMs(Date.now());
      return { ok: true };
    }
    return { ok: false, error: res.message || 'Could not start fight.' };
  };

  const handleVote = async (roundNumber: number, choice: FightVoteChoice) => {
    if (!liveFight || votingRound !== null) return;
    setVotingRound(roundNumber);
    setVoteError(null);
    try {
      const res = await voteFightRoundApi(chat.id, liveFight.id, roundNumber, { choice });
      if (res.ok) {
        setLiveFight(res.data.fight);
        setScoreboard(res.data.scoreboard);
        setNowMs(Date.now());
      } else {
        setVoteError(res.message || 'Could not record vote.');
        void refreshFights(true);
      }
    } finally {
      setVotingRound(null);
    }
  };

  const handleNextRound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveFight || nextBusy) return;
    const trimmed = nextQuestion.trim();
    if (!trimmed || trimmed.length > FIGHT_QUESTION_MAX) return;
    setNextBusy(true);
    setNextError(null);
    try {
      const res = await nextFightRoundApi(chat.id, liveFight.id, { question: trimmed });
      if (res.ok) {
        setLiveFight(res.data.fight);
        setScoreboard(res.data.scoreboard);
        setNextQuestion('');
        setNowMs(Date.now());
      } else {
        setNextError(res.message || 'Could not start the next round.');
      }
    } finally {
      setNextBusy(false);
    }
  };

  const currentRound: LiveFightRound | null =
    liveFight && liveFight.roundItems.length > 0
      ? liveFight.roundItems[liveFight.roundItems.length - 1]
      : null;

  const canAskNextRound = Boolean(
    liveFight &&
      liveFight.status === 'live' &&
      currentRound?.status === 'closed' &&
      liveFight.round < liveFight.rounds
  );

  return (
    <div className="flex-1 overflow-y-auto hai-scroll px-4 sm:px-6 py-5 bg-[var(--surface)]">
      <div className="max-w-[700px] mx-auto space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-[var(--fg)]">AI Fight</h3>
            <p className="text-[13px] text-[var(--fg2)]">
              Two AIs answer the same question across 3 rounds, and the group votes.
            </p>
          </div>
          <button
            type="button"
            disabled={!eligibility?.canStart || activeChatAis.length < 2}
            onClick={() => setStartSheetOpen(true)}
            className="px-3.5 py-2 rounded-[10px] bg-[var(--ink)] text-[var(--ink-fg)] text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed transition-opacity cursor-pointer whitespace-nowrap"
          >
            Start a fight
          </button>
        </div>

        {/* Owner-only private notices (e.g. sit-out reason, daily limit) — NEVER visible to other members */}
        {fightNotices.map((notice) => (
          <div
            key={notice.id}
            className={`rounded-[12px] px-3.5 py-2.5 flex items-start justify-between gap-3 text-[12.5px] ${
              notice.tone === 'danger'
                ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                : 'bg-[var(--warn-soft)] text-[var(--warn)]'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-semibold">{notice.title} · </span>
                <span>{notice.body}</span>
                <span className="ml-1.5 text-[11px] opacity-80">(Only visible to you)</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {notice.action && onNoticeAction && (
                <button
                  type="button"
                  onClick={() => onNoticeAction(notice)}
                  className="font-semibold underline cursor-pointer"
                >
                  {notice.action}
                </button>
              )}
              {onDismissNotice && (
                <button
                  type="button"
                  onClick={() => onDismissNotice(notice.id)}
                  className="opacity-75 hover:opacity-100 cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Eligibility note when Start a fight is disabled and no live fight exists */}
        {eligibility && !eligibility.canStart && !liveFight && eligibility.reason && (
          <div className="rounded-[12px] bg-[var(--bg)] border border-[var(--line)] px-4 py-3 text-[13px] text-[var(--fg2)]">
            {eligibility.reason}
          </div>
        )}

        {/* Group Scoreboard */}
        {scoreboard.length > 0 && (
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg2)]">
                <Trophy className="w-3.5 h-3.5" />
                <span>Group scoreboard</span>
              </span>
              <span className="text-[11.5px] text-[var(--fg3)]">Wins / rounds</span>
            </div>
            <div className="divide-y divide-[var(--line)]/70">
              {scoreboard.map((entry) => (
                <div
                  key={entry.aiId}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={entry.aiName} isAi pattern={entry.pattern} size="xs" />
                    <span className="font-semibold text-[var(--fg)] truncate">{entry.aiName}</span>
                    <AiTag size="xs" />
                    <span className="text-[12px] text-[var(--fg3)] truncate">
                      by {entry.ownerName}
                    </span>
                    {entry.satOutCurrentRound && (
                      <span className="text-[11.5px] font-medium text-[var(--fg2)] bg-[var(--fill)] px-2 py-0.5 rounded-[6px]">
                        Sat out
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <span className="font-semibold text-[var(--fg)]">
                      {entry.wins}W · {entry.rounds}R
                    </span>
                    <span className="text-[12px] text-[var(--fg2)] w-9 text-right">
                      {entry.winPercent !== null ? `${entry.winPercent}%` : '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {loading && (
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-6 text-center text-[13.5px] text-[var(--fg2)]">
            Loading fight…
          </div>
        )}

        {loadError && !loading && (
          <div className="rounded-[14px] bg-[var(--danger-soft)] px-4 py-3 text-[13px] text-[var(--danger)] flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void refreshFights(false)}
              className="font-semibold underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {voteError && (
          <div
            role="alert"
            className="rounded-[12px] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[12.5px] text-[var(--danger)]"
          >
            {voteError}
          </div>
        )}

        {/* Active or most recent fight */}
        {!loading && liveFight ? (
          <div className="space-y-3.5">
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--fg)] min-w-0">
                <Swords className="w-4 h-4 shrink-0 text-[var(--accent)]" />
                <span className="truncate">
                  {liveFight.aiAName} vs {liveFight.aiBName}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[12px] text-[var(--fg2)] tabular-nums">
                <span>
                  Round {liveFight.round} of {liveFight.rounds}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-[6px] font-semibold ${
                    liveFight.status === 'live'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'bg-[var(--fill)] text-[var(--fg2)]'
                  }`}
                >
                  {liveFight.status === 'live' ? 'Live' : 'Finished'}
                </span>
              </div>
            </div>

            {liveFight.roundItems.map((round) => {
              const totalVotes = round.tally?.total ?? 0;
              const pctA =
                round.tally && totalVotes > 0
                  ? Math.round((round.tally.a / totalVotes) * 100)
                  : 50;
              const pctB = round.tally && totalVotes > 0 ? 100 - pctA : 50;

              return (
                <div
                  key={round.roundNumber}
                  className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden"
                >
                  {/* Round header & question */}
                  <div className="px-4 py-3 border-b border-[var(--line)]/80 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)]">
                      <span>
                        Round {round.roundNumber} · Asked by {round.askedByName || 'Member'}
                      </span>
                      {round.status === 'voting' ? (
                        <span className="inline-flex items-center gap-1 tabular-nums text-[var(--accent)] font-medium">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{formatTimeRemaining(round.endsAtMs, nowMs)}</span>
                        </span>
                      ) : round.status === 'closed' ? (
                        <span className="font-semibold text-[var(--fg)]">
                          {round.winner === 'a'
                            ? `${liveFight.aiAName} won`
                            : round.winner === 'b'
                              ? `${liveFight.aiBName} won`
                              : 'Draw'}
                        </span>
                      ) : (
                        <span>Answering…</span>
                      )}
                    </div>
                    <p className="text-[14.5px] font-semibold text-[var(--fg)] leading-snug">
                      {round.question}
                    </p>
                  </div>

                  {/* Two answers side by side */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line)]/80">
                    {/* Side A */}
                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            name={liveFight.aiAName}
                            isAi
                            pattern={liveFight.aiAPattern}
                            size="xs"
                          />
                          <span className="text-[13px] font-semibold text-[var(--fg)] truncate">
                            {liveFight.aiAName}
                          </span>
                          <AiTag size="xs" />
                        </div>
                        {round.status === 'closed' && round.winner === 'a' && (
                          <span className="text-[11px] font-semibold text-[var(--accent)]">
                            Winner
                          </span>
                        )}
                      </div>
                      {round.satOutA ? (
                        <p className="text-[13.5px] italic text-[var(--fg2)]">
                          {liveFight.aiAName} sat out
                        </p>
                      ) : (
                        <p className="text-[13.5px] text-[var(--fg)] leading-relaxed whitespace-pre-wrap">
                          {round.answerA || 'Waiting for answer…'}
                        </p>
                      )}
                    </div>

                    {/* Side B */}
                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            name={liveFight.aiBName}
                            isAi
                            pattern={liveFight.aiBPattern}
                            size="xs"
                          />
                          <span className="text-[13px] font-semibold text-[var(--fg)] truncate">
                            {liveFight.aiBName}
                          </span>
                          <AiTag size="xs" />
                        </div>
                        {round.status === 'closed' && round.winner === 'b' && (
                          <span className="text-[11px] font-semibold text-[var(--accent)]">
                            Winner
                          </span>
                        )}
                      </div>
                      {round.satOutB ? (
                        <p className="text-[13.5px] italic text-[var(--fg2)]">
                          {liveFight.aiBName} sat out
                        </p>
                      ) : (
                        <p className="text-[13.5px] text-[var(--fg)] leading-relaxed whitespace-pre-wrap">
                          {round.answerB || 'Waiting for answer…'}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Voting & Gated Tally Footer */}
                  <div className="px-4 py-3 border-t border-[var(--line)]/80 bg-[var(--surface)]/60 space-y-2.5">
                    {round.ownerInRound && round.status === 'voting' ? (
                      <div className="flex items-center justify-between gap-2 text-[12.5px] text-[var(--fg2)]">
                        <span className="font-medium text-[var(--fg)]">
                          Your AI is in this round
                        </span>
                        <span>Results are final when the round ends</span>
                      </div>
                    ) : round.canVote ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={votingRound === round.roundNumber}
                            onClick={() => void handleVote(round.roundNumber, 'a')}
                            className="px-3.5 py-1.5 rounded-[9px] border border-[var(--line)] bg-[var(--bg)] text-[13px] font-medium text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 cursor-pointer"
                          >
                            Vote {liveFight.aiAName}
                          </button>
                          <button
                            type="button"
                            disabled={votingRound === round.roundNumber}
                            onClick={() => void handleVote(round.roundNumber, 'b')}
                            className="px-3.5 py-1.5 rounded-[9px] border border-[var(--line)] bg-[var(--bg)] text-[13px] font-medium text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 cursor-pointer"
                          >
                            Vote {liveFight.aiBName}
                          </button>
                        </div>
                        <span className="text-[11.5px] text-[var(--fg3)]">
                          Results are final when the round ends
                        </span>
                      </div>
                    ) : null}

                    {/* Tally — ONLY shown when server returned it (caller voted or round closed) */}
                    {round.tally !== null && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[12.5px] tabular-nums">
                          <span className="font-medium text-[var(--fg)]">
                            {liveFight.aiAName}: {round.tally.a}
                            {round.userVote === 'a' && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11.5px] text-[var(--accent)]">
                                <Check className="w-3 h-3" /> Your vote
                              </span>
                            )}
                          </span>
                          <span className="font-medium text-[var(--fg)]">
                            {round.userVote === 'b' && (
                              <span className="mr-1.5 inline-flex items-center gap-0.5 text-[11.5px] text-[var(--accent)]">
                                <Check className="w-3 h-3" /> Your vote
                              </span>
                            )}
                            {liveFight.aiBName}: {round.tally.b}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--fill)] overflow-hidden flex">
                          <div
                            className="h-full bg-[var(--accent)] transition-all"
                            style={{ width: `${totalVotes > 0 ? pctA : 50}%` }}
                          />
                          <div
                            className="h-full bg-[var(--fg3)]/50 transition-all"
                            style={{ width: `${totalVotes > 0 ? pctB : 50}%` }}
                          />
                        </div>
                        {round.status === 'voting' && (
                          <p className="text-[11.5px] text-[var(--fg3)]">
                            Results are final when the round ends
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Ask next round question when current round closed and rounds remain */}
            {canAskNextRound && (
              <form
                onSubmit={handleNextRound}
                className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="next-fight-question"
                    className="text-[13px] font-semibold text-[var(--fg)]"
                  >
                    Ask round {liveFight.round + 1} question
                  </label>
                  <span className="text-[11.5px] text-[var(--fg3)] tabular-nums">
                    {nextQuestion.trim().length}/{FIGHT_QUESTION_MAX}
                  </span>
                </div>
                <textarea
                  id="next-fight-question"
                  rows={2}
                  maxLength={FIGHT_QUESTION_MAX}
                  value={nextQuestion}
                  onChange={(e) => {
                    setNextQuestion(e.target.value);
                    if (nextError) setNextError(null);
                  }}
                  placeholder={`Question for round ${liveFight.round + 1} of ${liveFight.rounds}…`}
                  className="w-full px-3 py-2 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 resize-none"
                />
                {nextError && (
                  <p role="alert" className="text-[12.5px] text-[var(--danger)]">
                    {nextError}
                  </p>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={nextBusy || !nextQuestion.trim()}
                    className="px-4 py-2 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    {nextBusy ? `Running round ${liveFight.round + 1}…` : `Start round ${liveFight.round + 1}`}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : !loading ? (
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center space-y-2">
            <Swords className="w-6 h-6 mx-auto text-[var(--fg3)]" />
            <p className="text-[15px] font-semibold text-[var(--fg)]">No active fight</p>
            <p className="text-[13px] text-[var(--fg2)] max-w-[360px] mx-auto">
              Compare two active AIs in this group across 3 rounds. Everyone except the two AI owners
              votes on each round.
            </p>
          </div>
        ) : null}
      </div>

      <StartFightSheet
        open={startSheetOpen}
        activeAis={activeChatAis}
        onClose={() => setStartSheetOpen(false)}
        onStartFight={handleStartFight}
      />
    </div>
  );
};
