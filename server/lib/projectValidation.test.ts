import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_PROJECT_TITLE_LENGTH,
  PROJECT_DUE_MAX_CHARS,
  PROJECT_NOTE_BODY_MAX_CHARS,
  PROJECT_NOTE_TITLE_MAX_CHARS,
  SAFE_ID_PATTERN,
  TASK_ITEM_MAX_CHARS,
} from '../../src/config';
import type { StoredBlock } from '../../src/types';
import {
  addProjectTaskSchema,
  adjustCountsForNoteChange,
  adjustCountsForTaskAdd,
  adjustCountsForTaskDelete,
  adjustCountsForTaskToggle,
  applyTaskUpdateToMessageBlocks,
  canUpdateProject,
  collectedTaskDocId,
  createProjectSchema,
  decisionNoteDocId,
  deleteProjectTaskSchema,
  mergeProjectRules,
  normalizeCounts,
  parseProjectNoteAction,
  updateProjectSchema,
  updateProjectTaskSchema,
} from './projectValidation';

describe('projectValidation schemas', () => {
  it('validates createProjectSchema with defaults and rejects unknown fields', () => {
    const parsed = createProjectSchema.safeParse({
      name: '  Flat 4B move-out  ',
      chatId: 'flat-4b',
      due: 'Due Nov 10',
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.name, 'Flat 4B move-out');
      assert.equal(parsed.data.chatId, 'flat-4b');
      assert.equal(parsed.data.due, 'Due Nov 10');
      assert.deepEqual(parsed.data.rules, {
        collectTasks: true,
        decisionsToNotes: true,
        saveFiles: false,
      });
    }

    const emptyDue = createProjectSchema.safeParse({
      name: 'Personal',
      chatId: null,
      due: '   ',
      rules: { collectTasks: false, decisionsToNotes: false, saveFiles: true },
    });
    assert.equal(emptyDue.success, true);
    if (emptyDue.success) {
      assert.equal(emptyDue.data.due, null);
      assert.equal(emptyDue.data.rules.saveFiles, true);
    }

    const withExtra = createProjectSchema.safeParse({
      name: 'Bad',
      unknownField: 123,
    });
    assert.equal(withExtra.success, false);

    const tooLong = createProjectSchema.safeParse({
      name: 'a'.repeat(MAX_PROJECT_TITLE_LENGTH + 1),
    });
    assert.equal(tooLong.success, false);

    const badDue = createProjectSchema.safeParse({
      name: 'Valid',
      due: 'x'.repeat(PROJECT_DUE_MAX_CHARS + 1),
    });
    assert.equal(badDue.success, false);
  });

  it('validates updateProjectSchema requires at least one field and rejects unknown keys', () => {
    assert.equal(updateProjectSchema.safeParse({}).success, false);
    assert.equal(updateProjectSchema.safeParse({ rules: {} }).success, false);
    assert.equal(updateProjectSchema.safeParse({ name: 'Renamed', extra: true }).success, false);

    const ok = updateProjectSchema.safeParse({
      name: 'Renamed',
      due: null,
      rules: { saveFiles: true },
    });
    assert.equal(ok.success, true);
  });

  it('validates task add, update, and delete schemas', () => {
    const addOk = addProjectTaskSchema.safeParse({
      text: '  Cancel Wi-Fi  ',
      who: 'alice',
      due: 'Oct 28',
    });
    assert.equal(addOk.success, true);
    if (addOk.success) {
      assert.equal(addOk.data.text, 'Cancel Wi-Fi');
    }

    assert.equal(
      addProjectTaskSchema.safeParse({ text: 'a'.repeat(TASK_ITEM_MAX_CHARS + 1) }).success,
      false
    );
    assert.equal(addProjectTaskSchema.safeParse({ text: 'Ok', extra: 1 }).success, false);

    assert.equal(updateProjectTaskSchema.safeParse({ taskId: 't1' }).success, false);
    assert.equal(updateProjectTaskSchema.safeParse({ taskId: 't1', done: true }).success, true);
    assert.equal(
      updateProjectTaskSchema.safeParse({ taskId: 'bad/id', done: true }).success,
      false
    );

    assert.equal(deleteProjectTaskSchema.safeParse({ taskId: 't1' }).success, true);
    assert.equal(deleteProjectTaskSchema.safeParse({ taskId: 't1', extra: 1 }).success, false);
  });

  it('parses add, edit, and delete note actions strictly', () => {
    const addImplicit = parseProjectNoteAction({ title: 'Key code', body: 'Basement B2' });
    assert.equal(addImplicit.ok, true);
    if (addImplicit.ok) {
      assert.equal(addImplicit.data.action, 'add');
      assert.equal(addImplicit.data.title, 'Key code');
    }

    const editOk = parseProjectNoteAction({ action: 'edit', noteId: 'n1', body: 'Updated body' });
    assert.equal(editOk.ok, true);
    if (editOk.ok) {
      assert.equal(editOk.data.action, 'edit');
      assert.equal(editOk.data.noteId, 'n1');
    }

    const editMissingFields = parseProjectNoteAction({ action: 'edit', noteId: 'n1' });
    assert.equal(editMissingFields.ok, false);

    const delOk = parseProjectNoteAction({ action: 'delete', noteId: 'n1' });
    assert.equal(delOk.ok, true);

    const badAction = parseProjectNoteAction({ action: 'archive', noteId: 'n1' });
    assert.equal(badAction.ok, false);

    const tooLongTitle = parseProjectNoteAction({
      action: 'add',
      title: 'x'.repeat(PROJECT_NOTE_TITLE_MAX_CHARS + 1),
      body: 'Body',
    });
    assert.equal(tooLongTitle.ok, false);

    const tooLongBody = parseProjectNoteAction({
      action: 'add',
      title: 'Title',
      body: 'x'.repeat(PROJECT_NOTE_BODY_MAX_CHARS + 1),
    });
    assert.equal(tooLongBody.ok, false);
  });
});

describe('projectValidation deterministic IDs, counts, permissions, and block sync', () => {
  const safeIdRe = new RegExp(SAFE_ID_PATTERN);

  it('generates deterministic, safe collectedTaskDocId and decisionNoteDocId even for long inputs', () => {
    const shortTaskId = collectedTaskDocId('msg-1', 'item-2');
    assert.equal(shortTaskId, collectedTaskDocId('msg-1', 'item-2'));
    assert.match(shortTaskId, safeIdRe);

    const longTaskId = collectedTaskDocId('m'.repeat(90), 'i'.repeat(90));
    assert.equal(longTaskId, collectedTaskDocId('m'.repeat(90), 'i'.repeat(90)));
    assert.ok(longTaskId.length <= 120);
    assert.match(longTaskId, safeIdRe);

    const shortNoteId = decisionNoteDocId('msg-9', 1);
    assert.equal(shortNoteId, decisionNoteDocId('msg-9', 1));
    assert.match(shortNoteId, safeIdRe);

    const longNoteId = decisionNoteDocId('m'.repeat(130), 2);
    assert.ok(longNoteId.length <= 120);
    assert.match(longNoteId, safeIdRe);
  });

  it('keeps counts exact across task add, toggle, delete, and note add/delete', () => {
    let counts = normalizeCounts(undefined);
    assert.deepEqual(counts, { tasksDone: 0, tasksTotal: 0, notes: 0, files: 0 });

    counts = adjustCountsForTaskAdd(counts, false);
    assert.deepEqual(counts, { tasksDone: 0, tasksTotal: 1, notes: 0, files: 0 });

    counts = adjustCountsForTaskAdd(counts, true);
    assert.deepEqual(counts, { tasksDone: 1, tasksTotal: 2, notes: 0, files: 0 });

    counts = adjustCountsForTaskToggle(counts, false, true);
    assert.deepEqual(counts, { tasksDone: 2, tasksTotal: 2, notes: 0, files: 0 });

    // No-op toggle does not drift counts
    counts = adjustCountsForTaskToggle(counts, true, true);
    assert.deepEqual(counts, { tasksDone: 2, tasksTotal: 2, notes: 0, files: 0 });

    counts = adjustCountsForTaskDelete(counts, true);
    assert.deepEqual(counts, { tasksDone: 1, tasksTotal: 1, notes: 0, files: 0 });

    counts = adjustCountsForNoteChange(counts, 1);
    assert.equal(counts.notes, 1);

    counts = adjustCountsForNoteChange(counts, -1);
    assert.equal(counts.notes, 0);

    // Clamps cleanly at 0
    counts = adjustCountsForNoteChange(counts, -1);
    assert.equal(counts.notes, 0);
  });

  it('enforces canUpdateProject for creator and linked chat owner/admin only', () => {
    const linked = { createdBy: 'alice', chatId: 'grp-1', memberUids: ['alice', 'bob', 'carol'] };
    assert.equal(canUpdateProject(linked, 'alice', 'member'), true);
    assert.equal(canUpdateProject(linked, 'bob', 'admin'), true);
    assert.equal(canUpdateProject(linked, 'bob', 'owner'), true);
    assert.equal(canUpdateProject(linked, 'carol', 'member'), false);
    assert.equal(canUpdateProject(linked, 'outsider', 'owner'), false);

    const personal = { createdBy: 'alice', chatId: null, memberUids: ['alice'] };
    assert.equal(canUpdateProject(personal, 'alice', null), true);
    assert.equal(canUpdateProject(personal, 'bob', 'owner'), false);
  });

  it('merges rules cleanly and applies task sync to message blocks without mutating unrelated blocks', () => {
    const merged = mergeProjectRules(
      { collectTasks: true, decisionsToNotes: true, saveFiles: false },
      { saveFiles: true }
    );
    assert.deepEqual(merged, { collectTasks: true, decisionsToNotes: true, saveFiles: true });

    const blocks: StoredBlock[] = [
      { id: 'b1', type: 'text', text: 'Checklist' },
      {
        id: 'b2',
        type: 'tasks',
        title: 'Move-out tasks',
        items: [
          { id: 't1', text: 'Keys', who: null, done: false },
          { id: 't2', text: 'Wi-Fi', who: 'bob', done: false },
        ],
      },
    ];

    const res = applyTaskUpdateToMessageBlocks(blocks, 't1', { done: true, who: 'alice' });
    assert.equal(res.updated, true);
    assert.equal(res.blocks[0].type, 'text');
    const tasksBlock = res.blocks[1];
    assert.equal(tasksBlock.type, 'tasks');
    if (tasksBlock.type === 'tasks') {
      assert.deepEqual(tasksBlock.items[0], { id: 't1', text: 'Keys', who: 'alice', done: true });
      assert.deepEqual(tasksBlock.items[1], { id: 't2', text: 'Wi-Fi', who: 'bob', done: false });
    }

    const noMatch = applyTaskUpdateToMessageBlocks(blocks, 'missing', { done: true });
    assert.equal(noMatch.updated, false);
  });
});
