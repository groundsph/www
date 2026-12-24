# Grounds

Community-driven platform for discovering, reviewing, and supporting cafes across the Philippines. Includes map-based exploration, profiles, submissions, events, subscriptions, and blog workflows built on Next.js and PostgreSQL.

## Key Features

- Cafe discovery with map search, filters, and reviews
- Community submissions for cafes and events
- User profiles, collections, and supporter badges
- Owner claims and subscription management
- Blog editor with AI-assisted excerpting and moderation checks
- Admin/Moderator tools for content and community management

## Tech Stack

- **Framework**: Next.js 16 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4
- **Database**: PostgreSQL
- **ORM**: Drizzle ORM
- **Auth**: Better Auth (email/password, Google, Discord, passkey)
- **Maps**: Leaflet + React Leaflet
- **Email**: Resend + React Email
- **Storage**: Cloudflare R2 (S3-compatible)
- **AI**: OpenAI-compatible API
- **Package Manager**: Bun

## Getting Started

### Prerequisites

- [Bun](https://bun.sh)
- PostgreSQL 15+
- Node.js 20+ (required by Next.js tooling)

### Quick Start

```bash
# 1. Clone and install
git clone https://github.com/AdrianBonpin/grounds-website.git
cd grounds-website
bun install

# 2. Configure environment
cp .env.example .env.local
# Edit .env.local with your values (see Environment Variables below)

# 3. Push database schema
bun db-push

# 4. Start the dev server
bun dev
```

The app runs at `https://localhost:3000`. The dev server uses HTTPS via `next dev --experimental-https` — accept the self-signed certificate warning in your browser.

### First-Time Setup Checklist

- [ ] `.env.local` has all **Required** variables filled in
- [ ] PostgreSQL is running and `DATABASE_URL` is correct
- [ ] `bun db-push` completed without errors
- [ ] Dev server starts and you can load the homepage
- [ ] You can sign up / log in via Google or Discord OAuth

If any step fails, check [Troubleshooting](#troubleshooting) below.

## Project Structure

```
grounds-website/
├── api/                        Bun + Elysia API service (see API section)
├── app/                        Next.js App Router — pages, layouts, routes
│   ├── api/                    API routes and server-only logic
│   │   ├── actions/            Server actions (cafe, blog, auth, etc.)
│   │   ├── auth/               Better Auth catch-all route
│   │   ├── chat/               AI chat endpoint
│   │   ├── cron/               Scheduled job endpoints
│   │   └── storage/            File upload endpoints
│   ├── cafes/                  Cafe detail pages
│   ├── blog/                   Blog listing and detail pages
│   ├── community/              Community pages
│   ├── manage/                 Admin/Moderator dashboard
│   ├── map/                    Map exploration page
│   ├── owner/                  Cafe owner dashboard
│   ├── profile/                User profile pages
│   ├── submit/                 Cafe submission flow
│   └── writer/                 Blog writer/editor
├── components/                 React components, organized by domain
│   ├── admin/                  Admin-specific UI
│   ├── auth/                   Login, signup, auth guards
│   ├── blog/                   Blog rendering and editor components
│   ├── cafe/                   Cafe cards, details, filters
│   ├── cafe-editor/            Cafe profile editing UI
│   ├── chat/                   AI chat widget
│   ├── collections/            User collections
│   ├── events/                 Event components
│   ├── landing/                Landing/homepage sections
│   ├── layout/                 Navbar, footer, sidebar, shell
│   ├── manage/                 Admin dashboard components
│   ├── map/                    Map markers, popups, controls
│   ├── modal/                  Reusable modal/dialog system
│   ├── owner/                  Owner dashboard components
│   ├── profile/                User profile components
│   ├── reviews/                Review forms and display
│   ├── search/                 Search UI and logic
│   ├── submit/                 Submission form components
│   └── ui/                     Generic UI primitives (buttons, inputs, etc.)
├── db/                         Drizzle ORM
│   └── schema/                 Database table schemas
├── drizzle/
│   └── migrations/             Generated SQL migrations
├── emails/                     React Email templates
├── hooks/                      Custom React hooks
├── lib/                        Config and setup (auth, db client, etc.)
├── public/                     Static assets
├── scripts/                    CLI scripts (e.g., LLM model listing)
├── utils/                      Shared utilities
│   ├── ai/                     AI/LLM helpers
│   ├── blog/                   Blog-related utilities
│   ├── data/                   Data fetching and transformation
│   ├── map/                    Map/geo utilities
│   ├── storage/                R2 upload helpers
│   ├── types/                  Shared TypeScript types
│   └── validation/             Zod schemas and validators
├── assets/                     Logos, stamps, design assets
├── docs/                       Project documentation
├── AGENTS.md                   Guide for coding agents
└── README.md                   You are here
```

### Key Conventions

- **Server actions** live in `app/api/actions/` — not in components or pages.
- **Reusable components** go in `components/<domain>/` — never inside `app/`.
- **Shared types** go in `utils/types/`.
- **Custom hooks** go in `hooks/`.
- **Client components** must have `"use client"` at the top.
- **Server actions** must have `"use server"` at the top.

See [AGENTS.md](AGENTS.md) for the full coding style guide.

## Architecture Overview

### Request Flow

```
Browser → Next.js App Router (page/route)
  → Server Component (default) or Client Component ("use client")
    → Server Action ("use server") for mutations
      → Drizzle ORM → PostgreSQL
      → RevalidatePath() → fresh data on next render
```

### Auth Flow

Better Auth handles authentication with Drizzle-backed sessions in Postgres.

- Routes mounted at `app/api/auth/[...all]/route.ts`
- Supports email/password, Google OAuth, Discord OAuth, and passkeys
- Use `getCurrentUser()` from `@/lib/auth` in server actions to check auth

### File Upload Flow

```
Client (react-dropzone) → presigned URL request
  → API route generates R2 presigned URL
    → Client uploads directly to Cloudflare R2
      → Public URL via R2_PUBLIC_URL CDN
```

Uploads are organized by domain prefix: `cafes/`, `reviews/`, `avatars/`, `events/`, `blogs/`.

### AI Features

AI features use an OpenAI-compatible API and are optional. Set `OPENAI_COMPATIBLE_BASE_URL` and `OPENAI_COMPATIBLE_API_KEY` to enable:

- Blog excerpt generation
- Blog content moderation checks
- AI chat assistant for cafe discovery

Disable the chat widget with `CHAT_ENABLED=false` or via `/manage/system/settings`.

## API

The **API** is the standalone Bun + Elysia service in [`api/`](api/) that owns the product
capabilities and serves the web frontend and iOS app at `https://api.grounds.ph`. The Next.js
**System** at the repository root is frozen and retired once the API carries its traffic; the two
duplicate business logic rather than sharing it (see
[ADR 0004](docs/adr/0004-the-api-duplicates-the-systems-business-logic.md) and
[GLOSSARY.md](GLOSSARY.md)).

- Every endpoint is served under `/v1`; changes are additive within a major version. The contract is
the committed OpenAPI 3.1 document at [`api/openapi.json`](api/openapi.json), also served
admin-only at `GET /v1/platform/openapi.json`.
- The human-readable changelog is [`docs/api-changelog.md`](docs/api-changelog.md). Deprecations are
announced with `Deprecation: true` and `Sunset` response headers, and the machine-readable list is
published at `GET /v1/platform/deprecations`; see
[`docs/api-deprecations.md`](docs/api-deprecations.md). The minimum deprecation window is twelve
months plus one app-release cycle.
- Deployment uses two Dokploy applications from this repository: `groundsph-web` (Next.js,
Railpack, port 3000, `grounds.ph`) and `groundsph-api` (Dockerfile `api/Dockerfile` with the
repository-root build context, port 3001, `api.grounds.ph`). See
[`docs/deployments/2026-12-18-api-deployment.md`](docs/deployments/2026-12-18-api-deployment.md).

### Running the API locally

The API has its own `api/package.json` and `api/bun.lock` (it is intentionally outside root
workspaces).

```bash
# 1. Install API dependencies
cd api
bun install --frozen-lockfile

# 2. Load the shared environment from the repository root
set -a
source ../.env.local
set +a

# 3. Start the API with file watching (or: bun run start)
bun run dev
```

The service listens on `PORT` (default `3001`). Liveness is `GET /healthz` (touches no database);
readiness is `GET /readyz` (`SELECT 1` with a 2s timeout). Migrations are not run at container
start: `bun run migrate` applies the repository-root `drizzle/migrations` history under a
PostgreSQL advisory lock and is configured as the Dokploy `drizzle-migrations` scheduled job in
production.

### API environment variables

The complete, authoritative list with local defaults is in [`.env.example`](.env.example). The API
reads:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (shared with the System) |
| `BETTER_AUTH_URL` | Yes | Better Auth origin; must match the API's public origin |
| `BETTER_AUTH_SECRET` | Yes | Session/token signing secret; identical for the System and API |
| `PORT` | No | Listen port (default `3001`) |
| `CORS_ALLOWED_ORIGINS` | No | Comma-separated allowed browser origins; defaults to `https://grounds.ph`, `https://www.grounds.ph`, `https://api.grounds.ph` |
| `MIGRATIONS_DIR` | No | Migration folder for `bun run migrate`; defaults to repository-root `drizzle/migrations` |
| `RESEND_API_KEY` | Production | Transactional email (shared) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` | Production | Cloudflare R2 storage (shared) |
| `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY`, `OPENAI_COMPATIBLE_MODEL`, `OPENAI_COMPATIBLE_EXCERPT_MODEL`, `OPENAI_COMPATIBLE_OCR_MODEL`, `BLOG_CHECK_MODEL` | No | OpenAI-compatible AI features; leave empty to disable |
| `AI_CHAT_LIMIT`, `AI_CHAT_WINDOW_DAYS`, `AI_STREAM_KEEPALIVE_MS` | No | AI chat usage quota and stream keepalive (defaults: 30 messages per 7 days, 5000 ms) |
| `AI_TOOL_LOOP_ENABLED` | No | Server chat grounded tool loop feature flag; set to `false` to restore the legacy single-completion path |
| `DISCORD_WEBHOOK_URL` | No | Staff notifications |
| `BMC_WEBHOOK_SIGNING_SECRET` | For Buy Me a Coffee webhook | Verifies inbound Buy Me a Coffee webhook signatures (`x-signature-sha256` HMAC-SHA256 over the raw body). API-only; the System hosts no webhook route |
| `APP_STORE_ROOT_CA_PEM` | No | Overrides the embedded Apple Root CA - G3 for App Store Server Notifications V2 verification |
| `CHAT_ENABLED`, `DISCOUNTS_ENABLED` | No | `true`/`false`/`1`/`0` overrides for the chat and discount feature flags |
| `API_VERSION`, `API_MIN_CLIENT_VERSION` (aliases `MIN_CLIENT_VERSION`, `MIN_APP_VERSION`), `API_LATEST_CLIENT_VERSION` (aliases `LATEST_CLIENT_VERSION`, `LATEST_APP_VERSION`), `API_MAINTENANCE` (aliases `MAINTENANCE_MODE`, `MAINTENANCE`), `MAINTENANCE_MESSAGE`, `APP_STORE_URL` (alias `STORE_URL`), `API_TIMEZONE` (alias `TIMEZONE`), `API_BASE_URL` (alias `API_BASE`), `CDN_BASE_URL` (aliases `CDN_BASE`, `R2_PUBLIC_URL`), `API_HEARTBEAT_SECONDS` (alias `HEARTBEAT_SECONDS`), `MAX_UPLOAD_BYTES`, `DEFAULT_PAGE_SIZE`, `PRESENCE_SAMPLES_PER_DAY`, `CLIENT_ERROR_RATE_LIMIT_MAX`, `CLIENT_ERROR_RATE_LIMIT_WINDOW_SECONDS` | No | Platform metadata, client version gate and limits reported by `/v1/platform/meta` and the platform status/error endpoints |

### API tests

```bash
cd api
set -a
source ../.env.local
set +a
bun run typecheck
bun run test          # bun test --isolate against the real PostgreSQL database
bun run openapi:check # fails if api/openapi.json differs from the generated document
```

- Tests run against a real database, not mocks; database-backed tests skip cleanly when no database
  is reachable. Each file runs isolated (`bun test --isolate`) because module mocks and timer stubs
  are process-wide.
- The root `bun run test` excludes `api/**`; run the root suite and the API suite separately.
- `bun run openapi:generate` rewrites `api/openapi.json` after a route or schema change; commit the
  result. `bun run openapi:diff <before.json> <after.json>` checks for breaking contract changes.
- CI (`.github/workflows/api-tests.yml`) runs typecheck, the API suite, `openapi:check`, and the
  OpenAPI spec diff on pull requests and pushes to `prod`.

## Development Workflow

### Branch Strategy

```
dev (active development)
  └── feature/<name> (feature branches, optional)
prod (production, deployed)
```

- All work happens on `dev`.
- Use feature branches for larger changes (`feature/ai-chat-rate-limit`).
- Merge `dev` → `prod` for releases using `bun merge`.

### Commit Conventions

This project uses [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <description>

Examples:
  feat: add cafe bookmarking
  feat(community-blog): remove model selector
  fix: resolve build errors
  chore: delete deprecated cron routes
  docs: clarify mall cafe guidelines
  style: fix lint errors
```

**Types**: `feat`, `fix`, `chore`, `docs`, `style`, `refactor`, `test`

**Scopes** (optional): `cafe`, `blog`, `community-blog`, `auth`, `map`, `owner`, `manage`, `nav`, `ai`, etc. Use the domain or feature area.

### Merging to Production

```bash
bun merge
```

This runs: `git checkout prod && git merge dev && git push origin prod && git checkout dev`.

## Environment Variables

Environment values live in `.env.local`. The example template is [`.env.example`](.env.example)
lists every variable the System and API read, including the API-only settings documented in the
[API](#api) section above.

### Required

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `BETTER_AUTH_URL` | Better Auth base URL (match app URL) |
| `BETTER_AUTH_SECRET` | Better Auth secret for signing tokens |
| `NEXT_PUBLIC_SITE_URL` | Public base URL used in metadata/emails |
| `NEXT_PUBLIC_APP_URL` | Auth base URL used by Better Auth client |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `DISCORD_CLIENT_ID` | Discord OAuth client ID |
| `DISCORD_CLIENT_SECRET` | Discord OAuth client secret |
| `RESEND_API_KEY` | Resend API key for transactional email |
| `R2_ACCOUNT_ID` | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 access key ID |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 secret key |
| `R2_BUCKET_NAME` | R2 bucket name |
| `R2_PUBLIC_URL` | Public CDN base URL for uploaded assets |

### Required for production/admin

| Variable | Description |
| --- | --- |
| `ADMIN_USER_IDS` | Comma-separated Better Auth user IDs for admins |
| `CRON_SECRET` | Shared secret for cron endpoints |

### Optional

| Variable | Description |
| --- | --- |
| `OPENAI_COMPATIBLE_BASE_URL` | OpenAI-compatible API base URL |
| `OPENAI_COMPATIBLE_API_KEY` | OpenAI-compatible API key |
| `OPENAI_COMPATIBLE_EXCERPT_MODEL` | Model used for blog excerpts |
| `OPENAI_COMPATIBLE_MODEL` | Model used for AI chat (default: gpt-4o-mini) |
| `BLOG_CHECK_MODEL` | Model used for blog moderation checks |
| `OPENAI_COMPATIBLE_OCR_MODEL` | Model used for menu-scan OCR (default: gpt-4o) |
| `AI_CHAT_LIMIT`, `AI_CHAT_WINDOW_DAYS`, `AI_STREAM_KEEPALIVE_MS` | AI chat usage quota and stream keepalive (API) |
| `CHAT_ENABLED` | Set to "false" to disable AI chat |
| `DISCOUNTS_ENABLED` | Set to "false" to disable discount campaigns |
| `DISCORD_WEBHOOK_URL` | Discord webhook for notifications |
| `HIDDEN_GEM_VISITOR_THRESHOLD` | Threshold for hidden gem evaluation |
| `APPLE_APP_ID` / `APPLE_TEAM_ID` + `APPLE_BUNDLE_ID` | iOS associated domain app ID (defaults: `TEAMID.com.groundsph.app`) |
| `GOOGLE_SITE_VERIFICATION`, `YANDEX_SITE_VERIFICATION`, `YAHOO_SITE_VERIFICATION` | Search-engine verification meta tokens |
| API service variables (`PORT`, `CORS_ALLOWED_ORIGINS`, `MIGRATIONS_DIR`, `APP_STORE_ROOT_CA_PEM`, platform metadata/limits) | See [API environment variables](#api-environment-variables) |

## Scripts

| Command | Description |
| --- | --- |
| `bun dev` | Start dev server (HTTPS) |
| `bun build` | Production build |
| `bun start` | Start production server |
| `bun lint` | Run ESLint |
| `bun test` | Run tests (Bun test runner) |
| `bun db-push` | Push schema changes to database |
| `bun db-migrate` | Run database migrations |
| `bun db-studio` | Open Drizzle Studio |
| `bun merge` | Merge `dev` branch into `prod` |
| `bun run llm:models` | List available AI models |
| `bun generate:icons` | Regenerate all PWA icons from source |
| `./scripts/generate-icons.sh` | Regenerate all PWA icons from source |

### PWA Icons

The site supports "Add to Home Screen" on iOS and Android. Icons and metadata are configured in two places:

- `app/manifest.ts` — Android web app manifest (name, icons, theme, display mode)
- `app/layout.tsx` — iOS meta tags via Next.js metadata API (`appleWebApp`, `icons.apple`)

#### Source icon

The single source of truth is `public/icon.png` (2048x2048 PNG, no transparency). All other icon files are generated from this.

#### Regenerating icons

After replacing `public/icon.png` with a new design, run:

```bash
bun generate:icons
```

This generates all required sizes using macOS `sips`:

- **Apple**: 57, 60, 72, 76, 114, 120, 144, 152, 180
- **Android**: 36, 48, 72, 96, 144, 192
- **Favicon**: 16, 32, 96
- **MS**: 70, 144, 150, 310

#### Icon design tips

- **iOS**: The icon is a flat PNG. Design the final look into the image — there's no layering or glass effect for web app icons.
- **Android (maskable)**: Keep critical elements (logo, text) inside the center ~80% of the canvas. The outer 20% may be clipped by device-specific masks (circle, squircle, rounded square). The 192x192 icon has `purpose: "maskable"` in the manifest.
- **Start at 1024x1024 minimum** (2048x2048 preferred). Use a solid background — no transparency.

## Testing and Linting

```bash
bun test              # Run all tests
bun test <file-path>  # Run a single test file
bun lint              # Run ESLint
```

Tests live in `__tests__/` directories next to their source files.

## Database

- Schema lives in `db/schema/`.
- Migrations in `drizzle/migrations/`.
- Use `bun db-push` for schema sync in development.
- Use `bun db-migrate` for production migrations.
- Open `bun db-studio` to browse data with Drizzle Studio.

## Webhooks and Cron Jobs

### Buy Me a Coffee webhook

- Endpoint: `POST https://api.grounds.ph/v1/inbound/webhooks/buymeacoffee` (API only; the System hosts no webhook route)
- Required: `BMC_WEBHOOK_SIGNING_SECRET` (API-only; verifies the `x-signature-sha256` HMAC-SHA256 signature over the raw request body)

### Cron endpoints (protected by `CRON_SECRET`)

- `GET /api/cron/check-subscriptions`
- `GET /api/cron/hidden-gems`

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://localhost:3000/api/cron/hidden-gems
```

## Deployment

- Ensure all required environment variables are set in the hosting provider.
- Use `bun build` followed by `bun start` for production.
- Set `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_APP_URL` to the production domain.
- Protect cron endpoints with a strong `CRON_SECRET` and call them from your scheduler.

## Versioning

This project uses a custom versioning scheme: `YEAR.FEATURE_NUM.FIXES` (e.g., `2026.13.0`).

## License

This project is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).

In short: you are free to use, modify, and share this software, but any modified version you run as a network service (e.g., a web application) must be made available under the same license. See the [LICENSE](LICENSE) file for the full terms.

## Troubleshooting

### Database connection issues

Check `DATABASE_URL` and ensure PostgreSQL is running:

```bash
psql "postgresql://user:password@localhost:5432/grounds"
```

### AI model list fails

Ensure `OPENAI_COMPATIBLE_BASE_URL` and `OPENAI_COMPATIBLE_API_KEY` are set:

```bash
bun run llm:models
```

### Cron endpoints return 401

Verify the `Authorization` header matches `CRON_SECRET`.

### HTTPS certificate warnings

The dev server uses self-signed certificates. Accept the browser warning or add the cert to your system trust store. Certificates live in `certificates/`.
