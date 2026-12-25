import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  COMPOSITE_INDEXES,
  DATA_MODEL_COLLECTIONS,
  isDevMode,
} from './dataModelTable';

test('isDevMode enables only in dev with ?dev=1 and never in production', () => {
  assert.equal(isDevMode('?dev=1', true), true);
  assert.equal(isDevMode('?foo=bar&dev=1', true), true);
  assert.equal(isDevMode('?dev=0', true), false);
  assert.equal(isDevMode('', true), false);
  assert.equal(isDevMode('?dev=1', false), false);
});

test('DATA_MODEL_COLLECTIONS locks all sensitive and operational collections as SERVER-ONLY', () => {
  const mustBeServerOnly = [
    'usernames/{lowercase}',
    'invites/{code}',
    'bans/{chatId_uid}',
    'provider_keys/{keyId}',
    'chat_ai_state/{chatId_aiId}',
    'hidden_texts/{id}',
    'reports/{id}',
    'listing_private/{id}',
    'rate_limits/{key}',
    'audit/{id}',
    'platform_usage/{yyyymmdd}',
    'tick_state/{job}',
    'system/flags',
  ];

  const byPath = new Map(DATA_MODEL_COLLECTIONS.map((entry) => [entry.collection, entry]));
  for (const col of mustBeServerOnly) {
    const entry = byPath.get(col);
    assert.ok(entry, `Expected collection ${col} in DATA_MODEL_COLLECTIONS`);
    assert.equal(entry.access, 'SERVER-ONLY', `${col} must be SERVER-ONLY`);
    assert.equal(entry.whoReads, 'Nobody', `${col} must not be client-readable`);
  }

  // Only chats/{chatId}/members/{uid} (prefs) and chats/{chatId}/members/{uid}/hidden/{messageId} (Delete for me) allow client writes
  const clientWritable = DATA_MODEL_COLLECTIONS.filter(
    (entry) => entry.whoWrites !== 'Server (firebase-admin)'
  );
  assert.equal(clientWritable.length, 2);
  assert.equal(clientWritable[0].collection, 'chats/{chatId}/members/{uid}');
  assert.match(clientWritable[0].whoWrites, /lastReadAt, muted, pinned, favourite, archived/);
  assert.equal(clientWritable[1].collection, 'chats/{chatId}/members/{uid}/hidden/{messageId}');
  assert.match(clientWritable[1].whoWrites, /hiddenAt/);
});

test('docs/DATA_MODEL.md stays in sync with DATA_MODEL_COLLECTIONS and composite indexes', () => {
  const docPath = path.resolve(process.cwd(), 'docs/DATA_MODEL.md');
  const content = fs.readFileSync(docPath, 'utf8');

  assert.match(content, /\| Collection \| Access \| Who reads \| Who writes \|/);
  assert.match(content, /## Required Composite Indexes/);

  for (const entry of DATA_MODEL_COLLECTIONS) {
    assert.ok(
      content.includes(`\`${entry.collection}\``),
      `docs/DATA_MODEL.md missing collection ${entry.collection}`
    );
  }

  assert.ok(COMPOSITE_INDEXES.length >= 20, 'Expected full composite index list');
});
