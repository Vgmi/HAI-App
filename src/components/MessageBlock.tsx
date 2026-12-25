import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Gamepad2,
  Lock,
  RotateCcw,
  Table2,
  UserPlus,
  Vote,
} from 'lucide-react';
import type { ChatMember, MessageBlock as MessageBlockType } from '../types/hai';
import type { LiveChatGame } from '../types';
import { computeVoteStats, evaluateTicTacToe } from '../utils/haiLogic';
import { SignedMediaImage } from './SignedMediaImage';

interface MessageBlockProps {
  messageId: string;
  block: MessageBlockType;
  isOwn?: boolean;
  currentUid?: string | null;
  canModerateBlock?: boolean;
  humanMembers?: ChatMember[];
  localVotedOptionId?: string | null;
  liveGamesById?: Record<string, LiveChatGame>;
  busyGameId?: string | null;
  onPlayGameMove?: (
    gameId: string,
    move: Record<string, unknown>,
    version: number
  ) => Promise<void> | void;
  onVote: (messageId: string, optionId: string) => void;
  onCloseVote?: (messageId: string) => void;
  onToggleTask: (messageId: string, taskId: string, projectId?: string) => void;
  onAssignTask?: (messageId: string, taskId: string, who: string | null) => void;
  onAgreeDecision?: (messageId: string) => void;
  onPlayTicTacToe: (messageId: string, cellIndex: number) => void;
  onResetTicTacToe: (messageId: string) => void;
  onRevealHiddenById?: (hiddenId: string) => Promise<string | null>;
}

function resolveMemberLabel(
  who: string | null | undefined,
  currentUid: string | null | undefined,
  humanMembers: ChatMember[]
): string | null {
  if (!who) return null;
  if (currentUid && who === currentUid) return 'You';
  const match = humanMembers.find((m) => m.id === who);
  if (match) return match.name.replace(/\s*\(You\)$/, '');
  return who;
}

export const MessageBlock: React.FC<MessageBlockProps> = ({
  messageId,
  block,
  isOwn = false,
  currentUid = null,
  canModerateBlock = false,
  humanMembers = [],
  localVotedOptionId = null,
  liveGamesById,
  busyGameId = null,
  onPlayGameMove,
  onVote,
  onCloseVote,
  onToggleTask,
  onAssignTask,
  onAgreeDecision,
  onPlayTicTacToe,
  onResetTicTacToe,
  onRevealHiddenById,
}) => {
  const [revealed, setRevealed] = useState(false);
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [decrypting, setDecrypting] = useState(false);

  if (block.kind === 'table') {
    return (
      <div className="mt-2 rounded-[12px] border border-[var(--line)] bg-[var(--bg)]/80 overflow-hidden">
        {block.title && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-[var(--line)] text-[11.5px] font-medium text-[var(--fg2)]">
            <Table2 className="w-3.5 h-3.5" strokeWidth={1.8} />
            <span>{block.title}</span>
          </div>
        )}
        <table className="w-full text-[13.5px] border-collapse">
          <thead>
            <tr className="border-b border-[var(--line)] text-[11.5px] text-[var(--fg2)]">
              {block.headers.map((h, i) => (
                <th
                  key={i}
                  className={`py-2 px-3 font-medium ${i === block.headers.length - 1 ? 'text-right' : 'text-left'}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]/60">
            {block.rows.map((row, rIdx) => {
              const isLastHighlight = block.highlightLastRow && rIdx === block.rows.length - 1;
              return (
                <tr
                  key={rIdx}
                  className={isLastHighlight ? 'bg-[var(--fill)]/75 font-semibold text-[var(--fg)]' : 'text-[var(--fg)]'}
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`py-2 px-3 ${
                        cIdx === row.length - 1 ? 'text-right tabular-nums whitespace-nowrap' : ''
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  if (block.kind === 'vote') {
    const { totalVotes, stats } = computeVoteStats(block.options);
    const isClosed = Boolean(block.closed);
    const activeVoteId = block.votedOptionId ?? localVotedOptionId;

    return (
      <div className="w-full min-w-[240px] sm:min-w-[280px]">
        <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--fg2)] mb-1">
          <span className="flex items-center gap-1.5">
            <Vote className="w-3.5 h-3.5" strokeWidth={1.8} />
            <span>{block.subtitle}</span>
          </span>
          {isClosed && (
            <span className="text-[11px] font-semibold text-[var(--fg2)]">Closed</span>
          )}
        </div>
        <p className="text-[15px] font-semibold text-[var(--fg)] leading-snug mb-2.5">
          {block.question}
        </p>
        <div className="space-y-1.5">
          {stats.map((opt) => {
            const selected = activeVoteId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={isClosed}
                onClick={() => onVote(messageId, opt.id)}
                aria-pressed={selected}
                className={`relative w-full text-left rounded-[10px] border overflow-hidden px-3 py-2.5 transition-colors ${
                  isClosed ? 'cursor-default opacity-85' : 'cursor-pointer'
                } ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                    : 'border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)]/60'
                }`}
              >
                <div
                  className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                    selected ? 'bg-[var(--accent)]/15' : 'bg-[var(--fill)]'
                  }`}
                  style={{ width: `${opt.percentage}%` }}
                />
                <div className="relative flex items-center justify-between gap-2 text-[13.5px]">
                  <span className="flex items-center gap-2 font-medium text-[var(--fg)]">
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        selected
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                          : 'border-[var(--fg3)]'
                      }`}
                    >
                      {selected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                    </span>
                    <span>{opt.label}</span>
                  </span>
                  <span className="text-[12.5px] font-semibold tabular-nums text-[var(--fg2)] shrink-0">
                    {opt.percentage}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)] tabular-nums">
          <span>
            {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
            {isClosed
              ? ' · Closed'
              : activeVoteId
                ? ' · You voted'
                : ' · Tap an option to vote'}
          </span>
          {!isClosed && canModerateBlock && onCloseVote && (
            <button
              type="button"
              onClick={() => onCloseVote(messageId)}
              className="text-[12px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] underline-offset-2 hover:underline cursor-pointer shrink-0"
            >
              Close vote
            </button>
          )}
        </div>
      </div>
    );
  }

  if (block.kind === 'tasks') {
    const doneCount = block.items.filter((i) => i.done).length;
    return (
      <div
        className={`mt-2 rounded-[12px] border border-[var(--line)] overflow-hidden min-w-[245px] sm:min-w-[285px] ${
          isOwn ? 'bg-[var(--bg)]/85' : 'bg-[var(--bg)]'
        }`}
      >
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] text-[12px]">
          <span className="font-semibold text-[var(--fg)]">{block.title}</span>
          <span className="text-[var(--fg2)] tabular-nums">
            {doneCount} of {block.items.length}
          </span>
        </div>
        <ul className="divide-y divide-[var(--line)]/60">
          {block.items.map((item) => {
            const rawWho = item.who ?? item.assignee ?? null;
            const assigneeLabel = resolveMemberLabel(rawWho, currentUid, humanMembers);
            const assignedToMe = Boolean(currentUid && rawWho === currentUid);

            return (
              <li
                key={item.id}
                className="px-3 py-2 flex items-center gap-2 hover:bg-[var(--fill)]/50 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onToggleTask(messageId, item.id, block.projectId)}
                  aria-pressed={item.done}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left py-0.5 cursor-pointer"
                >
                  <span
                    className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                      item.done
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'border-[var(--fg3)] bg-transparent'
                    }`}
                  >
                    {item.done && <Check className="w-3 h-3" strokeWidth={3} />}
                  </span>
                  <span
                    className={`text-[13.5px] leading-snug flex-1 min-w-0 ${
                      item.done ? 'line-through text-[var(--fg2)]' : 'text-[var(--fg)]'
                    }`}
                  >
                    {item.title}
                  </span>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {assigneeLabel && !(onAssignTask && currentUid && canModerateBlock && humanMembers.length > 1) && (
                    <span className="text-[11px] font-medium text-[var(--fg2)] max-w-[82px] truncate">
                      {assigneeLabel}
                    </span>
                  )}

                  {onAssignTask && currentUid && (
                    canModerateBlock && humanMembers.length > 1 ? (
                      <select
                        aria-label={`Assign ${item.title}`}
                        value={rawWho ?? ''}
                        onChange={(e) =>
                          onAssignTask(messageId, item.id, e.target.value ? e.target.value : null)
                        }
                        className="h-6 max-w-[92px] rounded-[6px] border border-[var(--line)] bg-[var(--fill)] px-1.5 text-[11px] text-[var(--fg)] cursor-pointer"
                      >
                        <option value="">Unassigned</option>
                        {humanMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id === currentUid ? 'You' : m.name.replace(/\s*\(You\)$/, '')}
                          </option>
                        ))}
                      </select>
                    ) : (
                      (!rawWho || assignedToMe) && (
                        <button
                          type="button"
                          onClick={() =>
                            onAssignTask(messageId, item.id, assignedToMe ? null : currentUid)
                          }
                          aria-label={
                            assignedToMe ? `Unassign ${item.title}` : `Take ${item.title}`
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] border border-[var(--line)] bg-[var(--bg)] hover:bg-[var(--fill)] text-[11px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
                        >
                          {!assignedToMe && <UserPlus className="w-3 h-3" strokeWidth={1.8} />}
                          <span>{assignedToMe ? 'Unassign' : 'Take'}</span>
                        </button>
                      )
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  if (block.kind === 'hidden') {
    const handleToggleReveal = async () => {
      if (revealed) {
        setRevealed(false);
        return;
      }
      if (block.hiddenId && !decryptedText && onRevealHiddenById) {
        setDecrypting(true);
        const plain = await onRevealHiddenById(block.hiddenId);
        setDecrypting(false);
        if (plain !== null) {
          setDecryptedText(plain);
          setRevealed(true);
        }
        return;
      }
      setRevealed(true);
    };

    const previewLen = block.previewLength ?? block.sealed?.previewLength ?? Math.max(8, block.secretText.length);
    const displaySecret = revealed
      ? decryptedText ?? block.secretText
      : block.hiddenId || block.sealed
        ? '•'.repeat(Math.max(8, Math.min(24, previewLen)))
        : block.secretText;

    return (
      <div className="min-w-[240px] sm:min-w-[275px]">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg2)] mb-1.5">
          <Lock className="w-3.5 h-3.5" strokeWidth={1.9} />
          <span>{block.label}</span>
        </div>
        <button
          type="button"
          disabled={decrypting}
          onClick={() => void handleToggleReveal()}
          aria-expanded={revealed}
          className="w-full text-left rounded-[10px] border border-[var(--line)] bg-[var(--fill)]/80 hover:bg-[var(--fill)] px-3 py-2.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`font-mono-num text-[13.5px] text-[var(--fg)] transition-all duration-200 ${
                revealed ? 'blur-0 select-all' : 'blur-[5px] select-none'
              }`}
            >
              {decrypting ? 'Loading…' : displaySecret}
            </span>
            <span className="text-[var(--fg2)] shrink-0" aria-hidden="true">
              {revealed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </span>
          </div>
        </button>
        <p className="mt-1.5 text-[11.5px] text-[var(--fg2)]">
          {revealed ? 'Tap to hide' : 'Tap to reveal'} · AIs can’t read hidden text
        </p>
      </div>
    );
  }

  if (block.kind === 'decision') {
    const totalNeeded = Math.max(1, block.of ?? block.totalCount ?? 1);
    const agreedCount = block.agreeUids ? block.agreeUids.length : block.agreedCount;
    const isDecided = Boolean(block.decided) || agreedCount >= totalNeeded;
    const alreadyAgreed = Boolean(currentUid && block.agreeUids?.includes(currentUid));

    return (
      <div className="min-w-[245px] sm:min-w-[285px] rounded-[12px] border border-[var(--line)] bg-[var(--fill)]/55 p-3">
        <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-[var(--fg)] mb-1">
          <span className="flex items-center gap-1.5">
            <CheckCircle2
              className={`w-3.5 h-3.5 ${isDecided ? 'text-[var(--accent)]' : 'text-[var(--fg)]'}`}
              strokeWidth={2}
            />
            <span>{isDecided ? 'Decided' : 'Decision'}</span>
          </span>
          <span className="text-[11px] font-medium text-[var(--fg2)] tabular-nums">
            {agreedCount} of {totalNeeded}
          </span>
        </div>
        <p className="text-[14.5px] font-medium text-[var(--fg)] leading-snug">
          {block.statement}
        </p>
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <p className="text-[12px] text-[var(--fg2)] tabular-nums">
            Agreed by {agreedCount} of {totalNeeded} · proposed by {block.proposedBy}
          </p>
          {onAgreeDecision && (
            <button
              type="button"
              disabled={alreadyAgreed || isDecided}
              onClick={() => onAgreeDecision(messageId)}
              aria-label={`Agree with decision: ${block.statement}`}
              className={`px-2.5 py-1 rounded-[7px] text-[12px] font-semibold transition-colors shrink-0 ${
                alreadyAgreed || isDecided
                  ? 'bg-[var(--fill)] text-[var(--fg2)] cursor-default'
                  : 'bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer'
              }`}
            >
              {isDecided ? 'Decided' : alreadyAgreed ? 'Agreed' : 'Agree'}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (block.kind === 'game') {
    const game = liveGamesById?.[block.gameId];

    if (!game) {
      return (
        <div className="min-w-[235px] sm:min-w-[270px] rounded-[12px] border border-[var(--line)] bg-[var(--bg)]/80 p-3">
          <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--fg2)]">
            <span className="flex items-center gap-1.5 font-medium min-w-0">
              <Gamepad2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
              <span className="truncate">{block.title}</span>
            </span>
            <span className="shrink-0">Loading…</span>
          </div>
        </div>
      );
    }

    const resolvePlayerShortName = (uid: string, allowYou = true): string => {
      if (allowYou && currentUid && uid === currentUid) return 'You';
      const stored = game.playerNames?.[uid];
      if (stored && stored.trim()) return stored.trim();
      const member = humanMembers.find((m) => m.id === uid);
      if (member) return member.name.replace(/\s*\(You\)$/, '').split(/\s+/)[0] || member.name;
      return 'Player';
    };

    const p0 = game.players[0] || '';
    const p1 = game.players[1] || '';
    const p0Name = resolvePlayerShortName(p0, true);
    const p1Name = resolvePlayerShortName(p1, true);
    const isPlayer = Boolean(currentUid && game.players.includes(currentUid));
    const isMyTurn = Boolean(
      currentUid && game.status === 'active' && game.turnUid === currentUid
    );
    const isBusy = busyGameId === game.id;

    let statusText = 'Active';
    if (game.status === 'expired') {
      statusText = 'Expired';
    } else if (game.status === 'done') {
      if (game.result?.winnerUid) {
        statusText =
          currentUid && game.result.winnerUid === currentUid
            ? 'You won'
            : `${resolvePlayerShortName(game.result.winnerUid, false)} won`;
      } else {
        statusText = 'Draw';
      }
    } else if (game.turnUid) {
      statusText =
        currentUid && game.turnUid === currentUid
          ? 'Your turn'
          : `${resolvePlayerShortName(game.turnUid, false)}’s turn`;
    }

    if (game.type === 'rps') {
      const scores = (game.state.scores as Record<string, number> | undefined) ?? {};
      const round = typeof game.state.round === 'number' ? game.state.round : 1;
      const bestOf = typeof game.state.bestOf === 'number' ? game.state.bestOf : 3;
      const lockedUids = Array.isArray(game.state.lockedUids)
        ? (game.state.lockedUids as string[])
        : [];
      const rounds = Array.isArray(game.state.rounds)
        ? (game.state.rounds as Array<{
            round: number;
            choices: Record<string, string>;
            winnerUid: string | null;
          }>)
        : [];
      const myChoiceLocked = Boolean(currentUid && lockedUids.includes(currentUid));
      const otherUid = currentUid === p0 ? p1 : p0;
      const choiceLabels: Record<string, string> = {
        rock: 'Rock',
        paper: 'Paper',
        scissors: 'Scissors',
      };

      return (
        <div className="min-w-[245px] sm:min-w-[285px]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)] min-w-0">
              <Gamepad2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
              <span className="truncate">{game.title}</span>
            </div>
            <span
              className={`text-[12px] font-semibold whitespace-nowrap shrink-0 ${
                game.status === 'expired' ? 'text-[var(--fg2)]' : 'text-[var(--accent)]'
              }`}
            >
              {statusText}
            </span>
          </div>

          <div className="rounded-[10px] border border-[var(--line)] bg-[var(--bg)] px-3 py-2 flex items-center justify-between text-[13px] tabular-nums">
            <span className="font-medium text-[var(--fg)] truncate">{p0Name}</span>
            <span className="font-bold text-[var(--fg)] px-2">
              {scores[p0] ?? 0} – {scores[p1] ?? 0}
            </span>
            <span className="font-medium text-[var(--fg)] truncate">{p1Name}</span>
          </div>

          <p className="mt-1.5 text-[11.5px] text-[var(--fg2)]">
            Best of {bestOf} · Round {round}
            {!isPlayer && game.status === 'active' ? ' · Watching' : ''}
          </p>

          {game.status === 'active' && (
            <div className="mt-2.5">
              {isMyTurn ? (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['rock', 'paper', 'scissors'] as const).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        disabled={isBusy || !onPlayGameMove}
                        onClick={() => void onPlayGameMove?.(game.id, { choice }, game.version)}
                        className="h-9 rounded-[9px] border border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 text-[12.5px] font-semibold text-[var(--fg)] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {choiceLabels[choice]}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-[var(--fg2)]">
                    Your pick stays hidden until both players move.
                  </p>
                </>
              ) : isPlayer && myChoiceLocked ? (
                <div className="rounded-[9px] bg-[var(--fill)]/75 px-3 py-2 text-[12px] text-[var(--fg2)]">
                  Choice locked · waiting for {resolvePlayerShortName(otherUid, false)}
                </div>
              ) : isPlayer ? (
                <div className="rounded-[9px] bg-[var(--fill)]/75 px-3 py-2 text-[12px] text-[var(--fg2)]">
                  Waiting for {resolvePlayerShortName(game.turnUid || otherUid, false)} to pick…
                </div>
              ) : null}
            </div>
          )}

          {rounds.length > 0 && (
            <div className="mt-2.5 pt-2 border-t border-[var(--line)]/70 space-y-1">
              {rounds.map((r) => (
                <div
                  key={r.round}
                  className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--fg2)]"
                >
                  <span className="truncate">
                    R{r.round}: {choiceLabels[r.choices[p0]] ?? r.choices[p0]} vs{' '}
                    {choiceLabels[r.choices[p1]] ?? r.choices[p1]}
                  </span>
                  <span className="font-medium text-[var(--fg)] shrink-0">
                    {r.winnerUid
                      ? `${resolvePlayerShortName(r.winnerUid, true)} +1`
                      : 'Tie'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    // Live server-refereed Tic-tac-toe
    const rawCells = Array.isArray(game.state.cells) ? game.state.cells : [];
    const cells: Array<'X' | 'O' | null> = Array.from({ length: 9 }, (_, i) => {
      const c = rawCells[i];
      return c === 'X' || c === 'O' ? c : null;
    });
    const winningLine = Array.isArray(game.state.winningLine)
      ? (game.state.winningLine as number[])
      : null;

    return (
      <div className="min-w-[235px] sm:min-w-[265px]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)] min-w-0">
            <Gamepad2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
            <span className="truncate">{game.title}</span>
          </div>
          <span
            className={`text-[12px] font-semibold whitespace-nowrap shrink-0 ${
              game.status === 'expired' ? 'text-[var(--fg2)]' : 'text-[var(--accent)]'
            }`}
          >
            {statusText}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 w-[174px] mx-auto my-2">
          {cells.map((cell, idx) => {
            const isWinCell = winningLine?.includes(idx) ?? false;
            const canClick =
              !cell && game.status === 'active' && isMyTurn && !isBusy && Boolean(onPlayGameMove);
            return (
              <button
                key={idx}
                type="button"
                disabled={!canClick}
                onClick={() => void onPlayGameMove?.(game.id, { cell: idx }, game.version)}
                aria-label={`Tic-tac-toe square ${idx + 1}${cell ? `, ${cell}` : ', empty'}`}
                className={`h-[54px] rounded-[10px] border text-[20px] font-bold flex items-center justify-center transition-colors ${
                  isWinCell
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'bg-[var(--bg)] border-[var(--line)] hover:bg-[var(--fill)]/80'
                } ${cell === 'O' ? 'text-[var(--accent)]' : 'text-[var(--fg)]'} ${
                  canClick ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                {cell ?? ''}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[12px] text-[var(--fg2)] mt-2 pt-2 border-t border-[var(--line)]/70">
          <span>X · {p0Name}</span>
          {!isPlayer && game.status === 'active' && (
            <span className="text-[11px] font-medium text-[var(--fg3)]">Watching</span>
          )}
          <span>O · {p1Name}</span>
        </div>
      </div>
    );
  }

  if (block.kind === 'tictactoe') {
    const result = evaluateTicTacToe(block.cells);
    const turnName = result.nextTurn === 'X' ? block.playerX : block.playerO;
    const statusText = result.winner
      ? `${result.winner === 'X' ? block.playerX : block.playerO} won`
      : result.isDraw
        ? 'Draw'
        : `${turnName}’s turn`;

    return (
      <div className="min-w-[235px] sm:min-w-[260px]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--fg2)] min-w-0">
            <Gamepad2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
            <span className="truncate">{block.title}</span>
          </div>
          <span className="text-[12px] font-semibold text-[var(--accent)] whitespace-nowrap shrink-0">
            {statusText}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5 w-[174px] mx-auto my-2">
          {block.cells.map((cell, idx) => {
            const isWinCell = result.winningLine?.includes(idx) ?? false;
            return (
              <button
                key={idx}
                type="button"
                disabled={Boolean(cell || result.winner || result.isDraw)}
                onClick={() => onPlayTicTacToe(messageId, idx)}
                aria-label={`Tic-tac-toe square ${idx + 1}${cell ? `, ${cell}` : ', empty'}`}
                className={`h-[54px] rounded-[10px] border text-[20px] font-bold flex items-center justify-center transition-colors ${
                  isWinCell
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                    : 'bg-[var(--bg)] border-[var(--line)] hover:bg-[var(--fill)]/80'
                } ${
                  cell === 'O' ? 'text-[var(--accent)]' : 'text-[var(--fg)]'
                } ${!cell && !result.winner && !result.isDraw ? 'cursor-pointer' : 'cursor-default'}`}
              >
                {cell ?? ''}
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[12px] text-[var(--fg2)] mt-2 pt-2 border-t border-[var(--line)]/70">
          <span>X · {block.playerX}</span>
          {(result.winner || result.isDraw) && (
            <button
              type="button"
              onClick={() => onResetTicTacToe(messageId)}
              className="inline-flex items-center gap-1 text-[var(--accent)] font-medium hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Rematch</span>
            </button>
          )}
          <span>O · {block.playerO}</span>
        </div>
      </div>
    );
  }

  if (block.kind === 'files') {
    return (
      <div className="space-y-1.5 min-w-[235px]">
        {block.files.map((file) => (
          <div
            key={file.id}
            className="flex items-center gap-2.5 p-2.5 rounded-[10px] border border-[var(--line)] bg-[var(--bg)]"
          >
            <div className="w-9 h-9 rounded-[8px] bg-[var(--fill)] flex items-center justify-center text-[var(--fg2)] shrink-0">
              <FileText className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-medium text-[var(--fg)] truncate">{file.name}</p>
              <p className="text-[11.5px] text-[var(--fg2)] tabular-nums">
                {file.size} · {file.type}
              </p>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (block.kind === 'image') {
    return (
      <SignedMediaImage
        mediaId={block.mediaId}
        w={block.w}
        h={block.h}
        chatId={block.chatId}
        alt={block.alt}
      />
    );
  }

  return null;
};
