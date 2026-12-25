import type { CompositeIndexSpec, DataModelCollectionEntry } from '../types';

/**
 * Developer test panel mode is enabled ONLY in development when ?dev=1 is present.
 * Never activates in production builds.
 */
export function isDevMode(searchOverride?: string, isDevOverride?: boolean): boolean {
  const isDev =
    typeof isDevOverride === 'boolean'
      ? isDevOverride
      : Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  if (!isDev) return false;

  const search =
    typeof searchOverride === 'string'
      ? searchOverride
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  return new URLSearchParams(search).get('dev') === '1';
}

export const DATA_MODEL_COLLECTIONS: readonly DataModelCollectionEntry[] = [
  {
    collection: 'users/{uid}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (uid)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'profiles/{uid}',
    access: 'CLIENT-READ',
    whoReads: 'Any signed-in user',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'usernames/{lowercase}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members (memberUids)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/members/{uid}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin); member uid may update only lastReadAt, muted, pinned, favourite, archived',
  },
  {
    collection: 'chats/{chatId}/members/{uid}/hidden/{messageId}',
    access: 'CLIENT-READ',
    whoReads: 'Owning chat member (uid)',
    whoWrites: 'Owning chat member (uid) — hiddenAt timestamp only (Delete for me)',
  },
  {
    collection: 'chats/{chatId}/ais/{aiId}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/messages/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/messages/{id}/votes/{blockId_uid}',
    access: 'CLIENT-READ (public) / SERVER-ONLY (anon)',
    whoReads: 'Chat members when vote is public; nobody otherwise',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/runs/{runId}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/memories/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chats/{chatId}/games/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Public game state only; hidden moves live in secrets/{uid}',
  },
  {
    collection: 'chats/{chatId}/games/{gameId}/secrets/{uid}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Hidden move state (e.g., first mover RPS choice); never client-readable',
  },
  {
    collection: 'chats/{chatId}/fights/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
    notes: 'AI fight session metadata (Task 20)',
  },
  {
    collection: 'chats/{chatId}/fights/{fid}/rounds/{n}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Round question, plain-text answers, status, winner; never stores sit-out reasons or tally',
  },
  {
    collection: 'chats/{chatId}/fights/{fid}/rounds/{n}/votes/{uid}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Hidden member fight ballots; never client-readable',
  },
  {
    collection: 'chats/{chatId}/fights/{fid}/rounds/{n}/tally/{docId}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Hidden live vote counts; server exposes via API only after caller votes or round closes',
  },
  {
    collection: 'chats/{chatId}/fight_scores/{aiId}',
    access: 'CLIENT-READ',
    whoReads: 'Chat members',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Per-chat AI wins and rounds totals',
  },
  {
    collection: 'arena_practice/{uid}/items/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (uid)',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Private Arena practice runs between two of the owner’s own AIs',
  },
  {
    collection: 'invites/{code}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'blocks/{uid}/items/{targetId}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (uid)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'bans/{chatId_uid}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'ais/{aiId}',
    access: 'CLIENT-READ',
    whoReads: 'AI owner (ownerId)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'ai_public/{aiId}',
    access: 'CLIENT-READ',
    whoReads: 'Any signed-in user',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'ai_private/{aiId}',
    access: 'CLIENT-READ',
    whoReads: 'AI owner (ownerId)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'provider_keys/{keyId}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'key_meta/{keyId}',
    access: 'CLIENT-READ',
    whoReads: 'Key owner (ownerId)',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Never ciphertext',
  },
  {
    collection: 'personalities/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (ownerId)',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Built-ins are a server constant',
  },
  {
    collection: 'ai_usage/{aiId_yyyymmdd}',
    access: 'CLIENT-READ',
    whoReads: 'AI owner',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'chat_ai_state/{chatId_aiId}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'approvals/{uid}/items/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Target user (uid)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'notices/{uid}/items/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Target user (uid)',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Owner-only inline notices',
  },
  {
    collection: 'hidden_texts/{id}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'projects/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Project members (memberUids)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'projects/{id}/tasks/{taskId}',
    access: 'CLIENT-READ',
    whoReads: 'Parent project memberUids',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'projects/{id}/notes/{noteId}',
    access: 'CLIENT-READ',
    whoReads: 'Parent project memberUids',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'projects/{id}/files/{fileId}',
    access: 'CLIENT-READ',
    whoReads: 'Parent project memberUids',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'reports/{id}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'listings/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Any signed-in user',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'listing_private/{id}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'marketplace/{listingId}',
    access: 'CLIENT-READ',
    whoReads: "Any signed-in user when status == 'live'",
    whoWrites: 'Server (firebase-admin)',
    notes: 'Public persona catalog metadata (Task 21); never contains instructions',
  },
  {
    collection: 'marketplace_private/{listingId}/versions/{n}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Versioned persona instructions copied only when installed or updated',
  },
  {
    collection: 'devices/{uid}/items/{deviceId}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (uid)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'consents/{id}',
    access: 'CLIENT-READ',
    whoReads: 'Owner (uid)',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'rate_limits/{key}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'audit/{id}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'audit_log/{id}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
    notes: 'Admin moderation actions (who, what, target, time)',
  },
  {
    collection: 'platform_usage/{yyyymmdd}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'tick_state/{job}',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
  {
    collection: 'system/flags',
    access: 'SERVER-ONLY',
    whoReads: 'Nobody',
    whoWrites: 'Server (firebase-admin)',
  },
] as const;

export const COMPOSITE_INDEXES: readonly CompositeIndexSpec[] = [
  {
    collection: 'chats',
    fields: ['memberUids (ARRAY_CONTAINS)', 'lastMessageAt (DESC)', '__name__ (DESC)'],
    purpose: "User's inbox list sorted by recent activity",
  },
  {
    collection: 'chats',
    fields: ['memberUids (ARRAY_CONTAINS)', 'kind (ASC)', 'lastMessageAt (DESC)'],
    purpose: 'Filtered chat tabs (group, ai, dm)',
  },
  {
    collection: 'chats/{chatId}/messages',
    fields: ['deletedAt (ASC)', 'createdAt (DESC)', '__name__ (DESC)'],
    purpose: 'Active message pagination (PAGE_SIZE=30)',
  },
  {
    collection: 'chats/{chatId}/messages',
    fields: ['senderId (ASC)', 'clientId (ASC)'],
    purpose: 'Idempotent duplicate-send lookup on retries',
  },
  {
    collection: 'chats/{chatId}/ais',
    fields: ['status (ASC)', 'ownerId (ASC)'],
    purpose: 'Active AIs in a chat and owner lookup',
  },
  {
    collection: 'chats/{chatId}/runs',
    fields: ['status (ASC)', 'startedAt (DESC)'],
    purpose: "Live 'writing...' indicators and stale-run timeout cleanup",
  },
  {
    collection: 'chats/{chatId}/memories',
    fields: ['aiId (ASC)', 'deletedAt (ASC)', 'updatedAt (DESC)'],
    purpose: 'Active memories for a specific AI in a chat',
  },
  {
    collection: 'ais',
    fields: ['ownerId (ASC)', 'status (ASC)', 'createdAt (DESC)'],
    purpose: "Owner's active AI roster (plan limit check)",
  },
  {
    collection: 'ai_public',
    fields: ['ownerId (ASC)', 'listed (ASC)'],
    purpose: "Owner's published AI profiles",
  },
  {
    collection: 'key_meta',
    fields: ['ownerId (ASC)', 'addedAt (DESC)'],
    purpose: "Owner's configured provider keys list",
  },
  {
    collection: 'personalities',
    fields: ['ownerId (ASC)', 'createdAt (DESC)'],
    purpose: "Owner's custom personality list",
  },
  {
    collection: 'approvals/{uid}/items',
    fields: ['status (ASC)', 'createdAt (DESC)'],
    purpose: 'Pending approvals queue',
  },
  {
    collection: 'approvals/{uid}/items',
    fields: ['status (ASC)', 'expiresAt (ASC)'],
    purpose: 'Tick expiry sweep (APPROVAL_EXPIRY_HOURS=24)',
  },
  {
    collection: 'notices/{uid}/items',
    fields: ['chatId (ASC)', 'readAt (ASC)', 'createdAt (DESC)'],
    purpose: 'Unread owner-only inline notices for a chat',
  },
  {
    collection: 'notices/{uid}/items',
    fields: ['readAt (ASC)', 'createdAt (DESC)'],
    purpose: 'Unread owner-only notices across all chats',
  },
  {
    collection: 'projects',
    fields: ['memberUids (ARRAY_CONTAINS)', 'updatedAt (DESC)', '__name__ (DESC)'],
    purpose: "User's Projects tab sorted by last update",
  },
  {
    collection: 'projects',
    fields: ['memberUids (ARRAY_CONTAINS)', 'chatId (ASC)', 'updatedAt (DESC)'],
    purpose: 'Projects linked to a specific chat',
  },
  {
    collection: 'projects/{id}/tasks',
    fields: ['done (ASC)', 'due (ASC)'],
    purpose: 'Open vs completed tasks inside a project',
  },
  {
    collection: 'listings',
    fields: ['tag (ASC)', 'installs (DESC)'],
    purpose: 'Marketplace discovery filtered by tag and popularity',
  },
  {
    collection: 'listings',
    fields: ['authorUid (ASC)', 'version (DESC)'],
    purpose: "Author's published listings",
  },
  {
    collection: 'consents',
    fields: ['uid (ASC)', 'type (ASC)', 'grantedAt (DESC)'],
    purpose: 'User consent history and revocation checks',
  },
  {
    collection: 'users',
    fields: ['status (ASC)', 'deleteAt (ASC)'],
    purpose: 'Scheduled account deletion sweep (DELETION_GRACE_DAYS=14)',
  },
  {
    collection: 'reports',
    fields: ['status (ASC)', 'createdAt (ASC)'],
    purpose: 'Moderation queue for open reports',
  },
  {
    collection: 'audit',
    fields: ['uid (ASC)', 'createdAt (DESC)'],
    purpose: 'Security audit lookups per user',
  },
] as const;
