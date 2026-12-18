# GroundsPH — Security Audit of the Current App (pre-Elysia API)

**Target:** `/Users/adrianbonpin/Documents/Code/personal/groundsph` @ `prod` = `1f040ec` (version `2026.18.0`)
**Method:** static read of source. No app was run, no database was touched, no `node_modules` present.
Dependency advisories were checked live against the OSV API for the versions resolved in `bun.lock`.
**Read-only:** nothing inside the repository was modified.

**Purpose:** what the new `api.grounds.ph` (ElysiaJS, same Postgres, same Better Auth tables) must
**not inherit**, and what it must **preserve**.

---

## 0. What I could not verify

| Item | Why |
|---|---|
| Cookie `Secure`/`SameSite` actually emitted in prod | Runtime output; Better Auth defaults are `lax` + `secure` in production, but nothing in `lib/auth.ts` pins them |
| Whether overriding `rateLimit.window/max` (lib/auth.ts:112-116) replaces Better Auth's built-in stricter per-path rules for `/sign-in/email` | `node_modules` is absent, so I could not read the library's default `customRules` table |
| Whether the `apiKey` plugin hashes key material at rest | `apikey.key` is a plain `text` column (`db/schema/auth.ts:153`) and `apiKey()` is registered with no options (`lib/auth.ts:86`); the plugin's default storage mode is a library detail I could not read |
| Full dependency tree advisories | Only the 8 direct deps listed in §8 were queried; transitive deps were not enumerated |
| Any R2 bucket policy | Bucket ACLs live in Cloudflare, not in the repo |

---

## 1. Ranked findings

| # | Sev | Finding | Evidence |
|---|---|---|---|
| 1 | **CRITICAL** | Six `"use server"` storage **delete** actions have no auth check at all → any anonymous visitor can delete any object in the public R2 buckets by passing its path | `utils/storage/actions.ts:164,178,215,514,556,596` |
| 2 | **CRITICAL** | Better Auth 1.4.10 + `emailAndPassword` + social providers + implicit linking + `requireEmailVerification: false` = **account takeover via OAuth auto-link to a pre-registered unverified email** (GHSA-g38m-r43w-p2q7) | `lib/auth.ts:41-46,67-82,97-103`; `bun.lock` `better-auth@1.4.10` |
| 3 | **HIGH** | `approveSuggestion` writes caller-supplied field keys straight to `cafes` (`fieldMapping[key] \|\| key`) → moderator can set `isVerified` / `isPublished` / `ownerIds` / `isClaimed` | `app/api/actions/suggestions.ts:356,408` + `:50-63` |
| 4 | **HIGH** | Privacy is enforced against a **caller-supplied** `viewerId`; `getPublicProfileData` takes the whole profile object from the caller and has no check at all | `app/api/actions/profile.ts:51-57,327,732-741,2086-2101` |
| 5 | **HIGH** | `claimSupporterStatus(kofiEmail)` grants paid supporter status to anyone who types a donor's email — no proof of email ownership | `app/api/actions/claim-supporter.ts:55-101` |
| 6 | **HIGH** | `updateEvent` applies `input.status` for any caller who can manage the event → an author publishes their own `pending` community event, bypassing moderation | `app/api/actions/events.ts:515,565`, `canManageEvent` `:90-99` |
| 7 | **HIGH** | Unauthenticated AI / email / Discord server actions: LLM completions, contact-form sends, and **all 11 Discord webhook posters** (incl. the `CRITICAL` alert channel) are publicly callable | `app/api/actions/ai.ts:15,31`; `contact.ts:15`; `notify.ts:15,87,162,238,341,430,499,579,676,760,835` |
| 8 | **HIGH** | Upload route stores the **client-declared** `Content-Type`, accepts a caller-chosen `cafeId` in the object path, and exposes the admin-only `badges` bucket to any account | `app/api/storage/upload/route.ts:44,67,78,81,94-96` |
| 9 | **HIGH** | Better Auth rate limiting is bypassable by IPv6 prefix rotation on this stack (GHSA-p6v2-xcpg-h6xw, fixed 1.4.17) and has no per-path `customRules` | `lib/auth.ts:112-116`; OSV |
| 10 | **HIGH** | `logSystemAction` is a public write into the audit trail; `getSystemLogs` / `exportSystemLogsCSV` claim "admin only" but accept any moderator, with no region scoping | `app/api/actions/system-logs.ts:50,130,306`; `admin.ts:267-279` |
| 11 | MEDIUM | `submitCafeReport` auto-unpublishes a cafe at 5 reports — 5 accounts can delist any competitor | `app/api/actions/report.ts:18,64-79` |
| 12 | MEDIUM | `GET /api/profile/[userId]` returns the whole `profiles` row (passport, stats, `role`, contribution total) with no auth and no `isPrivate` check | `app/api/profile/[userId]/route.ts:14-20,33-56` |
| 13 | MEDIUM | `/api/analytics/page-view` inserts unauthenticated, unvalidated, client-supplied `visitorId`/`referrer` | `app/api/analytics/page-view/route.ts:13-27` |
| 14 | MEDIUM | `proxy.ts` strips the cookie signature and looks the raw token up in `session` — no `banned` check, no session revocation, `/api/` skipped | `proxy.ts:11,36,45` |
| 15 | MEDIUM | Author can set `featured` on their own blog post through `updateBlogPost`, bypassing the admin-only `toggleFeatured` | `app/api/actions/blog.ts:851` vs `:963` |
| 16 | MEDIUM | OCR: no ownership check on `cafeId`, no image size cap, no rate limit — authenticated-only but unbounded cost | `app/api/actions/menu-ocr.ts:110-120`; `app/api/ocr/stream/route.ts:21-23` |
| 17 | MEDIUM | `submitMallCafeVerification` has no ownership check and immediately flips `isMallCafe` on any cafe | `app/api/actions/mall-cafe.ts:66-135` |
| 18 | MEDIUM | `updateUserActivityStats(userId)` — unauthenticated write primitive reachable with any profile id | `app/api/actions/admin.ts:122-166` |
| 19 | MEDIUM | Zod coverage is 5 of 45 action modules; `reason`/`details` on reports, contact fields, and dozens of `Partial<...>` inputs are unvalidated | §3 |
| 20 | MEDIUM | `getUserSuggestions(userId)` IDOR — any visitor reads any user's suggestions incl. `admin_notes` | `app/api/actions/suggestions.ts:174-192` |
| 21 | MEDIUM | Discord embeds interpolate user text as Discord markdown → phishing links inside staff-only channels | `notify.ts:33-46,152-160,251-268`; `utils/kofi.ts:117-125` |
| 22 | LOW | Non-constant-time secret comparisons for the cron secret and the Ko-fi token | `app/api/cron/daily/route.ts:43`; `utils/kofi.ts:91` |
| 23 | LOW | `GET /api/cron/daily` performs writes (bad practice; the 207 body echoes internal error strings) | `app/api/cron/daily/route.ts:36-183` |
| 24 | LOW | `getCafeAnalytics(days)` / `getSiteAnalytics(days)` take an unbounded window and materialise every row in Node | `analytics.ts:35-56`; `site-analytics.ts:77-101` |
| 25 | LOW | `scripts/reset-auth-tables.ts` unconditionally `DROP TABLE ... CASCADE` on `DATABASE_URL` | `scripts/reset-auth-tables.ts:5-11` |
| 26 | LOW | `apiKey()` plugin is registered but nothing consumes API keys, and keys are text in the DB | `lib/auth.ts:86`; `db/schema/auth.ts:153` |
| 27 | LOW | No CSP/HSTS/`X-Frame-Options` anywhere; `next.config.ts` sets no `headers()` | `next.config.ts` |
| 28 | LOW | `bcrypt` (72-byte truncation) with cost 10 and no max password length | `lib/auth.ts:52-70` |

---

## 2. Authentication & session handling

### 2.1 `lib/auth.ts` as it stands

```ts
// lib/auth.ts:41-46
emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 12,
```

```ts
// lib/auth.ts:52-70  — password policy lives inside the hasher
if (password.length < 12) errors.push("at least 12 characters")
if (!/[A-Z]/...) if (!/[a-z]/...) if (!/[0-9]/...) if (!/[^A-Za-z0-9]/...)
return await bcrypt.hash(password, 10);
```

```ts
// lib/auth.ts:97-119
account: { accountLinking: { enabled: true, trustedProviders: ["google","discord"], allowDifferentEmails: true } },
session: { expiresIn: 604800, updateAge: 86400, cookieCache: { enabled: true, maxAge: 900 } },
rateLimit: { enabled: true, window: 60, max: 100 },
trustedOrigins: [ process.env.NEXT_PUBLIC_APP_URL || "https://localhost:3000" ],
```

**F2 — CRITICAL: account takeover by pre-registered unverified email.**
OSV `GHSA-g38m-r43w-p2q7` (CVSS `AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:L`) states the app is affected when
*all* of: `better-auth < 1.6.11`; `emailAndPassword.enabled`; ≥1 OAuth provider;
`disableImplicitLinking !== true`; `accountLinking.enabled !== false`.
Every condition holds here. `requireEmailVerification: false` (line 43) removes the only barrier, and
`allowDifferentEmails: true` (line 101) widens the window to "any provider identity whose email matches
any account". Practical attack: attacker signs up with the victim's email using a password; victim later
signs in with Google/Discord; Better Auth auto-links the provider to the attacker's pre-existing row; the
attacker keeps password access.

*Fix direction:* upgrade `better-auth` to ≥ `1.6.11` (see also §8), set
`accountLinking.disableImplicitLinking: true`, set `requireEmailVerification: true` (or gate password
sign-in on `emailVerified`), and drop `allowDifferentEmails`.

**F9 — HIGH: Better Auth rate limiting.** `GHSA-p6v2-xcpg-h6xw` (fixed `1.4.17`) says the limiter keys
IPv6 addresses individually and is bypassable by prefix rotation on Cloudflare-fronted hosts — exactly
this deployment (Cloudflare Tunnel). Independently, `rateLimit` is configured with only `window`/`max`
and **no `customRules`**, so a 12-char+complexity password is the only thing standing between an attacker
and 100 sign-in attempts per minute per (rotatable) IP, against `bcrypt` cost 10.

**Other observations**

* Password policy is implemented inside `password.hash` (line 52). It therefore only fires on flows that
  call the hasher; it also throws a bare `Error`, not an `APIError`, so a policy violation surfaces as a
  500 rather than a 400.
* `bcrypt` truncates input at 72 bytes and no maximum length is enforced — two different 100-character
  passwords sharing the first 72 bytes are equivalent.
* `trustedOrigins` contains **one** origin. A new API on `api.grounds.ph` is a different origin: Origin
  checks on `/api/auth/*` will reject it until it is added. If `NEXT_PUBLIC_APP_URL` is unset at build
  time the fallback is `https://localhost:3000`, which fails closed but silently.
* `session.cookieCache.maxAge = 900` means a revoked session keeps working for the cache window wherever
  the cache (not the DB) is consulted.
* `advanced.crossSubDomainCookies` is **not** set. A host-only session cookie for `grounds.ph` will not
  be sent to `api.grounds.ph`. Any shared-session design needs this configured (and then the origin set
  must be `.grounds.ph`).

### 2.2 `proxy.ts`

```ts
// proxy.ts:11
const skipAuthPrefixes = ["/api/", "/_next/", "/auth/callback"]
// proxy.ts:36,45
const tokenValue = token.split(".")[0]
    .where(eq(session.token, tokenValue))
```

**F14 — MEDIUM: the signature is discarded and the raw token becomes a bearer secret.**
Assessed impact, honestly stated:

* It is **not** token forgery. The value still has to match a live `session.token` row. An attacker
  cannot mint a session by writing `anything.<sig>`.
* What is lost is exactly what Better Auth's signed cookie exists for: proof that *this application* set
  the cookie. Any party able to write a cookie for the domain (a sibling subdomain with an XSS, a
  mis-scoped `Set-Cookie`, a shared `Domain=.grounds.ph` cookie from a weaker service) can pin a
  captured token. Once `api.grounds.ph` exists on a shared parent domain this becomes materially more
  reachable, not less.
* It also bypasses `auth.api.getSession` entirely: the hand-rolled query checks only `expiresAt`
  (line 48). It never checks `user.banned` / `banExpires` (`db/schema/auth.ts:25-27`), never honours
  `session.impersonatedBy`, never renews `updateAge`, and never consults the cookie cache — a banned or
  deleted user's page requests keep passing the gate until `expiresAt` (up to 7 days) or the row is
  removed by cascade.
* `pathname.startsWith("/api/")` (line 11) is not a hole by itself: route handlers and server actions do
  their own `getCurrentUser()`. But it means the proxy is *not* the authorization boundary anywhere, and
  the "protected route" list is presentation only. Two lists drift silently: `protectedRoutesExact`
  names five `/profile/*` pages while the footer of every `/profile/...` route relies on the server
  action instead.
* The `better-auth.session_token` lookup also **fails to distinguish** `__Secure-` in a way that matters:
  both spellings are read (lines 62-64), so a plain-HTTP-origin attacker who can set the unprefixed
  cookie on a subdomain gets a shot at the prefixed one's value.

*Fix direction (new API):* authenticate only through `auth.api.getSession()`; never reimplement token
validation; keep the middleware for UX redirects only and state that clearly.

*Fix direction (current app, if touched):* verify the HMAC with `BETTER_AUTH_SECRET` before the lookup,
  add `user.banned` to the query, and de-duplicate the two route lists into one exported constant.

### 2.3 Profile-completion gate

`proxy.ts:110-121` redirects any protected route to `/auth?setup=username` when
`profiles.profileCompleted` is falsy. This is UX, not security: `hasCompletedProfile` returns `false` on
any DB error (line 90), failing closed. Fine to reproduce behaviourally; do not treat it as a control.

---

## 3. Authorisation

### 3.1 The storage action family (F1 — CRITICAL)

`utils/storage/actions.ts` is a `"use server"` module, so **every export is a public RPC endpoint**.
Six of them perform destructive storage operations with **no authentication at all**:

| Line | Export | Body |
|---|---|---|
| 164 | `deleteCafeImagesAction(thumbnail, gallery)` | `return deleteFiles(STORAGE_BUCKETS.CAFES, urls)` |
| 178 | `deleteSingleCafeImageAction(imageUrl)` | `return deleteFiles(STORAGE_BUCKETS.CAFES, [imageUrl])` |
| 215 | `deleteReviewImagesAction(images)` | `return deleteFiles(STORAGE_BUCKETS.REVIEWS, images)` |
| 514 | `deleteBlogImageAction(imageUrl)` | `return deleteFiles(STORAGE_BUCKETS.BLOGS, [imageUrl])` |
| 556 | `deleteEventImageAction(imageUrl)` | `return deleteFiles(STORAGE_BUCKETS.EVENTS, [imageUrl])` |
| 596 | `deleteMenuPhotoAction(imageUrl)` | `return deleteFiles(STORAGE_BUCKETS.MENU_PHOTOS, [imageUrl])` |

`deleteFiles` resolves the URL to a key and issues `DeleteObjectsCommand`
(`utils/storage/providers/cloudflare-r2.ts:178-200`). `extractPathFromUrl` accepts a **bare path** for
anything without `://`:

```ts
// utils/storage/providers/cloudflare-r2.ts:100-120
if (!url.includes("://")) {
    return url.split("?")[0] || null
}
```

So an unauthenticated caller posts `{ imageUrl: "cafes/<any>/<file>.webp" }` (or just the public
`https://cdn.grounds.ph/cafes/...` URL shown on any cafe page) and the object is deleted from R2. No
ownership, no existence check, no confirmation. This is the single most damaging finding: every image on
the site is anonymously deletable, and the deletes are unrecoverable.

It also undermines the two ownership checks that *look* right:

```ts
// app/api/actions/owner.ts:432-445
export async function deleteCafeImageAsOwner(cafeId, imageUrl) {
    const isOwner = await isOwnerOfCafe(cafeId)
    if (!isOwner) return { success: false, error: 'Not authorized to manage this cafe' }
    const { deleteSingleCafeImageAction } = await import('@/utils/storage/actions')
    return deleteSingleCafeImageAction(imageUrl)   // <- imageUrl is not bound to cafeId
}
```

Any owner of *any* cafe can delete another cafe's images by passing their URL with their own `cafeId`.

*Fix direction:* delete by **row id**, not by URL. `deleteCafeImagesAction(cafeId)` reads
`cafes.thumbnail/gallery`, verifies ownership, then deletes the difference. Same shape for reviews,
posts, events, menu photos. `deleteFiles` should reject bare paths and require
`path.startsWith(`${expectedOwnerPrefix}/`)`.

### 3.2 `approveSuggestion` — self-service column write (F3 — HIGH)

```ts
// app/api/actions/suggestions.ts:356-411  (role check ok, region check ok)
const suggestedChanges = suggestion.suggestedChanges as SuggestableFields
const changesToApply = applyChanges || suggestedChanges       // <- caller-controlled
if (Object.keys(changesToApply).length > 0) {
    const drizzleUpdates = mapSuggestableFieldsToDrizzle(changesToApply)
    await db.update(cafes).set(drizzleUpdates).where(eq(cafes.id, suggestion.cafeId!))
```

```ts
// app/api/actions/suggestions.ts:50-63
const drizzleKey = fieldMapping[key] || key      // <- arbitrary key passes through
```

`applyChanges` is never parsed by `suggestableFieldsSchema` — unlike `submitEditSuggestion`
(`:98`), which does. A moderator (or an admin) can therefore call
`approveSuggestion(id, { ownerIds: ["<self>"], isVerified: true, isPublished: true })` and take over any
cafe in their region scope. This is precisely the SEC-1 bug that PR #20
(`513d37d fix(security): remediation sweep — close owner privilege escalation`) closed in
`updateCafeAsOwner` via `utils/owner/owner-editable-fields.ts`, left open on the sibling path.

*Fix direction:* parse `applyChanges` with `suggestableFieldsSchema` **and** run the rewritten update
through the same allowlist module (`isOwnerEditableField`) that `owner.ts` uses. One allowlist, both
call sites.

### 3.3 Caller-supplied `viewerId` (F4 — HIGH)

```ts
// app/api/actions/profile.ts:2086-2101
export async function canViewProfile(profileUserId: string, viewerId?: string) {
    ...
    // Owner can always view their own profile
    if (viewerId === profileUserId) { return { canView: true, isPrivate: true } }
```

`viewerId` is a *parameter of a server action*, i.e. attacker-controlled. So:

* `getFullProfileData(victimId, victimId)` (`:51`) → full profile incl. `passport`, `stats`,
  `moderator_regions`, badges, owned cafes (`:228-229`).
* `getProfileByUsername(username, victimId)` (`:732`) → same, and `profile.ts:770` shows the redacted
  branch is skipped.
* `getPublicProfileData(profile, viewerId)` (`:327`) has **no privacy check at all** and does not even
  look up the profile — it trusts the object the caller supplies, using `profile.id` for the queries:

```ts
// app/api/actions/profile.ts:327-350
export async function getPublicProfileData(profile: ProfileWithBadges, viewerId?: string) {
    const passport = profile.passport as ProfilePassport | null
    ... eq(reviews.userId, profile.id) ... eq(cafeVisits.userId, profile.id)
```

So `getPublicProfileData({ id: victimId, passport: { favorite_ids: [...] } } as any)` returns the
victim's reviews and full visit history regardless of `isPrivate`.

The page-level gate does work: `app/profile/[username]/page.tsx:36-46` calls `getProfileByUsername` with
no `viewerId`, so a private profile renders redacted. The hole is that the *actions* are public and
self-authorising.

*Fix direction:* remove `viewerId` from every signature; derive it from the session. Redacted-shape
returns (as `:741-765` already does) are the right pattern — keep that, but decide it server-side.

### 3.4 `viewerId`-scoped follow lists

`social.ts:379-428` (`getFollowers`) and `:430-497` (`getFollowing`) filter private accounts using the
same caller-supplied `viewerId` and the `viewerId === userId` shortcut (`:410-413`), so a caller can enumerate
the follow graph of any private account. Same fix.

### 3.5 Where authorisation is done *well* (keep)

Admin/moderator gates are consistent in `admin.ts` — 56 of 60 exported functions read
`profiles.role` and compare, and the region-scoped ones call `getModeratorRegionsForCurrentUser()`.
`claim.ts:365-465` and `suggestions.ts:356-402` use a generic `"Not found or unauthorized"` to avoid
existence oracles. `inventory.ts`, `discount.ts`, `collection.ts`, `cafe-crawls.ts`, `events.ts`,
`blog.ts` all verify ownership against a DB row rather than a client flag.

**Duplicate ownership helpers are a drift risk** and the code says so itself
(`utils/owner/cafe-ownership.ts:11-17`): `isCafeOwner` exists in `utils/owner/cafe-ownership.ts`,
`checkCafeOwnership` in `inventory.ts:22` and again in `discount.ts:32`, plus private `isCafeOwner`
helpers in `blog.ts:52` and `events.ts:55`. The new API should have exactly one.

### 3.6 Functions exported without any gate

Verified case by case; *public read* is noted so it is not mistaken for a finding.

| Export | Verdict |
|---|---|
| `admin.ts:122 updateUserActivityStats(userId)` | **F18** — unauthenticated write. Recomputes stats from real rows so it cannot inflate arbitrarily, but it is a free write primitive on any `profiles.stats` and an unauthenticated CPU/DB amplification path |
| `admin.ts:1901 getFlaggedReviews()` | delegates to a gated function — safe |
| `admin.ts:2548 searchUsersForOwner(q)` | delegates to gated `searchUsersForBadge` — safe |
| `admin.ts:4398 setCafeTestFlag` | admin-only inline — safe |
| `ai.ts:15 listModelsAction` / `:31 generateExcerptAction` | **F7** — unauthenticated LLM cost |
| `contact.ts:15 sendContactEmail` | **F7** — unauthenticated email send; also hardcodes `to: "adrianbonpin@gmail.com"` (`:47`) |
| `notify.ts:15..835` (all 11) | **F7** — unauthenticated Discord posts |
| `chat-history.ts:8,17,37 createConversation/saveMessage/endConversation` | **F7** — unauthenticated inserts into `chat_conversations` / `chat_messages` with arbitrary `sessionId`, `role`, `content` |
| `hidden-gems.ts:130 evaluateHiddenGems()` | **F7** — unauthenticated full-table recompute + writes |
| `menu-ocr.ts:23,27,54,77` (`normalizeName` etc.) | pure helpers, correctly exported for tests — harmless but should not be on a public RPC surface |
| `analytics.ts:195 exportCafeAnalyticsCSV` | safe: delegates to `getCafeAnalytics`, which checks `ownerIds` (`analytics.ts:42-49`) |
| `utils/storage/actions.ts:633,695` (`getOwnershipProofSignedUrlAction`, `cleanupOrphanedImages`) | gated — safe |
| `blog.ts:469,541,601,886,894,963,1037` and `events.ts:515,576,611,622,782,812,874` | gated via `isAdminOrModerator` / `canManageEvent` / `resolveBlogStatus` — safe except F6 / F15 |
| `cafe.ts`, `collection.ts`, `discount.ts:508`, `community.ts` public reads | intended public |

---

## 4. Input validation

**Zod is used in 5 of 45 action modules** (`grep -c safeParse app/api/actions/*.ts`): `discount.ts` (6),
`inventory.ts` (4), `cafe-crawls.ts` (3), `suggestions.ts` (1), `submit.ts` (1). Schemas live in
`utils/validation/` (`cafe-submission.ts`, `discount.ts`, `inventory.ts`, `menu-scan.ts`,
`cafe-crawls.ts`, `cafe-images.ts`, `badge-stamp.ts`) and are version-pinned `zod@4.6.7`.

Everything else validates ad hoc or not at all. Concrete gaps:

* `report.ts:20 submitCafeReport(cafeId, reason, details)` — `reason` is a TS union only; `details` has no
  length bound and is inserted verbatim (`:46-51`).
* `contact.ts:15` — regex email check, no length caps, no schema.
* `events.ts:721 submitCommunityEvent(input)` — hand-rolled `!x.trim()` checks; `new Date(input.start_date)`
  accepts `Invalid Date`.
* `blog.ts` accepts `Partial<BlogPostInput>` with `blocks`/`images`/`tags` unvalidated server-side.
* `app/api/analytics/page-view/route.ts:13-27` — no schema at all (§6).
* `app/api/storage/upload/route.ts:34-35` — `bucket` is checked against `Object.values(STORAGE_BUCKETS)`
  (good), but `cafeId` is an unvalidated string used in the object key (`:67,78,81`).

**SQL injection: none found.** Every dynamic predicate goes through Drizzle's tagged `sql`
template with bound parameters:

```ts
// app/api/actions/cafe.ts:748
conditions.push(sql`${cafes.tags} && ARRAY[${sql.join(filters.tags.map(t => sql`${t}`), sql`, `)}]::text[]`)
```

The only `db.execute(sql\`...\`)` calls are constant strings: `admin-stats.ts:177`
(`pg_database_size(current_database())`) and `scripts/reset-auth-tables.ts` (literal `DROP TABLE IF
EXISTS`). LIKE metacharacters are escaped by `utils/sql-like.ts:7-9 escapeLikePattern`, used at
`cafe.ts`, `community.ts:180-181`. Preserve both patterns verbatim.

**HTML injection into email: none found.** `utils/email.ts` and `app/api/actions/claim.ts:449-462` render
React Email components (`emails/*.tsx`), which escape interpolation. `utils/kofi.ts:117-125`
`formatKofiPaymentForDiscord` interpolates into a **Discord embed string**, which is a markdown surface,
not HTML — see F21.

---

## 5. File upload & storage

### What is right (keep)

* `validateFile` (`utils/storage/helpers.ts:51-101`) checks, in order: bucket existence → size → extension
  → declared MIME → **magic bytes**, via `sniffImageMime` (`:26-49`, JPEG/PNG/WebP/GIF/AVIF signatures).
  Image buckets cannot receive a renamed non-image.
* Per-bucket limits are declared in one table (`utils/storage/types.ts:141-200`): 5 MB images, 2 MB avatars,
  500 KB PNG-only badges, 10 MB ownership proofs.
* `OWNERSHIP_PROOFS` is `isPublic: false` and the provider returns the **object key**, never a public URL
  (`utils/storage/providers/cloudflare-r2.ts:167`), with reads only through 1-hour presigned GETs
  (`:212-250`).
* Names are generated, never user-controlled: `${id}/${timestamp}-${random}.${ext}`
  (`helpers.ts:109-130`). No path traversal is possible in the key itself (`..` is a literal in S3/R2).
* Ownership-proof reads are gated admin/moderator in **three** places
  (`utils/storage/actions.ts:633`, `claim.ts:19-62`, `mall-cafe.ts:360-384`).

### F8 — HIGH: the upload route

```ts
// app/api/storage/upload/route.ts:44-46   bucket allowlist ✔
// :62-91   path selection
path = cafeId ? generateCafeFilePath(cafeId, file.name) : generateFilePath(user.id, file.name)  // CAFES, :67
path = generateCafeFilePath(cafeId, file.name)                                                 // MENU_PHOTOS, :78
path = generateCafeFilePath(cafeId || user.id, file.name)                                       // EVENTS, :81
path = `${Date.now()}-${Math.random()...}.${ext}`                                              // BADGES, :85
// :94-96
const result = await storage.upload(bucket, path, file, { contentType: file.type })
```

Three problems:

1. `contentType: file.type` trusts the client. `validateFile` sniffs the bytes for *permission*, but the
   sniffed type is discarded and the declared type is stored on the object. A valid JPEG uploaded with
   `Content-Type: text/html` is served from `cdn.grounds.ph` as HTML — stored content injection / phishing
   on a `grounds.ph`-adjacent origin. (`uploadBadgeImageAction:347` does the opposite — it pins
   `image/png` — which is the pattern to copy.)
2. `cafeId` is unvalidated. There is no ownership check anywhere in the route for `MENU_PHOTOS`,
   `EVENTS` or `CAFES`, so any account can write into any cafe's prefix. Combined with public buckets and
   generated names this is not overwrite-prone, but it is unbounded storage write into other tenants'
   namespaces.
3. `bucket = "badges"` is allowed, bypassing `uploadBadgeImageAction`'s admin role check, PNG-only rule,
   and the 512×512 IHDR dimension check (`utils/storage/actions.ts:322-370`). Any account can plant
   arbitrary files at the root of the public `badges` bucket.

*Fix direction:* derive `contentType` from the sniffed result; require `cafeId` + ownership for
cafe-scoped buckets; make bucket→caller-role an explicit table; never expose `badges` generically.

### Upload actions with auth but no ownership

`uploadMenuPhotoAction(formData, cafeId)` (`:570`) requires a session but never checks the cafe — any
account uploads into any cafe's menu photos. `uploadEventImageAction(formData, cafeId?)` (`:528`) same.

---

## 6. Webhooks, cron, and unauthenticated write endpoints

### Ko-fi (`app/api/webhooks/kofi/route.ts`)

Good: form-urlencoded `data` field parsed; `verifyKofiWebhook` fails closed when the token is unset
(`utils/kofi.ts:86-92`); replay is handled by the `kofi_transaction_id` unique constraint and the
duplicate branch (`:124-133`); `GET` returns only a static status string (`:334-336`).

Weak: the token comparison is `payload.verification_token === KOFI_VERIFICATION_TOKEN`
(`utils/kofi.ts:91`) — **not** `crypto.timingSafeEqual` (F22). The token is a shared secret in the body,
so extraction would allow forging donations → supporter status. Payload fields are cast, not parsed
(`parseKofiPayload` is a bare `JSON.parse`, `:97-105`), so a forged-but-valid-token body can set
`profiles.isSupporter` and `supporterExpiresAt = null` (lifetime) via
`qualifiesForSupporterStatus`/`calculateSupporterExpiry`.

### Cron (`app/api/cron/daily/route.ts`)

```ts
// :43
if (token !== cronSecret) { ... 401 }
```

F22 (timing) and F23 (writes behind GET; 207 body echoes each job's internal error string, `:60-108`).
The endpoint itself is otherwise sound: fail-closed when `CRON_SECRET` is missing (`:38-45`), Bearer or
bare token accepted, sequential jobs.

### F13 — `/api/analytics/page-view`

```ts
// app/api/analytics/page-view/route.ts:13-27
const { cafeId, visitorId, deviceType, referrer } = body
if (!cafeId) { ...400 }
await db.insert(cafePageViews).values({ cafeId, visitorId: visitorId || null, deviceType, referrer, viewedAt: new Date() })
```

No session, no schema, no rate limit, no dedupe. Unbounded strings go into the table; `visitorId` is
client-generated, so `uniqueVisitors` — the number owners see and export
(`analytics.ts:195`) — is trivially inflatable, and a broken `cafeId` throws into the swallow-all catch
(`:34-38`) that returns `success: true`.

### `GET /api/profile/[userId]` (F12)

```ts
// app/api/profile/[userId]/route.ts:14-20
const result = await db.select().from(profiles).where(eq(profiles.id, userId)).limit(1)
```

`.select()` with no column list — the one place the "select specific columns" convention
(`AGENTS.md`, Code conventions) is broken — and the response is a hand-written field list, but it
includes `role`, `passport`, `stats`, `total_contribution`, `supporter_expires_at`. No auth, no
`isPrivate`. Compare `getProfileByUsername`, which correctly redacts. `moderatorRegions` is *not* exposed
here (it is in `getFullProfileData:216-240`).

---

## 7. Rate limiting & abuse surface

| Surface | Current limit | Evidence |
|---|---|---|
| Better Auth endpoints | 100 req / 60 s, per IP, **bypassable via IPv6 rotation** | `lib/auth.ts:112-116`; GHSA-p6v2-xcpg-h6xw |
| AI chat | 30 messages / 7 days, keyed by `chat_session_id` cookie (or user id) | `utils/chat-rate-limit.ts:5`, `db/schema/chat-rate-limit.ts` |
| Everything else | **none** | — |

Confirmed-unlimited cost paths:

* **LLM**: `generateExcerptAction` (`ai.ts:31`, unauthenticated, no length cap),
  `scanMenuImage` (`menu-ocr.ts:110`), `POST /api/ocr/stream` (`:21`, `imageBase64: z.string().min(1)` —
  no `.max()`), `runChatStream`'s per-message tool loop (`utils/ai/chat-stream.ts:15 MAX_TOOL_CALLS = 6`).
* **Email**: `sendContactEmail` (`contact.ts:15`) — a Resend send to a hardcoded personal address with a
  caller-controlled `replyTo`. Unauthenticated and unlimited: inbox flood + sending-domain reputation
  damage.
* **Discord**: all 11 `notifyDiscord*` exports. `notifyDiscordCritical` has a 5-second module-level
  cooldown (`notify.ts:667-690`) — 5 s is not a rate limit for an attacker, and it means one attacker can
  suppress a *real* critical alert by pre-filling the bucket.
* **DB writes**: `chat-history.ts` (3 unauthenticated inserts), `evaluateHiddenGems`, `page-view`.
* **Storage**: upload route, 10 MB server-action body limit (`next.config.ts:31-35`).

Chat rate limiting itself has a bypass worth noting: the anonymous key is a cookie the client sends, and
`getOrCreateChatSessionId(null)` (`utils/chat-session.ts:21-32`) returns whatever is in the cookie
unvalidated beyond `length < 8` (`utils/chat-rate-limit.ts:18-21`). Clearing cookies yields a fresh
30-message budget, and a caller who can set the cookie to a victim's session id can exhaust *their* budget.

*Fix direction:* a shared, server-side, per-identity token bucket on the new API for: AI (per user + per
IP + global daily spend), email (per IP, per email, global daily), Discord (per user, debounced, with a
separate non-suppressible channel for critical alerts), storage (per user bytes/day), and every write
endpoint. Key on the authenticated user id first, IP second, and never on a client-supplied value.

---

## 8. CSRF, CORS, cookies

**What Next.js gives server actions for free — and an HTTP API must re-implement:**

1. **Action IDs.** Server actions are invoked by an encrypted, build-scoped action id in the
   `Next-Action` header; an attacker cannot enumerate or forge the endpoint. A plain REST route is
   directly addressable by anyone who reads the network tab.
2. **Origin/Host check.** Next rejects a server-action POST whose `Origin` does not match `Host`. This is
   the app's *entire* CSRF defence today — there is no CSRF token anywhere (`grep -rn "csrf"` → no hits).
   A new API must add either double-submit CSRF tokens on cookie-authenticated mutating routes, or
   strict `Origin`/`Sec-Fetch-Site` validation plus `SameSite=Lax/Strict`.
3. **Body limit.** `experimental.serverActions.bodySizeLimit: "10mb"` (`next.config.ts:31-35`) does not
   apply to route handlers. An Elysia app needs its own body limit, or `POST /api/ocr/stream` accepts an
   arbitrarily large base64 image today.

**CORS: nothing is configured.** No `Access-Control-Allow-Origin`, no `middleware` header injection, and
no `headers()` in `next.config.ts`. Consequences to carry over deliberately:

* The only thing keeping another origin from calling a server action is Next's Origin check.
* `trustedOrigins` (`lib/auth.ts:117-119`) covers auth POSTs only.
* For `api.grounds.ph`, a browser SPA on `grounds.ph` is a cross-origin caller: the new API needs an
  explicit allowlist (`https://grounds.ph`, `https://www.grounds.ph`, plus dev), no wildcard, and
  `Access-Control-Allow-Credentials: true` only for those origins — plus
  `advanced.crossSubDomainCookies` on the Better Auth side if the session cookie is to be shared.

**Cookie settings:** `chat_session_id` is set explicitly `httpOnly`, `sameSite: "strict"`,
`secure` in production (`utils/chat-session.ts:36-41`) — correct, copy it. The Better Auth session cookie
inherits library defaults; nothing in `lib/auth.ts` pins `sameSite`/`secure`/`__Secure-` prefix, and
`proxy.ts:62-64` reading both the prefixed and unprefixed names suggests the deployment has run in both
modes. Pin them explicitly in the new service.

---

## 9. Secrets & supply chain

### Env consumption

* 34 keys used; `.env.example` documents 30 and omits `CHAT_ENABLED`, `CHAT_DEBUG`,
  `NEXT_PUBLIC_CHAT_DEBUG`, `OPENAI_COMPATIBLE_MODEL`, all five of which appear in `.env.local`.
  New-service keys must land in `.env.example` in the same PR.
* `utils/kofi.ts:11` reads `process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN!` at **module scope** with a
  non-null assertion; the guard is `if (!KOFI_VERIFICATION_TOKEN)` at runtime (`:88`), so it fails closed,
  but the pattern means the value is frozen at import time and cannot be rotated without a restart.
* `lib/auth.ts:76,82,88` and every other provider bind `process.env.* || ""` — a missing client id
  silently configures an empty OAuth provider rather than failing at boot. Worth an explicit
  `requiredEnv()` at startup in the new service.
* **`NEXT_PUBLIC_*` exposure is minimal and clean.** Only `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`,
  `NEXT_PUBLIC_CARTO_API_KEY`, `NEXT_PUBLIC_CHAT_DEBUG` reach the bundle. `NEXT_PUBLIC_CARTO_API_KEY` is a
  public tile key by design. No secret is inlined.
* No `.env.local` is tracked (`git ls-files | grep env` → only `.env.example`). No credentials are
  hardcoded; the only hardcoded address is the personal `to:` in `contact.ts:44`.

### Direct dependencies (OSV, live query)

| Package | Version | Advisories |
|---|---|---|
| `better-auth` | 1.4.10 | **13** (see below) |
| `next` | 16.4.5 | 0 |
| `drizzle-orm` | 0.45.2 | 0 |
| `bcrypt` | 6.0.0 | 0 |
| `zod` | 4.6.7 | 0 |
| `resend` | 6.6.0 | 0 |
| `@aws-sdk/client-s3` | 3.958.0 | 0 |
| `pg` | 8.20.0 | 0 |
| `@better-auth/passkey` | 1.4.9 | 0 |
| `better-call` | 1.1.7 | 0 |

`better-auth` applicability, checked one by one:

| Advisory | Fixed in | Applies here? |
|---|---|---|
| `GHSA-g38m-r43w-p2q7` OAuth auto-link to unverified pre-registered email | 1.6.11 | **YES — CRITICAL (F2)** |
| `GHSA-p6v2-xcpg-h6xw` rate limiter IPv6 prefix rotation | 1.4.17 | **YES — HIGH (F9)** |
| `GHSA-2vg6-77g8-24mp` stale sessions after user deletion | 1.6.11 | No — requires `secondaryStorage` |
| `GHSA-qq9h-g4jm-xgf3` pre-account hijack on magic-link/email-OTP | 1.6.22 | No — no magic-link / email-OTP plugin |
| `GHSA-965c-763c-88jm` OAuth state as magic link | 1.7.7 | No — no magic-link plugin |
| `GHSA-wxw3-q3m9-c3jr` OAuth callback state mismatch | 1.6.2 | No — requires `storeStateStrategy: "cookie"` + `genericOAuth` |
| `GHSA-86j7-9j95-vpqj` stored XSS via `javascript:` redirect_uri | 1.6.13 | No — no `oidc-provider`/`mcp` plugin |
| `GHSA-9h47-pqcx-hjr4`, `GHSA-fmh4-wcc4-5jm3`, `GHSA-392p-2q2v-4372`, `GHSA-7w99-5wm4-3g79`, `GHSA-pw9m-5jxm-xr6h`, `GHSA-q84f-53jg-9ppm` | — | No — oidc-provider / organization / device-login plugins not used |

Note the earlier remediation already bumped `next 16.4.2 → 16.4.5` ("clears 10 security advisories", PR #21)
and `zod 4.2.1 → 4.6.7` ("memory-exhaustion advisory", PR #22). Both hold: 0 advisories each today.
`better-auth` was left at 1.4.10 — that is the gap.

*Fix direction:* pin `better-auth >= 1.6.11` (which also clears 1.4.17) in the new service, and
re-audit the current app. Whatever the pin, add a CI `osv-scanner`/`bun audit` step — the repo has no CI,
so a green lockfile is only ever as current as the last human to look.

### Scripts

`scripts/reset-auth-tables.ts:5-11` drops `user`, `session`, `account`, `verification`, `passkey` with
`CASCADE` against whatever `DATABASE_URL` names, and `process.exit(0)`s regardless of outcome. It is not
wired into `package.json` (good), but `bun run scripts/reset-auth-tables.ts` next to a `.env.local` that
can point at prod (`AGENTS.md` § Database environments) is one shell mistake from wiping auth. The other
11 scripts are read-only or additive; `migration.ts.temp` at the repo root is dead code that writes users.

---

## 10. Data exposure — where reads return more than they should

| Surface | Leaks | Evidence |
|---|---|---|
| `GET /api/profile/[userId]` | full row: `passport`, `stats`, `role`, `is_supporter`, `total_contribution`, `supporter_expires_at`; ignores `isPrivate` | `app/api/profile/[userId]/route.ts:14-20,33-56` |
| `getFullProfileData` / `getProfileByUsername` | same + `moderator_regions`, badge `evidence_url`, owned cafes (incl. unpublished) | `profile.ts:228-229,764` |
| `getPublicProfileData` | reviews + visit history for any id; no privacy check | `profile.ts:327-350` |
| `getFollowers` / `getFollowing` | follow graph of private accounts | `social.ts:379-497` |
| `getUserSuggestions(userId)` | another user's suggestions and `admin_notes` | `suggestions.ts:174-192` |
| `system-logs` | any moderator reads/writes the full audit trail, no region scoping | `system-logs.ts:130,306`; `admin.ts:267-279` |
| `getCafeMenuItems` | `last_updated_by` (user uuid) for any cafe | `owner.ts:905-935` |
| `getPendingClaims` | claimant identity + proof text (correctly region-scoped, note only) | `claim.ts:284-362` |
| `apikey` table | full key material in a `text` column; `listApiKeys` returns prefix/start only (fine) | `db/schema/auth.ts:153` |

**Existing remediations already in place — do not regress:**

* `utils/filters.ts` is the single source of cafe visibility. `publicCafeConditions()` enforces
  `is_test = false` (except in a development build), `is_published`, `is_active`; `omitTestCafes` and
  `excludeTestCafeReferences` cover the narrower cases. It exists *because* one public query forgot a
  predicate and leaked a test cafe onto the landing page check-in prompt (`utils/filters.ts:6-25`, `publicCafeConditions` at `:77-94`,
  commit `5ddd607 fix: close test-cafe leaks`). Every new public read must spread it.
* `getCafeBySlug` filters unpublished **by default** and requires an explicit
  `{ includeUnpublished: true }` to see drafts (`cafe.ts:155-160`).
* Ownership proofs are never public URLs — private bucket → object key → 1-hour presigned GET behind an
  admin/moderator check, in three independent places.
* `deleteApiKey` / `createApiKey` / `listApiKeys` are role-gated with a 3-key cap
  (`api-keys.ts:9,45,86,128`).
* `logSystemAction` redacts `password`/`token`/`secret`/`apiKey` keys and truncates to 1000 chars
  (`system-logs.ts:106-133`), and remaps non-UUID entity ids to a nil UUID instead of throwing
  (`system-logs.ts:64-80`).

---

## 11. Existing remediations worth preserving (git history + docs)

From `docs/superpowers/specs/2026-11-05-remediation-sweep-spec.md` and
`docs/superpowers/plans/2026-11-05-remediation-sweep.md`, shipped as PR #20 (`513d37d`):

| ID | Fix | Must not regress |
|---|---|---|
| SEC-1 | `updateCafeAsOwner` field allowlist (`utils/owner/owner-editable-fields.ts`, 42 keys, `PROTECTED_CAFE_COLUMNS`, `isOwnerEditableField`) — unknown keys **rejected by name**, not stripped | The new API's owner-update endpoint must use the same module. Note F3 shows this pattern was never applied to `approveSuggestion` |
| SEC-2 | `getMenuItemSuggestionsForCafe` ownership check (`menu-suggestions.ts:109-124`) | Any cafe-scoped read |
| CACHE-1 | revalidation paths corrected | — |
| TRUTH-1..4 | owner-facing copy corrections; **no** verified badge promise, stamp renders in Passport only | Copy only |
| — | `resolveBlogStatus` (`utils/blog/moderation.ts:3-6`): a non-admin request for `"published"` becomes `"pending"`. `createBlogPost` additionally forces `category: "community"`, `status: "pending"` for `role === "user"` (`blog.ts:688-695`) | Blog parity. Contrast F6 (events) and F15 (`featured`) where the equivalent gate is missing |
| — | `canManageEvent` = admin/mod ∨ author ∨ cafe owner (`events.ts:90-99`), `isAssignableCafe` rejects test cafes (`:76-88`) | — |
| — | `claim.ts` / `suggestions.ts` region scoping with a generic `"Not found or unauthorized"` | Moderator scoping in the new API |
| — | `getModeratorRegionsForCurrentUser` returns `[]` for admins → "unrestricted"; a `moderatorRegions: []` for a **moderator** therefore also means unrestricted (`utils/moderation/region-access.ts:17-19,30-42`). Intentional, but it means "restricted to nothing" is unrepresentable | Carry the semantics over explicitly, and consider a sentinel |
| #21 | `next 16.4.2 → 16.4.5` | 0 advisories today |
| #22 | `zod 4.2.1 → 4.6.7` | 0 advisories today |
| #26 | test-cafe leak closure, Manila-anchored leaderboards (`utils/filters.ts`) | — |
| #27 | cafe search built in Drizzle, ambient-timezone helpers removed | — |
| #17 | cafe image upload allowed before the cafe row exists (`upload/route.ts:66-70`) | Don't "fix" this into a hard failure — the submit flow depends on it |

Repository conventions that are load-bearing for security and must be kept: server actions return
`{ success, error?, data? }`; `getCurrentUser()` first; `revalidatePath` after mutation; **no destructive
SQL, additive migrations only** (`AGENTS.md`); `"use server"` modules may only export async functions —
which is *why* `owner-editable-fields.ts` lives in `utils/owner/` and is also the reason the storage
delete actions are directly callable.

---

## 12. Concrete requirements for `api.grounds.ph`

Paste-ready, derived only from the findings above.

1. **Auth:** Better Auth `>= 1.6.11`; `accountLinking.disableImplicitLinking: true`;
   `requireEmailVerification: true`; no `allowDifferentEmails`; explicit
   `session.cookieCache`, `advanced.cookiePrefix`, `advanced.defaultCookieAttributes`
   (`secure`, `sameSite`); `trustedOrigins` includes every first-party origin.
2. **Session resolution:** one `requireUser()` helper wrapping `auth.api.getSession()`; no hand-rolled
   token lookups; every protected route calls it; nothing trusts a body/query parameter for identity.
3. **Authorisation:** one ownership module; every mutating route resolves the resource row **first**, then
   checks `ownerIds`/`authorId`/`userId`/role, then writes. No URL-addressed deletes.
4. **Field writes:** one allowlist per entity (extend `utils/owner/owner-editable-fields.ts`); reject
   unknown keys with the key name; never `fieldMap[key] || key`.
5. **Validation:** Zod schema on the body of **every** mutating route and every query string; max lengths
   on every string; `z.string().base64().max(N)` on image payloads; reject unknown keys.
6. **Rate limits:** per-user token buckets for AI (plus a global daily spend cap), email, Discord, storage
   bytes/day, and all writes; key on the session user id, never on a client-supplied id; IPv6-safe
   normalisation.
7. **CSRF/CORS:** explicit origin allowlist; cookie-auth mutations require `Origin` match + double-submit
   token; explicit body-size limit per route; no wildcard CORS; no credentials on non-first-party origins.
8. **Secrets:** `requiredEnv()` at boot; no `|| ""` fallbacks for credentials; no module-scope env freeze
   for rotatable secrets; `crypto.timingSafeEqual` for every shared-secret comparison (cron, webhooks).
9. **Webhooks:** signature verification + timestamp window + idempotency key persisted before side effects;
   `POST` only; no side effects on `GET`.
10. **Storage:** server-generated keys; content type from sniffed bytes; bucket→role table; deletes take a
    row id and resolve the key server-side.
11. **Observability:** audit-log writes must be server-originated only (no public `logSystemAction`
    equivalent); logs readable by role **and** region.
12. **CI:** `bun lint`, `bun run test` twice (`TZ=UTC` too, per `AGENTS.md`), and an OSV scan on every PR.
    The repo has none today, which is why a 4-advisory-critical `better-auth` pin survived 20+ commits.

---

## 13. Findings I deliberately did **not** raise

Listed so the absence of a finding is not read as an oversight:

* **SQL injection** — every dynamic query is a parameterised Drizzle `sql` template; LIKE metacharacters
  are escaped centrally.
* **HTML injection into email** — React Email escapes; no raw HTML string is ever passed to Resend.
* **Path traversal in storage keys** — R2/S3 keys are literal strings; `..` does not traverse. Names are
  generated.
* **SVG upload XSS** — SVG is not in any bucket's `allowedExtensions`.
* **Enumeration via password reset** — `app/api/auth/reset-password/route.ts:34-46` always returns success.
* **Hardcoded credentials** — none; `.env.local` is untracked.
