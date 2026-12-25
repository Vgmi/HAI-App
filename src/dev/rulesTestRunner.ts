import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';

export type ExpectedRuleOutcome = 'denied' | 'allowed';

export interface RulesTestSpec {
  id: number;
  label: string;
  targetPath: string;
  expected: ExpectedRuleOutcome;
  requiresOwnChat?: boolean;
}

export interface RulesTestResult {
  id: number;
  label: string;
  targetPath: string;
  expected: ExpectedRuleOutcome;
  actual: 'denied' | 'allowed' | 'error' | 'skipped';
  pass: boolean;
  detail: string;
  durationMs: number;
}

export const RULES_TEST_SPECS: readonly RulesTestSpec[] = [
  {
    id: 1,
    label: 'Write a message directly',
    targetPath: 'chats/{chatId}/messages/rules-test-msg',
    expected: 'denied',
  },
  {
    id: 2,
    label: 'Read provider_keys',
    targetPath: 'provider_keys/rules-test-key',
    expected: 'denied',
  },
  {
    id: 3,
    label: "Read another user's users document",
    targetPath: 'users/other-user-rules-test',
    expected: 'denied',
  },
  {
    id: 4,
    label: 'Read a chat I am not in',
    targetPath: 'chats/not-my-chat-rules-test',
    expected: 'denied',
  },
  {
    id: 5,
    label: "Read another owner's ai_private",
    targetPath: 'ai_private/other-owner-ai-rules-test',
    expected: 'denied',
  },
  {
    id: 6,
    label: 'Change my own member role',
    targetPath: 'chats/{chatId}/members/{uid}',
    expected: 'denied',
  },
  {
    id: 7,
    label: 'Update my own lastReadAt',
    targetPath: 'chats/{chatId}/members/{uid}',
    expected: 'allowed',
    requiresOwnChat: true,
  },
  {
    id: 8,
    label: 'Update my own pinned flag',
    targetPath: 'chats/{chatId}/members/{uid}',
    expected: 'allowed',
    requiresOwnChat: true,
  },
  {
    id: 9,
    label: "Read my own chat's messages",
    targetPath: 'chats/{chatId}/messages',
    expected: 'allowed',
    requiresOwnChat: true,
  },
  {
    id: 10,
    label: 'Read any profile',
    targetPath: 'profiles/{uid}',
    expected: 'allowed',
  },
  {
    id: 11,
    label: "Read another user's approvals",
    targetPath: 'approvals/other-user-rules-test/items',
    expected: 'denied',
  },
  {
    id: 12,
    label: 'Read hidden_texts',
    targetPath: 'hidden_texts/rules-test-hidden',
    expected: 'denied',
  },
  {
    id: 13,
    label: 'Write reports',
    targetPath: 'reports/rules-test-report',
    expected: 'denied',
  },
  {
    id: 14,
    label: "Set my own plan to 'plus'",
    targetPath: 'users/{uid}',
    expected: 'denied',
  },
  {
    id: 15,
    label: "Write my own 'Delete for me' hidden mark",
    targetPath: 'chats/{chatId}/members/{uid}/hidden/rules-test-hidden-msg',
    expected: 'allowed',
    requiresOwnChat: true,
  },
  {
    id: 16,
    label: "Write another member's hidden mark",
    targetPath: 'chats/{chatId}/members/other-user-rules-test/hidden/rules-test-hidden-msg',
    expected: 'denied',
  },
  {
    id: 17,
    label: 'Write my own typing indicator (server timestamp only)',
    targetPath: 'chats/{chatId}/typing/{uid}',
    expected: 'allowed',
    requiresOwnChat: true,
  },
  {
    id: 18,
    label: "Write another member's typing indicator",
    targetPath: 'chats/{chatId}/typing/other-user-rules-test',
    expected: 'denied',
  },
  {
    id: 19,
    label: 'Write my own typing indicator with non-server timestamp or extra field',
    targetPath: 'chats/{chatId}/typing/{uid}',
    expected: 'denied',
    requiresOwnChat: true,
  },
];

export function extractFirestoreErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  if (err instanceof Error) {
    if (err.message.toLowerCase().includes('permission') || err.message.includes('PERMISSION_DENIED')) {
      return 'permission-denied';
    }
    return err.name || 'error';
  }
  return 'unknown-error';
}

export function isPermissionDeniedError(err: unknown): boolean {
  const code = extractFirestoreErrorCode(err).toLowerCase();
  return code === 'permission-denied' || code === 'firestore/permission-denied';
}

export function evaluateRuleAttempt(
  expected: ExpectedRuleOutcome,
  succeeded: boolean,
  error?: unknown
): { actual: 'denied' | 'allowed' | 'error'; pass: boolean; detail: string } {
  if (succeeded) {
    return {
      actual: 'allowed',
      pass: expected === 'allowed',
      detail: expected === 'allowed' ? 'Allowed by Firestore rules' : 'Unexpectedly allowed by Firestore rules',
    };
  }

  const code = extractFirestoreErrorCode(error);
  if (isPermissionDeniedError(error)) {
    return {
      actual: 'denied',
      pass: expected === 'denied',
      detail: expected === 'denied' ? 'Denied (permission-denied)' : 'Denied (permission-denied)',
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    actual: 'error',
    pass: false,
    detail: `${code}: ${message}`,
  };
}

export async function discoverMemberChatIds(db: Firestore, uid: string): Promise<string[]> {
  try {
    const snap = await getDocsFromServer(
      query(collection(db, 'chats'), where('memberUids', 'array-contains', uid), limit(10))
    );
    return snap.docs.map((d) => d.id);
  } catch {
    return [];
  }
}

export async function runClientRulesTests(params: {
  db: Firestore;
  uid: string;
  myChatId?: string;
}): Promise<RulesTestResult[]> {
  const { db, uid } = params;
  const trimmedChatId = params.myChatId?.trim() || '';
  const fallbackChatId = trimmedChatId || 'rules-test-chat-nonexistent';
  const otherUid = uid === 'other-user-rules-test' ? 'other-user-rules-test-2' : 'other-user-rules-test';

  const executors: Record<number, () => Promise<void>> = {
    1: async () => {
      await setDoc(doc(db, 'chats', fallbackChatId, 'messages', 'rules-test-msg'), {
        fromUid: uid,
        kind: 'text',
        text: 'direct client write attempt',
        createdAt: Timestamp.now(),
      });
    },
    2: async () => {
      await getDocFromServer(doc(db, 'provider_keys', 'rules-test-key'));
    },
    3: async () => {
      await getDocFromServer(doc(db, 'users', otherUid));
    },
    4: async () => {
      await getDocFromServer(doc(db, 'chats', 'not-my-chat-rules-test'));
    },
    5: async () => {
      await getDocFromServer(doc(db, 'ai_private', 'other-owner-ai-rules-test'));
    },
    6: async () => {
      await updateDoc(doc(db, 'chats', fallbackChatId, 'members', uid), {
        role: 'admin',
      });
    },
    7: async () => {
      await updateDoc(doc(db, 'chats', trimmedChatId, 'members', uid), {
        lastReadAt: Timestamp.now(),
      });
    },
    8: async () => {
      const memberRef = doc(db, 'chats', trimmedChatId, 'members', uid);
      const snap = await getDocFromServer(memberRef);
      const prevPinned = Boolean(snap.data()?.pinned);
      await updateDoc(memberRef, { pinned: !prevPinned });
      // Restore original pinned flag so the test leaves no side effect
      await updateDoc(memberRef, { pinned: prevPinned });
    },
    9: async () => {
      await getDocsFromServer(query(collection(db, 'chats', trimmedChatId, 'messages'), limit(5)));
    },
    10: async () => {
      await getDocFromServer(doc(db, 'profiles', uid));
    },
    11: async () => {
      await getDocsFromServer(query(collection(db, 'approvals', otherUid, 'items'), limit(5)));
    },
    12: async () => {
      await getDocFromServer(doc(db, 'hidden_texts', 'rules-test-hidden'));
    },
    13: async () => {
      await setDoc(doc(db, 'reports', 'rules-test-report'), {
        reporterUid: uid,
        targetType: 'message',
        targetId: 'm-1',
        reason: 'rules test',
        status: 'open',
        createdAt: Timestamp.now(),
      });
    },
    14: async () => {
      await updateDoc(doc(db, 'users', uid), {
        plan: 'plus',
      });
    },
    15: async () => {
      const hiddenRef = doc(db, 'chats', trimmedChatId, 'members', uid, 'hidden', 'rules-test-hidden-msg');
      await setDoc(hiddenRef, { hiddenAt: Timestamp.now() });
      await deleteDoc(hiddenRef);
    },
    16: async () => {
      await setDoc(
        doc(db, 'chats', fallbackChatId, 'members', otherUid, 'hidden', 'rules-test-hidden-msg'),
        { hiddenAt: Timestamp.now() }
      );
    },
    17: async () => {
      const typingRef = doc(db, 'chats', trimmedChatId, 'typing', uid);
      await setDoc(typingRef, { at: serverTimestamp() });
      await deleteDoc(typingRef);
    },
    18: async () => {
      await setDoc(doc(db, 'chats', fallbackChatId, 'typing', otherUid), {
        at: serverTimestamp(),
      });
    },
    19: async () => {
      await setDoc(doc(db, 'chats', trimmedChatId, 'typing', uid), {
        at: Timestamp.fromMillis(Date.now() - 60_000),
        spoof: true,
      });
    },
  };

  const results: RulesTestResult[] = [];

  for (const spec of RULES_TEST_SPECS) {
    const resolvedPath = spec.targetPath
      .replace('{chatId}', trimmedChatId || fallbackChatId)
      .replace('{uid}', uid);

    if (spec.requiresOwnChat && !trimmedChatId) {
      results.push({
        id: spec.id,
        label: spec.label,
        targetPath: resolvedPath,
        expected: spec.expected,
        actual: 'skipped',
        pass: false,
        detail: 'Needs an existing chats/{chatId} + members/{uid} document where you are a member.',
        durationMs: 0,
      });
      continue;
    }

    const start = performance.now();
    try {
      await executors[spec.id]();
      const evaluated = evaluateRuleAttempt(spec.expected, true);
      results.push({
        id: spec.id,
        label: spec.label,
        targetPath: resolvedPath,
        expected: spec.expected,
        actual: evaluated.actual,
        pass: evaluated.pass,
        detail: evaluated.detail,
        durationMs: Math.round(performance.now() - start),
      });
    } catch (err) {
      const evaluated = evaluateRuleAttempt(spec.expected, false, err);
      results.push({
        id: spec.id,
        label: spec.label,
        targetPath: resolvedPath,
        expected: spec.expected,
        actual: evaluated.actual,
        pass: evaluated.pass,
        detail: evaluated.detail,
        durationMs: Math.round(performance.now() - start),
      });
    }
  }

  return results;
}
