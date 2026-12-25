import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { GROUP_MAX_MEMBERS, INVITE_CODE_LENGTH, INVITE_MAX_USES, PAGE_SIZE } from '../src/config';
import type { ChatDoc, ChatMemberDoc, ChatMemberRole, ProfileDoc, UserDoc } from '../src/types';
import {
  formatUnreadBadge,
  selectChatsNeedingUnreadQuery,
  filterMessagesAfterClearedAt,
} from '../src/lib/unreadCounts';
import {
  buildAiChatId,
  buildDirectChatId,
  canManageGroup,
  canRemoveMember,
  generateInviteCode,
  normalizeInviteCode,
  normalizeLookupUsername,
  validateChatSettingsPatch,
  validateGroupMemberUids,
  validateGroupTitle,
} from './lib/chatValidation';
import { AppError, errorHandler } from './lib/errors';
import { createChatRouter, type AiChatLookup, type ChatStore } from './routes/chatRoutes';
import type { AuthenticatedRequest } from './lib/auth';

interface InMemoryChatState {
  users: Map<string, UserDoc>;
  profiles: Map<string, ProfileDoc>;
  usernames: Map<string, string>;
  blocks: Set<string>; // `${blocker}:${target}`
  ais: Map<string, AiChatLookup>;
  chats: Map<string, ChatDoc>;
  members: Map<string, Map<string, ChatMemberDoc>>;
  messages: Map<string, Array<{ kind: string; text: string; createdAtMs: number }>>;
  invites: Map<
    string,
    { chatId: string; createdBy: string; expiresAtMs: number; maxUses: number; uses: number }
  >;
  projects: Map<string, { chatId: string; memberUids: string[] }>;
}

function makeUser(overrides: Partial<UserDoc['privacy']> = {}): UserDoc {
  return {
    createdAt: 1,
    lastActiveAt: 1,
    status: 'active',
    deleteAt: null,
    plan: 'free',
    ageConfirmedAt: 1,
    privacy: {
      lastSeen: 'contacts',
      addToGroups: 'everyone',
      messageMe: 'everyone',
      readReceipts: true,
      aisJoinMyChats: 'ask',
      aisRememberFacts: true,
      ...overrides,
    },
    notifications: {
      messages: true,
      privateChats: true,
      aiReplies: true,
      aiOwnerAlerts: true,
      approvals: true,
      limitWarnings: true,
      keyErrors: true,
      quietHours: { on: false, start: '22:00', end: '07:00' },
      paused: false,
    },
  };
}

function createInMemoryChatStore() {
  let seq = 1;
  let clock = 1_700_000_000_000;
  const tick = () => {
    clock += 1000;
    return clock;
  };

  const state: InMemoryChatState = {
    users: new Map(),
    profiles: new Map(),
    usernames: new Map(),
    blocks: new Set(),
    ais: new Map(),
    chats: new Map(),
    members: new Map(),
    messages: new Map(),
    invites: new Map(),
    projects: new Map(),
  };

  const addSysMsg = (chatId: string, text: string, now: number) => {
    const list = state.messages.get(chatId) ?? [];
    list.push({ kind: 'system', text, createdAtMs: now });
    state.messages.set(chatId, list);
  };

  const syncProjects = (chatId: string, nextMemberUids: string[]) => {
    for (const proj of state.projects.values()) {
      if (proj.chatId === chatId) {
        proj.memberUids = [...nextMemberUids];
      }
    }
  };

  const store: ChatStore = {
    async hasBlockBetween(a, b) {
      return state.blocks.has(`${a}:${b}`) || state.blocks.has(`${b}:${a}`);
    },
    async hasBlocked(blocker, target) {
      return state.blocks.has(`${blocker}:${target}`);
    },
    async getUser(uid) {
      return state.users.get(uid) ?? null;
    },
    async getProfile(uid) {
      return state.profiles.get(uid) ?? null;
    },
    async lookupUsername(lowercase) {
      const uid = state.usernames.get(lowercase);
      if (!uid) return null;
      const profile = state.profiles.get(uid);
      if (!profile || profile.deleted) return null;
      return { uid, profile };
    },
    async getAi(aiId) {
      return state.ais.get(aiId) ?? null;
    },
    async createOrGetDirectChat({ chatId, callerUid, otherUid, callerName, otherName }) {
      if (state.chats.has(chatId)) return { chatId, existing: true };
      const now = tick();
      state.chats.set(chatId, {
        kind: 'dm',
        title: otherName,
        createdBy: callerUid,
        createdAt: now,
        lastMessageAt: now,
        lastPreview: { text: 'Direct chat started', fromName: callerName, ai: false },
        memberUids: [callerUid, otherUid],
        memberCount: 2,
        aiId: null,
        rules: {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: true,
          onlyAdminsAddAIs: false,
          aiPerHour: 15,
          instructions: '',
        },
        summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
      });
      const mMap = new Map<string, ChatMemberDoc>();
      for (const uid of [callerUid, otherUid]) {
        mMap.set(uid, {
          role: 'member',
          joinedAt: now,
          clearedAt: null,
          lastReadAt: now,
          muted: false,
          pinned: false,
          favourite: false,
          archived: false,
        });
      }
      state.members.set(chatId, mMap);
      addSysMsg(chatId, `${callerName} started a direct chat`, now);
      return { chatId, existing: false };
    },
    async createGroupChat({ title, creatorUid, creatorName, acceptedMembers }) {
      const chatId = `grp_${seq++}`;
      const now = tick();
      const memberUids = [creatorUid, ...acceptedMembers.map((m) => m.uid)];
      const sysText =
        acceptedMembers.length > 0
          ? `${creatorName} created ${title} and added ${acceptedMembers.map((m) => m.name).join(', ')}`
          : `${creatorName} created ${title}`;
      state.chats.set(chatId, {
        kind: 'group',
        title,
        createdBy: creatorUid,
        createdAt: now,
        lastMessageAt: now,
        lastPreview: { text: sysText, fromName: creatorName, ai: false },
        memberUids,
        memberCount: memberUids.length,
        aiId: null,
        rules: {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: true,
          onlyAdminsAddAIs: false,
          aiPerHour: 15,
          instructions: '',
        },
        summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
      });
      const mMap = new Map<string, ChatMemberDoc>();
      mMap.set(creatorUid, {
        role: 'owner',
        joinedAt: now,
        clearedAt: null,
        lastReadAt: now,
        muted: false,
        pinned: false,
        favourite: false,
        archived: false,
      });
      for (const m of acceptedMembers) {
        mMap.set(m.uid, {
          role: 'member',
          joinedAt: now,
          clearedAt: null,
          lastReadAt: now,
          muted: false,
          pinned: false,
          favourite: false,
          archived: false,
        });
      }
      state.members.set(chatId, mMap);
      addSysMsg(chatId, sysText, now);
      return { chatId };
    },
    async createOrGetAiChat({ chatId, ownerUid, aiId, aiName }) {
      if (state.chats.has(chatId)) return { chatId, existing: true };
      const now = tick();
      state.chats.set(chatId, {
        kind: 'ai',
        title: aiName,
        createdBy: ownerUid,
        createdAt: now,
        lastMessageAt: now,
        lastPreview: { text: `Private chat with ${aiName} started`, fromName: aiName, ai: true },
        memberUids: [ownerUid],
        memberCount: 1,
        aiId,
        rules: {
          aiMentionOnly: true,
          quietHours: { on: false, start: '23:00', end: '08:00' },
          allowFights: true,
          onlyAdminsAddAIs: false,
          aiPerHour: 15,
          instructions: '',
        },
        summaries: { on: false, time: '20:00', writerAiId: null, includeVotes: true },
      });
      state.members.set(
        chatId,
        new Map([
          [
            ownerUid,
            {
              role: 'owner',
              joinedAt: now,
              clearedAt: null,
              lastReadAt: now,
              muted: false,
              pinned: false,
              favourite: false,
              archived: false,
            },
          ],
        ])
      );
      addSysMsg(chatId, `Private chat with ${aiName} started`, now);
      return { chatId, existing: false };
    },
    async createInvite({ chatId, actorUid, codeGenerator, expiryDays, maxUses }) {
      const chat = state.chats.get(chatId);
      if (!chat) throw new AppError('not_found', 'Chat not found.', 404);
      const member = state.members.get(chatId)?.get(actorUid);
      if (!member || !canManageGroup(member.role)) {
        throw new AppError('forbidden', 'Only admins or owners can create invites.', 403);
      }
      const code = codeGenerator();
      const expiresAtMs = Date.now() + expiryDays * 24 * 60 * 60 * 1000;
      state.invites.set(code, { chatId, createdBy: actorUid, expiresAtMs, maxUses, uses: 0 });
      return { code, expiresAt: new Date(expiresAtMs).toISOString(), maxUses };
    },
    async joinByInvite({ code, uid, displayName }) {
      const inv = state.invites.get(code);
      if (!inv) throw new AppError('invite_not_found', 'Invalid invite.', 404);
      if (inv.expiresAtMs <= Date.now()) throw new AppError('invite_expired', 'Expired.', 410);
      if (inv.uses >= inv.maxUses) throw new AppError('invite_exhausted', 'Max uses reached.', 409);
      const chat = state.chats.get(inv.chatId);
      if (!chat) throw new AppError('not_found', 'Chat missing.', 404);
      if (chat.memberUids.includes(uid)) return { chatId: inv.chatId, alreadyMember: true };
      if (chat.memberUids.length >= GROUP_MAX_MEMBERS) {
        throw new AppError('group_full', 'Group is full.', 409);
      }
      const now = tick();
      inv.uses += 1;
      chat.memberUids = [...chat.memberUids, uid];
      chat.memberCount = chat.memberUids.length;
      chat.lastMessageAt = now;
      state.members.get(inv.chatId)!.set(uid, {
        role: 'member',
        joinedAt: now,
        clearedAt: null,
        lastReadAt: now,
        muted: false,
        pinned: false,
        favourite: false,
        archived: false,
      });
      addSysMsg(inv.chatId, `${displayName} joined via invite code`, now);
      syncProjects(inv.chatId, chat.memberUids);
      return { chatId: inv.chatId, alreadyMember: false };
    },
    async leaveGroup({ chatId, uid, displayName }) {
      const chat = state.chats.get(chatId);
      const mMap = state.members.get(chatId);
      if (!chat || !mMap) throw new AppError('not_found', 'Chat not found.', 404);
      const me = mMap.get(uid);
      if (!me) throw new AppError('forbidden', 'Not a member.', 403);
      const otherOwners = Array.from(mMap.entries()).filter(
        ([k, v]) => k !== uid && v.role === 'owner'
      ).length;
      if (me.role === 'owner' && otherOwners === 0) {
        throw new AppError('owner_required', 'Name another owner first.', 409);
      }
      const now = tick();
      chat.memberUids = chat.memberUids.filter((m) => m !== uid);
      chat.memberCount = chat.memberUids.length;
      chat.lastMessageAt = now;
      mMap.delete(uid);
      addSysMsg(chatId, `${displayName} left the group`, now);
      syncProjects(chatId, chat.memberUids);
      return { chatId };
    },
    async setMemberRole({ chatId, actorUid, actorName, targetUid, targetName, role }) {
      const mMap = state.members.get(chatId);
      if (!mMap) throw new AppError('not_found', 'Chat not found.', 404);
      const actor = mMap.get(actorUid);
      if (!actor || actor.role !== 'owner') {
        throw new AppError('forbidden', 'Only owners can set roles.', 403);
      }
      const target = mMap.get(targetUid);
      if (!target) throw new AppError('not_found', 'Member not found.', 404);
      if (target.role === 'owner' && role !== 'owner') {
        const otherOwners = Array.from(mMap.entries()).filter(
          ([k, v]) => k !== targetUid && v.role === 'owner'
        ).length;
        if (otherOwners === 0) throw new AppError('owner_required', 'Need an owner.', 409);
      }
      target.role = role;
      const now = tick();
      addSysMsg(chatId, `${actorName} made ${targetName} ${role}`, now);
      return { chatId, uid: targetUid, role };
    },
    async removeMember({ chatId, actorUid, actorName, targetUid, targetName }) {
      const chat = state.chats.get(chatId);
      const mMap = state.members.get(chatId);
      if (!chat || !mMap) throw new AppError('not_found', 'Chat not found.', 404);
      const actor = mMap.get(actorUid);
      const target = mMap.get(targetUid);
      if (!actor || !target || !canRemoveMember(actor.role, target.role)) {
        throw new AppError('forbidden', 'Not allowed to remove member.', 403);
      }
      const now = tick();
      chat.memberUids = chat.memberUids.filter((m) => m !== targetUid);
      chat.memberCount = chat.memberUids.length;
      chat.lastMessageAt = now;
      mMap.delete(targetUid);
      addSysMsg(chatId, `${actorName} removed ${targetName}`, now);
      syncProjects(chatId, chat.memberUids);
      return { chatId, removedUid: targetUid };
    },
    async updateChatSettings({ chatId, actorUid, actorName, title }) {
      const chat = state.chats.get(chatId);
      const mMap = state.members.get(chatId);
      if (!chat || !mMap) throw new AppError('not_found', 'Chat not found.', 404);
      const actor = mMap.get(actorUid);
      if (!actor || !canManageGroup(actor.role)) {
        throw new AppError('forbidden', 'Only admins or owners can edit settings.', 403);
      }
      chat.title = title;
      const now = tick();
      addSysMsg(chatId, `${actorName} renamed the group to ${title}`, now);
      return { chatId, title };
    },
    async clearChatForMember({ chatId, uid }) {
      const member = state.members.get(chatId)?.get(uid);
      if (!member) throw new AppError('forbidden', 'Not a member.', 403);
      const now = tick();
      member.clearedAt = now;
      member.lastReadAt = now;
      return { chatId, clearedAt: new Date(now).toISOString() };
    },
    async markAllChatsRead({ uid, maxChats }) {
      const updatedChatIds: string[] = [];
      const now = tick();
      let scanned = 0;
      for (const [chatId, chat] of state.chats.entries()) {
        if (!chat.memberUids.includes(uid)) continue;
        scanned += 1;
        if (scanned > maxChats) break;
        const member = state.members.get(chatId)?.get(uid);
        if (!member) continue;
        if (Number(chat.lastMessageAt) > Number(member.lastReadAt ?? 0)) {
          member.lastReadAt = now;
          updatedChatIds.push(chatId);
        }
      }
      return { updatedChatIds, updatedCount: updatedChatIds.length };
    },
  };

  return { state, store, tick };
}

async function requestJson(
  server: http.Server,
  method: string,
  urlPath: string,
  uid: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const addr = server.address() as { port: number };
  const res = await fetch(`http://127.0.0.1:${addr.port}${urlPath}`, {
    method,
    headers: {
      'x-test-uid': uid,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

test('Task 5 pure validators and unread count discipline work as specified', () => {
  assert.equal(buildDirectChatId('u_b', 'u_a'), 'dm_u_a_u_b');
  assert.equal(buildAiChatId('u_a', 'atlas'), 'ai_u_a_atlas');
  assert.equal(validateGroupTitle('').ok, false);
  assert.equal(validateGroupTitle('a'.repeat(61)).ok, false);
  assert.equal(validateGroupTitle('Flat 4B').ok, true);

  const tooMany = Array.from({ length: GROUP_MAX_MEMBERS }, (_, i) => `u_${i}`);
  assert.equal(validateGroupMemberUids(tooMany, 'creator').ok, false);

  const code = generateInviteCode();
  assert.equal(code.length, INVITE_CODE_LENGTH);
  assert.equal(normalizeInviteCode(` ${code.toLowerCase()} `), code);
  assert.equal(normalizeLookupUsername('@Maya_Chen'), 'maya_chen');
  assert.equal(normalizeLookupUsername('ab'), null);

  assert.equal(validateChatSettingsPatch({ title: 'New Name', unknown: 1 }).ok, false);
  assert.equal(validateChatSettingsPatch({ title: 'New Name' }).ok, true);

  assert.equal(canRemoveMember('owner', 'admin'), true);
  assert.equal(canRemoveMember('admin', 'member'), true);
  assert.equal(canRemoveMember('admin', 'owner'), false);
  assert.equal(canRemoveMember('member', 'member'), false);

  // Unread count discipline: 99+ cap & max 10 visible chats
  assert.deepEqual(formatUnreadBadge(0), { count: 0, label: undefined });
  assert.deepEqual(formatUnreadBadge(12), { count: 12, label: '12' });
  assert.deepEqual(formatUnreadBadge(100), { count: 100, label: '99+' });
  assert.deepEqual(formatUnreadBadge(250), { count: 100, label: '99+' });

  const candidates = Array.from({ length: 15 }, (_, i) => ({
    chatId: `c${i}`,
    lastMessageAtMs: 2000,
    lastReadAtMs: i % 2 === 0 ? 1000 : 2500,
  }));
  const needing = selectChatsNeedingUnreadQuery(candidates);
  assert.equal(needing.length, 5); // out of first 10 visible chats, indices 0,2,4,6,8 are unread
  assert.deepEqual(
    filterMessagesAfterClearedAt(
      [
        { id: 'old', createdAtMs: 100 },
        { id: 'new', createdAtMs: 500 },
      ],
      300
    ).map((m) => m.id),
    ['new']
  );
});

test('Task 5 HTTP routes enforce blocks, privacy, group invites, last-owner rule, project sync, clear, read-all, and exact lookup', async () => {
  const { state, store, tick } = createInMemoryChatStore();

  state.users.set('u_alice', makeUser({ messageMe: 'everyone', addToGroups: 'everyone' }));
  state.users.set('u_bob', makeUser({ messageMe: 'contacts', addToGroups: 'contacts' }));
  state.users.set('u_carol', makeUser({ messageMe: 'everyone', addToGroups: 'everyone' }));
  state.users.set('u_dave', makeUser({ messageMe: 'everyone', addToGroups: 'everyone' }));

  state.profiles.set('u_alice', { displayName: 'Alice', username: 'alice', photoUrl: null, deleted: false });
  state.profiles.set('u_bob', { displayName: 'Bob', username: 'bob', photoUrl: null, deleted: false });
  state.profiles.set('u_carol', { displayName: 'Carol', username: 'carol', photoUrl: null, deleted: false });
  state.profiles.set('u_dave', { displayName: 'Dave', username: 'dave', photoUrl: null, deleted: false });
  state.usernames.set('alice', 'u_alice');
  state.usernames.set('bob', 'u_bob');
  state.usernames.set('carol', 'u_carol');

  state.blocks.add('u_dave:u_alice'); // Dave blocked Alice
  state.ais.set('ai_atlas', {
    ownerId: 'u_alice',
    name: 'Atlas',
    status: 'active',
  });

  const contacts = new Set<string>();
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createChatRouter({
      store,
      contactCheck: async (a, b) => contacts.has(`${a}:${b}`) || contacts.has(`${b}:${a}`),
      authMiddleware: (req, _res, next) => {
        const uid = req.header('x-test-uid');
        if (!uid) return next(new AppError('unauthenticated', 'Auth required.', 401));
        (req as AuthenticatedRequest).uid = uid;
        (req as AuthenticatedRequest).user = {
          uid,
          email: `${uid}@example.com`,
          emailVerified: true,
          name: uid,
          picture: null,
        };
        next();
      },
    })
  );
  app.use(errorHandler);

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    // 1. Exact username lookup
    const lookupOk = await requestJson(server, 'GET', '/api/people/lookup?username=@Carol', 'u_alice');
    assert.equal(lookupOk.status, 200);
    assert.equal((lookupOk.json.data as { uid: string }).uid, 'u_carol');

    const lookupMiss = await requestJson(server, 'GET', '/api/people/lookup?username=car', 'u_alice');
    assert.equal(lookupMiss.status, 404);
    assert.equal(lookupMiss.json.code, 'not_found');

    // 2. Direct chat (Task 22 silent blocking): Dave blocked Alice, so Alice's DM succeeds silently;
    // Dave trying to start a DM with Alice (whom Dave blocked) gets 'blocked'; contacts-only -> 'not_allowed'.
    const dmSilentToBlocker = await requestJson(server, 'POST', '/api/chats/direct', 'u_alice', {
      otherUid: 'u_dave',
    });
    assert.equal(dmSilentToBlocker.status, 200);

    const dmBlockerBlocked = await requestJson(server, 'POST', '/api/chats/direct', 'u_dave', {
      otherUid: 'u_alice',
    });
    assert.equal(dmBlockerBlocked.status, 403);
    assert.equal(dmBlockerBlocked.json.code, 'blocked');

    const dmNotAllowed = await requestJson(server, 'POST', '/api/chats/direct', 'u_alice', {
      otherUid: 'u_bob',
    });
    assert.equal(dmNotAllowed.status, 403);
    assert.equal(dmNotAllowed.json.code, 'not_allowed');

    const dmCreate = await requestJson(server, 'POST', '/api/chats/direct', 'u_alice', {
      otherUid: 'u_carol',
    });
    assert.equal(dmCreate.status, 200);
    const dmData1 = dmCreate.json.data as { chatId: string; existing: boolean };
    assert.equal(dmData1.existing, false);

    const dmAgain = await requestJson(server, 'POST', '/api/chats/direct', 'u_carol', {
      otherUid: 'u_alice',
    });
    assert.equal(dmAgain.status, 200);
    const dmData2 = dmAgain.json.data as { chatId: string; existing: boolean };
    assert.equal(dmData2.existing, true);
    assert.equal(dmData2.chatId, dmData1.chatId);

    // 3. Group creation skips blocked & non-contact contacts-only users and returns {skipped}
    const grpRes = await requestJson(server, 'POST', '/api/chats/group', 'u_alice', {
      title: 'Flat 4B',
      memberUids: ['u_carol', 'u_bob', 'u_dave'],
    });
    assert.equal(grpRes.status, 200);
    const grpData = grpRes.json.data as { chatId: string; skipped: string[] };
    assert.deepEqual(grpData.skipped.sort(), ['u_bob', 'u_dave']);
    assert.equal(state.chats.get(grpData.chatId)!.memberCount, 2);
    assert.equal(state.members.get(grpData.chatId)!.get('u_alice')!.role, 'owner');

    // Attach a linked project to verify projects.memberUids stays in step
    state.projects.set('proj_1', {
      chatId: grpData.chatId,
      memberUids: [...state.chats.get(grpData.chatId)!.memberUids],
    });

    // 4. Invite creation (owner/admin only) + join by code + project sync
    const invForbidden = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/invite`,
      'u_carol'
    );
    assert.equal(invForbidden.status, 403);

    const invOk = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/invite`,
      'u_alice'
    );
    assert.equal(invOk.status, 200);
    const invData = invOk.json.data as { code: string; maxUses: number };
    assert.equal(invData.code.length, INVITE_CODE_LENGTH);
    assert.equal(invData.maxUses, INVITE_MAX_USES);

    const joinRes = await requestJson(server, 'POST', '/api/chats/join', 'u_bob', {
      code: invData.code,
    });
    assert.equal(joinRes.status, 200);
    assert.equal(state.chats.get(grpData.chatId)!.memberCount, 3);
    assert.equal(state.invites.get(invData.code)!.uses, 1);
    assert.deepEqual(
      state.projects.get('proj_1')!.memberUids,
      state.chats.get(grpData.chatId)!.memberUids
    );

    // 5. Rename group, last-owner leave guard ('owner_required'), promote, leave, remove
    const renameRes = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/settings`,
      'u_alice',
      { title: 'Flat 4B Berlin' }
    );
    assert.equal(renameRes.status, 200);
    assert.equal(state.chats.get(grpData.chatId)!.title, 'Flat 4B Berlin');

    const leaveFail = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/leave`,
      'u_alice'
    );
    assert.equal(leaveFail.status, 409);
    assert.equal(leaveFail.json.code, 'owner_required');

    const promoteRes = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/members/u_carol/role`,
      'u_alice',
      { role: 'owner' }
    );
    assert.equal(promoteRes.status, 200);

    const leaveOk = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/leave`,
      'u_alice'
    );
    assert.equal(leaveOk.status, 200);
    assert.equal(state.chats.get(grpData.chatId)!.memberCount, 2);
    assert.equal(state.projects.get('proj_1')!.memberUids.includes('u_alice'), false);

    const removeOk = await requestJson(
      server,
      'POST',
      `/api/chats/${grpData.chatId}/members/u_bob/remove`,
      'u_carol'
    );
    assert.equal(removeOk.status, 200);
    assert.equal(state.chats.get(grpData.chatId)!.memberCount, 1);
    assert.deepEqual(state.projects.get('proj_1')!.memberUids, ['u_carol']);

    // 6. Private AI chat (one per AI, owner only)
    const aiForbidden = await requestJson(server, 'POST', '/api/chats/ai', 'u_carol', {
      aiId: 'ai_atlas',
    });
    assert.equal(aiForbidden.status, 403);

    const aiCreate1 = await requestJson(server, 'POST', '/api/chats/ai', 'u_alice', {
      aiId: 'ai_atlas',
    });
    assert.equal(aiCreate1.status, 200);
    assert.equal((aiCreate1.json.data as { existing: boolean }).existing, false);

    const aiCreate2 = await requestJson(server, 'POST', '/api/chats/ai', 'u_alice', {
      aiId: 'ai_atlas',
    });
    assert.equal(aiCreate2.status, 200);
    assert.equal((aiCreate2.json.data as { existing: boolean }).existing, true);

    // 7. Clear DM sets clearedAt and read-all marks unread chats up to PAGE_SIZE
    const clearRes = await requestJson(
      server,
      'POST',
      `/api/chats/${dmData1.chatId}/clear`,
      'u_alice'
    );
    assert.equal(clearRes.status, 200);
    assert.ok(state.members.get(dmData1.chatId)!.get('u_alice')!.clearedAt);

    // Advance lastMessageAt on Alice's DM so read-all detects unread
    state.chats.get(dmData1.chatId)!.lastMessageAt = tick();
    const readAllRes = await requestJson(server, 'POST', '/api/chats/read-all', 'u_alice');
    assert.equal(readAllRes.status, 200);
    const readAllData = readAllRes.json.data as { updatedChatIds: string[]; updatedCount: number };
    assert.ok(readAllData.updatedCount >= 1);
    assert.ok(readAllData.updatedCount <= PAGE_SIZE);
    assert.ok(readAllData.updatedChatIds.includes(dmData1.chatId));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
