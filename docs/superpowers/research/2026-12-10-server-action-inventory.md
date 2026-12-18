# GroundsPH — Current Server-Action & Route-Handler Inventory (verified)

> Audit date: this run (supersedes `docs/api-inventory.md`, dated 2025-07-17).
> Purpose: input to the `api.grounds.ph` ElysiaJS spec. Every row below was read from source;
> nothing is inferred from the stale doc.
> Repo: `/Users/adrianbonpin/Documents/Code/personal/groundsph` (read-only audit; `node_modules` not installed, app not run).

## 0. Method & how to read the tables

* Every file in `app/api/actions/**` (49 files, incl. `admin/feature-flags.ts`) and every
  `app/api/**/route.ts` (11 files) was parsed for top-level declarations; bodies were scanned for
  Next.js context reads, auth calls, DB writes and external side effects.
* **R/W**: `W` = the body contains `.insert(`, `.update(`, `.delete(` or `db.transaction`.
  `R` = read-only. (`getCurrentWeather` is forced to `R`: its only `.delete(` is a `Map.delete`.)
* **Authorisation evidence** lists the *helper calls actually present in the body*. Helpers are the
  real gate — see §4.4 for what each one means. `**NONE**` = no auth call of any kind in the body.
  Guards that live one level down (`canManageEvent`, `canWriteMenuDirectly`, `isOwnerOfCafe`) are
  named explicitly; a body with only `getCurrentUser()` has **no** role/ownership check.
* **Reachability**: `N importer(s)` = number of non-test files under `app/ components/ utils/ hooks/
  emails/ lib/ scripts/ db/` that reference the export; `internal-only` = no external importer but
  used inside its own file; `test-only` = only tests reference it; 🔴 **DEAD** = referenced nowhere.
* A `"use server"` file makes **every export a callable endpoint**, so dead exports are still live
  attack surface until deleted.

## 1. Headline counts

| Item | Count |
|---|---|
| `route.ts` endpoints | **11** (14 method handlers) |
| Server-action files under `app/api/actions/` | **49** |
| Exported functions under `app/api/actions/` | **361** |
| … of those, writes (DB mutation) | **134** |
| … of those, reads | **227** |
| Additional `"use server"` modules in `utils/` | **3** (`utils/storage/actions.ts` 21 fns, `utils/chat-session.ts` 3 fns, `utils/ai/chat-stream.ts` 1 fn) |
| **Total callable server functions** | **386** |
| Functions with **no** auth call in the body | **104** (97 reads — mostly intentionally public; 11 Discord notifiers in `notify.ts`) |
| Writes with **no** auth call | **6** real (+1 scan false positive) — §4.1 |
| Dead exports (referenced nowhere at all) | **46** |
| Internal-only exports (no external importer, used in-file) | 16 |
| Test-only exports (only `__tests__` reference them) | 3 |
| Cron entry points | 1 route + 5 `logic.ts` jobs |
| Next-coupled files in `utils/`+`lib/` | 3 hard (`next/headers`, `next/cache`) + 4 type-only |

---

## 2. Route handlers (`app/api/**/route.ts`)

| # | Route | Methods | Request shape | Auth / authorisation | R/W | Next coupling | Side effects | Next-coupled helpers |
|---|---|---|---|---|---|---|---|---|
| 1 | `/api/auth/[...all]` | GET, POST | All Better Auth payloads (`/sign-in/email`, `/sign-up/email`, `/sign-out`, `/get-session`, `/passkey/*`, `/two-factor/*`, `/api-key/*`, `/callback/*`) | Better Auth itself | W | `toNextJsHandler(auth)` — **Next-only adapter** | sets/reads cookies, sends verification & reset emails | `lib/auth.ts` (`headers()`), `next/headers` |
| 2 | `/api/auth/reset-password` | POST | `{ email: string }` | none (always 200 to stop enumeration) | W | `NextRequest`/`NextResponse`, `headers()` | Better Auth `forgetPassword` → Resend email | `lib/auth.ts` |
| 3 | `/api/analytics/page-view` | POST | `{ cafeId: string; visitorId?: string; deviceType?: string; referrer?: string }` | **none** — anonymous write | W | `NextRequest`/`NextResponse` only (portable) | none | — |
| 4 | `/api/chat/stream` | POST | `{ message: string(1..2000); sessionId?: string(≥8); context?: ChatContext; history?: {role:"user"\|"assistant";content:string}[≤10] }` → SSE | optional session; `getCurrentUser()`; anonymous fallback via **cookie** session; rate limit per session id | W | `NextRequest`; `getOrCreateChatSessionId()` uses `cookies()` | AI stream, chat rate-limit table, conversation rows, in-app `chat_feedback` later | `utils/chat-session.ts` (`next/headers`), `lib/auth.ts` |
| 5 | `/api/chat-status` | GET | — → `{ enabled: boolean }` | none | R | none (plain `Response.json`) | — | — |
| 6 | `/api/cron/daily` | GET | `Authorization: Bearer $CRON_SECRET` (or raw token) | shared secret, compared with `!==` | W | `NextRequest`/`NextResponse` | 5 jobs: subscriptions, voucher expiry, hidden gems, leaderboard snapshots, log cleanup | cron `logic.ts` pulls in `hidden-gems.ts`, `leaderboard.ts` |
| 7 | `/api/discount/claim/[campaignId]` | GET | path param `campaignId` | none | R | `NextResponse.redirect` + `request.url` | — (redirect to `/profile/vouchers?claim=…`, default 307) | — |
| 8 | `/api/ocr/stream` | POST | `{ cafeId?: string; imageBase64: string; mimeType?: "image/jpeg"\|"image/png"\|"image/webp"\|"image/avif"\|"image/gif" }` → SSE | `getCurrentUser()`, **401 if anonymous**; no ownership check on `cafeId` | R (reads menu for dedupe) | `NextRequest`; `ReadableStream` | OpenAI-compatible vision call, 180 s timeout | `menu-ocr.ts:deduplicateMenuItems` |
| 9 | `/api/profile/[userId]` | GET | path param `userId` → snake_case profile + `owned_cafe_count` | **none** (public read; 404 unknown) | R | `NextResponse` only | — | — |
| 10 | `/api/storage/upload` | POST | multipart: `file`, `bucket`, `cafeId?` | `getCurrentUser()`, 401 if anonymous; **no per-bucket ownership check** (any logged-in user may upload into `badges/`, any `cafeId` path) | W | `NextRequest`/`request.formData()` | R2 `PutObject` on `cdn.grounds.ph` | `lib/auth.ts` |
| 11 | `/api/webhooks/kofi` | POST, GET | `application/x-www-form-urlencoded`, `data=<json>` | Ko-fi `verification_token` compared (`===`) to `KOFI_WEBHOOK_VERIFICATION_TOKEN` | W | `NextRequest`/`NextResponse` | inserts `supporter_subscriptions`, updates `profiles`, awards badges, Discord webhook | `utils/kofi.ts`, `utils/badges/badge-logic.ts` |

### 2b. Cron jobs (`app/api/cron/daily/*/logic.ts`) — not routes, but part of the surface

| File | Export | Signature | Notes |
|---|---|---|---|
| `check-subscriptions/logic.ts` | `checkSubscriptions()` | `Promise<CheckSubscriptionsResult>` | expires cafe + supporter subscriptions |
| `expire-vouchers/logic.ts` | `expireVouchers()` | `Promise<ExpireVouchersResult>` | discounts |
| `hidden-gems/logic.ts` | `updateHiddenGems()` | `Promise<HiddenGemsResult>` | wraps `actions/hidden-gems.evaluateHiddenGems()` |
| `leaderboard-snapshots/logic.ts` | `runLeaderboardSnapshots()` | `Promise<LeaderboardSnapshotsResult>` | monthly snapshots |
| `system-logs-cleanup/logic.ts` | `cleanupSystemLogs()`, `initializeLogRetention()` | `Promise<LogCleanupResult>`, `Promise<void>` | retention_days from settings |

---

## 3. Server actions under `app/api/actions/`

49 files, 361 exported functions. Signature text below is verbatim from source (whitespace collapsed).
`Auth evidence` and `Side effects` are scanned from the function body only.


#### `app/api/actions/action-confirmation.ts` — 10 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `hasPasskeySetup` | `export async function hasPasskeySetup(userId?: string): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | internal-only |
| 2 | `hasTOTPSetup` | `export async function hasTOTPSetup(): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | internal-only |
| 3 | `hasPasswordSetup` | `export async function hasPasswordSetup(): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | internal-only |
| 4 | `getUserConfirmationStatus` | `export async function getUserConfirmationStatus( userId?: string ): Promise<UserConfirmationStatus>` | R | **NONE** | — | — | 1 importer |
| 5 | `verifyPasskeyForAction` | `export async function verifyPasskeyForAction(): Promise<ActionConfirmationResult>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 6 | `completePasskeyVerification` | `export async function completePasskeyVerification(): Promise<ActionConfirmationResult>` | R | **NONE** | — | — | internal-only |
| 7 | `verifyTOTPForAction` | `export async function verifyTOTPForAction( code: string ): Promise<ActionConfirmationResult>` | R | **NONE** | — | — | internal-only |
| 8 | `verifyPasswordForAction` | `export async function verifyPasswordForAction( password: string ): Promise<ActionConfirmationResult>` | R | auth.api.getSession() | `headers()` | — | internal-only |
| 9 | `verifyActionConfirmation` | `export async function verifyActionConfirmation( method: ConfirmationMethod, credentials: { code?: string; password?: string } ): Promise<ActionConfirmationResult>` | R | **NONE** | — | — | 1 importer |
| 10 | `requireActionConfirmation` | `export async function requireActionConfirmation( action: SensitiveAction, verificationResult: ActionConfirmationResult ): Promise<{ success: boolean; error?: string }>` | R | **NONE** | — | — | 🔴 **DEAD** |

#### `app/api/actions/admin-stats.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getSystemStats` | `export async function getSystemStats(): Promise<StatsResult>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |

#### `app/api/actions/admin.ts` — 60 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `updateUserActivityStats` | `export async function updateUserActivityStats(userId: string): Promise<void>` | W | **NONE** | — | — | 3 importers |
| 2 | `getLeaderboardSnapshotStatus` | `export async function getLeaderboardSnapshotStatus(months: string[]): Promise<{ success: boolean data?: Array<{ yearMonth: string userCount: number cafeCount: number hasMissing: boolean }> error?: string }>` | R | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 3 | `backfillAllMissingLeaderboardSnapshots` | `export async function backfillAllMissingLeaderboardSnapshots(months: string[]): Promise<{ success: boolean message: string processed?: number }>` | R | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 4 | `isAdmin` | `export async function isAdmin(): Promise<boolean>` | R | isAdmin(), getCurrentUser(), profiles.role read | — | — | 14 importers |
| 5 | `getUserRole` | `export async function getUserRole(): Promise<'admin' \| 'moderator' \| 'writer' \| 'user' \| null>` | R | getUserRole(), getCurrentUser(), profiles.role read | — | — | 10 importers |
| 6 | `getPendingCafes` | `export async function getPendingCafes(): Promise<CafeWithRatings[]>` | R | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |
| 7 | `approveCafe` | `export async function approveCafe(cafeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | Resend email, badge awarding | 2 importers |
| 8 | `rejectCafe` | `export async function rejectCafe(cafeId: string, reason?: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | Resend email, storage delete | 2 importers |
| 9 | `deleteCafe` | `export async function deleteCafe(cafeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | storage delete | 2 importers |
| 10 | `getCafeById` | `export async function getCafeById(cafeId: string): Promise<CafeWithRatings \| null>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 11 | `updateCafe` | `export async function updateCafe( cafeId: string, updates: Partial<{ name: string description: string \| null address_display: string region: string province: string city_municipality: string area: string \| null lat: number lng: number has_wifi: boolean has_smoking: boolean has_sockets: boolean has_parking: boolean has_aircon: boolean is_pet_friendly: boolean has_outdoor_seating: boolean has_indoor_seating: boolean has_restroom: boolean has_bidet: boolean has_non_dairy: boolean milk_options: string[] serves_food: boolean is_work_friendly: boolean price_level: "budget" \| "mid" \| "premium" \| "luxury" specialty: string[] tags: string[] brew_methods: string[] payment_methods: string roaster: string \| null operating_hours: Record<string, unknown>[] \| null website_url: string \| null phone: string \| null email: string \| null socials: Record<string, unknown>[] \| null thumbnail: string \| null gallery: string[] \| null slug: string is_verified: boolean owner_ids: string[] \| null is_hidden_gem: boolean finding_hint: string \| null is_chain: boolean is_halal_certified: boolean straw_type: string straw_type_other: string }> ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 1 importer |
| 12 | `bulkMarkAsChain` | `export async function bulkMarkAsChain( cafeIds: string[], isChain: boolean ): Promise<AdminActionResult & { count?: number }>` | W | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |
| 13 | `adminDeleteCafeImage` | `export async function adminDeleteCafeImage(imageUrl: string, cafeId?: string): Promise<AdminActionResult>` | R | getCurrentUser(), profiles.role read | — | storage delete | 1 importer |
| 14 | `updateCafeImages` | `export async function updateCafeImages( cafeId: string, patch: { thumbnail?: string \| null; gallery?: string[] } ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 1 importer |
| 15 | `getPublishedCafes` | `export async function getPublishedCafes(): Promise<CafeWithRatings[]>` | R | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |
| 16 | `getPaginatedCafes` | `export async function getPaginatedCafes(params: CafePaginationParams): Promise<PaginatedCafesResult>` | R | getCurrentUser(), profiles.role read | — | — | 3 importers |
| 17 | `getCafeFilterOptions` | `export async function getCafeFilterOptions(): Promise<CafeFilterOptions>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 18 | `unpublishCafe` | `export async function unpublishCafe(cafeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 2 importers |
| 19 | `getCafeStory` | `export async function getCafeStory(cafeId: string): Promise<{ id: string; content: string } \| null>` | R | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |
| 20 | `upsertCafeStory` | `export async function upsertCafeStory(cafeId: string, content: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 21 | `deleteCafeStory` | `export async function deleteCafeStory(cafeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 22 | `adminCleanupOrphanedImages` | `export async function adminCleanupOrphanedImages(): Promise<{ success: boolean deleted?: { cafes: number reviews: number avatars: number blogs: number events: number menuPhotos: number badges: number ownershipProofs: number collections: number crawls: number } error?: string }>` | R | getCurrentUser(), profiles.role read | — | storage delete | 1 importer |
| 23 | `adminProcessAvatarQueue` | `export async function adminProcessAvatarQueue(): Promise<{ success: boolean processed?: number error?: string }>` | R | getCurrentUser(), profiles.role read | — | storage delete | 1 importer |
| 24 | `getReportedReviews` | `export async function getReportedReviews(): Promise<ReviewForModeration[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 25 | `getFlaggedReviews` | `export async function getFlaggedReviews(): Promise<ReviewForModeration[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 26 | `getReviewsForModeration` | `export async function getReviewsForModeration( status?: 'published' \| 'hidden' \| 'flagged' ): Promise<ReviewForModeration[]>` | R | getCurrentUser(), profiles.role read | — | — | internal-only |
| 27 | `moderateReview` | `export async function moderateReview( reviewId: string, newStatus: 'published' \| 'hidden' \| 'flagged' ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 28 | `deleteReviewAsAdmin` | `export async function deleteReviewAsAdmin(reviewId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | storage delete | 1 importer |
| 29 | `getAllBadgeDefinitions` | `export async function getAllBadgeDefinitions(): Promise<BadgeDefinition[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 30 | `createBadgeDefinition` | `export async function createBadgeDefinition(badge: { name: string description: string image_url: string category: 'achievement' \| 'monetary' \| 'social' rarity: 'common' \| 'rare' \| 'legendary' metadata?: Record<string, unknown> }): Promise<AdminActionResult & { badge?: BadgeDefinition }>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 31 | `updateBadgeDefinition` | `export async function updateBadgeDefinition( badgeId: string, updates: Partial<{ name: string description: string image_url: string category: 'achievement' \| 'monetary' \| 'social' rarity: 'common' \| 'rare' \| 'legendary' metadata: Record<string, unknown> \| null }> ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 32 | `deleteBadgeDefinition` | `export async function deleteBadgeDefinition(badgeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | storage delete | 1 importer |
| 33 | `awardBadgeToUser` | `export async function awardBadgeToUser( userId: string, badgeId: string, evidenceUrl?: string ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | badge awarding | 1 importer |
| 34 | `revokeBadgeFromUser` | `export async function revokeBadgeFromUser(userId: string, badgeId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 35 | `searchUsersForBadge` | `export async function searchUsersForBadge(query: string): Promise<{ id: string username: string display_name: string avatar_url: string \| null }[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 36 | `searchUsersForOwner` | `export async function searchUsersForOwner(query: string): Promise<{ id: string username: string display_name: string avatar_url: string \| null }[]>` | R | **NONE** | — | — | 1 importer |
| 37 | `getOwnerProfiles` | `export async function getOwnerProfiles(ownerIds: string[]): Promise<{ id: string username: string display_name: string avatar_url: string \| null }[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 38 | `getUsersWithBadge` | `export async function getUsersWithBadge( badgeId: string, limit: number = 20, offset: number = 0 ): Promise<{ users: { user_id: string username: string display_name: string avatar_url: string \| null awarded_at: string \| null }[] total: number hasMore: boolean }>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 39 | `awardBadgeToAllUsers` | `export async function awardBadgeToAllUsers(badgeId: string): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser(), profiles.role read | — | badge awarding | 1 importer |
| 40 | `getFeaturedSchedules` | `export async function getFeaturedSchedules(): Promise<FeaturedSchedule[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 41 | `checkFeaturedConflict` | `export async function checkFeaturedConflict( startDate: string, endDate: string, regionContext: string \| null, excludeId?: string ): Promise<{ hasConflict: boolean; conflictingCafe?: string }>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 42 | `createFeaturedSchedule` | `export async function createFeaturedSchedule(schedule: { cafe_id: string start_date: string end_date: string region_context: string \| null priority?: number custom_title?: string custom_description?: string }): Promise<AdminActionResult & { schedule?: FeaturedSchedule }>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 43 | `updateFeaturedSchedule` | `export async function updateFeaturedSchedule( scheduleId: string, updates: Partial<{ cafe_id: string start_date: string end_date: string region_context: string \| null is_active: boolean priority: number custom_title: string \| null custom_description: string \| null }> ): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 44 | `deleteFeaturedSchedule` | `export async function deleteFeaturedSchedule(scheduleId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 45 | `searchCafesForFeatured` | `export async function searchCafesForFeatured(query: string): Promise<{ id: string name: string slug: string thumbnail: string city_municipality: string region: string }[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 46 | `getPendingVerifications` | `export async function getPendingVerifications(): Promise<OwnerVerificationForAdmin[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 47 | `getAllVerifications` | `export async function getAllVerifications(status?: 'pending' \| 'approved' \| 'rejected'): Promise<OwnerVerificationForAdmin[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 48 | `approveVerification` | `export async function approveVerification(requestId: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 49 | `rejectVerification` | `export async function rejectVerification(requestId: string, reason: string): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 50 | `sendVerificationEmail` | `export async function sendVerificationEmail(requestId: string): Promise<AdminActionResult>` | R | getCurrentUser(), profiles.role read | — | Resend email | 1 importer |
| 51 | `searchUsersForRoleAssignment` | `export async function searchUsersForRoleAssignment(query: string, limit: number = 10): Promise<TeamMember[]>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 52 | `updateUserRole` | `export async function updateUserRole(targetUserId: string, newRole: UserRole): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read, moderator-region | — | — | 1 importer |
| 53 | `updateModeratorRegions` | `export async function updateModeratorRegions(targetUserId: string, regions: string[]): Promise<AdminActionResult>` | W | getCurrentUser(), profiles.role read, moderator-region | — | — | 1 importer |
| 54 | `getAdminsAndModerators` | `export async function getAdminsAndModerators(): Promise<TeamMember[]>` | R | getCurrentUser(), profiles.role read, moderator-region | — | — | 1 importer |
| 55 | `getPaginatedUsers` | `export async function getPaginatedUsers(params: UserPaginationParams): Promise<PaginatedUsersResult>` | R | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |
| 56 | `deleteUserAsAdmin` | `export async function deleteUserAsAdmin(userId: string): Promise<AdminActionResult>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 57 | `getProfilesForAdmin` | `export async function getProfilesForAdmin(options: { limit?: number offset?: number search?: string sortField?: ProfileSortField sortDirection?: ProfileSortDirection }): Promise<GetProfilesResult>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 58 | `backfillLeaderboardSnapshots` | `export async function backfillLeaderboardSnapshots( yearMonth: string, options?: { force?: boolean; dryRun?: boolean } ): Promise<BackfillResult>` | W | isAdmin() | — | — | 1 importer |
| 59 | `deleteLeaderboardSnapshots` | `export async function deleteLeaderboardSnapshots( yearMonth: string ): Promise<{ success: boolean; message: string; deletedCount?: number }>` | W | isAdmin() | — | — | 1 importer |
| 60 | `setCafeTestFlag` | `export async function setCafeTestFlag( cafeId: string, isTest: boolean ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser(), profiles.role read | — | — | 🔴 **DEAD** |

#### `app/api/actions/admin/feature-flags.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getChatEnabledFlag` | `export async function getChatEnabledFlag(): Promise<FeatureFlagResult>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 2 | `setChatEnabled` | `export async function setChatEnabled( enabled: boolean ): Promise<FeatureFlagResult>` | W | getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 1 importer |

#### `app/api/actions/ai.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `listModelsAction` | `export async function listModelsAction(): Promise<{ success: boolean; models?: string[]; error?: string; }>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 2 | `generateExcerptAction` | `export async function generateExcerptAction( content: string ): Promise<ActionResponse>` | R | **NONE** | — | AI call | 1 importer |

#### `app/api/actions/analytics.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafeAnalytics` | `export async function getCafeAnalytics( cafeId: string, days: number = 30 ): Promise<CafeAnalytics \| null>` | R | getCurrentUser() | — | — | 1 importer |
| 2 | `exportCafeAnalyticsCSV` | `export async function exportCafeAnalyticsCSV( cafeId: string, days: 7 \| 30 \| 90 ): Promise<AnalyticsExportResult<{ csv: string; filename: string }>>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/api-keys.ts` — 3 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `listApiKeys` | `export async function listApiKeys(): Promise<ApiKeyActionResult>` | R | isAdminOrModerator() | `headers()` | — | 1 importer |
| 2 | `createApiKey` | `export async function createApiKey( name?: string, expiresAt?: Date ): Promise<ApiKeyActionResult>` | R | isAdminOrModerator() | `headers()` | — | 1 importer |
| 3 | `deleteApiKey` | `export async function deleteApiKey(keyId: string): Promise<ApiKeyActionResult>` | R | isAdminOrModerator() | `headers()` | — | 1 importer |

#### `app/api/actions/auth.ts` — 8 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getLinkedAccounts` | `export async function getLinkedAccounts(): Promise<LinkedAccount[]>` | R | auth.api.getSession() | `headers()` | — | 1 importer |
| 2 | `hasPassword` | `export async function hasPassword(): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | 1 importer |
| 3 | `setPassword` | `export async function setPassword(password: string): Promise<{ success: boolean; error?: string }>` | R | auth.api.getSession() | `headers()` | — | 1 importer |
| 4 | `userHasPasskey` | `export async function userHasPasskey(): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | 🔴 **DEAD** |
| 5 | `userHasTOTP` | `export async function userHasTOTP(): Promise<boolean>` | R | auth.api.getSession() | `headers()` | — | internal-only |
| 6 | `getUserAuthMethods` | `export async function getUserAuthMethods(): Promise<UserAuthMethods>` | R | auth.api.getSession() | `headers()` | — | 🔴 **DEAD** |
| 7 | `verifyUserPassword` | `export async function verifyUserPassword( password: string ): Promise<{ success: boolean; error?: string }>` | R | auth.api.getSession() | `headers()` | — | 🔴 **DEAD** |
| 8 | `verifyUserTOTP` | `export async function verifyUserTOTP( code: string ): Promise<{ success: boolean; error?: string }>` | R | auth.api.getSession() | `headers()` | — | 🔴 **DEAD** |

#### `app/api/actions/badges.ts` — 4 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getBadgeByName` | `export async function getBadgeByName( name: string, ): Promise<BadgeDetails \| null>` | R | **NONE** | — | — | 1 importer |
| 2 | `checkMyBadges` | `export async function checkMyBadges(): Promise<{ awardedBadges: string[]; error?: string }>` | R | getCurrentUser() | — | badge awarding | 1 importer |
| 3 | `trackMapUsage` | `export async function trackMapUsage(): Promise<{ awarded: boolean badgeName?: string error?: string }>` | R | getCurrentUser() | — | badge awarding | 🔴 **DEAD** |
| 4 | `backfillBadgesForAllUsers` | `export async function backfillBadgesForAllUsers(): Promise<BadgeBackfillResult>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |

#### `app/api/actions/blog-report.ts` — 5 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `reportBlogPost` | `export async function reportBlogPost(input: BlogReportInput): Promise<BlogReportResult>` | W | getCurrentUser() | — | Discord | 1 importer |
| 2 | `getBlogReports` | `export async function getBlogReports( filters: BlogReportFilters = {} ): Promise<PaginatedBlogReportsResult>` | R | isAdminOrModerator() | — | — | 1 importer |
| 3 | `getPendingBlogReportsCount` | `export async function getPendingBlogReportsCount(): Promise<number>` | R | isAdminOrModerator() | — | — | 🔴 **DEAD** |
| 4 | `resolveBlogReport` | `export async function resolveBlogReport( reportId: string, resolution: ReportResolution, adminNotes?: string ): Promise<BlogReportResult>` | W | isAdminOrModerator(), getCurrentUser() | — | — | 1 importer |
| 5 | `archiveBlogPostForModeration` | `export async function archiveBlogPostForModeration(postId: string): Promise<BlogReportResult>` | W | isAdminOrModerator() | — | — | 1 importer |

#### `app/api/actions/blog.ts` — 19 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getPublishedBlogPosts` | `export async function getPublishedBlogPosts( params: BlogPaginationParams = {} ): Promise<PaginatedBlogResult>` | R | **NONE** | — | — | 6 importers |
| 2 | `getBlogPostBySlug` | `export async function getBlogPostBySlug(slug: string): Promise<BlogPost \| null>` | R | isAdminOrModerator(), getCurrentUser() | — | — | 1 importer |
| 3 | `autoSaveDraft` | `export async function autoSaveDraft(input: { postId?: string title: string content: string blocks?: BlogBlock[] \| null excerpt?: string coverImage?: string \| null category: BlogCategory tags?: string[] }): Promise<{ success: boolean; postId?: string; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 4 | `getFeaturedPosts` | `export async function getFeaturedPosts(limit: number = 5): Promise<BlogPost[]>` | R | **NONE** | — | — | 2 importers |
| 5 | `incrementViewCount` | `export async function incrementViewCount(postId: string): Promise<void>` | W | **NONE** | `headers()` | — | 1 importer |
| 6 | `getAdminBlogPosts` | `export async function getAdminBlogPosts(params: AdminBlogParams = {}): Promise<PaginatedBlogResult>` | R | isAdminOrModerator() | — | — | 2 importers |
| 7 | `getWriterBlogPosts` | `export async function getWriterBlogPosts(params: AdminBlogParams = {}): Promise<PaginatedBlogResult>` | R | getCurrentUser(), profiles.role read | — | — | 2 importers |
| 8 | `getWriterBlogPostById` | `export async function getWriterBlogPostById(id: string): Promise<BlogPost \| null>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |
| 9 | `getOwnerBlogPosts` | `export async function getOwnerBlogPosts(cafeId: string): Promise<BlogPost[]>` | R | isAdminOrModerator() | — | — | 1 importer |
| 10 | `createBlogPost` | `export async function createBlogPost(input: BlogPostInput): Promise<BlogActionResult>` | W | isAdminOrModerator(), getCurrentUser(), profiles.role read | — | Discord, revalidatePath/revalidateCafe* | 1 importer |
| 11 | `updateBlogPost` | `export async function updateBlogPost(postId: string, input: Partial<BlogPostInput>): Promise<BlogActionResult>` | W | isAdminOrModerator(), getCurrentUser() | — | — | 1 importer |
| 12 | `deleteBlogPost` | `export async function deleteBlogPost(postId: string): Promise<BlogActionResult>` | W | isAdminOrModerator(), getCurrentUser() | — | — | 4 importers |
| 13 | `publishBlogPost` | `export async function publishBlogPost(postId: string): Promise<BlogActionResult>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 14 | `archiveBlogPost` | `export async function archiveBlogPost(postId: string): Promise<BlogActionResult>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 15 | `approveBlogPost` | `export async function approveBlogPost(postId: string): Promise<BlogActionResult>` | W | isAdminOrModerator(), getCurrentUser() | — | Discord, in-app notification, revalidatePath/revalidateCafe* | 2 importers |
| 16 | `toggleFeatured` | `export async function toggleFeatured(postId: string, featured: boolean): Promise<BlogActionResult>` | W | isAdminOrModerator() | — | — | 🔴 **DEAD** |
| 17 | `createCommunityBlogPost` | `export async function createCommunityBlogPost(input: { title: string excerpt?: string content: string cover_image?: string \| null blocks?: BlogBlock[] \| null images?: string[] }): Promise<BlogActionResult>` | R | **NONE** | — | — | 1 importer |
| 18 | `getUserBlogPosts` | `export async function getUserBlogPosts(params: { page?: number; pageSize?: number } = {}): Promise<PaginatedBlogResult>` | R | getCurrentUser() | — | — | 2 importers |
| 19 | `getBlogPostById` | `export async function getBlogPostById(postId: string): Promise<BlogPost \| null>` | R | isAdminOrModerator(), getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/cafe-crawls.ts` — 14 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `createCafeCrawl` | `export async function createCafeCrawl(input: unknown): Promise<CreateCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 2 | `getPublicCafeCrawls` | `export async function getPublicCafeCrawls( page = 1, pageSize = 12, sortBy: "recent" \| "popular" = "recent", search?: string ): Promise<GetPublicCafeCrawlsResult>` | R | **NONE** | — | — | 1 importer |
| 3 | `getCafeCrawlById` | `export async function getCafeCrawlById(id: string): Promise<CafeCrawlDetail \| null>` | W | getCurrentUser() | `headers()` | — | 1 importer |
| 4 | `getCafeCrawlBySlug` | `export async function getCafeCrawlBySlug(slug: string): Promise<CafeCrawlDetail \| null>` | W | getCurrentUser() | `headers()` | — | 2 importers |
| 5 | `updateCafeCrawl` | `export async function updateCafeCrawl(id: string, input: unknown): Promise<UpdateCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 6 | `reorderCafeCrawl` | `export async function reorderCafeCrawl(id: string, input: unknown): Promise<ReorderCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | test-only |
| 7 | `toggleSaveCafeCrawl` | `export async function toggleSaveCafeCrawl(crawlId: string): Promise<ToggleSaveCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 8 | `toggleLikeCafeCrawl` | `export async function toggleLikeCafeCrawl(crawlId: string): Promise<ToggleLikeCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 9 | `reportCafeCrawl` | `export async function reportCafeCrawl(input: { crawlId: string reason: string details?: string }): Promise<ReportCafeCrawlResult>` | W | getCurrentUser() | — | — | 1 importer |
| 10 | `getSavedCafeCrawls` | `export async function getSavedCafeCrawls(): Promise<CafeCrawlListItem[]>` | R | getCurrentUser() | — | — | 2 importers |
| 11 | `getUserCafeCrawls` | `export async function getUserCafeCrawls(userId?: string): Promise<CafeCrawlListItem[]>` | R | getCurrentUser() | — | — | 2 importers |
| 12 | `searchCafesForCrawl` | `export async function searchCafesForCrawl(query: string): Promise<CafeSearchResult[]>` | R | **NONE** | — | — | 1 importer |
| 13 | `searchCafeCrawls` | `export async function searchCafeCrawls(query: string): Promise<CrawlSearchResult[]>` | R | **NONE** | — | — | 1 importer |
| 14 | `deleteCafeCrawl` | `export async function deleteCafeCrawl(id: string): Promise<DeleteCafeCrawlResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |

#### `app/api/actions/cafe-edit-permission.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafeEditPermission` | `export async function getCafeEditPermission(cafeId: string): Promise<CafeEditPermission>` | R | getCurrentUser(), profiles.role read | — | — | 1 importer |

#### `app/api/actions/cafe.ts` — 13 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafeBySlug` | `export async function getCafeBySlug(slug: string, options: { includeTest?: boolean; includeUnpublished?: boolean } = {})` | R | **NONE** | — | — | 2 importers |
| 2 | `getDailyFeatured` | `export async function getDailyFeatured()` | R | **NONE** | — | — | 1 importer |
| 3 | `getLocationFeatured` | `export async function getLocationFeatured(city?: string, region?: string): Promise<CafeWithRatings \| null>` | R | **NONE** | — | — | 1 importer |
| 4 | `getAllCafes` | `export async function getAllCafes( page: number = 1, limit: number = 12, filters: CafeFilters = {} )` | R | **NONE** | — | — | 3 importers |
| 5 | `getReviewsByCafeId` | `export async function getReviewsByCafeId(cafeId: string)` | R | **NONE** | — | — | 🔴 **DEAD** |
| 6 | `getReviewsByCafeIdPaginated` | `export async function getReviewsByCafeIdPaginated( cafeId: string, page: number = 1, limit: number = 10 )` | R | **NONE** | — | — | 2 importers |
| 7 | `getPublishedCafeCount` | `export async function getPublishedCafeCount(): Promise<number>` | R | **NONE** | — | — | 1 importer |
| 8 | `searchCafesSimple` | `export async function searchCafesSimple(query: string)` | R | **NONE** | — | — | 1 importer |
| 9 | `searchCafesForBlog` | `export async function searchCafesForBlog(query: string)` | R | **NONE** | — | — | 1 importer |
| 10 | `getCafesByIds` | `export async function getCafesByIds(ids: string[])` | R | **NONE** | — | — | 2 importers |
| 11 | `getCafesBySlugs` | `export async function getCafesBySlugs(slugs: string[])` | R | **NONE** | — | — | 1 importer |
| 12 | `getAllPublishedCafes` | `export async function getAllPublishedCafes(): Promise<CafeWithRatings[]>` | R | **NONE** | — | — | 1 importer |
| 13 | `getUserPendingSubmissions` | `export async function getUserPendingSubmissions(): Promise<Array<{ id: string name: string slug: string thumbnail: string \| null created_at: string \| null city_municipality: string province: string }>>` | R | getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/chat-feedback.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitChatFeedback` | `export async function submitChatFeedback( messageId: string, rating: 1 \| -1, comment?: string ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/chat-history.ts` — 3 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `createConversation` | `export async function createConversation(sessionId: string): Promise<string>` | W | getCurrentUser() | — | — | 1 importer |
| 2 | `saveMessage` | `export async function saveMessage( conversationId: string, role: string, content: string \| null, toolCalls?: unknown, toolCallId?: string ): Promise<string>` | W | **NONE** | — | — | 1 importer |
| 3 | `endConversation` | `export async function endConversation(conversationId: string): Promise<void>` | W | **NONE** | — | — | 1 importer |

#### `app/api/actions/claim-supporter.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `claimSupporterStatus` | `export async function claimSupporterStatus(kofiEmail: string): Promise<ClaimResult>` | W | getCurrentUser() | — | badge awarding | 1 importer |

#### `app/api/actions/claim.ts` — 7 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getOwnershipProofSignedUrl` | `export async function getOwnershipProofSignedUrl( proofUrl: string ): Promise<{ success: boolean; url?: string; error?: string }>` | R | getCurrentUser(), profiles.role read | — | — | 3 importers |
| 2 | `submitCafeClaim` | `export async function submitCafeClaim( cafeId: string, proofText: string, proofDocumentUrl?: string, proofDocumentUrls?: string[] ): Promise<{ success: boolean; error?: string; claim?: CafeClaim }>` | W | getCurrentUser() | — | Discord | 2 importers |
| 3 | `getUserClaims` | `export async function getUserClaims(): Promise<CafeClaim[]>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 4 | `getUserClaimForCafe` | `export async function getUserClaimForCafe(cafeId: string): Promise<CafeClaim \| null>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 5 | `getPendingClaims` | `export async function getPendingClaims(): Promise<CafeClaim[]>` | R | getCurrentUser(), profiles.role read | — | — | 2 importers |
| 6 | `approveClaim` | `export async function approveClaim( claimId: string, notes?: string ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser(), profiles.role read | — | Resend email | 1 importer |
| 7 | `rejectClaim` | `export async function rejectClaim( claimId: string, notes?: string ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser(), profiles.role read | — | Resend email | 1 importer |

#### `app/api/actions/collection.ts` — 13 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `createCollection` | `export async function createCollection(data: { title: string description?: string coverImage?: string isPublic?: boolean })` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 2 importers |
| 2 | `updateCollection` | `export async function updateCollection( id: string, data: { title?: string description?: string coverImage?: string isPublic?: boolean items?: { cafeId: string; note?: string }[] } )` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 3 | `deleteCollection` | `export async function deleteCollection(id: string)` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 4 | `toggleLikeCollection` | `export async function toggleLikeCollection(collectionId: string)` | W | getCurrentUser() | — | — | 1 importer |
| 5 | `getCollectionBySlug` | `export async function getCollectionBySlug(slug: string)` | W | getCurrentUser() | `headers()` | — | 1 importer |
| 6 | `getUserCollections` | `export async function getUserCollections(userId?: string)` | R | getCurrentUser() | — | — | 2 importers |
| 7 | `getCollectionForEdit` | `export async function getCollectionForEdit(id: string)` | R | getCurrentUser() | — | — | 1 importer |
| 8 | `addCafeToCollection` | `export async function addCafeToCollection(collectionId: string, cafeId: string, note?: string)` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 9 | `removeCafeFromCollection` | `export async function removeCafeFromCollection(collectionId: string, cafeId: string)` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 10 | `getCollectionsWithCafeStatus` | `export async function getCollectionsWithCafeStatus(cafeId: string)` | R | getCurrentUser() | — | — | 1 importer |
| 11 | `searchCafesForCollection` | `export async function searchCafesForCollection(query: string)` | R | **NONE** | — | — | 1 importer |
| 12 | `toggleSaveCollection` | `export async function toggleSaveCollection(collectionId: string): Promise<ToggleSaveCollectionResult>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 13 | `getSavedCollections` | `export async function getSavedCollections(): Promise<CollectionListItem[]>` | R | getCurrentUser() | — | — | 2 importers |

#### `app/api/actions/community.ts` — 4 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getPublicCollections` | `export async function getPublicCollections( page: number = 1, pageSize: number = 12, sortBy: "recent" \| "popular" = "recent", search?: string ): Promise<{ collections: PublicCollection[]; total: number }>` | R | **NONE** | — | — | 2 importers |
| 2 | `searchUsers` | `export async function searchUsers( query: string, limit: number = 20 ): Promise<UserSearchResult[]>` | R | getCurrentUser() | — | — | 1 importer |
| 3 | `getFeaturedUsers` | `export async function getFeaturedUsers(limit: number = 8): Promise<UserSearchResult[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 4 | `searchCommunityContent` | `export async function searchCommunityContent(query: string): Promise<CommunitySearchResult>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/contact.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `sendContactEmail` | `export async function sendContactEmail(data: ContactFormData): Promise<{ success: boolean error?: string }>` | R | **NONE** | `FormData` | Resend email | 1 importer |

#### `app/api/actions/contributions.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafeContributions` | `export async function getCafeContributions( cafeId: string, limit: number = 20 ): Promise<ContributionLogWithAuthor[]>` | R | **NONE** | — | — | 1 importer |
| 2 | `getUserContributions` | `export async function getUserContributions( userId: string, limit: number = 50 ): Promise<ContributionLogWithCafe[]>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/discount.ts` — 15 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCampaignsForCafe` | `export async function getCampaignsForCafe( cafeId: string, filters?: CampaignFiltersInput ): Promise<ActionResult<{ campaigns: DiscountCampaign[]; stats: CampaignStats }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 1 importer |
| 2 | `getCampaignById` | `export async function getCampaignById( campaignId: string ): Promise<ActionResult<{ campaign: DiscountCampaign; stats: CampaignStats }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 2 importers |
| 3 | `createCampaign` | `export async function createCampaign( cafeId: string, input: CreateCampaignInput ): Promise<ActionResult<{ campaign: DiscountCampaign }>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 4 | `updateCampaign` | `export async function updateCampaign( campaignId: string, input: UpdateCampaignInput ): Promise<ActionResult<{ campaign: DiscountCampaign }>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 2 importers |
| 5 | `deleteCampaign` | `export async function deleteCampaign( campaignId: string ): Promise<ActionResult<void>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 6 | `generateVouchers` | `export async function generateVouchers( input: GenerateVouchersInput ): Promise<ActionResult<{ vouchers: { id: string; code: string }[] }>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 7 | `getPublicCampaignsForCafe` | `export async function getPublicCampaignsForCafe( cafeId: string ): Promise<ActionResult<{ campaigns: DiscountCampaign[] }>>` | R | **NONE** | — | — | 1 importer |
| 8 | `claimVoucher` | `export async function claimVoucher( input: ClaimVoucherByCodeInput ): Promise<ActionResult<{ voucher: { id: string; code: string; campaignName: string } }>>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 9 | `claimVoucherFromCampaign` | `export async function claimVoucherFromCampaign( input: ClaimVoucherInput ): Promise<ActionResult<{ voucher: { id: string; code: string; campaignName: string } }>>` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 2 importers |
| 10 | `redeemVoucher` | `export async function redeemVoucher( input: RedeemVoucherInput ): Promise<ActionResult<{ voucher: RedeemableVoucher }>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 11 | `getUserVouchers` | `export async function getUserVouchers(): Promise<ActionResult<{ vouchers: UserVoucher[] }>>` | R | getCurrentUser() | — | — | 1 importer |
| 12 | `getCampaignVouchers` | `export async function getCampaignVouchers( campaignId: string, page: number = 1, pageSize: number = 20 ): Promise<ActionResult<{ vouchers: CampaignVoucher[]; total: number }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 1 importer |
| 13 | `lookupVoucherByCode` | `export async function lookupVoucherByCode( code: string ): Promise<ActionResult<{ voucher: RedeemableVoucher }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 1 importer |
| 14 | `cancelVoucher` | `export async function cancelVoucher( voucherId: string ): Promise<ActionResult<void>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 15 | `getRedemptionLogs` | `export async function getRedemptionLogs( campaignId: string, page: number = 1, pageSize: number = 20 ): Promise<ActionResult<{ logs: VoucherRedemptionLog[]; total: number }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/events.ts` — 18 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `canAutoPublishCommunityEventForTest` | `export async function canAutoPublishCommunityEventForTest(input: { userId: string isAdminOrModerator: () => Promise<boolean> isOwner: (userId: string) => Promise<boolean> }): Promise<boolean>` | R | isAdminOrModerator() | — | — | internal-only |
| 2 | `getEvents` | `export async function getEvents( filters: EventFilters = {}, page: number = 1, pageSize: number = 20 ): Promise<{ events: EventWithCafe[]; total: number }>` | R | **NONE** | — | — | 2 importers |
| 3 | `getEvent` | `export async function getEvent(id: string): Promise<EventWithCafe \| null>` | R | **NONE** | — | — | internal-only |
| 4 | `getUpcomingEvents` | `export async function getUpcomingEvents(limit: number = 10): Promise<EventWithCafe[]>` | R | **NONE** | — | — | 2 importers |
| 5 | `getEventsForMonth` | `export async function getEventsForMonth( year: number, month: number, filters: Pick<EventFilters, "city" \| "region" \| "is_national"> = {} ): Promise<Event[]>` | R | **NONE** | — | — | 1 importer |
| 6 | `getLocalEvents` | `export async function getLocalEvents(city?: string, region?: string, limit: number = 10): Promise<EventWithCafe[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 7 | `getNationalEvents` | `export async function getNationalEvents(limit: number = 10): Promise<EventWithCafe[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 8 | `createEvent` | `export async function createEvent(input: EventInput): Promise<EventActionResult>` | W | isAdminOrModerator(), getCurrentUser() | — | — | 1 importer |
| 9 | `updateEvent` | `export async function updateEvent(eventId: string, input: Partial<EventInput>): Promise<EventActionResult>` | W | canManageEvent() | — | — | 1 importer |
| 10 | `deleteEvent` | `export async function deleteEvent(eventId: string): Promise<EventActionResult>` | W | canManageEvent() | — | — | 1 importer |
| 11 | `publishEvent` | `export async function publishEvent(eventId: string): Promise<EventActionResult>` | R | **NONE** | — | — | 1 importer |
| 12 | `cancelEvent` | `export async function cancelEvent(eventId: string): Promise<EventActionResult>` | R | **NONE** | — | — | 1 importer |
| 13 | `getAdminEvents` | `export async function getAdminEvents(page: number = 1, pageSize: number = 20): Promise<{ events: EventWithCafe[]; total: number }>` | R | isAdminOrModerator() | — | — | 1 importer |
| 14 | `getCafeEvents` | `export async function getCafeEvents(cafeId: string): Promise<EventWithCafe[]>` | R | isAdminOrModerator() | — | — | 1 importer |
| 15 | `submitCommunityEvent` | `export async function submitCommunityEvent(input: CommunityEventInput): Promise<EventActionResult>` | W | getCurrentUser() | — | Discord | 1 importer |
| 16 | `getPendingEvents` | `export async function getPendingEvents(): Promise<EventWithCafe[]>` | R | isAdminOrModerator() | — | — | 1 importer |
| 17 | `approveCommunityEvent` | `export async function approveCommunityEvent(eventId: string): Promise<EventActionResult & { submitterEmail?: string; submitterName?: string; eventTitle?: string }>` | W | isAdminOrModerator() | — | Resend email | 1 importer |
| 18 | `rejectCommunityEvent` | `export async function rejectCommunityEvent(eventId: string, reason?: string): Promise<EventActionResult & { submitterEmail?: string; submitterName?: string; eventTitle?: string }>` | W | isAdminOrModerator() | — | Resend email | 1 importer |

#### `app/api/actions/hidden-gems.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `evaluateHiddenGems` | `export async function evaluateHiddenGems(): Promise<EvaluationReport>` | R | **NONE** | — | — | 1 importer |
| 2 | `getHiddenGemStats` | `export async function getHiddenGemStats(cafeId: string): Promise<{ isHiddenGem: boolean hiddenGemSince: Date \| null lastEvaluatedPeriod: string \| null graduatedAt: Date \| null currentMonthVisitors: number previousMonthVisitors: number }>` | R | **NONE** | — | — | 🔴 **DEAD** |

#### `app/api/actions/inventory.ts` — 12 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getInventoryItems` | `export async function getInventoryItems( cafeId: string, filters?: InventoryFilters ): Promise<ActionResult<{ items: InventoryItem[] }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 3 importers |
| 2 | `getInventoryStats` | `export async function getInventoryStats(cafeId: string): Promise<ActionResult<InventoryStats>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 3 importers |
| 3 | `createInventoryItem` | `export async function createInventoryItem( cafeId: string, input: CreateInventoryItemInput ): Promise<ActionResult<{ item: InventoryItem }>>` | W | checkCafeOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 4 | `updateInventoryItem` | `export async function updateInventoryItem( itemId: string, input: UpdateInventoryItemInput ): Promise<ActionResult<{ item: InventoryItem }>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 5 | `softDeleteInventoryItem` | `export async function softDeleteInventoryItem(itemId: string): Promise<ActionResult<void>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 6 | `restoreInventoryItem` | `export async function restoreInventoryItem(itemId: string): Promise<ActionResult<void>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 7 | `deleteInventoryItem` | `export async function deleteInventoryItem(itemId: string): Promise<ActionResult<void>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 8 | `adjustInventoryStock` | `export async function adjustInventoryStock( itemId: string, input: AdjustStockInput ): Promise<ActionResult<{ item: InventoryItem }>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 9 | `restockInventoryItem` | `export async function restockInventoryItem( itemId: string, input: RestockInventoryItemInput ): Promise<ActionResult<{ item: InventoryItem; history: InventoryRestockHistory }>>` | W | checkItemOwnership(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 10 | `getRestockHistory` | `export async function getRestockHistory( itemId: string ): Promise<ActionResult<{ history: InventoryRestockHistory[] }>>` | R | checkItemOwnership(), getCurrentUser() | — | — | 1 importer |
| 11 | `buildInventoryCsv` | `export async function buildInventoryCsv(items: InventoryItem[]): Promise<string>` | R | **NONE** | — | — | internal-only |
| 12 | `exportInventoryToCSV` | `export async function exportInventoryToCSV( cafeId: string, filters?: InventoryFilters ): Promise<ActionResult<{ csv: string; filename: string }>>` | R | checkCafeOwnership(), getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/leaderboard.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafeMonthlyLeaderboard` | `export async function getCafeMonthlyLeaderboard( region?: string \| null, limit: number = 20, yearMonth?: string \| null, options?: { computeLive?: boolean } ): Promise<{ leaderboard: CafeLeaderboardEntry[] selectedMonth: string region: string \| null }>` | R | **NONE** | — | — | 4 importers |

#### `app/api/actions/location.ts` — 3 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getLocationFromIP` | `export async function getLocationFromIP(): Promise<IPLocationResult \| null>` | R | **NONE** | — | http fetch | 1 importer |
| 2 | `extractCoordsFromGoogleMapsUrl` | `export async function extractCoordsFromGoogleMapsUrl( inputUrl: string ): Promise<{ lat: number; lng: number } \| null>` | R | **NONE** | — | http fetch | 2 importers |
| 3 | `reverseGeocodeAndMatch` | `export async function reverseGeocodeAndMatch( lat: number, lng: number, ): Promise<ReverseGeocodeResult>` | R | **NONE** | — | http fetch | 1 importer |

#### `app/api/actions/mall-cafe.ts` — 7 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitMallCafeVerification` | `export async function submitMallCafeVerification( input: SubmitMallCafeVerificationInput ): Promise<{ success: boolean; error?: string; verificationId?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 2 | `getPendingMallVerifications` | `export async function getPendingMallVerifications(): Promise<{ success: boolean error?: string verifications?: MallCafeVerification[] }>` | R | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 3 | `approveMallCafeVerification` | `export async function approveMallCafeVerification( verificationId: string, adminNotes?: string ): Promise<{ success: boolean; error?: string }>` | W | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 4 | `rejectMallCafeVerification` | `export async function rejectMallCafeVerification( verificationId: string, adminNotes?: string ): Promise<{ success: boolean; error?: string }>` | W | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 5 | `getMallVerificationProofUrl` | `export async function getMallVerificationProofUrl( documentUrl: string ): Promise<{ success: boolean; url?: string; error?: string }>` | R | getUserRole(), getCurrentUser() | — | — | 1 importer |
| 6 | `searchBranchCafes` | `export async function searchBranchCafes( query: string ): Promise<{ success: boolean; cafes?: { id: string; name: string; slug: string; addressDisplay: string \| null }[]; error?: string }>` | R | getCurrentUser() | — | — | 1 importer |
| 7 | `getMallVerificationByCafeId` | `export async function getMallVerificationByCafeId( cafeId: string ): Promise<{ success: boolean error?: string verification?: MallCafeVerification \| null }>` | R | getUserRole(), getCurrentUser() | — | — | 🔴 **DEAD** |

#### `app/api/actions/map.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCafesInBounds` | `export async function getCafesInBounds(bounds: MapBounds): Promise<CafeWithRatings[]>` | R | **NONE** | — | — | 🔴 **DEAD** |

#### `app/api/actions/menu-comparison.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `searchMenuItemsAction` | `export async function searchMenuItemsAction( query: string, limit: number = 10 ): Promise<ComparableMenuItem[]>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/menu-ocr.ts` — 6 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `normalizeName` | `export async function normalizeName(name: string): Promise<string>` | R | **NONE** | — | — | internal-only |
| 2 | `levenshteinDistance` | `export async function levenshteinDistance(a: string, b: string): Promise<number>` | R | **NONE** | — | — | internal-only |
| 3 | `isSimilarName` | `export async function isSimilarName(a: string, b: string): Promise<boolean>` | R | **NONE** | — | — | test-only |
| 4 | `deduplicateMenuItems` | `export async function deduplicateMenuItems( newItems: OcrMenuItem[], existingItems: Array<{ name: string; category: string; price: number }> ): Promise<OcrMenuItem[]>` | R | **NONE** | — | — | 1 importer |
| 5 | `scanMenuImage` | `export async function scanMenuImage( cafeId: string, imageBase64: string ): Promise<OcrResult>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 6 | `saveOcrMenuItems` | `export async function saveOcrMenuItems( cafeId: string, items: OcrMenuItem[] ): Promise<SaveOcrMenuResult>` | W | canWriteMenuDirectly(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |

#### `app/api/actions/menu-suggestions.ts` — 8 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitMenuItemSuggestion` | `export async function submitMenuItemSuggestion( cafeId: string, type: "add" \| "edit" \| "remove", data: MenuItemSuggestionData, targetItemId?: string )` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 2 | `getMenuItemSuggestionsForCafe` | `export async function getMenuItemSuggestionsForCafe(cafeId: string)` | R | getCurrentUser() | — | — | test-only |
| 3 | `getPendingMenuItemSuggestions` | `export async function getPendingMenuItemSuggestions(): Promise< PendingMenuItemSuggestion[] >` | R | canReviewMenuSuggestions(), getCurrentUser() | — | — | 2 importers |
| 4 | `getPendingMenuItemSuggestionsCount` | `export async function getPendingMenuItemSuggestionsCount(cafeId: string)` | R | getCurrentUser() | — | — | 1 importer |
| 5 | `approveMenuItemSuggestion` | `export async function approveMenuItemSuggestion(suggestionId: string)` | W | canReviewMenuSuggestions(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 6 | `rejectMenuItemSuggestion` | `export async function rejectMenuItemSuggestion(suggestionId: string, adminNotes?: string)` | W | canReviewMenuSuggestions(), getCurrentUser() | — | — | 1 importer |
| 7 | `approveMenuSuggestionBatch` | `export async function approveMenuSuggestionBatch( batchId: string ): Promise<MenuSuggestionBatchResult>` | W | canReviewMenuSuggestions(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 8 | `rejectMenuSuggestionBatch` | `export async function rejectMenuSuggestionBatch( batchId: string, adminNotes?: string ): Promise<MenuSuggestionBatchResult>` | W | canReviewMenuSuggestions(), getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/moderation.ts` — 3 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getPendingCommunityPosts` | `export async function getPendingCommunityPosts( page: number = 1, pageSize: number = 20 ): Promise<{ posts: PendingBlogPost[]; total: number; hasMore: boolean }>` | R | isModerator() | — | — | 3 importers |
| 2 | `rejectBlogPost` | `export async function rejectBlogPost( postId: string, reason: string ): Promise<ModerationActionResult>` | W | isModerator(), getCurrentUser() | — | in-app notification, revalidatePath/revalidateCafe* | 2 importers |
| 3 | `getModerationStats` | `export async function getModerationStats(): Promise<{ pending: number approved: number rejected: number }>` | R | isModerator() | — | — | 1 importer |

#### `app/api/actions/nearby.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getNearbyCafes` | `export async function getNearbyCafes( lat: number, lng: number, limit: number = 5, radiusInMeters: number = 150 ): Promise<NearbyCafeDetail[]>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/notify.ts` — 11 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `notifyDiscord` | `export async function notifyDiscord( name: string, location: string, submitter?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 2 | `notifyDiscordReviewReport` | `export async function notifyDiscordReviewReport( reviewId: string, cafeInfo: { name: string; slug: string }, reportCount: number, reporterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 3 | `notifyDiscordEditSuggestion` | `export async function notifyDiscordEditSuggestion( cafeInfo: { name: string; slug: string }, suggestedFields: string[], submitterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 4 | `notifyDiscordCafeClaim` | `export async function notifyDiscordCafeClaim( cafeInfo: { name: string; slug: string }, claimantName: string, proofSummary: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 5 | `notifyDiscordBlogSubmission` | `export async function notifyDiscordBlogSubmission( blogInfo: { title: string; slug: string; category: string }, authorName?: string, aiReview?: { approved: boolean; issues: string[] } ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 6 | `notifyDiscordBlogApproved` | `export async function notifyDiscordBlogApproved( blogInfo: { title: string; slug: string }, moderatorName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 7 | `notifyDiscordBlogReport` | `export async function notifyDiscordBlogReport( blogInfo: { title: string; slug: string }, reason: string, reporterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 8 | `notifyDiscordEventSubmission` | `export async function notifyDiscordEventSubmission( eventInfo: { title: string; location: string; startDate: string }, submitterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 9 | `notifyDiscordCritical` | `export async function notifyDiscordCritical( title: string, description: string, errorContext: { cafeName?: string submitterId?: string errorMessage: string errorStack?: string failedStep: string } ): Promise<void>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 10 | `notifyDiscordMenuScanBatch` | `export async function notifyDiscordMenuScanBatch( cafeInfo: { name: string; slug: string }, itemCount: number, submitterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |
| 11 | `notifyDiscordMenuSuggestion` | `export async function notifyDiscordMenuSuggestion( cafeInfo: { name: string; slug: string }, suggestion: { type: "add" \| "edit" \| "remove"; itemName?: string \| null; price?: number \| null }, submitterName?: string ): Promise<NotifyResult>` | R | **NONE** | — | Discord, http fetch | 1 importer |

#### `app/api/actions/owner.ts` — 23 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `isOwnerOfCafe` | `export async function isOwnerOfCafe(cafeId: string): Promise<boolean>` | R | isOwnerOfCafe(), getCurrentUser() | — | — | 2 importers |
| 2 | `getCafeIdBySlug` | `export async function getCafeIdBySlug(slug: string): Promise<string \| null>` | R | **NONE** | — | — | 7 importers |
| 3 | `getOwnedCafes` | `export async function getOwnedCafes(): Promise<OwnedCafe[]>` | R | getCurrentUser() | — | — | 1 importer |
| 4 | `getCafeForOwnerManagement` | `export async function getCafeForOwnerManagement(cafeId: string): Promise<CafeWithRatings \| null>` | R | isOwnerOfCafe() | — | — | 6 importers |
| 5 | `updateCafeAsOwner` | `export async function updateCafeAsOwner( cafeId: string, updates: Partial<{ name: string description: string \| null address_display: string area: string \| null region: string province: string city_municipality: string lat: number lng: number has_wifi: boolean has_smoking: boolean has_sockets: boolean has_parking: boolean has_aircon: boolean is_pet_friendly: boolean has_outdoor_seating: boolean has_indoor_seating: boolean has_restroom: boolean has_bidet: boolean has_non_dairy: boolean milk_options: string[] serves_food: boolean is_work_friendly: boolean price_level: 'budget' \| 'mid' \| 'premium' \| 'luxury' payment_methods: string specialty: string[] tags: string[] brew_methods: string[] roaster: string \| null operating_hours: unknown website_url: string \| null phone: string \| null email: string \| null socials: unknown is_hidden_gem: boolean finding_hint: string \| null thumbnail: string \| null gallery: string[] badge_stamp_url: string \| null is_halal_certified: boolean straw_type: string straw_type_other: string }> ): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 6 | `deleteCafeImageAsOwner` | `export async function deleteCafeImageAsOwner( cafeId: string, imageUrl: string ): Promise<OwnerActionResult>` | R | isOwnerOfCafe() | — | storage delete | 1 importer |
| 7 | `updateCafeImagesAsOwner` | `export async function updateCafeImagesAsOwner( cafeId: string, patch: { thumbnail?: string \| null; gallery?: string[] } ): Promise<OwnerActionResult>` | W | isOwnerOfCafe() | — | revalidatePath/revalidateCafe* | 1 importer |
| 8 | `updateCafeStory` | `export async function updateCafeStory( cafeId: string, content: string ): Promise<OwnerActionResult>` | W | isOwnerOfCafe() | — | — | 1 importer |
| 9 | `submitVerificationRequest` | `export async function submitVerificationRequest( form: VerificationRequestForm ): Promise<OwnerActionResult>` | W | getCurrentUser() | — | — | 1 importer |
| 10 | `getVerificationStatus` | `export async function getVerificationStatus( cafeId: string ): Promise<OwnerVerificationRequest \| null>` | R | getCurrentUser() | — | — | 1 importer |
| 11 | `getCafeReviewsForOwner` | `export async function getCafeReviewsForOwner(cafeId: string): Promise<{ id: string rating: number comment: string created_at: string \| null is_pinned_by_owner: boolean pinned_at: string \| null author: { id: string username: string display_name: string avatar_url: string \| null } owner_response: OwnerReviewResponse \| null }[]>` | R | isOwnerOfCafe() | — | — | 1 importer |
| 12 | `respondToReview` | `export async function respondToReview( form: ReviewResponseForm ): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser() | — | — | 1 importer |
| 13 | `deleteReviewResponse` | `export async function deleteReviewResponse( responseId: string ): Promise<OwnerActionResult>` | W | getCurrentUser() | — | — | 1 importer |
| 14 | `pinReview` | `export async function pinReview( reviewId: string, cafeId: string ): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser() | — | — | 1 importer |
| 15 | `unpinReview` | `export async function unpinReview( reviewId: string, cafeId: string ): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser() | — | — | 1 importer |
| 16 | `getCafeMenuItems` | `export async function getCafeMenuItems(cafeId: string): Promise<CafeMenuItem[]>` | R | **NONE** | — | — | 4 importers |
| 17 | `addMenuItem` | `export async function addMenuItem( cafeId: string, item: MenuItemForm ): Promise<MenuItemResult>` | W | isOwnerOfCafe(), getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 2 importers |
| 18 | `updateMenuItem` | `export async function updateMenuItem( itemId: string, updates: Partial<MenuItemForm> ): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 2 importers |
| 19 | `deleteMenuItem` | `export async function deleteMenuItem(itemId: string): Promise<OwnerActionResult>` | W | isOwnerOfCafe(), getCurrentUser(), profiles.role read | — | revalidatePath/revalidateCafe* | 2 importers |
| 20 | `getOwnerResponseForReview` | `export async function getOwnerResponseForReview( reviewId: string ): Promise<OwnerReviewResponse \| null>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 21 | `getOwnerResponsesForCafe` | `export async function getOwnerResponsesForCafe( cafeId: string ): Promise<Map<string, OwnerReviewResponse>>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 22 | `setCafeBadgeStamp` | `export async function setCafeBadgeStamp( cafeId: string, imageUrl: string ): Promise<OwnerActionResult>` | W | isOwnerOfCafe() | — | revalidatePath/revalidateCafe* | 2 importers |
| 23 | `removeCafeBadgeStamp` | `export async function removeCafeBadgeStamp( cafeId: string ): Promise<OwnerActionResult>` | W | isOwnerOfCafe() | — | revalidatePath/revalidateCafe* | 2 importers |

#### `app/api/actions/price-level.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `recalculatePriceLevel` | `export async function recalculatePriceLevel(cafeId: string): Promise<void>` | W | **NONE** | — | — | 3 importers |

#### `app/api/actions/profile.ts` — 25 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getFullProfileData` | `export async function getFullProfileData( userId: string, viewerId?: string ): Promise<FullProfileData \| null>` | R | moderator-region | — | — | 1 importer |
| 2 | `getPublicProfileData` | `export async function getPublicProfileData(profile: ProfileWithBadges, viewerId?: string): Promise<PublicProfileData>` | R | **NONE** | — | — | 1 importer |
| 3 | `checkUsernameAvailability` | `export async function checkUsernameAvailability( username: string, excludeUserId?: string ): Promise<{ available: boolean }>` | R | **NONE** | — | — | 1 importer |
| 4 | `getProfileWithBadges` | `export async function getProfileWithBadges(userId: string): Promise<ProfileWithBadges \| null>` | R | moderator-region | — | — | 🔴 **DEAD** |
| 5 | `getAllBadges` | `export async function getAllBadges(): Promise<Tables<"badge_definitions">[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 6 | `updateProfile` | `export async function updateProfile( userId: string, data: { display_name?: string bio?: string avatar_url?: string username?: string profile_completed?: boolean } ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 2 importers |
| 7 | `updatePrivacySettings` | `export async function updatePrivacySettings( isPrivate: boolean ): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 8 | `getPrivacySettings` | `export async function getPrivacySettings(): Promise<{ isPrivate: boolean }>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 9 | `getCafesByIds` | `export async function getCafesByIds(ids: string[]): Promise<CafeWithRatings[]>` | R | **NONE** | — | — | 1 importer |
| 10 | `getProfileByUsername` | `export async function getProfileByUsername( username: string, viewerId?: string ): Promise<ProfileWithBadges \| null>` | R | moderator-region | — | — | 3 importers |
| 11 | `getUserReviews` | `export async function getUserReviews( userId: string, viewerId?: string ): Promise<{ id: string rating: number comment: string created_at: string \| null cafe: { name: string; slug: string; thumbnail: string } \| null images: string[] \| null likes_count: number is_liked: boolean user_id: string }[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 12 | `toggleWishlist` | `export async function toggleWishlist(cafeId: string): Promise<{ added: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 13 | `toggleVisited` | `export async function toggleVisited(cafeId: string): Promise<{ visited: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 14 | `toggleFavorite` | `export async function toggleFavorite(cafeId: string): Promise<{ favorited: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 15 | `recordVisit` | `export async function recordVisit(cafeId: string, companionIds?: string[]): Promise<CheckInResult>` | W | getCurrentUser() | — | badge awarding | 2 importers |
| 16 | `getTodayCheckIn` | `export async function getTodayCheckIn(cafeId: string): Promise<{ id: string visitedAt: string companions: { id: string username: string displayName: string avatarUrl: string \| null }[] } \| null>` | R | getCurrentUser() | — | — | 1 importer |
| 17 | `updateCheckIn` | `export async function updateCheckIn(cafeId: string, companionIds: string[]): Promise<CheckInResult>` | W | getCurrentUser() | — | — | 2 importers |
| 18 | `getVisitCount` | `export async function getVisitCount(cafeId: string): Promise<{ count: number; lastVisit: string \| null }>` | R | getCurrentUser() | — | — | internal-only |
| 19 | `getCafeVisitStats` | `export async function getCafeVisitStats(cafeId: string): Promise<{ totalVisits: number uniqueVisitors: number }>` | R | **NONE** | — | — | 2 importers |
| 20 | `getTodayVisitors` | `export async function getTodayVisitors(cafeId: string): Promise<{ visitors: { userId: string username: string displayName: string avatarUrl: string \| null visitedAt: string }[] }>` | R | getCurrentUser() | — | — | 2 importers |
| 21 | `getUserVisitHistory` | `export async function getUserVisitHistory(): Promise<{ visits: { cafeId: string cafeName: string cafeSlug: string cafeThumbnail: string \| null visitCount: number lastVisit: string }[] }>` | R | getCurrentUser() | — | — | 1 importer |
| 22 | `getUserPreferredRegion` | `export async function getUserPreferredRegion(): Promise<string \| null>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 23 | `getMonthlyLeaderboard` | `export async function getMonthlyLeaderboard( region?: string \| null, limit: number = 20, yearMonth?: string \| null, options?: { computeLive?: boolean } ): Promise<{ leaderboard: { rank: number userId: string username: string displayName: string avatarUrl: string \| null visitCount: number cafesVisited: number score: number }[] userRank: number \| null region: string \| null selectedMonth: string }>` | R | getCurrentUser() | — | — | 3 importers |
| 24 | `getCafeVisitStatus` | `export async function getCafeVisitStatus(cafeId: string): Promise<{ todayCheckIn: Awaited<ReturnType<typeof getTodayCheckIn>> visitCount: number lastVisit: string \| null }>` | R | **NONE** | — | — | 2 importers |
| 25 | `canViewProfile` | `export async function canViewProfile( profileUserId: string, viewerId?: string ): Promise<{ canView: boolean; isPrivate: boolean }>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/report.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitCafeReport` | `export async function submitCafeReport( cafeId: string, reason: ReportReason, details?: string ): Promise<SubmitReportResponse>` | W | auth.api.getSession() | `headers()` | revalidatePath/revalidateCafe* | 1 importer |

#### `app/api/actions/review.ts` — 7 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `createReview` | `export async function createReview( cafeId: string, rating: number, comment: string, images: string[] = [] )` | W | getCurrentUser() | — | badge awarding, revalidatePath/revalidateCafe* | 1 importer |
| 2 | `updateReview` | `export async function updateReview( reviewId: string, rating: number, comment: string, images: string[] = [] )` | W | getCurrentUser() | — | revalidatePath/revalidateCafe* | 1 importer |
| 3 | `deleteReview` | `export async function deleteReview(reviewId: string)` | W | getCurrentUser() | — | storage delete, revalidatePath/revalidateCafe* | 1 importer |
| 4 | `getUserReviewForCafe` | `export async function getUserReviewForCafe(cafeId: string)` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 5 | `toggleReviewLike` | `export async function toggleReviewLike(reviewId: string)` | W | getCurrentUser() | — | — | 1 importer |
| 6 | `reportReview` | `export async function reportReview(reviewId: string)` | W | getCurrentUser() | — | Discord | 1 importer |
| 7 | `getRecentReviews` | `export async function getRecentReviews(limit: number = 6): Promise<{ id: string rating: number comment: string created_at: string \| null author: { display_name: string; username: string; avatar_url: string \| null } cafe: { name: string; slug: string; thumbnail: string \| null } }[]>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/search.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `searchCafesAndUsers` | `export async function searchCafesAndUsers( query: string ): Promise<SearchResult[]>` | R | **NONE** | — | — | internal-only |
| 2 | `globalSearch` | `export async function globalSearch( query: string, userLat?: number, userLng?: number ): Promise<SearchResult[]>` | R | **NONE** | — | — | 1 importer |

#### `app/api/actions/site-analytics.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getSiteAnalytics` | `export async function getSiteAnalytics(days: number = 30): Promise<SiteAnalytics \| null>` | R | isAdmin() | — | — | 1 importer |
| 2 | `getCafeAnalyticsSummary` | `export async function getCafeAnalyticsSummary(): Promise<CafeAnalyticsSummary[]>` | R | isAdmin() | — | — | 1 importer |

#### `app/api/actions/social.ts` — 16 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `followUser` | `export async function followUser(targetUserId: string): Promise<{ success: boolean requiresApproval?: boolean error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 2 | `unfollowUser` | `export async function unfollowUser(targetUserId: string): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 3 | `getPendingFollowRequests` | `export async function getPendingFollowRequests(): Promise<{ requests: { id: string requester: { id: string; username: string; displayName: string; avatarUrl: string \| null } createdAt: string }[] error?: string }>` | R | getCurrentUser() | — | — | 1 importer |
| 4 | `getPendingFollowRequestCount` | `export async function getPendingFollowRequestCount(): Promise<{ count: number }>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 5 | `acceptFollowRequest` | `export async function acceptFollowRequest(requestId: string): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 6 | `declineFollowRequest` | `export async function declineFollowRequest(requestId: string): Promise<{ success: boolean; error?: string }>` | W | getCurrentUser() | — | — | 1 importer |
| 7 | `hasPendingFollowRequest` | `export async function hasPendingFollowRequest(targetUserId: string): Promise<boolean>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 8 | `isFollowing` | `export async function isFollowing(targetUserId: string): Promise<{ isFollowing: boolean hasPendingRequest: boolean }>` | R | getCurrentUser() | — | — | 6 importers |
| 9 | `getFollowCounts` | `export async function getFollowCounts(userId: string): Promise<{ followers: number following: number }>` | R | **NONE** | — | — | 1 importer |
| 10 | `getFollowers` | `export async function getFollowers( userId: string, limit: number = 50, offset: number = 0, viewerId?: string ): Promise<{ users: { id: string; username: string; displayName: string; avatarUrl: string \| null }[] }>` | R | **NONE** | — | — | 2 importers |
| 11 | `getFollowing` | `export async function getFollowing( userId: string, limit: number = 50, offset: number = 0, viewerId?: string ): Promise<{ users: { id: string; username: string; displayName: string; avatarUrl: string \| null }[] }>` | R | **NONE** | — | — | 2 importers |
| 12 | `getFollowedUsersCheckIns` | `export async function getFollowedUsersCheckIns(limit: number = 50): Promise<{ checkIns: FeedCheckIn[] }>` | R | getCurrentUser() | — | — | 1 importer |
| 13 | `groupCheckInsByCafe` | `export async function groupCheckInsByCafe(checkIns: FeedCheckIn[]): Promise<GroupedCafeFeed[]>` | R | **NONE** | — | — | internal-only |
| 14 | `getLandingFeedGroupedByCafe` | `export async function getLandingFeedGroupedByCafe(limit: number = 10): Promise<{ groupedCheckIns: GroupedCafeFeed[] }>` | R | getCurrentUser() | — | — | 1 importer |
| 15 | `searchUsers` | `export async function searchUsers( query: string, limit: number = 10 ): Promise<{ users: { id: string; username: string; displayName: string; avatarUrl: string \| null }[] error?: string }>` | R | getCurrentUser() | — | — | 2 importers |
| 16 | `getFollowRelationship` | `export async function getFollowRelationship( targetUserId: string ): Promise<{ isFollowing: boolean isFollower: boolean hasPendingRequest: boolean isPrivate: boolean }>` | R | getCurrentUser() | — | — | 1 importer |

#### `app/api/actions/submit.ts` — 1 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitCafe` | `export async function submitCafe( formData: SerializableCafeSubmission, thumbnailUrl: string \| null, galleryUrls: string[], menuItems: Omit<SerializableMenuItem, "id">[] = [] ): Promise<SubmitCafeResult>` | W | getCurrentUser() | — | Discord | 1 importer |

#### `app/api/actions/suggestions.ts` — 7 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `submitEditSuggestion` | `export async function submitEditSuggestion( cafeId: string, changes: SuggestableFields, imageChanges?: SuggestedImageChanges ): Promise<SubmitSuggestionResult>` | W | getCurrentUser() | — | Discord | 1 importer |
| 2 | `getUserSuggestions` | `export async function getUserSuggestions(userId: string): Promise<EditSuggestion[]>` | R | **NONE** | — | — | 🔴 **DEAD** |
| 3 | `getPendingSuggestions` | `export async function getPendingSuggestions(): Promise<EditSuggestion[]>` | R | isAdmin() | — | — | 2 importers |
| 4 | `getCafeSuggestions` | `export async function getCafeSuggestions(cafeId: string): Promise<EditSuggestion[]>` | R | isAdmin() | — | — | 🔴 **DEAD** |
| 5 | `approveSuggestion` | `export async function approveSuggestion( suggestionId: string, applyChanges?: Partial<SuggestableFields> ): Promise<ActionResult>` | W | getCurrentUser(), profiles.role read | — | Resend email | 1 importer |
| 6 | `rejectSuggestion` | `export async function rejectSuggestion( suggestionId: string, adminNotes?: string ): Promise<ActionResult>` | W | getCurrentUser(), profiles.role read | — | Resend email | 1 importer |
| 7 | `getPendingSuggestionsCount` | `export async function getPendingSuggestionsCount(): Promise<number>` | R | isAdmin() | — | — | 🔴 **DEAD** |

#### `app/api/actions/system-logs.ts` — 4 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `logSystemAction` | `export async function logSystemAction( action: string, entityType: string, entityId: string, beforeValue: unknown = null, afterValue: unknown = null, metadata: unknown = null ): Promise<void>` | W | getCurrentUser() | — | — | 6 importers |
| 2 | `getSystemLogs` | `export async function getSystemLogs( filters: SystemLogFilters = {}, page = 1, pageSize = 50 ): Promise<{ logs: SystemLog[]; total: number }>` | R | isAdmin() | — | — | 2 importers |
| 3 | `getSystemLogStats` | `export async function getSystemLogStats(days = 30): Promise<{ totalLogs: number logsByAction: { action: string; count: number }[] logsByEntityType: { entityType: string; count: number }[] logsByUser: { userId: string; username: string \| null; count: number }[] dailyTrend: { date: string; count: number }[] }>` | R | isAdmin() | — | — | 1 importer |
| 4 | `exportSystemLogsCSV` | `export async function exportSystemLogsCSV( filters: SystemLogFilters = {} ): Promise<string>` | R | isAdmin() | — | — | 1 importer |

#### `app/api/actions/user-notifications.ts` — 5 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `createNotification` | `export async function createNotification( input: CreateNotificationInput ): Promise<NotificationActionResult>` | W | **NONE** | — | in-app notification | 2 importers |
| 2 | `getUserNotifications` | `export async function getUserNotifications( userId: string, limit: number = 50 ): Promise<{ notifications: Notification[]; error?: string }>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |
| 3 | `markNotificationRead` | `export async function markNotificationRead( notificationId: string ): Promise<NotificationActionResult>` | W | getCurrentUser() | — | — | 🔴 **DEAD** |
| 4 | `markAllNotificationsRead` | `export async function markAllNotificationsRead(): Promise<NotificationActionResult>` | W | getCurrentUser() | — | — | 🔴 **DEAD** |
| 5 | `getUnreadCount` | `export async function getUnreadCount(): Promise<{ count: number; error?: string }>` | R | getCurrentUser() | — | — | 🔴 **DEAD** |

#### `app/api/actions/weather.ts` — 2 exported

| # | Export | Signature | R/W | Authorisation evidence in body | Next-coupled | Other side effects | Reachability |
|---|---|---|---|---|---|---|---|
| 1 | `getCurrentWeather` | `export async function getCurrentWeather( lat: number, lng: number ): Promise<WeatherResult \| null>` | R | **NONE** | — | — | 1 importer |
| 2 | `getCafeMenuItems` | `export async function getCafeMenuItems(cafeId: string): Promise<RankableMenuItem[]>` | R | **NONE** | — | — | 1 importer |

## 4. Authorisation findings

### 4.1 Writes with NO auth check at all (mutation reachable by an anonymous caller)

Every export of a `"use server"` module is a public, callable endpoint regardless of who imports it.

| File | Export | What it does unauthorised | Reachability |
|---|---|---|---|
| `app/api/actions/user-notifications.ts:35` | `createNotification(input)` | Inserts a notification row **for any `userId`**, with attacker-chosen `type`/`title`/`message`/`data`. Phishing vector. | used (`blog.ts`, `moderation.ts`) |
| `app/api/actions/chat-history.ts:17` | `saveMessage(conversationId, role, content, toolCalls?, toolCallId?)` | Appends a chat message to **any** conversation id; `role` is a free string (`"assistant"` spoofable). | used (chat stream route) |
| `app/api/actions/chat-history.ts:37` | `endConversation(conversationId)` | Closes any conversation. | used |
| `app/api/actions/admin.ts:122` | `updateUserActivityStats(userId)` | Recomputes and writes `profiles.stats` for any user. Exported internal helper. | used |
| `app/api/actions/price-level.ts:8` | `recalculatePriceLevel(cafeId)` | Rewrites `cafes.priceLevel` from menu prices for any cafe. | used (dynamic `import("./price-level")` from menu-suggestions) |
| `app/api/actions/blog.ts:444` | `incrementViewCount(postId)` | Unbounded `viewsCount` increment on any post (only skips when `Host` contains localhost). | used |

### 4.2 Writes with a login check but no ownership/role check — and a real integrity impact

| File | Export | Gap |
|---|---|---|
| `app/api/actions/mall-cafe.ts:66` | `submitMallCafeVerification(input)` | Any logged-in user can set `cafes.isMallCafe = true` and `mallVerificationStatus = "pending"` on **any** cafe, and insert a verification row. No ownership, no `isMallCafe` sanity check, no rate limit. |
| `app/api/actions/claim-supporter.ts:55` | `claimSupporterStatus(kofiEmail)` | Any logged-in user who knows a donor's Ko-fi email can claim that unclaimed payment — the caller's email is never compared to `kofiEmail`. Grants supporter status (and badge) to the wrong account. |
| `app/api/actions/system-logs.ts:50` | `logSystemAction(action, entityType, entityId, beforeValue?, afterValue?, metadata?)` | Audit trail is client-writable: any logged-in user can append rows with arbitrary action/entity ids (non-UUID ids fall back to the nil UUID + `metadata.entity_id_raw`). |
| `app/api/actions/owner.ts:542` | `submitVerificationRequest(form)` | By design a claim flow (no ownership yet), but the cafe id is fully caller-controlled; duplicates only blocked per `(cafe, user, pending)`. |
| `app/api/actions/claim.ts:99` | `submitCafeClaim(cafeId, proofText, …)` | Same as above — intentional, but should be rate-limited per cafe in the new API. |
| `app/api/actions/events.ts:721` | `submitCommunityEvent(input)` | Intentional (moderated), but auto-publish bypass for admin/moderator/owner lives in `canAutoPublishCommunityEvent`. |
| `app/api/actions/suggestions.ts:87` | `submitEditSuggestion(cafeId, changes, imageChanges?)` | Intentional; arbitrary field set is constrained by `SuggestableFields`. |
| `app/api/actions/menu-suggestions.ts:61` | `submitMenuItemSuggestion(cafeId, type, data, targetItemId?)` | Intentional; `targetItemId` is **not** verified to belong to `cafeId` (an edit/remove can point at another cafe's menu item once approved). |
| `app/api/actions/chat-history.ts:8` | `createConversation(sessionId)` | Creates a conversation for any `sessionId` (used by the SSE route). |
| `app/api/actions/chat-feedback.ts:8` | `submitChatFeedback(messageId, rating, comment?)` | Any visitor with a chat cookie session can rate any `messageId`. |
| `app/api/route handlers` | `POST /api/analytics/page-view` | Anonymous, unbounded insert into `cafe_page_views` (analytics poisoning). |
| `app/api/storage/upload` | `POST` | Any logged-in user may upload a file into the `badges` bucket or into an arbitrary `cafeId` path (no ownership check on `cafeId`). |

### 4.3 Reads that trust a client-supplied identity instead of the session

These take `viewerId` / `userId` as a **parameter**, so over HTTP the caller can pass any id:

* `profile.canViewProfile(profileUserId, viewerId?)`, `profile.getFullProfileData(userId, viewerId?)`,
  `profile.getPublicProfileData(profile, viewerId?)`, `profile.getProfileByUsername(username, viewerId?)`,
  `profile.getUserReviews(userId, viewerId?)`, `profile.getUserReviews` → private-profile gating is
  `viewerId`-driven (`canViewProfile` returns `canView: true` when `viewerId === profileUserId`), so a
  caller can read any private profile by passing the owner's id.
* `social.getFollowers/getFollowing(userId, limit, offset, viewerId?)` — same pattern.
* `user-notifications.getUserNotifications(userId, limit)` — no auth at all (dead code, but still an
  endpoint) → any user's notifications readable.
* `suggestions.getUserSuggestions(userId)`, `contributions.getUserContributions(userId, limit)`,
  `cafe-crawls.getUserCafeCrawls(userId?)`, `collection.getUserCollections(userId?)` — caller-chosen user.

In the Elysia API these must derive the viewer from the session and keep the parameter only for
service-to-service calls.

### 4.4 Guards that live one level down (look like "no auth" in the body)

| Guard | Helper | Protects |
|---|---|---|
| admin/moderator | inline `profiles.role` select (unbundled, repeated ~25×) | most of `admin.ts`, `suggestions.ts`, `claim.ts`, `mall-cafe.ts`, `owner.ts`, `feature-flags.ts` |
| `isAdmin()` | `admin.ts:267` | `site-analytics.ts`, `system-logs.getSystemLogs/exportSystemLogsCSV`, `admin.backfillLeaderboardSnapshots`, `deleteLeaderboardSnapshots` |
| `isAdminOrModerator()` | local in `events.ts`, `blog.ts`, `blog-report.ts`, `api-keys.ts` (4 separate copies) | blog/event/blog-report moderation, API keys |
| `isOwnerOfCafe()` / `isCafeOwner()` | `owner.ts:45` / `utils/owner/cafe-ownership.ts` | owner.ts mutations, `canWriteMenuDirectly` |
| `checkCafeOwnership()` / `checkItemOwnership()` | local in `discount.ts`, `inventory.ts` | campaigns/vouchers, inventory |
| `canManageEvent()` | `events.ts:91` (admin OR moderator OR creator OR cafe owner) | `updateEvent`, `deleteEvent`, `publishEvent`, `cancelEvent` |
| `canReviewMenuSuggestions()` | `menu-suggestions.ts:361` | approve/reject single + batch |
| `canWriteMenuDirectly()` | `utils/menu/trusted-menu-write.ts` | `saveOcrMenuItems` (else queues for review) |
| `getModeratorRegionsForCurrentUser()` | `utils/moderation/region-access.ts` | region-scoped moderators — used only by `getCafeEditPermission`; `admin.ts` mutations are role-only and **not** region-scoped |
| `isModerator()` | `moderation.ts:34` | `rejectBlogPost` |
| Discord notifiers | `notify.ts` (no auth on any of 11 exports) | these are only *called* internally, but each export is itself a public endpoint that will POST to the configured Discord webhook — an unauthenticated spam/abuse vector in the new API |

### 4.5 Inconsistent role sources

`profiles.role` (string: `admin|moderator|writer|user`) is read inline in `admin.ts`, `suggestions.ts`,
`claim.ts`, `mall-cafe.ts`, `owner.ts`, `cafe-edit-permission.ts`, `api-keys.ts`, `blog.ts`,
`events.ts`, while `utils/auth/staff-role.ts:getStaffRole()` exists as the intended single source and is used only
by `canWriteMenuDirectly`. `getStaffRole` exists precisely because **Better Auth's `user.role` and
`profiles.role` disagree in production** (better-auth admin plugin writes one, the app reads the
other). Most gates read `profiles.role` only, so an account whose staff role lives on `user.role` is
treated as a stranger. The API should have exactly one `requireStaff()/requireOwner()` pair that
consults `getStaffRole`.


## 5. Dead / unreachable exports

A `"use server"` module exposes every export over the wire, so "dead" still means "callable".

### 5.1 🔴 Referenced nowhere (46) — delete, or keep as a private helper, never as an endpoint

| File | Dead exports |
|---|---|
| `action-confirmation.ts` | `verifyPasskeyForAction` (L127), `requireActionConfirmation` (L255) |
| `admin.ts` | `getPendingCafes` (L376), `bulkMarkAsChain` (L1015), `getPublishedCafes` (L1170), `getCafeStory` (L1534), `getFlaggedReviews` (L1901), `getPaginatedUsers` (L3797), `setCafeTestFlag` (L4398) |
| `ai.ts` | `listModelsAction` (L11) |
| `auth.ts` | `userHasPasskey` (L107), `getUserAuthMethods` (L152), `verifyUserPassword` (L215), `verifyUserTOTP` (L251) |
| `badges.ts` | `trackMapUsage` (L80) |
| `blog-report.ts` | `getPendingBlogReportsCount` (L235) |
| `blog.ts` | `publishBlogPost` (L886), `archiveBlogPost` (L890), `toggleFeatured` (L963) |
| `cafe.ts` | `getReviewsByCafeId` (L813) |
| `claim.ts` | `getUserClaims` (L202), `getUserClaimForCafe` (L252) |
| `community.ts` | `getFeaturedUsers` (L199) |
| `events.ts` | `getLocalEvents` (L383), `getNationalEvents` (L432) |
| `hidden-gems.ts` | `getHiddenGemStats` (L191) |
| `mall-cafe.ts` | `getMallVerificationByCafeId` (L429) |
| `map.ts` | `getCafesInBounds` (L25) |
| `menu-ocr.ts` | `scanMenuImage` (L110) |
| `owner.ts` | `getOwnerResponseForReview` (L1171), `getOwnerResponsesForCafe` (L1213) |
| `profile.ts` | `getProfileWithBadges` (L516), `getAllBadges` (L583), `getPrivacySettings` (L670), `getUserReviews` (L824), `getUserPreferredRegion` (L1744) |
| `review.ts` | `getUserReviewForCafe` (L161) |
| `social.ts` | `getPendingFollowRequestCount` (L187), `hasPendingFollowRequest` (L284) |
| `suggestions.ts` | `getUserSuggestions` (L174), `getCafeSuggestions` (L307), `getPendingSuggestionsCount` (L578) |
| `user-notifications.ts` | `getUserNotifications` (L59), `markNotificationRead` (L105), `markAllNotificationsRead` (L144), `getUnreadCount` (L171) |

**Whole-file status:** `map.ts` has **0 importers** (its only export `getCafesInBounds` is dead).
`user-notifications.ts` has **0 importers**: only `createNotification` is consumed — imported by
`blog.ts` and `moderation.ts` — while all four read/mark exports are dead, meaning **no in-app
notification UI is wired up at all**.
`price-level.ts` has no *static* importer but is live: `menu-suggestions.ts` calls
`await import("./price-level")`.

### 5.2 Internal-only (16) — no external importer, referenced inside their own file

| File | Exports |
|---|---|
| `action-confirmation.ts` | `hasPasskeySetup`, `hasTOTPSetup`, `hasPasswordSetup`, `completePasskeyVerification`, `verifyTOTPForAction`, `verifyPasswordForAction` |
| `admin.ts` | `getReviewsForModeration` |
| `auth.ts` | `userHasTOTP` |
| `events.ts` | `getEvent`, `canAutoPublishCommunityEventForTest` |
| `inventory.ts` | `buildInventoryCsv` |
| `menu-ocr.ts` | `normalizeName`, `levenshteinDistance` |
| `profile.ts` | `getVisitCount` |
| `search.ts` | `searchCafesAndUsers` |
| `social.ts` | `groupCheckInsByCafe` |

### 5.3 Test-only (3)

`cafe-crawls.reorderCafeCrawl`, `menu-ocr.isSimilarName`,
`menu-suggestions.getMenuItemSuggestionsForCafe` — referenced only by their `__tests__` file.
(`admin.getCafeStory` looks test-referenced but is not: the test only quotes the name in a
`describe` string and defines a local shadow function.)

---

## 6. Drift in `docs/api-inventory.md` (dated 2025-07-17)

### 6.1 Facts that are now wrong

| Doc claim | Reality |
|---|---|
| "11 route handlers" | Still 11 ✓ |
| `/api/storage/upload` uploads to "configured storage provider (**Supabase or R2**)" | Only **Cloudflare R2** exists (`utils/storage/providers/cloudflare-r2.ts`). Supabase survives only in comments/types. `getStorageProviderName()`/`isUsingR2()` remain. |
| `/api/ocr/stream` "Accepts `cafeId` and `imageBase64`" | `cafeId` is now **optional** (new-cafe flow) and `mimeType` was added; auth is now required (401 when anonymous). |
| `owner.ts` "(22 functions — largest action file)" | `owner.ts` has **23** exports; the largest file is `admin.ts` with **60**. |
| `discount.ts` lists `issueVoucherToUser(input)` and `getOwnerCampaigns()` | **Neither exists.** |
| `review.createReview` "with **Discord notification**, badge awarding, passport update" | Badge awarding ✓, passport via visit tables ✓, but Discord is **not** called from `createReview` (only `reportReview` calls `notifyDiscordReviewReport`). |
| `claim.approveClaim` / `rejectClaim` "with email + **Discord notification**" | Email only (Resend). No Discord. |
| `suggestions.approveSuggestion` / `rejectSuggestion` "with email + **Discord notification**" | Email only; Discord fires on `submitEditSuggestion` (`notifyDiscordEditSuggestion`). |
| `events.approveCommunityEvent` / `rejectCommunityEvent` "with email + **Discord notification**" | Email only (`sendEventApprovedEmail` / `sendEventRejectedEmail`). |
| `menu-ocr.saveOcrMenuItems` "Saves OCR-extracted menu items to DB" | Now returns `SaveOcrMenuResult { saved?, queued?, batchId?, underReview? }` and **queues for review** unless `canWriteMenuDirectly(cafeId)` (owner or admin). |
| Summary: "47 server-action files", "**~180+** functions" | **49** files, **361** functions (386 with the `utils/` `"use server"` modules). |
| Summary counts per domain (Blog ~19, Discounts ~17, Admin ~25+, Inventory ~12, Auth ~13, Notifications ~12, Other ~12) | `blog.ts` **23** + `blog-report.ts` **9** = 32 · Discounts **15** · Admin `admin.ts` 60 + `admin-stats` 1 + `feature-flags` 2 + `moderation` 3 = **66** · Inventory **12** ✓ · Auth `auth` 8 + `action-confirmation` 10 + `api-keys` 3 = **21** · Notifications `user-notifications` 5 + `notify` 11 = **16** · Weather **2** (absent from doc) |

### 6.2 Functions/areas in code that the doc does not mention

| File | Missing from doc |
|---|---|
| `admin.ts` (+40) | `updateCafeImages`, `adminCleanupOrphanedImages`, `adminProcessAvatarQueue`, `getReportedReviews`, `getFlaggedReviews`, `getReviewsForModeration`, `moderateReview`, `deleteReviewAsAdmin`, `getAllBadgeDefinitions`, `createBadgeDefinition`, `updateBadgeDefinition`, `deleteBadgeDefinition`, `awardBadgeToUser`, `revokeBadgeFromUser`, `searchUsersForBadge`, `searchUsersForOwner`, `getOwnerProfiles`, `getUsersWithBadge`, `awardBadgeToAllUsers`, `getFeaturedSchedules`, `checkFeaturedConflict`, `createFeaturedSchedule`, `updateFeaturedSchedule`, `deleteFeaturedSchedule`, `searchCafesForFeatured`, `getPendingVerifications`, `getAllVerifications`, `approveVerification`, `rejectVerification`, `sendVerificationEmail`, `searchUsersForRoleAssignment`, `updateUserRole`, `updateModeratorRegions`, `getAdminsAndModerators`, `getPaginatedUsers`, `deleteUserAsAdmin`, `getProfilesForAdmin`, `backfillLeaderboardSnapshots`, `deleteLeaderboardSnapshots`, `setCafeTestFlag` |
| `profile.ts` (+8) | `getVisitCount`, `getCafeVisitStats`, `getTodayVisitors`, `getUserVisitHistory`, `getUserPreferredRegion`, `getMonthlyLeaderboard`, `getCafeVisitStatus`, `canViewProfile` |
| `notify.ts` (+4) | `notifyDiscordBlogSubmission`, `notifyDiscordBlogApproved`, `notifyDiscordMenuScanBatch`, `notifyDiscordMenuSuggestion` |
| `badges.ts` (+3) | `checkMyBadges`, `trackMapUsage`, `backfillBadgesForAllUsers` |
| `cafe.ts` (+2) | `getAllPublishedCafes`, `getUserPendingSubmissions` |
| `menu-suggestions.ts` (+2) | `approveMenuSuggestionBatch`, `rejectMenuSuggestionBatch` |
| `owner.ts` (+1) | `updateCafeImagesAsOwner` |
| `events.ts` (+1) | `canAutoPublishCommunityEventForTest` |
| `analytics.ts` (+1) | `exportCafeAnalyticsCSV` |
| **`weather.ts`** | **Entire file absent from the doc**: `getCurrentWeather(lat, lng)`, `getCafeMenuItems(cafeId)` (unrelated to `owner.getCafeMenuItems`) |
| `site-analytics.ts` | Doc omits that both exports are `isAdmin()`-gated |
| `utils/storage/actions.ts` | Doc says "(various)"; the real surface is **21 exports** — see §7.3 |
| `app/api/cron/daily/*/logic.ts` | Not documented as files (only as "runs 5 jobs") |
| `utils/chat-session.ts` | Doc lists 2 of 3 exports (missing `clearChatSessionId`) |

### 6.3 Signature drift

`claim.submitCafeClaim(cafeId, proofText, proofDocumentUrl?)` → now
`(cafeId, proofText, proofDocumentUrl?, proofDocumentUrls?: string[])`.
`leaderboard.getCafeMonthlyLeaderboard(region?, limit?, yearMonth?)` → adds
`options?: { computeLive?: boolean }`; `profile.getMonthlyLeaderboard` has the same shape.
`menu-ocr.saveOcrMenuItems` return type (see above). `events.approveCommunityEvent` /
`rejectCommunityEvent` now return `EventActionResult & { submitterEmail?; submitterName?; eventTitle? }`.
`proofDocumentUrls` was also added to `mall-cafe.SubmitMallCafeVerificationInput`.

---

## 7. Shared helper layer (`utils/`) — framework coupling

Verdict legend: **agnostic** = no `next/*`, no request context; **type-only** = imports `next` types
only, safe to re-use with a cast; **hard-coupled** = calls `next/headers`, `next/cache`, or reads the
ambient request.

### 7.1 Next-coupled helpers (the entire set)

| File | Coupling | Impact on Elysia port |
|---|---|---|
| `utils/chat-session.ts` | **hard** — `import { cookies } from "next/headers"`; `getOrCreateChatSessionId`, `getChatSessionId`, `clearChatSessionId` all await `cookies()`; also `"use server"` | must become an Elysia cookie (`ctx.cookie`) or a signed session id passed in |
| `utils/cafe-routes.ts` | **hard** — `import { revalidatePath } from "next/cache"`; `revalidateCafePages()` / `revalidateCafeIndex()` | replace with cache-tag invalidation (or drop) |
| `lib/auth.ts` | **hard** — `import { headers } from "next/headers"` inside `getCurrentUser()`; Better Auth instance itself is portable | `getCurrentUser()` must be re-implemented as `auth.api.getSession({ headers: ctx.request.headers })` |
| `utils/og/metadata.ts`, `utils/seo/metadata.ts`, `utils/seo/landing-metadata.ts`, `utils/seo/sitemap.ts` | **type-only** — `import type { Metadata } from "next"` / `MetadataRoute` | copy-paste or swap for local types |

Everything else under `utils/` is framework-agnostic.

### 7.2 Transitively auth-coupled (agnostic code that calls `getCurrentUser()`)

| File | Exports that read the session |
|---|---|
| `utils/storage/actions.ts` | `"use server"`, **21 exports**; calls `getCurrentUser()` in `getAuthedUser`/avatar paths — see §7.3 |
| `utils/menu/trusted-menu-write.ts` | `canWriteMenuDirectly(cafeId)` → `getCurrentUser` + `getStaffRole` + `isCafeOwner` |
| `utils/moderation/region-access.ts` | `getModeratorRegionsForCurrentUser()`; `normalizeRegions()`, `canAccessRegion()` are pure |

### 7.3 The rest of `utils/` (framework-agnostic, grouped by what an API controller needs)

| Module | Exports worth keeping server-side | Notes |
|---|---|---|
| `utils/data/` | `location-matcher.ts` (`matchNominatimToLocation`), `philippines.ts` (922 lines of region/city data) | pure data/geo |
| `utils/menu/` | `trusted-menu-write.ts` (auth), `suggestion-batches.ts` (grouping) | `utils/menu-comparison.ts` is the search core |
| `utils/owner/` | `cafe-ownership.ts` (`isCafeOwner`), `owner-editable-fields.ts` (`OWNER_EDITABLE_FIELDS`, `PROTECTED_CAFE_COLUMNS`, `isOwnerEditableField`), `update-mapping.ts` | pure; the field allowlist is the security boundary for owner updates |
| `utils/badges/` | `badge-catalog.ts`, `badge-logic.ts` (`checkAndAwardBadges`, `check*Badges`, `userHasBadge`, `backfillBadgesForAllUsersInternal`), `island-groups.ts` | DB-touching but Next-free; **must not** be `"use server"` (comment says so) |
| `utils/notifications/` | `review-queues.ts` (`REVIEW_QUEUES`, `reviewQueueUrl`, `notificationSiteUrl`) | pure URL builders, reads `NEXT_PUBLIC_SITE_URL` |
| `utils/ai/` | `chat-stream.ts` (`runChatStream`, **`"use server"`**), `openai-compatible.ts`, `menu-ocr.ts`, `tool-definitions.ts`, `tool-executor.ts`, `tools/*` (13 tool modules) | agnostic; OpenAI-compatible HTTP only |
| `utils/storage/` | `index.ts`, `factory.ts`, `providers/cloudflare-r2.ts`, `types.ts`, `helpers.ts` (`validateFile`, `generateFilePath`, …), `cleanup.ts`, `cafe-image-audit.ts`, `client.ts` (browser) | agnostic; `actions.ts` is the `"use server"` layer |
| `utils/validation/` | `cafe-submission.ts`, `discount.ts`, `inventory.ts`, `menu-scan.ts`, `cafe-images.ts`, `cafe-crawls.ts`, `badge-stamp.ts` | Zod schemas — reuse directly in Elysia `t`/`zod` bodies |
| `utils/date/` | `leaderboard-months.ts` (Manila calendar arithmetic) | **must** be reused as-is; the DB is UTC |
| `utils/filters.ts` | `publicCafeConditions()`, `omitTestCafes()`, `excludeTestCafeReferences()` | the single visibility rule — reuse, do not re-derive |
| `utils/analytics.ts`, `utils/analytics/series.ts` | client view tracking + series shaping | client-side |
| `utils/search-index.ts` | in-process index over cafes | check whether the API should rebuild it |
| `utils/chat-*.ts` | `chat-context`, `chat-crawl-draft`, `chat-events`, `chat-history`, `chat-moderation`, `chat-rate-limit`, `chat-session` (coupled), `chat-stream-client` (browser) | rate-limit + moderation are reusable |
| `utils/moderation/` | `region-access.ts` (auth) | |
| `utils/crawls/` | `opening-hours.ts`, `route-planner.ts`, `tsp-solver.ts` | pure algorithms |
| `utils/passport/` | `map.ts`, `stamp.ts` | pure |
| `utils/seo/`, `utils/og/` | metadata builders | type-only Next |
| `utils/email.ts` | Resend + React Email senders (`sendSuggestionApprovedEmail`, `sendEventApprovedEmail`, …) | agnostic; needs the host app to render React Email |
| `utils/kofi.ts` | `parseKofiPayload`, `verifyKofiWebhook`, `qualifiesForSupporterStatus`, `calculateSupporterExpiry`, `formatKofiPaymentForDiscord` | pure |
| `utils/feature-flags.ts` | `getChatEnabled()` | DB + env |
| `utils/auth/staff-role.ts` | `getStaffRole(user)` | the canonical role reconciler |
| misc pure | `slug.ts`, `sql-like.ts`, `time.ts`, `geo.ts`, `cn.ts`, `formatters.ts`, `price-level.ts`, `payment-methods.ts`, `ph-regions.ts`, `routes.ts`, `cafe-presence.ts`, `weather-picks.ts`, `leaderboard.ts`, `contribution-logging.ts`, `image-processing.ts` (browser), `image-download.ts` (browser), `cloudflare-image.ts`, `performance.ts`, `map/*`, `hooks/*`, `types/*` | agnostic |

### 7.4 The 21 exports of `utils/storage/actions.ts` (a whole action surface the doc hides)

`uploadCafeImageAction`, `deleteCafeImagesAction`, `deleteSingleCafeImageAction`,
`uploadReviewImageAction`, `deleteReviewImagesAction`, `uploadAvatarAction`, `removeAvatarAction`,
`uploadBadgeImageAction`, `deleteBadgeImageAction`, `uploadCafeBadgeStampAction`,
`deleteCafeBadgeStampAction`, `uploadBlogImageAction`, `deleteBlogImageAction`,
`uploadEventImageAction`, `deleteEventImageAction`, `uploadMenuPhotoAction`, `deleteMenuPhotoAction`,
`uploadOwnershipProofAction`, `getOwnershipProofSignedUrlAction`, `cleanupOrphanedImages`,
`processAvatarDeletionQueue` — all take `FormData` or URL strings, all `"use server"`, and every
upload has its own auth/ownership story that must be re-checked endpoint by endpoint.

---

## 8. `lib/` and `db/` coupling

| File | Coupling |
|---|---|
| `lib/auth.ts` | **hard** `next/headers` — `getCurrentUser()` = `auth.api.getSession({ headers: await headers() })`. The `betterAuth({...})` config, Drizzle adapter, plugins (`admin`, `apiKey`, `lastLoginMethod`, `passkey`), `@grounds.ph` signup block, bcrypt hashing and DB hooks are all portable. `Session`/`User` types exported. |
| `lib/auth-client.ts` | browser client (`createAuthClient`) — client-only, irrelevant server-side |
| `lib/action-confirmation.ts` | **agnostic** — "client-safe action confirmation types and utilities" |
| `db/index.ts` | **agnostic** — lazy Postgres pool + `drizzle(db, { schema })`. Must be reused so both APIs share one pool. |
| `db/schema/*` | **agnostic** — `tables.ts` (838 lines), `auth.ts`, `enums.ts`, `discount.ts`, `inventory.ts`, `menu-suggestions.ts`, `chat.ts`, `chat-rate-limit.ts`, `feature-flags.ts`, `index.ts`. Pure Drizzle; re-use verbatim. |

Nothing in `db/` touches Next. That is the good news: the data layer ports cleanly, and the only
hard blockers are `lib/auth.getCurrentUser`, `utils/chat-session.cookies`, and
`utils/cafe-routes.revalidatePath`.

---

## 9. Porting notes that fall out of the above

1. **Replace the ambient request with an explicit one.** Three functions read the request implicitly:
   `getCurrentUser()`, the three `chat-session` exports, and everything calling `revalidatePath`.
   Make them take `(ctx)`/`(headers)` and the whole 361-function surface becomes portable.
2. **`revalidatePath` calls are load-bearing UI behaviour, not data behaviour** — **86** call sites
   (`collection.ts` 12, `owner.ts` 20, `cafe-crawls.ts` 10, `discount.ts` 8, `inventory.ts` 7,
   `admin.ts` 6, `blog.ts` 5, `menu-suggestions.ts` 5, `moderation.ts` 3, `review.ts` 3,
   `feature-flags.ts` 1, `menu-ocr.ts` 1, `report.ts` 1, `utils/cafe-routes.ts` 2 internal writes). The Elysia API cannot invalidate a Next router cache; either keep the
   Next app as the cache owner or move to a shared tag-invalidation scheme.
3. **Redirects:** only one action-surface redirect exists — `GET /api/discount/claim/[campaignId]`
   (301 to `/profile/vouchers`). Everything else returns `{ success, error?, data? }`.
4. **`FormData`/`File` appears in exactly two places**: `POST /api/storage/upload` and the 21
   `utils/storage/actions.ts` uploads. Everything else is JSON-serialisable — which is why
   `submitCafe` already takes a `SerializableCafeSubmission` + pre-uploaded URLs.
5. **Two SSE endpoints** (`/api/chat/stream`, `/api/ocr/stream`) stream `data: {json}\n\n` frames
   with `type` ∈ `status|content|complete|error|remaining`. Both need their `ReadableStream`
   plumbing re-implemented (Elysia `sse()`), and both depend on Next cookie state for anonymous
   sessions.
6. **One webhook** (`/api/webhooks/kofi`) is form-urlencoded, not JSON — do not route it through a
   JSON body validator.
7. **One shared-secret endpoint** (`/api/cron/daily`) compares tokens with `!==`; use a
   constant-time compare in the new service.
8. **`fetch(..., { next: { revalidate: 300 } })`** appears only in `location.getLocationFromIP`
   (2 call sites) — Next-specific fetch extension, must be dropped.
9. **Role model:** unify on `getStaffRole()`; today `profiles.role` and Better Auth's `user.role`
   disagree, and ~25 inline `profiles.role` reads mean an account with only `user.role` set is
   locked out of admin surfaces.
10. **Timezone:** anything deriving a month/day boundary must use `utils/date/leaderboard-months.ts`
    (Asia/Manila), never ambient local time — the DB and servers run `Etc/UTC`.


---

## Appendix A — production importers per action file


| Action file | Prod importers | Importing files |
|---|---|---|
| `action-confirmation.ts` | 1 | `components/ui/ActionConfirmationModal.tsx` |
| `admin-stats.ts` | 1 | `components/manage/StatsCards.tsx` |
| `admin.ts` | 28 | `app/api/actions/mall-cafe.ts`, `app/api/actions/profile.ts`, `app/api/actions/review.ts`, `app/api/actions/suggestions.ts`, `app/api/actions/system-logs.ts`, `app/manage/analytics/page.tsx`, `app/manage/cafes/page.tsx`, `app/manage/community/page.tsx` … |
| `admin/feature-flags.ts` | 1 | `components/admin/ChatSettings.tsx` |
| `ai.ts` | 1 | `components/blog/RichBlogEditor.tsx` |
| `analytics.ts` | 1 | `components/owner/CafeManagement.tsx` |
| `api-keys.ts` | 1 | `components/profile/Settings.tsx` |
| `auth.ts` | 1 | `components/profile/Settings.tsx` |
| `badges.ts` | 3 | `components/badges/BadgeNotificationContext.tsx`, `components/manage/SystemManagement.tsx`, `components/profile/Profile.tsx` |
| `blog-report.ts` | 3 | `components/blog/ReportButton.tsx`, `components/manage/BlogReportsPanel.tsx`, `components/manage/ContentManagement.tsx` |
| `blog.ts` | 19 | `app/api/actions/community.ts`, `app/blog/[slug]/page.tsx`, `app/blog/edit/[id]/page.tsx`, `app/blog/page.tsx`, `app/community/page.tsx`, `app/feed.xml/route.ts`, `app/manage/content/page.tsx`, `app/page.tsx` … |
| `cafe-crawls.ts` | 11 | `app/api/actions/community.ts`, `app/blog/[slug]/page.tsx`, `app/community/crawls/[slug]/edit/page.tsx`, `app/community/crawls/[slug]/page.tsx`, `app/profile/crawls/page.tsx`, `app/profile/crawls/saved/page.tsx`, `components/blog/BlogCrawlPicker.tsx`, `components/crawls/CrawlActions.tsx` … |
| `cafe-edit-permission.ts` | 1 | `app/cafes/[slug]/page.tsx` |
| `cafe.ts` | 12 | `app/blog/[slug]/page.tsx`, `app/cafes/[slug]/page.tsx`, `app/map/page.tsx`, `app/owner/cafes/[slug]/inventory/page.tsx`, `app/page.tsx`, `app/profile/pending-submissions/page.tsx`, `components/blog/BlogCafePicker.tsx`, `components/cafe/CafeDetails.tsx` … |
| `chat-feedback.ts` | 1 | `components/chat/ChatMessage.tsx` |
| `chat-history.ts` | 1 | `app/api/chat/stream/route.ts` |
| `claim-supporter.ts` | 1 | `components/profile/ClaimSupporter.tsx` |
| `claim.ts` | 6 | `app/api/actions/mall-cafe.ts`, `app/manage/cafes/page.tsx`, `components/manage/CafesManagement.tsx`, `components/manage/VerificationsQueue.tsx`, `components/modal/ClaimCafeModal.tsx`, `components/submit/CafeSubmissionForm.tsx` |
| `collection.ts` | 9 | `app/community/[slug]/page.tsx`, `app/profile/collections/[id]/edit/page.tsx`, `app/profile/collections/page.tsx`, `app/profile/collections/saved/page.tsx`, `components/collections/AddToCollectionModal.tsx`, `components/community/CollectionView.tsx`, `components/profile/CollectionEditor.tsx`, `components/profile/CreateCollectionModal.tsx` … |
| `community.ts` | 2 | `app/community/page.tsx`, `components/community/CommunityPage.tsx` |
| `contact.ts` | 1 | `components/contact/ContactPage.tsx` |
| `contributions.ts` | 2 | `components/history/ContributionHistoryModal.tsx`, `components/profile/ContributionTimeline.tsx` |
| `discount.ts` | 14 | `app/owner/cafes/[slug]/discounts/[campaignId]/edit/page.tsx`, `app/owner/cafes/[slug]/discounts/[campaignId]/page.tsx`, `app/owner/cafes/[slug]/discounts/page.tsx`, `app/profile/vouchers/page.tsx`, `components/cafe/CafeDiscounts.tsx`, `components/owner/CampaignDetail.tsx`, `components/owner/CreateCampaignForm.tsx`, `components/owner/EditCampaignForm.tsx` … |
| `events.ts` | 10 | `app/api/actions/community.ts`, `app/community/page.tsx`, `app/manage/content/page.tsx`, `app/page.tsx`, `components/events/EventEditor.tsx`, `components/events/EventSubmissionForm.tsx`, `components/events/EventsManagement.tsx`, `components/events/EventsPageClient.tsx` … |
| `hidden-gems.ts` | 1 | `app/api/cron/daily/hidden-gems/logic.ts` |
| `inventory.ts` | 3 | `app/owner/cafes/[slug]/inventory/page.tsx`, `components/owner/CafeManagement.tsx`, `components/owner/InventoryDashboard.tsx` |
| `leaderboard.ts` | 4 | `app/api/actions/admin.ts`, `app/api/cron/daily/leaderboard-snapshots/logic.ts`, `app/page.tsx`, `components/community/CafeMonthlyLeaderboard.tsx` |
| `location.ts` | 4 | `components/submit/CafeSubmissionForm.tsx`, `components/submit/LocationPickerInner.tsx`, `components/suggestions/SuggestEditModal.tsx`, `hooks/useUserLocation.ts` |
| `mall-cafe.ts` | 2 | `components/manage/CafesManagement.tsx`, `components/submit/CafeSubmissionForm.tsx` |
| `map.ts` | 0 | **none** |
| `menu-comparison.ts` | 1 | `components/menu/MenuComparisonSearch.tsx` |
| `menu-ocr.ts` | 2 | `app/api/ocr/stream/route.ts`, `components/suggestions/MenuOcrScanModal.tsx` |
| `menu-suggestions.ts` | 5 | `app/manage/cafes/page.tsx`, `components/manage/CafesManagement.tsx`, `components/manage/MenuSuggestionQueue.tsx`, `components/owner/CafeManagement.tsx`, `components/suggestions/SuggestMenuItemModal.tsx` |
| `moderation.ts` | 4 | `app/manage/moderation/page.tsx`, `app/manage/page.tsx`, `components/manage/ContentManagement.tsx`, `components/manage/ModerationQueue.tsx` |
| `nearby.ts` | 1 | `hooks/useCafePresence.ts` |
| `notify.ts` | 9 | `app/api/actions/blog-report.ts`, `app/api/actions/blog.ts`, `app/api/actions/claim.ts`, `app/api/actions/events.ts`, `app/api/actions/menu-ocr.ts`, `app/api/actions/menu-suggestions.ts`, `app/api/actions/review.ts`, `app/api/actions/submit.ts` … |
| `owner.ts` | 15 | `app/cafes/[slug]/page.tsx`, `app/manage/preview/[id]/page.tsx`, `app/owner/cafes/[slug]/discounts/[campaignId]/edit/page.tsx`, `app/owner/cafes/[slug]/discounts/[campaignId]/page.tsx`, `app/owner/cafes/[slug]/discounts/create/page.tsx`, `app/owner/cafes/[slug]/discounts/page.tsx`, `app/owner/cafes/[slug]/edit/page.tsx`, `app/owner/cafes/[slug]/inventory/page.tsx` … |
| `price-level.ts` | 3 | `app/api/actions/menu-ocr.ts`, `app/api/actions/menu-suggestions.ts`, `app/api/actions/owner.ts` |
| `profile.ts` | 17 | `app/api/actions/admin.ts`, `app/api/actions/social.ts`, `app/api/cron/daily/leaderboard-snapshots/logic.ts`, `app/profile/[username]/followers/page.tsx`, `app/profile/[username]/following/page.tsx`, `app/profile/[username]/page.tsx`, `app/profile/visits/page.tsx`, `components/auth/AuthPage.tsx` … |
| `report.ts` | 1 | `components/modal/ReportCafeModal.tsx` |
| `review.ts` | 3 | `app/page.tsx`, `components/reviews/ReviewItem.tsx`, `components/reviews/ReviewModal.tsx` |
| `search.ts` | 1 | `utils/hooks/useSearch.ts` |
| `site-analytics.ts` | 2 | `components/analytics/CafeAnalyticsPanel.tsx`, `components/analytics/SiteAnalyticsPanel.tsx` |
| `social.ts` | 11 | `app/profile/[username]/followers/page.tsx`, `app/profile/[username]/following/page.tsx`, `app/profile/[username]/page.tsx`, `app/profile/activity/page.tsx`, `components/checkin/CompanionSelector.tsx`, `components/feed/ActivityFeedWrapper.tsx`, `components/profile/PublicProfile.tsx`, `components/social/FollowButton.tsx` … |
| `submit.ts` | 1 | `components/submit/CafeSubmissionForm.tsx` |
| `suggestions.ts` | 3 | `app/manage/cafes/page.tsx`, `components/manage/CafesManagement.tsx`, `components/suggestions/SuggestEditModal.tsx` |
| `system-logs.ts` | 8 | `app/api/actions/admin.ts`, `app/api/actions/blog.ts`, `app/api/actions/events.ts`, `app/api/actions/mall-cafe.ts`, `app/api/actions/moderation.ts`, `app/api/actions/owner.ts`, `components/manage/CommunityManagement.tsx`, `components/manage/SystemLogs.tsx` |
| `user-notifications.ts` | 2 | `app/api/actions/blog.ts`, `app/api/actions/moderation.ts` |
| `weather.ts` | 2 | `components/map/RandomCafeButton.tsx`, `components/weather/WeatherProvider.tsx` |