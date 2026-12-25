import crypto from 'node:crypto';
import { z } from 'zod';
import {
  MAX_ID_LENGTH,
  MAX_PROJECT_TITLE_LENGTH,
  PROJECT_DUE_MAX_CHARS,
  PROJECT_NOTE_BODY_MAX_CHARS,
  PROJECT_NOTE_TITLE_MAX_CHARS,
  SAFE_ID_PATTERN,
  TASK_ITEM_MAX_CHARS,
} from '../../src/config';
import type {
  ChatMemberRole,
  ProjectCounts,
  ProjectDoc,
  ProjectRulesConfig,
  StoredBlock,
} from '../../src/types';

const safeIdRegex = new RegExp(SAFE_ID_PATTERN);

export const safeIdSchema = z
  .string()
  .trim()
  .min(1, 'ID is required.')
  .max(MAX_ID_LENGTH, 'ID is too long.')
  .regex(safeIdRegex, 'ID contains invalid characters.');

const projectNameSchema = z
  .string()
  .trim()
  .min(1, 'Project name is required.')
  .max(
    MAX_PROJECT_TITLE_LENGTH,
    `Project name must be at most ${MAX_PROJECT_TITLE_LENGTH} characters.`
  );

const optionalDueSchema = z
  .union([
    z
      .string()
      .trim()
      .max(PROJECT_DUE_MAX_CHARS, `Due date must be at most ${PROJECT_DUE_MAX_CHARS} characters.`)
      .transform((v) => (v.length === 0 ? null : v)),
    z.null(),
  ])
  .optional();

const projectRulesSchema = z
  .object({
    collectTasks: z.boolean(),
    decisionsToNotes: z.boolean(),
    saveFiles: z.boolean(),
  })
  .strict();

const projectRulesPatchSchema = z
  .object({
    collectTasks: z.boolean().optional(),
    decisionsToNotes: z.boolean().optional(),
    saveFiles: z.boolean().optional(),
  })
  .strict()
  .refine(
    (r) =>
      r.collectTasks !== undefined ||
      r.decisionsToNotes !== undefined ||
      r.saveFiles !== undefined,
    { message: 'Provide at least one project rule to update.' }
  );

export const createProjectSchema = z
  .object({
    name: projectNameSchema,
    chatId: z.union([safeIdSchema, z.null()]).optional(),
    due: optionalDueSchema,
    rules: projectRulesSchema.optional().default({
      collectTasks: true,
      decisionsToNotes: true,
      saveFiles: false,
    }),
  })
  .strict();

export const updateProjectSchema = z
  .object({
    name: projectNameSchema.optional(),
    due: optionalDueSchema,
    rules: projectRulesPatchSchema.optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.due !== undefined || data.rules !== undefined,
    { message: 'Provide at least one field to update.' }
  );

export const addProjectTaskSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'Task text is required.')
      .max(TASK_ITEM_MAX_CHARS, `Task text must be at most ${TASK_ITEM_MAX_CHARS} characters.`),
    who: z.union([safeIdSchema, z.null()]).optional(),
    due: optionalDueSchema,
  })
  .strict();

export const updateProjectTaskSchema = z
  .object({
    taskId: safeIdSchema,
    done: z.boolean().optional(),
    who: z.union([safeIdSchema, z.null()]).optional(),
    due: optionalDueSchema,
  })
  .strict()
  .refine(
    (data) => data.done !== undefined || data.who !== undefined || data.due !== undefined,
    { message: 'Provide at least one of done, who, or due.' }
  );

export const deleteProjectTaskSchema = z
  .object({
    taskId: safeIdSchema,
  })
  .strict();

const noteTitleSchema = z
  .string()
  .trim()
  .min(1, 'Note title is required.')
  .max(
    PROJECT_NOTE_TITLE_MAX_CHARS,
    `Note title must be at most ${PROJECT_NOTE_TITLE_MAX_CHARS} characters.`
  );

const noteBodySchema = z
  .string()
  .trim()
  .min(1, 'Note body is required.')
  .max(
    PROJECT_NOTE_BODY_MAX_CHARS,
    `Note body must be at most ${PROJECT_NOTE_BODY_MAX_CHARS} characters.`
  );

export const addProjectNoteSchema = z
  .object({
    action: z.literal('add').optional(),
    title: noteTitleSchema,
    body: noteBodySchema,
  })
  .strict();

export const editProjectNoteSchema = z
  .object({
    action: z.literal('edit'),
    noteId: safeIdSchema,
    title: noteTitleSchema.optional(),
    body: noteBodySchema.optional(),
  })
  .strict()
  .refine((data) => data.title !== undefined || data.body !== undefined, {
    message: 'Provide at least one of title or body to edit a note.',
  });

export const deleteProjectNoteSchema = z
  .object({
    action: z.literal('delete'),
    noteId: safeIdSchema,
  })
  .strict();

export type ParsedProjectNoteAction =
  | { action: 'add'; title: string; body: string }
  | { action: 'edit'; noteId: string; title?: string; body?: string }
  | { action: 'delete'; noteId: string };

export function parseProjectNoteAction(
  body: unknown
): { ok: true; data: ParsedProjectNoteAction } | { ok: false; message: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: 'Invalid note request payload.' };
  }
  const rawAction = (body as Record<string, unknown>).action;

  if (rawAction === 'edit') {
    const parsed = editProjectNoteSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, message: parsed.error.issues[0]?.message || 'Invalid note edit payload.' };
    }
    return { ok: true, data: parsed.data };
  }

  if (rawAction === 'delete') {
    const parsed = deleteProjectNoteSchema.safeParse(body);
    if (!parsed.success) {
      return {
        ok: false,
        message: parsed.error.issues[0]?.message || 'Invalid note delete payload.',
      };
    }
    return { ok: true, data: parsed.data };
  }

  if (rawAction === undefined || rawAction === 'add') {
    const parsed = addProjectNoteSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, message: parsed.error.issues[0]?.message || 'Invalid note add payload.' };
    }
    return {
      ok: true,
      data: {
        action: 'add',
        title: parsed.data.title,
        body: parsed.data.body,
      },
    };
  }

  return { ok: false, message: 'Action must be add, edit, or delete.' };
}

/**
 * Deterministic Firestore document ID for a task collected from a chat message's tasks block.
 * Matches SAFE_ID_PATTERN (^[a-zA-Z0-9_\-]+$) and stays well under MAX_ID_LENGTH (128).
 */
export function collectedTaskDocId(messageId: string, itemId: string): string {
  const cleanMsg = messageId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanItem = itemId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const raw = `sync_${cleanMsg}_${cleanItem}`;
  if (raw.length <= 120) return raw;
  const hash = crypto.createHash('sha256').update(`${messageId}:${itemId}`).digest('hex').slice(0, 24);
  return `sync_${hash}`;
}

/**
 * Deterministic Firestore document ID for a note auto-created from a decided decision block.
 */
export function decisionNoteDocId(messageId: string, blockIndex: number): string {
  const cleanMsg = messageId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const raw = `decision_${cleanMsg}_${blockIndex}`;
  if (raw.length <= 120) return raw;
  const hash = crypto
    .createHash('sha256')
    .update(`${messageId}:${blockIndex}`)
    .digest('hex')
    .slice(0, 24);
  return `decision_${hash}`;
}

export function normalizeCounts(counts?: Partial<ProjectCounts> | null): ProjectCounts {
  return {
    tasksDone: Math.max(0, Number(counts?.tasksDone ?? 0) || 0),
    tasksTotal: Math.max(0, Number(counts?.tasksTotal ?? 0) || 0),
    notes: Math.max(0, Number(counts?.notes ?? 0) || 0),
    files: Math.max(0, Number(counts?.files ?? 0) || 0),
  };
}

export function adjustCountsForTaskAdd(
  counts: Partial<ProjectCounts> | undefined,
  done: boolean
): ProjectCounts {
  const base = normalizeCounts(counts);
  return {
    ...base,
    tasksTotal: base.tasksTotal + 1,
    tasksDone: base.tasksDone + (done ? 1 : 0),
  };
}

export function adjustCountsForTaskToggle(
  counts: Partial<ProjectCounts> | undefined,
  prevDone: boolean,
  nextDone: boolean
): ProjectCounts {
  const base = normalizeCounts(counts);
  if (prevDone === nextDone) return base;
  const nextDoneCount = nextDone
    ? Math.min(base.tasksTotal, base.tasksDone + 1)
    : Math.max(0, base.tasksDone - 1);
  return {
    ...base,
    tasksDone: nextDoneCount,
  };
}

export function adjustCountsForTaskDelete(
  counts: Partial<ProjectCounts> | undefined,
  wasDone: boolean
): ProjectCounts {
  const base = normalizeCounts(counts);
  const nextTotal = Math.max(0, base.tasksTotal - 1);
  const nextDone = Math.min(nextTotal, Math.max(0, base.tasksDone - (wasDone ? 1 : 0)));
  return {
    ...base,
    tasksTotal: nextTotal,
    tasksDone: nextDone,
  };
}

export function adjustCountsForNoteChange(
  counts: Partial<ProjectCounts> | undefined,
  delta: 1 | -1
): ProjectCounts {
  const base = normalizeCounts(counts);
  return {
    ...base,
    notes: Math.max(0, base.notes + delta),
  };
}

export function canUpdateProject(
  project: Pick<ProjectDoc, 'createdBy' | 'chatId' | 'memberUids'>,
  uid: string,
  chatRole: ChatMemberRole | null
): boolean {
  if (!Array.isArray(project.memberUids) || !project.memberUids.includes(uid)) {
    return false;
  }
  if (project.createdBy === uid) return true;
  if (project.chatId && (chatRole === 'owner' || chatRole === 'admin')) {
    return true;
  }
  return false;
}

export function mergeProjectRules(
  existing: ProjectRulesConfig | undefined,
  patch: Partial<ProjectRulesConfig> | undefined
): ProjectRulesConfig {
  const base: ProjectRulesConfig = {
    collectTasks: existing?.collectTasks ?? true,
    decisionsToNotes: existing?.decisionsToNotes ?? true,
    saveFiles: existing?.saveFiles ?? false,
  };
  if (!patch) return base;
  return {
    collectTasks: patch.collectTasks ?? base.collectTasks,
    decisionsToNotes: patch.decisionsToNotes ?? base.decisionsToNotes,
    saveFiles: patch.saveFiles ?? base.saveFiles,
  };
}

/**
 * Pure helper: updates a task item inside a chat message's StoredBlock[] when a linked
 * project task is ticked or reassigned.
 */
export function applyTaskUpdateToMessageBlocks(
  blocks: StoredBlock[] | undefined,
  itemId: string,
  patch: { done?: boolean; who?: string | null }
): { updated: boolean; blocks: StoredBlock[] } {
  if (!Array.isArray(blocks)) return { updated: false, blocks: [] };
  let updated = false;
  const nextBlocks = blocks.map((blk) => {
    if (blk.type !== 'tasks') return blk;
    let blockChanged = false;
    const nextItems = blk.items.map((item) => {
      if (item.id !== itemId) return item;
      const nextDone = patch.done !== undefined ? patch.done : item.done;
      const nextWho = patch.who !== undefined ? patch.who : (item.who ?? null);
      if (nextDone !== item.done || nextWho !== (item.who ?? null)) {
        blockChanged = true;
        updated = true;
      }
      return {
        ...item,
        done: nextDone,
        who: nextWho,
      };
    });
    if (!blockChanged) return blk;
    return {
      ...blk,
      items: nextItems,
    };
  });
  return { updated, blocks: nextBlocks };
}
