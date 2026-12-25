import crypto from 'node:crypto';
import { z } from 'zod';
import {
  BLOCKS_PER_MESSAGE_MAX,
  DECISION_MAX_CHARS,
  HIDDEN_LABEL_MAX_CHARS,
  MAX_HIDDEN_TEXT_LENGTH,
  MAX_ID_LENGTH,
  MEDIA_MAX_DIMENSION,
  MESSAGE_MAX_CHARS,
  SAFE_ID_PATTERN,
  TABLE_CELL_MAX_CHARS,
  TABLE_MAX_COLS,
  TABLE_MAX_ROWS,
  TASK_ITEM_MAX_CHARS,
  TASKS_MAX_ITEMS,
  VOTE_MAX_OPTIONS,
  VOTE_MIN_OPTIONS,
  VOTE_OPTION_MAX_CHARS,
  VOTE_QUESTION_MAX_CHARS,
} from '../../src/config';
import type {
  MessageAskInput,
  StoredBlock,
  StoredDecisionBlock,
  StoredHiddenBlock,
  StoredImageBlock,
  StoredTableBlock,
  StoredTasksBlock,
  StoredTextBlock,
  StoredVoteBlock,
} from '../../src/types';
import { AppError } from './errors';

const safeIdRegex = new RegExp(SAFE_ID_PATTERN);

const safeIdSchema = z
  .string()
  .trim()
  .min(1, 'ID is required.')
  .max(MAX_ID_LENGTH, 'ID is too long.')
  .regex(safeIdRegex, 'ID contains invalid characters.');

const optionalBlockIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_ID_LENGTH)
  .regex(safeIdRegex)
  .optional();

export const textBlockSchema = z.object({
  id: optionalBlockIdSchema,
  type: z.literal('text'),
  text: z.string(),
});

export const tableBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('table'),
    title: z.string().max(120).optional(),
    headers: z
      .array(z.string().max(TABLE_CELL_MAX_CHARS, `Table cell exceeds ${TABLE_CELL_MAX_CHARS} characters.`))
      .min(1, 'Table needs at least 1 column.')
      .max(TABLE_MAX_COLS, `Table may have at most ${TABLE_MAX_COLS} columns.`),
    rows: z
      .array(
        z
          .array(z.string().max(TABLE_CELL_MAX_CHARS, `Table cell exceeds ${TABLE_CELL_MAX_CHARS} characters.`))
          .max(TABLE_MAX_COLS, `Table row may have at most ${TABLE_MAX_COLS} columns.`)
      )
      .max(TABLE_MAX_ROWS, `Table may have at most ${TABLE_MAX_ROWS} rows.`),
  })
  .strict();

const taskItemSchema = z
  .object({
    id: optionalBlockIdSchema,
    text: z
      .string()
      .trim()
      .min(1, 'Task item text is required.')
      .max(TASK_ITEM_MAX_CHARS, `Task item exceeds ${TASK_ITEM_MAX_CHARS} characters.`),
    done: z.boolean().optional(),
    who: z.string().trim().max(80).nullable().optional(),
  })
  .strict();

export const tasksBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('tasks'),
    title: z.string().trim().max(120).optional(),
    items: z
      .array(taskItemSchema)
      .min(1, 'Task list needs at least 1 item.')
      .max(TASKS_MAX_ITEMS, `Task list may have at most ${TASKS_MAX_ITEMS} items.`),
  })
  .strict();

const voteOptionInputSchema = z.union([
  z
    .string()
    .trim()
    .min(1, 'Vote option cannot be empty.')
    .max(VOTE_OPTION_MAX_CHARS, `Vote option exceeds ${VOTE_OPTION_MAX_CHARS} characters.`),
  z
    .object({
      id: optionalBlockIdSchema,
      label: z
        .string()
        .trim()
        .min(1, 'Vote option cannot be empty.')
        .max(VOTE_OPTION_MAX_CHARS, `Vote option exceeds ${VOTE_OPTION_MAX_CHARS} characters.`),
    })
    .strict(),
]);

const voteBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('vote'),
    question: z
      .string()
      .trim()
      .min(1, 'Vote question is required.')
      .max(VOTE_QUESTION_MAX_CHARS, `Vote question exceeds ${VOTE_QUESTION_MAX_CHARS} characters.`),
    options: z
      .array(voteOptionInputSchema)
      .min(VOTE_MIN_OPTIONS, `Vote needs at least ${VOTE_MIN_OPTIONS} options.`)
      .max(VOTE_MAX_OPTIONS, `Vote may have at most ${VOTE_MAX_OPTIONS} options.`),
    anonymous: z.boolean().optional(),
    public: z.boolean().optional(),
    closesAt: z.union([z.string().trim().min(1).max(64), z.number().finite(), z.null()]).optional(),
  })
  .strict();

const decisionBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('decision'),
    text: z
      .string()
      .trim()
      .min(1, 'Decision text is required.')
      .max(DECISION_MAX_CHARS, `Decision exceeds ${DECISION_MAX_CHARS} characters.`),
  })
  .strict();

const hiddenBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('hidden'),
    label: z
      .string()
      .trim()
      .min(1, 'Hidden text label is required.')
      .max(HIDDEN_LABEL_MAX_CHARS, `Hidden text label exceeds ${HIDDEN_LABEL_MAX_CHARS} characters.`),
    text: z
      .string()
      .trim()
      .min(1, 'Hidden text content is required.')
      .max(MAX_HIDDEN_TEXT_LENGTH, `Hidden text exceeds ${MAX_HIDDEN_TEXT_LENGTH} characters.`),
  })
  .strict();

const imageBlockSchema = z
  .object({
    id: optionalBlockIdSchema,
    type: z.literal('image').optional(),
    t: z.literal('image').optional(),
    mediaId: safeIdSchema,
    w: z.number().int().min(1).max(MEDIA_MAX_DIMENSION).optional(),
    h: z.number().int().min(1).max(MEDIA_MAX_DIMENSION).optional(),
    alt: z.string().trim().max(200).optional(),
  })
  .strict();

const askSchema = z
  .object({
    aiId: safeIdSchema,
    personalityId: safeIdSchema.optional(),
    learning: z.boolean().optional(),
  })
  .strict();

const sendMessageBodySchema = z
  .object({
    clientId: safeIdSchema,
    blocks: z
      .array(z.unknown())
      .min(1, 'Message must contain at least 1 block.')
      .max(BLOCKS_PER_MESSAGE_MAX, `Message may contain at most ${BLOCKS_PER_MESSAGE_MAX} blocks.`),
    replyTo: safeIdSchema.nullable().optional(),
    ask: askSchema.optional(),
  })
  .strict();

const editMessageBodySchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
    blocks: z
      .array(textBlockSchema.strict())
      .min(1, 'Edited message must contain at least 1 text block.')
      .max(BLOCKS_PER_MESSAGE_MAX, `Message may contain at most ${BLOCKS_PER_MESSAGE_MAX} blocks.`),
  })
  .strict();

const deleteMessageBodySchema = z
  .object({
    chatId: safeIdSchema,
    messageId: safeIdSchema,
  })
  .strict();

function makeBlockId(prefix: string, provided?: string): string {
  return provided || `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export interface PendingHiddenBlockPayload {
  blockIndex: number;
  hiddenId: string;
  label: string;
  plaintext: string;
}

export interface ValidatedSendMessageInput {
  clientId: string;
  blocks: StoredBlock[];
  hiddenPayloads: PendingHiddenBlockPayload[];
  replyTo: string | null;
  ask: MessageAskInput | null;
}

export function validateSendMessagePayload(
  raw: unknown,
  options?: { mediaEnabled?: boolean }
): ValidatedSendMessageInput {
  const envelope = sendMessageBodySchema.safeParse(raw);
  if (!envelope.success) {
    throw new AppError(
      'validation_error',
      envelope.error.issues[0]?.message || 'Invalid message payload.',
      400
    );
  }

  const normalizedBlocks: StoredBlock[] = [];
  const hiddenPayloads: PendingHiddenBlockPayload[] = [];
  let totalTextChars = 0;

  for (const rawBlock of envelope.data.blocks) {
    if (!rawBlock || typeof rawBlock !== 'object' || Array.isArray(rawBlock)) {
      throw new AppError('validation_error', 'Each block must be an object.', 400);
    }

    const rawType = (rawBlock as { type?: unknown }).type;
    const rawShortType = (rawBlock as { t?: unknown }).t;
    const type = rawType ?? rawShortType;

    if (type === 'file' || type === 'voice') {
      throw new AppError(
        'media_disabled',
        'File and voice blocks are not enabled yet.',
        400
      );
    }

    if (type === 'image') {
      if (!options?.mediaEnabled) {
        throw new AppError(
          'media_disabled',
          'Image, file, and voice blocks are not enabled yet.',
          400
        );
      }
      const parsed = imageBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid image block.',
          400
        );
      }
      const blk: StoredImageBlock = {
        id: makeBlockId('img', parsed.data.id),
        type: 'image',
        t: 'image',
        mediaId: parsed.data.mediaId,
        ...(parsed.data.w !== undefined ? { w: parsed.data.w, width: parsed.data.w } : {}),
        ...(parsed.data.h !== undefined ? { h: parsed.data.h, height: parsed.data.h } : {}),
        ...(parsed.data.alt ? { alt: parsed.data.alt } : {}),
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'game') {
      throw new AppError(
        'block_type_not_allowed',
        'Game blocks can only be created via their dedicated route.',
        400
      );
    }

    if (type === 'text') {
      const parsed = textBlockSchema.strict().safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid text block.',
          400
        );
      }
      const trimmed = parsed.data.text.trim();
      if (!trimmed) {
        throw new AppError('validation_error', 'Text block cannot be empty.', 400);
      }
      totalTextChars += trimmed.length;
      if (totalTextChars > MESSAGE_MAX_CHARS) {
        throw new AppError(
          'validation_error',
          `Total message text exceeds ${MESSAGE_MAX_CHARS} characters.`,
          400
        );
      }
      const blk: StoredTextBlock = {
        id: makeBlockId('txt', parsed.data.id),
        type: 'text',
        text: trimmed,
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'table') {
      const parsed = tableBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid table block.',
          400
        );
      }
      const colCount = parsed.data.headers.length;
      for (const row of parsed.data.rows) {
        if (row.length > colCount) {
          throw new AppError(
            'validation_error',
            'Table row cannot have more cells than table headers.',
            400
          );
        }
      }
      const blk: StoredTableBlock = {
        id: makeBlockId('tbl', parsed.data.id),
        type: 'table',
        ...(parsed.data.title ? { title: parsed.data.title.trim() } : {}),
        headers: parsed.data.headers,
        rows: parsed.data.rows,
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'tasks') {
      const parsed = tasksBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid tasks block.',
          400
        );
      }
      const blk: StoredTasksBlock = {
        id: makeBlockId('tsk', parsed.data.id),
        type: 'tasks',
        title: parsed.data.title || 'Tasks',
        items: parsed.data.items.map((item) => ({
          id: makeBlockId('ti', item.id),
          text: item.text,
          done: Boolean(item.done),
          who: item.who ?? null,
        })),
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'vote') {
      const parsed = voteBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid vote block.',
          400
        );
      }
      const anonymous =
        typeof parsed.data.anonymous === 'boolean'
          ? parsed.data.anonymous
          : typeof parsed.data.public === 'boolean'
            ? !parsed.data.public
            : false;

      const blk: StoredVoteBlock = {
        id: makeBlockId('vot', parsed.data.id),
        type: 'vote',
        question: parsed.data.question,
        public: !anonymous,
        anonymous,
        options: parsed.data.options.map((opt) =>
          typeof opt === 'string'
            ? { id: makeBlockId('vo'), label: opt, count: 0 }
            : { id: makeBlockId('vo', opt.id), label: opt.label, count: 0 }
        ),
        closesAt: parsed.data.closesAt ?? null,
        closedAt: null,
        totalVotes: 0,
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'decision') {
      const parsed = decisionBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid decision block.',
          400
        );
      }
      const blk: StoredDecisionBlock = {
        id: makeBlockId('dec', parsed.data.id),
        type: 'decision',
        statement: parsed.data.text,
        text: parsed.data.text,
        agreedCount: 0,
        totalCount: 0,
        of: 0,
        agreeUids: [],
        decided: false,
        decidedAt: null,
        proposedBy: '',
      };
      normalizedBlocks.push(blk);
      continue;
    }

    if (type === 'hidden') {
      const parsed = hiddenBlockSchema.safeParse(rawBlock);
      if (!parsed.success) {
        throw new AppError(
          'validation_error',
          parsed.error.issues[0]?.message || 'Invalid hidden block.',
          400
        );
      }
      const hiddenId = makeBlockId('hidtxt');
      const blk: StoredHiddenBlock = {
        id: makeBlockId('hid', parsed.data.id),
        type: 'hidden',
        hiddenId,
        label: parsed.data.label,
        previewLength: parsed.data.text.length,
      };
      hiddenPayloads.push({
        blockIndex: normalizedBlocks.length,
        hiddenId,
        label: parsed.data.label,
        plaintext: parsed.data.text,
      });
      normalizedBlocks.push(blk);
      continue;
    }

    throw new AppError('validation_error', 'Unsupported block type.', 400);
  }

  return {
    clientId: envelope.data.clientId,
    blocks: normalizedBlocks,
    hiddenPayloads,
    replyTo: envelope.data.replyTo ?? null,
    ask: envelope.data.ask ?? null,
  };
}

/**
 * Validates model-generated blocks using the EXACT same zod schemas as human messages,
 * strictly restricting output to 'text', 'table', and 'tasks' blocks only.
 * Never allows 'vote', 'decision', 'game', 'hidden', 'image', 'file', or 'voice'.
 * Returns null if any block fails validation or is of a disallowed type.
 */
export function validateModelOutputBlocks(
  rawBlocks: unknown
): Array<StoredTextBlock | StoredTableBlock | StoredTasksBlock> | null {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0 || rawBlocks.length > BLOCKS_PER_MESSAGE_MAX) {
    return null;
  }

  const normalized: Array<StoredTextBlock | StoredTableBlock | StoredTasksBlock> = [];
  let totalTextChars = 0;

  for (const rawBlock of rawBlocks) {
    if (!rawBlock || typeof rawBlock !== 'object' || Array.isArray(rawBlock)) {
      return null;
    }
    const type = (rawBlock as { type?: unknown }).type;

    if (type === 'text') {
      const parsed = textBlockSchema.strict().safeParse(rawBlock);
      if (!parsed.success) return null;
      const trimmed = parsed.data.text.trim();
      if (!trimmed) return null;
      totalTextChars += trimmed.length;
      if (totalTextChars > MESSAGE_MAX_CHARS) return null;
      normalized.push({
        id: makeBlockId('txt', parsed.data.id),
        type: 'text',
        text: trimmed,
      });
      continue;
    }

    if (type === 'table') {
      const parsed = tableBlockSchema.safeParse(rawBlock);
      if (!parsed.success) return null;
      const colCount = parsed.data.headers.length;
      for (const row of parsed.data.rows) {
        if (row.length > colCount) return null;
      }
      normalized.push({
        id: makeBlockId('tbl', parsed.data.id),
        type: 'table',
        ...(parsed.data.title ? { title: parsed.data.title.trim() } : {}),
        headers: parsed.data.headers,
        rows: parsed.data.rows,
      });
      continue;
    }

    if (type === 'tasks') {
      const parsed = tasksBlockSchema.safeParse(rawBlock);
      if (!parsed.success) return null;
      normalized.push({
        id: makeBlockId('tsk', parsed.data.id),
        type: 'tasks',
        title: parsed.data.title || 'Tasks',
        items: parsed.data.items.map((item) => ({
          id: makeBlockId('ti', item.id),
          text: item.text,
          done: Boolean(item.done),
          who: item.who ?? null,
        })),
      });
      continue;
    }

    // Reject vote, decision, game, hidden, image, file, voice, or any unknown type
    return null;
  }

  return normalized;
}

export function validateEditMessagePayload(raw: unknown): {
  chatId: string;
  messageId: string;
  blocks: StoredTextBlock[];
} {
  const parsed = editMessageBodySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Edits support text blocks only.',
      400
    );
  }

  let totalChars = 0;
  const normalized: StoredTextBlock[] = parsed.data.blocks.map((b) => {
    const trimmed = b.text.trim();
    if (!trimmed) {
      throw new AppError('validation_error', 'Edited text block cannot be empty.', 400);
    }
    totalChars += trimmed.length;
    if (totalChars > MESSAGE_MAX_CHARS) {
      throw new AppError(
        'validation_error',
        `Total message text exceeds ${MESSAGE_MAX_CHARS} characters.`,
        400
      );
    }
    return {
      id: makeBlockId('txt', b.id),
      type: 'text',
      text: trimmed,
    };
  });

  return {
    chatId: parsed.data.chatId,
    messageId: parsed.data.messageId,
    blocks: normalized,
  };
}

export function validateDeleteMessagePayload(raw: unknown): {
  chatId: string;
  messageId: string;
} {
  const parsed = deleteMessageBodySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Invalid delete message payload.',
      400
    );
  }
  return parsed.data;
}

export interface ChatAiNameEntry {
  aiId: string;
  name: string;
}

/**
 * Parses @mentions from text blocks and resolves them to unique AI IDs active in this chat.
 * AI names are matched case-insensitively; if duplicate AI names ever exist in a chat,
 * they are rejected/skipped deterministically while enforcing uniqueness.
 */
export function resolveAiMentionsInBlocks(
  blocks: StoredBlock[],
  chatAis: ChatAiNameEntry[]
): string[] {
  if (chatAis.length === 0) return [];

  const byLowerName = new Map<string, string>();
  const duplicateNames = new Set<string>();

  for (const ai of chatAis) {
    const key = ai.name.trim().toLowerCase();
    if (!key) continue;
    if (byLowerName.has(key)) {
      duplicateNames.add(key);
    } else {
      byLowerName.set(key, ai.aiId);
    }
  }

  if (duplicateNames.size > 0) {
    for (const dup of duplicateNames) {
      byLowerName.delete(dup);
    }
  }

  const foundIds: string[] = [];
  const seen = new Set<string>();
  const mentionPattern = /(^|[\s([{"'])@([a-zA-Z0-9_\-]{1,40})\b/g;

  for (const block of blocks) {
    if (block.type !== 'text') continue;
    let match: RegExpExecArray | null;
    mentionPattern.lastIndex = 0;
    while ((match = mentionPattern.exec(block.text)) !== null) {
      const token = match[2].toLowerCase();
      const aiId = byLowerName.get(token);
      if (aiId && !seen.has(aiId)) {
        seen.add(aiId);
        foundIds.push(aiId);
      }
    }
  }

  return foundIds;
}

export function summarizeBlocksForPreview(blocks: StoredBlock[]): string {
  for (const b of blocks) {
    if (b.type === 'text' && b.text.trim()) {
      return b.text.trim().slice(0, 140);
    }
  }
  const first = blocks[0];
  if (!first) return 'Message';
  switch (first.type) {
    case 'table':
      return first.title ? `Table: ${first.title}` : 'Shared a table';
    case 'tasks':
      return first.title ? `Tasks: ${first.title}` : `Task list (${first.items.length})`;
    case 'vote':
      return `Vote: ${first.question}`;
    case 'decision':
      return `Decision: ${first.text || first.statement}`;
    case 'hidden':
      return 'Hidden text';
    case 'image':
      return 'Photo';
    default:
      return 'Shared a block';
  }
}

export function computeMinuteBucket(nowMs: number): {
  bucket: number;
  retryAfterSeconds: number;
  expiresAtMs: number;
} {
  const bucket = Math.floor(nowMs / 60_000);
  const nextBucketMs = (bucket + 1) * 60_000;
  const retryAfterSeconds = Math.max(1, Math.ceil((nextBucketMs - nowMs) / 1000));
  return {
    bucket,
    retryAfterSeconds,
    expiresAtMs: nextBucketMs + 60_000,
  };
}

export function isWithinEditWindow(
  createdAtMs: number,
  nowMs: number,
  editWindowMinutes: number
): boolean {
  return nowMs - createdAtMs <= editWindowMinutes * 60_000;
}
