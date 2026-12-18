# GroundsPH API — Platform

**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67   **Branch:** feat/api   **Date:** 2026-12-11

Companion specs: [identity migration](2026-12-11-identity-migration.md) ·
[public + signed-in surface](2026-12-11-api-public-surface.md) ·
[owner, admin + moderation surface](2026-12-11-api-owner-admin-surface.md) ·
[iOS capabilities](2026-12-11-api-ios-capabilities.md)

## Problem Statement

GroundsPH's entire backend is Next.js server actions — 386 callable functions across 49 action files,
11 route handlers and 3 more `"use server"` modules. A server action is not an API: the client posts
to the current RSC URL with a build-generated `Next-Action` header and a React-specific body, the
identifier changes on every deploy, and authentication is a browser cookie. Nothing in that surface can
be called by a native iOS app, and nothing in it can be called by a second web frontend.

There is no backend the product can build clients against. Until there is one, the iOS app cannot
start and a replacement frontend cannot start.

## Solution

A standalone API at `api.grounds.ph` that owns every capability the product offers, reachable by any
client over HTTP with a documented contract. It is built now, while nothing depends on it, so that it
is complete and verified before the first client needs it.

This spec covers the platform: the runtime, identity, request and response contract, pagination,
versioning, documentation, rate limiting, the shared data invariants, storage, deployment and the
verification harness. The three companion specs enumerate the endpoints.

## User Stories

1. As a future web frontend, I want one documented HTTP surface for every capability, so that I can be
   written without reading the System's source.
2. As a future iOS app, I want an authentication flow that does not depend on a browser cookie jar, so
   that I can sign in, stay signed in and sign out.
3. As a future iOS app, I want every error to carry a machine-readable code, so that I can branch on it
   instead of matching human text.
4. As any client, I want list endpoints to page with a stable cursor, so that an item inserted while I
   scroll does not make me see a row twice or miss one.
5. As any client, I want every mutating request to be safe to retry, so that a dropped connection on
   Philippine mobile data does not create a duplicate record.
6. As any client, I want to know which version of the API I am talking to and whether my build is still
   supported, so that I can tell a user to update instead of failing silently.
7. As any client, I want read responses I can cache and revalidate, so that a phone on a slow
   connection does not refetch unchanged data.
8. As an operator, I want the API to reject unauthenticated and unauthorised requests by default, so
   that a new endpoint cannot ship unprotected by omission.
9. As an operator, I want rate limits that mean something across every process, so that a limit is not
   trivially bypassed by which application served the request.
10. As an operator, I want the API to degrade rather than fail when a third-party service is down, so
    that an R2 or Resend outage does not take the product down with it.
11. As an operator, I want every database migration rehearsed against a restored copy of production and
    gated on the test suite, so that a schema change cannot corrupt live data.
12. As an operator, I want two applications writing one database to agree on every invariant that
    matters, so that the website and the API cannot produce contradictory data.
13. As a developer, I want the OpenAPI document to be the contract, so that a client can be generated
    from it and a breaking change fails the build.
14. As a developer, I want a test suite that runs against a real database, so that a passing suite means
    the API works rather than that its mocks agree.
15. As a developer, I want a harness that compares the API's behaviour against the System's, so that
    duplication does not silently drift.
16. As a security reviewer, I want the caller never to be able to assert who they are, so that privacy
    and authorisation cannot be bypassed by a parameter.

## Constraints & Non-Negotiables

**Security**
- Authentication is required by default. A route is public only by explicit declaration, never by
  omission.
- The API never accepts a caller-supplied viewer identity. Privacy and authorisation are derived from
  the resolved session.
- Cookie-authenticated mutating routes perform their own origin check. Better Auth's CSRF and origin
  checks cover only requests that reach its handler; direct server-side auth calls skip them.
- Authenticated responses carry `Cache-Control: private, no-store` and `Vary: Authorization`. A cached
  authenticated response served to another user is a personal-data incident.
- The client IP is read from `CF-Connecting-IP` only. `X-Forwarded-For` is appended, so its left-most
  element is attacker-controlled; the socket address is the tunnel. Never rate-limit or geolocate on
  either.
- Secrets are byte-identical across the System and the API where they are shared, and are never written
  to a tracked file. The repository is public.

**Technology**
- Bun 1.4.5, Elysia 1.4.32, `@elysia/*` 1.4.x plugins, TypeScript 5.9.x, Zod 4.6.7,
  drizzle-orm 0.45.4, better-auth 1.7.30, pg 8.23.1. Exact pins; 1.4.32 was a re-tag and `latest`
  briefly pointed at a 2.0 release candidate.
- The API uses the root `db/schema`, the root Drizzle config and the root migration history. It never
  generates or runs its own migration history against the same database.
- The API is not added to the root `workspaces`.

**Contract**
- Additive-only within a major version. A field is never removed or retyped; it is deprecated, then
  nulled, then removed in the next major version.
- The error envelope is uniform on every response, including framework-generated errors.

**Data**
- No destructive SQL against production without a human-approved plan. Schema changes are additive.
- The API never writes a column owned by a database trigger.

## Boundaries

**In scope** — the runtime and its configuration; identity and session resolution; the request and
response contract; pagination, filtering and sorting conventions; versioning and deprecation policy;
OpenAPI generation and publication; rate limiting; the shared database invariants and the one-time data
sweep; file upload and storage; the route-group map; deployment; the verification harness; the
`profiles` → `user` collapse and the System fixes it depends on.

**Out of scope** — the individual endpoints (three companion specs); the System's business logic, which
is duplicated rather than shared (ADR 0004); the offline basemap pipeline, which belongs to the app
project; the iOS app itself; any change to the System beyond the R2 deletion fix, dependency
remediation and the auth collapse.

## Implementation Decisions

### Runtime

Elysia 1.4.32 on Bun, as a standalone service. Elysia 2.0 is a release candidate with a rewritten
core, half-migrated documentation and plugin peer ranges that reject prereleases; it is a later
migration, not this one.

Four Elysia behaviours are overridden on day one, because the defaults are unsafe or wrong for this
service:

- **`systemRouter: false`.** 1.4.32 has a live regression where numeric path parameters return 500
  under Bun's native router. The workaround costs the native static fast path. A smoke test covers it.
- **An explicit error handler.** The defaults return `text/plain` for 404 and 500, and leak
  `Error.message` in production.
- **An explicit CORS allow-list.** The default reflects any origin, which with credentials is a
  CSRF-shaped hole. Native clients send no `Origin` and are unaffected.
- **Explicit signal handling.** Elysia registers none, so a container `SIGTERM` would drop in-flight
  requests.

`PORT` is read from the environment — Elysia does not read it — and the health endpoints touch no
database so a cold start is cheap.

### Identity

One Better Auth instance is mounted by the API; the System keeps its own, and both import the **same
configuration module**. Two instances can share a database and a cookie jar only if the secret, cookie
prefix, secure-cookie setting, base path and plugin list match exactly; a mismatch silently produces two
parallel session systems. Sharing the module makes the mismatch impossible rather than unlikely.

The configuration is split so that the portable `betterAuth({...})` object is shared and the
Next-coupled session helper stays in the System.

- **Web clients** use cookie sessions. `grounds.ph` and `api.grounds.ph` are same-site, so
  `SameSite=Lax` cookies are sent cross-subdomain once the cookie domain is scoped to `grounds.ph`.
- **Native clients** use Better Auth's OAuth provider: authorization code with PKCE S256, rotating
  refresh tokens, revocation. This replaces a hand-rolled token façade.
- **Sign in with Apple** is required, because the product offers Google and Discord and App Store
  guideline 4.8 requires an equivalent option.
- **Passkeys** use a relying-party ID of `grounds.ph`, not `api.grounds.ph`. The RP ID is permanent;
  changing it orphans every registered credential. The associated-domains file is served from the apex.
- **Roles** are a single column, `user.role`, with `admin()` configured for `user`, `writer`,
  `moderator` and `admin`, and a CHECK constraint behind it.
- **Profile data is not in the session.** Role, privacy, profile-completion and moderator regions are
  read from the database by the API's own guard. This is what stops the 15-minute session cookie cache
  from serving stale authorisation data.

The API's own mutating routes perform an origin check for cookie clients, because Better Auth's checks
do not cover server-side auth calls.

### Request and response contract

Every response carries a request identifier and a server timestamp, so a client can detect clock skew
and quote an identifier in a bug report.

The error envelope is uniform, including for framework-generated errors:

```
{ "error": { "code": "...", "message": "...", "details": { }, "retryable": false },
  "request_id": "...", "server_time": "..." }
```

The status code carries the class; `code` carries the meaning. The code list is part of the contract
and is published, so a client branches on `token_expired` versus `session_revoked` rather than parsing
prose. `retryable` tells a client whether to back off or stop.

Two Elysia behaviours are made explicit here because they surprise clients: a response-schema violation
returns **422, not 500**, which looks like a client error in dashboards and to retry logic; and a
validation failure in production strips its details unless unsafe details are enabled, which is left
off.

### Pagination, filtering, sorting

Keyset pagination on `(sort_key, id)` with an opaque cursor — never `OFFSET`, which cannot be fixed
later without breaking clients. A cursor whose sort key does not match the requested sort is rejected.

Every list endpoint declares `sort` from a closed enum and always tie-breaks on `id`, so equal values
never reorder a page. `updated` exists as a sort for administration and synchronisation only: a mutated
row must never reorder a user's list mid-scroll. Distance sorts require coordinates and are
deterministic at equal distance.

A response that returns everything a screen needs in one round trip is preferred to chatty
micro-resources. Philippine mobile round trips are 80–300 ms; a detail screen that fans out to six
requests is a second and a half before first paint. An `include` parameter on a detail endpoint is the
mechanism.

### Versioning and deprecation

Everything lives under `/v1`. Within a major version the contract is additive only.

Deprecation uses `Deprecation` and `Sunset` headers plus a machine-readable deprecations endpoint, with
a minimum window of twelve months and one app-release cycle, because App Store users on old builds are a
permanent population. A break is a support queue, not a deploy.

A `meta` endpoint returns server time, API version, minimum and latest client version, maintenance
state, feature flags, limits and the timezone. It touches no database and is the cheapest possible
call, so it doubles as a connectivity probe.

### Documentation

The OpenAPI document is the primary artefact and the only thing a Swift client can consume. It is
emitted as a build output, committed, and diffed in CI so an accidental breaking change fails the build.
OpenAPI 3.1 is the default and is supported by Apple's generator.

Every route declares its request, response and error schemas, so the document and the runtime
validation cannot disagree. Two known generation warts are handled explicitly: a query parameter with a
default is emitted as required unless it is declared optional, and a nullable type emits a
non-compliant union under OpenAPI 3.0.

The documentation endpoint is not public. There is no built-in protection, and an open document
enumerates the whole surface.

A typed client is derived for the future web frontend from the same schemas; it is never imported by
the API itself.

### Rate limiting

Limits are stored in the database, not in process memory. Memory storage is per-process, so with the
System, the API and any replica there would be three independent budgets and the limits would mean
nothing.

Buckets are keyed by user, then device, then IP — IP alone punishes Philippine carrier-grade NAT, where
thousands of users share one address. Responses carry limit, remaining and reset headers, and `429`
carries `Retry-After`. Quota exhaustion is a distinct code from rate limiting, because the client's
response differs: one means "try later", the other means "you have used your allowance".

### Shared data invariants

The rule is stated in ADR 0006: an invariant that must hold regardless of which application wrote the
row lives in PostgreSQL; everything else is enforced by the API alone.

Applied here: the TypeScript-maintained counters become triggers; `user.role` gains a NOT NULL default
and a CHECK constraint; the five `updated_at` enforcers stay, because `cafes.updated_at` drives the
sitemap. A one-time data sweep reports rows already in the database that the API's rules would reject,
so the gap is known before a client depends on it.

The API never writes a trigger-owned column.

### Storage

Uploads are two-phase and direct to object storage: a request returns a short-lived presigned URL and
an upload identifier; the client uploads directly; a completion call re-validates size, content type
and magic bytes server-side. The presigned URL is never a trust boundary.

This replaces the System's proxied multipart path for the API, because Cloudflare's proxy write timeout
is 30 seconds and not configurable — a multi-megabyte photo on a slow connection dies with a 524 — and
because a background upload session can only upload from a file. Multipart remains for small uploads.

Deletion resolves object keys server-side from a row identifier. It never accepts a caller-supplied
URL or path.

The accepted original types include HEIC/HEIF, which iOS and iPadOS hand over from the photo library.
The website expects the client to compress every image before upload (1920px WebP at roughly
100–500KB, badge stamps 512px PNG at 500KB, avatars 400px) and no longer caps the original file size
anywhere in the pickers — the limits below apply to the uploaded (compressed) object. Twelve gallery
images per cafe. The API must either accept HEIC/HEIF originals directly or state a required
client-side transcode and enforce it.

### Route-group map

Every endpoint sits under `/v1` in one of sixteen groups. Each prefix is simultaneously the auth scope,
the rate-limit scope, the OpenAPI tag and the client routing hint.

| Group | Contents |
|---|---|
| `auth/*` | The Better Auth handler — sign-in, session, passkeys, OAuth provider endpoints |
| `me/*` | Everything the caller is or owns: profile, settings, privacy, auth methods, sessions, passkeys, API keys, confirmations, owned cafes, claims, verifications, mall verifications, collections, crawls, vouchers, notifications, wishlist, favourites, visited, visits, follow requests, followers, following, submissions, suggestions, menu suggestions, blog posts, events, devices |
| `users/:username` | Public profiles and their reviews, collections, crawls, visits, badges |
| `cafes` | List, search, filters; `cafes/:slug` detail and its true sub-resources: menu, reviews, photos, story, contributions, analytics, visits |
| `reviews/:id` | Review-level operations: like, report, update, delete |
| `menu/*` | Menu suggestions, menu scans, cross-cafe price comparison |
| `discounts/*` | Campaigns and vouchers |
| `community/*` | Collections, crawls, events |
| `blog/*` | Posts and reports |
| `explore/*` | Nearby, map, featured, leaderboards, hidden gems, locations |
| `search/*` | Unified and typed search |
| `visits/*` | Presence ingest and visit feeds |
| `ai/*` | Chat, OCR jobs, excerpt generation, model listing |
| `media/*` | Uploads and image deletion |
| `manage/*` | Queues, privileged operations, users, logs, analytics, feature flags, system |
| `platform/*` | Health, version, meta, OpenAPI, sync, deprecations, links, client errors |
| `inbound/*` | Webhooks and cron — machine callers, with their own auth and limits |

Two structural choices matter. **There is no `owner/` prefix**: an owner updating their cafe is the
canonical cafe endpoint with an ownership check, so one implementation serves every role. **There is no
`admin/` prefix**: `manage/` holds queues and privileged operations, never a second copy of a resource.

### Deployment

Two Dokploy Applications from one repository and one branch, with watch paths that stop a push from
rebuilding both.

**The API uses the Dockerfile build type with a repository-root context** — build path `/`, Dockerfile
at `api/Dockerfile`, Docker Context Path `.`. That is what lets the API read the shared schema, the
shared auth configuration and the single migration history: Dokploy resolves the Docker context
independently of the Dockerfile's folder, so the context is the whole repository while the image
contains only what the API needs.

The alternatives were measured and rejected. A Railpack build path of `/api` puts the shared files
outside the build context entirely. A Railpack build path of `/` with `RAILPACK_INSTALL_CMD`,
`RAILPACK_BUILD_CMD` and `RAILPACK_START_CMD` — or a committed `api/railpack.json` with
`RAILPACK_CONFIG_FILE` — does build and start the API, but files under `db/` and `lib/` resolve their
dependencies by walking up to the root `node_modules`, so the API image would carry the website's entire
dependency tree and every API build would re-run the root install. A `railpack.json` must never sit at
the repository root, because the website's app directory is the root and it would silently reconfigure
production web builds.

The API is a Bun service that reads `PORT` and exposes a database-free liveness endpoint for the
container health check.

Migrations run as a scheduled job, never in the container start command — a replica race, and a failed
migration would look like a crash loop. Because a push builds two applications serially on a default
concurrency of one, every migration is backward compatible for one release.

The API is reachable over the internal container network by service name, so a future client inside the
network can call it without leaving it — though under ADR 0004 the System does not.

### Degradation

A third-party outage degrades a capability rather than failing a request. Object storage is never in the
request path, because uploads are presigned and the client writes directly. Email and push are
fire-and-forget side effects: a failure is logged and does not roll back the domain action that
triggered them. AI endpoints are optional and disabled entirely when their configuration is absent, as
the System already does. Reverse geocoding is rate limited and returns a degraded result rather than an
error when the provider is unavailable. A dependency failing is never a 500 on an unrelated endpoint.

## Design

None — this work changes no appearance.

## Testing Decisions

Five seams, each a public interface where behaviour is tested without reaching inside.

1. **The HTTP surface, through the OpenAPI document.** Every endpoint's schemas, status codes and error
   envelope are declared and emitted. Tests assert against the document and against live responses.
   *Catches:* contract drift, missing endpoints, wrong status codes, envelope violations.
   *Misses:* behaviour that only appears under real data or timing.
2. **The auth guard boundary.** Each route declares its requirement and the guard resolves or rejects.
   For every route, the unauthenticated and wrong-role responses are asserted.
   *Catches:* unprotected routes, role escalation, missing moderator region scoping.
   *Misses:* business-rule authorisation inside a handler, such as ownership of a specific cafe.
3. **The database invariant layer.** Each constraint and trigger is tested by attempting the violating
   write and asserting the database rejects it.
   *Catches:* cross-writer divergence, counter corruption, a migration silently weakening an invariant.
   *Misses:* anything SQL cannot express.
4. **The differential harness against the System.** The same operation is driven through both
   implementations and the results compared.
   *Catches:* behavioural divergence caused by duplication.
   *Misses:* bugs the System itself has, which the harness inherits as correct.
5. **The upload completion trust boundary.** A completion call is tested with a mismatched size, type
   and magic byte.
   *Catches:* trusting the client, skipping re-validation.
   *Misses:* storage-provider failures.

A good test here asserts public behaviour against independently-derived expected values and mocks
nothing internal. The suite runs against a real database, not mocks — a passing suite must mean the API
works, not that its stubs agree. Each test file runs isolated, because module mocks and timer stubs are
process-wide.

**Prior art:** the System's suite uses `bun test --isolate` with a JSDOM preload, which is the wrong
runtime for an API. The API has its own runner and configuration. The repository has no CI today; this
work adds a workflow that runs the API suite on every pull request and on `prod`.

**E2E: NOT APPLICABLE.** This work has no browser-facing UI. The differential harness is the closest
analogue and is part of the acceptance definition.

**Acceptance** — the work is done when the contract suite passes against a real database, the
differential pass shows parity with the System, and the service is deployed at `api.grounds.ph` with a
working health endpoint. A throwaway internal consumer is explicitly not built: it would be maintenance
for a client that does not exist.

## Migration & Rollback

**The `profiles` collapse is a separate deliverable**, specified in
[the identity migration spec](2026-12-11-identity-migration.md). It is the only schema change that
touches existing rows and constraints, it can land before the API exists, and it has its own acceptance
gate. This spec depends on it; it does not contain it.

**Every migration is rehearsed.** In order: a logical backup of production; a restore into a rehearsal
database that is a *copy of production*, not the scratch database, which is empty and has no triggers
and would be destroyed by a migration replay; the migration applied to the rehearsal copy; the full
contract suite and differential pass run against it. Green is the gate. Only then is production touched,
and the backup is the rollback path.

Because the migration journal is broken — 23 of 30 files tracked, six duplicated numbers, baselined
after the schema was pushed — additive steps are applied by diffing the TypeScript schema against the
live database, which is how production was actually built. Destructive steps are explicit, reviewed SQL.
A migration replay is never used.

**Dependency remediation** in the System, all inside the boundary of "upgrades and what they force":
Better Auth 1.4.10 → 1.7.30 with the api-key plugin moved to its own package and the `apikey` table
gaining `configId` and `referenceId` as a human-approved rename on live data; the AWS SDK bump that
clears a critical `fast-xml-parser` advisory; Tiptap and `prosemirror-view` for a ReDoS and a
pasted-content XSS; `kysely` and `defu` for transitive advisories.

**Compatibility guarantee:** the API is additive within `/v1`. The System continues to work unchanged
throughout, because every shared change is either additive or a version upgrade whose breaking changes
are confined to the auth configuration the two applications import together.

## Docs & Communication

- `README.md` gains an API section: what it is, how to run it locally, the environment variables, and
  how to run its tests.
- `AGENTS.md` gains the API's commands and the two Dokploy services.
- `.env.example` gains the variables the System reads but never documented, and loses the four dead
  `HELIX_*` entries and the two debug flags.
- A published API changelog and a machine-readable deprecations endpoint, because App Store clients
  cannot be updated on demand.
- The OpenAPI document is committed as a build output and diffed in CI.

## Domain Model

`GLOSSARY.md` gains **System**, **API**, **Parity**, **Visit token**, and the community, ownership and
perks vocabulary the endpoint specs use: **Review**, **Collection**, **Crawl**, **Event**, **Badge**,
**Claim**, **Verification**, **Campaign**, **Voucher**, **Supporter**. Two ambiguities are recorded as
resolved: "backend" no longer names either application, and "check-in" is banned as a synonym for
**Visit** — native-client research proposed `/v1/checkins` and a `checkin_token`, and both were renamed.

New ADRs: **0004** the API duplicates the System's business logic; **0005** `profiles` collapses into
Better Auth's `user` table; **0006** invariants shared by both writers live in the database.

## Open Questions

Deferred items, each tracked as a GitHub issue. None blocks this work.

| Item | Owner | Resolve when |
|---|---|---|
| The migration journal is broken — 23 of 30 files, duplicated numbers, baselined after a push | Platform | After the collapse lands; repairing it before then risks the rehearsal |
| Elysia 2.0 migration | Platform | A later quarter, once 2.0 is stable and the plugin peer ranges accept it |
| Delta synchronisation (`sync_version`, tombstones) replaces the full snapshot | Platform | When the cafe catalogue is large enough that a snapshot is no longer trivial — today it is 116 cafes |
| `profiles.passport` is a second source of truth alongside `cafe_visits` | Platform | With the collapse; it moves to `user` unchanged and remains duplicated |
| The empty `auth.users` table, the `extensions` schema, the two dead Supabase functions, the unused `vector` extension | Platform | With the collapse's contract step, under the human-approved plan |
| Dead environment variables (`HELIX_*`, `CHAT_DEBUG`, `NEXT_PUBLIC_CHAT_DEBUG`) and the four read but undocumented | Platform | With this work's `.env.example` change |
| The System's cron endpoint has no lock | Platform | When the API takes over the cron at System retirement |
| TOTP confirmation is dead code — the action-confirmation layer reads a field the two-factor plugin never creates | Platform | When the step-up layer is built |
| App Attest enforcement, currently a field with enforcement off | App | When the iOS app ships |
| The offline basemap pipeline | App | With the iOS app; the API serves manifests, not tiles |
