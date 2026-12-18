# GroundsPH API — Owner, admin and moderation surface

**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67   **Branch:** feat/api   **Date:** 2026-12-11

Companion specs: [platform](2026-12-11-api-platform.md) ·
[public + signed-in](2026-12-11-api-public-surface.md) ·
[iOS capabilities](2026-12-11-api-ios-capabilities.md)

## Problem Statement

The System's privileged surface is the largest part of its backend and the least reachable. `admin.ts`
alone is 60 exported functions; add owner operations, claims, verifications, inventory, campaigns,
moderation queues, badges, featured schedules, system logs and analytics, and roughly 130 capabilities
exist only as server actions.

It is also the part with the most serious defects. The security audit found an unauthenticated
arbitrary object deletion in the storage layer, a privilege escalation in suggestion approval that lets
a moderator write ownership and publication fields on any cafe, an event author able to self-publish
past moderation, a supporter claim that lets anyone claim another person's payment, an audit log that is
client-writable, and a notifications write with no authentication at all — which is a phishing primitive,
since it can send a notification to any account.

A native app and a second frontend will both need this surface, and neither can have it until it is an
API. Building it is also the opportunity to not inherit the defects.

## Solution

Every owner, admin and moderation capability, exposed under `/v1` with the authorisation model made
explicit and the audit's findings closed by construction. Owner operations live on the canonical
resource with an ownership check; queues and privileged operations live under `manage/`.

## User Stories

**Owner — cafe**
1. As a cafe owner, I want to see the cafes I own, so that I can manage them.
2. As a cafe owner, I want to edit my cafe's details within the fields I am allowed to change, so that
   my listing is accurate without my being able to grant myself privileges.
3. As a cafe owner, I want to add and remove photos and set my thumbnail, so that my listing looks
   right.
4. As a cafe owner, I want to write my cafe's story and set a badge stamp, so that my listing says what
   I want it to.
5. As a cafe owner, I want to add, edit and remove menu items directly, so that my menu is current
   without waiting for review.
6. As a cafe owner, I want to respond to a review, pin one, and remove my response, so that I can
   engage with customers.
7. As a cafe owner, I want to see my cafe's analytics, so that I know whether people are finding me.
8. As a cafe owner, I want to export my analytics and inventory as CSV, so that I can use them elsewhere.

**Owner — operations**
9. As a cafe owner, I want to manage inventory with stock adjustments and restock history, so that I
   know what I have.
10. As a cafe owner, I want to create and edit discount campaigns and generate vouchers, so that I can
    run an offer.
11. As a cafe owner, I want to redeem a customer's voucher by code and see redemption logs, so that the
    offer is honoured once and only once.
12. As a cafe owner, I want to request verification of my ownership, so that my listing is marked as
    genuine.
13. As a cafe owner, I want to claim a cafe that is not yet mine and submit proof, so that I can take
    over an unclaimed listing.
14. As a cafe owner, I want to submit a mall verification with documents, so that my mall location is
    recognised.

**Moderation**
15. As a moderator, I want queues for pending cafes, claims, verifications, suggestions, menu
    suggestions, community posts, events, blog reports and reported reviews, so that nothing waits
    unseen.
16. As a moderator, I want to approve or reject an item with a reason, so that the submitter is told
    what happened.
17. As a moderator, I want to moderate a review and resolve a blog report, so that the public catalogue
    stays clean.
18. As a moderator, I want moderation statistics, so that I can see the backlog.
19. As a moderator, I want my access limited to my assigned regions, so that I cannot act outside my
    remit.

**Administration**
20. As an admin, I want to approve, reject, unpublish and delete cafes, and to bulk-mark chains, so that
    the catalogue is curated.
21. As an admin, I want to manage badge definitions and award or revoke badges, so that recognition is
    controlled.
22. As an admin, I want to schedule featured cafes and check for conflicts, so that the home screen is
    planned.
23. As an admin, I want to assign roles and moderator regions, so that responsibility is delegated.
24. As an admin, I want to read and export the system audit log, so that I can investigate.
25. As an admin, I want site-wide analytics and system statistics, so that I know how the product is
    doing.
26. As an admin, I want to toggle feature flags, so that I can turn a feature off without a deploy.
27. As an admin, I want to backfill and delete leaderboard snapshots, so that a bad month can be
    corrected.
28. As an admin, I want to clean up orphaned images and process the avatar deletion queue, so that
    storage does not leak.

**Safety**
29. As an admin, I want every privileged action written to the audit log by the server, so that the log
    cannot be forged by a client.
30. As a user, I want a moderator to be unable to escalate their own privileges or act outside their
    regions, so that delegated power stays bounded.
31. As a user, I want an approval to apply only the fields it is allowed to change, so that a reviewed
    suggestion cannot quietly rewrite who owns a cafe.

## Constraints & Non-Negotiables

Everything in the platform spec's constraints applies. Additionally:

- **The audit log is written by the server, never by a client.** The System exposes `logSystemAction` as
  a callable action with no authentication, so any caller can forge an audit entry. The API has no
  endpoint that writes the log.
- **Notification creation is not an endpoint.** The System exposes `createNotification` with no
  authentication, which lets anyone send a notification to any account. The API creates notifications
  as a side effect of a domain action, never on request.
- **An approval applies only an allowlisted set of fields.** The System's `approveSuggestion` passes
  its `applyChanges` object through a mapping that falls back to the raw key, so a moderator can write
  `isVerified`, `isPublished`, `ownerIds` or `isClaimed` on any cafe. The API validates the payload
  against a closed field list and rejects anything else.
- **A community event cannot be self-published.** The System's `updateEvent` applies an incoming status
  for anyone who passes `canManageEvent`, which includes the author. The API separates editing from
  publishing, and publishing is a staff action.
- **A supporter claim requires proof the caller owns the payment.** The System's
  `claimSupporterStatus(kofiEmail)` accepts any email.
- **Mall verification cannot be asserted by any signed-in user.** The System lets any account flip
  `isMallCafe` on any cafe.
- **A menu suggestion's target item must belong to the named cafe.** The System does not check this.
- **Moderator region scoping is enforced on every staff endpoint**, not only on the ones that currently
  check it.
- **Deleting a user is a destructive operation** and requires a confirmation, an audit entry and a
  stated retention policy.

## Boundaries

**In scope** — owner operations on cafes, menus, reviews, inventory, campaigns and vouchers;
verification and claim submission; every moderation queue; badge administration; featured scheduling;
role and region assignment; the system audit log; site analytics; feature flags; leaderboard snapshot
maintenance; storage housekeeping.

**Out of scope** — the public and signed-in surface; the iOS-only capabilities; the System's internal
pickers that only populate an admin form; the 46 dead exports; the System's daily cron, which the System
keeps until retirement.

## Implementation Decisions

### Authorisation model

Owner operations are the canonical resource endpoint with an ownership check — there is no `owner/`
prefix and no duplicate of any resource. Admin operations that act on the same resource are the same
endpoint with a staff check. `manage/` holds queues, bulk operations and things that have no public
counterpart.

Three distinct checks exist, and they are not interchangeable:

- **Session** — the caller is signed in.
- **Ownership** — the caller owns the specific cafe, or the specific inventory item, or is staff. The
  System has three separate helpers (`isOwnerOfCafe`, `checkCafeOwnership`, `checkItemOwnership`) that
  are used inconsistently; the API has one ownership guard with a resource parameter.
- **Staff with region scope** — the caller is an admin, or a moderator whose assigned regions cover the
  resource's region.

A body that contains only a session check has no role check. The auth guard boundary seam asserts this
per endpoint.

### Owner endpoints

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/me/cafes` | session | `getOwnedCafes` | |
| `GET /v1/cafes/:slug/manage` | session + owner or staff | `getCafeForOwnerManagement` | The full editable record |
| `PATCH /v1/cafes/:slug` | session + owner or staff | `updateCafeAsOwner`, `updateCafe` | One endpoint, one allowlist. The System's owner field allowlist is preserved; staff may edit more |
| `PUT /v1/cafes/:slug/images` | session + owner or staff | `updateCafeImagesAsOwner`, `updateCafeImages` | |
| `DELETE /v1/cafes/:slug/images` | session + owner or staff | `deleteCafeImageAsOwner`, `adminDeleteCafeImage` | **Resolves the object key server-side from an image identifier. Never accepts a URL.** |
| `PUT /v1/cafes/:slug/story` | session + owner or staff | `updateCafeStory`, `upsertCafeStory` | |
| `PUT /v1/cafes/:slug/badge-stamp` · `DELETE` | session + owner or staff | `setCafeBadgeStamp`, `removeCafeBadgeStamp` | |
| `POST /v1/cafes/:slug/menu/items` | session + owner or staff | `addMenuItem` | Direct write, marked as community-submitted for provenance (ADR 0003); accepts `allergens`, `size_options` (label + total price per size) and `is_showcased`; showcasing clears the flag on siblings |
| `PATCH /v1/menu/items/:id` | session + owner or staff | `updateMenuItem` | Accepts `allergens`, `size_options` and `is_showcased`; showcasing clears the flag on siblings — one showcase per cafe |
| `DELETE /v1/menu/items/:id` | session + owner or staff | `deleteMenuItem` | Every menu write recomputes `price_level` from available prices once the cafe has ≥5 available items |
| `GET /v1/cafes/:slug/reviews/manage` | session + owner or staff | `getCafeReviewsForOwner` | |
| `POST /v1/reviews/:id/response` | session + owner | `respondToReview` | |
| `DELETE /v1/reviews/:id/response` | session + owner | `deleteReviewResponse` | |
| `POST /v1/reviews/:id/pin` · `DELETE` | session + owner | `pinReview`, `unpinReview` | |
| `GET /v1/cafes/:slug/analytics` | session + owner or staff | `getCafeAnalytics` | |
| `GET /v1/cafes/:slug/analytics/export` | session + owner or staff | `exportCafeAnalyticsCSV` | |
| `GET /v1/cafes/:slug/blog-posts` | session + owner or staff | `getOwnerBlogPosts` | |

### Owner — inventory

| Endpoint | Auth | Source |
|---|---|---|
| `GET /v1/cafes/:slug/inventory` | session + owner or staff | `getInventoryItems` |
| `GET /v1/cafes/:slug/inventory/stats` | session + owner or staff | `getInventoryStats` |
| `POST /v1/cafes/:slug/inventory/items` | session + owner or staff | `createInventoryItem` |
| `PATCH /v1/inventory/items/:id` | session + item owner or staff | `updateInventoryItem` |
| `POST /v1/inventory/items/:id/archive` · `/restore` | session + item owner or staff | `softDeleteInventoryItem`, `restoreInventoryItem` |
| `DELETE /v1/inventory/items/:id` | session + item owner or staff | `deleteInventoryItem` |
| `POST /v1/inventory/items/:id/adjust` | session + item owner or staff | `adjustInventoryStock` |
| `POST /v1/inventory/items/:id/restock` | session + item owner or staff | `restockInventoryItem` |
| `GET /v1/inventory/items/:id/restock-history` | session + item owner or staff | `getRestockHistory` |
| `GET /v1/cafes/:slug/inventory/export` | session + owner or staff | `exportInventoryToCSV` |

### Owner — campaigns and vouchers

| Endpoint | Auth | Source |
|---|---|---|
| `GET /v1/cafes/:slug/campaigns` | session + owner or staff | `getCampaignsForCafe` |
| `POST /v1/cafes/:slug/campaigns` | session + owner or staff | `createCampaign` |
| `PATCH /v1/discounts/campaigns/:id` | session + owner or staff | `updateCampaign` |
| `DELETE /v1/discounts/campaigns/:id` | session + owner or staff | `deleteCampaign` |
| `POST /v1/discounts/campaigns/:id/vouchers` | session + owner or staff | `generateVouchers` |
| `GET /v1/discounts/campaigns/:id/vouchers` | session + owner or staff | `getCampaignVouchers` |
| `GET /v1/discounts/campaigns/:id/redemptions` | session + owner or staff | `getRedemptionLogs` |
| `GET /v1/discounts/vouchers/lookup` | session + owner or staff | `lookupVoucherByCode` |
| `POST /v1/discounts/vouchers/:id/redeem` | session + owner or staff | `redeemVoucher` |
| `POST /v1/discounts/vouchers/:id/cancel` | session + owner or staff | `cancelVoucher` |

### Owner — verification and claims

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/cafes/:slug/verifications` | session | `submitVerificationRequest` | |
| `POST /v1/cafes/:slug/claims` | session | `submitCafeClaim` | Proof documents are uploaded through `media/uploads` |
| `POST /v1/cafes/:slug/mall-verifications` | session | `submitMallCafeVerification` | **The System lets any signed-in account flip `isMallCafe` on any cafe; the API requires a document and queues the request** |
| `GET /v1/me/supporter/claim` · `POST` | session | `claimSupporterStatus` | **Requires proof the caller owns the payment; the System accepts any email** |

### `manage` — queues

| Endpoint | Auth | Source |
|---|---|---|
| `GET /v1/manage/cafes/pending` | staff + region | `getPendingCafes` |
| `POST /v1/manage/cafes/:id/approve` · `/reject` | staff + region | `approveCafe`, `rejectCafe` |
| `POST /v1/manage/cafes/:id/unpublish` · `DELETE /v1/manage/cafes/:id` | admin | `unpublishCafe`, `deleteCafe` |
| `GET /v1/manage/cafes` | staff + region | `getPaginatedCafes` |
| `GET /v1/manage/cafes/filters` | staff | `getCafeFilterOptions` |
| `POST /v1/manage/cafes/bulk-chain` | admin | `bulkMarkAsChain` |
| `POST /v1/manage/cafes/:id/test-flag` | admin | `setCafeTestFlag` |
| `GET /v1/manage/cafes/:id/edit-permission` | staff | `getCafeEditPermission` |
| `GET /v1/manage/claims` · `POST /v1/manage/claims/:id/approve` · `/reject` | staff + region | `getPendingClaims`, `approveClaim`, `rejectClaim` |
| `GET /v1/manage/claims/:id/proof` | staff + region | `getOwnershipProofSignedUrl` |
| `GET /v1/manage/verifications` · `POST /v1/manage/verifications/:id/approve` · `/reject` | staff + region | `getPendingVerifications`, `getAllVerifications`, `approveVerification`, `rejectVerification` |
| `POST /v1/manage/verifications/:id/email` | staff | `sendVerificationEmail` |
| `GET /v1/manage/mall-verifications` · `POST /v1/manage/mall-verifications/:id/approve` · `/reject` · `/proof` | staff + region | `getPendingMallVerifications`, `approveMallCafeVerification`, `rejectMallCafeVerification`, `getMallVerificationProofUrl` |
| `GET /v1/manage/suggestions` · `POST /v1/manage/suggestions/:id/approve` · `/reject` | staff + region | `getPendingSuggestions`, `approveSuggestion`, `rejectSuggestion` |
| `GET /v1/manage/menu-suggestions` · `POST .../:id/approve` · `/reject` | staff + region | `getPendingMenuItemSuggestions`, `approveMenuItemSuggestion`, `rejectMenuItemSuggestion` |
| `POST /v1/manage/menu-suggestions/batches/:id/approve` · `/reject` | staff + region | `approveMenuSuggestionBatch`, `rejectMenuSuggestionBatch` |
| `GET /v1/manage/reviews/reported` · `/flagged` · `/moderation` | staff + region | `getReportedReviews`, `getFlaggedReviews`, `getReviewsForModeration` |
| `POST /v1/manage/reviews/:id/moderate` · `DELETE /v1/manage/reviews/:id` | staff + region | `moderateReview`, `deleteReviewAsAdmin` |
| `GET /v1/manage/moderation/posts` · `POST /v1/manage/moderation/posts/:id/reject` · `GET /v1/manage/moderation/stats` | staff | `getPendingCommunityPosts`, `rejectBlogPost`, `getModerationStats` |
| `GET /v1/manage/blog/reports` · `POST /v1/manage/blog/reports/:id/resolve` · `POST /v1/manage/blog/posts/:id/archive` | staff | `getBlogReports`, `resolveBlogReport`, `archiveBlogPostForModeration` |
| `GET /v1/manage/events` · `/pending` · `/cafe/:slug` | staff | `getAdminEvents`, `getPendingEvents`, `getCafeEvents` |
| `POST /v1/manage/events/:id/approve` · `/reject` | staff | `approveCommunityEvent`, `rejectCommunityEvent` |
| `POST /v1/manage/events/:id/publish` · `/cancel` | staff | `publishEvent`, `cancelEvent` |
| `POST /v1/manage/events` · `PATCH /v1/manage/events/:id` · `DELETE /v1/manage/events/:id` | staff | `createEvent`, `updateEvent`, `deleteEvent` |
| `GET /v1/manage/blog/posts` · `POST` · `PATCH /:id` · `DELETE /:id` · `POST /:id/approve` · `POST /:id/featured` | staff | `getAdminBlogPosts`, `createBlogPost`, `updateBlogPost`, `deleteBlogPost`, `approveBlogPost`, `toggleFeatured` |
| `GET /v1/manage/blog/writer-posts` · `GET /v1/manage/blog/writer-posts/:id` | session + writer | `getWriterBlogPosts`, `getWriterBlogPostById` |

### `manage` — badges, featured, users

| Endpoint | Auth | Source |
|---|---|---|
| `GET /v1/manage/badges` · `POST` · `PATCH /:id` · `DELETE /:id` | admin | `getAllBadgeDefinitions`, `createBadgeDefinition`, `updateBadgeDefinition`, `deleteBadgeDefinition` |
| `POST /v1/manage/badges/:id/award` · `/revoke` · `/award-all` | admin | `awardBadgeToUser`, `revokeBadgeFromUser`, `awardBadgeToAllUsers` |
| `GET /v1/manage/badges/:id/users` · `GET /v1/manage/badges/search-users` | admin | `getUsersWithBadge`, `searchUsersForBadge` |
| `POST /v1/manage/badges/backfill` | admin | `backfillBadgesForAllUsers` |
| `GET /v1/manage/featured` · `POST` · `PATCH /:id` · `DELETE /:id` | admin | `getFeaturedSchedules`, `createFeaturedSchedule`, `updateFeaturedSchedule`, `deleteFeaturedSchedule` |
| `GET /v1/manage/featured/conflicts` · `GET /v1/manage/featured/search-cafes` | admin | `checkFeaturedConflict`, `searchCafesForFeatured` |
| `GET /v1/manage/users` · `GET /v1/manage/users/staff` · `GET /v1/manage/users/profiles` | admin | `getPaginatedUsers`, `getAdminsAndModerators`, `getProfilesForAdmin` |
| `GET /v1/manage/users/search` | admin | `searchUsersForRoleAssignment` |
| `PATCH /v1/manage/users/:id/role` · `PATCH /v1/manage/users/:id/regions` | admin | `updateUserRole`, `updateModeratorRegions` |
| `DELETE /v1/manage/users/:id` | admin + confirmation | `deleteUserAsAdmin` |
| `POST /v1/manage/users/:id/activity-stats` | admin | `updateUserActivityStats` |

### `manage` — logs, analytics, flags, system

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/manage/logs` · `/stats` · `/export` | admin | `getSystemLogs`, `getSystemLogStats`, `exportSystemLogsCSV` | **Admin only, not admin-or-moderator.** The System's comment says admin but its check accepts moderators, with no region scope |
| `GET /v1/manage/analytics/site` · `/cafes` | admin | `getSiteAnalytics`, `getCafeAnalyticsSummary` | |
| `GET /v1/manage/system/stats` | admin | `getSystemStats` | |
| `GET /v1/manage/feature-flags` · `PATCH /v1/manage/feature-flags/:key` | admin | `getChatEnabledFlag`, `setChatEnabled` | |
| `GET /v1/manage/leaderboards/snapshots` · `POST /v1/manage/leaderboards/snapshots/backfill` · `DELETE` | admin | `getLeaderboardSnapshotStatus`, `backfillAllMissingLeaderboardSnapshots`, `backfillLeaderboardSnapshots`, `deleteLeaderboardSnapshots` | |
| `POST /v1/manage/system/cleanup-orphaned-images` · `/process-avatar-queue` | admin | `adminCleanupOrphanedImages`, `adminProcessAvatarQueue` | |
| `POST /v1/manage/system/evaluate-hidden-gems` | admin | `evaluateHiddenGems` | The System exposes this with no auth |
| `POST /v1/manage/cafes/:id/recalculate-price-level` | admin | `recalculatePriceLevel` | The System exposes this with no auth |

**There is no endpoint that writes the audit log.** The server writes it as a side effect of every
privileged action.

## Design

None — this work changes no appearance.

## Testing Decisions

The five seams from the platform spec apply. For this surface specifically:

- **Every endpoint asserts the three authorisation levels separately** — anonymous, signed-in but not
  owner, and owner — because "signed in" and "allowed" are different and the System conflates them in
  places.
- **Moderator region scoping is tested by attempting a cross-region action** as a moderator assigned to
  a different region, asserting the same response as a missing resource.
- **Suggestion approval is tested with a payload containing a field outside the allowlist**, asserting
  rejection rather than silent write. This is the regression test for the privilege escalation the audit
  found.
- **Event publishing is tested by attempting to publish as the author**, asserting refusal.
- **Image deletion is tested by submitting a URL rather than an identifier**, asserting rejection. This
  is the regression test for the arbitrary object deletion.
- **The audit log is tested by performing a privileged action and asserting a server-written entry
  exists**, and by asserting that no endpoint accepts a log write.

**E2E: NOT APPLICABLE.** No browser surface.

## Migration & Rollback

No schema change is specific to this surface beyond the platform's. The R2 deletion fix lands in the
System as a surgical change; the API's equivalent is correct by construction because it resolves keys
server-side.

Compatibility: the System keeps serving the website's admin and owner screens throughout. Where the API
is stricter than the System — suggestion field allowlists, event publishing, supporter claims, mall
verification — the divergence is deliberate and documented, and closes when the System is retired.

## Docs & Communication

- The OpenAPI document tags every endpoint here `manage` or marks its ownership requirement, so a
  client can gate a screen by tag.
- A published note on the deliberate divergences between the API and the System, so a reviewer does not
  read a stricter rule as a regression.
- `docs/api-inventory.md` is superseded and should be marked stale; it undercounts `admin.ts` by 40
  functions.

## Domain Model

The glossary's **Claim** and **Verification** are distinct and must not be used interchangeably — a
**Claim** is an owner's request, a **Verification** is an admin's confirmation, and the System uses both
words for different flows. **Campaign** and **Voucher** are likewise distinct. **Test cafe** is invisible
to every surface here except the explicit test-flag endpoint.

## Open Questions

| Item | Owner | Resolve when |
|---|---|---|
| Whether the System's audit-log access should become admin-only, matching its own comment, or stay admin-or-moderator with region scope | Product | Before the API is used by a client — the two readings differ in who can read the log |
| The System has no surface to review a menu-scan batch, so a community scan queued by the API has no reviewer in the System | Product | Before the API is used by a client |
| `profiles.passport` remains a second source of truth for visits after the collapse | Platform | Tracked separately; it is a data-modelling problem, not an auth one |
