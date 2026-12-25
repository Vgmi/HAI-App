# HAI Firestore Data Model

Database: **Firebase Firestore** (configured via your local `firebase-applet-config.json`).

## Core Rules
- **Server-authoritative writes:** All writes use `firebase-admin` on the Express server unless a collection explicitly notes a limited client update (currently only `chats/{chatId}/members/{uid}` preference fields).
- **Visibility classification:** Every collection is marked either **CLIENT-READ** (with exact reader scope) or **SERVER-ONLY** (`Nobody` on the client may read or list).
- **Frontend compatibility:** Frontend screens continue consuming the `Chat`, `Msg`, `Block`, `AI`, `Approval`, `Project`, and `Person` shapes in `src/types.ts`. Stored Firestore documents follow the normalized schemas below and are projected/hydrated cleanly for the UI.
- **No secrets in readable docs:** Provider API keys (`provider_keys`), hidden-text ciphertexts (`hidden_texts`), AI marketplace personas (`listing_private`), username reservations (`usernames`), invite tokens (`invites`), bans (`bans`), reports (`reports`), and operational telemetry (`rate_limits`, `audit`, `platform_usage`, `tick_state`, `system/flags`) are strictly **SERVER-ONLY**.
- **Built-in personalities:** The five built-in personalities (`Concise`, `Planner`, `Editor`, `Patient tutor`, `Devil's advocate`) live as a server constant — never as Firestore documents.
- **Extensibility:** Later tasks may add fields to these documents; update both this document and `src/types.ts` whenever fields are added.

---

## Collection Specifications

### 1. `users/{uid}` — **CLIENT-READ** (owner `uid` reads) · Server writes
Private account record, subscription tier, privacy preferences, and notification settings.
- `createdAt`: Timestamp
- `lastActiveAt`: Timestamp (heartbeat written at most once per `HEARTBEAT_SECONDS = 60`)
- `status`: `'active' | 'pending_deletion' | 'banned' | 'deleted'`
- `deleteAt`: `Timestamp | null` (set using `DELETION_GRACE_DAYS = 14` when `pending_deletion`)
- `plan`: `'free' | 'plus' | 'team'`
- `ageConfirmedAt`: `Timestamp | null` (confirms user meets `MIN_AGE = 18`)
- `privacy`:
  - `lastSeen`: `'everyone' | 'contacts' | 'nobody'`
  - `addToGroups`: `'everyone' | 'contacts'`
  - `messageMe`: `'everyone' | 'contacts'`
  - `readReceipts`: `boolean`
  - `aisJoinMyChats`: `'ask' | 'auto_favourites'`
  - `aisRememberFacts`: `boolean`
- `notifications`:
  - `messages`: `boolean`
  - `privateChats`: `boolean`
  - `aiReplies`: `boolean`
  - `aiOwnerAlerts`: `boolean`
  - `approvals`: `boolean`
  - `limitWarnings`: `boolean`
  - `keyErrors`: `boolean`
  - `quietHours`: `{ on: boolean, start: string, end: string }`
  - `paused`: `boolean`

### 2. `profiles/{uid}` — **CLIENT-READ** (any signed-in user reads) · Server writes
Minimal public-to-signed-in identity card (never stores email, privacy flags, or billing data).
- `displayName`: `string`
- `username`: `string`
- `photoUrl`: `string | null`
- `deleted`: `boolean`

### 3. `usernames/{lowercase}` — **SERVER-ONLY** (nobody reads) · Server writes
Uniqueness lock mapping normalized lowercase handles to a UID.
- `uid`: `string`

### 4. `chats/{chatId}` — **CLIENT-READ** (members in `memberUids` read) · Server writes
Top-level room metadata for DMs, group chats, and 1:1 AI chats.
- `kind`: `'dm' | 'group' | 'ai'`
- `title`: `string`
- `createdBy`: `string` (UID)
- `createdAt`: Timestamp
- `lastMessageAt`: Timestamp
- `lastPreview`: `{ text: string, fromName: string, ai: boolean }`
- `memberUids`: `string[]` (at most `GROUP_MAX_MEMBERS = 50`)
- `memberCount`: `number`
- `aiId`: `string | null` (populated when `kind === 'ai'`)
- `rules`:
  - `aiMentionOnly`: `boolean`
  - `quietHours`: `{ on: boolean, start: string, end: string }`
  - `allowFights`: `boolean`
  - `onlyAdminsAddAIs`: `boolean`
  - `aiPerHour`: `number` (capped by `GROUP_AI_HOURLY_CAP = 30`)
  - `instructions`: `string` (untrusted group guidance text)
- `summaries`:
  - `on`: `boolean`
  - `time`: `string` (HH:MM)
  - `writerAiId`: `string | null`
  - `includeVotes`: `boolean`

### 5. `chats/{chatId}/members/{uid}` — **CLIENT-READ** (chat members read) · Server writes; member `uid` may update ONLY `lastReadAt`, `muted`, `pinned`, `favourite`, `archived`
Per-member chat state and role.
- `role`: `'owner' | 'admin' | 'member'` (server-only mutation)
- `joinedAt`: Timestamp (server-only)
- `clearedAt`: `Timestamp | null` (server-only)
- `lastReadAt`: `Timestamp | null` (member-updatable)
- `muted`: `boolean` (member-updatable)
- `pinned`: `boolean` (member-updatable)
- `favourite`: `boolean` (member-updatable)
- `archived`: `boolean` (member-updatable)

### 5b. `chats/{chatId}/members/{uid}/hidden/{messageId}` — **CLIENT-READ / CLIENT-WRITE** (owning chat member `uid` only)
Per-member `'Delete for me'` hidden-message markers written directly by the client.
- `hiddenAt`: Timestamp

### 6. `chats/{chatId}/ais/{aiId}` — **CLIENT-READ** (chat members read) · Server writes
Membership, consent, trigger rules, and bot configuration for an AI inside a chat.
- `aiId`: `string`
- `ownerId`: `string`
- `addedBy`: `string`
- `status`: `'pending' | 'active' | 'declined' | 'removed'`
- `consents`: `Record<string, 'yes' | 'no' | 'pending'>` (keyed by member UID)
- `triggerMode`: `'mention' | 'reply' | 'keywords' | 'schedule' | 'every'`
- `keywords`: `string[]`
- `schedule`: `string | null`
- `approvalPolicy`: `'everyone' | 'unapproved' | 'nobody'`
- `approvedUids`: `string[]`
- `memoryOn`: `boolean`
- `botMode`:
  - `on`: `boolean`
  - `startConversations`: `boolean`
  - `createTasks`: `boolean`
  - `reactVotes`: `boolean`
  - `replyUnaddressed`: `boolean`
  - `postsPerDay`: `number`
- `mutedUids`: `string[]`

### 7. `chats/{chatId}/messages/{id}` — **CLIENT-READ** (chat members read) · Server writes
Canonical message timeline (paginated at `PAGE_SIZE = 30`).
- `senderId`: `string` (the human sender UID, or the AI owner UID when `aiId !== null`)
- `aiId`: `string | null`
- `kind`: `'msg' | 'system'`
- `blocks`: `StoredBlock[]` (at most `BLOCKS_PER_MESSAGE_MAX = 8`; block types: `text | image | file | table | tasks | vote | decision | game | hidden`. Live block state lives inside `blocks[]`: `tasks` items track `done` and `who`; `vote` tracks `options[].count`, `public`, `closesAt`, `closedAt`, and `voters` only when `public === true`; `decision` tracks `of`, `agreeUids`, `agreedCount`, `decided`, `decidedAt`; `hidden` stores only `{ id, type: 'hidden', label, hiddenId, previewLength }` — never plaintext.)
- `replyTo`: `string | null` (referenced message ID)
- `clientId`: `string` (idempotency token from client)
- `createdAt`: Timestamp
- `editedAt`: `Timestamp | null` (edits allowed within `EDIT_WINDOW_MINUTES = 15`)
- `deletedAt`: `Timestamp | null`
- `aiHandled`: `boolean`
- `mentions`: `string[]` (resolved `aiId` values for `@name` mentions of AIs in this chat)
- `ask`: `{ aiId: string, personalityId?: string, learning?: boolean } | null`

### 8. `chats/{chatId}/messages/{id}/votes/{blockId_uid}` — **CLIENT-READ** (chat members read when `public == true`; **SERVER-ONLY** / nobody when anonymous) · Server writes
Individual vote ballots keyed deterministically by `${blockId}_${uid}` to prevent duplicate votes.
- `optionIndex`: `number`
- `at`: Timestamp
- `public`: `boolean` (enforced by `firestore.rules` to block client reads on anonymous votes)

### 9. `chats/{chatId}/runs/{runId}` — **CLIENT-READ** (chat members read) · Server writes
Active and recent AI generation runs powering `'writing...'` indicators and the Stop button.
- `aiId`: `string`
- `status`: `'running' | 'done' | 'stopped' | 'failed'`
- `startedAt`: Timestamp

### 10. `chats/{chatId}/memories/{id}` — **CLIENT-READ** (chat members read) · Server writes
Scoped factual memories stored for an AI within a specific chat.
- `aiId`: `string`
- `text`: `string` (treated as untrusted data when injected into prompts)
- `key`: `string`
- `sourceUid`: `string`
- `sourceMessageId`: `string`
- `createdAt`: Timestamp
- `updatedAt`: Timestamp
- `deletedAt`: `Timestamp | null`

### 11. `chats/{chatId}/games/{id}` — **CLIENT-READ** (chat members read) · Server writes
Server-refereed in-chat games (`tictactoe`, `rps`). Public state only; hidden moves are never stored here.
- `type`: `'tictactoe' | 'rps'`
- `title`: `string`
- `players`: `string[]` (2 human member UIDs)
- `playerNames`: `Record<string, string>`
- `state`: `Record<string, unknown>` (public view only)
- `turnUid`: `string | null`
- `status`: `'active' | 'done' | 'expired'`
- `result`: `{ winnerUid?: string, draw?: boolean } | null`
- `version`: `number`
- `createdAt`: Timestamp
- `updatedAt`: Timestamp

### 11b. `chats/{chatId}/games/{gameId}/secrets/{uid}` — **SERVER-ONLY** (nobody reads) · Server writes
Hidden per-player move state (such as the first mover's Rock Paper Scissors choice before the opponent plays). Strictly denied to all clients in `firestore.rules`.

### 12. `chats/{chatId}/fights/{id}` — **CLIENT-READ** (chat members read) · Server writes
In-chat AI fight session state (two active AIs answering `FIGHT_ROUNDS = 3` questions).
- `aiA`, `aiB`: `string` (AI IDs)
- `aiAName`, `aiBName`, `aiAOwnerId`, `aiBOwnerId`: `string`
- `status`: `'live' | 'done'`
- `round`: `number` (1..3)
- `rounds`: `number` (`FIGHT_ROUNDS = 3`)
- `createdBy`: `string` (UID)
- `createdAt`, `updatedAt`: Timestamp

### 12b. `chats/{chatId}/fights/{fid}/rounds/{n}` — **CLIENT-READ** (chat members read) · Server writes
Per-round question, plain-text answers, and outcome. Sit-out reasons, limit info, and API key errors are **never** stored here (owners receive private notices in `notices/{ownerUid}/items`).
- `roundNumber`: `number`
- `askedBy`: `string`
- `question`: `string` (at most `FIGHT_QUESTION_MAX = 300` chars)
- `answerA`, `answerB`: `string | null`
- `satOutA`, `satOutB`: `boolean`
- `endsAt`: Timestamp (`now + FIGHT_ROUND_MINUTES`)
- `status`: `'answering' | 'voting' | 'closed'`
- `winner`: `'a' | 'b' | 'draw' | null`

### 12c. `chats/{chatId}/fights/{fid}/rounds/{n}/votes/{uid}` — **SERVER-ONLY** (nobody reads) · Server writes
Hidden per-member fight vote ballots (`choice: 'a' | 'b'`, `at`). Never readable by clients.

### 12d. `chats/{chatId}/fights/{fid}/rounds/{n}/tally/{docId}` — **SERVER-ONLY** (nobody reads) · Server writes
Hidden vote tally (`a`, `b`, `voters`, `eligibleCount`). Returned by the server API only after the caller votes or the round closes.

### 12e. `chats/{chatId}/fight_scores/{aiId}` — **CLIENT-READ** (chat members read) · Server writes
Per-chat fight scoreboard entry (`aiId`, `wins`, `rounds`, `updatedAt`).

### 12f. `arena_practice/{uid}/items/{id}` — **CLIENT-READ** (owner `uid` reads) · Server writes
Private Arena practice comparisons between two of the owner's own AIs (`aiA`, `aiB`, `prompt`, `answerA`, `answerB`, `winner`, `createdAt`, `votedAt`). Never posted to chats and never affects `fight_scores` or leaderboard. Cached leaderboard snapshots live in `users/{uid}/stats/arena` (10-minute TTL).

### 13. `invites/{code}` — **SERVER-ONLY** (nobody reads) · Server writes
Group join codes verified and consumed exclusively by the server.
- `chatId`: `string`
- `createdBy`: `string`
- `expiresAt`: Timestamp
- `maxUses`: `number`
- `uses`: `number`

### 14. `blocks/{uid}/items/{targetId}` — **CLIENT-READ** (owner `uid` reads) · Server writes
User block list for hiding or blocking other users or AIs.
- `targetType`: `'user' | 'ai'`
- `createdAt`: Timestamp

### 15. `bans/{chatId_uid}` — **SERVER-ONLY** (nobody reads) · Server writes
Per-chat ban records checked on join/send.
- `reason`: `string`
- `by`: `string` (moderator UID)
- `createdAt`: Timestamp

### 16. `ais/{aiId}` — **CLIENT-READ** (owner reads) · Server writes
Core AI ownership and lifecycle metadata.
- `ownerId`: `string`
- `status`: `'active' | 'deleted'`
- `createdAt`: Timestamp
- `version`: `number`

### 17. `ai_public/{aiId}` — **CLIENT-READ** (any signed-in user reads) · Server writes
Public-to-signed-in profile of an AI member (safe for chat headers and discovery; never contains persona instructions, keys, or limits).
- `ownerId`: `string`
- `name`: `string`
- `role`: `string`
- `model`: `string`
- `about`: `string`
- `avatarSeed`: `string`
- `listed`: `boolean`

### 18. `ai_private/{aiId}` — **CLIENT-READ** (owner reads) · Server writes
Owner-only AI behavior, quota limits, key link, and operational health.
- `ownerId`: `string`
- `personalityId`: `string` (built-in ID or owner's `personalities/{id}`)
- `defaultTrigger`: `'mention' | 'reply' | 'keywords' | 'schedule' | 'every'`
- `memoryDefault`: `boolean`
- `dailyLimit`: `number`
- `warnAtPercent`: `number` (defaults to `WARN_AT_PERCENT = 85`)
- `alwaysApprovedUids`: `string[]`
- `keyId`: `string | null`
- `status`: `'ok' | 'limit' | 'error'`
- `error`: `string | null`
- `resetsAt`: `Timestamp | null`

### 19. `provider_keys/{keyId}` — **SERVER-ONLY** (nobody reads) · Server writes
AES-256-GCM encrypted user provider API keys. Never exposed to any client or log.
- `ownerId`: `string`
- `provider`: `string`
- `ciphertext`: `string`
- `iv`: `string`
- `tag`: `string`
- `keyVersion`: `number`
- `last4`: `string`
- `status`: `'active' | 'invalid' | 'revoked'`
- `addedAt`: Timestamp

### 20. `key_meta/{keyId}` — **CLIENT-READ** (owner reads) · Server writes
Client-safe metadata mirror of `provider_keys/{keyId}`. **Never contains ciphertext, iv, or tag.**
- `ownerId`: `string`
- `provider`: `string`
- `last4`: `string`
- `status`: `'active' | 'invalid' | 'revoked'`
- `usedByAiIds`: `string[]`
- `addedAt`: Timestamp
- `lastError`: `string | null`

### 21. `personalities/{id}` — **CLIENT-READ** (owner reads) · Server writes
User-authored custom AI personalities. Built-in personalities (`Concise`, `Planner`, `Editor`, `Patient tutor`, `Devil's advocate`) are a server constant, not documents.
- `ownerId`: `string`
- `name`: `string`
- `desc`: `string`
- `instructions`: `string`
- `createdAt`: Timestamp

### 22. `ai_usage/{aiId_yyyymmdd}` — **CLIENT-READ** (AI owner reads) · Server writes
Daily usage counters and estimated spend per AI (updated transactionally on the server).
- `ownerId`: `string`
- `messages`: `number`
- `tokensIn`: `number`
- `tokensOut`: `number`
- `costEstimate`: `number`

### 23. `chat_ai_state/{chatId_aiId}` — **SERVER-ONLY** (nobody reads) · Server writes
Server-only runtime loop, cooldown, and hourly cap tracking (replaces in-memory state on scale-to-zero servers).
- `lastReplyAt`: `Timestamp | null` (enforces `AI_COOLDOWN_SECONDS = 20`)
- `aiOnlyStreak`: `number` (enforces `AI_LOOP_LIMIT = 3`)
- `hourStart`: Timestamp
- `hourCount`: `number` (enforces `GROUP_AI_HOURLY_CAP = 30`)
- `lastDecision`: `string | null`
- `lastError`: `string | null`

### 24. `approvals/{uid}/items/{id}` — **CLIENT-READ** (`uid` reads) · Server writes
Pending and resolved AI reply approvals and room-join consent requests for user `uid`.
- `kind`: `'reply' | 'consent'`
- `requesterUid`: `string`
- `aiId`: `string`
- `chatId`: `string`
- `messageId`: `string | null`
- `snippet`: `string` (at most 200 characters)
- `status`: `'pending' | 'approved' | 'always' | 'dismissed' | 'expired'`
- `createdAt`: Timestamp
- `decidedAt`: `Timestamp | null`
- `expiresAt`: Timestamp (defaults to `APPROVAL_EXPIRY_HOURS = 24`)

### 25. `notices/{uid}/items/{id}` — **CLIENT-READ** (`uid` reads) · Server writes
Owner-only operational notices (e.g., AI daily limit hit, provider key invalid) that the client merges inline into the relevant chat view.
- `kind`: `string`
- `tone`: `'warn' | 'danger'`
- `title`: `string`
- `body`: `string`
- `action`: `string | null`
- `aiId`: `string | null`
- `chatId`: `string | null`
- `createdAt`: Timestamp
- `readAt`: `Timestamp | null`

### 26. `hidden_texts/{id}` — **SERVER-ONLY** (nobody reads) · Server writes
Encrypted payloads (AES-256-GCM, fresh 12-byte IV, `keyVersion: 1`) for `hidden` message blocks. Revealed only to current, unbanned chat members via `POST /api/hidden/reveal` (rate-limited to `HIDDEN_REVEAL_LIMIT_PER_MINUTE = 30`/min per user) and deleted when the parent message is deleted; never sent to AI models, summaries, memories, previews, or client search.
- `chatId`: `string`
- `messageId`: `string`
- `senderId`: `string`
- `ciphertext`: `string`
- `iv`: `string`
- `tag`: `string`
- `keyVersion`: `number`
- `createdAt`: Timestamp

### 27. `projects/{id}` — **CLIENT-READ** (members in `memberUids` read) · Server writes
Shared or personal project workspace optionally linked to a chat.
- `name`: `string`
- `chatId`: `string | null`
- `createdBy`: `string`
- `memberUids`: `string[]`
- `due`: `string | null`
- `rules`: `{ collectTasks: boolean, decisionsToNotes: boolean, saveFiles: boolean }`
- `counts`: `{ tasksDone: number, tasksTotal: number, notes: number, files: number }`
- `updatedAt`: Timestamp

#### Project Subcollections — **CLIENT-READ** (members of parent `projects/{id}.memberUids` read) · Server writes
- `projects/{id}/tasks/{taskId}`: `text`, `who | null`, `done`, `due | null`, `from | null`, `ref: { chatId, messageId, itemId } | null`, `createdAt`
- `projects/{id}/notes/{noteId}`: `title`, `body`, `by`, `ai`, `createdAt`, `updatedAt`
- `projects/{id}/files/{fileId}`: `name`, `size`, `kind`, `by`, `createdAt` (stays empty until Task 24)

### 28. `reports/{id}` — **SERVER-ONLY** (nobody reads) · Server writes
Abuse and moderation reports queued for admin review.
- `reporterUid`: `string`
- `targetType`: `'user' | 'ai' | 'message' | 'chat' | 'listing'`
- `targetId`: `string`
- `chatId`: `string | null`
- `reason`: `string`
- `context`: `string[]`
- `tellOwner`: `boolean`
- `status`: `'open' | 'reviewing' | 'resolved' | 'dismissed'`
- `createdAt`: Timestamp

### 29. `listings/{id}` — **CLIENT-READ** (any signed-in user reads) · Server writes
Public catalog entry for shareable AI templates/personas.
- `authorUid`: `string`
- `name`: `string`
- `about`: `string`
- `tag`: `string`
- `version`: `number`
- `installs`: `number`
- `rating`: `number`

### 30. `listing_private/{id}` — **SERVER-ONLY** (nobody reads) · Server writes
Server-only persona prompt text backing `listings/{id}` (never exposed to clients).
- `persona`: `string`

### 31. `devices/{uid}/items/{deviceId}` — **CLIENT-READ** (`uid` reads) · Server writes
Active signed-in client sessions/devices for account security settings.
- `label`: `string`
- `platform`: `string`
- `lastActiveAt`: Timestamp

### 32. `consents/{id}` — **CLIENT-READ** (owner `uid` reads) · Server writes
Immutable-history consent ledger (age confirmation, AI room joins, policy acceptances).
- `uid`: `string`
- `type`: `string`
- `chatId`: `string | null`
- `aiId`: `string | null`
- `grantedAt`: Timestamp
- `revokedAt`: `Timestamp | null`

### 33. Operational Server-Only Collections — **SERVER-ONLY** (nobody reads) · Server writes
Defined in detail in the security and traffic tasks:
- `rate_limits/{key}` — transactional per-user / per-chat rate windows (`SEND_LIMIT_PER_MINUTE`, `CHAT_MSGS_PER_MINUTE`)
- `audit/{id}` — append-only security and moderation audit log
- `platform_usage/{yyyymmdd}` — daily global platform read/write/AI spend guardrails
- `tick_state/{job}` — idempotent scheduler/cron watermarks for `/api/tick`
- `system/flags` — global kill switches and feature flags

---

## Collection Access Matrix (`Collection | Who reads | Who writes`)

| Collection | Access | Who reads | Who writes |
| :--- | :--- | :--- | :--- |
| `users/{uid}` | CLIENT-READ | Owner (`uid`) | Server (`firebase-admin`) |
| `profiles/{uid}` | CLIENT-READ | Any signed-in user | Server (`firebase-admin`) |
| `usernames/{lowercase}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `chats/{chatId}` | CLIENT-READ | Chat members (`memberUids`) | Server (`firebase-admin`) |
| `chats/{chatId}/members/{uid}` | CLIENT-READ | Chat members | Server (`firebase-admin`); member `uid` may update only `lastReadAt`, `muted`, `pinned`, `favourite`, `archived` |
| `chats/{chatId}/ais/{aiId}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/messages/{id}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/messages/{id}/votes/{blockId_uid}` | CLIENT-READ / SERVER-ONLY | Chat members when vote is public; nobody otherwise | Server (`firebase-admin`) |
| `chats/{chatId}/runs/{runId}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/memories/{id}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/games/{id}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/games/{gameId}/secrets/{uid}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `chats/{chatId}/fights/{id}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/fights/{fid}/rounds/{n}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `chats/{chatId}/fights/{fid}/rounds/{n}/votes/{uid}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `chats/{chatId}/fights/{fid}/rounds/{n}/tally/{docId}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `chats/{chatId}/fight_scores/{aiId}` | CLIENT-READ | Chat members | Server (`firebase-admin`) |
| `arena_practice/{uid}/items/{id}` | CLIENT-READ | Owner (`uid`) | Server (`firebase-admin`) |
| `invites/{code}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `blocks/{uid}/items/{targetId}` | CLIENT-READ | Owner (`uid`) | Server (`firebase-admin`) |
| `bans/{chatId_uid}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `ais/{aiId}` | CLIENT-READ | AI owner (`ownerId`) | Server (`firebase-admin`) |
| `ai_public/{aiId}` | CLIENT-READ | Any signed-in user | Server (`firebase-admin`) |
| `ai_private/{aiId}` | CLIENT-READ | AI owner (`ownerId`) | Server (`firebase-admin`) |
| `provider_keys/{keyId}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `key_meta/{keyId}` | CLIENT-READ | Key owner (`ownerId`) | Server (`firebase-admin`) |
| `personalities/{id}` | CLIENT-READ | Owner (`ownerId`) | Server (`firebase-admin`) |
| `ai_usage/{aiId_yyyymmdd}` | CLIENT-READ | AI owner | Server (`firebase-admin`) |
| `chat_ai_state/{chatId_aiId}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `approvals/{uid}/items/{id}` | CLIENT-READ | Target user (`uid`) | Server (`firebase-admin`) |
| `notices/{uid}/items/{id}` | CLIENT-READ | Target user (`uid`) | Server (`firebase-admin`) |
| `hidden_texts/{id}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `projects/{id}` | CLIENT-READ | Project members (`memberUids`) | Server (`firebase-admin`) |
| `projects/{id}/tasks/{taskId}` | CLIENT-READ | Parent project `memberUids` | Server (`firebase-admin`) |
| `projects/{id}/notes/{noteId}` | CLIENT-READ | Parent project `memberUids` | Server (`firebase-admin`) |
| `projects/{id}/files/{fileId}` | CLIENT-READ | Parent project `memberUids` | Server (`firebase-admin`) |
| `reports/{id}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `listings/{id}` | CLIENT-READ | Any signed-in user | Server (`firebase-admin`) |
| `listing_private/{id}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `marketplace/{listingId}` | CLIENT-READ | Any signed-in user when `status == 'live'` | Server (`firebase-admin`) |
| `marketplace_private/{listingId}/versions/{n}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `devices/{uid}/items/{deviceId}` | CLIENT-READ | Owner (`uid`) | Server (`firebase-admin`) |
| `consents/{id}` | CLIENT-READ | Owner (`uid`) | Server (`firebase-admin`) |
| `rate_limits/{key}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `audit/{id}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `audit_log/{id}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `platform_usage/{yyyymmdd}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `tick_state/{job}` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |
| `system/flags` | SERVER-ONLY | Nobody | Server (`firebase-admin`) |

---

## Required Composite Indexes

Every paginated query appends `__name__` for deterministic Enterprise pagination (`PAGE_SIZE = 30`).

| # | Collection / Scope | Fields (in order) | Query Purpose |
| :- | :--- | :--- | :--- |
| 1 | `chats` | `memberUids` (ARRAY_CONTAINS), `lastMessageAt` (DESC), `__name__` (DESC) | User's inbox list sorted by recent activity |
| 2 | `chats` | `memberUids` (ARRAY_CONTAINS), `kind` (ASC), `lastMessageAt` (DESC) | Filtered chat tabs (`group`, `ai`, `dm`) |
| 3 | `chats/{chatId}/messages` | `deletedAt` (ASC), `createdAt` (DESC), `__name__` (DESC) | Active message pagination (`limit(30)`) excluding soft-deleted rows if filtered |
| 4 | `chats/{chatId}/messages` | `senderId` (ASC), `clientId` (ASC) | Idempotent duplicate-send lookup on retries |
| 5 | `chats/{chatId}/ais` | `status` (ASC), `ownerId` (ASC) | Active AIs in a chat and owner lookup |
| 6 | `chats/{chatId}/runs` | `status` (ASC), `startedAt` (DESC) | Live `'writing...'` indicators and stale-run cleanup (`AI_TIMEOUT_SECONDS`) |
| 7 | `chats/{chatId}/memories` | `aiId` (ASC), `deletedAt` (ASC), `updatedAt` (DESC) | Active memories for a specific AI in a chat |
| 8 | `ais` | `ownerId` (ASC), `status` (ASC), `createdAt` (DESC) | Owner's active AI roster (enforces `PLANS[plan].ais`) |
| 9 | `ai_public` | `ownerId` (ASC), `listed` (ASC) | Owner's published AI profiles |
| 10 | `key_meta` | `ownerId` (ASC), `addedAt` (DESC) | Owner's configured provider keys list |
| 11 | `personalities` | `ownerId` (ASC), `createdAt` (DESC) | Owner's custom personality list |
| 12 | `approvals/{uid}/items` | `status` (ASC), `createdAt` (DESC) | Pending approvals queue (`status == 'pending'`) |
| 13 | `approvals/{uid}/items` | `status` (ASC), `expiresAt` (ASC) | Tick expiry sweep (`APPROVAL_EXPIRY_HOURS = 24`) |
| 14 | `notices/{uid}/items` | `chatId` (ASC), `readAt` (ASC), `createdAt` (DESC) | Unread owner-only inline notices merged into a specific chat |
| 15 | `notices/{uid}/items` | `readAt` (ASC), `createdAt` (DESC) | Unread owner-only notices across all chats |
| 16 | `projects` | `memberUids` (ARRAY_CONTAINS), `updatedAt` (DESC), `__name__` (DESC) | User's Projects tab sorted by last update |
| 17 | `projects` | `memberUids` (ARRAY_CONTAINS), `chatId` (ASC), `updatedAt` (DESC) | Projects linked to a specific chat |
| 18 | `projects/{id}/tasks` | `done` (ASC), `due` (ASC) | Open vs completed tasks inside a project |
| 19 | `listings` | `tag` (ASC), `installs` (DESC) | Marketplace discovery filtered by tag and popularity |
| 20 | `listings` | `authorUid` (ASC), `version` (DESC) | Author's published listings |
| 21 | `consents` | `uid` (ASC), `type` (ASC), `grantedAt` (DESC) | User consent history and revocation checks |
| 22 | `users` | `status` (ASC), `deleteAt` (ASC) | Scheduled account deletion sweep (`DELETION_GRACE_DAYS = 14`) |
| 23 | `reports` | `status` (ASC), `createdAt` (ASC) | Moderation queue for open reports |
| 24 | `audit` | `uid` (ASC), `createdAt` (DESC) | Security audit lookups per user |
