# GroundsPH API — Public and signed-in surface

**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67   **Branch:** feat/api   **Date:** 2026-12-11

Companion specs: [platform](2026-12-11-api-platform.md) ·
[identity migration](2026-12-11-identity-migration.md) ·
[owner, admin + moderation](2026-12-11-api-owner-admin-surface.md) ·
[iOS capabilities](2026-12-11-api-ios-capabilities.md)

## Problem Statement

A visitor or a signed-in person can do a great deal on GroundsPH today — browse and filter cafes, read
and write reviews, check in, suggest menu changes, claim vouchers, build collections and crawls, follow
people, read and write blog posts, search, use the map, talk to the AI assistant — and every one of
those capabilities exists only as a Next.js server action. None of it is reachable by anything that is
not a browser on this site.

## Solution

Every capability a visitor or a signed-in person can reach, exposed as a documented HTTP endpoint under
`/v1`, at parity with the System's current behaviour. This spec enumerates them endpoint by endpoint.

The System function each endpoint matches is named so parity can be verified. Where the System's
function is dead code — exported and referenced nowhere — the capability is still exposed, because the
product needs it; where the System's function is internal-only or test-only, it is not exposed, because
no client can reach it today.

## User Stories

**Discovery**
1. As a visitor, I want to list cafes with filters and stable pagination, so that I can browse without
   rows repeating or disappearing as I scroll.
2. As a visitor, I want a cafe's full detail in one request, so that a detail screen paints in one round
   trip rather than six.
3. As a visitor, I want cafes near me and cafes inside a map viewport, so that I can find somewhere to
   go.
4. As a visitor, I want the daily featured cafe and a location-featured cafe, so that the home screen
   has something to show.
5. As a visitor, I want the monthly cafe leaderboard for a region and a month, so that I can see what
   is popular now and what was popular last month.
6. As a visitor, I want hidden-gem statistics for a cafe, so that I can see whether it has graduated.
7. As a visitor, I want Philippine location data and reverse geocoding, so that I can pick a region,
   province and city without typing.
8. As a visitor, I want unified search across cafes, people, blogs, crawls, collections, events and menu
   items, so that one box finds everything.
9. As a visitor, I want typed search per entity, so that a client can build its own search screen.
10. As a visitor, I want cafes and menu items searchable by price for comparison, so that I can see what
    a drink costs across the city.

**Cafes, menus and reviews**
11. As a visitor, I want a cafe's menu, reviews, story, contributions and visit statistics, so that I
    can judge a place before going.
12. As a signed-in person, I want to write, edit and delete my own review with photos, so that my
    opinion is on the record and I can correct it.
13. As a signed-in person, I want to like and report a review, so that good reviews surface and bad ones
    get flagged.
14. As a signed-in person, I want to suggest adding, editing or removing a menu item, so that I can fix
    a wrong price without being able to rewrite someone's menu.
15. As a signed-in person, I want to scan a menu photo and have the extracted items reviewed as one
    batch, so that forty items are one decision rather than forty.
16. As a visitor, I want to read recent reviews across all cafes, so that the site feels alive.

**Visits**
17. As a signed-in person, I want to record that I am at a cafe, so that my visit counts and the cafe's
    leaderboard position moves.
18. As a signed-in person, I want to tag the people I am with on a visit, so that a visit is shared.
19. As a signed-in person, I want to see whether I have already checked in today, so that I do not
    double-count.
20. As a visitor, I want to see how many people visited a cafe today, so that I can tell if it is busy.
21. As a signed-in person, I want my visit history and visit count, so that my profile shows my
    journey.

**Profile and social**
22. As a visitor, I want a person's public profile with their reviews, collections, crawls, visits,
    badges and contributions, so that I can see what they care about.
23. As a signed-in person, I want to edit my profile, username and privacy setting, so that I control
    what I share.
24. As a signed-in person, I want a private profile to be invisible to people I have not approved, so
    that privacy is real.
25. As a signed-in person, I want to follow and unfollow people, and to accept or decline follow
    requests, so that my feed is mine.
26. As a signed-in person, I want a feed of check-ins from people I follow, so that I can find places
    through people I trust.
27. As a signed-in person, I want a wishlist, a favourites list and a visited list, so that I can track
    where I want to go and where I have been.
28. As a signed-in person, I want in-app notifications with an unread count and batch read, so that I
    can keep up without opening the app twice.
29. As a signed-in person, I want to see which authentication methods I have and add a password, so
    that I am never locked out.
30. As a signed-in person, I want to see and revoke my active sessions, so that a lost device does not
    stay signed in.
31. As a signed-in person, I want to confirm a sensitive action with a password or passkey, so that a
    stolen session cannot do damage.
32. As a signed-in person, I want to see my own badges, so that I know what I have earned.

**Community**
33. As a visitor, I want to browse public collections and crawls, so that I can find curated lists.
34. As a signed-in person, I want to create, edit, reorder and delete my own collections and crawls, so
    that I can organise cafes my way.
35. As a signed-in person, I want to add and remove cafes in a collection, and to like, save and report
    collections and crawls, so that good curation spreads.
36. As a visitor, I want to browse events by month, region and cafe, so that I can find something
    happening.
37. As a signed-in person, I want to submit a community event, so that an event at my cafe can be
    listed.

**Blog**
38. As a visitor, I want published posts, featured posts and a post by slug, so that I can read.
39. As a signed-in person, I want to submit a community blog post, so that I can contribute writing.
40. As a signed-in person, I want to report a post, so that moderation sees it.

**Discounts**
41. As a visitor, I want a cafe's public campaigns, so that I know what is on offer.
42. As a signed-in person, I want to claim a voucher from a campaign or by code, so that I can use an
    offer.
43. As a signed-in person, I want my vouchers, so that I can find the code when I am at the counter.

**AI and media**
44. As a signed-in person, I want to ask the AI assistant a question and get a streamed answer that
    survives my app being backgrounded, so that I do not lose an answer to a dropped connection.
45. As a signed-in person, I want to know how much of my chat allowance is left, so that the limit is
    not a surprise.
46. As a signed-in person, I want to rate an AI answer, so that bad answers get noticed.
47. As a signed-in person, I want to upload an image and have it validated before it is published, so
    that a hostile file never reaches the CDN.
48. As a signed-in person, I want a blog excerpt generated from my draft, so that writing is faster.

**Submissions and reports**
49. As a signed-in person, I want to submit a new cafe with photos and a menu, so that a missing place
    gets listed.
50. As a signed-in person, I want to report a cafe that has closed or does not exist, so that the
    catalogue stays honest.
51. As anyone, I want to send a contact message, so that I can reach the people who run it.

**Errors and limits**
52. As any client, I want an empty list to be an empty list and not an error, so that a new account
    renders correctly.
53. As any client, I want a not-found to be distinguishable from a forbidden, so that I do not show a
    login screen to someone who simply clicked a dead link.
54. As any client, I want a rate limit to tell me when to retry, so that I back off instead of hammering.
55. As any client, I want a private profile to be indistinguishable from a missing one, so that the API
    does not leak that an account exists.

## Constraints & Non-Negotiables

Everything in the platform spec's constraints applies. Additionally:

- **Privacy is derived from the session, never from a parameter.** A caller cannot ask "as this user".
  The System's `getFullProfileData`, `getProfileByUsername`, `getPublicProfileData` and `canViewProfile`
  all accept a caller-supplied viewer id; none of the API's equivalents do.
- **A private profile returns the same response as a missing one**, so the API does not confirm that an
  account exists.
- **Notifications are scoped to the session.** The System's `getUserNotifications(userId)` takes a user
  id and has no auth check; the API's equivalent takes no identifier at all.
- **Menu writes are trusted by role, not by surface** (ADR 0003). A community menu scan becomes one
  batch of suggestions; an owner or admin writes directly. The same rule holds in the API.
- **A Visit requires a Visit token.** A check-in cannot be recorded by someone who merely knows a cafe
  id.
- **Every mutating request accepts an idempotency key**, so a retry on mobile data does not create a
  duplicate review, visit, voucher claim or upload.

## Boundaries

**In scope** — every endpoint a visitor or a signed-in person can reach, including the `me/` group, the
public profile surface, discovery, search, reviews, menus, visits, community, blog, discounts, AI,
media, submissions and reports.

**Out of scope** — owner-only operations on a cafe (menu writes, review responses, inventory, campaign
management, voucher redemption, verification requests), admin queues and privileged operations, and the
iOS-only capabilities (synchronisation, widgets, push, packs, account deletion). Those are the other two
companion specs. Also out of scope: the System's internal pickers that exist only to populate an admin
form, and the 46 dead exports.

## Implementation Decisions

Route groups and conventions are fixed by the platform spec. The tables below are the endpoint map.
`Auth` is the requirement: `public`, `session`, or `session + <rule>`. `Source` is the System function
whose behaviour the endpoint must match; `—` means the capability does not exist in the System today.

### `cafes`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/cafes` | public | `getAllCafes` | Cursor pagination; closed `sort` enum; the System's filters preserved |
| `GET /v1/cafes/count` | public | `getPublishedCafeCount` | |
| `GET /v1/cafes/bulk` | public | `getCafesByIds`, `getCafesBySlugs` | By id or slug list, at most 100 identifiers per request |
| `GET /v1/cafes/:slug` | public | `getCafeBySlug` | `include` parameter so a screen is one round trip; carries payment methods and amenity flags for the Surprise Me card |
| `GET /v1/cafes/locations/:province/:city` | public | — | City landing-page listing: the city and its province must both match; hidden-gem cafes included |
| `GET /v1/cafes/:slug/menu` | public | `getCafeMenuItems` | Items carry `isShowcased`, `isSignature`, `isAvailable`, `isFood`, `isHot`, `isCold`, `sortOrder`, `size_options` (label + total price per size) and `allergens` (Big 9 tokens from `utils/allergens.ts`), so a client can reproduce the cafe preview order, the Surprise Me roll (`utils/weather-picks.ts`) and the New to Coffee picks (`utils/new-to-coffee.ts`) |
| `GET /v1/cafes/:slug/reviews` | public | `getReviewsByCafeIdPaginated` | Cursor pagination |
| `GET /v1/cafes/:slug/story` | public | — | The System reads the story only through admin and owner paths; the API exposes it publicly |
| `GET /v1/cafes/:slug/contributions` | public | `getCafeContributions` | |
| `GET /v1/cafes/:slug/visits` | public | `getTodayVisitors`, `getCafeVisitStats` | Today's visitors and totals |
| `GET /v1/cafes/:slug/collections` | session | `getCollectionsWithCafeStatus` | Which of the caller's collections contain this cafe |
| `POST /v1/cafes/:slug/reports` | session | `submitCafeReport` | Rate limited; the System's auto-hide threshold is preserved |

Analytics for a cafe is owner-gated and is specified in the owner spec, on the canonical path.

### `reviews`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/cafes/:slug/reviews` | session | `createReview` | Idempotency key; badge and passport side effects preserved |
| `GET /v1/cafes/:slug/reviews/mine` | session | `getUserReviewForCafe` | Dead in the System, needed by any client |
| `PATCH /v1/reviews/:id` | session + author | `updateReview` | |
| `DELETE /v1/reviews/:id` | session + author | `deleteReview` | |
| `POST /v1/reviews/:id/like` | session | `toggleReviewLike` | Toggle, so it is a single endpoint |
| `POST /v1/reviews/:id/report` | session | `reportReview` | Auto-flag threshold preserved |
| `GET /v1/reviews/recent` | public | `getRecentReviews` | |

### `menu`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/menu/suggestions` | session | `submitMenuItemSuggestion` | The target item must belong to the named cafe — the System does not check this |
| `GET /v1/menu/suggestions/cafe/:slug` | session | `getMenuItemSuggestionsForCafe` | |
| `GET /v1/menu/suggestions/pending/count` | session | `getPendingMenuItemSuggestionsCount` | |
| `POST /v1/menu/scans` | session | `scanMenuImage` | Starts an OCR job from an uploaded object, not a base64 body |
| `GET /v1/menu/scans/:id` | session | — | Job status and extracted items |
| `POST /v1/menu/scans/:id/accept` | session | `saveOcrMenuItems` | Role decides direct write versus queued batch (ADR 0003) |
| `GET /v1/menu/comparison` | public | `searchMenuItemsAction` | Cross-cafe price search |

### `visits`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/visits/presence/sessions` | session | — | Submits a presence verdict with evidence; returns a Visit token |
| `POST /v1/visits/presence/samples` | session | — | Fallback raw-sample ingest when the client cannot judge locally |
| `POST /v1/visits` | session + Visit token | `recordVisit` | Idempotency key; the token is single-use and bound |
| `PATCH /v1/visits/:id` | session + author | `updateCheckIn` | Companions |
| `GET /v1/visits/today/:slug` | session | `getTodayCheckIn` | |

### `users`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/users/:username` | public | `getProfileByUsername` | Viewer derived from the session, never a parameter |
| `GET /v1/users/:username/reviews` | public | `getUserReviews` | |
| `GET /v1/users/:username/collections` | public | `getUserCollections` | |
| `GET /v1/users/:username/crawls` | public | `getUserCafeCrawls` | |
| `GET /v1/users/:username/visits` | public | `getUserVisitHistory` | |
| `GET /v1/users/:username/badges` | public | `getProfileWithBadges` | |
| `GET /v1/users/:username/contributions` | public | `getUserContributions` | |
| `GET /v1/users/:username/followers` | public | `getFollowers` | Cursor pagination |
| `GET /v1/users/:username/following` | public | `getFollowing` | Cursor pagination |
| `GET /v1/users/:username/follow-counts` | public | `getFollowCounts` | |
| `GET /v1/users/:username/follow-relationship` | session | `getFollowRelationship` | |
| `POST /v1/users/:username/follow` | session | `followUser` | May create a request rather than a follow |
| `DELETE /v1/users/:username/follow` | session | `unfollowUser` | |

### `me`

The `me/` group is split across the three surface specs by audience: this table covers the signed-in
person's own data, the owner spec covers ownership and claims, and the iOS spec covers devices. Each
endpoint has exactly one home.

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/me` | session | `getFullProfileData` | Includes the private `dietary_allergens` preferences |
| `PATCH /v1/me` | session | `updateProfile` | Accepts `dietary_allergens` (Big 9 tokens); never exported on a public profile |
| `GET /v1/me/privacy` | session | `getPrivacySettings` | Dead in the System, needed by any client |
| `PATCH /v1/me/privacy` | session | `updatePrivacySettings` | |
| `GET /v1/me/username-available` | public | `checkUsernameAvailability` | Rate limited, to stop enumeration |
| `GET /v1/me/auth-methods` | session | `getLinkedAccounts`, `hasPassword`, `userHasPasskey`, `getUserAuthMethods` | TOTP is reported as unavailable until the plugin exists |
| `POST /v1/me/password` | session | `setPassword` | |
| `GET /v1/me/sessions` | session | Better Auth | |
| `DELETE /v1/me/sessions/:id` | session | Better Auth | |
| `GET /v1/me/api-keys` | session + staff | `listApiKeys` | The System restricts this to admin and moderator |
| `POST /v1/me/api-keys` | session + staff | `createApiKey` | Maximum three per person |
| `DELETE /v1/me/api-keys/:id` | session + staff | `deleteApiKey` | |
| `GET /v1/me/confirmations/status` | session | `getUserConfirmationStatus` | |
| `POST /v1/me/confirmations` | session | `verifyActionConfirmation` | Issues a single-use confirmation bound to one named action |
| `GET /v1/me/wishlist` · `POST /v1/me/wishlist/:cafeId` | session | `toggleWishlist` | |
| `GET /v1/me/favourites` · `POST /v1/me/favourites/:cafeId` | session | `toggleFavorite` | |
| `GET /v1/me/visited` · `POST /v1/me/visited/:cafeId` | session | `toggleVisited` | |
| `GET /v1/me/visits` | session | `getUserVisitHistory` | |
| `GET /v1/me/visits/count` | session | `getVisitCount` | |
| `GET /v1/me/notifications` | session | `getUserNotifications` | Scoped to the session; the System takes a user id and has no auth check |
| `POST /v1/me/notifications/:id/read` | session | `markNotificationRead` | |
| `POST /v1/me/notifications/read-all` | session | `markAllNotificationsRead` | |
| `GET /v1/me/notifications/unread-count` | session | `getUnreadCount` | |
| `GET /v1/me/follow-requests` | session | `getPendingFollowRequests` | |
| `GET /v1/me/follow-requests/count` | session | `getPendingFollowRequestCount` | |
| `POST /v1/me/follow-requests/:id/accept` | session | `acceptFollowRequest` | |
| `POST /v1/me/follow-requests/:id/decline` | session | `declineFollowRequest` | |
| `GET /v1/me/feed` | session | `getFollowedUsersCheckIns`, `getLandingFeedGroupedByCafe` | |
| `GET /v1/me/submissions` | session | `getUserPendingSubmissions` | |
| `GET /v1/me/suggestions` | session | `getUserSuggestions` | |
| `GET /v1/me/claims` · `GET /v1/me/claims/cafe/:slug` | session | `getUserClaims`, `getUserClaimForCafe` | |
| `GET /v1/me/verifications/:slug` | session | `getVerificationStatus` | |
| `GET /v1/me/mall-verifications/:slug` | session | `getMallVerificationByCafeId` | |
| `GET /v1/me/badges` | session | `checkMyBadges` | |
| `GET /v1/me/region` | session | `getUserPreferredRegion` | |
| `GET /v1/me/vouchers` | session | `getUserVouchers` | |
| `GET /v1/me/blog-posts` | session | `getUserBlogPosts` | |

### `explore`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/explore/nearby` | public | `getNearbyCafes` | Bounding-box prefilter then distance |
| `GET /v1/explore/map` | public | `getCafesInBounds` | Dead in the System, required by any map |
| `GET /v1/explore/featured/daily` | public | `getDailyFeatured` | |
| `GET /v1/explore/featured/location` | public | `getLocationFeatured` | |
| `GET /v1/explore/leaderboards/cafes` | public | `getCafeMonthlyLeaderboard` | Manila-anchored months (ADR 0001) |
| `GET /v1/explore/hidden-gems/:slug` | public | `getHiddenGemStats` | |
| `GET /v1/explore/weather` | public | `getCurrentWeather` | Current conditions at lat/lng — the weather feed the Surprise Me roll weights its pick against |
| `GET /v1/explore/locations` | public | — | The Philippine region, province and city tree |
| `GET /v1/explore/locations/reverse` | public | `reverseGeocodeAndMatch` | Rate limited; third-party geocoder |
| `GET /v1/explore/locations/from-ip` | public | `getLocationFromIP` | Reads `CF-Connecting-IP`; never used as a presence signal |
| `POST /v1/explore/locations/parse-maps-url` | public | `extractCoordsFromGoogleMapsUrl` | |

### `search`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/search` | public | `globalSearch` | Unified, with the `@` and `#` prefixes preserved |
| `GET /v1/search/cafes` | public | `searchCafesSimple`, `searchCafesForBlog` | The System's context-specific pickers fold into one endpoint |
| `GET /v1/search/users` | session | `searchUsers` | |
| `GET /v1/search/menu-items` | public | `searchMenuItemsAction` | |
| `GET /v1/search/community` | public | `searchCommunityContent` | |

### `community`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/community/collections` | public | `getPublicCollections` | Cursor pagination, sort, search |
| `POST /v1/community/collections` | session | `createCollection` | |
| `GET /v1/community/collections/:slug` | public | `getCollectionBySlug` | |
| `PATCH /v1/community/collections/:id` | session + owner | `updateCollection` | |
| `DELETE /v1/community/collections/:id` | session + owner | `deleteCollection` | |
| `GET /v1/community/collections/:id/edit` | session + owner | `getCollectionForEdit` | |
| `POST /v1/community/collections/:id/cafes` | session + owner | `addCafeToCollection` | |
| `DELETE /v1/community/collections/:id/cafes/:cafeId` | session + owner | `removeCafeFromCollection` | |
| `POST /v1/community/collections/:id/like` | session | `toggleLikeCollection` | |
| `POST /v1/community/collections/:id/save` | session | `toggleSaveCollection` | |
| `GET /v1/me/collections` · `GET /v1/me/collections/saved` | session | `getUserCollections`, `getSavedCollections` | |
| `GET /v1/community/crawls` | public | `getPublicCafeCrawls` | |
| `POST /v1/community/crawls` | session | `createCafeCrawl` | |
| `GET /v1/community/crawls/:id` · `GET /v1/community/crawls/slug/:slug` | public | `getCafeCrawlById`, `getCafeCrawlBySlug` | |
| `PATCH /v1/community/crawls/:id` | session + owner | `updateCafeCrawl` | |
| `PUT /v1/community/crawls/:id/order` | session + owner | `reorderCafeCrawl` | |
| `DELETE /v1/community/crawls/:id` | session + owner | `deleteCafeCrawl` | |
| `POST /v1/community/crawls/:id/like` · `/save` · `/report` | session | `toggleLikeCafeCrawl`, `toggleSaveCafeCrawl`, `reportCafeCrawl` | |
| `GET /v1/me/crawls` · `GET /v1/me/crawls/saved` | session | `getUserCafeCrawls`, `getSavedCafeCrawls` | |
| `GET /v1/community/events` | public | `getEvents` | Filter by month, region, cafe, national |
| `GET /v1/community/events/:id` | public | `getEvent` | |
| `GET /v1/community/events/upcoming` | public | `getUpcomingEvents` | |
| `GET /v1/community/events/month` | public | `getEventsForMonth` | Manila-anchored |
| `POST /v1/community/events/submissions` | session | `submitCommunityEvent` | Auto-publishes for staff, queues otherwise |

### `blog`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/blog/posts` | public | `getPublishedBlogPosts` | Cursor pagination |
| `GET /v1/blog/posts/featured` | public | `getFeaturedPosts` | |
| `GET /v1/blog/posts/:slug` | public | `getBlogPostBySlug` | |
| `POST /v1/blog/posts/:id/view` | public | `incrementViewCount` | Rate limited; anonymous by design |
| `POST /v1/blog/posts/community` | session | `createCommunityBlogPost` | Queued for moderation |
| `POST /v1/blog/posts/:id/reports` | session | `reportBlogPost` | |

### `discounts`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `GET /v1/discounts/campaigns` | public | `getPublicCampaignsForCafe` | Filter by cafe |
| `GET /v1/discounts/campaigns/:id` | public | `getCampaignById` | Public fields only |
| `POST /v1/discounts/campaigns/:id/claim` | session | `claimVoucherFromCampaign` | Idempotency key |
| `POST /v1/discounts/vouchers/claim` | session | `claimVoucher` | By code; idempotency key |

### `ai`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/ai/chat/messages` | session or device | — | Returns a message id and a stream URL; generation runs detached |
| `GET /v1/ai/chat/stream/:id` | session or device | `runChatStream` | SSE view over a durable log, resumable by `Last-Event-ID` |
| `GET /v1/ai/chat/conversations` | session | `chat-history` | |
| `GET /v1/ai/chat/messages` | session | `chat-history` | Catch-up after the app is backgrounded |
| `POST /v1/ai/chat/feedback` | session | `submitChatFeedback` | |
| `GET /v1/ai/chat/usage` | session or device | — | Limit, used, remaining, reset |
| `POST /v1/ai/ocr/jobs` | session | — | Starts a job from an uploaded object |
| `GET /v1/ai/ocr/jobs/:id` | session | — | Job status and extracted items |
| `POST /v1/ai/excerpt` | session | `generateExcerptAction` | The System leaves this unauthenticated; the API requires a session |
| `GET /v1/ai/models` | session | `listModelsAction` | |

### `media`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/media/uploads` | session | — | Returns a presigned URL and an upload id |
| `POST /v1/media/uploads/:id/complete` | session | — | Re-validates size, type and magic bytes server-side |
| `DELETE /v1/media/uploads/:id` | session + owner | — | |
| `POST /v1/media/uploads/direct` | session | `/api/storage/upload` | Multipart, for small files only |

### Submissions, reports and contact

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/submissions/cafes` | session | `submitCafe` | Duplicate detection by name and proximity preserved; menu items may be staged |
| `POST /v1/contact` | public | `sendContactEmail` | Rate limited; the System leaves this unauthenticated and unlimited |

### `inbound`

| Endpoint | Auth | Source | Notes |
|---|---|---|---|
| `POST /v1/inbound/webhooks/kofi` | verification token | `/api/webhooks/kofi` | Timing-safe comparison; replay protection |
| `GET /v1/inbound/cron/daily` | shared secret | `/api/cron/daily` | **The System keeps this during the transition**; the API takes over at System retirement |

## Design

None — this work changes no appearance.

## Testing Decisions

The five seams from the platform spec apply unchanged. For this surface specifically:

- **Every endpoint's unauthenticated and wrong-role response is asserted** — the auth guard boundary is
  the seam that catches an endpoint shipped unprotected by omission.
- **Privacy is tested by attempting to read a private profile as a stranger and as an approved follower**,
  and by asserting that the stranger's response is byte-identical to a missing profile's.
- **The differential harness covers the read endpoints first**, because a read that returns different
  data than the System is the most likely silent divergence.
- **The Visit token is tested for single use, expiry and cross-cafe binding.**

A good test asserts public behaviour against independently-derived expected values. Nothing internal is
mocked; the suite runs against a real database.

**E2E: NOT APPLICABLE.** No browser surface.

## Migration & Rollback

No schema change is specific to this surface. The `profiles` collapse and the dependency remediation in
the platform spec apply, because every endpoint here reads the identity tables.

Compatibility: the System continues to serve the website throughout. Nothing in this surface changes the
System's behaviour.

## Docs & Communication

- The OpenAPI document is the contract; every endpoint here appears in it with its schemas.
- The published error-code list includes the codes this surface emits.
- `docs/api-inventory.md` is superseded by the verified inventory at
  `docs/superpowers/research/2026-12-10-server-action-inventory.md` and should be removed or marked
  stale, because it undercounts the surface by half and describes behaviour that has since changed.

## Domain Model

The glossary's **Cafe**, **Menu**, **Menu item**, **Menu photo**, **Menu scan**, **Menu scan batch**,
**Menu suggestion**, **Visit**, **Visit token**, **Presence**, **Visit count**, **Cafes visited**,
**Score**, **Snapshot**, **Leaderboard month**, **Review**, **Collection**, **Crawl**, **Event**,
**Badge**, **Campaign**, **Voucher** and **Test cafe** are the vocabulary these endpoints use. Two rules
bind the naming: "check-in" is not a synonym for **Visit**, and "submission" is reserved for a whole
**Cafe**.

## Open Questions

| Item | Owner | Resolve when |
|---|---|---|
| The System's `docs/api-inventory.md` is stale and undercounts the surface by half | Platform | With this work |
| Menu-scan batch review UI does not exist in the System — the API queues batches but the System has no surface to review them | Product | Before the API is used by a client |
| The System's `getCafesInBounds` and several other capabilities are dead exports that the API must expose | Platform | With this work — they are endpoints, not dead code |
