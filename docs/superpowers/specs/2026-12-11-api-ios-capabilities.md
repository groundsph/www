# GroundsPH API — iOS capabilities

**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67   **Branch:** feat/api   **Date:** 2026-12-11

Companion specs: [platform](2026-12-11-api-platform.md) ·
[public + signed-in](2026-12-11-api-public-surface.md) ·
[owner, admin + moderation](2026-12-11-api-owner-admin-surface.md)

## Problem Statement

A native iOS app is planned: a home screen with a daily recommendation, leaderboard and social
activity; cafe list, detail and menu; profile and settings; map; vouchers; community, crawls and blogs;
AI chat that runs on-device where the hardware allows and falls back to the server; cafe submission;
four home-screen widgets; an automatic "are you here?" check-in prompt; offline collections and cafe
details; and an offline map that updates periodically.

None of the capabilities those features need exist. There is no push registration, no device identity,
no synchronisation, no widget-shaped reads, no account deletion, no version gating, no deep-link
resolution and no way for an on-device model to ground itself in the catalogue. Several of them are
submission blockers: App Store guideline 5.1.1(v) requires in-app account deletion for any app that
supports account creation, and guideline 4.8 requires Sign in with Apple when third-party social login
is offered.

Building them after the app exists means retrofitting the API's shape — the auth transport, the
pagination model, the payload sizes, the sync contract — while a shipped app depends on it.

## Solution

Every capability the iOS app needs, built now, with the constraints they impose treated as binding on
everything else in the API: cursor pagination, stable sorting, strong validators, idempotency keys, a
uniform error envelope, additive-only versioning, and payloads sized for a phone on a slow connection.

## User Stories

**Widgets**
1. As a user, I want a home-screen widget showing today's recommended cafe, the leaderboard and recent
   social activity, so that the app is useful without opening it.
2. As a user, I want a widget showing my cafe journey — visits, reviews, badges, streak and next
   milestone — so that my progress is visible.
3. As a user, I want widgets for recent blogs and recent social activity, so that I can see what is new.
4. As a user, I want a widget timeline with several days of recommendations in one fetch, so that it does
   not need to reload every day.
5. As a user, I want a nearby-cafes widget that refreshes when I move, so that it is accurate without
   draining my battery.
6. As an operator, I want widget reads to be cheap, so that four widgets per user is not a permanent
   server-load tax.

**Offline**
7. As a user, I want to save a cafe's details and my collections for offline reading, so that I can
   open them in a basement cafe with no signal.
8. As a user, I want the whole cafe catalogue available offline for map pins, presence and search, so
   that "are you here?" works without a network round trip.
9. As a user, I want offline data to update periodically without re-downloading everything, so that my
   data plan survives.
10. As a user, I want a deleted cafe to disappear from my offline data, so that I am not sent to a place
    that no longer exists.
11. As an operator, I want offline packs to be immutable and content-addressed, so that caching is
    trivially correct and a rollback is free.

**Push and devices**
12. As a user, I want notifications on my device, so that I hear about a reply, a voucher or a new
    follower.
13. As a user, I want to choose which notifications I receive, so that I am not spammed.
14. As a user, I want a notification to open the right screen, so that I do not have to navigate.
15. As an operator, I want device tokens to survive reinstall and backup restore, so that a user does
    not silently stop receiving notifications.
16. As an operator, I want invalid tokens pruned, so that the push service is not hammered.

**Account and compliance**
17. As a user, I want to delete my account from inside the app, so that the app can be submitted at all.
18. As a user, I want to export my data, so that the privacy policy's promises are believable.
19. As a user, I want to see what data is collected and how long it is kept, so that I can make an
    informed choice.
20. As a user, I want to sign in with Apple, so that I am not forced to give a third party my email.

**Client infrastructure**
21. As a client, I want to know the minimum supported app version, so that I can tell a user to update
    instead of failing.
22. As a client, I want server-driven feature flags, so that a feature can be turned off without an app
    release.
23. As a client, I want a cheap connectivity probe, so that I can distinguish "no network" from "the
    server is down".
24. As a client, I want to report a crash or a non-fatal error, so that problems surface without a
    review.
25. As a client, I want a stable way to resolve a shared link, so that the app's URL handler stays
    trivial and URL shapes can change without an app release.

**On-device AI**
26. As a user with a supported device, I want unlimited on-device chat, so that the limit applies only
    to the server model.
27. As a user, I want the on-device model to answer questions about real cafes, so that it is grounded
    rather than inventing places.
28. As a user, I want to know how much of my server chat allowance is left, so that the asymmetry reads
    as a feature rather than a paywall.

## Constraints & Non-Negotiables

Everything in the platform spec's constraints applies. Additionally:

- **A widget payload is capped at 3 KB.** The budget is 2–3 KB per widget response
  (`docs/superpowers/research/2026-12-10-ios-native-requirements.md`, §4). A widget extension is
  memory-constrained and its networking is budgeted.
- **A widget never downloads images.** The app writes a thumbnail cache into the shared app-group
  container and the widget reads it.
- **Offline packs are immutable and content-addressed.** The URL contains a content hash, so CDN caching
  is correct by construction and a rollback is republishing the previous manifest.
- **The API supplies data, not cartography.** Tile bytes never pass through the API.
- **Certificate pinning is not used.** Cloudflare rotates its intermediates, and a pin bricks every
  installed app with no remote un-pin. Certificate Transparency enforcement is the tightening option
  instead.
- **A push payload carries a structured deep link**, never a URL for the app to parse out of human text.
- **Account deletion is soft-delete then anonymise immediately**, with a stated hard-delete window and a
  disclosed retention policy, because App Review checks the policy against the behaviour.
- **On-device chat is unlimited and never consults the quota.** The quota applies to the server model
  only, and the response says which scope it describes.
- **The presence payload carries an optional App Attest block from day one**, so enforcement can be
  switched on server-side without an app release.

## Boundaries

**In scope** — widget endpoints and their materialised snapshots; the offline catalogue snapshot and its
manifest; device and push-token registration, notification preferences and delivery bookkeeping; account
deletion and data export; the privacy inventory; deep-link resolution and shortening; client metadata,
feature flags and version gating; client error reporting; on-device grounding tools; the chat quota
model; the entitlement model and the App Store notification webhook.

**Out of scope** — the iOS app itself; the offline basemap pipeline, which belongs to the app project;
delta synchronisation, which is deferred until the catalogue is large; the System's cron, which the
System keeps until retirement; any iOS capability that the app does not yet need.

## Implementation Decisions

### Widgets

WidgetKit gives each widget instance a daily budget — typically 40 to 70 reloads for a frequently
viewed widget — and reloads are also budget-free when the containing app is in the foreground, when the
locale changes, and after a significant location change for a widget that uses location. Four widgets
per user is therefore up to 280 requests a day per user — four widgets at 40 to 70 reloads each —
which is a cost to design for rather
than discover.

The answer is **one bundle endpoint per widget, precomputed, with a strong validator** — not the app's
own endpoints.

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /v1/widgets/home` | session | Daily recommendation, top three leaderboard entries, three recent activity items, in one payload |
| `GET /v1/widgets/journey` | session | Visits, reviews, badges, streak, next milestone |
| `GET /v1/widgets/blogs` | public | Three recent posts |
| `GET /v1/widgets/activity` | session | Three recent social activity items |
| `GET /v1/widgets/daily?days=5` | public | Five days of recommendations in one request, so a timeline needs one reload rather than five |
| `GET /v1/widgets/nearby` | session | Three nearest cafes; budget-free after a significant location change |
| `GET /v1/widgets/public/*` | public | The parts identical for every user, served from the CDN |

A **widget snapshot** table materialises the per-user payload on a schedule, so the endpoint is a
validator check and a row read rather than an aggregation. The shared parts — the daily recommendation
and the leaderboard — are served from a public, CDN-cacheable path; only the personal slice is private.

Every payload carries a `kind` and a version, so a widget written against one shape can ignore
additions. Responses are strongly validated and cached privately with a 15-minute max-age, which is
longer than the widget's own minimum reload interval and short enough that a changed recommendation
surfaces the same day.

Widget push is optional and budgeted; it is used only for "the daily recommendation changed" and "you
earned a badge", with a collapse identifier so a burst collapses to one reload.

### Offline catalogue

Production has **116 cafes**. At roughly 150 bytes per row in the compact index shape, a full catalogue
snapshot is under 20 KB uncompressed — small enough that the design is a **full snapshot with a strong
validator** rather than a delta protocol: the client re-downloads only when the validator changes.

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /v1/platform/sync/cafes` | public | The compact catalogue index: id, slug, name, coordinates, city, province, price level, chain flag, thumbnail hash, rating, review count, and a change marker |
| `GET /v1/platform/sync/cafes/manifest` | public | Pack version, schema version, count, byte size, content hash, URL, and minimum app version |
| `GET /v1/platform/sync/collections` | session | The caller's collections with a revision per collection, so an offline write can reconcile |
| `POST /v1/platform/sync/report` | session | The client reports the version it has applied, for operations |

The index uses short keys and integer surrogate ids rather than 36-character UUIDs, and the manifest
separates **schema version** from **pack version**: a client refuses a pack whose schema it does not
understand. Pack bytes are served from the CDN, never through the API, so a slow API request never
blocks a large download.

Deletes travel: a cafe that leaves the catalogue is absent from the next snapshot, so nothing is
resurrected offline.

Delta synchronisation — per-row version columns, a tombstones table, `updated_at` triggers on every
syncable table — is **deferred**. It is the largest schema change the iOS requirements proposed, and at
116 cafes it buys nothing. It is tracked with a trigger condition: the catalogue becoming large enough
that a snapshot is no longer trivial.

### Devices and push

A device token is unique per device *and* per app, must be re-requested on every launch, and changes on
backup restore and reinstall. A single token column is unusable.

| Endpoint | Auth | Notes |
|---|---|---|
| `POST /v1/me/devices` | session | Idempotent upsert by device and token; records platform, app version, OS version, locale, timezone, environment |
| `PATCH /v1/me/devices/:id` | session | Locale, timezone, app version, push enabled |
| `DELETE /v1/me/devices/:id` | session | Sign-out, or the user disabling push |
| `PUT /v1/me/devices/:id/widget-push` | session | The widget push token, registered separately |
| `GET /v1/me/notification-preferences` · `PUT` | session | Per notification type and channel |

Delivery rules designed in now: prune on the push service's unregistered and bad-token responses and
retry across environments on an environment mismatch; use a collapse identifier per logical event so a
busy cafe does not spam; use a thread identifier for grouping; always include a structured deep link in
the custom payload; mark content mutable only if a notification service extension will be supported.
Silent pushes are budgeted by the operating system and are never relied on for correctness.

### Account, export and privacy

| Endpoint | Auth | Notes |
|---|---|---|
| `DELETE /v1/me` | session + re-authentication | Soft-delete and anonymise immediately: sessions revoked, push tokens deleted, personal data nulled, reviews and visits reassigned to a tombstoned account. Hard delete within a stated window |
| `GET /v1/me/export` | session | The caller's data as a downloadable archive |
| `GET /v1/platform/meta/privacy` | public | What is collected, retention windows, deletion behaviour — the single source the app and the privacy policy are both generated from |

Deletion requires re-authentication, because a stolen session must not be able to destroy an account.

### Client infrastructure

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /v1/platform/meta` | public | Server time, API version, minimum and latest app version, maintenance state, feature flags, limits, timezone, base URLs, heartbeat interval. Touches no database |
| `GET /v1/platform/flags` | public | Server-driven flags, per user and per build |
| `GET /v1/platform/health` · `/readyz` | public | Liveness without a database; readiness with one |
| `GET /v1/platform/status` | public | For a "service degraded" banner |
| `GET /v1/platform/deprecations` | public | Machine-readable deprecation list, so an old client can show a courteous notice |
| `POST /v1/platform/client-errors` | public | Crash and non-fatal reports, rate limited |
| `GET /v1/platform/links/resolve` | public | A shared URL resolves to a structured target |
| `POST /v1/platform/links` | session | Shorten a link for the share sheet |

A client whose version is below the minimum receives **426 Upgrade Required** with the store URL, which
is a status a client can branch on rather than a generic failure.

The associated-domains file is served from the apex and from `www`, as JSON, with no redirect. A missing
or redirected file produces a misleading on-device error, so it is asserted in the test suite.

### On-device grounding

The on-device model calls tools, and it may call several in parallel, so the tool endpoints are cheap,
cacheable, compact and independently validatable. The on-device model is weak at reasoning and strong
at extraction, so it needs grounded data rather than help thinking.

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /v1/tools/search/cafes` | public | Compact cafe results, limit capped at ten |
| `GET /v1/tools/cafes/:slug` | public | A compact cafe summary, capped at 200 tokens |
| `GET /v1/tools/menu/search` | public | Menu items across cafes |
| `GET /v1/tools/nearby` | public | Nearest cafes with distances |
| `GET /v1/tools/blogs/search` | public | Blog search |

Short field names, no markup, absolute URLs, stable ordering, strong validators. The app also implements
these tools locally against the offline snapshot, so grounding works with no network at all; the server
tools are the freshness fallback, not the primary path.

### Chat quota

The System keys its chat allowance on a session identifier that a native client does not have, so
anonymous native users would share or reset a quota. The API models it explicitly:

- A counter keyed on subject — user, device or address — with feature, window, used and limit.
- `GET /v1/ai/chat/usage` returns limit, used, remaining, window, reset time and **scope**.
- The scope is `server`. On-device chat is unlimited and never consults the quota, and the response
  says so, so the asymmetry reads as a feature.
- Quota exhaustion is a distinct error code from rate limiting, because the client's response differs.
- Anonymous allowance is device-scoped, not cookie-scoped, and is not resettable by reinstall.

### Entitlements

Even though the app launches with no in-app purchase, the entitlement model is built now, because a
purchase made before sign-in cannot be attached to an account afterwards.

- An entitlements table keyed on user, product, source (web, in-app, Ko-fi, admin), an account token, an
  original transaction identifier, expiry and revocation.
- The app sends a server-issued account token at purchase time.
- An App Store server-notification webhook, signature-verified, alongside the existing Ko-fi webhook.
- `GET /v1/me/entitlements`.

A cafe directory needs no in-app purchase for its core. Supporter status must not be purchasable inside
the app on a non-US storefront, so it is shown read-only with no purchase call to action. Cafe vouchers
are physical-world services and must use the platform's own payment flow, never in-app purchase.

## Design

None — this work changes no appearance.

## Testing Decisions

The five seams from the platform spec apply. For this surface specifically:

- **Every widget payload is asserted against a size ceiling**, because the budget is the constraint that
  shapes the design.
- **The offline snapshot is tested for the delete case**: a cafe removed from the catalogue must be
  absent from the next snapshot, so nothing is resurrected offline.
- **The manifest is tested for schema-version refusal**, so a client cannot apply a pack it does not
  understand.
- **Device registration is tested for token churn**: the same device with a new token updates rather
  than duplicating, and an unregistered token is pruned.
- **Account deletion is tested end to end**: after deletion, sessions are invalid, push tokens are gone,
  personal data is nulled, and the account's reviews and visits survive under a tombstone.
- **The version gate is tested by requesting with a below-minimum version header and asserting 426.**
- **The quota is tested for scope**: an on-device request must never decrement it.

**E2E: NOT APPLICABLE.** No browser surface.

## Migration & Rollback

New tables: widget snapshots, devices, device topics, widget push tokens, notification preferences,
usage counters, entitlements, and the link table. All additive; none touches an existing row.

The offline snapshot needs a change marker on cafes so a client can tell whether to re-download. That is
an additive column and does not require the per-row version machinery that delta sync would.

Rollback: every addition is additive, so rolling back the API leaves the System unaffected. The
associated-domains file is served by a route that can be removed without affecting anything else.

## Docs & Communication

- The OpenAPI document is the contract a Swift client is generated from. OpenAPI 3.1 is emitted, which
  Apple's generator supports.
- A published note on the deliberate non-features: no certificate pinning, no delta sync, no tiles
  through the API, no in-app purchase for supporter status.
- The privacy inventory endpoint is the single source for both the app's declarations and the privacy
  policy text.

## Domain Model

**Presence** is the judgement; a **Visit token** is what it issues; a **Visit** is what the token
records. "Check-in" is not a synonym for **Visit** anywhere in this surface. **Cafe**, **Menu**,
**Menu item**, **Collection**, **Crawl**, **Campaign** and **Voucher** are used as the glossary defines
them.

## Open Questions

| Item | Owner | Resolve when |
|---|---|---|
| Delta synchronisation replaces the full snapshot | Platform | When the catalogue is large enough that a snapshot is no longer trivial |
| The offline basemap pipeline — extract, licensing, per-region packs | App | With the iOS app; the API serves manifests only |
| App Attest enforcement, currently a field with enforcement off | App | When the iOS app ships |
| Whether a notification service extension is built, which decides whether push content is mutable | App | With the iOS app |
| Widget push, which is optional and budgeted | App | With the iOS app, if the reload budget proves insufficient |
| Supporter status inside the app on non-US storefronts | Product | Before submission; the current plan is read-only with no purchase call to action |
