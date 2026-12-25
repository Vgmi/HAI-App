import {
  ARENA_LEADERBOARD_CACHE_MS,
  ARENA_MIN_ROUNDS_FOR_PERCENT,
  ARENA_PROMPT_MAX,
  FIGHT_MIN_HUMAN_MEMBERS,
  FIGHT_QUESTION_MAX,
  FIGHT_ROUND_MINUTES,
  FIGHT_ROUNDS,
  FIGHTS_ACTIVE_PER_CHAT,
  ONLINE_WINDOW_SECONDS,
} from '../../src/config';
import type {
  ArenaLeaderboardEntry,
  FightRoundStatus,
  FightRoundTallyView,
  FightVoteChoice,
  FightWinner,
} from '../../src/types';

export interface CleanedPromptResult {
  ok: true;
  text: string;
}

export interface CleanedPromptError {
  ok: false;
  code: 'invalid_question';
  message: string;
}

/**
 * Strips control characters, collapses excessive whitespace, and enforces max length.
 */
export function cleanFightQuestion(
  raw: unknown,
  maxChars: number = FIGHT_QUESTION_MAX
): CleanedPromptResult | CleanedPromptError {
  if (typeof raw !== 'string') {
    return { ok: false, code: 'invalid_question', message: 'Question is required.' };
  }
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return { ok: false, code: 'invalid_question', message: 'Please enter a question.' };
  }
  if (cleaned.length > maxChars) {
    return {
      ok: false,
      code: 'invalid_question',
      message: `Text must be at most ${maxChars} characters.`,
    };
  }
  return { ok: true, text: cleaned };
}

export function cleanArenaPrompt(raw: unknown): CleanedPromptResult | CleanedPromptError {
  return cleanFightQuestion(raw, ARENA_PROMPT_MAX);
}

/**
 * Task 13 owner-active check: owner heartbeat within ONLINE_WINDOW_SECONDS.
 */
export function isOwnerActiveForFight(lastActiveAtMs: number | null | undefined, nowMs: number): boolean {
  if (typeof lastActiveAtMs !== 'number' || !Number.isFinite(lastActiveAtMs)) return false;
  return nowMs - lastActiveAtMs <= ONLINE_WINDOW_SECONDS * 1000;
}

export interface StartFightEligibilityInput {
  chatKind: 'dm' | 'group' | 'ai';
  allowFights: boolean;
  humanMemberUids: string[];
  activeLiveFightsCount: number;
  aiA: string;
  aiB: string;
  aiAActive: boolean;
  aiBActive: boolean;
  aiAOwnerActive: boolean;
  aiBOwnerActive: boolean;
}

export interface StartFightCheckResult {
  allowed: boolean;
  code?:
    | 'not_a_group'
    | 'fights_disabled'
    | 'group_too_small'
    | 'fight_already_live'
    | 'same_ai'
    | 'ai_not_active'
    | 'owner_offline';
  message?: string;
}

export function evaluateStartFightEligibility(
  input: StartFightEligibilityInput
): StartFightCheckResult {
  if (input.chatKind !== 'group') {
    return {
      allowed: false,
      code: 'not_a_group',
      message: 'Fights are only available in group chats.',
    };
  }
  if (!input.allowFights) {
    return {
      allowed: false,
      code: 'fights_disabled',
      message: 'Fights are turned off in this group’s rules.',
    };
  }
  const uniqueHumans = new Set(input.humanMemberUids.filter(Boolean));
  if (uniqueHumans.size < FIGHT_MIN_HUMAN_MEMBERS) {
    return {
      allowed: false,
      code: 'group_too_small',
      message: `A group needs at least ${FIGHT_MIN_HUMAN_MEMBERS} human members to run a fight.`,
    };
  }
  if (input.activeLiveFightsCount >= FIGHTS_ACTIVE_PER_CHAT) {
    return {
      allowed: false,
      code: 'fight_already_live',
      message: 'A fight is already live in this chat.',
    };
  }
  if (!input.aiA || !input.aiB || input.aiA === input.aiB) {
    return {
      allowed: false,
      code: 'same_ai',
      message: 'Pick two different active AIs for the fight.',
    };
  }
  if (!input.aiAActive || !input.aiBActive) {
    return {
      allowed: false,
      code: 'ai_not_active',
      message: 'Both AIs must be active in this chat.',
    };
  }
  if (!input.aiAOwnerActive || !input.aiBOwnerActive) {
    return {
      allowed: false,
      code: 'owner_offline',
      message: 'Both AI owners need to be online to run a fight round.',
    };
  }
  return { allowed: true };
}

/**
 * Returns unique human members eligible to vote (excludes the owners of aiA and aiB).
 */
export function computeEligibleFightVoters(
  humanMemberUids: string[],
  aiAOwnerId: string,
  aiBOwnerId: string
): string[] {
  const seen = new Set<string>();
  const eligible: string[] = [];
  for (const uid of humanMemberUids) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    if (uid === aiAOwnerId || uid === aiBOwnerId) continue;
    eligible.push(uid);
  }
  return eligible;
}

export function isOwnerOfFightAi(uid: string, aiAOwnerId: string, aiBOwnerId: string): boolean {
  return uid === aiAOwnerId || uid === aiBOwnerId;
}

export function computeRoundEndsAtMs(nowMs: number): number {
  return nowMs + FIGHT_ROUND_MINUTES * 60 * 1000;
}

export function isRoundExpired(endsAtMs: number, nowMs: number): boolean {
  return nowMs >= endsAtMs;
}

export function shouldCloseFightRound(params: {
  votedCount: number;
  eligibleCount: number;
  endsAtMs: number;
  nowMs: number;
  satOutA?: boolean;
  satOutB?: boolean;
}): boolean {
  if (params.satOutA && params.satOutB) return true;
  if (isRoundExpired(params.endsAtMs, params.nowMs)) return true;
  if (params.eligibleCount <= 0) return true;
  if (params.votedCount >= params.eligibleCount) return true;
  return false;
}

export function computeFightRoundWinner(votesA: number, votesB: number): Exclude<FightWinner, null> {
  if (votesA > votesB) return 'a';
  if (votesB > votesA) return 'b';
  return 'draw';
}

/**
 * Tally is revealed ONLY when the round is closed or the caller has already voted.
 */
export function canSeeRoundTally(status: FightRoundStatus, userVote: FightVoteChoice | null): boolean {
  return status === 'closed' || userVote !== null;
}

export function buildVisibleRoundTally(
  status: FightRoundStatus,
  userVote: FightVoteChoice | null,
  rawA: number,
  rawB: number
): FightRoundTallyView | null {
  if (!canSeeRoundTally(status, userVote)) return null;
  const a = Math.max(0, Math.floor(rawA));
  const b = Math.max(0, Math.floor(rawB));
  return { a, b, total: a + b };
}

export function isFinalFightRound(roundNumber: number, totalRounds: number = FIGHT_ROUNDS): boolean {
  return roundNumber >= totalRounds;
}

/**
 * Returns integer win percentage (0..100) ONLY when rounds >= ARENA_MIN_ROUNDS_FOR_PERCENT (3).
 */
export function computeArenaWinPercent(wins: number, rounds: number): number | null {
  if (rounds < ARENA_MIN_ROUNDS_FOR_PERCENT || rounds <= 0) return null;
  return Math.round((Math.max(0, wins) / rounds) * 100);
}

export function isArenaCacheFresh(computedAtMs: number | null | undefined, nowMs: number): boolean {
  if (typeof computedAtMs !== 'number' || !Number.isFinite(computedAtMs)) return false;
  return nowMs - computedAtMs < ARENA_LEADERBOARD_CACHE_MS;
}

export function sortArenaLeaderboard(entries: ArenaLeaderboardEntry[]): ArenaLeaderboardEntry[] {
  return [...entries].sort((x, y) => {
    const xPct = x.winPercent ?? -1;
    const yPct = y.winPercent ?? -1;
    if (yPct !== xPct) return yPct - xPct;
    if (y.wins !== x.wins) return y.wins - x.wins;
    if (y.rounds !== x.rounds) return y.rounds - x.rounds;
    return x.aiName.localeCompare(y.aiName);
  });
}

export interface FightSitOutNoticePayload {
  kind: string;
  tone: 'warn' | 'danger';
  title: string;
  body: string;
  action: string | null;
  aiId: string;
  chatId: string | null;
}

/**
 * Builds an owner-only notice explaining why their AI sat out a fight or practice round.
 * Never written to any member-readable fight or round document.
 */
export function buildFightSitOutNotice(params: {
  aiId: string;
  aiName: string;
  chatId: string | null;
  errorCode: string;
  isArenaPractice?: boolean;
}): FightSitOutNoticePayload {
  const where = params.isArenaPractice ? 'Arena practice' : 'the fight round';
  if (params.errorCode === 'daily_limit' || params.errorCode === 'limit_reached') {
    return {
      kind: 'fight_sit_out',
      tone: 'warn',
      title: `${params.aiName} sat out`,
      body: `${params.aiName} reached its daily message limit and sat out ${where}.`,
      action: 'See plans',
      aiId: params.aiId,
      chatId: params.chatId,
    };
  }
  if (params.errorCode === 'provider_auth' || params.errorCode === 'bad_key') {
    return {
      kind: 'fight_sit_out',
      tone: 'danger',
      title: `${params.aiName} sat out`,
      body: `${params.aiName} couldn't answer in ${where} because its API key needs attention.`,
      action: 'Check key',
      aiId: params.aiId,
      chatId: params.chatId,
    };
  }
  if (params.errorCode === 'platform_limit') {
    return {
      kind: 'fight_sit_out',
      tone: 'warn',
      title: `${params.aiName} sat out`,
      body: `${params.aiName} sat out ${where} because today's free platform allowance was reached.`,
      action: 'Add key',
      aiId: params.aiId,
      chatId: params.chatId,
    };
  }
  return {
    kind: 'fight_sit_out',
    tone: 'warn',
    title: `${params.aiName} sat out`,
    body: `${params.aiName} couldn't answer in ${where} due to a temporary provider error.`,
    action: null,
    aiId: params.aiId,
    chatId: params.chatId,
  };
}
