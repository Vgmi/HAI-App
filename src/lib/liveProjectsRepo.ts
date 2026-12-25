import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  Timestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  PAGE_SIZE,
  PROJECT_FILES_QUERY_LIMIT,
  PROJECT_NOTES_QUERY_LIMIT,
  PROJECT_TASKS_QUERY_LIMIT,
} from '../config';
import type {
  ProfileDoc,
  ProjectDoc,
  ProjectFileDoc,
  ProjectItem,
  ProjectNote,
  ProjectNoteDoc,
  ProjectTaskDoc,
  TaskItem,
} from '../types';
import { auth, db } from './firebase';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function logFirestoreProjectError(error: unknown, operationType: OperationType, path: string): void {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) ?? [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

function tsToMs(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (
    typeof val === 'object' &&
    'seconds' in val &&
    typeof (val as { seconds?: unknown }).seconds === 'number'
  ) {
    return (val as { seconds: number }).seconds * 1000;
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function formatProjectTimestamp(ms: number): string {
  if (!ms) return 'Just now';
  const now = new Date();
  const d = new Date(ms);
  const sameDay =
    now.getFullYear() === d.getFullYear() &&
    now.getMonth() === d.getMonth() &&
    now.getDate() === d.getDate();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const profileNameCache = new Map<string, string>();

async function resolveProfileName(uid: string, localNames?: Map<string, string>): Promise<string> {
  if (localNames?.has(uid)) return localNames.get(uid)!;
  if (profileNameCache.has(uid)) return profileNameCache.get(uid)!;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (snap.exists()) {
      const data = snap.data() as ProfileDoc;
      const name = data.displayName?.trim() || `@${data.username}`;
      profileNameCache.set(uid, name);
      return name;
    }
  } catch {
    // Non-blocking fallback
  }
  return 'Member';
}

/**
 * Task 8: Clients read projects with ONE bounded query on memberUids.
 */
export function subscribeLiveProjects(
  uid: string,
  getChatName: (chatId: string | null) => string,
  onProjects: (projects: ProjectItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'projects'),
    where('memberUids', 'array-contains', uid),
    limit(PAGE_SIZE)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ProjectItem[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data() as ProjectDoc;
        const updatedAtMs = tsToMs(data.updatedAt);
        const memberUids = Array.isArray(data.memberUids) ? data.memberUids : [uid];
        const chatId = data.chatId ?? null;
        return {
          id: docSnap.id,
          title: data.name || 'Untitled project',
          chatId,
          chatName: chatId ? getChatName(chatId) : 'Personal',
          createdBy: data.createdBy,
          memberUids,
          updatedAt: formatProjectTimestamp(updatedAtMs),
          updatedAtMs,
          dueDate: data.due ?? undefined,
          membersCount: memberUids.length,
          rules: {
            collectTasks: Boolean(data.rules?.collectTasks),
            decisionsToNotes: Boolean(data.rules?.decisionsToNotes),
            saveFiles: Boolean(data.rules?.saveFiles),
          },
          counts: {
            tasksDone: Math.max(0, Number(data.counts?.tasksDone ?? 0) || 0),
            tasksTotal: Math.max(0, Number(data.counts?.tasksTotal ?? 0) || 0),
            notes: Math.max(0, Number(data.counts?.notes ?? 0) || 0),
            files: Math.max(0, Number(data.counts?.files ?? 0) || 0),
          },
          tasks: [],
          notes: [],
          files: [],
        };
      });

      items.sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0));
      onProjects(items);
    },
    (err) => {
      logFirestoreProjectError(err, OperationType.LIST, 'projects');
      onError?.(err);
    }
  );
}

export interface LiveProjectDetails {
  tasks: TaskItem[];
  notes: ProjectNote[];
  files: ProjectItem['files'];
}

/**
 * Task 8: Clients read the active project screen's task, note, and file lists with limited queries.
 */
export function subscribeLiveProjectDetails(
  projectId: string,
  localMemberNames: Map<string, string>,
  onDetails: (details: Partial<LiveProjectDetails>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let active = true;

  const tasksQuery = query(
    collection(db, 'projects', projectId, 'tasks'),
    limit(PROJECT_TASKS_QUERY_LIMIT)
  );
  const notesQuery = query(
    collection(db, 'projects', projectId, 'notes'),
    limit(PROJECT_NOTES_QUERY_LIMIT)
  );
  const filesQuery = query(
    collection(db, 'projects', projectId, 'files'),
    limit(PROJECT_FILES_QUERY_LIMIT)
  );

  const unsubTasks = onSnapshot(
    tasksQuery,
    (snap) => {
      void (async () => {
        const rows = await Promise.all(
          snap.docs.map(async (d) => {
            const data = d.data() as ProjectTaskDoc;
            const createdAtMs = tsToMs(data.createdAt);
            const assignee = data.who
              ? await resolveProfileName(data.who, localMemberNames)
              : undefined;
            const item: TaskItem & { _createdAtMs: number } = {
              id: d.id,
              title: data.text || '',
              done: Boolean(data.done),
              who: data.who ?? null,
              assignee,
              due: data.due ?? undefined,
              from: data.from ?? null,
              ref: data.ref ?? null,
              meta: data.ref ? 'From chat' : undefined,
              _createdAtMs: createdAtMs,
            };
            return item;
          })
        );
        if (!active) return;
        rows.sort((a, b) => a._createdAtMs - b._createdAtMs);
        onDetails({
          tasks: rows.map(({ _createdAtMs: _ignored, ...task }) => task),
        });
      })();
    },
    (err) => {
      logFirestoreProjectError(err, OperationType.LIST, `projects/${projectId}/tasks`);
      onError?.(err);
    }
  );

  const unsubNotes = onSnapshot(
    notesQuery,
    (snap) => {
      void (async () => {
        const rows = await Promise.all(
          snap.docs.map(async (d) => {
            const data = d.data() as ProjectNoteDoc;
            const updatedAtMs = tsToMs(data.updatedAt ?? data.createdAt);
            const author = data.by
              ? await resolveProfileName(data.by, localMemberNames)
              : 'Member';
            const note: ProjectNote & { _updatedAtMs: number } = {
              id: d.id,
              title: data.title || 'Note',
              body: data.body || '',
              by: data.by,
              ai: Boolean(data.ai),
              author: data.ai ? `${author} · AI` : author,
              updatedAt: formatProjectTimestamp(updatedAtMs),
              _updatedAtMs: updatedAtMs,
            };
            return note;
          })
        );
        if (!active) return;
        rows.sort((a, b) => b._updatedAtMs - a._updatedAtMs);
        onDetails({
          notes: rows.map(({ _updatedAtMs: _ignored, ...note }) => note),
        });
      })();
    },
    (err) => {
      logFirestoreProjectError(err, OperationType.LIST, `projects/${projectId}/notes`);
      onError?.(err);
    }
  );

  const unsubFiles = onSnapshot(
    filesQuery,
    (snap) => {
      if (!active) return;
      const files: ProjectItem['files'] = snap.docs.map((d) => {
        const data = d.data() as ProjectFileDoc;
        const sizeKb = Math.max(1, Math.round((data.size || 0) / 1024));
        return {
          id: d.id,
          name: data.name || 'File',
          size: sizeKb >= 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`,
          type: (data.kind || 'FILE').toUpperCase(),
        };
      });
      onDetails({ files });
    },
    (err) => {
      logFirestoreProjectError(err, OperationType.LIST, `projects/${projectId}/files`);
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsubTasks();
    unsubNotes();
    unsubFiles();
  };
}
