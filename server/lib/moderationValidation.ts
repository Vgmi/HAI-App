import { z } from 'zod';
import {
  REPORT_EVIDENCE_MESSAGES,
  REPORT_REASONS,
  type ReportReason,
} from '../../src/config';
import type {
  AdminReportAction,
  MessageDoc,
  NoticeItemDoc,
  ReportEvidenceBlock,
  ReportEvidenceMessage,
  ReportTargetType,
  StoredBlock,
} from '../../src/types';
import { isValidEntityId } from './chatValidation';

export const REPORT_CONFIRMATION_COPY = "We'll review it";

export const REPORT_TARGET_TYPES = ['user', 'ai', 'chat', 'listing', 'message'] as const;

export const ADMIN_REPORT_ACTIONS = [
  'dismiss',
  'warn',
  'suspend_ai',
  'ban_user',
  'remove_listing',
  'approve_listing',
] as const;

export const createReportSchema = z
  .object({
    targetType: z.enum(REPORT_TARGET_TYPES),
    targetId: z.string().trim().min(1).max(128),
    chatId: z.string().trim().min(1).max(128).nullable().optional(),
    reason: z.enum(REPORT_REASONS),
    includeLast5: z.boolean().optional().default(false),
    tellOwner: z.boolean().optional().default(false),
  })
  .strict();

export const muteChatAiSchema = z
  .object({
    aiId: z.string().trim().min(1).max(128),
    on: z.boolean(),
  })
  .strict();

export const createBlockSchema = z
  .object({
    uid: z.string().trim().min(1).max(128).optional(),
    aiId: z.string().trim().min(1).max(128).optional(),
    chatId: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .refine(
    (v) => {
      const provided = [v.uid, v.aiId, v.chatId].filter(Boolean).length;
      return provided === 1;
    },
    { message: 'Provide exactly one of uid, aiId, or chatId to block.' }
  );

export const adminReportActionSchema = z
  .object({
    action: z.enum(ADMIN_REPORT_ACTIONS),
  })
  .strict();

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Matches international and domestic phone numbers (7+ digits with optional separators/country code)
const PHONE_RE = /(?<!\w)(?:\+?\d[\d\s().-]{6,}\d)(?!\w)/g;

/**
 * Strips emails and phone numbers from text copied into report evidence.
 * Also collapses control characters so evidence renders cleanly.
 */
export function redactEvidenceText(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(EMAIL_RE, '[redacted email]')
    .replace(PHONE_RE, (match) => {
      const digitCount = match.replace(/\D/g, '').length;
      // Avoid redacting short dates like 2026-12-14 (8 digits with YYYY-MM-DD shape)
      if (/^\d{4}-\d{2}-\d{2}$/.test(match.trim())) {
        return match;
      }
      return digitCount >= 7 && digitCount <= 15 ? '[redacted phone]' : match;
    });
  return cleaned.trim();
}

function sanitizeBlockForEvidence(block: StoredBlock): ReportEvidenceBlock | null {
  if (block.type === 'text') {
    const text = redactEvidenceText(block.text || '');
    if (!text) return null;
    return { type: 'text', text: text.slice(0, 1200) };
  }

  if (block.type === 'table') {
    const title = block.title ? redactEvidenceText(block.title).slice(0, 120) : undefined;
    const headers = (block.headers || [])
      .slice(0, 6)
      .map((h) => redactEvidenceText(String(h ?? '')).slice(0, 120));
    const rows = (block.rows || []).slice(0, 30).map((row) =>
      (Array.isArray(row) ? row : [])
        .slice(0, 6)
        .map((cell) => redactEvidenceText(String(cell ?? '')).slice(0, 200))
    );
    return {
      type: 'table',
      ...(title ? { title } : {}),
      headers,
      rows,
    };
  }

  if (block.type === 'tasks') {
    const title = block.title ? redactEvidenceText(block.title).slice(0, 120) : undefined;
    const items = (block.items || []).slice(0, 30).map((it) => ({
      text: redactEvidenceText(String(it.text ?? '')).slice(0, 200),
      done: Boolean(it.done),
    }));
    return {
      type: 'tasks',
      ...(title ? { title } : {}),
      items,
    };
  }

  // Explicitly exclude hidden, media/file, vote, decision, game, and unknown blocks
  return null;
}

export interface RawEvidenceCandidate {
  id: string;
  chatId: string;
  doc: MessageDoc;
  createdAtMs: number;
  senderLabel: string;
}

/**
 * Extracts at most REPORT_EVIDENCE_MESSAGES (5) newest messages from the reported chat
 * exactly as the reporter sees them:
 * - Same chatId only (never other chats)
 * - Excludes deleted messages, messages before reporter's clearedAt, and reporter's hidden ('Delete for me') messages
 * - Copies ONLY text, table, and task blocks — NEVER hidden text, media, votes, decisions, or games
 * - Redacts phone numbers and email addresses from all copied text
 */
export function extractSanitizedEvidenceMessages(params: {
  chatId: string;
  messages: RawEvidenceCandidate[];
  clearedAtMs?: number | null;
  hiddenMessageIds?: ReadonlySet<string>;
  maxMessages?: number;
}): ReportEvidenceMessage[] {
  const limit = Math.max(
    1,
    Math.min(REPORT_EVIDENCE_MESSAGES, params.maxMessages ?? REPORT_EVIDENCE_MESSAGES)
  );
  const clearedAtMs = params.clearedAtMs ?? null;
  const hiddenIds = params.hiddenMessageIds ?? new Set<string>();

  const visible = params.messages
    .filter((m) => {
      if (m.chatId !== params.chatId) return false;
      if (m.doc.deletedAt != null) return false;
      if (m.doc.kind === 'system') return false;
      if (clearedAtMs != null && m.createdAtMs <= clearedAtMs) return false;
      if (hiddenIds.has(m.id)) return false;
      return true;
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const selected: ReportEvidenceMessage[] = [];
  for (const item of visible) {
    if (selected.length >= limit) break;
    const rawBlocks = Array.isArray(item.doc.blocks) ? item.doc.blocks : [];
    const safeBlocks: ReportEvidenceBlock[] = [];
    for (const blk of rawBlocks) {
      const sanitized = sanitizeBlockForEvidence(blk);
      if (sanitized) safeBlocks.push(sanitized);
    }
    if (safeBlocks.length === 0) continue;

    selected.push({
      messageId: item.id,
      senderLabel: redactEvidenceText(item.senderLabel || (item.doc.aiId ? 'AI' : 'Member')).slice(
        0,
        80
      ),
      isAi: Boolean(item.doc.aiId),
      createdAtMs: item.createdAtMs,
      blocks: safeBlocks,
    });
  }

  // Return in chronological order (oldest -> newest among the selected newest messages)
  return selected.reverse();
}

/**
 * Validates targetId + chatId pairing for POST /api/reports.
 */
export function validateReportTargetScope(params: {
  targetType: ReportTargetType;
  targetId: string;
  chatId: string | null;
}): { ok: true } | { ok: false; message: string } {
  if (!isValidEntityId(params.targetId)) {
    return { ok: false, message: 'Invalid targetId.' };
  }
  if (params.targetType === 'listing') {
    if (params.chatId && !isValidEntityId(params.chatId)) {
      return { ok: false, message: 'Invalid chatId.' };
    }
    return { ok: true };
  }
  if (!params.chatId || !isValidEntityId(params.chatId)) {
    return {
      ok: false,
      message: 'A valid chatId is required when reporting a user, AI, message, or chat.',
    };
  }
  return { ok: true };
}

/**
 * Owner-only anonymous notice when someone reports their AI with tellOwner=true.
 * Never includes the reporter's UID, display name, or username.
 */
export function buildAnonymousAiReportedNotice(params: {
  aiId: string;
  aiName: string;
  reason: ReportReason;
  chatId: string | null;
  createdAt: NoticeItemDoc['createdAt'];
}): NoticeItemDoc {
  const safeName = params.aiName.trim() || 'your AI';
  return {
    kind: 'ai_reported',
    tone: 'warn',
    title: `Someone reported ${safeName}: ${params.reason}`,
    body: `Someone reported ${safeName}: ${params.reason}. Reporter details are never shared.`,
    action: 'Review AI',
    aiId: params.aiId,
    chatId: params.chatId,
    createdAt: params.createdAt,
    readAt: null,
  };
}

/**
 * Owner-only notice when an admin suspends an AI.
 */
export function buildAiSuspendedNotice(params: {
  aiId: string;
  aiName: string;
  reason: string;
  createdAt: NoticeItemDoc['createdAt'];
}): NoticeItemDoc {
  const safeName = params.aiName.trim() || 'your AI';
  return {
    kind: 'ai_suspended',
    tone: 'danger',
    title: `${safeName} was suspended`,
    body: `${safeName} has been suspended by a moderator (${params.reason}) and can no longer answer in chats.`,
    action: null,
    aiId: params.aiId,
    chatId: null,
    createdAt: params.createdAt,
    readAt: null,
  };
}

/**
 * User/owner notice when an admin sends a moderation warning.
 */
export function buildModerationWarnNotice(params: {
  targetLabel: string;
  reason: string;
  aiId?: string | null;
  createdAt: NoticeItemDoc['createdAt'];
}): NoticeItemDoc {
  return {
    kind: 'moderation_warn',
    tone: 'warn',
    title: `Moderation warning · ${params.targetLabel}`,
    body: `A moderator issued a warning regarding ${params.targetLabel} (${params.reason}). Please review HAI community guidelines.`,
    action: null,
    aiId: params.aiId ?? null,
    chatId: null,
    createdAt: params.createdAt,
    readAt: null,
  };
}

export function isValidAdminAction(action: unknown): action is AdminReportAction {
  return (
    typeof action === 'string' &&
    (ADMIN_REPORT_ACTIONS as readonly string[]).includes(action)
  );
}
