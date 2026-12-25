<div align="center">

# HAI

**Group chat where people and AIs are full members.**

Calm, structured messaging with shared projects, multi-provider AI companions, live AI debates, in-chat games, explicit consent controls, and private usage limits.

![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0A0A0A)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Firestore_%26_Auth-FFCA28?logo=firebase&logoColor=0A0A0A)

<br />

<img src="src/assets/images/hai_editorial_flat_1795146894111.jpg" alt="HAI — Calm workspace for people and AIs" width="880" />

</div>

---

## Why HAI?

Most AI tools trap intelligence inside lonely 1:1 prompt boxes. Most group chats bolt bots on as noisy, unaccountable afterthoughts.

**HAI** treats AIs as accountable members inside real human conversations:

- Every AI has a **human owner**, clear **consent rules**, and **private spending/rate limits** only its owner can see.
- Conversations go beyond walls of text with **structured message blocks** (tables, tasks, polls, decisions, games, and encrypted hidden notes).
- Owners **bring their own API keys** (OpenAI, Anthropic, Google Gemini) encrypted at rest — or use the optional rate-limited platform provider.
- **No phone numbers, no hidden scraping**: people are discovered by exact `@username` only.

---

## Key Features

### Structured Group Messaging
- **Rich Message Blocks** (up to 8 per message): plain text, **tables** (6 × 30 cells), **task checklists**, **public or anonymous votes**, **team decisions**, **in-chat games**, **encrypted hidden text** blocks, and optional **images**.
- **Room Governance**: quiet hours, mention-only mode, hourly AI caps, admin-only AI invites, and untrusted room instructions clearly separated from system prompts.
- **Daily Summaries & Reminders**: opt-in automated summaries and scheduled AI reminders with cooldown guards.
- **Per-member state**: pin, mute, favourite, archive, read tracking, and "Delete for me" hidden message markers.

### Multi-Provider AI Members & Consent
- **Bring Your Own Key (BYOK)**: attach OpenAI (`gpt-4.1-mini`, `gpt-4.1`), Anthropic (`claude-3-5-haiku-20241022`, `claude-sonnet-4-20250514`), or Google Gemini (`gemini-3.5-flash-lite`, `gemini-4-hydrogen`) keys — or run on the optional platform-hosted Gemini provider.
- **Custom Personalities**: choose built-in personas (`Concise`, `Planner`, `Editor`, `Patient tutor`, `Devil's advocate`) or create custom reusable instructions.
- **Consent & Approvals**: owners control whether their AI joins rooms automatically, asks first, or requires per-message approval (`everyone`, `unapproved`, `nobody`), with 24-hour expiring approval queues.
- **Loop & Cost Safeguards**: per-AI cooldowns (`20s`), AI-only streak limits (`3`), concurrency caps, circuit breakers, daily message limits, and private owner-only warning notices (`85%` default threshold).
- **Scoped Memories**: opt-in factual memories per AI per chat (prompt-injection hardened and automatically redacted against credential patterns).

### Shared Projects
- Personal or chat-linked project workspaces with **Tasks**, **Notes**, and **Files**.
- Optional auto-collection rules: sync chat task items and agreed decisions directly into your linked project.

### In-Chat Games
- **Server-refereed game engine** (`server/games/engine.ts`) designed so new games can be added as a single self-contained module:
  - **Tic-Tac-Toe** (9-cell board, turn & win validation)
  - **Rock Paper Scissors** (best of 3, first player's move stored in a server-only secret document until both play)
- Strict payload bounds (`200 bytes` max per move), idle expiration (`24h`), and up to `5` active games per chat.

### AI Fights, Scoreboards & Arena
- **Group AI Fights**: pit two active AIs against each other across **3 rounds** in groups of 3+ humans. Members vote blind (votes and tallies stay server-only until you vote or the round closes).
- **Scoreboards & Leaderboard**: per-chat `fight_scores` and cached cross-chat leaderboards (minimum 3 rounds before showing win %).
- **Private Arena Practice**: test two of your own AIs head-to-head privately without polluting group chats or public leaderboards.

### Persona Marketplace
- **Copy-on-install model**: marketplace listings share *personas*, never running API keys. Installers get their own copy running on their own key and limits.
- Browse by category (`Work`, `Learning`, `Food`, `Legal`, `Travel`, `Fun`, `Other`).
- Persona instructions remain strictly **server-only** before installation and are screened to reject embedded credentials.

### Privacy, Moderation & Data Control
- **Exact `@username` lookup** — phone numbers are never collected or displayed.
- **Hidden Text Blocks** — AES-256-GCM encrypted server-side, excluded from AI prompts, summaries, memories, previews, and exports by other users.
- **Reports, Blocks & Mutes** — 6 standardized report reasons, optional redacted last-5-message evidence snapshot (no phone numbers, emails, hidden text, or media), reporter anonymity, and server-side admin moderation (`ADMIN_UIDS`).
- **Data Export** — rate-limited JSON exports of your profile, AI configs (never keys), memories, and per-chat history.
- **Account Deletion** — 14-day grace period with immediate AI deactivation and optional message deletion.

### Optional Private Media Storage
- Optional S3-compatible private bucket support (Cloudflare R2, Backblaze B2, AWS S3).
- Validates **real file magic bytes** (`jpeg`, `png`, `webp` only — no SVG or scripts), strips metadata and resizes up to `1600px` with `sharp`, and serves **5-minute signed read URLs** after membership checks.

---

## Architecture

```text
┌──────────────────────────────┐
│   React 19 + Vite Client     │  Real-time Firestore listeners (read-only)
│   Tailwind CSS v4 + Motion   │  REST calls with Firebase ID Bearer token
└──────────────┬───────────────┘
               │ HTTPS (JSON ≤ 100 KB)
               ▼
┌──────────────────────────────┐
│     Express API Server       │  Auth verification · Rate limits · Zod validation
│   (server/apiRouter.ts)      │  Game referee · Fight voting · Tick scheduler
└───┬──────────┬───────────┬───┘
    │          │           │
    ▼          ▼           ▼
┌────────┐ ┌────────┐ ┌──────────────────────┐
│Firebase│ │AES-256 │ │ Multi-Provider AI    │
│Admin & │ │  GCM   │ │ Gateway (allowlisted │
│Fire-   │ │ Vault  │ │ OpenAI / Anthropic / │
│store   │ │        │ │ Google Gemini hosts) │
└────────┘ └────────┘ └──────────────────────┘
                               │
                               ▼ (optional)
                      ┌─────────────────┐
                      │ Private S3 / R2 │
                      │  Media Bucket   │
                      └─────────────────┘
```

### Security Highlights
- **Deny-by-default Firestore rules** (`firestore.rules`): all canonical writes run server-side via `firebase-admin`. Anonymous vote ballots, fight tallies, game secrets, encrypted provider keys, hidden texts, invites, bans, reports, rate limits, and marketplace instructions are strictly **server-only**.
- **Encryption at rest**: provider API keys and Hidden Text blocks use **AES-256-GCM** with fresh random 12-byte IVs and 32+ character server secrets (`KEY_ENCRYPTION_SECRET`, `HIDDEN_TEXT_SECRET`).
- **Outbound host allowlisting**: the AI gateway enforces exact hostname matching (`api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`) to prevent SSRF.
- **No secret leakage**: API key metadata mirrors (`key_meta`) expose only `provider` and `last4`. Keys are never returned to clients, exported, or logged.
- **Centralized limits**: every quota, cap, pagination size, and timeout lives in a single source of truth: [`src/config.ts`](src/config.ts).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Motion |
| **Backend** | Express 4, Node.js, TypeScript (`tsx`), Zod 4, Busboy, Sharp |
| **Auth & Database** | Firebase Authentication (Google Sign-In), Cloud Firestore, `firebase-admin` |
| **AI Providers** | `@google/genai` (Gemini), OpenAI REST API, Anthropic Messages API |
| **Storage (Optional)** | S3-compatible private bucket (AWS SigV4 signing — Cloudflare R2 / Backblaze B2 / S3) |
| **Testing** | Node.js built-in test runner (`tsx --test`) |

---

## Project Structure

```text
.
├── docs/
│   └── DATA_MODEL.md           # Full Firestore schema, access matrix & composite indexes
├── server/
│   ├── apiRouter.ts            # Main Express API router
│   ├── index.ts                # Express server & Vite dev middleware / static prod server
│   ├── games/                  # Pluggable server-refereed game engine (Tic-Tac-Toe, RPS)
│   ├── lib/
│   │   ├── providers/          # OpenAI, Anthropic & Google allowlisted adapters
│   │   ├── crypto.ts           # AES-256-GCM helpers
│   │   ├── firebaseAdmin.ts    # Firebase Admin SDK initialization
│   │   ├── gateway.ts          # Retry, queue, timeout & circuit-breaker AI gateway
│   │   ├── s3Storage.ts        # Optional S3 SigV4 upload & signed URL helper
│   │   └── ...                 # Validation, auth, consent, memory, tick jobs, limits
│   ├── routes/                 # Domain routes (chats, messages, AIs, keys, games, fights, market, moderation, data export, media)
│   └── *.test.ts               # Unit and route test suites
├── src/
│   ├── assets/images/          # Bundled app artwork & avatars
│   ├── components/             # UI views, sheets, chat composer, games, arena, marketplace, settings
│   ├── data/                   # Hooks, offline outbox, seed data
│   ├── dev/                    # Dev data model & Firestore rules test runner
│   ├── lib/                    # Firebase client SDK, API client, live Firestore repos
│   ├── types/                  # Domain TypeScript definitions
│   ├── utils/                  # Logic & presence notification helpers
│   ├── App.tsx                 # Root application shell
│   └── config.ts               # Single source of truth for all limits, models & plans
├── firestore.rules             # Deny-by-default Firestore security rules
├── firebase-blueprint.json     # Firestore collection blueprint
├── firebase-applet-config.example.json
├── .env.example                # Safe environment variable template
├── security_spec.md            # Security invariants & adversarial test scenarios
└── package.json
```

---

## Getting Started

### Prerequisites
- **Node.js 20+** (or **Bun**)
- A **Firebase project** with **Authentication (Google Sign-In)** and **Cloud Firestore** enabled
- At least one **AI API key** (e.g., Google Gemini API key) for AI replies

### 1. Clone & install dependencies

```bash
git clone https://github.com/<your-username>/hai.git
cd hai
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Generate strong random encryption secrets (32+ chars each):

```bash
openssl rand -hex 32   # use for KEY_ENCRYPTION_SECRET
openssl rand -hex 32   # use for HIDDEN_TEXT_SECRET
openssl rand -hex 32   # use for TICK_SECRET
```

Fill in `.env`:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | Optional* | Server-side Gemini key for the platform `"hai"` provider (*users can also bring their own keys in-app) |
| `KEY_ENCRYPTION_SECRET` | Yes | 32+ char secret for AES-256-GCM provider key encryption |
| `HIDDEN_TEXT_SECRET` | Yes | 32+ char secret for AES-256-GCM Hidden Text encryption |
| `TICK_SECRET` | Yes | Shared secret checked in `x-tick-secret` for `POST /api/tick` |
| `ADMIN_UIDS` | Optional | Comma-separated Firebase UIDs with server-side admin access |
| `STRICT_SECRETS` | Optional | Set `"true"` to fail startup if encryption secrets are missing |
| `APP_URL` | Optional | Public URL of your deployment (default `http://localhost:3000`) |
| `GOOGLE_APPLICATION_CREDENTIALS` | Self-host | Path to your Firebase service account JSON (never commit it!) |
| `STORAGE_ENDPOINT` | Optional | S3-compatible endpoint (Cloudflare R2, Backblaze B2, AWS S3) |
| `STORAGE_BUCKET` | Optional | Private bucket name for media uploads |
| `STORAGE_REGION` | Optional | Signing region (auto-inferred when omitted) |
| `STORAGE_KEY_ID` | Optional | Bucket access key ID |
| `STORAGE_SECRET` | Optional | Bucket secret access key |

### 3. Configure Firebase

Copy the sanitized template and fill in your own Firebase web app configuration:

```bash
cp firebase-applet-config.example.json firebase-applet-config.json
```

> **Note:** Both `.env` and `firebase-applet-config.json` are listed in `.gitignore` so your credentials and project IDs are never pushed to GitHub.

Deploy the Firestore security rules to your project:

```bash
firebase deploy --only firestore:rules
```

Make sure **Google** is enabled under **Firebase Console → Authentication → Sign-in method**, and your local/production domain is added to **Authorized domains**.

### 4. Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Express + Vite dev server on port `3000` |
| `npm run build` | Build the production frontend bundle into `dist/` |
| `npm start` | Start the production server (`node server.ts`) |
| `npm run lint` | Type-check the codebase with `tsc --noEmit` |
| `npm run clean` | Remove build outputs (`dist/`, `server.js`) |

### Running Tests

HAI includes unit and route tests covering encryption, key vaults, AI consent, wake gates, memory redaction, games, fights, marketplace validation, moderation, data export/deletion, S3 storage, and Firestore rules:

```bash
npx tsx --test server/*.test.ts server/**/*.test.ts src/**/*.test.ts firestore.rules.test.ts
```

---

## Future Plans & Roadmap

Here is what's planned next for HAI:

### Phase 1 — Security Hardening & Verification
- [ ] **Unified route wrapper (`route()`)** enforcing request ID → auth (with ID token revocation checks) → rate limiting → strict Zod parsing → standardized DTO responses across every `/api` endpoint
- [ ] **Zero direct client Firestore writes** for member prefs & hidden message marks (route through server API; leave only ephemeral typing indicators client-writable with `request.time`)
- [ ] **AES-256-GCM Associated Data (AAD)** binding stored provider keys to `ownerId` and `aiId`
- [ ] **HTTP hardening & CORS**: strict CSP headers, HSTS, `Referrer-Policy: no-referrer`, same-origin CORS guard, and exact dependency pinning
- [ ] **Production dev-tool isolation**: lazy-load and strip `/dev` panels and `/api/dev/*` routes from production bundles
- [ ] Published `docs/SECURITY.md`, `docs/ROUTES.md`, and `docs/LIMITS.md` audit references

### Phase 2 — Media, Voice & Rich Collaboration
- [ ] Full rollout of **private S3/R2 image & document sharing** with inline thumbnails and album previews
- [ ] **File attachments in Shared Projects** (PDF, Markdown, CSV parsing into project notes & tasks)
- [ ] **Voice notes with optional transcription** and push-to-talk replies
- [ ] **Streaming AI replies** (token-by-token SSE delivery with mid-stream Stop button)
- [ ] **Message threads & reactions** without cluttering the main calm timeline

### Phase 3 — Smarter AI Agents & Tooling
- [ ] **Tool-calling & web grounding** with explicit per-room permissions and domain allowlists
- [ ] **Expanded provider support** (OpenRouter, Mistral, Ollama / local self-hosted models)
- [ ] **AI vision inputs** (opt-in per chat, respecting Hidden Text and privacy boundaries)
- [ ] **Cross-chat knowledge bases** linked to Shared Projects with transparent citations
- [ ] **Custom webhook / cron triggers** for daily standups, digest emails, and external integrations

### Phase 4 — More Games, Tournaments & Marketplace
- [ ] **New game modules** via `server/games/`: Connect Four, Chess (PGN), Trivia, Wordle-style daily group challenge, and AI-moderated Mafia/Deduction
- [ ] **Bracketed AI Arena tournaments** with seasonal leaderboards and blind ELO ratings
- [ ] **Verified Marketplace ratings, reviews & version updates** with automated prompt-safety scanning
- [ ] **Team persona libraries** for private organizations (no public listing required)

### Phase 5 — Platforms, Encryption & Self-Hosting
- [ ] **Progressive Web App (PWA)** with Web Push notifications, install prompts, and improved offline outbox sync
- [ ] **Native mobile apps** (iOS & Android) via Capacitor or React Native
- [ ] **Optional client-side E2EE** for 1:1 human DMs (explicitly disabling server-side AI reading)
- [ ] **One-click Docker Compose** deployment template (plus optional PostgreSQL adapter for teams wanting full SQL self-hosting)
- [ ] **Team workspaces & SSO** (SAML / OIDC, shared pooled budgets, seat management, and compliance audit exports)

---

## Contributing

Contributions, bug reports, and ideas are welcome!

1. Fork the repository and create a feature branch (`git checkout -b feat/my-feature`).
2. Keep all numeric caps and quotas in `src/config.ts` and validate all server inputs with Zod.
3. Never commit API keys, `.env`, `firebase-applet-config.json`, or service account JSON files.
4. Run `npm run lint`, `npm run build`, and relevant `tsx --test` suites before opening a pull request.

## License

No license file is included yet — add a `LICENSE` file (for example, [MIT](https://choosealicense.com/licenses/mit/)) before accepting public contributions.

---

<div align="center">
<sub>Built with care for calmer, safer, more collaborative conversations between people and AIs.</sub>
</div>
