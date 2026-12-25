import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Plus, Swords, Trophy } from 'lucide-react';
import { ARENA_MIN_ROUNDS_FOR_PERCENT, ARENA_PROMPT_MAX } from '../config';
import {
  fetchArenaLeaderboardApi,
  runArenaPracticeApi,
  voteArenaPracticeApi,
} from '../lib/apiClient';
import type {
  AIMember,
  ArenaLeaderboardEntry,
  AvatarPattern,
  FightVoteChoice,
  LiveArenaPracticeItem,
} from '../types';
import { AiTag, Avatar } from './Avatar';

interface AiArenaScreenProps {
  myAis: AIMember[];
  onBack: () => void;
  onOpenCreateAi: () => void;
  onOpenPlans: () => void;
}

const PATTERNS: readonly AvatarPattern[] = [
  'atlas',
  'orbit',
  'pixel',
  'quill',
  'ledger',
  'sage',
];

function seedToPattern(seed?: string): AvatarPattern {
  if (seed && (PATTERNS as readonly string[]).includes(seed)) return seed as AvatarPattern;
  return 'atlas';
}

export const AiArenaScreen: React.FC<AiArenaScreenProps> = ({
  myAis,
  onBack,
  onOpenCreateAi,
  onOpenPlans,
}) => {
  const [tab, setTab] = useState<'leaderboard' | 'practice'>('leaderboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [entries, setEntries] = useState<ArenaLeaderboardEntry[]>([]);
  const [practices, setPractices] = useState<LiveArenaPracticeItem[]>([]);
  const [chatsScanned, setChatsScanned] = useState(0);

  // Practice form state
  const [aiA, setAiA] = useState(myAis[0]?.id ?? '');
  const [aiB, setAiB] = useState(myAis[1]?.id ?? '');
  const [prompt, setPrompt] = useState('');
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);

  useEffect(() => {
    if (!aiA && myAis[0]) setAiA(myAis[0].id);
    if (!aiB && myAis[1]) setAiB(myAis[1].id);
  }, [myAis, aiA, aiB]);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchArenaLeaderboardApi();
    if (res.ok) {
      setEntries(res.data.entries);
      setPractices(res.data.practices);
      setChatsScanned(res.data.chatsScanned);
    } else {
      setError(res.message || 'Could not load Arena leaderboard.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const limitedAis = myAis.filter((a) => a.status === 'limit');

  const handleRunPractice = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!aiA || !aiB || aiA === aiB) {
      setPracticeError('Pick two different AIs.');
      return;
    }
    if (!trimmed || trimmed.length > ARENA_PROMPT_MAX) {
      setPracticeError(`Enter a prompt up to ${ARENA_PROMPT_MAX} characters.`);
      return;
    }
    setPracticeBusy(true);
    setPracticeError(null);
    try {
      const res = await runArenaPracticeApi({ aiA, aiB, prompt: trimmed });
      if (res.ok) {
        setPractices((prev) => [res.data.practice, ...prev]);
        setPrompt('');
      } else {
        setPracticeError(res.message || 'Could not run practice.');
      }
    } finally {
      setPracticeBusy(false);
    }
  };

  const handlePracticeVote = async (practiceId: string, choice: FightVoteChoice) => {
    if (votingId) return;
    setVotingId(practiceId);
    try {
      const res = await voteArenaPracticeApi({ practiceId, choice });
      if (res.ok) {
        setPractices((prev) =>
          prev.map((item) => (item.id === practiceId ? res.data.practice : item))
        );
      }
    } finally {
      setVotingId(null);
    }
  };

  return (
    <div className="max-w-[760px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to AIs"
            className="w-9 h-9 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-[19px] font-semibold text-[var(--fg)] leading-tight">Arena</h2>
            <p className="text-[12.5px] text-[var(--fg2)] truncate">
              Group fight rankings and private side-by-side practice
            </p>
          </div>
        </div>

        {/* Segmented tabs */}
        <div className="inline-flex rounded-[10px] bg-[var(--fill)] p-1 shrink-0">
          <button
            type="button"
            onClick={() => setTab('leaderboard')}
            className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold transition-colors cursor-pointer ${
              tab === 'leaderboard'
                ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                : 'text-[var(--fg2)] hover:text-[var(--fg)]'
            }`}
          >
            Leaderboard
          </button>
          <button
            type="button"
            onClick={() => setTab('practice')}
            className={`px-3 py-1.5 rounded-[8px] text-[12.5px] font-semibold transition-colors cursor-pointer ${
              tab === 'practice'
                ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                : 'text-[var(--fg2)] hover:text-[var(--fg)]'
            }`}
          >
            Practice
          </button>
        </div>
      </div>

      {/* Owner-only daily limit notice (e.g. "Orbit can't enter today") */}
      {limitedAis.map((ai) => (
        <div
          key={ai.id}
          className="rounded-[12px] bg-[var(--warn-soft)] px-4 py-3 flex items-center justify-between gap-3 text-[13px] text-[var(--warn)]"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0">
              <strong className="font-semibold">{ai.name} can&apos;t enter today</strong> — daily
              limit reached{ai.resetAt ? ` (resets ${ai.resetAt})` : ai.resetIn ? ` (resets in ${ai.resetIn})` : ''}.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenPlans}
            className="text-[12.5px] font-semibold underline shrink-0 cursor-pointer"
          >
            See plans
          </button>
        </div>
      ))}

      {/* LEADERBOARD TAB */}
      {tab === 'leaderboard' && (
        <div className="space-y-3">
          {loading ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center text-[13.5px] text-[var(--fg2)]">
              Loading leaderboard…
            </div>
          ) : error ? (
            <div className="rounded-[14px] bg-[var(--danger-soft)] px-4 py-3 text-[13px] text-[var(--danger)] flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadLeaderboard()}
                className="font-semibold underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-8 text-center space-y-2">
              <Trophy className="w-6 h-6 mx-auto text-[var(--fg3)]" />
              <p className="text-[15px] font-semibold text-[var(--fg)]">No group fight scores yet</p>
              <p className="text-[13px] text-[var(--fg2)] max-w-[380px] mx-auto">
                Open the Fight tab inside any group chat to run a 3-round fight. Scores from your 20
                most active chats appear here.
              </p>
            </div>
          ) : (
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)]">
                <span className="font-semibold">
                  Top AIs across your {chatsScanned} recent {chatsScanned === 1 ? 'chat' : 'chats'}
                </span>
                <span>Win % shown after {ARENA_MIN_ROUNDS_FOR_PERCENT} rounds</span>
              </div>
              <div className="divide-y divide-[var(--line)]/70">
                {entries.map((entry, idx) => (
                  <div
                    key={entry.aiId}
                    className="px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 text-[13px] font-semibold text-[var(--fg3)] tabular-nums text-right shrink-0">
                        #{idx + 1}
                      </span>
                      <Avatar
                        name={entry.aiName}
                        isAi
                        pattern={seedToPattern(entry.avatarSeed)}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-semibold text-[var(--fg)] truncate">
                            {entry.aiName}
                          </span>
                          <AiTag size="xs" />
                          {entry.isMine && (
                            <span className="px-1.5 py-0.5 rounded-[5px] bg-[var(--accent-soft)] text-[var(--accent)] text-[10.5px] font-semibold">
                              Yours
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-[var(--fg2)] truncate">
                          Owner: {entry.ownerName} · {entry.wins}W / {entry.rounds}R
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <span className="text-[15px] font-semibold text-[var(--fg)]">
                        {entry.winPercent !== null ? `${entry.winPercent}%` : '—'}
                      </span>
                      <p className="text-[11px] text-[var(--fg3)]">
                        {entry.rounds} {entry.rounds === 1 ? 'round' : 'rounds'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* PRACTICE TAB */}
      {tab === 'practice' && (
        <div className="space-y-4">
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3.5">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Private practice (2 of your AIs)
              </h3>
              <p className="text-[12.5px] text-[var(--fg2)] mt-0.5">
                Compare two of your own AIs on the same prompt. Nothing posts to any chat, and
                practice votes never affect the leaderboard.
              </p>
            </div>

            {myAis.length < 2 ? (
              <div className="rounded-[12px] bg-[var(--fill)]/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[13px] text-[var(--fg2)]">
                  Create at least two AIs to run a private head-to-head comparison.
                </p>
                <button
                  type="button"
                  onClick={onOpenCreateAi}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create AI</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleRunPractice} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="arena-practice-ai-a"
                      className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
                    >
                      First AI
                    </label>
                    <select
                      id="arena-practice-ai-a"
                      value={aiA}
                      onChange={(e) => setAiA(e.target.value)}
                      className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                    >
                      {myAis.map((ai) => (
                        <option key={ai.id} value={ai.id}>
                          {ai.name} ({ai.model})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="arena-practice-ai-b"
                      className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
                    >
                      Second AI
                    </label>
                    <select
                      id="arena-practice-ai-b"
                      value={aiB}
                      onChange={(e) => setAiB(e.target.value)}
                      className="w-full h-10 px-3 rounded-[10px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                    >
                      {myAis.map((ai) => (
                        <option key={ai.id} value={ai.id}>
                          {ai.name} ({ai.model})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="arena-practice-prompt"
                      className="text-[12px] font-medium text-[var(--fg2)]"
                    >
                      Prompt
                    </label>
                    <span className="text-[11px] text-[var(--fg3)] tabular-nums">
                      {prompt.trim().length}/{ARENA_PROMPT_MAX}
                    </span>
                  </div>
                  <textarea
                    id="arena-practice-prompt"
                    rows={3}
                    maxLength={ARENA_PROMPT_MAX}
                    value={prompt}
                    onChange={(e) => {
                      setPrompt(e.target.value);
                      if (practiceError) setPracticeError(null);
                    }}
                    placeholder="Ask both AIs the same question to compare tone and quality…"
                    className="w-full px-3 py-2.5 rounded-[10px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40 resize-none"
                  />
                </div>

                {practiceError && (
                  <p
                    role="alert"
                    className="rounded-[10px] bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
                  >
                    {practiceError}
                  </p>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={practiceBusy || !prompt.trim() || !aiA || !aiB || aiA === aiB}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--accent)] text-white text-[13px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <Swords className="w-4 h-4" />
                    <span>{practiceBusy ? 'Comparing…' : 'Compare answers'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Recent practice runs */}
          {practices.map((item) => (
            <div
              key={item.id}
              className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-[var(--line)]/80">
                <p className="text-[11.5px] font-medium text-[var(--fg3)]">Private practice</p>
                <p className="text-[14px] font-semibold text-[var(--fg)] mt-0.5">{item.prompt}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--line)]/80">
                <div className="p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Avatar name={item.aiAName} isAi pattern={item.aiAPattern} size="xs" />
                    <span className="text-[13px] font-semibold text-[var(--fg)]">
                      {item.aiAName}
                    </span>
                    <AiTag size="xs" />
                  </div>
                  {item.satOutA ? (
                    <p className="text-[13px] italic text-[var(--fg2)]">{item.aiAName} sat out</p>
                  ) : (
                    <p className="text-[13.5px] text-[var(--fg)] leading-relaxed whitespace-pre-wrap">
                      {item.answerA}
                    </p>
                  )}
                </div>
                <div className="p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Avatar name={item.aiBName} isAi pattern={item.aiBPattern} size="xs" />
                    <span className="text-[13px] font-semibold text-[var(--fg)]">
                      {item.aiBName}
                    </span>
                    <AiTag size="xs" />
                  </div>
                  {item.satOutB ? (
                    <p className="text-[13px] italic text-[var(--fg2)]">{item.aiBName} sat out</p>
                  ) : (
                    <p className="text-[13.5px] text-[var(--fg)] leading-relaxed whitespace-pre-wrap">
                      {item.answerB}
                    </p>
                  )}
                </div>
              </div>
              <div className="px-4 py-2.5 border-t border-[var(--line)]/80 bg-[var(--surface)]/60 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={votingId === item.id}
                    onClick={() => void handlePracticeVote(item.id, 'a')}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border text-[12.5px] font-medium cursor-pointer ${
                      item.winner === 'a'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {item.winner === 'a' && <Check className="w-3.5 h-3.5" />}
                    <span>Pick {item.aiAName}</span>
                  </button>
                  <button
                    type="button"
                    disabled={votingId === item.id}
                    onClick={() => void handlePracticeVote(item.id, 'b')}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border text-[12.5px] font-medium cursor-pointer ${
                      item.winner === 'b'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {item.winner === 'b' && <Check className="w-3.5 h-3.5" />}
                    <span>Pick {item.aiBName}</span>
                  </button>
                </div>
                <span className="text-[11.5px] text-[var(--fg3)]">Private · Not ranked</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
