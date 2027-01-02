# GroundsPH API changelog

Human-readable changelog for the **API** served at `https://api.grounds.ph`. The machine-readable
contract is the committed OpenAPI 3.1 document at [`api/openapi.json`](../api/openapi.json), and the
machine-readable deprecation list is published at `GET /v1/platform/deprecations`. See [api-deprecations.md](api-deprecations.md) for the deprecation
policy and current entries.

Changes within `/v1` are additive only: new endpoints, new optional fields, and new enum values
clients must tolerate. Removing or retyping a field requires a new major version.

Compatibility aliases (for example a `data` key alongside a named array key, and snake_case +
camelCase pagination fields such as `page_size`/`pageSize`) are retained for pre-1.0 compatibility.

## 2027-01-02 — iOS Tester badge endpoint

- New signed-in endpoint `POST /v1/me/badges/ios-tester` accepts
  `{ "signed_app_transaction": "<Apple App Transaction JWS>" }` and gives the caller the iOS Tester
  badge. A caller with no session answers `401 unauthenticated` before the proof is read.
- The badge is given only when Apple's signature is valid, the app is `com.groundsph.app` and the
  environment is Sandbox. Apple's signed app transaction names the environment in `receiptType` or
  `environment`; a proof is accepted only when every one of those fields that is present says
  `Sandbox`. Anything else answers `403 forbidden` with `details.reason` (`invalid_signature`,
  `bundle_id_mismatch` or `environment_mismatch`) and gives nothing. The proof is never stored or
  logged.
- Success returns the same `{ "badge": { ... }, "awarded": true | false, "awarded_at": "<ISO timestamp>" }`
  shape as `POST /v1/me/badges/eye-spy`; repeats change nothing and keep the first `awarded_at`.
  When the iOS Tester badge definition is missing the endpoint answers `500 internal_error`, gives
  nothing and logs the failure. An award refreshes the caller's Cafe Journey widget data.
  `api/openapi.json` regenerated for the new request.

## 2027-01-02 — Eye Spy badge endpoint

- New signed-in endpoint `POST /v1/me/badges/eye-spy` takes no body and gives the caller the Eye Spy
  badge. A caller with no session answers `401 unauthenticated`.
- Success returns `{ "badge": { ... }, "awarded": true | false, "awarded_at": "<ISO timestamp>" }`.
  `awarded` is true only on the call that created the award; repeats change nothing and keep the
  first `awarded_at`. When the Eye Spy badge definition is missing the endpoint answers `500
  internal_error`, gives nothing and logs the failure. An award refreshes the caller's Cafe Journey
  widget data.
- `GET /v1/me/badges` now awards by badge name through the same shared rule. `api/openapi.json`
  regenerated for the new request.

## 2026-12-31 — Sitemap feed endpoint

- New public endpoint `GET /v1/sitemap` returns every sitemap-eligible entry in one response:
  `cafes`, menu-bearing `menus`, published `blogs`, public `collections`, public published
  `crawls`, public completed `profiles` (capped at 500) and canonical `locations`. Every entry
  carries its slug or name and `updatedAt`; unpublished, inactive and test cafes and private,
  incomplete or unnamed profiles are excluded from every section.
- `locations` collapses stored spellings of one (province, city) pair into one canonical pair
  through the shared `utils/canonical-city.ts` rule, exposing `province`, `city`, `provinceSlug`
  and `citySlug`.
- Anonymous calls carry `Cache-Control: public, max-age=60`; requests with a session cookie or
  bearer token keep `Cache-Control: private, no-store`. Existing response shapes are unchanged.

## 2026-12-31 — Public cache headers on anonymous reads

- Anonymous `GET` reads of the cafe list (`/v1/cafes`), cafe by slug (`/v1/cafes/{slug}`), city
  listing (`/v1/cafes/locations/{province}/{city}`), cafe menu (`/v1/cafes/{slug}/menu`), cafe
  reviews (`/v1/cafes/{slug}/reviews`), recent reviews (`/v1/reviews/recent`) and the location tree
  (`/v1/explore/locations`) return `Cache-Control: public, max-age=60`.
- Any request carrying a `Bearer` token or a Better Auth session cookie keeps
  `Cache-Control: private, no-store` with `Vary: Authorization`, including on those public read
  routes. Reverse geocoding, IP lookup, `open_now` cafe lists and error responses gain no public
  cache header, and cross-origin responses keep `Vary: Origin` with the allowed origin reflected.
  Response shapes are unchanged.

## 2026-12-31 — Canonical city matching

- `GET /v1/cafes/locations/{province}/{city}` and the catalogue's `city` filter (`near_me_city`
  and its aliases) now treat case, punctuation, diacritics and a trailing "City" as the same city.
  `cagayan-de-oro` and `cagayan-de-oro-city` under Misamis Oriental return the same cafe set, while
  a city whose name only contains another city's name as a substring (for example Bago and Bagong)
  stays a distinct city.
- The rule lives in one pure shared module, `utils/canonical-city.ts`, with no database dependency;
  the API's Docker build copies it. City matching is exact after normalisation instead of a SQL
  substring match, and response shapes are unchanged. Public visibility is unchanged: Test,
  unpublished and inactive cafes stay excluded and hidden-gem cafes stay listed.

## 2026-12-30 — Renewals, grace period, refunds and late notices

- An accepted App Store renewal for the same `originalTransactionId` now moves that one Supporter
  payment to the new `expiresDate` instead of keeping the first purchase's end date. The endpoint and
  the notification continue to share the same payment row per subscription.
- A `DID_FAIL_TO_RENEW` notice with Apple's grace period (`GRACE_PERIOD`) extends the payment to the
  transaction's `gracePeriodExpiresDate`, or to 16 days after `expiresDate` when Apple does not send
  that field. `GET /v1/me/entitlements`, `POST /v1/me/entitlements/app-store` and the App Store notice
  responses report `supporter.is_supporter` from the active Supporter rule, so status ends when the
  grace period or paid period passes even before the daily cleanup runs.
- A `DID_CHANGE_RENEWAL_STATUS` notice turning auto-renew off leaves the paid period intact. A refund
  or revocation marks only that payment revoked, so other valid payments for the same account keep
  their contribution; when none remain, Supporter status ends and the GroundsPH Supporter badge is
  removed.
- A validated notice or signed transaction whose Apple signing date is earlier than the newest one
  already applied to that payment changes nothing, including its entitlement row. A newer purchase or
  renewal after support ended (or was revoked) restores status on the same account, keeping one
  payment per subscription.
- The daily cleanup (`api/src/daily/subscriptions.ts` and the website's
  `app/api/cron/daily/check-subscriptions/logic.ts`) continues to leave active App Store Supporters
  with a future end date and their badge alone and clears ended ones, without consulting the payment
  provider. `api/openapi.json` regenerated for the updated endpoint descriptions; request and
  response shapes are unchanged.

## 2026-12-30 — Verified App Store purchases grant Supporter status

- New signed-in endpoint `POST /v1/me/entitlements/app-store` accepts
  `{ "signed_transaction": "<Apple StoreKit signed transaction JWS>" }` for purchases and Restore and
  returns the same `{ entitlements, supporter }` shape as `GET /v1/me/entitlements`. A caller with no
  session answers `401 unauthenticated`. The transaction must be validly signed by Apple, for
  `com.groundsph.app`, one of `com.groundsph.app.supporter.monthly` or
  `com.groundsph.app.supporter.onemonth`, and in `Production` or `Sandbox`; anything else answers
  `403 forbidden` with `details.reason` and changes nothing.
- A purchase belongs to the account whose token it carries. A transaction with no usable
  `appAccountToken` answers `422 validation_failed`, and one whose account token belongs to another
  account answers the new published error code `403 purchase_belongs_to_another_account`; both change
  neither account. The account token issued by `POST /v1/me/entitlements/account-token` is bound to
  the caller, and attaching an anonymous token through `POST /v1/me/entitlements/attach` also links a
  pre-sign-in App Store purchase and recomputes Supporter status.
- Each accepted App Store transaction becomes one Supporter payment in `supporter_subscriptions` with
  provider `app_store`, its Apple environment (`Production` or `Sandbox`) and Apple's signing date,
  keyed by Apple's `originalTransactionId` so the endpoint and an App Store server notification in
  either order, repeated, leave one payment and one result. Monthly counts until Apple's `expiresDate`;
  One month counts for 30 days from the later of Apple's purchase time and the person's current end
  date, fixed when first recorded. Status, end date and the GroundsPH Supporter badge are recomputed
  from all valid payments by the shared supporter ledger rules. The existing
  `POST /v1/inbound/webhooks/app-store` notification now feeds the same recording logic for accepted
  notices; rejected notices and Apple's `TEST` notice still write nothing.
- Migration `0051_app_store_supporter_payment.sql` only adds nullable `environment` and `signed_at`
  columns to `supporter_subscriptions`; existing Buy Me a Coffee, Ko-fi and lifetime Supporters keep
  their status and end date. `GET /v1/me/export` now carries `environment` and `signed_at` for Supporter
  payments, and `GET /v1/platform/meta/privacy` lists provider, environment and signing date under
  `payment_records` and names the App Store as a payment source (`updated_at` is now `2026-12-30`).
- `api/openapi.json`, its published error-code list and the `POST /v1/me/entitlements/app-store`
  contract are regenerated.

## 2026-12-30 — Menu OCR jobs without an existing cafe

- `POST /v1/ai/ocr/jobs` no longer requires `cafe_id` or `cafe_slug`: a Menu scan started during
  Submit a Cafe can omit both, and the job stores its proposals privately for the upload owner. A
  job without a cafe does no menu deduplication and reports `cafe_id: null` and `cafe_slug: null`.
- `cafe_id` and `cafe_slug` are nullable in the `POST /v1/ai/ocr/jobs` `202` response and in
  `GET /v1/ai/ocr/jobs/:id`; clients must tolerate `null` for both fields. Another account's job
  answers `404 not_found`.
- When `cafe_id` or `cafe_slug` is supplied, the cafe must be published and active. An unpublished,
  inactive or unknown cafe answers `404 not_found` and no job is created.
- Migration `0050_ocr_job_submission_cafe.sql` drops `NOT NULL` from `ai_ocr_jobs.cafe_id` and
  `ai_ocr_jobs.cafe_slug`; `api/openapi.json` is regenerated.

## 2026-12-28 — Server chat voice, cards and last-list crawls

- `GET /v1/ai/chat/stream/{id}` adds three optional SSE frame types, emitted before `complete`
  when a turn's tool lookups return matching rows: `menuItems` (`{ type: "menuItems", menuItems }`),
  `events` (`{ type: "events", events }`) and `posts` (`{ type: "posts", posts }`). Existing HTTP
  request and response bodies are unchanged; clients that ignore unknown frame types keep working.
  - `menuItems` items: `{ id, name, category, price, description, imageUrl, isSignature, cafe: { id, slug, name, city }, url }`
    (from `search_menu_items`, `compare_menu_items` and `get_cafe_menu`).
  - `events` items: `{ id, title, description, imageUrl, startDate, endDate, locationName, city, province, cafeSlug, cafeName, ticketLink, url }`
    (from `get_upcoming_events`; `url` is the host cafe page, or `ticketLink` when there is no host cafe).
  - `posts` items: `{ id, slug, title, excerpt, coverImageUrl, category, publishedAt, url }`
    (from `search_blog_posts`).
- `cafes` frames now also come from `get_cafe_menu`, `get_cafe_reviews`, `get_cafe_hours`,
  `search_menu_items` and `compare_menu_items`, and every `cafes` card is filled from current public
  cafe details by slug: `id` is the cafe UUID string (previously the slug fallback when the lookup
  had no `id`), and `coverImageUrl`, `province`, `reviewCount`, `lat` and `lng` are populated where
  previously null. Each card also carries `region` (string or null). The first non-empty list lookup
  in the turn wins for `cafes`; single-cafe lookups contribute cards when no list lookup found cafes,
  deduplicated by slug. Tools that return no cafes (`list_cities`, `get_cafe_stats`, `get_grounds_info`)
  emit no `cafes` frame.
- Crawls from the last list: when a conversation already showed cafe cards and the person asks for
  a crawl of that list ("make a crawl from those", "plan a coffee crawl for me"), the API emits
  `crawlDraft` from those cafes in their shown order (real UUID `cafeId`s, current public data,
  `region` and coordinates filled in) without further model or tool calls, and persists a short
  reply naming the route. Follow-ups such as "the second one" or "make a crawl in Davao" still go
  to the model, with the last list and slugs in a system message.
- Marble's shared chat system prompt (`utils/ai/tool-definitions.ts`, used by Server chat and the
  website's chat stream) now follows the spec's Voice paragraph: playful, warm coffee buddy, a short
  reaction and one clear pick with the reason plus at most two others, contractions and plain
  Philippine English, no emoji or Hallmarks in replies, never inventing a cafe, price, rating or
  opening time, and following the three spec examples for tone only.

## 2026-12-28 — Richer widget data and immediate widget snapshot refresh

All changes are additive: `/v1/widgets/*` keeps `v: 1` and `version: 1`, every existing key, and the
3 KB response ceiling (build 9 clients keep decoding unchanged).

- **Sized image addresses** (`sizedImageUrl` in `api/src/widgets/images.ts`): images on
  `cdn.grounds.ph` are served through Cloudflare Image Resizing
  (`/cdn-cgi/image/width=<w>,format=auto/...`); CDN cafe thumbnails, blog covers and avatars are
  sized, while non-CDN avatars and blog covers are reported as `null` so widgets render initials or
  placeholders instead of unresized external images. Other non-CDN thumbnail URLs pass through
  unchanged, `'placeholder'` resolves to the placeholder image on our CDN, and missing images are
  `null` (or omitted from `cafe_images`). Cafe thumbnails and blog covers use width `640`; avatars
  use width `128`.
  - `cafe_images` (`slug` → sized URL) on `/v1/widgets/daily`, `/v1/widgets/public/daily` (every
    non-null pick in `daily`), `/v1/widgets/home` and `/v1/widgets/public/home` (the `daily` pick).
    `daily` / `days` item shapes are unchanged so five days still fit in 3 KB.
  - `leaderboard[].cafe.thumbnail_url` on `/v1/widgets/home` and `/v1/widgets/public/home`.
  - `nearby[].thumbnail_url` on `/v1/widgets/nearby`.
  - `cover_url` on canonical `posts[]` items of `/v1/widgets/blogs` and `/v1/widgets/public/blogs`.
  - `user.avatar_url` and `cafe.thumbnail_url` on canonical `activity[]` items of
    `/v1/widgets/activity` and `home.activity`.
- **Recent visits:** `GET /v1/widgets/journey` adds `recent_visits` (up to three distinct public cafes
  visited most recently, latest visit first): `{ slug, name, thumbnail_url, visited_at, visit_count }`.
- **Badge keys:** `journey.badge_list[]` adds `key` (`metadata.key` or slugified badge name, stable
  across environments unlike `badge_definitions.id`) and `icon_key` (Lucide icon name from
  `metadata.icon_name` or `metadata.icon`, else `null`; resolve with `BrandIcon.badge(named:)`).
- **Review excerpts:** canonical `activity[]` items add `excerpt` (published review `comment`
  whitespace-collapsed and capped at 80 chars; `null` for visits). Only `status = 'published'` reviews
  on public cafes are included.
- **Top cafes:** `GET /v1/widgets/public/leaderboard` adds `top_cafes` (`{ rank, slug, name, rating,
  score, thumbnail_url }` for the top three cafes of the current Manila leaderboard month; `[]` when
  the month has none) and `month` (`YYYY-MM`). `/v1/widgets/public/home` also adds `month` and sized
  thumbnails on its `leaderboard` entries.
- **Compatibility aliases:** the pre-1.0 alias keys keep their pre-44 item shapes so rich fields do
  not multiply past 3 KB — `days` (daily items), `items` and `data` (activity), `blogs` and `data`
  (blog posts), `cafes` and `items` (nearby), and `entries` (`public/leaderboard`). New clients should
  read the canonical keys (`daily`, `activity`, `posts`, `nearby`, `leaderboard`, `top_cafes`,
  `badge_list`, `recent_visits`, `cafe_images`). `enforceCeiling` never truncates image URLs or slugs
  and never drops items from canonical arrays.
- **Refresh on record (application code after commit, no database triggers):** after their own
  transaction commits, write paths recompute the affected person's stored `widget_snapshots` rows
  (`journey`, plus `home` and `activity` on visit/review). The API refreshes on `POST /v1/visits`
  (and companions whose visits were recorded), `PATCH /v1/visits/:id`, review create/edit/delete,
  badge award/revoke, supporter claim and Buy Me a Coffee webhook badge changes, the `/v1/me/badges`
  self-heal sweep, and daily supporter badge expiry (bulk award/backfill and expiry write paths
  expire only the affected people's `journey` rows set-based instead of recomputing thousands of
  payloads). The System's server actions and cron (`app/api/actions/review.ts`,
  `app/api/actions/profile.ts` visit + companion check-ins, `app/api/actions/admin.ts` badge award /
  revoke / award-all, `utils/badges/badge-logic.ts` badge awards, and the daily supporter expiry job)
  expire only the affected people's snapshot rows after commit, so the next read recomputes the
  canonical payload. Refresh is best effort: failures and stalls are logged and never fail the write;
  only the acting person's snapshots are touched (no follower fan-out, no `user_follows` scan).
  `materialiseWidgetSnapshots` and live journey reads share one summary query, and cached snapshots
  written before these fields existed are recomputed on first read.
- **Read-time privacy and moderation validation:** cached `activity` and `home` snapshots store an
  internal, non-response guard of the canonical activity ids and are checked on every read with a
  bounded primary-key query. An unpublished, hidden or edited review (comment or rating), a deleted
  or private profile the viewer no longer follows, an unfollow, or a cafe that is unpublished,
  test-only or deactivated invalidates that viewer's cached copy and recomputes it before serving;
  cached `journey`/`home` public cafe slugs are checked the same way. There is no global invalidation
  and no migration or trigger is added; application writes refresh their own snapshots instead.

## 2026-12-28 — Profile data hides hidden cafes and unknown ranks

- `GET /v1/users/{username}/profile-data` omits unpublished and deactivated cafes from `visits`,
  `favorite_spots`, `favorites` and `wishlist`, matching every other public cafe read.
- A stored `scout_rank` outside the known ranks is reported as `novice`, keeping the person's
  `activity_points`, instead of failing the request.

## 2026-12-27 — Badge definitions in profile data

- `GET /v1/users/{username}/profile-data` adds `badges`: every badge definition (`id`, `name`,
  `description`, `image_url`, `category`, `rarity`, `metadata`, `created_at`) with this person's
  `earned` and `awarded_at`. Earned first, then legendary, rare, common, then name. Privacy is that
  of the rest of the route; evidence links are not included.

## 2026-12-27 — Profile data for the app

- New `GET /v1/users/{username}/profile-data` returns what the website's profile pages show:
  `rank` (`scout_rank`, `activity_points`, `next_rank`, `points_to_next_rank`, `progress`),
  `totals` (`total_reviews`, `total_photos`, `total_scouted`, `contributions`), `visits` (every
  visited cafe with `thumbnail`, `badge_stamp_url`, `visit_count`, `first_visit`, `last_visit`,
  oldest first), `favorite_spots` (up to 5 cafes visited more than once), `favorites` and
  `wishlist`. Privacy follows the other `/v1/users/{username}` routes: a private profile answers
  `404 not_found` unless the caller is the owner or an approved follower. No proof files are
  returned.

## 2026-12-27 — Website sign-in served by the API

- The website's `/api/auth/*` now forwards to `/v1/auth/*`. Paths, bodies and cookies are unchanged.
- The `/v1/auth/*` rate limits accept the visitor's address from the website in a signed
  `x-grounds-visitor` header. Other callers are limited by `CF-Connecting-IP` as before.

## 2026-12-27 — Connected accounts

- New `DELETE /v1/me/linked-accounts/{provider}` (`google`, `discord`, `apple`) disconnects every
  account of that provider. Optional body `password` or `passkey`, as on the other proof routes;
  without either the sign-in must be under 5 minutes old, else `403 reauthentication_required`.
  Answers `200 { success, provider, disconnected }`, `404 not_found` when not connected,
  `409 last_sign_in_method` when no password, passkey or other provider would remain. The password
  cannot be removed this way (`422 validation_failed`). Shares the proof rate limit.
- New error code `last_sign_in_method`. `DELETE /v1/me/passkeys/:id` also answers it.
- `POST /v1/auth/unlink-account` and `POST /v1/auth/passkey/delete-passkey` answer
  `400 LAST_SIGN_IN_METHOD` for the same reason, and `404 SIGN_IN_METHOD_NOT_FOUND` for an id that
  is not the caller's.
- Provider sign-in no longer joins an existing account that has the same email, verified or not.
  Id-token sign-in (`POST /v1/auth/sign-in/social`) answers `401 { code: "OAUTH_LINK_ERROR",
  message: "An account with this email already exists. Sign in to it, then connect this provider in
  Settings." }`. The web sheet returns `groundsph://auth/callback?error=account_not_linked&state=…`.
  Accounts already connected sign in as before; connecting while signed in still works, with a
  different email too.
- Google now always shows its account chooser and Discord its consent screen.

## 2026-12-26 — Passkey confirmations need an assertion

- `POST /v1/me/confirmations` with `method: "passkey"` now needs
  `passkey: { response, challenge_token }`, from `POST /v1/me/proof/passkey-options`. It used to
  issue a token without checking any passkey. Without a valid assertion the answer is
  `422 validation_failed`.
- `POST /v1/me/confirmations` now shares the rate limit of the other proof routes (10 a minute);
  past it the answer is `429 rate_limited`.

## 2026-12-26 — Fresh proof of identity for dangerous actions

- One proof step covers `DELETE /v1/me`, `POST /v1/me/password`, `POST /v1/me/password/change`,
  `POST /v1/me/passkeys/registration-options`, `POST /v1/me/passkeys` and
  `DELETE /v1/me/passkeys/:id`. It accepts `password`, `passkey`, or a sign-in (any method,
  providers included) under 5 minutes old. Refreshing a token does not renew a sign-in. Without
  proof the answer is `403 reauthentication_required`; a wrong `password` or `passkey` is refused
  however recent the sign-in.
- New `POST /v1/me/proof/passkey-options` returns WebAuthn `options` and a `challenge_token`. Send
  `passkey: { response, challenge_token }` with the assertion; it works once.
- On `POST /v1/me/password/change` the password proof stays `current_password`, now optional; a wrong
  one still answers `422 validation_failed`. On `POST /v1/me/password`, `password` is the new one, so
  only `passkey` or a recent sign-in proves identity.
- These routes, apart from password change (which keeps its own limit), share 10 requests per minute
  per account.

## 2026-12-26 — Password reset by email

- `POST /v1/auth/request-password-reset` `{ email }` is enabled. The reply is the same whether or
  not the email has an account. It emails a link to `<website>/auth/reset-password?token=…`; a
  `redirectTo` in the body is ignored.
- `POST /v1/auth/reset-password` `{ token, newPassword }` works once, within 1 hour. A token that is
  used, expired or unknown answers `400 INVALID_TOKEN`; a password that breaks the rules answers
  `400` naming the rule. Success ends every website session and app sign-in: access tokens are
  revoked and refresh tokens rejected, without affecting sign-ins made afterwards.
- Reset requests are limited to 3 per minute and sign-in to 3 per 10 seconds, per
  `CF-Connecting-IP`.
- A revoked website session is now refused at once (the 15-minute session cookie cache is off).

## 2026-12-26 — Account routes for app sign-ins

All of these accept an app access token or a website session.

- New `POST /v1/me/password/change` with `current_password`, `new_password` and optional
  `revoke_other_sessions`. A wrong current password, a weak new one or an account without a password
  answers `422 validation_failed`. 10 requests per minute.
- New `GET /v1/me/passkeys`, `POST /v1/me/passkeys/registration-options` (optional `name`; returns
  WebAuthn `options` and a `challenge_token`), `POST /v1/me/passkeys` (`response`,
  `challenge_token`, optional `name`) and `DELETE /v1/me/passkeys/:id`.
- New `POST /v1/me/sessions/revoke-others`, answering `{ success, revoked }`.
- `GET /v1/me/sessions` now lists signed-in devices: it includes app sign-ins whose website session
  has ended, and leaves out expired sessions that no app sign-in uses.
- `DELETE /v1/me/sessions/:id` now also ends the app sign-ins made through that session. Their
  access tokens answer `401 session_ended` and their refresh tokens are rejected. Before this, the
  app kept access.
- Connected accounts are read from the existing `GET /v1/me/auth-methods`.

## 2026-12-26 — App Google and Discord sign-in

- New `GET /v1/native-auth/start`, opened in the app's web sheet. Query (all required): `provider`
  (`google` or `discord`), `redirect_uri` (a registered app callback), `state`, `code_challenge`
  and `code_challenge_method=S256`. It redirects to the provider.
- The sheet ends at `redirect_uri` with `code`, `state` and `iss`; the code is exchanged at
  `POST /v1/auth/oauth2/token` with the verifier. A cancelled or failed provider sign-in ends at
  `redirect_uri` with `state` and `error`.
- A missing or malformed parameter, another provider or another redirect address answers `422
  validation_failed`. The route allows 20 requests per minute per client address.

## 2026-12-26 — App access tokens

- Every route that accepts a website session cookie now also accepts
  `Authorization: Bearer <access token>` for a token issued to the registered app client
  (`groundsph-ios`), fixing groundsph/www #148. The token must be unexpired and unrevoked, and its
  owner present and not banned. A request with a bearer token ignores its cookies. The Better Auth
  routes under `/v1/auth/*` are unchanged.
- New `401` error codes: `token_expired` (refresh the access token) and `session_ended` (sign in
  again: the token was revoked, or its owner was deleted or banned). `unauthenticated` still covers a
  missing or unknown token and one issued to another client.
- On routes where signing in is optional, a refused token is treated as anonymous.

## 2026-12-21 — Buy Me a Coffee supporter migration

- New inbound webhook route `POST /v1/inbound/webhooks/buymeacoffee` for Buy Me a Coffee signed
  events. The route verifies `x-signature-sha256` as a hex HMAC-SHA256 of the raw request body
  against `BMC_WEBHOOK_SIGNING_SECRET` in constant time, rejects a missing or invalid signature
  with `401`, records each `event_id` idempotently, and responds `200` for processed, duplicate,
  ignored and `live_mode: false` test events. One-time donations, memberships, recurring
  donations, refunds and cancellations update the provider-neutral supporter ledger and recompute
  Supporter status and the GroundsPH Supporter badge; `membership.paused`, extras, commissions
  and wishlist events are acknowledged without mutation. No Buy Me a Coffee REST API is used.
- `POST /v1/me/supporter/claim` now accepts `email` and its `bmc_email` alias. The supplied email
  must match the signed-in account's email (case-insensitive, trimmed); an omitted email defaults
  to the account email. Response fields are unchanged. `kofi_email` is rejected as a validation
  error.
- **Removed (owner-approved removal, not a deprecation):** the `POST /v1/inbound/webhooks/kofi`
  inbound route and the `kofi_email` claim body field are removed immediately. This is an
  explicit owner-approved exception to the twelve-month-plus-one-app-release deprecation window
  in [api-deprecations.md](api-deprecations.md); Buy Me a Coffee is the only support platform and
  nothing in production calls the Ko-fi route after the switch. Historical Ko-fi supporter
  payments and statuses are preserved.
- `entitlement_source` gains the `buymeacoffee` value (no entitlement rows are written by this
  change), and the account export includes the supporter payment `provider` and
  `external_transaction_id` fields.
- `api/openapi.json` is regenerated: the Ko-fi inbound route and `kofi_email` no longer appear,
  and the Buy Me a Coffee route does.

## 2026-12-19 — v1 API platform

- The standalone Bun + Elysia API is served under `/v1` with a uniform error envelope,
  request/server-time headers, cursor pagination, filtering and sorting conventions, and a
  database-backed rate limiter shared across processes.
- Identity is mounted through Better Auth and the shared auth configuration module; native clients
  use OAuth with PKCE and rotating refresh tokens while web clients use cookie sessions.
- Platform endpoints are published: `/v1/platform/health`, `/v1/platform/readyz`,
  `/v1/platform/meta`, `/v1/platform/version`, `/v1/platform/status`,
  `/v1/platform/flags`, `/v1/platform/client-errors`, `/v1/platform/links/resolve`,
  `/v1/platform/deprecations`, the published error-code list at
  `/v1/errors`, and the admin-only OpenAPI document at `/v1/platform/openapi.json`.
- The public, owner, manage, community, AI, offline-sync, device, account/privacy and on-device
  tool surfaces are available under `/v1`; `manage/*` operations are tagged for client feature
  gating and ownership requirements are declared in the OpenAPI document.
- Entitlements are available at `/v1/me/entitlements`, `/v1/me/entitlements/account-token` and
  `/v1/me/entitlements/attach`, with the App Store Server Notifications V2 webhook at
  `/v1/inbound/webhooks/app-store`.
- The unversioned liveness and readiness endpoints `/healthz` and `/readyz` are deprecated with a
  sunset date of `2027-12-11`; they remain functional as the container/Dokploy health probes until
  then. Use `/v1/platform/health` and `/v1/platform/readyz` for client traffic.
- The API is deployed as the `groundsph-api` Dokploy application from `api/Dockerfile` with the
  repository-root build context; schema migrations run as the scheduled `drizzle-migrations` job.
