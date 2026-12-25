import express, { type NextFunction, type Response } from 'express';
import { Timestamp } from 'firebase-admin/firestore';
import { PAGE_SIZE } from '../../src/config';
import type {
  AddProjectTaskResponse,
  ChatDoc,
  ChatMemberDoc,
  ChatMemberRole,
  DeleteProjectTaskResponse,
  FirestoreTimestamp,
  ListProjectsResponse,
  MessageDoc,
  ProjectCounts,
  ProjectDoc,
  ProjectNoteDoc,
  ProjectRulesConfig,
  ProjectTaskDoc,
  StoredProjectNoteWithId,
  StoredProjectTaskWithId,
  StoredProjectWithId,
  UpdateProjectTaskResponse,
} from '../../src/types';
import { requireAuth, type AuthenticatedRequest } from '../lib/auth';
import { isValidEntityId } from '../lib/chatValidation';
import { AppError } from '../lib/errors';
import { db } from '../lib/firebaseAdmin';
import {
  addProjectTaskSchema,
  adjustCountsForNoteChange,
  adjustCountsForTaskAdd,
  adjustCountsForTaskDelete,
  adjustCountsForTaskToggle,
  applyTaskUpdateToMessageBlocks,
  canUpdateProject,
  createProjectSchema,
  deleteProjectTaskSchema,
  mergeProjectRules,
  normalizeCounts,
  parseProjectNoteAction,
  updateProjectSchema,
  updateProjectTaskSchema,
  type ParsedProjectNoteAction,
} from '../lib/projectValidation';

export interface ProjectStore {
  listProjects?(uid: string): Promise<StoredProjectWithId[]>;

  createProject(params: {
    uid: string;
    name: string;
    chatId: string | null;
    due: string | null;
    rules: ProjectRulesConfig;
    nowMs: number;
  }): Promise<StoredProjectWithId>;

  updateProject(params: {
    projectId: string;
    uid: string;
    name?: string;
    due?: string | null;
    rules?: Partial<ProjectRulesConfig>;
    nowMs: number;
  }): Promise<StoredProjectWithId>;

  addTask(params: {
    projectId: string;
    uid: string;
    text: string;
    who: string | null;
    due: string | null;
    nowMs: number;
  }): Promise<AddProjectTaskResponse>;

  updateTask(params: {
    projectId: string;
    uid: string;
    taskId: string;
    done?: boolean;
    who?: string | null;
    due?: string | null;
    nowMs: number;
  }): Promise<UpdateProjectTaskResponse>;

  deleteTask(params: {
    projectId: string;
    uid: string;
    taskId: string;
    nowMs: number;
  }): Promise<DeleteProjectTaskResponse>;

  mutateNote(params: {
    projectId: string;
    uid: string;
    action: ParsedProjectNoteAction;
    nowMs: number;
  }): Promise<{
    action: 'add' | 'edit' | 'delete';
    note?: StoredProjectNoteWithId;
    noteId: string;
    counts: ProjectCounts;
  }>;
}

const firestoreProjectStore: ProjectStore = {
  async listProjects(uid) {
    const snap = await db
      .collection('projects')
      .where('memberUids', 'array-contains', uid)
      .limit(PAGE_SIZE)
      .get();
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as ProjectDoc),
    }));
  },

  async createProject({ uid, name, chatId, due, rules, nowMs }) {
    const projectRef = db.collection('projects').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      let memberUids: string[] = [uid];

      if (chatId) {
        const chatRef = db.collection('chats').doc(chatId);
        const banRef = db.collection('bans').doc(`${chatId}_${uid}`);
        const [chatSnap, banSnap] = await Promise.all([tx.get(chatRef), tx.get(banRef)]);

        if (!chatSnap.exists) {
          throw new AppError('not_found', 'Linked chat not found.', 404);
        }
        const chat = chatSnap.data() as ChatDoc;
        if (!Array.isArray(chat.memberUids) || !chat.memberUids.includes(uid)) {
          throw new AppError(
            'forbidden',
            'You must be a member of the linked chat to create a project for it.',
            403
          );
        }
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
        memberUids = [...chat.memberUids];
      }

      const projectDoc: ProjectDoc = {
        name,
        chatId,
        createdBy: uid,
        memberUids,
        due,
        rules: {
          collectTasks: rules.collectTasks,
          decisionsToNotes: rules.decisionsToNotes,
          saveFiles: rules.saveFiles,
        },
        counts: {
          tasksDone: 0,
          tasksTotal: 0,
          notes: 0,
          files: 0,
        },
        updatedAt: nowTs,
      };

      tx.set(projectRef, projectDoc);
      return { id: projectRef.id, ...projectDoc };
    });
  },

  async updateProject({ projectId, uid, name, due, rules, nowMs }) {
    const projectRef = db.collection('projects').doc(projectId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const projSnap = await tx.get(projectRef);
      if (!projSnap.exists) {
        throw new AppError('not_found', 'Project not found.', 404);
      }
      const project = projSnap.data() as ProjectDoc;

      let chatRole: ChatMemberRole | null = null;
      if (project.chatId) {
        const memberRef = db
          .collection('chats')
          .doc(project.chatId)
          .collection('members')
          .doc(uid);
        const banRef = db.collection('bans').doc(`${project.chatId}_${uid}`);
        const [memberSnap, banSnap] = await Promise.all([tx.get(memberRef), tx.get(banRef)]);
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
        if (memberSnap.exists) {
          chatRole = (memberSnap.data() as ChatMemberDoc).role;
        }
      }

      if (!canUpdateProject(project, uid, chatRole)) {
        throw new AppError(
          'forbidden',
          'Only the project creator or a chat admin/owner can update this project.',
          403
        );
      }

      const nextDoc: ProjectDoc = {
        ...project,
        name: name !== undefined ? name : project.name,
        due: due !== undefined ? due : project.due,
        rules: mergeProjectRules(project.rules, rules),
        counts: normalizeCounts(project.counts),
        updatedAt: nowTs,
      };

      tx.update(projectRef, {
        name: nextDoc.name,
        due: nextDoc.due,
        rules: nextDoc.rules,
        updatedAt: nowTs,
      });

      return { id: projSnap.id, ...nextDoc };
    });
  },

  async addTask({ projectId, uid, text, who, due, nowMs }) {
    const projectRef = db.collection('projects').doc(projectId);
    const taskRef = projectRef.collection('tasks').doc();
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const projSnap = await tx.get(projectRef);
      if (!projSnap.exists) {
        throw new AppError('not_found', 'Project not found.', 404);
      }
      const project = projSnap.data() as ProjectDoc;
      if (!Array.isArray(project.memberUids) || !project.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this project.', 403);
      }

      if (project.chatId) {
        const banSnap = await tx.get(db.collection('bans').doc(`${project.chatId}_${uid}`));
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
      }

      if (who !== null && !project.memberUids.includes(who)) {
        throw new AppError(
          'validation_error',
          'Task assignee must be a member of this project.',
          400
        );
      }

      const taskDoc: ProjectTaskDoc = {
        text,
        who,
        done: false,
        due,
        from: uid,
        ref: null,
        createdAt: nowTs,
      };
      const nextCounts = adjustCountsForTaskAdd(project.counts, false);

      tx.set(taskRef, taskDoc);
      tx.update(projectRef, {
        counts: nextCounts,
        updatedAt: nowTs,
      });

      return {
        task: { id: taskRef.id, ...taskDoc },
        counts: nextCounts,
      };
    });
  },

  async updateTask({ projectId, uid, taskId, done, who, due, nowMs }) {
    const projectRef = db.collection('projects').doc(projectId);
    const taskRef = projectRef.collection('tasks').doc(taskId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [projSnap, taskSnap] = await Promise.all([tx.get(projectRef), tx.get(taskRef)]);
      if (!projSnap.exists) {
        throw new AppError('not_found', 'Project not found.', 404);
      }
      const project = projSnap.data() as ProjectDoc;
      if (!Array.isArray(project.memberUids) || !project.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this project.', 403);
      }

      if (project.chatId) {
        const banSnap = await tx.get(db.collection('bans').doc(`${project.chatId}_${uid}`));
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
      }

      if (!taskSnap.exists) {
        throw new AppError('not_found', 'Task not found.', 404);
      }
      const existingTask = taskSnap.data() as ProjectTaskDoc;

      if (who !== undefined && who !== null && !project.memberUids.includes(who)) {
        throw new AppError(
          'validation_error',
          'Task assignee must be a member of this project.',
          400
        );
      }

      const nextDone = done !== undefined ? done : existingTask.done;
      const nextWho = who !== undefined ? who : existingTask.who;
      const nextDue = due !== undefined ? due : existingTask.due;

      // Bi-directional sync in ONE transaction: read linked chat message before any writes
      let syncedChatMessage = false;
      let msgRefToUpdate: FirebaseFirestore.DocumentReference | null = null;
      let nextMsgBlocks: MessageDoc['blocks'] | null = null;

      if (
        existingTask.ref &&
        typeof existingTask.ref === 'object' &&
        existingTask.ref.chatId &&
        existingTask.ref.messageId &&
        existingTask.ref.itemId &&
        project.chatId === existingTask.ref.chatId &&
        (done !== undefined || who !== undefined)
      ) {
        const msgRef = db
          .collection('chats')
          .doc(existingTask.ref.chatId)
          .collection('messages')
          .doc(existingTask.ref.messageId);
        const msgSnap = await tx.get(msgRef);
        if (msgSnap.exists) {
          const msg = msgSnap.data() as MessageDoc;
          if (!msg.deletedAt) {
            const syncResult = applyTaskUpdateToMessageBlocks(msg.blocks, existingTask.ref.itemId, {
              ...(done !== undefined ? { done: nextDone } : {}),
              ...(who !== undefined ? { who: nextWho } : {}),
            });
            if (syncResult.updated) {
              msgRefToUpdate = msgRef;
              nextMsgBlocks = syncResult.blocks;
              syncedChatMessage = true;
            }
          }
        }
      }

      const nextCounts = adjustCountsForTaskToggle(project.counts, existingTask.done, nextDone);
      const updatedTask: ProjectTaskDoc = {
        ...existingTask,
        done: nextDone,
        who: nextWho,
        due: nextDue,
      };

      tx.update(taskRef, {
        done: nextDone,
        who: nextWho,
        due: nextDue,
      });
      tx.update(projectRef, {
        counts: nextCounts,
        updatedAt: nowTs,
      });
      if (msgRefToUpdate && nextMsgBlocks) {
        tx.update(msgRefToUpdate, { blocks: nextMsgBlocks });
      }

      return {
        task: { id: taskSnap.id, ...updatedTask },
        counts: nextCounts,
        syncedChatMessage,
      };
    });
  },

  async deleteTask({ projectId, uid, taskId, nowMs }) {
    const projectRef = db.collection('projects').doc(projectId);
    const taskRef = projectRef.collection('tasks').doc(taskId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const [projSnap, taskSnap] = await Promise.all([tx.get(projectRef), tx.get(taskRef)]);
      if (!projSnap.exists) {
        throw new AppError('not_found', 'Project not found.', 404);
      }
      const project = projSnap.data() as ProjectDoc;
      if (!Array.isArray(project.memberUids) || !project.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this project.', 403);
      }

      if (project.chatId) {
        const banSnap = await tx.get(db.collection('bans').doc(`${project.chatId}_${uid}`));
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
      }

      if (!taskSnap.exists) {
        throw new AppError('not_found', 'Task not found.', 404);
      }
      const existingTask = taskSnap.data() as ProjectTaskDoc;
      const nextCounts = adjustCountsForTaskDelete(project.counts, Boolean(existingTask.done));

      tx.delete(taskRef);
      tx.update(projectRef, {
        counts: nextCounts,
        updatedAt: nowTs,
      });

      return { taskId, counts: nextCounts };
    });
  },

  async mutateNote({ projectId, uid, action, nowMs }) {
    const projectRef = db.collection('projects').doc(projectId);
    const nowTs = Timestamp.fromMillis(nowMs) as unknown as FirestoreTimestamp;

    return db.runTransaction(async (tx) => {
      const projSnap = await tx.get(projectRef);
      if (!projSnap.exists) {
        throw new AppError('not_found', 'Project not found.', 404);
      }
      const project = projSnap.data() as ProjectDoc;
      if (!Array.isArray(project.memberUids) || !project.memberUids.includes(uid)) {
        throw new AppError('forbidden', 'You are not a member of this project.', 403);
      }

      if (project.chatId) {
        const banSnap = await tx.get(db.collection('bans').doc(`${project.chatId}_${uid}`));
        if (banSnap.exists) {
          throw new AppError('banned', 'You are banned from this chat.', 403);
        }
      }

      if (action.action === 'add') {
        const noteRef = projectRef.collection('notes').doc();
        const noteDoc: ProjectNoteDoc = {
          title: action.title,
          body: action.body,
          by: uid,
          ai: false,
          createdAt: nowTs,
          updatedAt: nowTs,
        };
        const nextCounts = adjustCountsForNoteChange(project.counts, 1);

        tx.set(noteRef, noteDoc);
        tx.update(projectRef, {
          counts: nextCounts,
          updatedAt: nowTs,
        });

        return {
          action: 'add' as const,
          note: { id: noteRef.id, ...noteDoc },
          noteId: noteRef.id,
          counts: nextCounts,
        };
      }

      const noteRef = projectRef.collection('notes').doc(action.noteId);
      const noteSnap = await tx.get(noteRef);
      if (!noteSnap.exists) {
        throw new AppError('not_found', 'Note not found.', 404);
      }
      const existingNote = noteSnap.data() as ProjectNoteDoc;

      if (action.action === 'edit') {
        const updatedNote: ProjectNoteDoc = {
          ...existingNote,
          title: action.title !== undefined ? action.title : existingNote.title,
          body: action.body !== undefined ? action.body : existingNote.body,
          updatedAt: nowTs,
        };
        const counts = normalizeCounts(project.counts);

        tx.update(noteRef, {
          title: updatedNote.title,
          body: updatedNote.body,
          updatedAt: nowTs,
        });
        tx.update(projectRef, {
          updatedAt: nowTs,
        });

        return {
          action: 'edit' as const,
          note: { id: noteSnap.id, ...updatedNote },
          noteId: noteSnap.id,
          counts,
        };
      }

      // action === 'delete'
      const nextCounts = adjustCountsForNoteChange(project.counts, -1);
      tx.delete(noteRef);
      tx.update(projectRef, {
        counts: nextCounts,
        updatedAt: nowTs,
      });

      return {
        action: 'delete' as const,
        noteId: noteSnap.id,
        counts: nextCounts,
      };
    });
  },
};

export interface ProjectRouterDeps {
  store?: ProjectStore;
  authMiddleware?: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
  nowFn?: () => number;
}

export function createProjectRouter(deps: ProjectRouterDeps = {}): express.Router {
  const store = deps.store ?? firestoreProjectStore;
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const nowFn = deps.nowFn ?? (() => Date.now());

  const router = express.Router();

  // POST /api/projects { name, chatId?, due?, rules: { collectTasks, decisionsToNotes, saveFiles } }
  router.post(
    '/projects',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const parsed = createProjectSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid project payload.',
            400
          );
        }

        const project = await store.createProject({
          uid,
          name: parsed.data.name,
          chatId: parsed.data.chatId ?? null,
          due: parsed.data.due ?? null,
          rules: parsed.data.rules,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: { project } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/projects/:id/update { name?, due?, rules? }
  router.post(
    '/projects/:id/update',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projectId = req.params.id;
        if (!isValidEntityId(projectId)) {
          throw new AppError('validation_error', 'Invalid project ID.', 400);
        }

        const parsed = updateProjectSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid project update payload.',
            400
          );
        }

        const project = await store.updateProject({
          projectId,
          uid,
          name: parsed.data.name,
          due: parsed.data.due,
          rules: parsed.data.rules,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: { project } });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/projects/:id/tasks { text, who?, due? }
  router.post(
    '/projects/:id/tasks',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projectId = req.params.id;
        if (!isValidEntityId(projectId)) {
          throw new AppError('validation_error', 'Invalid project ID.', 400);
        }

        const parsed = addProjectTaskSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid project task payload.',
            400
          );
        }

        const result = await store.addTask({
          projectId,
          uid,
          text: parsed.data.text,
          who: parsed.data.who ?? null,
          due: parsed.data.due ?? null,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/projects/:id/tasks/update { taskId, done?, who?, due? }
  router.post(
    '/projects/:id/tasks/update',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projectId = req.params.id;
        if (!isValidEntityId(projectId)) {
          throw new AppError('validation_error', 'Invalid project ID.', 400);
        }

        const parsed = updateProjectTaskSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid task update payload.',
            400
          );
        }

        const result = await store.updateTask({
          projectId,
          uid,
          taskId: parsed.data.taskId,
          done: parsed.data.done,
          who: parsed.data.who,
          due: parsed.data.due,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/projects/:id/tasks/delete { taskId }
  router.post(
    '/projects/:id/tasks/delete',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projectId = req.params.id;
        if (!isValidEntityId(projectId)) {
          throw new AppError('validation_error', 'Invalid project ID.', 400);
        }

        const parsed = deleteProjectTaskSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppError(
            'validation_error',
            parsed.error.issues[0]?.message || 'Invalid task delete payload.',
            400
          );
        }

        const result = await store.deleteTask({
          projectId,
          uid,
          taskId: parsed.data.taskId,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // POST /api/projects/:id/notes (add, edit, delete)
  router.post(
    '/projects/:id/notes',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projectId = req.params.id;
        if (!isValidEntityId(projectId)) {
          throw new AppError('validation_error', 'Invalid project ID.', 400);
        }

        const parsed = parseProjectNoteAction(req.body);
        if (!parsed.ok) {
          throw new AppError('validation_error', parsed.message, 400);
        }

        const result = await store.mutateNote({
          projectId,
          uid,
          action: parsed.data,
          nowMs: nowFn(),
        });

        res.json({ ok: true, data: result });
      } catch (err) {
        next(err);
      }
    }
  );

  // GET /api/projects (bounded member-only list fallback if client Firestore listener hiccups)
  router.get(
    '/projects',
    authMiddleware,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const uid = req.uid!;
        const projects = store.listProjects ? await store.listProjects(uid) : [];
        const data: ListProjectsResponse = { projects };
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
