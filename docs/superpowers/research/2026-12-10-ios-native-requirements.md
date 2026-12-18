# GroundsPH native iOS: what the API must do, and what must be decided now

Research report, 2026-12-10. Grounded in the current repo (`docs/api-inventory.md`,
`utils/cafe-presence.ts`, `db/schema/*`, `lib/auth.ts`, `app/api/**`) and Apple/Cloudflare
primary docs. Every section separates **[FACT]** (sourced) from **[REC]** (reasoning).

---

## 0. The 14 decisions that cannot be deferred

| # | Decision | Cheap now / expensive later |
|---|---|---|
| 1 | **Bearer tokens**, not cookies: `Authorization: Bearer <token>`, short-lived access + rotating refresh, both in Keychain (shared access group so widget extension can read) | Retrofitting auth transport means rewriting every client call and every server guard |
| 2 | **Registrable domain locked at `grounds.ph`** for passkeys (RP ID) and for `webcredentials:`/`applinks:` associated domains | RP ID is permanent; changing it orphans every registered passkey |
| 3 | **`/v1` URL prefix + additive-only contract + `Sunset`/`Deprecation` headers** | Unversioned APIs cannot be migrated while App Store users sit on old builds |
| 4 | **`sync_version bigserial` + `updated_at` triggers + tombstones** on every syncable table | `updated_at` is currently never bumped on UPDATE (verified) and nothing is ever tombstoned — delta sync is *silently wrong* today |
| 5 | **Cursor (keyset) pagination** everywhere, `(sort_key, id)` tiebreak | Offset pagination cannot be fixed without breaking clients |
| 6 | **Idempotency-Key** on every mutating POST | Duplicate check-ins/reviews/voucher claims from offline retries are unrecoverable |
| 7 | **Error envelope with machine codes** + `request_id` + `retryable` | Clients end up string-matching human messages |
| 8 | **Widget-shaped, precomputed endpoints** (`/v1/widgets/*`) with ETag, not "the app's endpoints" | Widgets have a 40–70 reload/day budget; a chatty widget API is a permanent server-load tax |
| 9 | **Immutable, content-addressed data packs** for offline cafes + offline maps | Snapshot-vs-delta bolted on later means two datasources on the client forever |
| 10 | **The SSE stream is a view over a durable message log**, not the response of record | iOS suspends URLSession in background; if the stream *is* the record, backgrounded generations are lost |
| 11 | **Presence is judged on-device; the server ingests a verdict + evidence**, and reserves room for App Attest | Raw-sample ingest is spoofable and privacy-hostile; retrofitting attestation breaks the payload shape |
| 12 | **StoreKit entitlement model keyed on an `appAccountToken` UUID** from day one (even if you launch with no IAP) | Entitlements purchased before sign-in cannot be attached to an account afterwards |
| 13 | **In-app account deletion** (`DELETE /v1/me`) with a documented retention policy | Guideline 5.1.1(v) blocks submission outright |
| 14 | **Push token table keyed on (user, device, apns_token, env)** + separate widget push tokens | Token churn/backup-restore duplicates make a single-token column unusable |

---

## 1. Auth for a native client

### Facts

- **Better Auth already supports this shape**: the `bearer()` plugin authenticates with
  `Authorization: Bearer <token>` instead of cookies and returns the session token in a
  `set-auth-token` response header on sign-in. ([docs](https://www.better-auth.com/docs/plugins/bearer))
- The repo's current `lib/auth.ts` has no `bearer` plugin; sessions are cookie-based with
  `expiresIn: 7d`, `updateAge: 1d`, and `cookieCache.maxAge: 15m`. `getCurrentUser()` reads
  cookies via `next/headers`, so **nothing in the current surface authenticates a native client**.
- `passkey()` plugin from `@better-auth/passkey` is already installed; `apiKey()` is too.
- iOS native Sign in with Apple returns an **identity JWT, a single-use `authorizationCode`, and
  `state`**, which the server must verify and exchange with Apple; name/email arrive **only on
  first authorization**. ([Apple](https://developer.apple.com/documentation/signinwithapple/authenticating-users-with-sign-in-with-apple))
- Native passkeys use `ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier:)`,
  backed by iCloud Keychain. ([Apple](https://developer.apple.com/documentation/authenticationServices/asauthorizationplatformpublickeycredentialprovider))
- `ASWebAuthenticationSession` shows the user "which domain the app is authenticating with", loads a
  secure embedded browser, and returns the callback URL to the app; the system guarantees only the
  calling app receives it. ([Apple](https://developer.apple.com/documentation/authenticationServices/aswebauthenticationsession))
- **Guideline 4.8** — apps that use a third-party/social login (Google, Discord…) to authenticate the
  primary account must also offer an equivalent option that (a) limits data collection to name+email,
  (b) lets users hide their email, (c) doesn't collect app interactions for ads. The exception is an app
  that *exclusively* uses its own account system. ([Guidelines](https://developer.apple.com/app-store/review/guidelines/))
- Keychain: `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` is required if you want background
  location/widget code to read the token while the device is locked; `WhenUnlocked` does not.

### Recommendations

**Token model.** Keep Better Auth as the identity store (Drizzle adapter is already wired), but put a
token façade in front of it:

```
POST /v1/auth/token        {grant_type: password|apple|oauth_code|passkey, ...}
  -> 200 {access_token, token_type:"Bearer", expires_in:900, refresh_token, refresh_expires_in,
          user:{id, username, avatar, role, is_supporter}, device_id}
POST /v1/auth/token/refresh {refresh_token} -> new pair (single-use rotation)
POST /v1/auth/token/revoke  {refresh_token}
GET  /v1/auth/session        -> {user, scopes, expires_at}   (cheap; validates access token)
GET  /v1/auth/devices        -> sessions/devices for "Sign out everywhere"
DELETE /v1/auth/devices/{id}
DELETE /v1/me               -> account deletion (5.1.1(v))
```

- Access token: **opaque Better Auth session token** (simplest, revocable) or a short-lived JWT. Prefer
  opaque + a 60-second in-process cache: revocation then works instantly, which matters when an account
  is deleted (guideline) or a device is lost.
- Refresh: single-use, rotating, reuse-detection → revoke the whole device family. Never put a refresh
  token in a URL or a WebView.
- **401 semantics that a client can branch on:** `WWW-Authenticate: Bearer error="invalid_token",
  error_description="expired"` plus body code `token_expired` (→ refresh) vs `token_invalid`/`session_revoked`
  (→ force re-login). Anything else on 401 gets mis-retried until the user reinstalls.
- Keychain: Keychain Sharing access group `$(AppIdentifierPrefix)ph.grounds.shared` so the **widget
  extension** and the **notification service extension** can read the token. Items:
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (needs background access).
- **Sign in with Apple (2026 reality check).** Google + Discord are configured in `lib/auth.ts`, so 4.8
  applies and you must ship a qualifying alternative — Sign in with Apple is the only one that trivially
  satisfies all three conditions. Server obligations: fetch and cache Apple's JWKS
  (`https://appleid.apple.com/auth/keys`), verify `iss=https://appleid.apple.com`, `aud` against **both**
  the iOS bundle ID and the web Services ID, `exp`, and the **nonce**; then exchange `authorizationCode`
  at `https://appleid.apple.com/auth/token` (`client_secret` = ES256 JWT signed with your `.p8`,
  ≤6 months). Handle `is_private_email` / `@privaterelay.appleid.com`. Add:
  - `ASAuthorizationAppleIDProvider.getCredentialState` on app launch → if `.revoked`, kill the session.
  - Apple's **server-to-server notification** endpoint (`/v1/webhooks/apple`) for consent revocation and
    private-relay email disabling. The Ko-fi webhook (`app/api/webhooks/kofi/route.ts`) is the pattern
    already in place.
  - Account linking: `accountLinking.trustedProviders` currently lists google/discord — add `apple`, and
    decide the merge rule for "same verified email" (recommend: link only on verified email, never on
    unverified).
- **OAuth (Google/Discord) in the app:** `ASWebAuthenticationSession` with
  `callbackURLScheme: "groundsph"`, authorization-code + **PKCE (S256)**, `state` bound to the session.
  Better Auth must accept the deep-link `callbackURL` — add `groundsph://auth/callback` to
  `trustedOrigins` and to each provider's allowed redirect URIs. Also register a universal-link
  fallback (`https://grounds.ph/auth/callback`) — custom schemes can be hijacked by other apps
  registering the same scheme; universal links cannot.
- **Passkeys:** the RP ID must be a registrable-domain suffix of the app's associated domain, so
  the app needs `webcredentials:grounds.ph` (and/or `webcredentials:api.grounds.ph`) and the server
  endpoints must live on a host under `grounds.ph`. **Freeze RP ID = `grounds.ph` now.** Add
  `GET /v1/auth/passkey/challenge` / `POST /v1/auth/passkey/verify` (registration + assertion) because
  Better Auth's web flow is origin-bound and native requests carry no `Origin`.
- Add a **device identity** independent of the account: `device_id` = `identifierForVendor` + install
  UUID. Needed for anonymous chat quota today (there is no cookie jar), for push, and for
  "sign out this device".
- Rate-limit `/v1/auth/*` per IP+device with `Retry-After`, and return `429` rather than a login form
  error — otherwise a user on a flaky connection sees "wrong password".

---

## 2. Apple platform requirements that shape the backend

### Facts

- **Account deletion in-app is mandatory** for any app that supports account creation:
  "If your app supports account creation, you must also offer account deletion within the app."
  (Guideline 5.1.1(v)) — and the privacy policy must "explain its data retention/deletion policies".
  ([Guidelines](https://developer.apple.com/app-store/review/guidelines/))
- **Privacy manifest** (`PrivacyInfo.xcprivacy`) records (a) data types collected, on all platforms, and
  (b) required-reason API usage on iOS/iPadOS/tvOS/visionOS/watchOS. Required-reason declarations are
  enforced by App Store Connect since 2024-05-01. ([Privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files), [Describing use of required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api))
- **ATT** is only required if you "collect data about people and share it with other companies to track
  them across apps and websites"; it needs `NSUserTrackingUsageDescription` +
  `ATTrackingManager.requestTrackingAuthorization`. Guideline 5.1.2(i) makes the same point.
  ([ATT](https://developer.apple.com/documentation/apptrackingtransparency))
- **APNs**: the device token is unique per device **and per app**, "you can't use the same device token
  for more than one app", it must be re-requested **every launch**, and must **never be cached** because
  it changes on backup restore / reinstall / OS reinstall. Store many tokens per account.
  ([Registering your app with APNs](https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns))
- **WidgetKit push**: `apns-push-type: widgets`, `apns-topic: <bundleID>.push-type.widgets`, body
  `{"aps":{"content-changed":true}}`; registered through `WidgetPushHandler.pushTokenDidChange`, not the
  User Notifications framework; **budgeted and delivered opportunistically**, supplementary to timelines.
  ([Updating widgets with WidgetKit push notifications](https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications))
- **Universal links**: AASA at `https://<domain>/.well-known/apple-app-site-association`, **no
  redirects**, valid TLS, one file per subdomain; since iOS 14 devices fetch it via an Apple CDN, which
  requests it within 24 h and devices re-check roughly weekly.
  ([Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains))
- **StoreKit**: unlocking features/functionality (subscriptions, premium content, "full version") must
  use in-app purchase; license keys and "QR codes" are explicitly banned as unlock mechanisms (3.1.1).
  Physical goods/services consumed outside the app **must** use non-IAP payment (3.1.3(e)). Digital
  gift cards/vouchers redeemable for **digital** goods must use IAP (3.1.2 note). Multiplatform services
  (3.1.3(b)) may let users access web-purchased content **only if the item is also available as IAP in
  the app**. The **"reader" exemption (3.1.3(a)) covers only magazines, newspapers, books, audio, music,
  video** — a cafe directory is not a reader app. Gifts are IAP-free only if 100 % goes to the receiver
  and there is no digital benefit attached (3.2.1(vii)). Non-US storefronts may not include buttons or
  links to external purchase mechanisms; the US storefront is exempt in the current text.
  ([Guidelines](https://developer.apple.com/app-store/review/guidelines/))
- **App Store Server API** is the server-side source of truth for transactions/subscriptions, JWT
  bearer-authenticated, with sandbox base URL `https://api.storekit-sandbox.apple.com/`; there is an
  official cross-language **App Store Server Library**. It supports `appAccountToken`, which you set at
  purchase time to attach a transaction to your own account id.
  ([App Store Server API](https://developer.apple.com/documentation/appstoreserverapi))

### Recommendations

**Account deletion.** `DELETE /v1/me` with re-authentication (password / passkey / recent SIA) and a
body `{reason?, confirm:"DELETE"}`. Behaviour: soft-delete + anonymise immediately (sessions revoked,
push tokens deleted, PII nulled, reviews/check-ins reassigned to a tombstoned user), hard-delete within
a stated window, and keep only what you must (payment records for tax, abuse/moderation records) —
disclose that retention in the privacy policy, because App Review checks the policy text against the
behaviour. Also implement `GET /v1/me/export` (JSON/zip) — cheap now, and it is what makes the privacy
answer believable.

**Privacy manifest / nutrition label.** The app declares what the *server* collects. Map today's schema
to labels now so the app team is not guessing: contact info (email, name), user content (reviews, blog
posts, photos), location (coarse + precise, if check-in is used), identifiers (user id, device id),
usage data (page views, search), diagnostics. **Two server consequences:** (1) location collection must
be separable — the app has to be able to run with "location off" without losing core functionality
(guideline 5.1.1(iv): "provide alternative solutions for users who don't grant consent... offer the
ability to manually enter an address"); (2) your data inventory must be answerable in one place —
expose `GET /v1/meta/privacy` returning `{data_collected:[...], retention:{...}, deletion:{...}}`, or a
static JSON in the repo that both the app and the privacy policy are generated from.

**ATT: do not adopt it.** There is no third-party ad SDK in scope; first-party analytics is not
"tracking". Adding the ATT prompt would cost opt-in rate and require `NSPrivacyTracking=true` plus
declared tracking domains for zero benefit.

**Push.** Tables and endpoints:

```
devices(id, user_id NULL, device_id, platform, app_version, os_version, locale, tz,
        apns_token, apns_env ENUM(sandbox,production), bundle_id, push_enabled,
        created_at, last_seen_at, invalidated_at)
device_topics(device_id, topic)            -- 'blog_new','review_reply','voucher_expiring',...
widget_push_tokens(device_id, kind, token, updated_at)
notification_preferences(user_id, type, channel, enabled)
POST   /v1/devices            (idempotent upsert by (device_id, apns_token))
PATCH  /v1/devices/{id}       (locale/tz/prefs/app_version)
DELETE /v1/devices/{id}       (sign-out / user disables push)
PUT    /v1/devices/{id}/widget-push   {kind, token}
```

Server-side rules that must be designed in now: prune on APNs `410 Unregistered` / `BadDeviceToken`
(and retry prod↔sandbox on `BadEnvironmentKeyInToken`); keep `apns-collapse-id` per logical event
(e.g. `cafe:{id}:new-review`) so a busy cafe doesn't spam; use `thread-id` for grouping; always send a
`deep_link` field in the custom payload (`{"aps":{...},"grounds":{"type":"cafe","slug":"..."}}`) so the
app never has to parse URLs out of human text; add `mutable-content: 1` **only** if you will support a
Notification Service Extension (image attachments, per-notification decryption, silent refresh).
Silent pushes (`content-available: 1`, `apns-push-type: background`, priority 5) are **budgeted and
throttled by iOS** — never rely on them for correctness, only for "there's new data, sync now".

**StoreKit: the actual answer for a cafe directory.**
- No IAP is required for the *core app* — it is free content.
- **Ko-fi supporter status must not be purchasable inside the app on a non-US storefront.** GroundsPH
  targets the Philippines, so: (a) show supporter status read-only with no purchase CTA, or (b) add an
  auto-renewable IAP subscription "Grounds Supporter" and honour the web/Ko-fi purchase only as an
  *alternative* entitlement for accounts that already have it (3.1.3(b) allows this **only because** the
  item is also available as IAP in-app). Anything less — e.g. "buy on Ko-fi to unlock badges" with a
  link — is a 3.1.1 rejection.
- Cafe vouchers/discount campaigns are **physical-world services** → they must use your own payment
  flow, not IAP (3.1.3(e)); do not put them behind IAP.
- Even if you ship v1 with zero IAP, build the entitlement table as
  `entitlements(user_id, product_id, source ENUM(web, iap, kofi, admin), app_account_token UUID NULL,
  original_transaction_id NULL, expires_at, revoked_at)` **now**, and have the app send
  `appAccountToken` = a server-issued UUID at purchase time. Then add
  `POST /v1/webhooks/appstore` (App Store Server Notifications V2, JWS-verified) plus
  `GET /v1/entitlements` — a day of work later, impossible to reconcile later.

**Universal links / deep links.** Host AASA on **both** `grounds.ph` and `www.grounds.ph` (each
subdomain needs its own file), served with `Content-Type: application/json`, status 200, no redirect.
Today the site redirects/lives behind Cloudflare + Dokploy; add an explicit Next/Bun route handler for
`/.well-known/apple-app-site-association` and verify with `curl -I` that no 301/302 is introduced.
Add server-side deep-link resolution so notifications and widgets can reference a stable short form:
`GET /v1/links/resolve?url=https://grounds.ph/cafes/x` → `{type:"cafe", slug:"x", params:{}}`.
That makes the app's `onOpenURL` handler trivial and lets you change URL shapes without app releases.

---

## 3. API shape requirements coming from iOS specifically

### Facts

- `URLSession` is the only sanctioned stack (ATS applies to it and not to raw sockets), and it is
  aggressive about reuse: one HTTP/2 connection per host, 6 concurrent streams on HTTP/1.1.
- Cloudflare in front of the API imposes: **Proxy Read Timeout 125 s → 524**, **Proxy Write Timeout
  30 s → 524 (not configurable)**, TCP request-ack 90 s, proxy idle 900 s, URL 16 KB, request/response
  headers 128 KB, and a **100 MB request body cap on Free/Pro**. ([Connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/), [413](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/))
- Background `URLSession` **can only upload from a file**, only HTTP/HTTPS, follows redirects
  unconditionally, and is rate-limited when the app is relaunched to service it. ([Downloading files in the background](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background))

### Recommendations

**Pagination — cursor, always.** Response shape:

```json
{ "data": [ ... ],
  "page": { "next_cursor": "eyJrIjoiMjAyNi0xMi0wMVQwMDowMDowMFoiLCJpIjoiLi4uIn0", "has_more": true, "limit": 40 },
  "meta": { "request_id": "...", "server_time": "2026-12-10T16:55:58Z" } }
```

Cursor is an opaque base64 of `{k: sort_value, i: id, d: direction}`; the server rejects a cursor whose
sort key doesn't match the requested `sort`. Keyset on `(sort_value, id)` only; never `OFFSET`. Offset
stays available for admin CSV export, behind a separate endpoint.

**Stable sorting.** Every list endpoint declares `sort` from a closed enum (`recommended|rating|reviews|
distance|updated|newest`) and always tiebreaks on `id`. `updated` is included as an *admin/sync* sort
only — a mutated row must never reorder a user's list mid-scroll. Distance sorts require `lat`/`lng` and
must be deterministic at equal distance.

**Delta sync.** Do not bolt this on later:

```
GET /v1/sync/cafes?since=<token>&limit=500
 -> 200 { "changes": [ {id, slug, name, lat, lng, city, province, price_level, is_chain,
                        is_published, thumbnail_hash, rating, review_count, sync_version} ],
          "deleted": ["<id>", ...],     // tombstones
          "next_since": "v:88213", "has_more": false, "server_time": "..." }
```

Token = `v:<bigint>` from a per-table `sync_version`. To make that possible, the schema needs three
things it does not have (verified in `db/schema/tables.ts`):

1. `$onUpdate(() => new Date())` on `updated_at` (only `db/schema/auth.ts` has it today; `cafes.updatedAt`
   has `defaultNow()` only, so **`updated_at` is stale forever after the first update**), or better a
   DB trigger `set_updated_at()` so raw SQL/admin edits are captured too;
2. a `sync_version bigint` bumped by the same trigger, indexed;
3. a `tombstones(entity, id, deleted_at, sync_version)` table (today `cafes.isPublished=false` is the
   only "delete", and nothing distinguishes unpublished from hidden from test rows).

**Caching.** Every GET returns a strong `ETag` (hash of the serialized body + user scope) and honours
`If-None-Match` → `304` with no body. Public catalogue data: `Cache-Control: public, s-maxage=300,
stale-while-revalidate=86400`. Authenticated data: `private, max-age=0, must-revalidate` + `Vary:
Authorization` (critical: on Cloudflare a missing `Vary`/`private` on authed JSON is a cross-user cache
poisoning incident). Add `?since=` variants that answer `304` from a cheap index lookup.

**Idempotency.** `Idempotency-Key: <client UUID>` on POST/PATCH; store `(key, user_id, endpoint,
request_hash) → status+body` for 24–72 h; identical replay returns the stored response, differing body
returns `409 idempotency_key_reused`. Required for: check-ins, reviews, voucher claim, cafe submission,
upload completion, device registration, chat message creation.

**Versioning.** `/v1/**`. Additive-only within a major version: new fields, new endpoints, new enum
values the client must tolerate (publish an `enums` block in `/v1/meta` so the client can validate).
Never change a field's meaning or type. Deprecation: `Deprecation: true` + `Sunset: <HTTP-date>`
(RFC 8594/9745) headers, a public changelog, and a **minimum 12 months + one app-release cycle** window
because iOS users don't update.

**Error envelope.**

```json
{ "error": { "code": "cafe_not_found",
             "message": "No cafe with that slug.",
             "details": { "slug": "x" },
             "retryable": false },
  "request_id": "req_01J...", "server_time": "..." }
```

Status codes carry the class, `code` carries the meaning. A published code list is part of the contract
(`unauthorized`, `token_expired`, `forbidden`, `not_found`, `validation_failed` + per-field `details`,
`rate_limited`, `quota_exhausted`, `conflict`, `precondition_failed`, `payload_too_large`,
`unsupported_media_type`, `app_version_unsupported`, `maintenance`, `internal`).

**Rate limits.** `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` (IETF draft names; also
emit `X-RateLimit-*` for older clients), plus `Retry-After` on `429`/`503`. Bucket by user, then device,
then IP — IP alone punishes PH carrier-grade NAT (thousands of users behind one CGNAT IP).

**Timeouts / retries.** Document: client `timeoutIntervalForRequest = 30 s`, `timeoutIntervalForResource
= 120 s`; server p99 target < 500 ms for reads. Retry only GET/idempotent writes, exponential backoff
with full jitter, and always honour `Retry-After`. Make `GET /v1/meta` the cheapest possible call
(~1 KB, cached) for connectivity probing.

**Offline queue & conflict resolution.** Client mints `client_mutation_id` (UUIDv7) per queued write and
replays in order with `Idempotency-Key` = that id. Server responses must be idempotent and re-orderable.
For scalar fields use optimistic concurrency: `PATCH` with `If-Match: <etag>`; mismatch → `412` with the
current representation in the body so the app can show a diff. For collections (a user's cafe
collections, crawl ordering) model operations, not documents: `POST /v1/collections/{id}/ops` with
`{ops:[{op:"add",cafe_id,position,client_op_id}, {op:"remove",...}], base_revision: 7}` → server applies
commutatively where possible and returns the new `revision`. Last-write-wins on whole documents will
silently delete cafes from a user's collection.

**Image upload.** `POST /api/storage/upload` (multipart) will *not* work reliably from a phone:
Cloudflare's **30 s proxy write timeout** kills a 6 MB photo on 3G, and there is no resumption. The repo's
"no presigned URLs" rule is a web-era decision (all uploads proxied through Next) — correct for the web,
wrong for native. Two-phase direct-to-R2:

```
POST /v1/uploads  {purpose:"cafe_photo"|"review_photo"|"avatar"|"menu_scan"|"claim_proof",
                   filename, content_type, size, cafe_id?, checksum_sha256}
 -> 201 { upload_id, method:"PUT", url:"https://<r2-presigned>", headers:{...},
          object_key, expires_at, max_bytes }
POST /v1/uploads/{id}/complete  {checksum_sha256}
 -> 200 { object_key, public_url, variants:{thumb,card,full}, status:"scanning"|"ready"|"rejected" }
```

Server must **re-validate on completion** (HEAD the object, check size/content-type, magic-byte sniff —
`validateFile` already exists in `utils/storage`), so the presigned URL is not a trust boundary. This also
unlocks `URLSession.uploadTask(with:fromFile:)` in a **background session** (file-only, per [Facts](#3-api-shape-requirements-coming-from-ios-specifically)),
which is what makes image uploads survive app suspension. Multipart remains supported for small
`avatar`/`claim_proof` uploads only.

**One more iOS-specific shape rule:** return everything a screen needs in one round trip. PH mobile RTT
is 80–300 ms; a detail screen that fans out to 6 requests is 1.5 s of latency before first paint. Design
`GET /v1/cafes/{slug}?include=menu,rating,my_state,active_campaigns` rather than chatty micro-resources,
and let widgets use `/v1/widgets/*` for the same reason.

---

## 4. Widgets

### Facts

- WidgetKit gives each widget instance a **24-hour budget**. For a frequently viewed widget a day
  typically allows **40–70 reloads** (~one every 15–60 min); the window is tuned to usage and doesn't
  reset at midnight. Budget is per widget instance. ([Keeping a widget up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date))
- Budget-free cases: the containing app is in the foreground, an audio/navigation session is active,
  the widget runs an App Intent, the locale/Dynamic Type changes, and **a significant location change
  for widgets that use Location Services** (applied when the widget is next viewed).
- Timeline entries should be **at least ~5 minutes apart** and WidgetKit "imposes a minimum amount of
  time before it reloads". Prefer many future entries over frequent reloads.
- `WidgetCenter.shared.reloadTimelines(ofKind:)` / `reloadAllTimelines()` from the app or extension is
  the intended "push-free" refresh; WidgetKit push (`content-changed: true`, topic
  `<bundle>.push-type.widgets`) is **also budgeted and opportunistic**.
- Widget network access must go through `URLSession`; for work that outlives the extension, use a
  **background** URLSession and `onBackgroundURLSessionEvents`.

### Recommendations

- **One bundle endpoint per widget, not "the app endpoints".** Four widgets × 40–70 reloads = up to
  ~280 requests/user/day. Design for that as a *cost*:

```
GET /v1/widgets/home?tz=Asia/Manila
 -> ETag; Cache-Control: private, max-age=900
 -> { "server_time": "...",
      "daily":   { "date":"2026-12-10", "cafe":{slug,name,city,thumbnail_url,rating,price_level}, "why":"..." },
      "leaderboard": [ {rank,cafe:{slug,name,rating},delta} x3 ],
      "activity":    [ {user:{username,avatar_url}, cafe:{slug,name}, action:"checkin", at} x3 ] }
GET /v1/widgets/journey      -> { visited, reviews, badges, streak, next_milestone }
GET /v1/widgets/blogs        -> [ {slug,title,cover_url,published_at} x3 ]
GET /v1/widgets/daily?days=5 -> [ {date, cafe{...}} x5 ]     // fill a 5-entry timeline in ONE request
GET /v1/widgets/nearby?lat=&lng=  -> [ {slug,name,distance_m} x3 ]
```

- **Precompute, don't compute.** A `widget_snapshots(user_id, kind, payload jsonb, etag, computed_at,
  valid_until)` row materialised by the existing daily cron (`app/api/cron/daily/route.ts`) turns the
  widget endpoint into an ETag-and-return. The daily-recommendation and leaderboard parts are identical
  for all users — serve those from a shared, CDN-cacheable `/v1/widgets/public/*` and keep only the
  personal slice private. This is the difference between 280 cheap reads and 280 aggregations per user.
- **Return multi-day payloads** (`?days=5`) so the widget's timeline has 5 entries and doesn't need a
  reload per day. That alone can cut reloads by ~5×.
- **Payload ceilings.** Aim ≤2–3 KB per widget JSON. Never make the widget download images: the app
  writes a thumbnail cache into the App Group container (`group.ph.grounds`) and the widget reads it.
  Widget extensions are memory-constrained and their networking is budgeted.
- **Location widget is the cheap win:** "nearby cafes" reloads are budget-free after a significant
  location change; the extension resolves location itself (`NSWidgetUsesLocation`), then calls
  `GET /v1/widgets/nearby`. Server side that's just the existing `getCafesInBounds`/`getNearbyCafes`
  query behind a cache.
- **Widget push is optional and budgeted** — use it for the "daily recommended cafe changed" and
  "you got a badge" cases only, with `apns-collapse-id` so a burst collapses to one reload.
- Add `kind` to every payload (`{"kind":"home","v":1}`) so a widget written against v1 can ignore
  additions, and add `/v1/meta` field `widget_min_app_version`.

---

## 5. Offline: cafe details, collections, and an offline map

### Facts

- Background downloads are **file-based**, resumable by the system, rate-limited on relaunch, and
  `isDiscretionary` defers them to charging/Wi-Fi. ([Facts above](#3-api-shape-requirements-coming-from-ios-specifically))
- Cloudflare caches objects up to **512 MB** (Free/Pro/Business), 5 GB Enterprise, and Cache API
  objects are capped at 512 MB. ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/))
- Widget/offline presence needs cafe coordinates locally — the same index pack solves "are you here?"
  without a network round trip.

### Recommendations

**Two tiers, both immutable and content-addressed.**

*Tier 1 — compact index (always downloaded, enables offline map POIs, offline presence, offline search).*

```
GET /v1/packs/cafes/manifest
 -> { "pack_version":"2026-12-10T00:00:00Z-0007",
      "schema_version": 3, "generated_at": "...", "count": 3127,
      "url":"https://cdn.grounds.ph/packs/cafes/2026-12-10-0007.index.json.br",
      "bytes": 118_412, "sha256":"...", "format":"json"|"sqlite"|"cbor",
      "min_app_version":"2.0.0",
      "deltas": [ {"from":"...-0006","url":"...","bytes":9_120,"sha256":"..."} ] }
```

Row shape (short keys, integer surrogate ids instead of 36-char UUIDs, `updated_at` as epoch seconds):

```json
{"i":8241,"s":"kapihan-ni-kuya","n":"Kapihan ni Kuya","la":14.5995,"ln":120.9842,
 "c":"Makati","p":"Metro Manila","pl":1,"ch":0,"t":"a91f","u":1765400000}
```

Size arithmetic (to be confirmed by `SELECT count(*) FROM cafes WHERE is_published AND NOT is_test`):
~150 B/row as above → **~450 KB JSON for 3,000 cafes, ~90–110 KB brotli**. A SQLite pack is comparable or
smaller and is the better client format (queryable, indexable, incremental `ATTACH` apply). Deliver
**both**: `format=json` for the widget extension / simple clients, `format=sqlite` for the app.

*Tier 2 — detail pack (opt-in "save offline").* Full cafe records with description, hours, socials,
gallery URLs, menu items: ~1.5–4.5 KB/row → **~5–14 MB JSON for 3,000 cafes, ~2–3 MB brotli**,
comfortably under the Cloudflare cache limit. Serve it as per-region packs (`region=luzon|visayas|
mindanao|ncr`) so a user in Cebu doesn't download Mindanao.

**Delta, not snapshot.** Two complementary mechanisms, both required:
1. **Pack deltas** — append-only immutable delta files, `from → to`; the app applies them in order and
   refuses gaps (then falls back to a full pack). Version = monotonically increasing `NNNN`.
2. **Live sync** — `/v1/sync/cafes?since=` for anything the user *interacts with* (collections, saved
   cafes, own reviews), which must reflect within seconds, not within a pack cycle.

**Collections offline.** `GET /v1/me/collections?include=cafes&etag=` plus a `revision` per collection;
the app stores the collection and its member cafe rows locally (referencing the index pack by id) so a
saved collection renders with zero network. Writes queue as ops (§3) and reconcile with `revision`.

**Deletes must travel.** A pack without tombstones resurrects deleted cafes offline forever. Include
`d:[ids]` in each delta and keep tombstones for ≥90 days.

**Map: the API must NOT serve tiles.** Map tiles are a different problem with a different cache
profile: vector tiles need `Range` requests, `ETag`, immutable versioning and CDN caching, and a
Philippines-wide offline extract is large. Concrete guidance:
- Basemap: MapLibre + PMTiles/MBTiles, hosted on R2 behind the CDN (or a tile provider with an offline
  licence — check the licence before shipping, this is the most common trap).
- Offline extract sizing: PH at z0–14 vector ≈ hundreds of MB to >1 GB; **z0–12 + POI layer ≈ tens of
  MB** and is what a directory app actually needs. Ship per-region packs, versioned exactly like the
  cafe packs (`GET /v1/packs/maps/manifest` → region, zoom range, bytes, sha256, url).
- The API supplies **data, not cartography**: `GET /v1/cafes/map?bbox=&zoom=&filters=` (already exists as
  `getCafesInBounds`) returning pre-clustered points above z12 and full rows below it, plus
  `GET /v1/cafes/geohash/{prefix}` for offline-style tile-aligned paging.
- Decide now whether the offline map pack is served by *this* API (recommended: yes for the manifest and
  the version bookkeeping; no for the bytes — those go to `cdn.grounds.ph` so a slow API request never
  blocks a 40 MB download).

**Versioning rule for packs.** `schema_version` is separate from `pack_version`. A client refuses a pack
whose `schema_version` it doesn't understand and asks the API for `min_app_version`-appropriate data.
Content-addressing (`sha256` in a URL path) means CDN caching is trivially correct and rollbacks are free:
just republish the previous manifest.

---

## 6. Streaming (AI chat + OCR), and on-device grounding

### Facts

- Foundation has **no EventSource type**; the supported way to consume SSE is
  `URLSession.bytes(for:)`, which "delivers an asynchronous sequence of bytes" so you can process the
  transfer while it is underway (and `AsyncBytes` exposes `.lines`/`.characters`). The
  buffer-everything alternative is `data(for:)`, which is fatal for a token stream.
  ([bytes(for:delegate:)](https://developer.apple.com/documentation/foundation/urlsession/bytes(for:delegate:)))
- `URLSessionWebSocketTask` exists (iOS 13+) and is fully native if you prefer WS.
  ([URLSessionWebSocketTask](https://developer.apple.com/documentation/foundation/urlsessionwebsockettask))
- Background sessions **cannot** stream: they are file-transfer sessions run by another process. When the
  app is suspended, an in-flight foreground stream dies.
- Cloudflare's Proxy Read Timeout is **125 s** and its Proxy Write Timeout **30 s**; both return `524`.
  An SSE stream that pauses longer than the read timeout is at risk, and Cloudflare does not compress
  `text/event-stream` — but any middleware that *does* gzip it will buffer it.
- **Bun.serve closes connections after 10 s of inactivity by default** (`idleTimeout`), which will kill a
  token stream during a model's thinking pause. ([Bun HTTP](https://bun.sh/docs/api/http))
- Foundation Models (`LanguageModelSession`) supports **tool calling**: a `Tool` with `@Generable`
  Arguments + `call(arguments:)` that can "make a web request to get additional information", and the
  model may call tools **multiple times in parallel**. Sessions are single-request-at-a-time.
  ([Tool calling](https://developer.apple.com/documentation/foundationmodels/expanding-generation-with-tool-calling))
- The on-device model is strong at summarisation/entity extraction/classification and explicitly **weak
  at math, code, and multi-step logical reasoning** — so it needs grounded data, not reasoning help.
  ([Foundation Models](https://developer.apple.com/documentation/foundationmodels/generating-content-and-performing-tasks-with-foundation-models))
- The existing chat quota is `MAX_USAGE = 30` per 7-day window keyed on `sessionId`
  (`utils/chat-rate-limit.ts`), where the session id is the user id or a cookie-derived session.

### Recommendations

**SSE, not WebSocket** — for chat and OCR. Reasons: one-way, resumable with `Last-Event-ID`, rides
HTTP/2 multiplexing, survives Cloudflare without a special upgrade path, and is trivially debuggable
with `curl -N`. Use WebSocket only if you later need bidirectional mid-generation control (stop/interject).

**The stream must be a view over a durable log.** Architecture:

```
POST /v1/chat/messages        -> 202 {message_id, conversation_id, stream: "/v1/chat/stream/{message_id}"}
GET  /v1/chat/stream/{message_id}  (SSE, resumable, Last-Event-ID)
GET  /v1/chat/messages?conversation_id=&since=<id>   -> catch-up after suspension
```

- Generation runs in a **detached server task** writing assistant deltas to DB (or Redis) as they
  arrive, and completes usage accounting there. If the client disconnects (backgrounded, tunnel drop,
  cellular handoff), generation finishes and the message is there when the app returns. Today's
  implementation streams and persists in the same request lifecycle (`app/api/chat/stream/route.ts`
  calls `incrementChatUsage`/`endConversation` inside `start()`), so a cancelled connection can leave
  a half-written conversation and unmetered usage. **This is a correctness bug that becomes a user-visible
  bug on mobile.**
- Emit `id:` on every event, a `: ping` comment every 10–15 s (keeps intermediaries and Bun's
  `idleTimeout` from closing the socket), and `retry: 2000`. On reconnect send `Last-Event-ID`; the server
  replays from its log. Terminate with a named `done` event carrying `{remaining, message_id, usage}`.
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-store`, `X-Accel-Buffering: no`,
  `Connection: keep-alive`, and **explicitly disable gzip/compression for this route** (Elysia's compress
  plugin, Next's compression, Cloudflare auto-minify).
- Do not put the auth token in the query string for SSE (it lands in logs). Use the `Authorization`
  header — `URLSession.bytes(for: request)` supports it.

**OCR.** `POST /api/ocr/stream` currently accepts `imageBase64` in JSON: 33 % size inflation, a huge
in-memory spike on device, and it fights Cloudflare's 30 s write timeout. Replace with
`POST /v1/uploads {purpose:"menu_scan"}` → presigned PUT → `POST /v1/ocr/jobs {object_key, cafe_id}` →
`202 {job_id}` → SSE `GET /v1/ocr/jobs/{id}/stream` (or `GET .../jobs/{id}` polling every 1–2 s, which is
perfectly adequate and more robust on mobile). Streaming partial *menu items* is a nice-to-have; nobody
needs sub-100 ms OCR latency.

**On-device model grounding — the API shape that unlocks it.** The on-device model calls *tools*, so
expose tool-shaped endpoints that are cheap, cacheable, and return LLM-friendly compact JSON:

```
GET /v1/tools/search/cafes?q=&lat=&lng=&limit=8   -> [ {slug,name,city,rating,price,open_now,tags} ]
GET /v1/tools/cafes/{slug}                        -> compact cafe summary (~200 tokens)
GET /v1/tools/menu/search?q=&limit=10             -> [ {cafe_slug,item,price} ]
GET /v1/tools/nearby?lat=&lng=&radius=1000        -> [ {slug,name,distance_m} ]
GET /v1/tools/blogs/search?q=&limit=5             -> [ {slug,title,excerpt,published_at} ]
```

Design constraints for these: short field names, no HTML/markdown, absolute URLs only, `limit` capped at
10 (context window!), stable ordering, ETag. Because the on-device model may call several tools in
parallel, these must be cheap and independently cacheable. Also ship a **local tool** implementation in
the app backed by the offline SQLite pack, so grounding works with no network at all — the server tools
are the fallback for freshness, not the primary path.

**Chat quota modelling.** Replace `sessionId` rate limiting with a first-class counter:

```
usage_counters(subject_type ENUM(user,device,ip), subject_id, feature, window_start, used, limit)
GET  /v1/chat/usage  -> {limit, used, remaining, window:"rolling_7d", resets_at, scope:"server"}
```
- Scope is **`server`**: on-device chat is unlimited and must never consult the quota. Say so in the UI
  copy so the asymmetry reads as a feature, not a paywall.
- Anonymous users get a device-scoped small quota (identifierForVendor + install UUID) rather than a
  cookie, and it must not be resettable by reinstall abuse — bind it to a DeviceCheck bit
  (`DCDevice.current.generateToken`) if abuse appears.
- `429` carries `Retry-After` and `code: "quota_exhausted"` with a distinct code from `rate_limited`
  (transient), because the app's UX differs: one shows "try later", one shows "unlimited on-device".
- Server chat should be told what the client already knows: accept `client_context` (on-device transcript
  summary, last N turns, current screen) so the server model doesn't need a second round trip.

---

## 7. Location: presence, background sampling, and anti-spoofing

### Facts (current implementation)

`utils/cafe-presence.ts` is a pure, well-specified judgement: presence radius 100 m, max accuracy 60 m,
dwell ≥90 s, two-sample agreement ≤50 m, net displacement ≤50 m, speed ≤1.4 m/s, 7-day dismissal TTL,
one prompt per cafe per **Philippine** day. `hooks/useCafePresence.ts` samples
`navigator.geolocation.watchPosition` every 15 s, keeps ≤40 samples in memory, and only prompts while
the page is visible. The prompt is advisory — the user still taps to check in.

### Facts (iOS)

- `allowsBackgroundLocationUpdates = true` requires `UIBackgroundModes: [location]` in Info.plist;
  **omitting it is a fatal error that terminates the app**, and while true Core Location keeps the app
  running and shows the blue/location indicator. ([allowsBackgroundLocationUpdates](https://developer.apple.com/documentation/corelocation/cllocationmanager/allowsbackgroundlocationupdates))
- Widgets that use location reload **budget-free after a significant location change**, once the user's
  permission includes "While Using App or Widgets" (widgets get up to 15 min of location access after
  a widget was last viewed). ([Principles of great widgets](https://developer.apple.com/videos/play/wwdc2021/10048/))
- Always-authorization is needed for visit/significant-change monitoring; App Review asks why, and
  guideline 5.1.1(iv) requires a graceful path when the user declines location.

### Recommendations

**Move the judgement to the client; keep the server as an auditor.** Port `cafe-presence.ts` to Swift as
a shared, unit-tested module (the file is already pure — that was the right call). Then the ingest
payload is a *verdict with evidence*, not a raw trace:

```
POST /v1/presence/sessions        (Idempotency-Key required)
{ "session_id":"<client uuid>",           // dedupe across retries/background relaunches
  "cafe_id":"...", "cafe_slug":"...",
  "started_at":"...", "ended_at":"...",
  "decision":"prompted"|"dismissed"|"not_present",
  "evidence": { "sample_count": 6, "min_distance_m": 21.4, "max_accuracy_m": 12.0,
                "net_displacement_m": 9.1, "max_speed_mps": 0.3, "dwell_s": 94 },
  "source": "visit"|"significant_change"|"continuous",
  "app_attest": { "key_id":"...", "assertion":"base64", "client_data_hash":"..." }  // optional in v1
}
-> 201 { "prompt": true, "checkin_token": "...", "expires_at": "..." }
POST /v1/checkins  { "cafe_id", "checkin_token", "companions":[ids], "visited_at" }
```

The `checkin_token` pattern matters: presence yields a short-lived, single-use token that the actual
check-in must present, so a check-in cannot be minted by an attacker who only knows a cafe id, and the
two-step flow is idempotent and queueable offline.

**Sampling strategy (battery budget).** Three tiers, chosen by the client and recorded in `source`:
1. `CLVisit` (`startMonitoringVisits`) — arrival/departure with generous accuracy and **no blue bar**;
   this maps almost exactly onto "dwell ≥ 90 s at a place" and is the primary signal. Event-driven →
   negligible battery.
2. Significant location change — ~500 m granularity every ~5 min, low power, relaunches the app even if
   terminated; useful to *wake* and confirm, insufficient alone to prove a 90 m dwell.
3. Continuous (`startUpdatingLocation` + `allowsBackgroundLocationUpdates`) — only while the app is in
   the foreground on the map/cafe screen, or under an explicit "Precise check-ins" toggle; this is the
   only one that shows the blue indicator, so never leave it on.
Batching: `POST /v1/presence/samples {samples:[{lat,lng,acc,ts,src}]}` (≤200, gzipped) as the fallback
when a session can't be judged on device; server stores them as evidence only, never recomputes prompts
from them (a PHP day of samples for every user is a privacy liability you don't want to hold).

**Anti-spoofing: be honest that nothing on-device is trustworthy.** Layered defences, cheapest first:
1. `CLLocation.sourceInformation.isSimulatedBySoftware` / `isProducedByAccessory` (iOS 15+) — reject
   outright. Trivially bypassable, so it is a filter, not a defence.
2. Server-side plausibility: `ended_at - started_at` vs dwelling claim; distance between consecutive
   sessions vs elapsed time (speed > ~900 km/h → impossible travel → flag, never hard-block); cafe
   coordinates come from *your* DB, not the client; `checkin_token` single-use and bound to
   `(user, cafe, session_id, expires_at ≤ 10 min)`.
3. **DeviceCheck / App Attest is the only real defence**: `DCAppAttestService.attestKey` once per install,
   then `generateAssertion` per presence submission; the server verifies the assertion against Apple's
   attestation root and a server-supplied challenge. Design the payload to carry an optional
   `app_attest` object **now** so you can turn enforcement on server-side (a feature flag) without an app
   release. This is the single highest-leverage anti-spoofing decision available, and it is free today.
4. Rate limits & anomaly budgets: N presence sessions/day/device, M check-ins/day/cafe, and a
   server-side "review before leaderboard credit" path for suspicious sessions — leaderboards and
   badges are the actual incentive to spoof.

**Privacy.** Always-location needs a stated purpose string plus an in-app explainer screen; add
`GET /v1/meta/location-policy` returning `{precise_required:false, retention_days:30, can_disable:true}`
so the app can adapt copy without a release, and give users a "keep my location history off" that only
submits verdicts (no coordinates) — the server must accept that (all evidence fields optional).

---

## 8. Which existing server actions are unusable from a native client, and why

Verified against the repo (`grep` over `app/api/actions/**`, `app/api/**/route.ts`).

| Mechanism | Where it appears | Why a native client cannot use it |
|---|---|---|
| **Server Actions** (`"use server"`, ~180 functions in 47 files) | all of `app/api/actions/**` | Not an API. The client posts to the *current RSC URL* with a `Next-Action: <encrypted action id>` header and a React-specific multipart/flight body; the id is build-generated and changes every deploy. There is no stable wire contract to code against. |
| **Cookie session** | `lib/auth.ts` (`cookieCache`, 7-day session); `getCurrentUser()` via `next/headers` | Native has no shared cookie jar with a browser; URLSession's cookie store is per-install and invisible to the widget extension. Every action is therefore `401` for an app. |
| **`revalidatePath()`** | 20 files under `app/api/actions/**` | RSC cache invalidation. Meaningless to a native client, which needs `ETag`/sync instead. If mutated state is only correct after revalidation, the app will show stale data with no way to know. |
| **`redirect()` / redirect-only routes** | `app/api/discount/claim/[campaignId]/route.ts` (302 to `/profile/vouchers?claim=`) | A native client following a redirect to an HTML page gets a login wall. Needs `POST /v1/campaigns/{id}/claim` → JSON. |
| **`cookies()` / `headers()` writes** | `utils/chat-session.ts` (`getOrCreateChatSessionId`) | Session identity via `Set-Cookie` doesn't exist for the app; chat quota must key on user/device id (§6). |
| **`FormData`-only endpoints** | `app/api/storage/upload/route.ts`, `submitCafe(formData, ...)` | Technically sendable via `URLSession` multipart, but: no resumption, no background upload (background sessions upload **from file** only), and Cloudflare's 30 s write timeout kills large mobile uploads. Replace with presigned PUT + completion (§3). |
| **HTML/RSC fragments as responses** | all `page.tsx` data fetching | The app cannot parse flight payloads; anything a page renders must have a JSON endpoint, or the app duplicates query logic. |
| **Relative URL fetches** | `utils/chat-stream-client.ts` (`fetch("/api/chat/stream")`), `utils/ocr-stream-client.ts`, `components/layout/*` | Implies the client is on the same origin. Native must be given the base URL via `/v1/meta` (`api_base`, `cdn_base`), never hardcoded. |
| **`base64` image bodies** | `app/api/ocr/stream/route.ts` (`imageBase64`) | 33 % inflation + memory spike on device + head-of-line blocking on the 30 s write timeout. |
| **CSRF / Origin checks, `trustedOrigins`** | `lib/auth.ts` (`trustedOrigins: [NEXT_PUBLIC_APP_URL]`) | Native requests carry no `Origin`; Better Auth will reject or behave inconsistently. Needs an explicit native auth surface. |
| **Anonymous-by-cookie quotas** | `utils/chat-rate-limit.ts` keyed on `sessionId` | No cookie ⇒ the "session" is nobody, so every anonymous native user shares/resets a quota. |
| **IP geolocation from request headers** | `app/api/actions/location.ts` (`getLocationFromIP`) | Works through the tunnel only if `CF-Connecting-IP`/`X-Forwarded-For` are preserved; and the app must not use IP as a presence signal (the current code already refuses `source === "ip"` — keep that rule). |

**What *is* usable as-is:** the 11 `route.ts` handlers with real request/response semantics
(`/api/chat/stream`, `/api/ocr/stream`, `/api/storage/upload`, `/api/chat-status`,
`/api/webhooks/kofi`, `/api/cron/daily`, `/api/profile/[userId]`, `/api/analytics/page-view`) —
these are the templates for the new API, though each needs the changes above.

---

## 9. Capabilities that do not exist in the backend at all

Grouped; each is required by the listed screen or platform rule. Nothing here exists today (verified by
grep: no `device_token`/`apns`/`push` code, no `deleteAccount`, no sync/pack endpoints, no `/v1`).

**A. Identity & session**
`POST /v1/auth/token`, `/token/refresh`, `/token/revoke`; `GET /v1/auth/session`; `GET|DELETE /v1/auth/devices`;
`DELETE /v1/me` (§2); `GET /v1/me/export`; `POST /v1/auth/apple` + `POST /v1/webhooks/apple`;
`POST /v1/auth/passkey/challenge|verify`; deep-link OAuth callback registration.

**B. Client infrastructure** *(the app cannot ship without these)*
`GET /v1/meta` — `{server_time, api_version, min_app_version, latest_app_version, update_required,
maintenance, flags{...}, limits{upload_bytes, page_size, presence_per_day}, tz:"Asia/Manila",
api_base, cdn_base, heartbeat_seconds}`;
`GET /v1/flags` (server-driven, per-user and per-build — extend the existing `feature_flags` table with
`platform`, `min_version`, `rollout_pct`); `GET /v1/health`; `GET /v1/status` (public, for the app's
"service degraded" banner); `POST /v1/client-errors` (crash/non-fatal reports, rate-limited);
app-version gating returning **`426 Upgrade Required`** with the App Store URL.

**C. Push / notifications**
`POST /v1/devices`, `PATCH /v1/devices/{id}`, `DELETE /v1/devices/{id}`,
`PUT /v1/devices/{id}/widget-push`, `GET|PUT /v1/notifications/preferences`,
`GET /v1/notifications?cursor=` (list), `POST /v1/notifications/read` (batch) — the existing
`notifications` table has no APNs/delivery fields, no `collapse_key`, no `deep_link`.

**D. Deep links**
`GET /v1/links/resolve?url=`, `POST /v1/links` (shorten/share: needed for the share sheet on
cafe/crawl/collection/blog), `GET /v1/deeplinks/{type}/{id}`.

**E. Sync / offline**
`GET /v1/sync/cafes`, `/v1/sync/collections`, `/v1/sync/vouchers`, `/v1/sync/notifications`
(each with `since`, `deleted[]`, `next_since`); `GET /v1/packs/cafes/manifest` + `/v1/packs/cafes/{version}`;
`GET /v1/packs/maps/manifest`; `POST /v1/sync/report` (client reports applied version, for ops).

**F. Widgets**
`GET /v1/widgets/home|journey|blogs|activity|daily|nearby` + `GET /v1/widgets/public/*` (shared,
CDN-cacheable) + `widget_snapshots` table.

**G. Chat / AI**
`GET /v1/chat/usage`, `POST /v1/chat/messages`, `GET /v1/chat/stream/{id}` (resumable),
`GET /v1/chat/conversations`, `GET /v1/chat/messages?since=`, `POST /v1/chat/feedback`
(the action exists but has no route); `POST /v1/ocr/jobs` + `GET /v1/ocr/jobs/{id}`;
`/v1/tools/*` (5 tool endpoints, §6).

**H. Location**
`POST /v1/presence/sessions`, `POST /v1/presence/samples`, `POST /v1/checkins` (idempotent, token-gated),
`PATCH /v1/checkins/{id}` (companions — exists as `updateCheckIn`), `GET /v1/me/checkins?since=`.

**I. Media**
`POST /v1/uploads` + `POST /v1/uploads/{id}/complete` (§3); `DELETE /v1/uploads/{id}`; image variant
contract (`?w=200|400|800&fm=webp`) supplied by the CDN, not the API.

**J. Domain routes that only exist as server actions** (must become routes anyway):
cafes (`/{slug}`, `/menu`, `/reviews`), search (`/v1/search`, `/v1/search/suggest`), vouchers
(`/v1/vouchers`, `/v1/vouchers/{id}/claim|redeem`, owner-side redeem), collections, crawls, events,
blogs, community feed, submissions (`POST /v1/submissions/cafe`), leaderboard, profile/social.

**K. Owner-side (not iOS v1, but the API version must not preclude it)**
`/v1/owner/cafes`, `/v1/owner/cafes/{id}/menu`, `/v1/owner/cafes/{id}/campaigns`,
`/v1/owner/cafes/{id}/analytics`, `/v1/owner/cafes/{id}/vouchers/{code}/redeem` (QR scan),
inventory. If any of these become app features, StoreKit/ATT/privacy declarations change — keep the
surface separate under `/v1/owner/*` so it can be gated by app-version + flag.

**L. Compliance/ops**
`GET /v1/meta/privacy` (§2), `GET /v1/me/data-inventory`, `POST /v1/me/consent`,
`GET /v1/changelog` (human) and machine-readable `/v1/meta/deprecations`
(`[{endpoint, sunset_at, replacement}]`) so old clients surface a courteous in-app notice.

---

## 10. Pitfalls shipping Bun/Elysia to an iOS client

### Facts

- **ATS requires**: HTTPS, TLS ≥ 1.2, AES-128/256, ECDHE (forward secrecy), SHA-256+, RSA ≥ 2048 or
  ECC ≥ 256, a CA-anchored chain. ATS exceptions in Info.plist require written justification at review.
  ([Preventing insecure network connections](https://developer.apple.com/documentation/security/preventing-insecure-network-connections),
  [NSAppTransportSecurity](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity))
- ATS explicitly supports **Certificate Transparency** (`NSRequiresCertificateTransparency`) and
  **Certificate Pinning** (`NSPinnedDomains`) as *tightening* options.
- **Bun.serve** closes idle connections after **10 s by default**; HTTP/2 in Bun is **experimental**
  (`http2: true`); WebSockets over HTTP/2 and HTTP/3 require separate configuration.
  ([Bun HTTP](https://bun.sh/docs/api/http))
- Cloudflare in front: 125 s read timeout → `524`, **30 s write timeout → `524`**, 100 MB body cap
  (Free/Pro), 128 KB header caps, 16 KB URL cap, 900 s idle, 90 s TCP request-ack.
  ([Connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/),
  [Error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/))
- Cloudflare Tunnel layers **two** timeout sets (CDN layer + tunnel layer); the **shorter wins**.
  Same source.

### Recommendations / pitfalls

1. **`idleTimeout` will break SSE and long requests.** Set `Bun.serve({ idleTimeout: 120 })` (max 255)
   on the Elysia instance, or the first 10 s pause in a model stream drops the connection. Send
   `: ping` every 10–15 s anyway so Cloudflare and mobile NAT don't reap it.
2. **HTTP/2: don't rely on Bun's experimental h2 in production.** Terminate TLS at Cloudflare (or Caddy)
   and let it speak HTTP/2 to the device while talking HTTP/1.1 to Bun. This matters because an app that
   opens multiple SSE streams over HTTP/1.1 is capped at 6 connections per host; HTTP/2 multiplexes them.
   Verify ALPN with `curl -sI --http2 https://api.grounds.ph/v1/meta`.
3. **ATS vs your dev setup.** The web dev server uses a self-signed cert (`--experimental-https`,
   `certificates/`). A device build cannot use it: ATS rejects self-signed chains and adding an exception
   costs you a review justification. Development must go through the real Cloudflare-proxied hostname (or a
   private-CA profile + `NSAllowsLocalNetworking`).
4. **Cloudflare Tunnel caveats.**
   - **30 s write timeout**: any request *body* slower than 30 s dies with `524`. Mobile photo uploads and
     long JSON bodies both hit this — presigned direct-to-R2 (§3) sidesteps it entirely.
   - **100 MB body cap**: irrelevant if you presign, fatal if you ever proxy a data pack.
   - **Cache rules must not touch `/v1/*` authed responses.** Require `Cache-Control: private, no-store`
     (or `Vary: Authorization`) on those; a cached `/v1/me/collections` served to another user is a
     personal-data incident. Also add a Cloudflare rule to *bypass* cache for `/v1/**` except explicit
     `/v1/widgets/public/*` and `/packs/*`.
   - **Managed rules / Bot Fight Mode / "I'm Under Attack"** return an HTML `403`/challenge to
     `URLSession`, which the app sees as garbage JSON. Add a bypass for `/v1/*` keyed on
     `User-Agent: GroundsPH/x.y.z` **plus** a header, and make the app's error parser tolerate HTML.
   - **Zero Trust / Access** in front of `api.grounds.ph` would break every request — keep the hostname
     public even though the rest of the stack may be behind NetBird/Access.
   - **No redirects.** `http→https`, `www→apex`, and trailing-slash redirects all cost an extra RTT and
     confuse `POST` bodies. The app must be given the final origin.
5. **Certificate pinning: don't, in v1.** Cloudflare rotates its intermediates; a pin on the chain
   bricks every installed app when it changes, and there is no way to un-pin remotely. If you later want
   it: pin the **SPKI of the leaf's public key** (or your own intermediate) with at least two backup pins,
   keep a server-controlled `pinning_required` flag in `/v1/meta` so you can turn verification off in an
   emergency, and be aware ATS's `NSPinnedDomains` gives you the same capability with OS management.
   Prefer enabling Certificate Transparency enforcement instead.
6. **Cold start / p95.** Bun boots fast, but Elysia + Drizzle pool + Better Auth init + JWKS fetch can add
   hundreds of ms to the first request, and the tunnel adds another hop. Keep `/v1/meta` and
   `/v1/health` dependency-free (no DB), warm the DB pool at boot, pre-fetch Apple's JWKS at boot and on
   a timer, and alert on p95 > 500 ms. iOS's default `timeoutIntervalForResource` is 7 days but the
   *user* gives you ~2 s on a cold launch — that is the real budget.
7. **Compression.** Bun/Elysia's `compress` plugin, and Cloudflare's auto-minify, must skip
   `text/event-stream`. gzip on SSE = no tokens until the buffer flushes. Verify with
   `curl -N --compressed` and `curl -sI -H 'Accept-Encoding: gzip'`.
8. **JSON number precision.** Drizzle `real` for `lat`/`lng` is fine (float32 ≈ 1 m at PH latitudes), but
   prices/ratings crossed as JSON numbers are fine while JS `number` is double — do not start emitting
   money as integers-of-centavos *and* floats in different endpoints. Pick one (integers) and document it.
9. **Timestamps.** The DB and prod run `Etc/UTC`; PH logic must be explicit (the repo already learned this
   — ADR 0001). For the app: always send RFC 3339 with `Z`, always include `server_time` in responses so
   the client can detect clock skew, and never let the app send "today" without a timezone.
10. **Deprecation policy that survives the App Store.** `prod` min-version gate: keep **N-2** app releases
    working, announce with `Sunset` headers + `/v1/meta/deprecations` for **≥12 months**, and never
    remove a field — deprecate it, ship `null`, then remove in `/v2`. iOS users on old builds are a
    permanent population; a break is a support queue, not a deploy.
11. **Deploy-time connection drops.** Every restart kills in-flight SSE streams. The resumable-stream
    design (§6) turns that into a 1–2 s pause instead of a lost answer; also drain with a `SIGTERM`
    handler and `Connection: close` on the last responses.
12. **Uploads and `Expect: 100-continue`.** `URLSession` sends `Expect: 100-continue` for large bodies;
    ensure the stack (Bun + tunnel) answers it, or uploads stall for 1 s each time.

---

## Appendix A — Repo evidence used

| Claim | Evidence |
|---|---|
| No bearer/token auth; cookies only | `lib/auth.ts` (`session.cookieCache`, `trustedOrigins`), no `bearer()` plugin |
| Google + Discord OAuth ⇒ guideline 4.8 applies | `lib/auth.ts` `socialProviders` {google, discord} |
| Passkeys already shipped on web | `lib/auth.ts` `passkey()` plugin (`@better-auth/passkey`) |
| ~180 server actions, 11 route handlers | `docs/api-inventory.md` |
| `revalidatePath` in 20 action files | `grep -rl revalidatePath app/api/actions \| wc -l` = 20 |
| Relative-URL client fetches | `utils/chat-stream-client.ts:18`, `utils/ocr-stream-client.ts:60` |
| Base64 image body for OCR | `app/api/ocr/stream/route.ts` (`imageBase64`) |
| Redirect-only claim endpoint | `app/api/discount/claim/[campaignId]/route.ts` |
| Chat quota 30 / 7 days, keyed on sessionId | `utils/chat-rate-limit.ts` |
| Chat stream does usage + persistence in-request | `app/api/chat/stream/route.ts` |
| `updated_at` never bumped on UPDATE outside auth tables | `db/schema/tables.ts` (no `$onUpdate`); only `db/schema/auth.ts` has it |
| No tombstones, no sync version, no triggers | `grep` over `db/schema/`, `drizzle/` |
| No push/APNs/device-token code anywhere | `grep -i "apns\|device_token\|push"` → only unrelated hits |
| No account deletion | `grep -i "deleteaccount"` → none |
| Presence thresholds and sampling | `utils/cafe-presence.ts`, `hooks/useCafePresence.ts` (15 s, ≤40 samples) |
| Feature flags exist but are global-only | `db/schema/feature-flags.ts` (`key`, `enabled`) |
| Notifications table lacks delivery/deep-link fields | `db/schema/tables.ts:411` |

## Appendix B — Sources

Apple: [App Store Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) ·
[Keeping a widget up to date](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date) ·
[WidgetKit push notifications](https://developer.apple.com/documentation/widgetkit/updating-widgets-with-widgetkit-push-notifications) ·
[Principles of great widgets (WWDC21)](https://developer.apple.com/videos/play/wwdc2021/10048/) ·
[Registering your app with APNs](https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns) ·
[Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains) ·
[ASWebAuthenticationSession](https://developer.apple.com/documentation/authenticationServices/aswebauthenticationsession) ·
[ASAuthorizationPlatformPublicKeyCredentialProvider](https://developer.apple.com/documentation/authenticationServices/asauthorizationplatformpublickeycredentialprovider) ·
[Authenticating users with Sign in with Apple](https://developer.apple.com/documentation/signinwithapple/authenticating-users-with-sign-in-with-apple) ·
[Privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files) ·
[Describing use of required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api) ·
[App Tracking Transparency](https://developer.apple.com/documentation/apptrackingtransparency) ·
[App Store Server API](https://developer.apple.com/documentation/appstoreserverapi) ·
[Preventing insecure network connections](https://developer.apple.com/documentation/security/preventing-insecure-network-connections) ·
[NSAppTransportSecurity](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity) ·
[Downloading files in the background](https://developer.apple.com/documentation/foundation/downloading-files-in-the-background) ·
[URLSession.bytes(for:delegate:)](https://developer.apple.com/documentation/foundation/urlsession/bytes(for:delegate:)) ·
[URLSessionWebSocketTask](https://developer.apple.com/documentation/foundation/urlsessionwebsockettask) ·
[allowsBackgroundLocationUpdates](https://developer.apple.com/documentation/corelocation/cllocationmanager/allowsbackgroundlocationupdates) ·
[Foundation Models](https://developer.apple.com/documentation/foundationmodels) ·
[Expanding generation with tool calling](https://developer.apple.com/documentation/foundationmodels/expanding-generation-with-tool-calling)

Cloudflare: [Connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/) ·
[Error 524](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/) ·
[Error 413](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/) ·
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

Bun / Better Auth: [Bun HTTP server](https://bun.sh/docs/api/http) ·
[Better Auth bearer plugin](https://www.better-auth.com/docs/plugins/bearer)
