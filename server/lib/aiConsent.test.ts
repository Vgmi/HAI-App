import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_EXPIRY_MS,
  buildConsentApprovalId,
  canAiReadMessage,
  canRemoveAiFromChat,
  computeChatHasAI,
  computeChatHasPendingAI,
  evaluateInitialConsents,
  formatActiveJoinSystemMessage,
  formatDeclinedJoinSystemMessage,
  formatExpiredJoinSystemMessage,
  formatPendingAddSystemMessage,
  formatWithdrawSystemMessage,
  haveAllMembersConsented,
  isAiNameTakenInChat,
  normalizeChatAiName,
  toMillis,
} from './aiConsent';

test('buildConsentApprovalId produces deterministic composite id', () => {
  assert.equal(buildConsentApprovalId('chat_1', 'ai_sage'), 'consent_chat_1_ai_sage');
});

test('isAiNameTakenInChat enforces case-insensitive uniqueness among active and pending AIs', () => {
  const existing = [
    { aiId: 'ai_1', aiName: 'Sage', status: 'active' as const },
    { aiId: 'ai_2', aiName: 'Nova', status: 'pending' as const },
    { aiId: 'ai_3', aiName: 'OldBot', status: 'declined' as const },
    { aiId: 'ai_4', aiName: 'GoneBot', status: 'removed' as const },
  ];

  assert.equal(normalizeChatAiName('  Sage   '), 'sage');
  assert.equal(isAiNameTakenInChat('sage', 'ai_new', existing), true);
  assert.equal(isAiNameTakenInChat('  NOVA ', 'ai_new', existing), true);
  // Same AI re-requesting is not a collision with itself
  assert.equal(isAiNameTakenInChat('Sage', 'ai_1', existing), false);
  // Declined and removed AIs do not reserve the name
  assert.equal(isAiNameTakenInChat('OldBot', 'ai_new', existing), false);
  assert.equal(isAiNameTakenInChat('GoneBot', 'ai_new', existing), false);
  assert.equal(isAiNameTakenInChat('Atlas', 'ai_new', existing), false);
});

test('evaluateInitialConsents: owner is always yes; DMs always ask the other member even with auto_favourites', () => {
  const res = evaluateInitialConsents({
    chatKind: 'dm',
    memberUids: ['u_maya', 'u_alex'],
    ownerUid: 'u_maya',
    memberPreferences: {
      u_alex: { aisJoinMyChats: 'auto_favourites', favouritedOwnerDm: true },
    },
  });

  assert.deepEqual(res.consents, { u_maya: 'yes', u_alex: 'pending' });
  assert.deepEqual(res.pendingUids, ['u_alex']);
  assert.deepEqual(res.autoApprovedUids, []);
  assert.equal(res.allAgreed, false);
});

test('evaluateInitialConsents: groups auto-approve only members with auto_favourites AND favourited owner DM', () => {
  const res = evaluateInitialConsents({
    chatKind: 'group',
    memberUids: ['u_maya', 'u_fav', 'u_nofav', 'u_ask'],
    ownerUid: 'u_maya',
    memberPreferences: {
      u_fav: { aisJoinMyChats: 'auto_favourites', favouritedOwnerDm: true },
      u_nofav: { aisJoinMyChats: 'auto_favourites', favouritedOwnerDm: false },
      u_ask: { aisJoinMyChats: 'ask', favouritedOwnerDm: true },
    },
  });

  assert.deepEqual(res.consents, {
    u_maya: 'yes',
    u_fav: 'yes',
    u_nofav: 'pending',
    u_ask: 'pending',
  });
  assert.deepEqual(res.autoApprovedUids, ['u_fav']);
  assert.deepEqual(res.pendingUids, ['u_nofav', 'u_ask']);
  assert.equal(res.allAgreed, false);

  // When every other group member auto-approves, allAgreed is true immediately
  const allAuto = evaluateInitialConsents({
    chatKind: 'group',
    memberUids: ['u_maya', 'u_fav'],
    ownerUid: 'u_maya',
    memberPreferences: {
      u_fav: { aisJoinMyChats: 'auto_favourites', favouritedOwnerDm: true },
    },
  });
  assert.equal(allAuto.allAgreed, true);
  assert.deepEqual(allAuto.pendingUids, []);
});

test('haveAllMembersConsented, computeChatHasAI, and computeChatHasPendingAI stay exact', () => {
  assert.equal(haveAllMembersConsented([], {}), false);
  assert.equal(haveAllMembersConsented(['u1', 'u2'], { u1: 'yes', u2: 'yes' }), true);
  assert.equal(haveAllMembersConsented(['u1', 'u2'], { u1: 'yes', u2: 'pending' }), false);
  assert.equal(haveAllMembersConsented(['u1', 'u2'], { u1: 'yes', u2: 'no' }), false);

  assert.equal(computeChatHasAI([{ status: 'pending' }, { status: 'declined' }]), false);
  assert.equal(computeChatHasAI([{ status: 'pending' }, { status: 'active' }]), true);

  assert.equal(
    computeChatHasPendingAI([{ status: 'active', consents: { u1: 'yes', u2: 'yes' } }]),
    false
  );
  assert.equal(
    computeChatHasPendingAI([{ status: 'active', consents: { u1: 'yes', u2: 'pending' } }]),
    true
  );
  assert.equal(computeChatHasPendingAI([{ status: 'pending' }]), true);
});

test('canRemoveAiFromChat allows AI owner or chat admin/owner, denies regular members', () => {
  assert.equal(
    canRemoveAiFromChat({ actorUid: 'u_owner', actorRole: 'member', aiOwnerUid: 'u_owner' }),
    true
  );
  assert.equal(
    canRemoveAiFromChat({ actorUid: 'u_admin', actorRole: 'admin', aiOwnerUid: 'u_owner' }),
    true
  );
  assert.equal(
    canRemoveAiFromChat({ actorUid: 'u_chat_owner', actorRole: 'owner', aiOwnerUid: 'u_owner' }),
    true
  );
  assert.equal(
    canRemoveAiFromChat({ actorUid: 'u_other', actorRole: 'member', aiOwnerUid: 'u_owner' }),
    false
  );
  assert.equal(
    canRemoveAiFromChat({ actorUid: 'u_other', actorRole: null, aiOwnerUid: 'u_owner' }),
    false
  );
});

test('canAiReadMessage enforces active status, activeSince history boundary, and per-member consent', () => {
  const activeSince = 1_700_000_010_000;
  const activeAi = {
    status: 'active' as const,
    activeSince,
    consents: {
      u_yes: 'yes' as const,
      u_withdrawn: 'no' as const,
      u_newcomer: 'pending' as const,
    },
  };

  // Messages from consenting human at or after activeSince are readable
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_yes', createdAt: activeSince }),
    true
  );
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_yes', createdAt: activeSince + 5000 }),
    true
  );

  // Earlier history (before activeSince) is NEVER readable
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_yes', createdAt: activeSince - 1 }),
    false
  );

  // Withdrawn member, pending newcomer, and unknown sender are blocked
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_withdrawn', createdAt: activeSince + 1000 }),
    false
  );
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_newcomer', createdAt: activeSince + 1000 }),
    false
  );
  assert.equal(
    canAiReadMessage(activeAi, { senderId: 'u_stranger', createdAt: activeSince + 1000 }),
    false
  );

  // Non-active AI cannot read anything
  assert.equal(
    canAiReadMessage(
      { ...activeAi, status: 'pending' },
      { senderId: 'u_yes', createdAt: activeSince + 1000 }
    ),
    false
  );
  assert.equal(
    canAiReadMessage(
      { ...activeAi, status: 'removed' },
      { senderId: 'u_yes', createdAt: activeSince + 1000 }
    ),
    false
  );

  // AI-generated messages after activeSince are readable
  assert.equal(
    canAiReadMessage(activeAi, { senderId: null, aiId: 'ai_other', createdAt: activeSince + 100 }),
    true
  );
});

test('system message formatters and timestamp helpers work cleanly', () => {
  assert.equal(
    formatPendingAddSystemMessage('Maya', 'Sage', 1),
    'Maya added Sage · waiting for 1 more member to agree'
  );
  assert.equal(
    formatPendingAddSystemMessage('Maya', 'Sage', 2),
    'Maya added Sage · waiting for 2 more members to agree'
  );
  assert.equal(formatActiveJoinSystemMessage('Sage'), 'Everyone agreed · Sage is joining');
  assert.equal(formatDeclinedJoinSystemMessage('Sage'), "Sage won't join");
  assert.equal(
    formatExpiredJoinSystemMessage('Sage'),
    "Consent request for Sage expired · Sage won't join"
  );
  assert.equal(
    formatWithdrawSystemMessage('Alex', 'Sage'),
    'Alex withdrew consent for Sage · Sage will no longer read or answer their messages'
  );
  assert.equal(toMillis({ seconds: 100, nanoseconds: 500_000_000 }), 100_500);
  assert.equal(APPROVAL_EXPIRY_MS, 24 * 60 * 60 * 1000);
});
