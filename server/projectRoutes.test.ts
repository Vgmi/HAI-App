import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import express, { type NextFunction, type Response } from 'express';
import type {
  ChatDoc,
  ChatMemberRole,
  FirestoreTimestamp,
  ProjectDoc,
  ProjectNoteDoc,
  ProjectTaskDoc,
  StoredBlock,
  StoredProjectNoteWithId,
  StoredProjectTaskWithId,
  StoredProjectWithId,
} from '../src/types';
import type { AuthenticatedRequest } from './lib/auth';
import { AppError, errorHandler } from './lib/errors';
import {
  adjustCountsForNoteChange,
  adjustCountsForTaskAdd,
  adjustCountsForTaskDelete,
  adjustCountsForTaskToggle,
  applyTaskUpdateToMessageBlocks,
  canUpdateProject,
  mergeProjectRules,
  normalizeCounts,
} from './lib/projectValidation';
import { createProjectRouter, type ProjectStore } from './routes/projectRoutes';

function makeFakeTimestamp(ms: number): FirestoreTimestamp {
  return {
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toMillis: () => ms,
    toDate: () => new Date(ms),
  } as unknown as FirestoreTimestamp;
}

function createFakeProjectStore() {
  let idSeq = 1;
  const chats = new Map<string, Pick<ChatDoc, 'memberUids'>>();
  const chatRoles = new Map<string, ChatMemberRole>(); // `${chatId}:${uid}`
  const bans = new Set<string>(); // `${chatId}_${uid}`
  const projects = new Map<string, ProjectDoc>();
  const tasks = new Map<string, Map<string, ProjectTaskDoc>>();
  const notes = new Map<string, Map<string, ProjectNoteDoc>>();
  const messages = new Map<string, { blocks: StoredBlock[] }>(); // `${chatId}:${messageId}`

  function reset() {
    idSeq = 1;
    chats.clear();
    chatRoles.clear();
    bans.clear();
    projects.clear();
    tasks.clear();
    notes.clear();
    messages.clear();

    chats.set('flat-4b', { memberUids: ['alice', 'bob', 'carol'] });
    chatRoles.set('flat-4b:alice', 'owner');
    chatRoles.set('flat-4b:bob', 'admin');
    chatRoles.set('flat-4b:carol', 'member');
  }

  reset();

  const store: ProjectStore = {
    async createProject({ uid, name, chatId, due, rules, nowMs }) {
      const nowTs = makeFakeTimestamp(nowMs);
      let memberUids = [uid];
      if (chatId) {
        const chat = chats.get(chatId);
        if (!chat) throw new AppError('not_found', 'Linked chat not found.', 404);
        if (!chat.memberUids.includes(uid)) {
          throw new AppError('forbidden', 'Not a member of linked chat.', 403);
        }
        if (bans.has(`${chatId}_${uid}`)) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
        memberUids = [...chat.memberUids];
      }
      const id = `proj_${idSeq++}`;
      const doc: ProjectDoc = {
        name,
        chatId,
        createdBy: uid,
        memberUids,
        due,
        rules: { ...rules },
        counts: { tasksDone: 0, tasksTotal: 0, notes: 0, files: 0 },
        updatedAt: nowTs,
      };
      projects.set(id, doc);
      tasks.set(id, new Map());
      notes.set(id, new Map());
      return { id, ...doc };
    },

    async updateProject({ projectId, uid, name, due, rules, nowMs }) {
      const proj = projects.get(projectId);
      if (!proj) throw new AppError('not_found', 'Project not found.', 404);
      if (proj.chatId && bans.has(`${proj.chatId}_${uid}`)) {
        throw new AppError('banned', 'Banned.', 403);
      }
      const role = proj.chatId ? (chatRoles.get(`${proj.chatId}:${uid}`) ?? null) : null;
      if (!canUpdateProject(proj, uid, role)) {
        throw new AppError('forbidden', 'Not allowed to update project.', 403);
      }
      const next: ProjectDoc = {
        ...proj,
        name: name !== undefined ? name : proj.name,
        due: due !== undefined ? due : proj.due,
        rules: mergeProjectRules(proj.rules, rules),
        counts: normalizeCounts(proj.counts),
        updatedAt: makeFakeTimestamp(nowMs),
      };
      projects.set(projectId, next);
      return { id: projectId, ...next };
    },

    async addTask({ projectId, uid, text, who, due, nowMs }) {
      const proj = projects.get(projectId);
      if (!proj) throw new AppError('not_found', 'Project not found.', 404);
      if (!proj.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      if (who !== null && !proj.memberUids.includes(who)) {
        throw new AppError('validation_error', 'Assignee must be a member.', 400);
      }
      const id = `task_${idSeq++}`;
      const nowTs = makeFakeTimestamp(nowMs);
      const taskDoc: ProjectTaskDoc = {
        text,
        who,
        done: false,
        due,
        from: uid,
        ref: null,
        createdAt: nowTs,
      };
      tasks.get(projectId)!.set(id, taskDoc);
      const nextCounts = adjustCountsForTaskAdd(proj.counts, false);
      projects.set(projectId, { ...proj, counts: nextCounts, updatedAt: nowTs });
      return { task: { id, ...taskDoc }, counts: nextCounts };
    },

    async updateTask({ projectId, uid, taskId, done, who, due, nowMs }) {
      const proj = projects.get(projectId);
      if (!proj) throw new AppError('not_found', 'Project not found.', 404);
      if (!proj.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      if (who !== undefined && who !== null && !proj.memberUids.includes(who)) {
        throw new AppError('validation_error', 'Assignee must be a member.', 400);
      }
      const projTasks = tasks.get(projectId)!;
      const existing = projTasks.get(taskId);
      if (!existing) throw new AppError('not_found', 'Task not found.', 404);

      const nextDone = done !== undefined ? done : existing.done;
      const nextWho = who !== undefined ? who : existing.who;
      const nextDue = due !== undefined ? due : existing.due;
      const updatedTask: ProjectTaskDoc = {
        ...existing,
        done: nextDone,
        who: nextWho,
        due: nextDue,
      };
      projTasks.set(taskId, updatedTask);

      let syncedChatMessage = false;
      if (existing.ref && (done !== undefined || who !== undefined)) {
        const key = `${existing.ref.chatId}:${existing.ref.messageId}`;
        const msg = messages.get(key);
        if (msg) {
          const applied = applyTaskUpdateToMessageBlocks(msg.blocks, existing.ref.itemId, {
            done,
            who,
          });
          if (applied.updated) {
            msg.blocks = applied.blocks;
            syncedChatMessage = true;
          }
        }
      }

      const nextCounts = adjustCountsForTaskToggle(proj.counts, existing.done, nextDone);
      projects.set(projectId, {
        ...proj,
        counts: nextCounts,
        updatedAt: makeFakeTimestamp(nowMs),
      });

      return {
        task: { id: taskId, ...updatedTask },
        counts: nextCounts,
        syncedChatMessage,
      };
    },

    async deleteTask({ projectId, uid, taskId, nowMs }) {
      const proj = projects.get(projectId);
      if (!proj) throw new AppError('not_found', 'Project not found.', 404);
      if (!proj.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      const projTasks = tasks.get(projectId)!;
      const existing = projTasks.get(taskId);
      if (!existing) throw new AppError('not_found', 'Task not found.', 404);
      projTasks.delete(taskId);
      const nextCounts = adjustCountsForTaskDelete(proj.counts, existing.done);
      projects.set(projectId, {
        ...proj,
        counts: nextCounts,
        updatedAt: makeFakeTimestamp(nowMs),
      });
      return { deleted: true, taskId, counts: nextCounts };
    },

    async mutateNote({ projectId, uid, action, nowMs }) {
      const proj = projects.get(projectId);
      if (!proj) throw new AppError('not_found', 'Project not found.', 404);
      if (!proj.memberUids.includes(uid)) throw new AppError('forbidden', 'Not a member.', 403);
      const projNotes = notes.get(projectId)!;
      const nowTs = makeFakeTimestamp(nowMs);

      if (action.action === 'add') {
        const noteId = `note_${idSeq++}`;
        const noteDoc: ProjectNoteDoc = {
          title: action.title,
          body: action.body,
          by: uid,
          ai: false,
          createdAt: nowTs,
          updatedAt: nowTs,
        };
        projNotes.set(noteId, noteDoc);
        const nextCounts = adjustCountsForNoteChange(proj.counts, 1);
        projects.set(projectId, { ...proj, counts: nextCounts, updatedAt: nowTs });
        return { action: 'add', note: { id: noteId, ...noteDoc }, noteId, counts: nextCounts };
      }

      const existing = projNotes.get(action.noteId);
      if (!existing) throw new AppError('not_found', 'Note not found.', 404);

      if (action.action === 'edit') {
        const updated: ProjectNoteDoc = {
          ...existing,
          title: action.title ?? existing.title,
          body: action.body ?? existing.body,
          updatedAt: nowTs,
        };
        projNotes.set(action.noteId, updated);
        const nextCounts = normalizeCounts(proj.counts);
        projects.set(projectId, { ...proj, updatedAt: nowTs });
        return {
          action: 'edit',
          note: { id: action.noteId, ...updated },
          noteId: action.noteId,
          counts: nextCounts,
        };
      }

      projNotes.delete(action.noteId);
      const nextCounts = adjustCountsForNoteChange(proj.counts, -1);
      projects.set(projectId, { ...proj, counts: nextCounts, updatedAt: nowTs });
      return { action: 'delete', noteId: action.noteId, counts: nextCounts };
    },
  };

  return { store, reset, projects, tasks, notes, messages, bans };
}

describe('Task 8 project routes', () => {
  const fake = createFakeProjectStore();
  let server: http.Server;
  let baseUrl = '';

  const fakeAuthMiddleware = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const uid = req.headers['x-test-uid'];
    if (typeof uid !== 'string' || !uid) {
      next(new AppError('unauthenticated', 'Missing test auth', 401));
      return;
    }
    req.uid = uid;
    req.user = { uid, email: `${uid}@example.com`, emailVerified: true, name: uid, picture: null };
    next();
  };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createProjectRouter({
        store: fake.store,
        authMiddleware: fakeAuthMiddleware,
        nowFn: () => 1_700_000_000_000,
      })
    );
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    fake.reset();
  });

  async function postJson(path: string, body: unknown, uid?: string) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(uid ? { 'x-test-uid': uid } : {}),
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { ok: boolean; data?: Record<string, unknown>; code?: string };
    return { status: res.status, json };
  }

  it('requires authentication on project routes', async () => {
    const res = await postJson('/api/projects', { name: 'No Auth' });
    assert.equal(res.status, 401);
    assert.equal(res.json.ok, false);
  });

  it('creates linked chat projects mirroring memberUids and personal projects for creator only', async () => {
    const linked = await postJson(
      '/api/projects',
      {
        name: 'Flat 4B move-out',
        chatId: 'flat-4b',
        due: 'Due Nov 10',
        rules: { collectTasks: true, decisionsToNotes: true, saveFiles: true },
      },
      'alice'
    );
    assert.equal(linked.status, 200);
    assert.equal(linked.json.ok, true);
    const proj = linked.json.data!.project as StoredProjectWithId;
    assert.deepEqual(proj.memberUids, ['alice', 'bob', 'carol']);
    assert.equal(proj.rules.saveFiles, true);
    assert.deepEqual(proj.counts, { tasksDone: 0, tasksTotal: 0, notes: 0, files: 0 });

    const personal = await postJson(
      '/api/projects',
      { name: 'Personal notes', chatId: null },
      'carol'
    );
    assert.equal(personal.status, 200);
    const pProj = personal.json.data!.project as StoredProjectWithId;
    assert.deepEqual(pProj.memberUids, ['carol']);
    assert.equal(pProj.chatId, null);

    // Non-member of chat is rejected
    const forbidden = await postJson(
      '/api/projects',
      { name: 'Sneaky', chatId: 'flat-4b' },
      'outsider'
    );
    assert.equal(forbidden.status, 403);

    // Banned member of chat is rejected
    fake.bans.add('flat-4b_carol');
    const banned = await postJson(
      '/api/projects',
      { name: 'Banned attempt', chatId: 'flat-4b' },
      'carol'
    );
    assert.equal(banned.status, 403);
    assert.equal(banned.json.code, 'banned');
  });

  it('allows creator or chat admin/owner to update project, denies regular member', async () => {
    const created = await postJson(
      '/api/projects',
      { name: 'Move-out', chatId: 'flat-4b' },
      'alice'
    );
    const projectId = (created.json.data!.project as StoredProjectWithId).id;

    // Regular member carol is forbidden
    const carolUpdate = await postJson(
      `/api/projects/${projectId}/update`,
      { name: 'Carol rename' },
      'carol'
    );
    assert.equal(carolUpdate.status, 403);

    // Chat admin bob can update
    const bobUpdate = await postJson(
      `/api/projects/${projectId}/update`,
      { name: 'Move-out v2', due: 'Nov 12', rules: { saveFiles: true } },
      'bob'
    );
    assert.equal(bobUpdate.status, 200);
    const updated = bobUpdate.json.data!.project as StoredProjectWithId;
    assert.equal(updated.name, 'Move-out v2');
    assert.equal(updated.due, 'Nov 12');
    assert.equal(updated.rules.saveFiles, true);
    assert.equal(updated.rules.collectTasks, true);
  });

  it('adds, updates (with chat message block sync), and deletes tasks with exact counts', async () => {
    const created = await postJson(
      '/api/projects',
      { name: 'Move-out', chatId: 'flat-4b' },
      'alice'
    );
    const projectId = (created.json.data!.project as StoredProjectWithId).id;

    // Add task
    const added = await postJson(
      `/api/projects/${projectId}/tasks`,
      { text: 'Drop off spare keys', who: 'bob', due: 'Oct 29' },
      'carol'
    );
    assert.equal(added.status, 200);
    const task = added.json.data!.task as StoredProjectTaskWithId;
    assert.equal(task.done, false);
    assert.deepEqual(added.json.data!.counts, {
      tasksDone: 0,
      tasksTotal: 1,
      notes: 0,
      files: 0,
    });

    // Attach a chat-message ref to verify bi-directional sync
    fake.tasks.get(projectId)!.get(task.id)!.ref = {
      chatId: 'flat-4b',
      messageId: 'msg_1',
      itemId: 'item_1',
    };
    fake.messages.set('flat-4b:msg_1', {
      blocks: [
        {
          id: 'blk_1',
          type: 'tasks',
          title: 'Tasks',
          items: [{ id: 'item_1', text: 'Drop off spare keys', who: 'bob', done: false }],
        },
      ],
    });

    // Tick task via project route
    const ticked = await postJson(
      `/api/projects/${projectId}/tasks/update`,
      { taskId: task.id, done: true, who: 'alice' },
      'alice'
    );
    assert.equal(ticked.status, 200);
    assert.equal(ticked.json.data!.syncedChatMessage, true);
    assert.deepEqual(ticked.json.data!.counts, {
      tasksDone: 1,
      tasksTotal: 1,
      notes: 0,
      files: 0,
    });
    const msgBlock = fake.messages.get('flat-4b:msg_1')!.blocks[0];
    assert.equal(msgBlock.type, 'tasks');
    if (msgBlock.type === 'tasks') {
      assert.equal(msgBlock.items[0].done, true);
      assert.equal(msgBlock.items[0].who, 'alice');
    }

    // Delete ticked task -> counts drop to 0/0
    const deleted = await postJson(
      `/api/projects/${projectId}/tasks/delete`,
      { taskId: task.id },
      'bob'
    );
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.json.data!.counts, {
      tasksDone: 0,
      tasksTotal: 0,
      notes: 0,
      files: 0,
    });

    // Non-member cannot add task
    const outsider = await postJson(
      `/api/projects/${projectId}/tasks`,
      { text: 'Nope' },
      'outsider'
    );
    assert.equal(outsider.status, 403);
  });

  it('adds, edits, and deletes notes with exact counts', async () => {
    const created = await postJson(
      '/api/projects',
      { name: 'Move-out', chatId: 'flat-4b' },
      'alice'
    );
    const projectId = (created.json.data!.project as StoredProjectWithId).id;

    const added = await postJson(
      `/api/projects/${projectId}/notes`,
      { action: 'add', title: 'Meter reading', body: 'Electricity: 41209 kWh' },
      'bob'
    );
    assert.equal(added.status, 200);
    const note = added.json.data!.note as StoredProjectNoteWithId;
    assert.deepEqual(added.json.data!.counts, {
      tasksDone: 0,
      tasksTotal: 0,
      notes: 1,
      files: 0,
    });

    const edited = await postJson(
      `/api/projects/${projectId}/notes`,
      { action: 'edit', noteId: note.id, body: 'Electricity: 41215 kWh (verified)' },
      'carol'
    );
    assert.equal(edited.status, 200);
    assert.equal(
      (edited.json.data!.note as StoredProjectNoteWithId).body,
      'Electricity: 41215 kWh (verified)'
    );
    assert.equal((edited.json.data!.counts as { notes: number }).notes, 1);

    const deleted = await postJson(
      `/api/projects/${projectId}/notes`,
      { action: 'delete', noteId: note.id },
      'alice'
    );
    assert.equal(deleted.status, 200);
    assert.equal((deleted.json.data!.counts as { notes: number }).notes, 0);

    // Invalid action rejected
    const invalid = await postJson(
      `/api/projects/${projectId}/notes`,
      { action: 'pin', noteId: note.id },
      'alice'
    );
    assert.equal(invalid.status, 400);
  });
});
