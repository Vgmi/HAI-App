import type { GameResult } from '../../src/types';
import type { GameEngine, MoveValidationResult } from './engine';

export type TicTacToeMark = 'X' | 'O';
export type TicTacToeCell = TicTacToeMark | null;

export interface TicTacToeState {
  players: [string, string];
  cells: TicTacToeCell[];
  turnUid: string | null;
  winningLine: number[] | null;
}

export interface TicTacToePublicState extends Record<string, unknown> {
  cells: TicTacToeCell[];
  marks: Record<string, TicTacToeMark>;
  winningLine: number[] | null;
}

export interface TicTacToeMove {
  cell: number;
}

const WIN_LINES: ReadonlyArray<[number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function evaluateBoard(
  cells: TicTacToeCell[],
  players: [string, string]
): { winnerUid: string | null; winningLine: number[] | null; draw: boolean } {
  for (const [a, b, c] of WIN_LINES) {
    const mark = cells[a];
    if (mark && mark === cells[b] && mark === cells[c]) {
      return {
        winnerUid: mark === 'X' ? players[0] : players[1],
        winningLine: [a, b, c],
        draw: false,
      };
    }
  }
  const draw = cells.every((cell) => cell !== null);
  return { winnerUid: null, winningLine: null, draw };
}

export const tictactoeEngine: GameEngine<
  TicTacToeState,
  TicTacToePublicState,
  TicTacToeMove
> = {
  id: 'tictactoe',
  label: 'Tic-tac-toe',
  minPlayers: 2,
  maxPlayers: 2,

  init(players: string[]): TicTacToeState {
    if (players.length !== 2 || !players[0] || !players[1] || players[0] === players[1]) {
      throw new Error('Tic-tac-toe requires exactly 2 distinct players.');
    }
    return {
      players: [players[0], players[1]],
      cells: Array<TicTacToeCell>(9).fill(null),
      turnUid: players[0], // Starter plays X and moves first
      winningLine: null,
    };
  },

  validateMove(
    state: TicTacToeState,
    uid: string,
    move: unknown
  ): MoveValidationResult<TicTacToeMove> {
    if (!state.players.includes(uid)) {
      return { ok: false, code: 'not_player', message: 'Only the two players can move.' };
    }
    if (this.result(state) !== null || state.turnUid === null) {
      return { ok: false, code: 'game_not_active', message: 'This game is already finished.' };
    }
    if (state.turnUid !== uid) {
      return { ok: false, code: 'not_your_turn', message: 'Wait for your turn.' };
    }

    let rawCell: unknown = null;
    if (typeof move === 'number') {
      rawCell = move;
    } else if (move && typeof move === 'object' && !Array.isArray(move)) {
      const m = move as Record<string, unknown>;
      rawCell = m.cell !== undefined ? m.cell : m.index;
    }

    if (typeof rawCell !== 'number' || !Number.isInteger(rawCell) || rawCell < 0 || rawCell > 8) {
      return { ok: false, code: 'invalid_move', message: 'Choose a valid board square (0–8).' };
    }
    if (state.cells[rawCell] !== null) {
      return { ok: false, code: 'square_occupied', message: 'That square is already taken.' };
    }

    return { ok: true, move: { cell: rawCell } };
  },

  applyMove(state: TicTacToeState, uid: string, move: TicTacToeMove): TicTacToeState {
    const mark: TicTacToeMark = uid === state.players[0] ? 'X' : 'O';
    const nextCells = [...state.cells];
    nextCells[move.cell] = mark;

    const evalAfter = evaluateBoard(nextCells, state.players);
    const finished = Boolean(evalAfter.winnerUid) || evalAfter.draw;
    const otherUid = uid === state.players[0] ? state.players[1] : state.players[0];

    return {
      players: state.players,
      cells: nextCells,
      turnUid: finished ? null : otherUid,
      winningLine: evalAfter.winningLine,
    };
  },

  result(state: TicTacToeState): GameResult | null {
    const evalBoard = evaluateBoard(state.cells, state.players);
    if (evalBoard.winnerUid) {
      return { winnerUid: evalBoard.winnerUid };
    }
    if (evalBoard.draw) {
      return { draw: true };
    }
    return null;
  },

  publicView(state: TicTacToeState): TicTacToePublicState {
    return {
      cells: [...state.cells],
      marks: {
        [state.players[0]]: 'X',
        [state.players[1]]: 'O',
      },
      winningLine: state.winningLine ? [...state.winningLine] : null,
    };
  },

  getTurnUid(state: TicTacToeState): string | null {
    return state.turnUid;
  },

  hydrateState(
    publicState: TicTacToePublicState,
    players: string[],
    turnUid: string | null
  ): TicTacToeState {
    const rawCells = Array.isArray(publicState.cells) ? publicState.cells : [];
    const cells: TicTacToeCell[] = Array.from({ length: 9 }, (_, i) => {
      const c = rawCells[i];
      return c === 'X' || c === 'O' ? c : null;
    });
    const winningLine = Array.isArray(publicState.winningLine)
      ? publicState.winningLine.filter((n): n is number => typeof n === 'number')
      : null;

    return {
      players: [players[0], players[1]],
      cells,
      turnUid,
      winningLine: winningLine && winningLine.length === 3 ? winningLine : null,
    };
  },

  aiPlayer: {
    enabled: false,
  },
};
