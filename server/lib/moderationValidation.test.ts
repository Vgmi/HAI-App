import test from 'node:test';
import assert from 'node:assert/strict';
import { REPORT_EVIDENCE_MESSAGES, REPORT_REASONS, REPORTS_PER_DAY } from '../../src/config';
import type { FirestoreTimestamp, MessageDoc } from '../../src/types';
import { isAdmin, parseAdminUids } from './admin';
import {
  buildAnonymousAiReportedNotice,
  createBlockSchema,
  createReportSchema,
  extractSanitizedEvidenceMessages,
  redactEvidenceText,
  REPORT_CONFIRMATION_COPY,
} from './moderationValidation';

const FAKE_TS = { seconds: 1_700_000_000, nanoseconds: 0 } as unknown as FirestoreTimestamp;

function makeMsg(
  id: string,
  chatId: string,
  createdAtMs: number,
  blocks: MessageDoc['blocks'],
  opts: Partial<MessageDoc> = {}
): { id: string; chatId: string; doc: MessageDoc; createdAtMs: number; senderLabel: string } {
  return {
    id,
    chatId,
    createdAtMs,
    senderLabel: opts.aiId ? 'Atlas' : 'Alex',
    doc: {
      senderId: opts.senderId ?? 'u_alex',
      aiId: opts.aiId ?? null,
      kind: opts.kind ?? 'msg',
      blocks,
      replyTo: null,
      clientId: `cid_${id}`,
      createdAt: FAKE_TS,
      editedAt: null,
      deletedAt: opts.deletedAt ?? null,
      aiHandled: true,
    },
  };
}

test('Task 22 config defines REPORTS_PER_DAY=10, REPORT_EVIDENCE_MESSAGES=5, exact 6 reasons, and safe confirmation copy', () => {
  assert.equal(REPORTS_PER_DAY, 10);
  assert.equal(REPORT_EVIDENCE_MESSAGES, 5);
  assert.deepEqual(REPORT_REASONS, [
    'Spam or scam',
    'Harassment or hate',
    'Harmful or dangerous advice',
    'Wrong information stated as fact',
    'Shares private information',
    'Something else',
  ]);
  assert.equal(REPORT_CONFIRMATION_COPY, "We'll review it");
  assert.ok(!REPORT_CONFIRMATION_COPY.includes('24 hours'));
});

test('isAdmin and parseAdminUids parse comma-separated ADMIN_UIDS cleanly and reject non-admins', () => {
  const env = { ADMIN_UIDS: ' uid_owner_1 , uid_mod_2 ,,  ' };
  const parsed = parseAdminUids(env);
  assert.equal(parsed.size, 2);
  assert.equal(isAdmin('uid_owner_1', env), true);
  assert.equal(isAdmin('uid_mod_2', env), true);
  assert.equal(isAdmin('uid_random', env), false);
  assert.equal(isAdmin('', env), false);
  assert.equal(isAdmin(undefined, env), false);
  assert.equal(isAdmin('uid_owner_1', {}), false);
});

test('redactEvidenceText strips emails and phone numbers while preserving normal dates and text', () => {
  const input =
    'Call me at +1 (415) 555-0199 or 0176 98765432 or email alice.smith@example.org before 2026-12-14.';
  const redacted = redactEvidenceText(input);
  assert.ok(!redacted.includes('415'));
  assert.ok(!redacted.includes('0176'));
  assert.ok(!redacted.includes('alice.smith@example.org'));
  assert.ok(redacted.includes('[redacted phone]'));
  assert.ok(redacted.includes('[redacted email]'));
  assert.ok(redacted.includes('2026-12-14'));
});

test('extractSanitizedEvidenceMessages copies at most 5 newest visible text/table/task blocks, never hidden/media/deleted/cleared/other chats', () => {
  const candidates = [
    makeMsg('m_other_chat', 'chat_other', 9000, [{ id: 'b0', type: 'text', text: 'From another chat' }]),
    makeMsg('m_old_cleared', 'chat_1', 1000, [{ id: 'b1', type: 'text', text: 'Cleared long ago' }]),
    makeMsg('m_hidden_by_me', 'chat_1', 2000, [{ id: 'b2', type: 'text', text: 'Deleted for me' }]),
    makeMsg('m_deleted', 'chat_1', 3000, [{ id: 'b3', type: 'text', text: 'Deleted for all' }], {
      deletedAt: FAKE_TS,
    }),
    makeMsg('m_hidden_block_only', 'chat_1', 4000, [
      { id: 'b4', type: 'hidden', label: 'Wi-Fi', hiddenId: 'hid_1', previewLength: 12 },
      { id: 'b4b', type: 'file', name: 'pic.png', size: 100, mimeType: 'image/png' },
    ]),
    makeMsg('m_1', 'chat_1', 5000, [{ id: 'b5', type: 'text', text: 'Msg 1 oldest included' }]),
    makeMsg('m_2', 'chat_1', 6000, [
      { id: 'b6', type: 'text', text: 'Msg 2 email bob@test.io' },
      { id: 'b6h', type: 'hidden', label: 'Secret', hiddenId: 'hid_2', previewLength: 8 },
    ]),
    makeMsg('m_3', 'chat_1', 7000, [
      {
        id: 'b7',
        type: 'table',
        title: 'Contacts +49 170 1234567',
        headers: ['Name', 'Note'],
        rows: [['Sam', 'sam@work.com']],
      },
    ]),
    makeMsg('m_4', 'chat_1', 8000, [
      {
        id: 'b8',
        type: 'tasks',
        title: 'Checklist',
        items: [{ id: 't1', text: 'Call 555-867-5309', done: false, who: null }],
      },
    ]),
    makeMsg('m_5', 'chat_1', 8500, [{ id: 'b9', type: 'text', text: 'Msg 5' }]),
    makeMsg('m_6', 'chat_1', 9500, [{ id: 'b10', type: 'text', text: 'Msg 6 newest' }]),
  ];

  const evidence = extractSanitizedEvidenceMessages({
    chatId: 'chat_1',
    messages: candidates,
    clearedAtMs: 1500,
    hiddenMessageIds: new Set(['m_hidden_by_me']),
  });

  // Should select 5 newest eligible messages: m_2, m_3, m_4, m_5, m_6 (m_1 dropped as 6th)
  assert.equal(evidence.length, 5);
  assert.deepEqual(
    evidence.map((e) => e.messageId),
    ['m_2', 'm_3', 'm_4', 'm_5', 'm_6']
  );

  // Verify hidden/media blocks were stripped and phones/emails were redacted
  const serialized = JSON.stringify(evidence);
  assert.ok(!serialized.includes('From another chat'));
  assert.ok(!serialized.includes('Cleared long ago'));
  assert.ok(!serialized.includes('Deleted for me'));
  assert.ok(!serialized.includes('Deleted for all'));
  assert.ok(!serialized.includes('hid_1'));
  assert.ok(!serialized.includes('hid_2'));
  assert.ok(!serialized.includes('pic.png'));
  assert.ok(!serialized.includes('bob@test.io'));
  assert.ok(!serialized.includes('sam@work.com'));
  assert.ok(!serialized.includes('1234567'));
  assert.ok(!serialized.includes('867-5309'));
  assert.equal(evidence[0].blocks.length, 1); // m_2 had hidden block stripped
  assert.equal(evidence[1].blocks[0].type, 'table');
  assert.equal(evidence[2].blocks[0].type, 'tasks');
});

test('buildAnonymousAiReportedNotice includes AI name and reason and never includes reporter identity', () => {
  const notice = buildAnonymousAiReportedNotice({
    aiId: 'ai_atlas',
    aiName: 'Atlas',
    reason: 'Wrong information stated as fact',
    chatId: 'chat_1',
    createdAt: FAKE_TS,
  });

  assert.equal(notice.title, 'Someone reported Atlas: Wrong information stated as fact');
  assert.ok(notice.body.includes('Someone reported Atlas: Wrong information stated as fact'));
  assert.ok(!notice.title.toLowerCase().includes('maya'));
  assert.ok(!notice.body.toLowerCase().includes('maya'));
});

test('Zod schemas validate report reasons and exclusive block targets', () => {
  assert.equal(
    createReportSchema.safeParse({
      targetType: 'ai',
      targetId: 'ai_1',
      chatId: 'chat_1',
      reason: 'Harmful or dangerous advice',
      includeLast5: true,
      tellOwner: true,
    }).success,
    true
  );

  assert.equal(
    createReportSchema.safeParse({
      targetType: 'ai',
      targetId: 'ai_1',
      chatId: 'chat_1',
      reason: 'Made up reason',
      includeLast5: false,
      tellOwner: false,
    }).success,
    false
  );

  assert.equal(createBlockSchema.safeParse({ uid: 'u_1' }).success, true);
  assert.equal(createBlockSchema.safeParse({ aiId: 'ai_1' }).success, true);
  assert.equal(createBlockSchema.safeParse({ uid: 'u_1', aiId: 'ai_1' }).success, false);
  assert.equal(createBlockSchema.safeParse({}).success, false);
});
