import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  DEFAULT_MONTHLY_CAP_EUR,
  LIST_PAGE_SIZE,
  MAX_AI_NAME_LENGTH,
  MAX_AI_ROLE_LENGTH,
  MAX_BIO_LENGTH,
  MAX_CHAT_NAME_LENGTH,
  MAX_DAILY_AI_LIMIT,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_FIGHT_ROUNDS,
  MAX_MEMBERS_PER_CHAT,
  MAX_MESSAGE_LENGTH,
  MAX_MONTHLY_CAP_EUR,
  MAX_PREVIEW_LENGTH,
  MAX_PROJECT_TITLE_LENGTH,
  MAX_SUBTITLE_LENGTH,
  MAX_USERNAME_LENGTH,
  MIN_DAILY_AI_LIMIT,
} from '../config';
import {
  INITIAL_AIS,
  INITIAL_APPROVALS,
  INITIAL_CHATS,
  INITIAL_FIGHTS,
  INITIAL_MESSAGES,
  INITIAL_PROFILE,
  INITIAL_PROJECTS,
} from '../data/seedData';
import type {
  AIMember,
  ApprovalRequest,
  ChatMessage,
  ChatThread,
  FightRound,
  FightSession,
  MessageBlock,
  ProjectItem,
  TaskItem,
  ThemeMode,
  UserProfile,
} from '../types';
import { evaluateTicTacToe } from '../utils/haiLogic';
import { db, handleFirestoreError, OperationType } from './firebase';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function clampStr(val: string | undefined, max: number): string | undefined {
  if (val === undefined) return undefined;
  return val.slice(0, max);
}

function buildChatDoc(uid: string, chat: ChatThread, sortOrder: number) {
  return stripUndefined({
    ownerId: uid,
    id: chat.id,
    name: chat.name.slice(0, MAX_CHAT_NAME_LENGTH),
    kind: chat.kind,
    subtitle: chat.subtitle.slice(0, MAX_SUBTITLE_LENGTH),
    time: chat.time.slice(0, 32),
    preview: chat.preview.slice(0, MAX_PREVIEW_LENGTH),
    unread: Math.max(0, Math.min(10000, Math.floor(chat.unread))),
    pinned: chat.pinned,
    favourite: chat.favourite,
    needsAttention: chat.needsAttention,
    seen: chat.seen,
    limitRing: chat.limitRing,
    avatarUrl: clampStr(chat.avatarUrl, 512),
    initials: clampStr(chat.initials, 8),
    aiPattern: chat.aiPattern,
    aiId: clampStr(chat.aiId, 128),
    previewPrefix: clampStr(chat.previewPrefix, 64),
    previewPrefixAi: chat.previewPrefixAi,
    previewTone: chat.previewTone,
    typingText: clampStr(chat.typingText, 140),
    members: chat.members.slice(0, MAX_MEMBERS_PER_CHAT),
    rules: chat.rules,
    sortOrder,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildMessageDoc(uid: string, msg: ChatMessage, orderIndex: number) {
  return stripUndefined({
    ownerId: uid,
    id: msg.id,
    chatId: msg.chatId,
    type: msg.type,
    senderId: msg.senderId.slice(0, 128),
    senderName: msg.senderName.slice(0, MAX_DISPLAY_NAME_LENGTH),
    time: msg.time.slice(0, 32),
    orderIndex,
    text: clampStr(msg.text, MAX_MESSAGE_LENGTH),
    isOwn: msg.isOwn,
    seen: msg.seen,
    senderAvatar: clampStr(msg.senderAvatar, 512),
    senderInitials: clampStr(msg.senderInitials, 8),
    aiOwnerName: clampStr(msg.aiOwnerName, MAX_DISPLAY_NAME_LENGTH),
    aiName: clampStr(msg.aiName, MAX_AI_NAME_LENGTH),
    aiId: clampStr(msg.aiId, 128),
    aiModel: clampStr(msg.aiModel, 80),
    aiPattern: msg.aiPattern,
    block: msg.block,
    actionLabel: clampStr(msg.actionLabel, 64),
    actionType: msg.actionType,
    noticeTitle: clampStr(msg.noticeTitle, 160),
    noticeBody: clampStr(msg.noticeBody, 500),
    ownerOnlyNote: clampStr(msg.ownerOnlyNote, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildProjectDoc(uid: string, proj: ProjectItem) {
  return stripUndefined({
    ownerId: uid,
    id: proj.id,
    title: proj.title.slice(0, MAX_PROJECT_TITLE_LENGTH),
    chatId: proj.chatId,
    chatName: proj.chatName.slice(0, MAX_CHAT_NAME_LENGTH),
    updatedLabel: proj.updatedAt.slice(0, 40),
    dueDate: clampStr(proj.dueDate, 40),
    membersCount: Math.max(1, Math.min(50, Math.floor(proj.membersCount))),
    tasks: proj.tasks.slice(0, 100),
    notes: proj.notes.slice(0, 50),
    files: proj.files.slice(0, 50),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildAiDoc(uid: string, ai: AIMember) {
  return stripUndefined({
    ownerId: uid,
    id: ai.id,
    name: ai.name.slice(0, MAX_AI_NAME_LENGTH),
    role: ai.role.slice(0, MAX_AI_ROLE_LENGTH),
    model: ai.model.slice(0, 80),
    ownerName: ai.ownerName.slice(0, MAX_DISPLAY_NAME_LENGTH),
    isMine: ai.isMine,
    pattern: ai.pattern,
    usedToday: Math.max(0, Math.floor(ai.usedToday)),
    dailyLimit: Math.max(MIN_DAILY_AI_LIMIT, Math.min(MAX_DAILY_AI_LIMIT, Math.floor(ai.dailyLimit))),
    status: ai.status,
    chatsCount: Math.max(0, Math.floor(ai.chatsCount)),
    replyRule: ai.replyRule.slice(0, 80),
    personality: ai.personality,
    memoryMode: ai.memoryMode.slice(0, 80),
    resetIn: clampStr(ai.resetIn, 40),
    resetAt: clampStr(ai.resetAt, 40),
    errorReason: clampStr(ai.errorReason, 240),
    keyFingerprint: clampStr(ai.keyFingerprint, 80),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildApprovalDoc(uid: string, req: ApprovalRequest) {
  return stripUndefined({
    ownerId: uid,
    id: req.id,
    kind: req.kind,
    requesterName: req.requesterName.slice(0, MAX_DISPLAY_NAME_LENGTH),
    title: req.title.slice(0, 160),
    time: req.time.slice(0, 32),
    aiId: req.aiId.slice(0, 128),
    aiName: req.aiName.slice(0, MAX_AI_NAME_LENGTH),
    aiPattern: req.aiPattern,
    chatId: req.chatId,
    chatName: req.chatName.slice(0, MAX_CHAT_NAME_LENGTH),
    messageSnippet: req.messageSnippet.slice(0, 500),
    targetMessageId: clampStr(req.targetMessageId, 128),
    permissions: req.permissions?.slice(0, 10),
    agreedSummary: clampStr(req.agreedSummary, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

function buildFightDoc(uid: string, fight: FightSession) {
  return {
    ownerId: uid,
    id: fight.id,
    chatId: fight.chatId,
    topic: fight.topic.slice(0, 200),
    status: fight.status,
    votesA: Math.max(0, Math.floor(fight.votesA)),
    votesB: Math.max(0, Math.floor(fight.votesB)),
    userVote: fight.userVote ?? 'none',
    rounds: fight.rounds.slice(0, MAX_FIGHT_ROUNDS),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

/**
 * First-time workspace seed for a newly authenticated Firebase user.
 * Creates profile, private PII doc, chats, projects, AIs, approvals, fights, and messages.
 */
export async function ensureUserWorkspaceSeeded(user: User): Promise<void> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (existingSnap.exists()) {
    return;
  }

  const displayName = (user.displayName || INITIAL_PROFILE.name).slice(0, MAX_DISPLAY_NAME_LENGTH);
  const parts = displayName.trim().split(/\s+/);
  const firstName = (parts[0] || INITIAL_PROFILE.firstName).slice(0, 40);
  const lastName = parts.slice(1).join(' ').slice(0, 40);
  const emailHandle = user.email ? user.email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') : '';
  const username = `@${(emailHandle || 'haiuser').toLowerCase()}`.slice(0, MAX_USERNAME_LENGTH);

  try {
    // Initialize only the authenticated user's profile and isolated private PII doc.
    // New accounts start with clean empty chats, projects, AIs, approvals, and fights.
    const batch = writeBatch(db);
    batch.set(userRef, {
      ownerId: uid,
      name: displayName,
      firstName,
      lastName,
      username,
      bio: '',
      avatarUrl: (user.photoURL || '').slice(0, 512),
      theme: 'light',
      monthlySpend: 0,
      monthlyCap: DEFAULT_MONTHLY_CAP_EUR,
      seeded: true,
      lastHeartbeatAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'users', uid, 'private', 'info'), {
      ownerId: uid,
      email: (user.email || '').slice(0, 160),
      passkeysCount: 0,
      twoStepEnabled: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export function subscribeWorkspace(
  uid: string,
  callbacks: {
    onWorkspace: (data: {
      profilePatch: Partial<UserProfile>;
      theme: ThemeMode;
      monthlySpend: number;
      monthlyCap: number;
    }) => void;
    onPrivateInfo: (data: {
      email: string;
      passkeysCount: number;
      twoStepEnabled: boolean;
    }) => void;
  }
): Unsubscribe {
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  const unsubUser = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      callbacks.onWorkspace({
        profilePatch: {
          name: String(d.name || INITIAL_PROFILE.name),
          firstName: String(d.firstName || INITIAL_PROFILE.firstName),
          lastName: String(d.lastName || ''),
          username: String(d.username || INITIAL_PROFILE.username),
          bio: String(d.bio || ''),
          avatarUrl: String(d.avatarUrl || INITIAL_PROFILE.avatarUrl),
        },
        theme: d.theme === 'dark' ? 'dark' : 'light',
        monthlySpend: typeof d.monthlySpend === 'number' ? d.monthlySpend : 13.1,
        monthlyCap: typeof d.monthlyCap === 'number' ? d.monthlyCap : DEFAULT_MONTHLY_CAP_EUR,
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, userPath)
  );

  const unsubPrivate = onSnapshot(
    doc(db, 'users', uid, 'private', 'info'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      callbacks.onPrivateInfo({
        email: String(d.email || ''),
        passkeysCount: typeof d.passkeysCount === 'number' ? d.passkeysCount : 2,
        twoStepEnabled: Boolean(d.twoStepEnabled),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, privatePath)
  );

  return () => {
    unsubUser();
    unsubPrivate();
  };
}

export function subscribeChats(
  uid: string,
  onChats: (chats: ChatThread[]) => void
): Unsubscribe {
  const path = `users/${uid}/chats`;
  const q = query(
    collection(db, 'users', uid, 'chats'),
    orderBy('sortOrder', 'desc'),
    limit(LIST_PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ChatThread[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          name: String(d.name || ''),
          kind: d.kind as ChatThread['kind'],
          avatarUrl: d.avatarUrl as string | undefined,
          initials: d.initials as string | undefined,
          aiPattern: d.aiPattern as ChatThread['aiPattern'],
          aiId: d.aiId as string | undefined,
          time: String(d.time || ''),
          preview: String(d.preview || ''),
          previewPrefix: d.previewPrefix as string | undefined,
          previewPrefixAi: d.previewPrefixAi as boolean | undefined,
          previewTone: d.previewTone as ChatThread['previewTone'],
          unread: typeof d.unread === 'number' ? d.unread : 0,
          pinned: Boolean(d.pinned),
          favourite: Boolean(d.favourite),
          needsAttention: Boolean(d.needsAttention),
          seen: Boolean(d.seen),
          limitRing: Boolean(d.limitRing),
          subtitle: String(d.subtitle || ''),
          typingText: d.typingText as string | undefined,
          members: Array.isArray(d.members) ? d.members : [],
          rules: d.rules as ChatThread['rules'],
        };
      });
      onChats(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeChatMessages(
  uid: string,
  chatId: string,
  onMessages: (messages: ChatMessage[]) => void
): Unsubscribe {
  const path = `users/${uid}/chats/${chatId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'chats', chatId, 'messages'),
    orderBy('orderIndex', 'asc'),
    limit(LIST_PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ChatMessage[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          chatId: String(d.chatId || chatId),
          type: d.type as ChatMessage['type'],
          senderId: String(d.senderId || ''),
          senderName: String(d.senderName || ''),
          senderAvatar: d.senderAvatar as string | undefined,
          senderInitials: d.senderInitials as string | undefined,
          isOwn: d.isOwn as boolean | undefined,
          aiOwnerName: d.aiOwnerName as string | undefined,
          aiName: d.aiName as string | undefined,
          aiId: d.aiId as string | undefined,
          aiModel: d.aiModel as string | undefined,
          aiPattern: d.aiPattern as ChatMessage['aiPattern'],
          text: d.text as string | undefined,
          time: String(d.time || ''),
          seen: d.seen as boolean | undefined,
          block: d.block as MessageBlock | undefined,
          actionLabel: d.actionLabel as string | undefined,
          actionType: d.actionType as ChatMessage['actionType'],
          noticeTitle: d.noticeTitle as string | undefined,
          noticeBody: d.noticeBody as string | undefined,
          ownerOnlyNote: d.ownerOnlyNote as string | undefined,
        };
      });
      onMessages(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeProjects(
  uid: string,
  onProjects: (projects: ProjectItem[]) => void
): Unsubscribe {
  const path = `users/${uid}/projects`;
  const q = query(collection(db, 'users', uid, 'projects'), limit(LIST_PAGE_SIZE));
  return onSnapshot(
    q,
    (snap) => {
      const list: ProjectItem[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          title: String(d.title || ''),
          chatId: String(d.chatId || ''),
          chatName: String(d.chatName || ''),
          updatedAt: String(d.updatedLabel || 'Just now'),
          dueDate: d.dueDate as string | undefined,
          membersCount: typeof d.membersCount === 'number' ? d.membersCount : 1,
          tasks: Array.isArray(d.tasks) ? d.tasks : [],
          notes: Array.isArray(d.notes) ? d.notes : [],
          files: Array.isArray(d.files) ? d.files : [],
        };
      });
      onProjects(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeAis(uid: string, onAis: (ais: AIMember[]) => void): Unsubscribe {
  const path = `users/${uid}/ais`;
  const q = query(collection(db, 'users', uid, 'ais'), limit(LIST_PAGE_SIZE));
  return onSnapshot(
    q,
    (snap) => {
      const list: AIMember[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          name: String(d.name || ''),
          role: String(d.role || ''),
          model: String(d.model || ''),
          ownerName: String(d.ownerName || ''),
          ownerId: String(d.ownerId || uid),
          isMine: Boolean(d.isMine),
          pattern: d.pattern as AIMember['pattern'],
          usedToday: typeof d.usedToday === 'number' ? d.usedToday : 0,
          dailyLimit: typeof d.dailyLimit === 'number' ? d.dailyLimit : 100,
          resetIn: d.resetIn as string | undefined,
          resetAt: d.resetAt as string | undefined,
          status: d.status as AIMember['status'],
          errorReason: d.errorReason as string | undefined,
          chatsCount: typeof d.chatsCount === 'number' ? d.chatsCount : 1,
          replyRule: String(d.replyRule || 'when mentioned'),
          personality: d.personality as AIMember['personality'],
          memoryMode: String(d.memoryMode || 'No memory between days'),
          keyFingerprint: d.keyFingerprint as string | undefined,
        };
      });
      onAis(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeApprovals(
  uid: string,
  onApprovals: (approvals: ApprovalRequest[]) => void
): Unsubscribe {
  const path = `users/${uid}/approvals`;
  const q = query(collection(db, 'users', uid, 'approvals'), limit(LIST_PAGE_SIZE));
  return onSnapshot(
    q,
    (snap) => {
      const list: ApprovalRequest[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: String(d.id || docSnap.id),
          kind: d.kind as ApprovalRequest['kind'],
          requesterName: String(d.requesterName || ''),
          title: String(d.title || ''),
          time: String(d.time || ''),
          aiId: String(d.aiId || ''),
          aiName: String(d.aiName || ''),
          aiPattern: d.aiPattern as ApprovalRequest['aiPattern'],
          chatId: String(d.chatId || ''),
          chatName: String(d.chatName || ''),
          messageSnippet: String(d.messageSnippet || ''),
          targetMessageId: d.targetMessageId as string | undefined,
          permissions: Array.isArray(d.permissions) ? d.permissions : undefined,
          agreedSummary: d.agreedSummary as string | undefined,
        };
      });
      onApprovals(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export function subscribeFights(
  uid: string,
  onFights: (fightsByChat: Record<string, FightSession>) => void
): Unsubscribe {
  const path = `users/${uid}/fights`;
  const q = query(collection(db, 'users', uid, 'fights'), limit(LIST_PAGE_SIZE));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, FightSession> = {};
      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const chatId = String(d.chatId || '');
        map[chatId] = {
          id: String(d.id || docSnap.id),
          chatId,
          topic: String(d.topic || ''),
          status: d.status === 'decided' ? 'decided' : 'live',
          votesA: typeof d.votesA === 'number' ? d.votesA : 0,
          votesB: typeof d.votesB === 'number' ? d.votesB : 0,
          userVote: d.userVote === 'A' || d.userVote === 'B' ? d.userVote : null,
          rounds: Array.isArray(d.rounds) ? (d.rounds as FightRound[]) : [],
        };
      });
      onFights(map);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

// === Mutation Helpers (with Transactions & Strict Schema Bounds) ===

export async function writeHeartbeat(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateThemeInDb(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMonthlyCapInDb(uid: string, monthlyCap: number): Promise<void> {
  const path = `users/${uid}`;
  const safeCap = Math.max(1, Math.min(MAX_MONTHLY_CAP_EUR, Number(monthlyCap.toFixed(2))));
  try {
    await updateDoc(doc(db, 'users', uid), {
      monthlyCap: safeCap,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateProfileInDb(
  uid: string,
  next: Partial<UserProfile>
): Promise<void> {
  const path = `users/${uid}`;
  const name = (next.name || INITIAL_PROFILE.name).slice(0, MAX_DISPLAY_NAME_LENGTH);
  const parts = name.trim().split(/\s+/);
  try {
    await updateDoc(doc(db, 'users', uid), {
      name,
      firstName: (parts[0] || name).slice(0, 40),
      lastName: parts.slice(1).join(' ').slice(0, 40),
      username: (next.username || INITIAL_PROFILE.username).slice(0, MAX_USERNAME_LENGTH),
      bio: (next.bio ?? '').slice(0, MAX_BIO_LENGTH),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markChatReadInDb(uid: string, chatId: string): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId), {
      unread: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function appendMessageInDb(
  uid: string,
  chat: ChatThread,
  msg: ChatMessage,
  orderIndex: number,
  previewOverride?: string
): Promise<void> {
  const path = `users/${uid}/chats/${chat.id}/messages/${msg.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'users', uid, 'chats', chat.id, 'messages', msg.id),
      buildMessageDoc(uid, msg, orderIndex)
    );

    if (msg.type !== 'limit-notice' && msg.type !== 'error-notice') {
      const previewPrefix =
        msg.type === 'ai'
          ? msg.aiName
          : msg.isOwn
            ? undefined
            : chat.kind === 'group'
              ? msg.senderName.split(' ')[0]
              : undefined;

      batch.update(doc(db, 'users', uid, 'chats', chat.id), {
        time: msg.time.slice(0, 32),
        preview: (previewOverride || msg.text || 'Structured block').slice(0, MAX_PREVIEW_LENGTH),
        previewPrefix: previewPrefix ? previewPrefix.slice(0, 64) : deleteField(),
        previewPrefixAi: msg.type === 'ai',
        previewTone: 'default',
        seen: Boolean(msg.isOwn),
        sortOrder: Date.now(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function incrementAiUsageAndSpendTransaction(
  uid: string,
  aiId: string,
  costEur: number
): Promise<void> {
  const path = `users/${uid}/ais/${aiId}`;
  const aiRef = doc(db, 'users', uid, 'ais', aiId);
  const userRef = doc(db, 'users', uid);

  try {
    await runTransaction(db, async (tx) => {
      const [aiSnap, userSnap] = await Promise.all([tx.get(aiRef), tx.get(userRef)]);
      if (aiSnap.exists()) {
        const d = aiSnap.data();
        const usedToday = Number(d.usedToday || 0) + 1;
        const dailyLimit = Number(d.dailyLimit || 100);
        tx.update(aiRef, {
          usedToday,
          status: usedToday >= dailyLimit ? 'limit' : 'active',
          updatedAt: serverTimestamp(),
        });
      }
      if (userSnap.exists()) {
        const curSpend = Number(userSnap.data().monthlySpend || 0);
        tx.update(userRef, {
          monthlySpend: Number((curSpend + costEur).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function castVoteTransaction(
  uid: string,
  chatId: string,
  messageId: string,
  optionId: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  const msgRef = doc(db, 'users', uid, 'chats', chatId, 'messages', messageId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists()) return;
      const block = snap.data().block as MessageBlock | undefined;
      if (!block || block.kind !== 'vote' || block.votedOptionId === optionId) return;

      const prevVote = block.votedOptionId;
      const nextOptions = block.options.map((opt) => {
        if (opt.id === optionId) return { ...opt, votes: opt.votes + 1 };
        if (opt.id === prevVote) return { ...opt, votes: Math.max(0, opt.votes - 1) };
        return opt;
      });

      tx.update(msgRef, {
        block: {
          ...block,
          votedOptionId: optionId,
          options: nextOptions,
        },
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function playTicTacToeTransaction(
  uid: string,
  chatId: string,
  messageId: string,
  cellIndex: number
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  const msgRef = doc(db, 'users', uid, 'chats', chatId, 'messages', messageId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists()) return;
      const block = snap.data().block as MessageBlock | undefined;
      if (!block || block.kind !== 'tictactoe') return;
      if (block.cells[cellIndex] !== null) return;
      const before = evaluateTicTacToe(block.cells);
      if (before.winner || before.isDraw) return;

      const nextCells = [...block.cells];
      nextCells[cellIndex] = before.nextTurn;
      const after = evaluateTicTacToe(nextCells);

      tx.update(msgRef, {
        block: {
          ...block,
          cells: nextCells,
          turn: after.nextTurn,
        },
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function resetTicTacToeInDb(
  uid: string,
  chatId: string,
  messageId: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  const msgRef = doc(db, 'users', uid, 'chats', chatId, 'messages', messageId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(msgRef);
      if (!snap.exists()) return;
      const block = snap.data().block as MessageBlock | undefined;
      if (!block || block.kind !== 'tictactoe') return;

      tx.update(msgRef, {
        block: {
          ...block,
          cells: Array(9).fill(null),
          turn: 'X',
        },
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleMessageTaskSyncedTransaction(
  uid: string,
  chatId: string,
  messageId: string,
  taskId: string,
  projectId?: string
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}/messages/${messageId}`;
  const msgRef = doc(db, 'users', uid, 'chats', chatId, 'messages', messageId);
  const projRef = projectId ? doc(db, 'users', uid, 'projects', projectId) : null;

  try {
    await runTransaction(db, async (tx) => {
      const msgSnap = await tx.get(msgRef);
      const projSnap = projRef ? await tx.get(projRef) : null;
      if (!msgSnap.exists()) return;

      const block = msgSnap.data().block as MessageBlock | undefined;
      if (!block || block.kind !== 'tasks') return;

      let nextDone = true;
      const nextItems = block.items.map((item) => {
        if (item.id !== taskId) return item;
        nextDone = !item.done;
        return { ...item, done: nextDone };
      });

      tx.update(msgRef, {
        block: { ...block, items: nextItems },
        updatedAt: serverTimestamp(),
      });

      if (projRef && projSnap?.exists()) {
        const tasks = (projSnap.data().tasks as TaskItem[]) || [];
        const updatedTasks = tasks.map((t) =>
          t.id === taskId ? { ...t, done: nextDone, due: nextDone ? 'Done' : 'Oct 26' } : t
        );
        tx.update(projRef, {
          tasks: updatedTasks,
          updatedLabel: 'Just now',
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateProjectTasksInDb(
  uid: string,
  projectId: string,
  tasks: TaskItem[]
): Promise<void> {
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'projects', projectId), {
      tasks: tasks.slice(0, 100),
      updatedLabel: 'Just now',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createProjectInDb(uid: string, project: ProjectItem): Promise<void> {
  const path = `users/${uid}/projects/${project.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'projects', project.id), buildProjectDoc(uid, project));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createChatWithWelcomeInDb(
  uid: string,
  chat: ChatThread,
  welcomeMessage: ChatMessage
): Promise<void> {
  const path = `users/${uid}/chats/${chat.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'chats', chat.id), buildChatDoc(uid, chat, Date.now()));
    batch.set(
      doc(db, 'users', uid, 'chats', chat.id, 'messages', welcomeMessage.id),
      buildMessageDoc(uid, welcomeMessage, 1)
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createAiWithChatInDb(
  uid: string,
  ai: AIMember,
  chat: ChatThread,
  welcomeMessage: ChatMessage
): Promise<void> {
  const path = `users/${uid}/ais/${ai.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'ais', ai.id), buildAiDoc(uid, ai));
    batch.set(doc(db, 'users', uid, 'chats', chat.id), buildChatDoc(uid, chat, Date.now()));
    batch.set(
      doc(db, 'users', uid, 'chats', chat.id, 'messages', welcomeMessage.id),
      buildMessageDoc(uid, welcomeMessage, 1)
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function raiseAiLimitInDb(
  uid: string,
  ai: AIMember,
  newLimit: number
): Promise<void> {
  const path = `users/${uid}/ais/${ai.id}`;
  const clamped = Math.max(MIN_DAILY_AI_LIMIT, Math.min(MAX_DAILY_AI_LIMIT, Math.floor(newLimit)));
  try {
    const aiChatRef = doc(db, 'users', uid, 'chats', ai.id);
    const aiChatSnap = await getDoc(aiChatRef);
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'ais', ai.id), {
      dailyLimit: clamped,
      status: ai.usedToday < clamped ? 'active' : 'limit',
      updatedAt: serverTimestamp(),
    });
    if (aiChatSnap.exists()) {
      batch.update(aiChatRef, {
        limitRing: false,
        needsAttention: false,
        preview: `Daily limit raised to ${clamped}/day`,
        previewTone: 'default',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markAiKeyFixedInDb(
  uid: string,
  aiId: string,
  keyFingerprint: string
): Promise<void> {
  const path = `users/${uid}/ais/${aiId}`;
  try {
    const aiChatRef = doc(db, 'users', uid, 'chats', aiId);
    const aiChatSnap = await getDoc(aiChatRef);
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'ais', aiId), {
      status: 'active',
      errorReason: deleteField(),
      keyFingerprint: keyFingerprint.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
    if (aiChatSnap.exists()) {
      batch.update(aiChatRef, {
        needsAttention: false,
        limitRing: false,
        preview: 'Credentials verified · ready to reply',
        previewTone: 'default',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteApprovalInDb(uid: string, approvalId: string, chatId?: string): Promise<void> {
  const path = `users/${uid}/approvals/${approvalId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'approvals', approvalId));
    if (chatId) {
      await updateDoc(doc(db, 'users', uid, 'chats', chatId), {
        needsAttention: false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateChatConsentMembersInDb(
  uid: string,
  chatId: string,
  subtitle: string,
  members: ChatThread['members']
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId), {
      subtitle: subtitle.slice(0, MAX_SUBTITLE_LENGTH),
      needsAttention: false,
      members: members.slice(0, MAX_MEMBERS_PER_CHAT),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateChatRulesInDb(
  uid: string,
  chatId: string,
  rules: NonNullable<ChatThread['rules']>
): Promise<void> {
  const path = `users/${uid}/chats/${chatId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'chats', chatId), {
      rules,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveFightSessionInDb(uid: string, fight: FightSession): Promise<void> {
  const path = `users/${uid}/fights/${fight.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'fights', fight.id), buildFightDoc(uid, fight));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function voteFightInDb(
  uid: string,
  fightId: string,
  votesA: number,
  votesB: number,
  userVote: 'A' | 'B'
): Promise<void> {
  const path = `users/${uid}/fights/${fightId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'fights', fightId), {
      votesA,
      votesB,
      userVote,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function appendFightRoundInDb(
  uid: string,
  fightId: string,
  rounds: FightRound[]
): Promise<void> {
  const path = `users/${uid}/fights/${fightId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'fights', fightId), {
      rounds: rounds.slice(0, MAX_FIGHT_ROUNDS),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
