# Merge the two Mimoosa cafe records — row plan

**Migration:** `drizzle/migrations/0052_merge_mimoosa_cafes.sql`
**Ticket:** `docs/tickets/seo-search-console-fixes/07-merge-mimoosa.md`
**Approval gate:** ticket 09 (human approval before the migration reaches `prod`)
**Status:** migration verified on a scratch database; production row counts are
unknown until the operator runs the read-only query below.

## Outcome

- **Survivor (keeps its slug):** `mimosa-cat-cafe-surigao-city-surigao-del-norte`
  - name: `Mimoosa Cats Café`
  - address: `2nd floor, Laugo Animal Hospital, 86 Borromeo St, Brgy. Taft, Surigao City, 8400 Surigao del Norte`
  - coordinates: `9.789185, 125.496947` (`lat`, `lng`)
  - email: `mimoosacatscafe@gmail.com` (taken from the duplicate)
  - opening hours: `10:00`–`18:30` every day (`mon`–`sun`)
- **Duplicate (unpublished, not deleted):** `mimoosa-cat-cafe-surigao-city-surigao-del-norte`
  - `is_published = false`; its slug, photos, menu, story and other details stay on the hidden row
  - its public `/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte` and
    `/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte/menu` paths return `301`
    to the corresponding survivor paths in `next.config.ts`
- **No row is destroyed.** The migration contains no `DELETE`, `DROP` or
  `TRUNCATE`. Associations move with `UPDATE`; conflicts keep the duplicate's
  row on the unpublished duplicate rather than removing it.
- **Absent-slug guard.** If either slug is missing, the whole `DO` block returns
  without changing anything. Every statement is also guarded by the duplicate's
  id, so running the migration again changes no association twice.

## Row plan

### Cafe records themselves

| Reference | Duplicate rows in prod | Action |
|---|---:|---|
| `cafes` (survivor row, by slug) | n/a | Update name, `address_display`, `lat`, `lng`, `email`, `operating_hours`; slug unchanged |
| `cafes` (duplicate row, by slug) | 1 if present; stated unknown (not queried) | Set `is_published = false`; keep row, slug, photos (`thumbnail`, `gallery`), description, address and other details |
| `cafe_rating_stats` | unknown | Survivor: recomputed from all `published` reviews after the move (average, total, 1–5 distribution) and upserted. Duplicate: its row is kept and reset to `average_rating = null`, `total_reviews = 0`, zeroed distribution |

### Tables with a foreign key to `cafes`

| Table.column | Duplicate rows in prod | Action |
|---|---:|---|
| `ai_ocr_jobs.cafe_id` (+ `cafe_slug`) | unknown | Move `cafe_id` to survivor and rewrite `cafe_slug` from the duplicate slug to the survivor slug |
| `blog_posts.cafe_id` | unknown | Move to survivor |
| `cafe_claims.cafe_id` | unknown | Move to survivor |
| `cafe_crawl_items.cafe_id` | unknown | Move to survivor (crawl rows stay in their crawl) |
| `cafe_edit_suggestions.cafe_id` | unknown | Move to survivor |
| `cafe_menu_items.cafe_id` | unknown | **Stay** on the hidden duplicate (menu is part of the duplicate's details) |
| `cafe_page_views.cafe_id` | unknown | Move to survivor |
| `cafe_reports.cafe_id` | unknown | Move to survivor where the same user has not already reported the survivor; where `(cafe_id, user_id)` would conflict, the duplicate's report row stays on the hidden duplicate |
| `cafe_stories.cafe_id` | unknown | **Stay** on the hidden duplicate (detail) |
| `cafe_visits.cafe_id` | unknown | Move to survivor where the same person does not already have a survivor visit on the same Manila day; where the unique `(user_id, cafe_id, Manila day)` index would conflict, the survivor's visit is kept and the duplicate's visit row stays on the hidden duplicate |
| `contribution_logs.cafe_id` | unknown | Move to survivor |
| `discount_campaigns.cafe_id` | unknown | Move to survivor (vouchers and their redemption logs follow) |
| `discount_vouchers.redeemed_by_cafe_id` | unknown | Move to survivor |
| `events.cafe_id` | unknown | Move to survivor |
| `featured_schedules.cafe_id` | unknown | Move to survivor |
| `inventory_items.cafe_id` | unknown | Move to survivor (restock history follows its item) |
| `mall_cafe_verifications.cafe_id` | unknown | Move to survivor |
| `mall_cafe_verifications.linked_branch_id` | unknown | Move to survivor |
| `menu_item_suggestions.cafe_id` | unknown | **Stay** on the hidden duplicate: suggestions target the duplicate's menu items, which also stay |
| `monthly_leaderboard_snapshots.cafe_id` | unknown | Move to survivor where no survivor snapshot exists for the same `(type, year_month, region, user_id)`; where the unique key would conflict, the duplicate's snapshot row stays on the hidden duplicate |
| `owner_verification_requests.cafe_id` | unknown | Move to survivor |
| `presence_sessions.cafe_id` | unknown | Move to survivor |
| `reviews.cafe_id` | unknown | Move all rows to survivor (published and non-published); survivor rating statistics are then recomputed from published reviews |
| `visit_tokens.cafe_id` | unknown | Move to survivor |
| `voucher_redemption_logs.cafe_id` | unknown | Move to survivor |

Child rows that reference these tables rather than `cafes` directly move with
their parent row: `inventory_restock_history` (via `inventory_items`),
`review_interactions` and `owner_review_responses` (via `reviews`),
`discount_vouchers` (via `discount_campaigns`), and crawl likes/saves/reports
(via `cafe_crawls`). They need no separate update.

### Non-foreign-key references

| Reference | Duplicate rows in prod | Action |
|---|---:|---|
| `blog_posts.tagged_cafe_ids` (`uuid[]`) | unknown | Replace the duplicate id with the survivor id and deduplicate the array |
| `collections.items` (`jsonb`, entries `{cafeId, note?}`) | unknown | Replace the duplicate `cafeId` with the survivor and deduplicate by `cafeId` within each collection; where both records were present the existing survivor entry's note is kept; `item_count` is updated to the resulting length |
| `user.passport` (`jsonb`: `favorite_ids`, `wishlist_ids`, `visited_ids`, `visits[].cafe_id`) | unknown | Replace the duplicate id with the survivor id in each array, deduplicate the id arrays, rewrite `visits[].cafe_id`, and keep every other passport key untouched |
| `ai_ocr_jobs.cafe_slug` | unknown | Rewrite the duplicate slug to the survivor slug (covered above) |
| `system_logs` (`entity_type = 'cafe'`, `entity_id`, `before_value`, `after_value`) | unknown | **No change**: historical audit records keep the id they audited |
| `notifications.data` (`jsonb` containing cafe ids/slugs) | unknown | **No change**: historical notification payloads are not rewritten |
| `favorite_idempotency_keys.operation` (`set_favourite:<cafeId>`) and `review_idempotency_keys.operation` (`create_review:<cafeSlug>`) | unknown | **No change**: historical idempotency records, not associations |
| `review_idempotency_keys`, `visit_idempotency_keys`, `discount_claim_idempotency_keys`, `media_upload_idempotency_keys`, `cafe_submission_idempotency_keys` `response_body` (`jsonb` may echo a cafe id/slug) | unknown | **No change**: stored responses replay only their original retry key |
| `widget_snapshots.payload` (`jsonb` may echo cafe ids for a person's widget) | unknown | **No change**: materialised per-person payloads are rebuilt by the daily widget job; they are not cafe associations |

### Unique conflicts

No row is deleted to resolve a conflict:

- **Same person, same day (visits):** the survivor's existing `cafe_visits` row
  is kept; the duplicate's conflicting visit row stays on the hidden duplicate.
  Non-conflicting duplicate visits move.
- **Same collection:** the JSON array is rewritten to one entry per `cafeId`;
  the collection row itself is kept.
- **Same person, same cafe (reports):** the duplicate's conflicting report row
  stays on the hidden duplicate.
- **Same leaderboard snapshot key:** the duplicate's conflicting snapshot row
  stays on the hidden duplicate.

## Production read-only count check (run before approval)

Production is never queried from the development environment. The operator runs
this read-only query against `groundsph` (or its rehearsal copy) and records the
counts in this table before approving the merge. Every statement is a `SELECT`.

```sql
WITH target AS (
    SELECT id FROM public.cafes
     WHERE slug = 'mimoosa-cat-cafe-surigao-city-surigao-del-norte'
)
SELECT 'ai_ocr_jobs.cafe_id' AS location, count(*)::text AS rows FROM public.ai_ocr_jobs, target WHERE cafe_id = target.id
UNION ALL SELECT 'blog_posts.cafe_id', count(*)::text FROM public.blog_posts, target WHERE cafe_id = target.id
UNION ALL SELECT 'blog_posts.tagged_cafe_ids', count(*)::text FROM public.blog_posts, target WHERE tagged_cafe_ids @> ARRAY[target.id]
UNION ALL SELECT 'cafe_claims.cafe_id', count(*)::text FROM public.cafe_claims, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_crawl_items.cafe_id', count(*)::text FROM public.cafe_crawl_items, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_edit_suggestions.cafe_id', count(*)::text FROM public.cafe_edit_suggestions, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_menu_items.cafe_id', count(*)::text FROM public.cafe_menu_items, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_page_views.cafe_id', count(*)::text FROM public.cafe_page_views, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_rating_stats.cafe_id', count(*)::text FROM public.cafe_rating_stats, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_reports.cafe_id', count(*)::text FROM public.cafe_reports, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_stories.cafe_id', count(*)::text FROM public.cafe_stories, target WHERE cafe_id = target.id
UNION ALL SELECT 'cafe_visits.cafe_id', count(*)::text FROM public.cafe_visits, target WHERE cafe_id = target.id
UNION ALL SELECT 'collections.items', count(*)::text FROM public.collections, target WHERE items @> jsonb_build_array(jsonb_build_object('cafeId', target.id::text))
UNION ALL SELECT 'contribution_logs.cafe_id', count(*)::text FROM public.contribution_logs, target WHERE cafe_id = target.id
UNION ALL SELECT 'discount_campaigns.cafe_id', count(*)::text FROM public.discount_campaigns, target WHERE cafe_id = target.id
UNION ALL SELECT 'discount_vouchers.redeemed_by_cafe_id', count(*)::text FROM public.discount_vouchers, target WHERE redeemed_by_cafe_id = target.id
UNION ALL SELECT 'events.cafe_id', count(*)::text FROM public.events, target WHERE cafe_id = target.id
UNION ALL SELECT 'featured_schedules.cafe_id', count(*)::text FROM public.featured_schedules, target WHERE cafe_id = target.id
UNION ALL SELECT 'inventory_items.cafe_id', count(*)::text FROM public.inventory_items, target WHERE cafe_id = target.id
UNION ALL SELECT 'mall_cafe_verifications.cafe_id', count(*)::text FROM public.mall_cafe_verifications, target WHERE cafe_id = target.id
UNION ALL SELECT 'mall_cafe_verifications.linked_branch_id', count(*)::text FROM public.mall_cafe_verifications, target WHERE linked_branch_id = target.id
UNION ALL SELECT 'menu_item_suggestions.cafe_id', count(*)::text FROM public.menu_item_suggestions, target WHERE cafe_id = target.id
UNION ALL SELECT 'monthly_leaderboard_snapshots.cafe_id', count(*)::text FROM public.monthly_leaderboard_snapshots, target WHERE cafe_id = target.id
UNION ALL SELECT 'owner_verification_requests.cafe_id', count(*)::text FROM public.owner_verification_requests, target WHERE cafe_id = target.id
UNION ALL SELECT 'presence_sessions.cafe_id', count(*)::text FROM public.presence_sessions, target WHERE cafe_id = target.id
UNION ALL SELECT 'reviews.cafe_id', count(*)::text FROM public.reviews, target WHERE cafe_id = target.id
UNION ALL SELECT 'user.passport (favourites)', count(*)::text FROM public."user", target WHERE passport->'favorite_ids' ? target.id::text
UNION ALL SELECT 'user.passport (wishlist)', count(*)::text FROM public."user", target WHERE passport->'wishlist_ids' ? target.id::text
UNION ALL SELECT 'user.passport (visited_ids)', count(*)::text FROM public."user", target WHERE passport->'visited_ids' ? target.id::text
UNION ALL SELECT 'user.passport (visits)', count(*)::text FROM public."user", target WHERE passport->'visits' @> jsonb_build_array(jsonb_build_object('cafe_id', target.id::text))
UNION ALL SELECT 'visit_tokens.cafe_id', count(*)::text FROM public.visit_tokens, target WHERE cafe_id = target.id
UNION ALL SELECT 'voucher_redemption_logs.cafe_id', count(*)::text FROM public.voucher_redemption_logs, target WHERE cafe_id = target.id
UNION ALL SELECT 'favorite_idempotency_keys.operation', count(*)::text FROM public.favorite_idempotency_keys, target WHERE operation = 'set_favourite:' || target.id::text
UNION ALL SELECT 'review_idempotency_keys.operation', count(*)::text FROM public.review_idempotency_keys WHERE operation = 'create_review:mimoosa-cat-cafe-surigao-city-surigao-del-norte'
UNION ALL SELECT 'widget_snapshots.payload', count(*)::text FROM public.widget_snapshots, target WHERE payload::text LIKE '%' || target.id::text || '%'
ORDER BY location;
```

## Verification and rollback

- The row-level outcome is covered by
  `api/src/__tests__/mimoosa-merge-migration.test.ts` on a scratch database:
  every planned association moves, conflicts keep rows, the duplicate stays
  unpublished, survivor details and hours are exact, rating statistics are
  recomputed, missing slugs are a no-op, and a second run is safe.
- The redirects are covered by `app/__tests__/mimoosa-redirect.test.ts` and
  checked against a production build.
- Because the migration moves rows and creates none, the pre-merge state can be
  restored by reversing the recorded moves from the duplicate id to the
  survivor id (there is no row to recreate).
