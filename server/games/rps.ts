import type { GameResult } from '../../src/types';
import type { GameEngine, MoveValidationResult } from './engine';

export type RpsChoice = 'rock' | 'paper' | 'scissors';

export const RPS_CHOICES: readonly RpsChoice[] = ['rock', 'paper', 'scissors'] as const;
export const RPS_BEST_OF = 3;
export const RPS_WINS_NEEDED = 2;

export interface RpsCompletedRound {
  round: number;
  choices: Record<string, RpsChoice>;
  winnerUid: string | null; // null = tie round
}

export interface RpsState {
  players: [string, string];
  round: number;
  scores: Record<string, number>;
  rounds: RpsCompletedRound[];
  /** Hidden in-round choices; NEVER exposed in publicView() until both players have moved. */
  pendingChoices: Partial<Record<string, RpsChoice>>;
  turnUid: string | null;
}

export interface RpsPublicState extends Record<string, unknown> {
  bestOf: number;
  winsNeeded: number;
  round: number;
  scores: Record<string, number>;
  /** UIDs that have locked in a secret choice for the current round (choice itself is hidden). */
  lockedUids: string[];
  rounds: RpsCompletedRound[];
}

export interface RpsMove {
  choice: RpsChoice;
}

function isRpsChoice(value: unknown): value is RpsChoice {
  return value === 'rock' || value === 'paper' || value === 'scissors';
}

function resolveRpsRoundWinner(
  p0: string,
  c0: RpsChoice,
  p1: string,
  c1: RpsChoice
): string | null {
  if (c0 === c1) return null;
  if (
    (c0 === 'rock' && c1 === 'scissors') ||
    (c0 === 'scissors' && c1 === 'paper') ||
    (c0 === 'paper' && c1 === 'rock')
  ) {
    return p0;
  }
  return p1;
}

export const rpsEngine: GameEngine<RpsState, RpsPublicState, RpsMove> = {
  id: 'rps',
  label: 'Rock Paper Scissors',
  minPlayers: 2,
  maxPlayers: 2,

  init(players: string[]): RpsState {
    if (players.length !== 2 || !players[0] || !players[1] || players[0] === players[1]) {
      throw new Error('Rock Paper Scissors requires exactly 2 distinct players.');
    }
    return {
      players: [players[0], players[1]],
      round: 1,
      scores: {
        [players[0]]: 0,
        [players[1]]: 0,
      },
      rounds: [],
      pendingChoices: {},
      turnUid: players[0],
    };
  },

  validateMove(
    state: RpsState,
    uid: string,
    move: unknown
  ): MoveValidationResult<RpsMove> {
    if (!state.players.includes(uid)) {
      return { ok: false, code: 'not_player', message: 'Only the two players can move.' };
    }
    if (this.result(state) !== null || state.turnUid === null) {
      return { ok: false, code: 'game_not_active', message: 'This game is already finished.' };
    }
    if (state.turnUid !== uid) {
      return { ok: false, code: 'not_your_turn', message: 'Wait for your turn.' };
    }
    if (state.pendingChoices[uid]) {
      return {
        ok: false,
        code: 'already_moved',
        message: 'You already locked in your choice for this round.',
      };
    }

    let rawChoice: unknown = null;
    if (typeof move === 'string') {
      rawChoice = move.trim().toLowerCase();
    } else if (move && typeof move === 'object' && !Array.isArray(move)) {
      const m = move as Record<string, unknown>;
      rawChoice = typeof m.choice === 'string' ? m.choice.trim().toLowerCase() : null;
    }

    if (!isRpsChoice(rawChoice)) {
      return {
        ok: false,
        code: 'invalid_move',
        message: 'Choice must be rock, paper, or scissors.',
      };
    }

    return { ok: true, move: { choice: rawChoice } };
  },

  applyMove(state: RpsState, uid: string, move: RpsMove): RpsState {
    const [p0, p1] = state.players;
    const otherUid = uid === p0 ? p1 : p0;
    const nextPending: Partial<Record<string, RpsChoice>> = {
      ...state.pendingChoices,
      [uid]: move.choice,
    };

    const c0 = nextPending[p0];
    const c1 = nextPending[p1];

    // First mover in the round: store choice in secrets only, pass turn to the opponent
    if (!c0 || !c1) {
      return {
        ...state,
        pendingChoices: nextPending,
        turnUid: otherUid,
      };
    }

    // Second mover completes the round: reveal both choices, score, and clear pending secrets
    const roundWinner = resolveRpsRoundWinner(p0, c0, p1, c1);
    const nextScores: Record<string, number> = {
      [p0]: state.scores[p0] ?? 0,
      [p1]: state.scores[p1] ?? 0,
    };
    if (roundWinner) {
      nextScores[roundWinner] = (nextScores[roundWinner] ?? 0) + 1;
    }

    const completedRound: RpsCompletedRound = {
      round: state.round,
      choices: {
        [p0]: c0,
        [p1]: c1,
      },
      winnerUid: roundWinner,
    };

    const nextRounds = [...state.rounds, completedRound];
    const matchWinner =
      nextScores[p0] >= RPS_WINS_NEEDED
        ? p0
        : nextScores[p1] >= RPS_WINS_NEEDED
          ? p1
          : null;

    const nextRoundNum = state.round + 1;
    // Alternate who picks first each round so neither player always goes second
    const nextStarter = nextRoundNum % 2 === 1 ? p0 : p1;

    return {
      players: state.players,
      round: matchWinner ? state.round : nextRoundNum,
      scores: nextScores,
      rounds: nextRounds,
      pendingChoices: {},
      turnUid: matchWinner ? null : nextStarter,
    };
  },

  result(state: RpsState): GameResult | null {
    const [p0, p1] = state.players;
    if ((state.scores[p0] ?? 0) >= RPS_WINS_NEEDED) {
      return { winnerUid: p0 };
    }
    if ((state.scores[p1] ?? 0) >= RPS_WINS_NEEDED) {
      return { winnerUid: p1 };
    }
    return null;
  },

  publicView(state: RpsState): RpsPublicState {
    // CRITICAL: NEVER include pendingChoices values in publicView; only reveal which UIDs locked in
    const lockedUids = state.players.filter((uid) => Boolean(state.pendingChoices[uid]));
    return {
      bestOf: RPS_BEST_OF,
      winsNeeded: RPS_WINS_NEEDED,
      round: state.round,
      scores: {
        [state.players[0]]: state.scores[state.players[0]] ?? 0,
        [state.players[1]]: state.scores[state.players[1]] ?? 0,
      },
      lockedUids,
      rounds: state.rounds.map((r) => ({
        round: r.round,
        choices: { ...r.choices },
        winnerUid: r.winnerUid,
      })),
    };
  },

  getTurnUid(state: RpsState): string | null {
    return state.turnUid;
  },

  extractSecrets(state: RpsState): Record<string, Record<string, unknown> | null> {
    const out: Record<string, Record<string, unknown> | null> = {};
    for (const uid of state.players) {
      const pending = state.pendingChoices[uid];
      out[uid] = pending ? { choice: pending, round: state.round } : null;
    }
    return out;
  },

  hydrateState(
    publicState: RpsPublicState,
    players: string[],
    turnUid: string | null,
    secrets: Record<string, Record<string, unknown>>
  ): RpsState {
    const [p0, p1] = [players[0], players[1]];
    const rawScores = (publicState.scores ?? {}) as Record<string, unknown>;
    const scores: Record<string, number> = {
      [p0]: typeof rawScores[p0] === 'number' ? (rawScores[p0] as number) : 0,
      [p1]: typeof rawScores[p1] === 'number' ? (rawScores[p1] as number) : 0,
    };
    const rounds: RpsCompletedRound[] = Array.isArray(publicState.rounds)
      ? (publicState.rounds as RpsCompletedRound[])
      : [];
    const round = typeof publicState.round === 'number' && publicState.round >= 1 ? publicState.round : 1;

    const pendingChoices: Partial<Record<string, RpsChoice>> = {};
    for (const uid of [p0, p1]) {
      const secretDoc = secrets[uid];
      if (secretDoc && isRpsChoice(secretDoc.choice)) {
        pendingChoices[uid] = secretDoc.choice;
      }
    }

    return {
      players: [p0, p1],
      round,
      scores,
      rounds,
      pendingChoices,
      turnUid,
    };
  },

  aiPlayer: {
    enabled: false,
  },
};
