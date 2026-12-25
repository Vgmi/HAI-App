import {
  GAME_IDLE_HOURS,
  GAME_MOVE_MAX_BYTES,
  GAME_TITLE_MAX_CHARS,
} from '../../src/config';
import type { GameResult } from '../../src/types';

export type MoveValidationResult<TMove> =
  | { ok: true; move: TMove }
  | { ok: false; code: string; message: string };

/**
 * Future AI player hook (Task 19: kept in the engine interface, never enabled in this version).
 */
export interface GameAiPlayerHook<TPublicState, TMove> {
  enabled: false;
  chooseMove?: (publicState: TPublicState, aiUid: string) => TMove;
}

/**
 * Server-authoritative game engine interface (Task 19).
 * Adding a new game only requires adding a new module that registers with registerGameEngine().
 */
export interface GameEngine<
  TState = Record<string, unknown>,
  TPublicState extends Record<string, unknown> = Record<string, unknown>,
  TMove = unknown,
> {
  id: string;
  label: string;
  minPlayers: number;
  maxPlayers: number;
  init(players: string[]): TState;
  validateMove(state: TState, uid: string, move: unknown): MoveValidationResult<TMove>;
  applyMove(state: TState, uid: string, move: TMove): TState;
  result(state: TState): GameResult | null;
  publicView(state: TState): TPublicState;
  getTurnUid(state: TState): string | null;
  /**
   * Optional hidden-information hooks for games like Rock Paper Scissors.
   * Returned map entries with non-null objects are written to
   * chats/{chatId}/games/{gameId}/secrets/{uid}; null entries delete the secret doc.
   */
  extractSecrets?(state: TState): Record<string, Record<string, unknown> | null>;
  hydrateState?(
    publicState: TPublicState,
    players: string[],
    turnUid: string | null,
    secrets: Record<string, Record<string, unknown>>
  ): TState;
  /** Future AI player hook (disabled in this version). */
  aiPlayer?: GameAiPlayerHook<TPublicState, TMove>;
}

const registry = new Map<string, GameEngine<any, any, any>>();

export function registerGameEngine<
  TState,
  TPublicState extends Record<string, unknown>,
  TMove,
>(engine: GameEngine<TState, TPublicState, TMove>): void {
  registry.set(engine.id, engine);
}

export function getGameEngine(type: string): GameEngine<any, any, any> | null {
  return registry.get(type) ?? null;
}

export function listGameEngines(): Array<{
  id: string;
  label: string;
  minPlayers: number;
  maxPlayers: number;
}> {
  return Array.from(registry.values()).map((e) => ({
    id: e.id,
    label: e.label,
    minPlayers: e.minPlayers,
    maxPlayers: e.maxPlayers,
  }));
}

/**
 * Checks that a serialized move payload is strictly under GAME_MOVE_MAX_BYTES (200 bytes).
 */
export function isMoveUnderByteLimit(
  move: unknown,
  maxBytes: number = GAME_MOVE_MAX_BYTES
): boolean {
  if (move === undefined) return false;
  try {
    const serialized = JSON.stringify(move);
    if (typeof serialized !== 'string') return false;
    return Buffer.byteLength(serialized, 'utf8') < maxBytes;
  } catch {
    return false;
  }
}

/**
 * Pure check for Task 19 tick expiry: games idle for >= GAME_IDLE_HOURS (24h) expire.
 */
export function isGameIdleExpired(
  updatedAtMs: number | null,
  nowMs: number,
  idleHours: number = GAME_IDLE_HOURS
): boolean {
  if (updatedAtMs === null || !Number.isFinite(updatedAtMs)) return false;
  return nowMs - updatedAtMs >= idleHours * 60 * 60 * 1000;
}

/**
 * Formats the default game title from the starter's view, e.g. 'Tic-tac-toe · you vs Daniel'.
 */
export function buildDefaultGameTitle(
  engineLabel: string,
  opponentDisplayName: string
): string {
  const cleanOpponent =
    opponentDisplayName.trim().split(/\s+/)[0] || opponentDisplayName.trim() || 'Opponent';
  const raw = `${engineLabel} · you vs ${cleanOpponent}`;
  return raw.slice(0, GAME_TITLE_MAX_CHARS);
}

export function formatShortPlayerName(displayName: string | null | undefined, fallback = 'Player'): string {
  const trimmed = (displayName || '').trim();
  if (!trimmed) return fallback;
  return trimmed.split(/\s+/)[0] || trimmed;
}
