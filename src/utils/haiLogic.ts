import type {
  AIMember,
  ApprovalRequest,
  ChatFilter,
  ChatThread,
  VoteOption,
} from '../types/hai';

export function filterChats(
  chats: ChatThread[],
  filter: ChatFilter,
  query: string,
  archivedOnly = false
): ChatThread[] {
  const normalized = query.trim().toLowerCase();

  return chats.filter((chat) => {
    if (archivedOnly) {
      if (!chat.archived) return false;
    } else if (chat.archived) {
      return false;
    }

    if (!archivedOnly) {
      if (filter === 'unread' && chat.unread === 0) return false;
      if (filter === 'ai' && chat.kind !== 'ai') return false;
      if (filter === 'favourites' && !chat.favourite) return false;
      if (filter === 'groups' && chat.kind !== 'group') return false;
      if (filter === 'attention' && !chat.needsAttention) return false;
    }

    if (!normalized) return true;
    return (
      chat.name.toLowerCase().includes(normalized) ||
      chat.preview.toLowerCase().includes(normalized) ||
      (chat.previewPrefix?.toLowerCase().includes(normalized) ?? false) ||
      chat.members.some(
        (m) =>
          m.name.toLowerCase().includes(normalized) ||
          (m.username?.toLowerCase().includes(normalized) ?? false)
      )
    );
  });
}

export interface VoteStat {
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export function computeVoteStats(options: VoteOption[]): {
  totalVotes: number;
  stats: VoteStat[];
} {
  const totalVotes = options.reduce((sum, opt) => sum + opt.votes, 0);
  const stats = options.map((opt) => ({
    ...opt,
    percentage: totalVotes === 0 ? 0 : Math.round((opt.votes / totalVotes) * 100),
  }));
  return { totalVotes, stats };
}

export interface TicTacToeResult {
  winner: 'X' | 'O' | null;
  winningLine: number[] | null;
  isDraw: boolean;
  nextTurn: 'X' | 'O';
}

const WINNING_LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function evaluateTicTacToe(cells: Array<'X' | 'O' | null>): TicTacToeResult {
  for (const line of WINNING_LINES) {
    const [a, b, c] = line;
    if (cells[a] && cells[a] === cells[b] && cells[a] === cells[c]) {
      return {
        winner: cells[a],
        winningLine: line,
        isDraw: false,
        nextTurn: cells[a] === 'X' ? 'O' : 'X',
      };
    }
  }

  const filled = cells.filter(Boolean).length;
  const xCount = cells.filter((c) => c === 'X').length;
  const oCount = cells.filter((c) => c === 'O').length;
  const nextTurn: 'X' | 'O' = xCount <= oCount ? 'X' : 'O';

  return {
    winner: null,
    winningLine: null,
    isDraw: filled === 9,
    nextTurn,
  };
}

export function computeUnreadSummary(
  chats: ChatThread[],
  approvals: ApprovalRequest[]
): {
  totalUnreadMessages: number;
  unreadChatsCount: number;
  attentionChatsCount: number;
  pendingApprovalsCount: number;
} {
  const totalUnreadMessages = chats.reduce((sum, c) => sum + c.unread, 0);
  const unreadChatsCount = chats.filter((c) => c.unread > 0).length;
  const attentionChatsCount = chats.filter((c) => c.needsAttention).length;
  return {
    totalUnreadMessages,
    unreadChatsCount,
    attentionChatsCount,
    pendingApprovalsCount: approvals.length,
  };
}

export function resolveMentionedAi(
  text: string,
  ais: AIMember[],
  fallbackAiId?: string
): AIMember | null {
  const lower = text.toLowerCase();
  for (const ai of ais) {
    if (lower.includes(`@${ai.name.toLowerCase()}`)) {
      return ai;
    }
  }
  if (fallbackAiId) {
    return ais.find((a) => a.id === fallbackAiId) ?? null;
  }
  return null;
}

export function formatUsagePercent(used: number, limit: number): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.round((used / limit) * 100));
}
