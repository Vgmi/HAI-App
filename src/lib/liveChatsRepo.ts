import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  startAfter,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { LIST_PAGE_SIZE, MEMORY_MAX_FACTS, PAGE_SIZE, REMINDERS_MAX_PER_AI } from '../config';
import type {
  AiPublicDoc,
  ApprovalItemDoc,
  ApprovalRequest,
  AvatarPattern,
  ChatAiDoc,
  ChatDoc,
  ChatGameDoc,
  ChatMember,
  ChatMemberDoc,
  ChatMemoryItem,
  ChatMessage,
  ChatReminderDoc,
  ChatReminderItem,
  ChatSummaryDoc,
  ChatSummaryItem,
  ChatThread,
  GameType,
  LiveChatGame,
  LiveChatRunItem,
  MemoryDoc,
  MessageBlock,
  MessageDoc,
  NoticeItemDoc,
  OwnerNoticeItem,
  ProfileDoc,
  RunDoc,
  StoredBlock,
} from '../types';
import { db } from './firebase';
import {
  fetchUnreadCountsForVisibleChats,
  filterMessagesAfterClearedAt,
} from './unreadCounts';

function tsToMs(val: unknown): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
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

function formatClockTime(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'H';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const profileCache = new Map<string, ProfileDoc>();

async function getCachedProfile(uid: string): Promise<ProfileDoc | null> {
  if (profileCache.has(uid)) return profileCache.get(uid)!;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as ProfileDoc;
    profileCache.set(uid, data);
    return data;
  } catch {
    return null;
  }
}

export function subscribeLiveChats(
  uid: string,
  onChats: (chats: ChatThread[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats'),
    where('memberUids', 'array-contains', uid),
    limit(PAGE_SIZE)
  );

  let active = true;

  const unsub = onSnapshot(
    q,
    async (snap) => {
      if (!active) return;
      try {
        const docs = snap.docs
          .map((d) => ({ id: d.id, data: d.data() as ChatDoc }))
          .sort((a, b) => tsToMs(b.data.lastMessageAt) - tsToMs(a.data.lastMessageAt));

        const assembled = await Promise.all(
          docs.map(async ({ id, data }) => {
            let memberDoc: ChatMemberDoc | null = null;
            try {
              const mSnap = await getDoc(doc(db, 'chats', id, 'members', uid));
              if (mSnap.exists()) memberDoc = mSnap.data() as ChatMemberDoc;
            } catch {
              memberDoc = null;
            }

            // Resolve display name for DM partner
            let title = data.title || 'Chat';
            let avatarUrl: string | undefined;
            let avatarMediaId: string | undefined;
            let dmPartnerUid: string | undefined;
            if (data.kind === 'dm') {
              const partnerUid = data.memberUids.find((m) => m !== uid);
              if (partnerUid) {
                dmPartnerUid = partnerUid;
                const prof = await getCachedProfile(partnerUid);
                if (prof) {
                  title = prof.displayName;
                  avatarUrl = prof.photoUrl || undefined;
                  avatarMediaId = prof.avatarMediaId || undefined;
                }
              }
            }

            const lastMessageAtMs = tsToMs(data.lastMessageAt);
            const lastReadAtMs = memberDoc?.lastReadAt ? tsToMs(memberDoc.lastReadAt) : null;
            const clearedAtMs = memberDoc?.clearedAt ? tsToMs(memberDoc.clearedAt) : null;

            const thread: ChatThread = {
              id,
              name: title,
              kind: data.kind,
              avatarUrl,
              avatarMediaId,
              initials: initialsFromName(title),
              aiId: data.aiId ?? undefined,
              dmPartnerUid,
              hasAI: Boolean(data.hasAI),
              hasPendingAI: Boolean(data.hasPendingAI),
              aiPattern: data.kind === 'ai' ? 'atlas' : undefined,
              time: formatClockTime(lastMessageAtMs),
              preview:
                clearedAtMs && lastMessageAtMs <= clearedAtMs
                  ? 'Chat cleared'
                  : data.lastPreview?.text || 'No messages yet',
              previewPrefix:
                clearedAtMs && lastMessageAtMs <= clearedAtMs
                  ? undefined
                  : data.lastPreview?.fromName || undefined,
              previewPrefixAi: Boolean(data.lastPreview?.ai),
              unread: 0,
              pinned: Boolean(memberDoc?.pinned),
              favourite: Boolean(memberDoc?.favourite),
              muted: Boolean(memberDoc?.muted),
              mutedAiIds: Array.isArray(memberDoc?.mutedAiIds) ? memberDoc.mutedAiIds : [],
              archived: Boolean(memberDoc?.archived),
              myRole: memberDoc?.role ?? 'member',
              lastMessageAtMs,
              lastReadAtMs,
              clearedAtMs,
              needsAttention: Boolean(data.hasPendingAI),
              subtitle:
                data.kind === 'group'
                  ? `${data.memberCount} ${data.memberCount === 1 ? 'member' : 'members'}`
                  : data.kind === 'ai'
                    ? 'Private AI chat'
                    : 'Direct chat',
              members: [],
              rules:
                data.kind === 'group'
                  ? {
                      replyMode: data.rules?.aiMentionOnly
                        ? 'AIs reply only when mentioned'
                        : 'AIs can reply freely',
                      quietHours: data.rules?.quietHours?.on
                        ? `${data.rules.quietHours.start} – ${data.rules.quietHours.end}`
                        : 'Off',
                      requireConsent: true,
                      onlyAdminsAddAIs: Boolean(data.rules?.onlyAdminsAddAIs),
                    }
                  : undefined,
              rulesConfig:
                data.kind === 'group'
                  ? {
                      aiMentionOnly: Boolean(data.rules?.aiMentionOnly),
                      quietHours: {
                        on: Boolean(data.rules?.quietHours?.on),
                        start: data.rules?.quietHours?.start || '23:00',
                        end: data.rules?.quietHours?.end || '08:00',
                        tz: data.rules?.quietHours?.tz || 'UTC',
                      },
                      allowFights: Boolean(data.rules?.allowFights),
                      onlyAdminsAddAIs: Boolean(data.rules?.onlyAdminsAddAIs),
                      aiPerHour:
                        typeof data.rules?.aiPerHour === 'number' ? data.rules.aiPerHour : 10,
                      instructions: data.rules?.instructions || '',
                    }
                  : undefined,
              summariesConfig:
                data.kind === 'group'
                  ? {
                      on: Boolean(data.summaries?.on),
                      time: data.summaries?.time || '21:00',
                      writerAiId: data.summaries?.writerAiId ?? null,
                      includeVotes: Boolean(data.summaries?.includeVotes),
                      lastSummaryAtMs: data.summaries?.lastSummaryAt
                        ? tsToMs(data.summaries.lastSummaryAt)
                        : null,
                      lastSummaryDateKey: data.summaries?.lastSummaryDateKey ?? null,
                    }
                  : undefined,
            };

            return thread;
          })
        );

        // Sort pinned first, then most recent lastMessageAt
        assembled.sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0);
        });

        // Compute bounded unread counts ONLY for up to 10 visible non-archived chats
        const visibleForUnread = assembled
          .filter((c) => !c.archived)
          .map((c) => ({
            chatId: c.id,
            lastMessageAtMs: c.lastMessageAtMs ?? 0,
            lastReadAtMs: c.lastReadAtMs ?? null,
            clearedAtMs: c.clearedAtMs ?? null,
            archived: c.archived,
          }));

        const unreadMap = await fetchUnreadCountsForVisibleChats(db, visibleForUnread);
        if (!active) return;

        const withUnread = assembled.map((c) => {
          const badge = unreadMap[c.id];
          return {
            ...c,
            unread: badge?.count ?? 0,
            unreadLabel: badge?.label,
          };
        });

        onChats(withUnread);
      } catch (err) {
        onError?.(err);
      }
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

const aiPublicCache = new Map<string, AiPublicDoc>();

async function getCachedAiPublic(aiId: string): Promise<AiPublicDoc | null> {
  if (aiPublicCache.has(aiId)) return aiPublicCache.get(aiId)!;
  try {
    const snap = await getDoc(doc(db, 'ai_public', aiId));
    if (!snap.exists()) return null;
    const data = snap.data() as AiPublicDoc;
    aiPublicCache.set(aiId, data);
    return data;
  } catch {
    return null;
  }
}

const AI_PATTERNS: AvatarPattern[] = ['atlas', 'orbit', 'pixel', 'quill', 'ledger', 'sage'];

function patternForAi(seedOrId: string): AvatarPattern {
  let hash = 0;
  for (let i = 0; i < seedOrId.length; i++) {
    hash = (hash * 31 + seedOrId.charCodeAt(i)) >>> 0;
  }
  return AI_PATTERNS[hash % AI_PATTERNS.length];
}

export async function fetchLiveChatMembers(chatId: string, myUid: string): Promise<ChatMember[]> {
  try {
    const [membersSnap, aisSnap] = await Promise.all([
      getDocs(query(collection(db, 'chats', chatId, 'members'), limit(50))),
      getDocs(query(collection(db, 'chats', chatId, 'ais'), limit(30))),
    ]);

    const humans: ChatMember[] = await Promise.all(
      membersSnap.docs.map(async (d) => {
        const data = d.data() as ChatMemberDoc;
        const prof = await getCachedProfile(d.id);
        const displayName = prof?.displayName || (d.id === myUid ? 'You' : d.id.slice(0, 8));
        return {
          id: d.id,
          name: d.id === myUid ? `${displayName} (You)` : displayName,
          username: prof?.username ? `@${prof.username}` : undefined,
          isAi: false,
          memberRole: data.role,
          role: data.role,
          avatarUrl: prof?.photoUrl || undefined,
          avatarMediaId: prof?.avatarMediaId || undefined,
          initials: initialsFromName(displayName),
          status: 'active' as const,
        };
      })
    );

    const rank = { owner: 0, admin: 1, member: 2 };
    humans.sort((a, b) => rank[a.memberRole ?? 'member'] - rank[b.memberRole ?? 'member']);

    const aiMembers: ChatMember[] = [];
    await Promise.all(
      aisSnap.docs.map(async (d) => {
        const data = d.data() as ChatAiDoc;
        if (data.status === 'removed' || data.status === 'declined') return;
        const [aiPub, ownerProf] = await Promise.all([
          getCachedAiPublic(d.id),
          getCachedProfile(data.ownerId),
        ]);
        const name = aiPub?.name || data.aiName || 'AI';
        const ownerName =
          data.ownerId === myUid ? 'You' : ownerProf?.displayName || data.ownerId.slice(0, 8);
        aiMembers.push({
          id: d.id,
          name,
          isAi: true,
          ownerId: data.ownerId,
          ownerName,
          role: aiPub?.role || (data.status === 'pending' ? 'Waiting for consent' : 'AI'),
          model: aiPub?.model,
          pattern: patternForAi(aiPub?.avatarSeed || d.id),
          status: data.status,
          consents: data.consents || {},
          activeSinceMs: data.activeSince ? tsToMs(data.activeSince) : null,
          expiresAtMs: data.expiresAt ? tsToMs(data.expiresAt) : null,
          triggerMode:
            data.triggerMode === 'mention' ||
            data.triggerMode === 'reply' ||
            data.triggerMode === 'keywords' ||
            data.triggerMode === 'schedule' ||
            data.triggerMode === 'every'
              ? data.triggerMode
              : 'mention',
          keywords: Array.isArray(data.keywords) ? data.keywords : [],
          schedule:
            data.schedule && typeof data.schedule === 'object' ? data.schedule : null,
          approvalPolicy: data.approvalPolicy || 'unapproved',
          approvedUids: Array.isArray(data.approvedUids) ? data.approvedUids : [],
          botModeOn: Boolean(data.botMode?.on),
          botMode: {
            on: Boolean(data.botMode?.on),
            startConversations: Boolean(data.botMode?.startConversations),
            createTasks: Boolean(data.botMode?.createTasks),
            reactVotes: false,
            replyUnaddressed: Boolean(data.botMode?.replyUnaddressed),
            postsPerDay:
              typeof data.botMode?.postsPerDay === 'number' ? data.botMode.postsPerDay : 3,
          },
          memoryOn: Boolean(data.memoryOn),
        });
      })
    );

    aiMembers.sort((a, b) => a.name.localeCompare(b.name));
    return [...humans, ...aiMembers];
  } catch {
    return [];
  }
}

/**
 * Task 12 live reader: subscribes to approvals/{uid}/items (owner-read per firestore.rules)
 * and surfaces pending consent & reply approvals in real time.
 */
export function subscribeLiveApprovals(
  uid: string,
  resolveChatName: (chatId: string) => string,
  onApprovals: (approvals: ApprovalRequest[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'approvals', uid, 'items'),
    where('status', '==', 'pending'),
    limit(LIST_PAGE_SIZE)
  );

  let active = true;

  const unsub = onSnapshot(
    q,
    async (snap) => {
      if (!active) return;
      try {
        const nowMs = Date.now();
        const mapped = await Promise.all(
          snap.docs.map(async (d) => {
            const data = d.data() as ApprovalItemDoc;
            const expiresAtMs = data.expiresAt ? tsToMs(data.expiresAt) : null;
            if (expiresAtMs && expiresAtMs <= nowMs) return null;

            const [reqProf, aiPub] = await Promise.all([
              getCachedProfile(data.requesterUid),
              getCachedAiPublic(data.aiId),
            ]);
            const requesterName =
              data.requesterUid === uid ? 'You' : reqProf?.displayName || 'Member';
            const aiName = aiPub?.name || 'AI';
            const chatName = resolveChatName(data.chatId);
            const createdAtMs = tsToMs(data.createdAt);

            const item: ApprovalRequest = {
              id: d.id,
              kind: data.kind,
              requesterUid: data.requesterUid,
              requesterName,
              title:
                data.kind === 'consent'
                  ? `${requesterName} wants to add ${aiName}`
                  : `${requesterName} asked ${aiName} to reply`,
              time: formatClockTime(createdAtMs),
              aiId: data.aiId,
              aiName,
              aiModel: aiPub?.model,
              aiRole: aiPub?.role,
              aiPattern: patternForAi(aiPub?.avatarSeed || data.aiId),
              chatId: data.chatId,
              chatName,
              messageSnippet: data.snippet,
              targetMessageId: data.messageId ?? undefined,
              expiresAtMs,
            };
            return { createdAtMs, item };
          })
        );

        const valid = mapped
          .filter((entry): entry is { createdAtMs: number; item: ApprovalRequest } => entry !== null)
          .sort((a, b) => b.createdAtMs - a.createdAtMs)
          .map((entry) => entry.item);

        if (!active) return;
        onApprovals(valid);
      } catch (err) {
        if (!active) return;
        onError?.(err);
      }
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * DM-only one-shot read of the other participant's lastReadAt.
 * Never opens a Firestore listener on `members`, and never called for groups.
 */
export async function fetchDmPartnerReadState(
  chatId: string,
  partnerUid: string
): Promise<{ lastReadAtMs: number | null }> {
  try {
    const snap = await getDoc(doc(db, 'chats', chatId, 'members', partnerUid));
    if (!snap.exists()) return { lastReadAtMs: null };
    const data = snap.data() as ChatMemberDoc;
    return { lastReadAtMs: data.lastReadAt ? tsToMs(data.lastReadAt) : null };
  } catch {
    return { lastReadAtMs: null };
  }
}

/**
 * Task 6 direct client write: 'Delete for me' writes a hidden-mark document
 * under chats/{chatId}/members/{uid}/hidden/{messageId} containing only hiddenAt.
 */
export async function hideMessageForMeDirect(
  chatId: string,
  uid: string,
  messageId: string
): Promise<void> {
  const ref = doc(db, 'chats', chatId, 'members', uid, 'hidden', messageId);
  await setDoc(ref, { hiddenAt: Timestamp.now() });
}

export async function fetchHiddenMessageIds(chatId: string, uid: string): Promise<Set<string>> {
  try {
    const snap = await getDocs(
      query(collection(db, 'chats', chatId, 'members', uid, 'hidden'), limit(200))
    );
    return new Set(snap.docs.map((d) => d.id));
  } catch {
    return new Set();
  }
}

function extractTextFromBlocks(blocks: StoredBlock[] | undefined): string {
  if (!Array.isArray(blocks) || blocks.length === 0) return '';
  return blocks
    .map((b) => (b.type === 'text' ? b.text : ''))
    .filter(Boolean)
    .join('\n');
}

export function storedBlocksToUiBlock(
  blocks: StoredBlock[] | undefined,
  myUid?: string,
  chatId?: string
): { block: MessageBlock; blockIndex: number } | undefined {
  if (!Array.isArray(blocks)) return undefined;
  const blockIndex = blocks.findIndex((b) => b.type !== 'text');
  if (blockIndex === -1) return undefined;
  const nonText = blocks[blockIndex];

  switch (nonText.type) {
    case 'table':
      return {
        blockIndex,
        block: {
          kind: 'table',
          title: nonText.title,
          headers: nonText.headers,
          rows: nonText.rows,
        },
      };
    case 'tasks':
      return {
        blockIndex,
        block: {
          kind: 'tasks',
          projectId: nonText.projectId ?? undefined,
          title: nonText.title || 'Tasks',
          items: nonText.items.map((item) => ({
            id: item.id,
            title: item.text,
            done: item.done,
            who: item.who ?? null,
            assignee: item.who ?? undefined,
            due: item.due ?? undefined,
          })),
        },
      };
    case 'vote': {
      const isPublic = nonText.public === true && nonText.anonymous !== true;
      const closedAtMs = nonText.closedAt ? tsToMs(nonText.closedAt) : null;
      const closesAtMs = nonText.closesAt ? tsToMs(nonText.closesAt) : null;
      const isClosed =
        Boolean(closedAtMs) || (closesAtMs !== null && closesAtMs > 0 && Date.now() >= closesAtMs);
      const options = nonText.options.map((o, idx) => ({
        id: o.id || `vo_${idx}`,
        label: o.label,
        votes: o.count,
      }));
      let votedOptionId: string | null = null;
      if (isPublic && myUid && nonText.voters && typeof nonText.voters[myUid] === 'number') {
        votedOptionId = options[nonText.voters[myUid]]?.id ?? null;
      }
      return {
        blockIndex,
        block: {
          kind: 'vote',
          question: nonText.question,
          subtitle:
            nonText.subtitle ||
            (isPublic ? 'Public vote' : 'Anonymous vote'),
          options,
          votedOptionId,
          public: isPublic,
          closed: isClosed,
          closesAtMs,
          closedAtMs,
          voters: isPublic ? nonText.voters : undefined,
        },
      };
    }
    case 'decision': {
      const agreeUids = Array.isArray(nonText.agreeUids) ? nonText.agreeUids : [];
      const ofCount =
        typeof nonText.of === 'number' && nonText.of > 0
          ? nonText.of
          : Math.max(1, nonText.totalCount ?? 1);
      return {
        blockIndex,
        block: {
          kind: 'decision',
          statement: nonText.statement || nonText.text || '',
          agreedCount: agreeUids.length || nonText.agreedCount || 0,
          totalCount: ofCount,
          of: ofCount,
          agreeUids,
          decided: Boolean(nonText.decided) || agreeUids.length >= ofCount,
          decidedAtMs: nonText.decidedAt ? tsToMs(nonText.decidedAt) : null,
          proposedBy: nonText.proposedBy || 'Member',
        },
      };
    }
    case 'hidden':
      return {
        blockIndex,
        block: {
          kind: 'hidden',
          label: nonText.label || 'Hidden text',
          secretText: '',
          hiddenId: nonText.hiddenId || nonText.hiddenTextId,
          previewLength: nonText.previewLength ?? 12,
        },
      };
    case 'game': {
      const rawType = nonText.gameType || nonText.kind;
      const gameType: GameType = rawType === 'rps' ? 'rps' : 'tictactoe';
      return {
        blockIndex,
        block: {
          kind: 'game',
          gameId: nonText.gameId,
          gameType,
          title: nonText.title || (gameType === 'rps' ? 'Rock Paper Scissors' : 'Tic-tac-toe'),
        },
      };
    }
    case 'image': {
      if (!nonText.mediaId) return undefined;
      return {
        blockIndex,
        block: {
          kind: 'image',
          mediaId: nonText.mediaId,
          w: nonText.w ?? nonText.width ?? 400,
          h: nonText.h ?? nonText.height ?? 300,
          chatId,
          alt: nonText.alt,
        },
      };
    }
    default: {
      const raw = nonText as unknown as Record<string, unknown>;
      if (raw && raw.t === 'image' && typeof raw.mediaId === 'string') {
        return {
          blockIndex,
          block: {
            kind: 'image',
            mediaId: raw.mediaId,
            w: typeof raw.w === 'number' ? raw.w : 400,
            h: typeof raw.h === 'number' ? raw.h : 300,
            chatId,
            alt: typeof raw.alt === 'string' ? raw.alt : undefined,
          },
        };
      }
      if (raw && raw.t === 'game' && typeof raw.gameId === 'string') {
        const gameType: GameType = raw.type === 'rps' || raw.gameType === 'rps' ? 'rps' : 'tictactoe';
        return {
          blockIndex,
          block: {
            kind: 'game',
            gameId: raw.gameId,
            gameType,
            title:
              typeof raw.title === 'string' && raw.title.trim()
                ? raw.title
                : gameType === 'rps'
                  ? 'Rock Paper Scissors'
                  : 'Tic-tac-toe',
          },
        };
      }
      return undefined;
    }
  }
}

export function uiBlockToStoredBlocks(
  block: MessageBlock,
  introText?: string
): import('../types').SendBlockInput[] | null {
  const out: import('../types').SendBlockInput[] = [];
  if (introText && introText.trim()) {
    out.push({ id: `txt_${Date.now().toString(36)}`, type: 'text', text: introText.trim() });
  }

  switch (block.kind) {
    case 'table':
      out.push({
        id: `tbl_${Date.now().toString(36)}`,
        type: 'table',
        ...(block.title ? { title: block.title } : {}),
        headers: block.headers,
        rows: block.rows,
      });
      return out;
    case 'tasks':
      out.push({
        id: `tsk_${Date.now().toString(36)}`,
        type: 'tasks',
        title: block.title || 'Tasks',
        items: block.items.map((item) => ({
          id: item.id,
          text: item.title,
          done: item.done,
          who: item.who ?? item.assignee ?? null,
        })),
      });
      return out;
    case 'vote': {
      const anonymous =
        typeof block.public === 'boolean'
          ? !block.public
          : block.subtitle.toLowerCase().includes('anonymous');
      out.push({
        id: `vot_${Date.now().toString(36)}`,
        type: 'vote',
        question: block.question,
        options: block.options.map((o) => ({ id: o.id, label: o.label })),
        anonymous,
        public: !anonymous,
        closesAt: block.closesAtMs ?? null,
      });
      return out;
    }
    case 'decision':
      out.push({
        id: `dec_${Date.now().toString(36)}`,
        type: 'decision',
        text: block.statement,
      });
      return out;
    case 'hidden':
      out.push({
        id: `hid_${Date.now().toString(36)}`,
        type: 'hidden',
        label: block.label,
        text: block.secretText,
      });
      return out;
    case 'image':
      out.push({
        id: `img_${Date.now().toString(36)}`,
        type: 'image',
        t: 'image',
        mediaId: block.mediaId,
        w: block.w,
        h: block.h,
        ...(block.alt ? { alt: block.alt } : {}),
      });
      return out;
    default:
      return null;
  }
}

async function mapDocToChatMessage(
  id: string,
  chatId: string,
  data: MessageDoc & { text?: string },
  myUid: string
): Promise<ChatMessage> {
  const createdAtMs = tsToMs(data.createdAt);
  const editedAtMs = data.editedAt ? tsToMs(data.editedAt) : null;
  const deletedAtMs = data.deletedAt ? tsToMs(data.deletedAt) : null;

  const isSystem = data.kind === 'system';
  const isAi = Boolean(data.aiId);
  const [senderProfile, aiPub] = await Promise.all([
    !isSystem && data.senderId ? getCachedProfile(data.senderId) : Promise.resolve(null),
    isAi && data.aiId ? getCachedAiPublic(data.aiId) : Promise.resolve(null),
  ]);

  const isDeletedSender = Boolean(senderProfile?.deleted);
  const ownerDisplayName = isDeletedSender
    ? 'Deleted account'
    : data.senderId === myUid
      ? 'You'
      : senderProfile?.displayName || 'Member';
  const aiDisplayName = isDeletedSender
    ? aiPub?.name || 'AI'
    : aiPub?.name || (data.aiId ? 'AI' : 'AI');
  const senderName = isSystem
    ? 'System'
    : isDeletedSender
      ? 'Deleted account'
      : isAi
        ? aiDisplayName
        : ownerDisplayName;

  const text = deletedAtMs
    ? data.text === 'Message deleted'
      ? 'Message deleted'
      : ''
    : extractTextFromBlocks(data.blocks) || data.text || '';
  const mappedBlock = deletedAtMs ? undefined : storedBlocksToUiBlock(data.blocks, myUid, chatId);

  return {
    id,
    chatId,
    clientId: data.clientId ?? undefined,
    type: isSystem ? 'system' : isAi ? 'ai' : 'human',
    senderId: data.senderId || 'system',
    senderName,
    senderAvatar: !isAi && !isDeletedSender ? senderProfile?.photoUrl || undefined : undefined,
    senderAvatarMediaId:
      !isAi && !isDeletedSender ? senderProfile?.avatarMediaId || undefined : undefined,
    senderInitials: isDeletedSender ? '' : initialsFromName(senderName),
    senderDeleted: isDeletedSender,
    isOwn: !isSystem && !isAi && !isDeletedSender && data.senderId === myUid,
    aiId: data.aiId ?? undefined,
    aiName: isAi ? aiDisplayName : undefined,
    aiOwnerName: isAi ? ownerDisplayName : undefined,
    aiModel: isAi && !isDeletedSender ? aiPub?.model || undefined : undefined,
    aiPattern:
      isAi && data.aiId && !isDeletedSender ? patternForAi(aiPub?.avatarSeed || data.aiId) : undefined,
    text,
    block: mappedBlock?.block,
    blockIndex: mappedBlock?.blockIndex,
    time: formatClockTime(createdAtMs),
    createdAtMs,
    editedAtMs,
    deletedAtMs,
    mentions: data.mentions,
    replyTo: data.replyTo ?? null,
    deliveryStatus: 'sent',
    seen: false,
  };
}

export type MessagePageCursor = QueryDocumentSnapshot<DocumentData>;

export interface LiveMessagePageResult {
  messages: ChatMessage[];
  oldestCursor: MessagePageCursor | null;
  hasMore: boolean;
}

/**
 * Task 6 live reader: ONE listener on the newest PAGE_SIZE messages (orderBy createdAt desc).
 * Reverses results into chronological order and exposes the oldest cursor for 'Load older'.
 */
export function subscribeLiveChatMessages(
  chatId: string,
  myUid: string,
  clearedAtMs: number | null | undefined,
  onPage: (page: LiveMessagePageResult) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(PAGE_SIZE)
  );

  let active = true;

  const unsub = onSnapshot(
    q,
    async (snap) => {
      if (!active) return;
      try {
        const descDocs = snap.docs;
        const oldestCursor = descDocs.length > 0 ? descDocs[descDocs.length - 1] : null;
        const hasMore = descDocs.length >= PAGE_SIZE;

        const ascRaw = [...descDocs].reverse().map((d) => {
          const data = d.data() as MessageDoc & { text?: string };
          return { id: d.id, data, createdAtMs: tsToMs(data.createdAt) };
        });

        const visible = filterMessagesAfterClearedAt(ascRaw, clearedAtMs);
        const mapped = await Promise.all(
          visible.map(({ id, data }) => mapDocToChatMessage(id, chatId, data, myUid))
        );

        if (!active) return;
        onPage({ messages: mapped, oldestCursor, hasMore });
      } catch (err) {
        if (!active) return;
        onError?.(err);
      }
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * Task 6 'Load older' one-shot query using startAfter on the oldest loaded cursor.
 */
export async function loadOlderLiveMessages(
  chatId: string,
  myUid: string,
  beforeCursor: MessagePageCursor,
  clearedAtMs: number | null | undefined
): Promise<LiveMessagePageResult> {
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAt', 'desc'),
    startAfter(beforeCursor),
    limit(PAGE_SIZE)
  );
  const snap = await getDocs(q);
  const descDocs = snap.docs;
  const oldestCursor = descDocs.length > 0 ? descDocs[descDocs.length - 1] : null;
  const hasMore = descDocs.length >= PAGE_SIZE;

  const ascRaw = [...descDocs].reverse().map((d) => {
    const data = d.data() as MessageDoc & { text?: string };
    return { id: d.id, data, createdAtMs: tsToMs(data.createdAt) };
  });

  const visible = filterMessagesAfterClearedAt(ascRaw, clearedAtMs);
  const mapped = await Promise.all(
    visible.map(({ id, data }) => mapDocToChatMessage(id, chatId, data, myUid))
  );

  return { messages: mapped, oldestCursor, hasMore };
}

/**
 * Task 6 `?highlight=<messageId>`: reads that single message document directly (getDoc).
 */
export async function fetchSingleLiveMessage(
  chatId: string,
  messageId: string,
  myUid: string
): Promise<ChatMessage | null> {
  try {
    const snap = await getDoc(doc(db, 'chats', chatId, 'messages', messageId));
    if (!snap.exists()) return null;
    const data = snap.data() as MessageDoc & { text?: string };
    return mapDocToChatMessage(snap.id, chatId, data, myUid);
  } catch {
    return null;
  }
}

/**
 * Task 14 live reader: bounded listener on chats/{chatId}/runs so members see
 * '{aiName} is writing...' and the Stop action in real time.
 */
export function subscribeLiveChatRuns(
  chatId: string,
  onRuns: (runs: LiveChatRunItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'runs'),
    orderBy('startedAt', 'desc'),
    limit(10)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const items: LiveChatRunItem[] = snap.docs.map((d) => {
        const data = d.data() as RunDoc;
        return {
          id: d.id,
          chatId,
          aiId: data.aiId,
          aiName: data.aiName || 'AI',
          ownerId: data.ownerId || '',
          triggeredBy: data.triggeredBy || '',
          messageId: data.messageId,
          status: data.status,
          stoppedBy: data.stoppedBy ?? null,
          startedAtMs: tsToMs(data.startedAt),
          finishedAtMs: data.finishedAt ? tsToMs(data.finishedAt) : null,
        };
      });
      onRuns(items);
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * Task 14 live reader: bounded listener on notices/{uid}/items (owner-only notices).
 */
export function subscribeLiveNotices(
  uid: string,
  onNotices: (notices: OwnerNoticeItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'notices', uid, 'items'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const items: OwnerNoticeItem[] = [];
      for (const d of snap.docs) {
        const data = d.data() as NoticeItemDoc;
        if (data.readAt) continue;
        items.push({
          id: d.id,
          kind: data.kind,
          tone: data.tone === 'danger' ? 'danger' : 'warn',
          title: data.title,
          body: data.body,
          action: data.action ?? null,
          aiId: data.aiId ?? null,
          chatId: data.chatId ?? null,
          createdAtMs: tsToMs(data.createdAt),
        });
      }
      onNotices(items);
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

function formatMemoryWhenLabel(ms: number): string {
  if (!ms) return 'today';
  const now = new Date();
  const d = new Date(ms);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDoc = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startToday - startDoc) / (24 * 60 * 60 * 1000));
  if (dayDiff <= 0) return 'today';
  if (dayDiff === 1) return 'yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * Task 15 live reader: bounded listener on chats/{chatId}/memories so every chat member
 * can inspect saved facts ('From Maya’s message · today') and delete facts.
 */
export function subscribeLiveChatMemories(
  chatId: string,
  localMemberNames: Map<string, string>,
  onMemories: (memories: ChatMemoryItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'memories'),
    orderBy('updatedAt', 'desc'),
    limit(MEMORY_MAX_FACTS * 2)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      void (async () => {
        const rows: ChatMemoryItem[] = [];
        for (const d of snap.docs) {
          const data = d.data() as MemoryDoc & { createdAt?: unknown; updatedAt?: unknown };
          if (data.deletedAt) continue;
          const createdAtMs = tsToMs(data.createdAt) || tsToMs(data.updatedAt);
          const updatedAtMs = tsToMs(data.updatedAt) || createdAtMs;
          let sourceName =
            (data.sourceUid ? localMemberNames.get(data.sourceUid) : undefined) || '';
          if (!sourceName && data.sourceUid) {
            const prof = await getCachedProfile(data.sourceUid);
            sourceName = prof?.displayName?.trim() || (prof?.username ? `@${prof.username}` : '');
          }
          if (!sourceName) sourceName = 'Member';
          rows.push({
            id: d.id,
            chatId,
            aiId: data.aiId,
            key: data.key,
            text: data.text,
            sourceMessageId: data.sourceMessageId,
            sourceUid: data.sourceUid,
            sourceName,
            whenLabel: formatMemoryWhenLabel(updatedAtMs),
            createdAtMs,
            updatedAtMs,
          });
        }
        rows.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        if (active) onMemories(rows);
      })();
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * Task 16 live reader: bounded listener on chats/{chatId}/summaries (member-read).
 */
export function subscribeLiveChatSummaries(
  chatId: string,
  onSummaries: (summaries: ChatSummaryItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'summaries'),
    orderBy('updatedAt', 'desc'),
    limit(14)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const items: ChatSummaryItem[] = snap.docs.map((d) => {
        const data = d.data() as ChatSummaryDoc & { createdAt?: unknown; updatedAt?: unknown };
        return {
          id: d.id,
          dateKey: data.dateKey || d.id,
          writerAiId: data.writerAiId,
          writerAiName: data.writerAiName || 'AI',
          summary: data.summary || '',
          decisions: Array.isArray(data.decisions) ? data.decisions : [],
          tasks: Array.isArray(data.tasks) ? data.tasks : [],
          skippedCount: typeof data.skippedCount === 'number' ? data.skippedCount : 0,
          messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
          includeVotes: Boolean(data.includeVotes),
          createdAtMs: tsToMs(data.updatedAt) || tsToMs(data.createdAt),
        };
      });
      onSummaries(items);
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * Task 16 live reader: bounded listener on chats/{chatId}/reminders (member-read).
 */
export function subscribeLiveChatReminders(
  chatId: string,
  onReminders: (reminders: ChatReminderItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'reminders'),
    orderBy('fireAt', 'asc'),
    limit(REMINDERS_MAX_PER_AI * 2)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const items: ChatReminderItem[] = snap.docs
        .map((d) => {
          const data = d.data() as ChatReminderDoc & {
            fireAt?: unknown;
            createdAt?: unknown;
            postedAt?: unknown;
          };
          return {
            id: d.id,
            aiId: data.aiId,
            aiName: data.aiName || 'AI',
            ownerId: data.ownerId,
            fireAtMs: tsToMs(data.fireAt),
            text: data.text || '',
            status: data.status || 'pending',
            createdAtMs: tsToMs(data.createdAt),
            postedAtMs: data.postedAt ? tsToMs(data.postedAt) : null,
          };
        })
        .filter((r) => r.status !== 'cancelled');
      onReminders(items);
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}

/**
 * Task 19 live reader: bounded listener on chats/{chatId}/games (member-read, public state only).
 */
export function subscribeLiveChatGames(
  chatId: string,
  onGames: (gamesById: Record<string, LiveChatGame>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'chats', chatId, 'games'),
    orderBy('updatedAt', 'desc'),
    limit(20)
  );

  let active = true;
  const unsub = onSnapshot(
    q,
    (snap) => {
      if (!active) return;
      const gamesById: Record<string, LiveChatGame> = {};
      for (const d of snap.docs) {
        const data = d.data() as ChatGameDoc & { createdAt?: unknown; updatedAt?: unknown };
        const gameType: GameType = data.type === 'rps' || data.kind === 'rps' ? 'rps' : 'tictactoe';
        gamesById[d.id] = {
          id: d.id,
          chatId,
          type: gameType,
          title: data.title || (gameType === 'rps' ? 'Rock Paper Scissors' : 'Tic-tac-toe'),
          players: Array.isArray(data.players) ? data.players : [],
          playerNames:
            data.playerNames && typeof data.playerNames === 'object' ? data.playerNames : {},
          state:
            data.state && typeof data.state === 'object'
              ? (data.state as Record<string, unknown>)
              : {},
          turnUid: typeof data.turnUid === 'string' ? data.turnUid : null,
          status:
            data.status === 'done' || data.status === 'expired' ? data.status : 'active',
          result: data.result ?? null,
          version: typeof data.version === 'number' ? data.version : 1,
          messageId: typeof data.messageId === 'string' ? data.messageId : undefined,
          createdAtMs: tsToMs(data.createdAt),
          updatedAtMs: tsToMs(data.updatedAt),
        };
      }
      onGames(gamesById);
    },
    (err) => {
      if (!active) return;
      onError?.(err);
    }
  );

  return () => {
    active = false;
    unsub();
  };
}



