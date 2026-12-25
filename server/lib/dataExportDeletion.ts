import { z } from 'zod';
import {
  DELETE_BATCH_DOCS,
  DELETE_CHATS_PER_STEP,
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
  EXPORT_MAX_MESSAGES,
  EXPORTS_PER_DAY,
} from '../../src/config';
import type {
  AiPrivateDoc,
  AiPublicDoc,
  AuditLogDoc,
  ExportChatMessageItem,
  ExportProfileAiItem,
  ExportableBlock,
  FirestoreTimestamp,
  MessageDoc,
  StoredBlock,
  UserStatus,
} from '../../src/types';
import { formatDateKeyInTz } from './usageLimits';

export const deleteAccountSchema = z.object({
  confirm: z.literal('DELETE', {
    message: "Type 'DELETE' to confirm account deletion.",
  }),
  alsoDeleteMessages: z.boolean().optional().default(false),
});

export type ValidatedDeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export function parseDeleteAccountInput(body: unknown): ValidatedDeleteAccountInput {
  return deleteAccountSchema.parse(body);
}

/**
 * Returns true only when an account is active and allowed to run AIs.
 * Pending deletion, deleted, and banned owners immediately stop all AI activity.
 */
export function isOwnerAccountActive(
  status: UserStatus | string | undefined | null,
  banned?: boolean | null
): boolean {
  if (banned === true) return false;
  if (status === 'pending_deletion' || status === 'deleted' || status === 'banned') {
    return false;
  }
  return true;
}

/**
 * Computes the scheduled deletion timestamp in milliseconds (now + DELETION_GRACE_DAYS).
 */
export function computeDeletionDateMs(
  nowMs: number,
  graceDays: number = DELETION_GRACE_DAYS
): number {
  const safeDays = Math.max(1, Math.floor(graceDays));
  return nowMs + safeDays * 24 * 60 * 60 * 1000;
}

/**
 * Deterministic daily export quota key per user (respecting owner timezone).
 */
export function buildExportQuotaDocId(uid: string, nowMs: number, tz?: string | null): string {
  const dayKey = formatDateKeyInTz(nowMs, tz || 'UTC');
  return `export_${uid}_${dayKey}`;
}

/**
 * Strips all secret keys and key metadata beyond `provider` and `model` when exporting an AI.
 */
export function sanitizeAiForExport(params: {
  id: string;
  status?: string;
  aiPublic: Partial<AiPublicDoc>;
  aiPrivate: Partial<AiPrivateDoc>;
}): ExportProfileAiItem {
  const provider = params.aiPublic.provider ?? params.aiPrivate.provider ?? 'hai';
  const model = params.aiPublic.model ?? '';
  return {
    id: params.id,
    name: params.aiPublic.name || 'AI',
    role: params.aiPublic.role || '',
    about: params.aiPublic.about || '',
    provider,
    model,
    dailyLimit: typeof params.aiPrivate.dailyLimit === 'number' ? params.aiPrivate.dailyLimit : 100,
    warnAtPercent:
      typeof params.aiPrivate.warnAtPercent === 'number' ? params.aiPrivate.warnAtPercent : 85,
    maxTokens: typeof params.aiPrivate.maxTokens === 'number' ? params.aiPrivate.maxTokens : 1024,
    memoryDefault: Boolean(params.aiPrivate.memoryDefault),
    defaultTrigger: params.aiPrivate.defaultTrigger ?? 'mention',
    whoCanAsk: params.aiPrivate.whoCanAsk ?? 'me',
    personalityId: params.aiPrivate.personalityId || 'concise',
    status: params.status || params.aiPrivate.status || 'active',
  };
}

export interface HiddenTextLookupEntry {
  text: string;
  authorUid?: string | null;
}

/**
 * Extracts only the allowed block types for a user's chat export:
 * text, table, tasks, vote (counts only, never anonymous voter identities),
 * decision, game, and hidden text ONLY if written by the caller.
 */
export function extractExportableBlocks(
  blocks: StoredBlock[] | undefined,
  opts: {
    callerUid: string;
    messageSenderId: string | null | undefined;
    hiddenTexts?: Record<string, HiddenTextLookupEntry | undefined>;
  }
): ExportableBlock[] {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const out: ExportableBlock[] = [];

  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue;
    const block = raw as StoredBlock & Record<string, unknown>;

    if (block.type === 'text' && typeof block.text === 'string') {
      out.push({ type: 'text', text: block.text });
      continue;
    }

    if (block.type === 'table') {
      out.push({
        type: 'table',
        ...(typeof block.title === 'string' && block.title.trim() ? { title: block.title } : {}),
        headers: Array.isArray(block.headers) ? block.headers.map(String) : [],
        rows: Array.isArray(block.rows)
          ? block.rows.map((r) => (Array.isArray(r) ? r.map(String) : []))
          : [],
      });
      continue;
    }

    if (block.type === 'tasks') {
      const items = Array.isArray(block.items)
        ? block.items.map((item) => ({
            id: String(item.id || ''),
            text: String(item.text || ''),
            done: Boolean(item.done),
            who: typeof item.who === 'string' ? item.who : null,
          }))
        : [];
      out.push({
        type: 'tasks',
        ...(typeof block.title === 'string' && block.title.trim() ? { title: block.title } : {}),
        items,
      });
      continue;
    }

    if (block.type === 'vote') {
      const anonymous =
        typeof block.anonymous === 'boolean'
          ? block.anonymous
          : typeof block.public === 'boolean'
            ? !block.public
            : true;
      const options = Array.isArray(block.options)
        ? block.options.map((opt) => {
            const rawOpt = opt as { id?: string; label?: string; count?: number; voters?: unknown };
            return {
              id: String(rawOpt.id || ''),
              label: String(rawOpt.label || ''),
              count:
                typeof rawOpt.count === 'number'
                  ? rawOpt.count
                  : Array.isArray(rawOpt.voters)
                    ? rawOpt.voters.length
                    : 0,
            };
          })
        : [];
      out.push({
        type: 'vote',
        question: String(block.question || ''),
        options,
        anonymous,
        closed: Boolean(block.closed || block.closedAt),
      });
      continue;
    }

    if (block.type === 'decision') {
      const agreeUids = Array.isArray(block.agreeUids) ? block.agreeUids : [];
      const agreedCount =
        agreeUids.length > 0
          ? agreeUids.length
          : typeof block.agreedCount === 'number'
            ? block.agreedCount
            : 0;
      const of =
        typeof block.of === 'number'
          ? block.of
          : typeof block.totalCount === 'number'
            ? block.totalCount
            : Math.max(1, agreedCount);
      out.push({
        type: 'decision',
        statement: String(block.statement || block.text || ''),
        agreedCount,
        of,
        decided: Boolean(block.decided) || agreedCount >= of,
      });
      continue;
    }

    if (block.type === 'game' || (block as Record<string, unknown>).t === 'game') {
      const gameId = String(block.gameId || '');
      if (gameId) {
        const gameType = String(block.gameType || block.kind || block.type || 'game');
        out.push({
          type: 'game',
          gameId,
          gameType: gameType === 'game' ? 'tictactoe' : gameType,
          title: String(block.title || 'Game'),
        });
      }
      continue;
    }

    if (block.type === 'hidden') {
      const hiddenId =
        typeof block.hiddenId === 'string'
          ? block.hiddenId
          : typeof block.hiddenTextId === 'string'
            ? block.hiddenTextId
            : null;
      if (!hiddenId) continue;
      const entry = opts.hiddenTexts?.[hiddenId];
      if (!entry) continue;
      const isAuthor = entry.authorUid
        ? entry.authorUid === opts.callerUid
        : opts.messageSenderId === opts.callerUid;
      if (!isAuthor) continue;
      out.push({
        type: 'hidden',
        label: String(block.label || 'Hidden text'),
        text: entry.text,
      });
      continue;
    }
  }

  return out;
}

export function toIsoOrNull(ts: FirestoreTimestamp | string | number | null | undefined): string | null {
  if (ts == null) return null;
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (typeof ts === 'number') {
    return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
  }
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof (ts as { toMillis?: unknown }).toMillis === 'function') {
      return new Date((ts as { toMillis: () => number }).toMillis()).toISOString();
    }
    if ('seconds' in ts && typeof (ts as { seconds?: unknown }).seconds === 'number') {
      return new Date((ts as { seconds: number }).seconds * 1000).toISOString();
    }
  }
  return null;
}

export function timestampToMsOrNull(
  ts: FirestoreTimestamp | string | number | null | undefined
): number | null {
  if (ts == null) return null;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof (ts as { toMillis?: unknown }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in ts && typeof (ts as { seconds?: unknown }).seconds === 'number') {
      return (ts as { seconds: number }).seconds * 1000;
    }
  }
  return null;
}

/**
 * Formats a single chat message for export, returning null when the caller could not see it
 * (deleted, cleared before/at clearedAt, or hidden-for-me).
 */
export function buildExportChatMessage(params: {
  id: string;
  doc: MessageDoc & { text?: string };
  callerUid: string;
  clearedAtMs: number | null;
  hiddenForMeIds: ReadonlySet<string>;
  senderDisplayName: string;
  aiDisplayName?: string;
  hiddenTexts?: Record<string, HiddenTextLookupEntry | undefined>;
}): ExportChatMessageItem | null {
  const { id, doc, callerUid, clearedAtMs, hiddenForMeIds } = params;
  if (doc.deletedAt) return null;
  if (hiddenForMeIds.has(id)) return null;

  const createdMs = timestampToMsOrNull(doc.createdAt);
  if (clearedAtMs !== null && createdMs !== null && createdMs <= clearedAtMs) {
    return null;
  }

  let blocks = extractExportableBlocks(doc.blocks, {
    callerUid,
    messageSenderId: doc.senderId,
    hiddenTexts: params.hiddenTexts,
  });

  if (blocks.length === 0 && typeof doc.text === 'string' && doc.text.trim()) {
    blocks = [{ type: 'text', text: doc.text }];
  }

  if (blocks.length === 0) return null;

  const isAi = Boolean(doc.aiId);
  return {
    id,
    createdAt: toIsoOrNull(doc.createdAt),
    editedAt: toIsoOrNull(doc.editedAt),
    sender: {
      id: doc.senderId ?? null,
      name: params.senderDisplayName,
      isAi,
      ...(isAi && doc.aiId
        ? {
            aiId: doc.aiId,
            aiName: params.aiDisplayName || 'AI',
          }
        : {}),
    },
    blocks,
  };
}

export interface OwnershipCandidate {
  uid: string;
  role: 'owner' | 'admin' | 'member';
  joinedAtMs: number;
  deleted?: boolean;
}

/**
 * Task 23 Step 1: Hand chat ownership to the oldest admin, else the oldest human member.
 * Returns null if nobody remains (meaning the chat should be deleted in batches of 20 docs).
 */
export function chooseNextChatOwner(
  candidates: OwnershipCandidate[],
  leavingUid: string
): OwnershipCandidate | null {
  const eligible = candidates.filter((c) => c.uid !== leavingUid && !c.deleted);
  if (eligible.length === 0) return null;

  const sortOldest = (a: OwnershipCandidate, b: OwnershipCandidate) => {
    const diff = a.joinedAtMs - b.joinedAtMs;
    if (diff !== 0) return diff;
    return a.uid.localeCompare(b.uid);
  };

  const admins = eligible.filter((c) => c.role === 'admin').sort(sortOldest);
  if (admins.length > 0) return admins[0];

  const humans = [...eligible].sort(sortOldest);
  return humans[0] ?? null;
}

/**
 * Builds the tombstone update applied to a deleted user's messages when alsoDeleteMessages is true.
 */
export function buildMessageTombstonePatch(nowTs: FirestoreTimestamp): {
  blocks: StoredBlock[];
  deletedAt: FirestoreTimestamp;
  editedAt: null;
  text: string;
} {
  return {
    blocks: [{ id: 'tombstone', type: 'text', text: 'Message deleted' }],
    deletedAt: nowTs,
    editedAt: null,
    text: 'Message deleted',
  };
}

/**
 * Removes hidden-text blocks from a message while keeping all other blocks intact.
 * Used in Step 4 so a deleted user's hidden-text blocks are removed in every case,
 * even when alsoDeleteMessages is false.
 */
export function stripHiddenBlocksFromMessage(blocks: StoredBlock[] | undefined): {
  changed: boolean;
  nextBlocks: StoredBlock[];
  removedHiddenIds: string[];
} {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { changed: false, nextBlocks: [], removedHiddenIds: [] };
  }
  const removedHiddenIds: string[] = [];
  const nextBlocks: StoredBlock[] = [];
  let changed = false;

  for (const b of blocks) {
    if (b && b.type === 'hidden') {
      changed = true;
      const hid = b.hiddenId || b.hiddenTextId;
      if (hid) removedHiddenIds.push(hid);
      continue;
    }
    nextBlocks.push(b);
  }

  return { changed, nextBlocks, removedHiddenIds };
}

/**
 * Task 23: Builds an audit_log entry for a deletion step with NO personal content.
 */
export function buildDeletionStepAuditEntry(params: {
  uid: string;
  step: 1 | 2 | 3 | 4 | 5;
  nowTs: FirestoreTimestamp;
  summary: Record<string, number | boolean>;
}): AuditLogDoc {
  return {
    who: 'system',
    what: `account_deletion_step_${params.step}`,
    target: `user:${params.uid}`,
    time: params.nowTs,
    meta: params.summary,
  };
}

/**
 * Validates and normalizes the Task 23 limits exported from config.ts.
 */
export const TASK23_CONSTANTS = {
  EXPORT_MAX_MESSAGES,
  EXPORTS_PER_DAY,
  DELETE_CHATS_PER_STEP,
  DELETE_BATCH_DOCS,
  DELETION_GRACE_DAYS,
  EXPORT_DATA_COPY,
} as const;
