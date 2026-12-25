import { registerGameEngine } from './engine';
import { tictactoeEngine } from './tictactoe';
import { rpsEngine } from './rps';

// Register built-in Task 19 game engines. Adding a new game later only requires
// adding a new engine file and registering it here.
registerGameEngine(tictactoeEngine);
registerGameEngine(rpsEngine);

export {
  buildDefaultGameTitle,
  formatShortPlayerName,
  getGameEngine,
  isGameIdleExpired,
  isMoveUnderByteLimit,
  listGameEngines,
  registerGameEngine,
  type GameAiPlayerHook,
  type GameEngine,
  type MoveValidationResult,
} from './engine';
export { tictactoeEngine, type TicTacToeMove, type TicTacToePublicState, type TicTacToeState } from './tictactoe';
export {
  RPS_BEST_OF,
  RPS_CHOICES,
  RPS_WINS_NEEDED,
  rpsEngine,
  type RpsChoice,
  type RpsCompletedRound,
  type RpsMove,
  type RpsPublicState,
  type RpsState,
} from './rps';
