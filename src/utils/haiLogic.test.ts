import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUnreadSummary,
  computeVoteStats,
  evaluateTicTacToe,
  filterChats,
  formatUsagePercent,
  resolveMentionedAi,
} from './haiLogic';
import type { AIMember, ApprovalRequest, ChatThread } from '../types/hai';

const sampleChats: ChatThread[] = [
  {
    id: 'flat-4b',
    name: 'Flat 4B',
    kind: 'group',
    time: '14:32',
    preview: 'October split is ready',
    unread: 3,
    favourite: true,
    needsAttention: true,
    subtitle: '4 members, 2 AIs',
    members: [],
  },
  {
    id: 'atlas',
    name: 'Atlas',
    kind: 'ai',
    time: '14:10',
    preview: 'Packing checklist is done',
    unread: 0,
    favourite: true,
    needsAttention: false,
    subtitle: 'Planner · GPT-4o',
    members: [],
  },
  {
    id: 'maya',
    name: 'Maya Chen',
    kind: 'dm',
    time: '13:58',
    preview: 'typing…',
    unread: 1,
    favourite: false,
    needsAttention: false,
    subtitle: 'Online',
    members: [],
  },
];

test('filterChats filters by tab and search query accurately', () => {
  assert.equal(filterChats(sampleChats, 'all', '').length, 3);
  assert.equal(filterChats(sampleChats, 'unread', '').length, 2);
  assert.equal(filterChats(sampleChats, 'ai', '').map((c) => c.id)[0], 'atlas');
  assert.equal(filterChats(sampleChats, 'groups', '').map((c) => c.id)[0], 'flat-4b');
  assert.equal(filterChats(sampleChats, 'attention', '').map((c) => c.id)[0], 'flat-4b');
  assert.equal(filterChats(sampleChats, 'all', 'packing').map((c) => c.id)[0], 'atlas');
});

test('computeVoteStats returns exact totals and rounded percentages', () => {
  const result = computeVoteStats([
    { id: 'yes', label: 'Yes', votes: 3 },
    { id: 'no', label: 'No', votes: 1 },
  ]);
  assert.equal(result.totalVotes, 4);
  assert.equal(result.stats[0].percentage, 75);
  assert.equal(result.stats[1].percentage, 25);

  const empty = computeVoteStats([{ id: 'a', label: 'A', votes: 0 }]);
  assert.equal(empty.totalVotes, 0);
  assert.equal(empty.stats[0].percentage, 0);
});

test('evaluateTicTacToe detects next turn, winner, and draw', () => {
  const ongoing = evaluateTicTacToe(['X', 'O', null, null, 'X', null, 'O', null, null]);
  assert.equal(ongoing.winner, null);
  assert.equal(ongoing.isDraw, false);
  assert.equal(ongoing.nextTurn, 'X');

  const won = evaluateTicTacToe(['X', 'O', null, null, 'X', null, 'O', null, 'X']);
  assert.equal(won.winner, 'X');
  assert.deepEqual(won.winningLine, [0, 4, 8]);

  const draw = evaluateTicTacToe(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']);
  assert.equal(draw.winner, null);
  assert.equal(draw.isDraw, true);
});

test('computeUnreadSummary aggregates counts cleanly', () => {
  const approvals: ApprovalRequest[] = [
    {
      id: 'req-1',
      kind: 'reply',
      requesterName: 'Sofia',
      title: 'Sofia asked Atlas',
      time: '12:41',
      aiId: 'atlas',
      aiName: 'Atlas',
      aiPattern: 'atlas',
      chatId: 'sync',
      chatName: 'Product sync — Q4',
      messageSnippet: 'Compare quotes',
    },
  ];
  const summary = computeUnreadSummary(sampleChats, approvals);
  assert.equal(summary.totalUnreadMessages, 4);
  assert.equal(summary.unreadChatsCount, 2);
  assert.equal(summary.attentionChatsCount, 1);
  assert.equal(summary.pendingApprovalsCount, 1);
});

test('resolveMentionedAi resolves explicit @mention or fallback', () => {
  const ais: AIMember[] = [
    {
      id: 'atlas',
      name: 'Atlas',
      role: 'Planner',
      model: 'GPT-4o',
      ownerName: 'You',
      ownerId: 'me',
      isMine: true,
      pattern: 'atlas',
      usedToday: 112,
      dailyLimit: 300,
      status: 'active',
      chatsCount: 5,
      replyRule: 'when mentioned',
      personality: 'Planner',
      memoryMode: 'Project scope',
    },
    {
      id: 'ledger',
      name: 'Ledger',
      role: 'Finance',
      model: 'Claude 3.5 Sonnet',
      ownerName: 'Daniel Okafor',
      ownerId: 'daniel',
      isMine: false,
      pattern: 'ledger',
      usedToday: 24,
      dailyLimit: 200,
      status: 'active',
      chatsCount: 1,
      replyRule: 'when mentioned',
      personality: 'Concise',
      memoryMode: 'Chat only',
    },
  ];

  assert.equal(resolveMentionedAi('Hey @Ledger split the bill', ais, 'atlas')?.id, 'ledger');
  assert.equal(resolveMentionedAi('No mention here', ais, 'atlas')?.id, 'atlas');
  assert.equal(formatUsagePercent(200, 200), 100);
  assert.equal(formatUsagePercent(112, 300), 37);
});
