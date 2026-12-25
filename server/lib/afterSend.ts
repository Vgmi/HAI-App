import crypto from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import type { ApprovalItemDoc, MessageDoc, StoredMessageWithId } from '../../src/types';
import { APPROVAL_EXPIRY_MS } from './aiConsent';
import { db } from './firebaseAdmin';
import {
  buildReplyApprovalId,
  loadWakeInputsForMessage,
  type LoadedWakeCandidate,
} from './loadWakeInput';
import { evaluateWake, type WakeDecision } from './wakeGate';

export interface AfterSendWakeResult {
  aiId: string;
  decision: WakeDecision['decision'];
  reason: WakeDecision['reason'];
  approvalId?: string;
}

export interface AfterSendDeps {
  loadCandidates?: (
    chatId: string,
    message: StoredMessageWithId,
    nowMs: number
  ) => Promise<LoadedWakeCandidate[]>;
  createReplyApproval?: (params: {
    chatId: string;
    messageId: string;
    requesterUid: string;
    aiId: string;
    aiName: string;
    ownerId: string;
    ownerName: string;
    snippet: string;
    nowMs: number;
  }) => Promise<{ created: boolean; approvalId: string }>;
  /** Task 14 reply pipeline hook. Intentionally calls NO model in Task 13. */
  scheduleReply?: (params: {
    chatId: string;
    messageId: string;
    aiId: string;
  }) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

/**
 * Atomically creates approvals/{ownerUid}/items/{reply_{messageId}_{aiId}} once per (messageId, aiId)
 * and posts the system line "Waiting for {ownerName} to approve {aiName}'s reply" in the chat.
 */
export async function createReplyApprovalInFirestore(params: {
  chatId: string;
  messageId: string;
  requesterUid: string;
  aiId: string;
  aiName: string;
  ownerId: string;
  ownerName: string;
  snippet: string;
  nowMs: number;
}): Promise<{ created: boolean; approvalId: string }> {
  const approvalId = buildReplyApprovalId(params.messageId, params.aiId);
  const approvalRef = db
    .collection('approvals')
    .doc(params.ownerId)
    .collection('items')
    .doc(approvalId);
  const chatRef = db.collection('chats').doc(params.chatId);
  const msgRef = chatRef.collection('messages').doc();

  const created = await db.runTransaction(async (tx) => {
    const existing = await tx.get(approvalRef);
    if (existing.exists) {
      return false;
    }

    const nowTs = Timestamp.fromMillis(params.nowMs);
    const expiresTs = Timestamp.fromMillis(params.nowMs + APPROVAL_EXPIRY_MS);

    const approvalDoc: ApprovalItemDoc = {
      kind: 'reply',
      requesterUid: params.requesterUid,
      aiId: params.aiId,
      chatId: params.chatId,
      messageId: params.messageId,
      snippet: params.snippet.slice(0, 200),
      status: 'pending',
      createdAt: nowTs,
      decidedAt: null,
      expiresAt: expiresTs,
    };

    const sysText = `Waiting for ${params.ownerName} to approve ${params.aiName}'s reply`;
    const blockId = `sys_${crypto.randomBytes(6).toString('hex')}`;
    const sysMsg: MessageDoc = {
      senderId: params.requesterUid,
      aiId: null,
      kind: 'system',
      blocks: [{ id: blockId, type: 'text', text: sysText }],
      replyTo: params.messageId,
      clientId: `wait_${params.messageId}_${params.aiId}`,
      createdAt: nowTs,
      editedAt: null,
      deletedAt: null,
      aiHandled: true,
    };

    tx.set(approvalRef, approvalDoc);
    tx.set(msgRef, sysMsg);
    return true;
  });

  return { created, approvalId };
}

/**
 * Post-send hook invoked right after a user message is committed to Firestore.
 * Task 13: evaluates active AIs via evaluateWake().
 * - On 'approval': creates an approval card once per messageId and posts the waiting system line.
 * - On 'reply': invokes the Task 14 reply hook (stubbed in Task 13 — calls NO model).
 * - On 'skip': does nothing.
 */
export async function afterSend(
  chatId: string,
  message: StoredMessageWithId,
  deps: AfterSendDeps = {}
): Promise<AfterSendWakeResult[]> {
  if (message.kind !== 'msg' || !message.senderId || message.aiId || message.deletedAt) {
    return [];
  }

  const nowMs = (deps.now ?? (() => Date.now()))();
  const random = deps.random ?? Math.random;
  const loadCandidates = deps.loadCandidates ?? loadWakeInputsForMessage;
  const createApproval = deps.createReplyApproval ?? createReplyApprovalInFirestore;
  const scheduleReply = deps.scheduleReply ?? (async () => {
    // Task 13 calls no model; Task 14 wires the reply generator here.
  });

  try {
    const candidates = await loadCandidates(chatId, message, nowMs);
    const results: AfterSendWakeResult[] = [];

    for (const candidate of candidates) {
      const outcome = evaluateWake(candidate.input, nowMs, random);

      if (outcome.decision === 'approval') {
        const { approvalId } = await createApproval({
          chatId,
          messageId: message.id,
          requesterUid: message.senderId,
          aiId: candidate.aiId,
          aiName: candidate.aiName,
          ownerId: candidate.ownerId,
          ownerName: candidate.ownerName,
          snippet: candidate.snippet,
          nowMs,
        });
        results.push({
          aiId: candidate.aiId,
          decision: outcome.decision,
          reason: outcome.reason,
          approvalId,
        });
      } else if (outcome.decision === 'reply') {
        await scheduleReply({
          chatId,
          messageId: message.id,
          aiId: candidate.aiId,
        });
        results.push({
          aiId: candidate.aiId,
          decision: outcome.decision,
          reason: outcome.reason,
        });
      } else {
        results.push({
          aiId: candidate.aiId,
          decision: outcome.decision,
          reason: outcome.reason,
        });
      }
    }

    return results;
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: 'after_send_wake_error',
        chatId,
        messageId: message.id,
        message: err instanceof Error ? err.message : 'Unknown error',
      })
    );
    return [];
  }
}
