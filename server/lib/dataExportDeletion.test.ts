import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DELETE_BATCH_DOCS,
  DELETE_CHATS_PER_STEP,
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
  EXPORT_MAX_MESSAGES,
  EXPORTS_PER_DAY,
} from '../../src/config';
import type { FirestoreTimestamp, MessageDoc, StoredBlock } from '../../src/types';
import {
  buildDeletionStepAuditEntry,
  buildExportChatMessage,
  buildExportQuotaDocId,
  buildMessageTombstonePatch,
  chooseNextChatOwner,
  computeDeletionDateMs,
  extractExportableBlocks,
  isOwnerAccountActive,
  parseDeleteAccountInput,
  sanitizeAiForExport,
  stripHiddenBlocksFromMessage,
} from './dataExportDeletion';

const FAKE_TS = {
  seconds: 1_750_000_000,
  nanoseconds: 0,
  toMillis: () => 1_750_000_000_000,
} as unknown as FirestoreTimestamp;

test('Task 23 config defines EXPORT_MAX_MESSAGES=2000, EXPORTS_PER_DAY=3, DELETE_CHATS_PER_STEP=3, and exact copy', () => {
  assert.equal(EXPORT_MAX_MESSAGES, 2000);
  assert.equal(EXPORTS_PER_DAY, 3);
  assert.equal(DELETE_CHATS_PER_STEP, 3);
  assert.equal(DELETE_BATCH_DOCS, 20);
  assert.equal(DELETION_GRACE_DAYS, 14);
  assert.equal(
    EXPORT_DATA_COPY,
    'Includes your profile, AI settings, memories, and one file per chat you choose. Keys are never exported.'
  );
});

test('parseDeleteAccountInput requires exact DELETE literal and defaults alsoDeleteMessages to false', () => {
  const okDefault = parseDeleteAccountInput({ confirm: 'DELETE' });
  assert.equal(okDefault.confirm, 'DELETE');
  assert.equal(okDefault.alsoDeleteMessages, false);

  const okDeleteMsgs = parseDeleteAccountInput({ confirm: 'DELETE', alsoDeleteMessages: true });
  assert.equal(okDeleteMsgs.alsoDeleteMessages, true);

  assert.throws(() => parseDeleteAccountInput({ confirm: 'delete' }));
  assert.throws(() => parseDeleteAccountInput({ confirm: '' }));
  assert.throws(() => parseDeleteAccountInput({}));
});

test('isOwnerAccountActive immediately disables pending_deletion, deleted, and banned owners', () => {
  assert.equal(isOwnerAccountActive('active', false), true);
  assert.equal(isOwnerAccountActive('pending_deletion', false), false);
  assert.equal(isOwnerAccountActive('deleted', false), false);
  assert.equal(isOwnerAccountActive('banned', false), false);
  assert.equal(isOwnerAccountActive('active', true), false);
});

test('computeDeletionDateMs adds DELETION_GRACE_DAYS days cleanly', () => {
  const start = Date.UTC(2026, 0, 1, 12, 0, 0);
  const expected = Date.UTC(2026, 0, 15, 12, 0, 0);
  assert.equal(computeDeletionDateMs(start), expected);
});

test('sanitizeAiForExport never includes keyId, key secrets, or key metadata beyond provider and model', () => {
  const exported = sanitizeAiForExport({
    id: 'ai_1',
    status: 'active',
    aiPublic: {
      ownerId: 'u1',
      name: 'Orbit',
      role: 'Planner',
      about: 'Helps plan',
      provider: 'openai',
      model: 'gpt-4.1-mini',
      avatarSeed: 'orbit',
      listed: false,
    },
    aiPrivate: {
      ownerId: 'u1',
      provider: 'openai',
      keyId: 'key_secret_123',
      personalityId: 'concise',
      dailyLimit: 200,
      warnAtPercent: 85,
      maxTokens: 1024,
      memoryDefault: true,
      defaultTrigger: 'mention',
      whoCanAsk: 'me',
      alwaysApprovedUids: ['u2'],
      status: 'ok',
      error: 'sk-secret-never-export',
      resetsAt: null,
      privateChatId: 'chat_priv',
    },
  });

  const serialized = JSON.stringify(exported);
  assert.equal(exported.provider, 'openai');
  assert.equal(exported.model, 'gpt-4.1-mini');
  assert.equal(serialized.includes('key_secret_123'), false);
  assert.equal(serialized.includes('keyId'), false);
  assert.equal(serialized.includes('sk-secret'), false);
});

test('extractExportableBlocks exports allowed block types and hidden text ONLY when caller wrote it', () => {
  const blocks: StoredBlock[] = [
    { id: 'b1', type: 'text', text: 'Agenda' },
    { id: 'b2', type: 'table', title: 'Budget', headers: ['Item'], rows: [['Venue']] },
    {
      id: 'b3',
      type: 'tasks',
      title: 'Todo',
      items: [{ id: 't1', text: 'Book hall', done: true, who: 'Maya' }],
    },
    {
      id: 'b4',
      type: 'vote',
      question: 'When?',
      anonymous: true,
      public: false,
      options: [
        { id: 'o1', label: 'Fri', count: 2, voters: ['u_secret_voter_1', 'u_secret_voter_2'] } as unknown as {
          id: string;
          label: string;
          count: number;
        },
      ],
      closedAt: null,
    },
    {
      id: 'b5',
      type: 'decision',
      statement: 'Ship Friday',
      agreeUids: ['u1', 'u2'],
      agreedCount: 2,
      totalCount: 3,
      of: 3,
      proposedBy: 'Maya',
      decided: false,
    },
    {
      id: 'b6',
      type: 'game',
      gameId: 'g1',
      kind: 'rps',
      gameType: 'rps',
      title: 'RPS',
    },
    {
      id: 'b7',
      type: 'hidden',
      label: 'My secret',
      hiddenId: 'h_mine',
      previewLength: 10,
    },
    {
      id: 'b8',
      type: 'hidden',
      label: 'Other secret',
      hiddenId: 'h_theirs',
      previewLength: 10,
    },
    {
      id: 'b9',
      type: 'file',
      name: 'invoice.pdf',
      mimeType: 'application/pdf',
      size: 123,
    },
  ];

  const extracted = extractExportableBlocks(blocks, {
    callerUid: 'u1',
    messageSenderId: 'u2',
    hiddenTexts: {
      h_mine: { text: 'My own private note', authorUid: 'u1' },
      h_theirs: { text: 'Someone elses private note', authorUid: 'u2' },
    },
  });

  assert.deepEqual(
    extracted.map((b) => b.type),
    ['text', 'table', 'tasks', 'vote', 'decision', 'game', 'hidden']
  );

  // Vote must NOT leak voter UIDs
  const voteBlock = extracted.find((b) => b.type === 'vote');
  assert.ok(voteBlock && voteBlock.type === 'vote');
  assert.equal(JSON.stringify(voteBlock).includes('u_secret_voter'), false);
  assert.equal(voteBlock.options[0].count, 2);

  // Hidden block includes only caller's own hidden text
  const hiddenBlocks = extracted.filter((b) => b.type === 'hidden');
  assert.equal(hiddenBlocks.length, 1);
  assert.equal(hiddenBlocks[0].text, 'My own private note');
});

test('buildExportChatMessage skips deleted, cleared, and hidden-for-me messages and tags AI messages with AI name', () => {
  const baseMsg: MessageDoc = {
    senderId: 'u2',
    aiId: 'ai_orbit',
    kind: 'msg',
    clientId: 'c_1',
    blocks: [{ id: 't1', type: 'text', text: 'Hello from Orbit' }],
    createdAt: { seconds: 1000, nanoseconds: 0, toMillis: () => 1_000_000 } as unknown as FirestoreTimestamp,
    editedAt: null,
    deletedAt: null,
    replyTo: null,
    mentions: [],
    aiHandled: true,
  };

  // Deleted -> skipped
  assert.equal(
    buildExportChatMessage({
      id: 'm1',
      doc: { ...baseMsg, deletedAt: FAKE_TS },
      callerUid: 'u1',
      clearedAtMs: null,
      hiddenForMeIds: new Set(),
      senderDisplayName: 'Maya',
      aiDisplayName: 'Orbit',
    }),
    null
  );

  // Hidden for me -> skipped
  assert.equal(
    buildExportChatMessage({
      id: 'm1',
      doc: baseMsg,
      callerUid: 'u1',
      clearedAtMs: null,
      hiddenForMeIds: new Set(['m1']),
      senderDisplayName: 'Maya',
      aiDisplayName: 'Orbit',
    }),
    null
  );

  // Before clearedAt -> skipped
  assert.equal(
    buildExportChatMessage({
      id: 'm1',
      doc: baseMsg,
      callerUid: 'u1',
      clearedAtMs: 1_000_000,
      hiddenForMeIds: new Set(),
      senderDisplayName: 'Maya',
      aiDisplayName: 'Orbit',
    }),
    null
  );

  // Visible AI message -> marked with AI name
  const exported = buildExportChatMessage({
    id: 'm1',
    doc: baseMsg,
    callerUid: 'u1',
    clearedAtMs: 500_000,
    hiddenForMeIds: new Set(),
    senderDisplayName: 'Maya',
    aiDisplayName: 'Orbit',
  });
  assert.ok(exported);
  assert.equal(exported.sender.isAi, true);
  assert.equal(exported.sender.aiName, 'Orbit');
  assert.equal(exported.blocks[0].type, 'text');
});

test('chooseNextChatOwner picks oldest admin first, else oldest human member, else null', () => {
  const oldestAdmin = chooseNextChatOwner(
    [
      { uid: 'u_owner', role: 'owner', joinedAtMs: 10 },
      { uid: 'u_member_old', role: 'member', joinedAtMs: 20 },
      { uid: 'u_admin_newer', role: 'admin', joinedAtMs: 50 },
      { uid: 'u_admin_older', role: 'admin', joinedAtMs: 30 },
    ],
    'u_owner'
  );
  assert.equal(oldestAdmin?.uid, 'u_admin_older');

  const oldestMember = chooseNextChatOwner(
    [
      { uid: 'u_owner', role: 'owner', joinedAtMs: 10 },
      { uid: 'u_m2', role: 'member', joinedAtMs: 40 },
      { uid: 'u_m1', role: 'member', joinedAtMs: 25 },
    ],
    'u_owner'
  );
  assert.equal(oldestMember?.uid, 'u_m1');

  const empty = chooseNextChatOwner(
    [
      { uid: 'u_owner', role: 'owner', joinedAtMs: 10 },
      { uid: 'u_del', role: 'member', joinedAtMs: 15, deleted: true },
    ],
    'u_owner'
  );
  assert.equal(empty, null);
});

test('stripHiddenBlocksFromMessage strips hidden blocks and returns their hiddenIds while preserving text', () => {
  const res = stripHiddenBlocksFromMessage([
    { id: 'b1', type: 'text', text: 'Visible note' },
    { id: 'b2', type: 'hidden', label: 'Secret', hiddenId: 'hid_123', previewLength: 6 },
  ]);
  assert.equal(res.changed, true);
  assert.deepEqual(res.removedHiddenIds, ['hid_123']);
  assert.equal(res.nextBlocks.length, 1);
  assert.equal(res.nextBlocks[0].type, 'text');
});

test('buildMessageTombstonePatch and buildDeletionStepAuditEntry contain no personal data', () => {
  const tombstone = buildMessageTombstonePatch(FAKE_TS);
  assert.equal(tombstone.text, 'Message deleted');
  assert.equal(tombstone.blocks[0].type, 'text');
  assert.equal((tombstone.blocks[0] as { text: string }).text, 'Message deleted');

  const audit = buildDeletionStepAuditEntry({
    uid: 'u_123',
    step: 3,
    nowTs: FAKE_TS,
    summary: { deletedAis: 2, deletedKeys: 1 },
  });
  assert.equal(audit.who, 'system');
  assert.equal(audit.what, 'account_deletion_step_3');
  assert.equal(audit.target, 'user:u_123');

  const quotaId = buildExportQuotaDocId('u_123', Date.UTC(2026, 4, 10, 15, 0, 0), 'UTC');
  assert.equal(quotaId, 'export_u_123_20260510');
});
