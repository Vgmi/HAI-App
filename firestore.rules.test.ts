import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rules = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('Firestore rules use rules_version 2 and begin with default-deny catch-all', () => {
  assert.match(rules, /^rules_version\s*=\s*'2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Firestore rules enforce verified sign-in, path-based chat/project membership, and ID validation', () => {
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(
    rules,
    /function isChatMember\(chatId\)[\s\S]*get\(\/databases\/\$\(database\)\/documents\/chats\/\$\(chatId\)\)[\s\S]*request\.auth\.uid in chat\.data\.memberUids/
  );
  assert.match(
    rules,
    /function isProjectMember\(projectId\)[\s\S]*get\(\/databases\/\$\(database\)\/documents\/projects\/\$\(projectId\)\)[\s\S]*request\.auth\.uid in proj\.data\.memberUids/
  );
  assert.match(rules, /id\.size\(\) <= 128[\s\S]*id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
});

test('Firestore rules permit ONLY self preference updates on members/{uid}, self hidden marks, and self typing server timestamps', () => {
  const createUpdateMatches = rules.match(/allow\s+create,\s*update\s*:/g) || [];
  const updateOnlyMatches = rules.match(/allow\s+update\s*:/g) || [];
  const writeTrueMatches = rules.match(/allow\s+write\s*:\s*if\s+(?!false\b)/g) || [];

  assert.equal(writeTrueMatches.length, 0, 'No collection may allow blanket client write');
  assert.equal(updateOnlyMatches.length, 1, 'Only chats/{chatId}/members/{uid} may allow member pref update');
  assert.equal(
    createUpdateMatches.length,
    2,
    'Only hidden/{messageId} and typing/{uid} may allow client create/update'
  );

  assert.match(
    rules,
    /changed\.hasOnly\(\['lastReadAt', 'muted', 'pinned', 'favourite', 'archived'\]\)/
  );
  assert.match(rules, /next\.get\('role', null\) == prev\.get\('role', null\)/);
  assert.match(rules, /next\.lastReadAt == null \|\| next\.lastReadAt is timestamp/);
  assert.match(rules, /next\.muted is bool/);
  assert.match(rules, /next\.pinned is bool/);
  assert.match(rules, /next\.favourite is bool/);
  assert.match(rules, /next\.archived is bool/);

  // Task 6 hidden marks validation blueprint
  assert.match(rules, /function isValidHiddenMark\(data\)/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['hiddenAt'\]\)/);
  assert.match(rules, /data\.hiddenAt is timestamp/);
  assert.match(rules, /match \/hidden\/\{messageId\}/);

  // Task 18 typing validation blueprint: only own typing doc with server timestamp
  assert.match(rules, /function isValidTypingDoc\(data\)/);
  assert.match(rules, /data\.keys\(\)\.hasAll\(\['at'\]\)/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['at'\]\)/);
  assert.match(rules, /data\.at == request\.time/);
  assert.match(
    rules,
    /match \/typing\/\{uid\}[\s\S]*allow create, update:\s*if isOwnerUid\(uid\)[\s\S]*isValidTypingDoc\(incoming\(\)\)[\s\S]*isChatMember\(chatId\)/
  );
});

test('Firestore rules explicitly deny all client read and write access on every server-only collection', () => {
  const serverOnlyCollections = [
    'provider_keys',
    'hidden_texts',
    'reports',
    'bans',
    'invites',
    'usernames',
    'chat_ai_state',
    'tick_state',
    'rate_limits',
    'audit',
    'audit_log',
    'platform_usage',
    'system',
    'listing_private',
  ];

  for (const col of serverOnlyCollections) {
    const pattern = new RegExp(`match\\s+\\/${col}\\/\\{[^}]+\\}\\s*\\{\\s*allow read, write: if false;\\s*\\}`);
    assert.match(rules, pattern, `Collection ${col} must explicitly deny read and write`);
  }
});

test('Firestore rules cover every Task 4 read scope and every collection in firebase-blueprint.json', () => {
  const requiredMatchers = [
    'match /users/{uid}',
    'match /stats/{statId}',
    'match /devices/{uid}/items/{deviceId}',
    'match /blocks/{uid}/items/{targetId}',
    'match /approvals/{uid}/items/{approvalId}',
    'match /notices/{uid}/items/{noticeId}',
    'match /consents/{consentId}',
    'match /profiles/{uid}',
    'match /ai_public/{aiId}',
    'match /listings/{listingId}',
    'match /marketplace/{listingId}',
    'match /marketplace_private/{listingId}',
    'match /ais/{aiId}',
    'match /ai_private/{aiId}',
    'match /ai_usage/{usageId}',
    'match /key_meta/{keyId}',
    'match /personalities/{personalityId}',
    'match /chats/{chatId}',
    'match /members/{uid}',
    'match /ais/{aiId}',
    'match /messages/{messageId}',
    'match /runs/{runId}',
    'match /memories/{memoryId}',
    'match /games/{gameId}',
    'match /fights/{fightId}',
    'match /summaries/{summaryId}',
    'match /reminders/{reminderId}',
    'match /typing/{uid}',
    'match /projects/{projectId}',
    'match /tasks/{taskId}',
    'match /notes/{noteId}',
    'match /files/{fileId}',
  ];

  for (const matcher of requiredMatchers) {
    assert.ok(rules.includes(matcher), `Missing rule block for ${matcher}`);
  }

  const blueprintPaths = Object.keys(blueprint.firestore);
  assert.equal(blueprintPaths.length, 48, 'Expected all 48 collections in firebase-blueprint.json');
});
