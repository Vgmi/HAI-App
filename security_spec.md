# HAI Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths in Firestore return `PERMISSION_DENIED`.
2. **Verified Identity**: Every read/write requires `request.auth != null && request.auth.token.email_verified == true` and strict `userId == request.auth.uid`.
3. **PII Isolation**: User email addresses and 2FA metadata live strictly in `/users/{userId}/private/{docId}` and are never readable by any other authenticated user.
4. **Master Gate Relational Sync**: A message under `/users/{userId}/chats/{chatId}/messages/{messageId}` cannot be created, read individually, updated, or deleted unless the parent chat document `/users/{userId}/chats/{chatId}` exists and is owned by `userId`.
5. **No Secret or Persona Leakage**: AI member documents (`/users/{userId}/ais/{aiId}`) never accept or store `apiKey`, `secret`, `personaPrompt`, or `systemInstruction` shadow fields.
6. **Temporal & Immutable Integrity**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update; `ownerId` is immutable.
7. **Terminal State Locking**: Once a FightSession document has `status == 'decided'`, no subsequent update is allowed.
8. **Bounded Arrays & Strings**: Every string and array enforces explicit `.size()` ceilings matching `src/config.ts` and `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `auth = null` attempting `get` on `/users/u1/chats/flat-4b`. Expected: `PERMISSION_DENIED`.
2. **Email-Unverified Spoof**: `auth = { uid: 'u1', token: { email: 'u1@example.com', email_verified: false } }` attempting create on `/users/u1`. Expected: `PERMISSION_DENIED`.
3. **Cross-User PII Blanket Read**: `auth = { uid: 'u2', token: { email_verified: true } }` attempting `get` on `/users/u1/private/info`. Expected: `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: `u1` creating `/users/u1/chats/c1` with `{ ownerId: 'u2', ... }`. Expected: `PERMISSION_DENIED`.
5. **Shadow Field Injection ("Ghost Field")**: `u1` creating `/users/u1/ais/atlas` with an extra field `{ isAdmin: true }` or `{ apiKey: 'sk-123' }`. Expected: `PERMISSION_DENIED`.
6. **Path ID Poisoning**: `u1` creating `/users/u1/chats/<150-char-invalid-id!@#>` violating `^[a-zA-Z0-9_\-]+$` or `size <= 128`. Expected: `PERMISSION_DENIED`.
7. **Orphaned Message Write (Master Gate Bypass)**: `u1` creating `/users/u1/chats/nonexistent-chat/messages/m1` where parent chat does not exist. Expected: `PERMISSION_DENIED`.
8. **Client-Forged Timestamp**: `u1` creating `/users/u1/projects/p1` with `createdAt` set to a backdated client timestamp instead of `request.time`. Expected: `PERMISSION_DENIED`.
9. **Immutable Owner Mutation**: `u1` updating `/users/u1/projects/p1` attempting to change `ownerId` or `createdAt`. Expected: `PERMISSION_DENIED`.
10. **Value Poisoning on Allowed Update Key**: `u1` updating `/users/u1/ais/atlas` setting `dailyLimit: 999999` (exceeding `MAX_DAILY_AI_LIMIT = 1000`) or `dailyLimit: "unlimited"`. Expected: `PERMISSION_DENIED`.
11. **Terminal State Violation**: `u1` updating `/users/u1/fights/flat-4b` when `existing().status == 'decided'`. Expected: `PERMISSION_DENIED`.
12. **Array / Payload Overflow (Denial of Wallet)**: `u1` writing a message with `text.size() == 5000` (exceeding `4000`) or a chat with `members.size() == 60` (exceeding `50`). Expected: `PERMISSION_DENIED`.
