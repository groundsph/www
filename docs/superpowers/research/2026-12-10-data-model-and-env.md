# GroundsPH — Data Model & Environment facts for the api.grounds.ph spec

Research performed read-only against `/Users/adrianbonpin/Documents/Code/personal/groundsph` (no
files modified), plus read-only `psql` sessions against the dev and prod databases. No DDL/DML was
executed anywhere; production access was aggregate-only (`count(*)`, `min/max`, sizes, catalog
reads). No credential, password or connection string appears in this document.

Server versions: **dev = PostgreSQL 17.12**, **prod = PostgreSQL 17.11** (Debian). Local `psql` is 18.

---

## 0. Headline numbers

| Fact | Value |
|---|---|
| Tables declared in `db/schema/*.ts` | **55** |
| Tables present in dev DB (`public`) | **55** (identical set) |
| Tables present in prod DB (`public`) | **57** = the same 55 + **2 backup tables** |
| PostgreSQL enums | **21** |
| Foreign keys (prod) | **90** |
| CHECK constraints (prod) | **0** |
| Primary keys (prod) | 56 (55 real tables + 1 backup table) |
| Indexes (prod, excl. backups) | 105 — identical name-for-name to dev |
| Sequences / identity columns | **none** in app tables (all UUIDs via `gen_random_uuid()`); the only identity column in the DB is `drizzle.__drizzle_migrations.id` |
| Row-level security | none enabled anywhere |
| Prod database size | **18 MB** |
| Biggest prod tables | `monthly_leaderboard_snapshots` (1,541 rows / 1.6 MB), `cafe_page_views` (4,688 / 688 kB), `cafes` (116 / 448 kB); plus the archival `monthly_leaderboard_snapshots_backup_20261119` (26,373 rows / 3.8 MB) |
| Dev DB contents | **effectively empty** — every table 0 rows except `verification` (3 rows) |
| `search_vector` maintenance | **none** — no trigger, no generated column, no index, and no writer in the codebase |

---

## 1. Complete table inventory

All tables live in schema `public`. Column naming is snake_case in the DB; the TS names in
`db/schema/*.ts` are camelCase. Unless stated otherwise every PK is `uuid PRIMARY KEY DEFAULT
gen_random_uuid()`, every timestamp is `timestamp with time zone`, and `created_at`/`updated_at`
default to `now()` **in the database** (no app-side default).

Legend for the "enums" column: enum type names are those created in `db/schema/enums.ts` and
`db/schema/inventory.ts`.

### 1.1 Auth / identity (Better Auth core — `db/schema/auth.ts`)

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `user` | The Better Auth user record; the root of identity | `uuid` (`gen_random_uuid()`) | `name`, `email` (unique), `email_verified`, `image`, `role` (plain **text**, not the `user_role` enum), `banned`, `ban_reason`, `ban_expires`, `is_anonymous`, `phone_number` (unique), `phone_number_verified`, `user_metadata` jsonb, `app_metadata` jsonb, `invited_at`, `last_sign_in_at` | — | — | `user_email_unique`, `user_phone_number_unique` |
| `session` | Server-side sessions (cookie holds `token.signature`) | `uuid` | `token` (unique), `expires_at`, `ip_address`, `user_agent`, `impersonated_by` | — | `user_id → user.id` (cascade) | `session_token_unique`, `session_userId_idx` |
| `account` | OAuth/provider accounts + password hash (bcrypt cost 10) | `uuid` | `account_id`, `provider_id`, `access_token`, `refresh_token`, `id_token`, `*_expires_at`, `scope`, `password` | — | `user_id → user.id` (cascade) | `account_userId_idx` |
| `verification` | Email/OTP verification tokens | `uuid` | `identifier`, `value`, `expires_at` | — | — | `verification_identifier_idx` |
| `passkey` | WebAuthn credentials | `uuid` | `public_key`, `credential_id`, `counter`, `device_type`, `backed_up`, `transports`, `aaguid` | — | `user_id → user.id` (cascade) | `passkey_userId_idx` |
| `apikey` | Better Auth `apiKey()` plugin — **created but never read by app code** | `uuid` | `key`, `start`, `prefix`, `refill_*`, `rate_limit_*`, `request_count`, `remaining`, `permissions`, `metadata` | — | `user_id → user.id` (cascade) | `apikey_key_idx`, `apikey_userId_idx` |

### 1.2 Profiles & social (`db/schema/tables.ts`)

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `profiles` | Public-facing user profile, 1:1 with `user`; **created by a DB trigger, never by app code** | `uuid` (no default — copied from `user.id`) | `username` (unique), `display_name`, `avatar_url`, `bio`, `is_supporter`, `support_since`, `supporter_expires_at`, `total_contribution` (real), `profile_completed`, `is_private`, `passport` jsonb, `stats` jsonb, `moderator_regions` text[] | `user_role` (`role`, default `'user'`) | none declared (implicit 1:1 to `user.id`) | `profiles_username_unique` |
| `avatar_deletion_queue` | Queue of orphaned avatar URLs to delete from R2 (filled by a prod trigger) | `uuid` | `user_id`, `avatar_url` | — | none declared | — |
| `user_follows` | Follow graph | `uuid` | `follower_id`, `following_id` | — | both → `profiles.id` (cascade) | `user_follows_follower_following_unique` |
| `follow_requests` | Pending follow requests for private profiles | `uuid` | `requester_id`, `target_id`, `status` (**text**, default `'pending'`: pending/accepted/declined) | — | both → `profiles.id` (cascade) | `follow_requests_requester_target_unique`, `follow_requests_target_status_idx` |

### 1.3 Badges

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `badge_definitions` | Catalogue of awardable badges | `uuid` | `name`, `description`, `image_url`, `metadata` jsonb | `badge_category`, `badge_rarity` | — | — |
| `user_badges` | Awarded badges | `uuid` | `awarded_at`, `evidence_url` | — | `user_id → profiles.id` (cascade), `badge_id → badge_definitions.id` (cascade) | `user_badges_user_id_badge_id_unique` |

### 1.4 Cafes

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `cafes` | The core entity: one row per coffee shop | `uuid` | 63 columns. Identity/geo: `name`, `slug` (unique), `description`, `thumbnail` (nullable since 0019), `gallery` text[], `address_display`, `area`, `city_municipality`, `province`, `region`, `lat`/`lng` (**real**, not numeric — ~1 m precision, nullable), `price_level`, `coffee_style`, `roaster`, `brew_methods`/`specialty`/`milk_options`/`tags` text[], `operating_hours` jsonb, `socials` jsonb, `phone`, `email`, `website_url`, `payment_methods` (**text, canonical vocabulary in `utils/payment-methods.ts`**), 15 boolean amenity flags (`has_wifi`, `has_smoking`, `has_aircon`, `has_bidet`, `is_pet_friendly`, `is_work_friendly`, `serves_food`, …), moderation/visibility `is_active`, `is_published`, `is_verified`, `is_claimed`, `is_chain`, `is_test` (NOT NULL, default false — excluded from public reads by app code, *not* by the DB), `is_hidden_gem`, `hidden_gem_since`, `hidden_gem_last_evaluated_period` (text `"YYYY-MM"`), `hidden_gem_graduated_at`, `is_mall_cafe`, `mall_verification_status`, `finding_hint`, `badge_stamp_url`, `straw_type`/`straw_type_other`, `owner_ids` uuid[] (**ownership is an array on the row, not a join table** — see prod function `is_cafe_owner`), `contributor_id`, `featured_until`, `search_vector` tsvector (**dead column — see §5.1**) | `price_level` (NOT NULL), `coffee_style`, `mall_verification_status` (default `'pending'`) | `contributor_id → profiles.id` (set null) | `cafes_slug_unique` + `cafes_slug_idx` (duplicate unique indexes on `slug`), `cafes_pkey` |
| `cafe_rating_stats` | Denormalised rating aggregate, 1:1 with cafe, **maintained by a prod DB trigger** | `cafe_id` (PK, not a separate id) | `average_rating` real, `total_reviews` int, `rating_distribution` jsonb (`{"5":n,…,"1":n}`), `last_updated` | — | `cafe_id → cafes.id` (cascade) | PK only |
| `cafe_menu_items` | Menu of a cafe | `uuid` | `name`, `description`, `category` (text, not enum), `price` real, `image_url`, `is_available`, `is_signature`, `is_food`, `is_hot`, `is_cold`, `calories`, `is_vegan`, `is_vegetarian`, `size_options` jsonb `[{label,price}]`, `last_updated_by`, `community_submitted`, `sort_order` | — | `cafe_id → cafes.id` (cascade), `last_updated_by → profiles.id` (no action) | — (but a prod trigger rewrites `updated_at`) |
| `cafe_stories` | Free-text "our story" per cafe | `uuid` | `content` | — | `cafe_id → cafes.id` (cascade) | — |
| `cafe_page_views` | Raw page-view events (analytics + hidden-gem input) | `uuid` | `visitor_id` (client fingerprint hash), `viewed_at`, `referrer`, `device_type`, `country` | — | `cafe_id → cafes.id` (cascade) | **no indexes beyond the PK** (the biggest hot table) |
| `cafe_visits` | Check-ins ("a Visit is a day out, not a tap") | `uuid` | `visited_at` (NOT NULL), `companions` uuid[] (max 5, app-enforced) | — | `user_id → profiles.id` (cascade), `cafe_id → cafes.id` (cascade) | **`cafe_visits_one_per_manila_day_idx`** — unique on `(user_id, cafe_id, ((visited_at AT TIME ZONE 'Asia/Manila')::date))`. Note `cafe_visits_user_id_idx` / `cafe_visits_cafe_id_idx` exist in migration `0004` but **do not exist in either database** (see §5.2) |
| `cafe_claims` | Ownership claims with proof | `uuid` | `proof_text`, `proof_document_url`, `proof_document_urls` jsonb, `status` (**text**, default `'pending'`), `admin_notes`, `reviewed_by`, `reviewed_at` | — | `cafe_id → cafes.id` (cascade), `user_id → profiles.id` (cascade), `reviewed_by → profiles.id` | — |
| `cafe_edit_suggestions` | Community-proposed cafe edits | `uuid` | `suggested_changes` jsonb (NOT NULL), `suggested_images` jsonb, `status` text default `'pending'`, `admin_notes`, `reviewed_by/at` | — | `cafe_id → cafes.id` (cascade), `user_id → profiles.id` (cascade), `reviewed_by → profiles.id` | — |

### 1.5 Reviews

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `reviews` | A cafe review | `uuid` | `rating` integer (**1–5 enforced only in app code — no CHECK**), `comment` (NOT NULL), `images` text[], `status`, `is_edited`, `is_verified_visit`, `is_pinned_by_owner`, `pinned_at`, `likes_count` (**denormalised counter, app-maintained**) | `review_status` (default `'published'`) | `cafe_id → cafes.id` (cascade), `user_id → profiles.id` (cascade) | — (but 3 prod triggers fire on this table; see §4.1) |
| `review_interactions` | Likes / reports on reviews | `uuid` | `interaction_type` | `interaction_type` | `review_id → reviews.id` (cascade), `user_id → profiles.id` (cascade) | **no unique constraint** — duplicate likes are only prevented by app logic |
| `owner_review_responses` | One owner reply per review | `uuid` | `response`, `is_edited`, rev `updated_at` via trigger | — | `review_id → reviews.id` (cascade, **UNIQUE**), `owner_id → profiles.id` (cascade) | `owner_review_responses_review_id_unique` |

### 1.6 Blog / content

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `blog_posts` | Articles, dual-represented | `uuid` | `title`, `slug` (unique), `content` (markdown projection), **`blocks` jsonb** (authoritative ordered block model — see `utils/types/blog-blocks.ts`), `excerpt`, `cover_image`, `images` text[], `tags` text[], `tagged_cafe_ids` uuid[], `crawl_id`, `llm_review` jsonb, `rejection_reason`/`rejected_by`/`rejected_at`, `featured`, `views_count` (app-incremented counter), `search_vector` tsvector (**dead**), `published_at` | `blog_category` (default `'news'`), `blog_status` (default `'draft'`; values now incl. `pending`) | `author_id → profiles.id` (**no on-delete action → restrict**), `cafe_id → cafes.id` (set null), `rejected_by → profiles.id`, `crawl_id → cafe_crawls.id` (set null) | `blog_posts_slug_unique` + `blog_posts_slug_idx` (duplicate uniques) |
| `blog_reports` | User reports of a post | `uuid` | `reason`, `details`, `status` text default `'pending'`, `admin_notes`, `reviewed_by/at` | — | `blog_post_id → blog_posts.id` (cascade), `reporter_id → profiles.id` (cascade), `reviewed_by → profiles.id` | — |
| `notifications` | In-app notifications | `uuid` | `type` (text, free-form: `blog_approved`, …), `title`, `message`, `data` jsonb, `read` | — | `user_id → profiles.id` (cascade) | `notifications_userId_idx` |

### 1.7 Events, featured slots, contributions, verification

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `events` | Coffee events | `uuid` | `title`, `start_date` (NOT NULL), `end_date`, `location_name`, `city`, `province`, `region`, `is_national`, `ticket_link`, `status` | `event_status` (default `'draft'`) | `cafe_id → cafes.id` (set null), `created_by → profiles.id` (set null) | — |
| `featured_schedules` | Hero/sidebar/regional featured slots | `uuid` | `slot_type`, `start_date`/`end_date` (NOT NULL), `priority`, `region_context`, `custom_title/description/image`, `is_active` | `slot_type` | `cafe_id → cafes.id` (cascade) | — |
| `contribution_logs` | Audit of who contributed what to which cafe | `uuid` | `action_type`, `details` jsonb | `contribution_action_type` (`CREATE/UPDATE/VERIFY/MEDIA/SUGGEST` — **uppercase**) | `user_id → profiles.id` (cascade), `cafe_id → cafes.id` (cascade) | — |
| `owner_verification_requests` | Owner/verification applications | `uuid` | `verification_type` (text), `proof_urls` text[], `status`, `admin_notes`, `reviewed_by/at` | `verification_status` (default `'pending'`) | `user_id → profiles.id` (cascade), `cafe_id → cafes.id` (cascade), `reviewed_by → profiles.id` | — |
| `mall_cafe_verifications` | Mall-cafe contract verification (a second, newer flow than the above) | `uuid` | `verification_type`, `proof_document_url`, `proof_document_urls` jsonb, `contract_start_date`/`contract_end_date`, `linked_branch_id`, `status`, `admin_notes` | `mall_verification_status` (`pending/verified/rejected`) | `cafe_id`, `submitted_by`, `linked_branch_id → cafes.id`, `reviewed_by → profiles.id` (all cascade/set-null as noted in schema) | `…_cafe_id_idx`, `…_status_idx`, `…_submitted_by_idx` |

### 1.8 Supporters, collections, crawls, reports

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `supporter_subscriptions` | Ko-fi payment records | `uuid` | `kofi_transaction_id` (unique), `email`, `from_name`, `amount` real, `currency`, `message`, `is_subscription`, `is_first_subscription`, `tier_name` | — | `user_id → profiles.id` (**set null**) | `supporter_subscriptions_kofi_transaction_id_unique` |
| `collections` | User-curated cafe lists | `uuid` | `title`, `slug` (unique), `description`, `cover_image`, `items` jsonb `[{cafeId, note}]` (**cafes embedded in JSON, not a join table**), `item_count`, `is_public`, `views_count`, `likes_count`, `saves_count` | — | `user_id → profiles.id` (cascade) | `collections_slug_unique` + `collections_slug_idx` |
| `collection_likes` | Likes on a collection | `uuid` | — | — | `collection_id`, `user_id` → (cascade) | **no unique** — duplicates possible |
| `collection_saves` | Saves on a collection | `uuid` | — | — | both cascade | `collection_saves_user_collection_unique` |
| `cafe_crawls` | Editorial "cafe crawls" (walking routes) | `uuid` | `title`, `slug` (unique), `cover_image`, `status`, `is_public`, `item_count`, `views_count`, `saves_count`, `likes_count` | `crawl_status` (default `'draft'`) | `user_id → profiles.id` (cascade) | `cafe_crawls_slug_unique` + `cafe_crawls_slug_idx` |
| `cafe_crawl_items` | Cafes in a crawl, ordered | `uuid` | `sort_order`, `note` | — | `crawl_id → cafe_crawls.id` (cascade), `cafe_id → cafes.id` (cascade) | — |
| `cafe_crawl_saves` / `cafe_crawl_likes` | Saves / likes | `uuid` | — | — | both cascade | `crawl_saves_user_crawl_unique`, `crawl_likes_user_crawl_unique` |
| `cafe_crawl_reports` | Reports of a crawl | `uuid` | `reason`, `details`, `status`, `admin_notes`, `reviewed_by/at` | — | `crawl_id`, `reporter_id`, `reviewed_by` | — |
| `cafe_reports` | "Permanently closed / does not exist" reports | `uuid` | `reason` text (`permanently_closed`, `does_not_exist`, `other`), `details`, `status` default `'pending'` | — | `cafe_id`, `user_id` (cascade) | — |

### 1.9 Leaderboards, system, settings

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `monthly_leaderboard_snapshots` | Frozen monthly rankings (biggest table) | `uuid` | `type` (text `"user"`/`"cafe"`), `year_month` (text `"YYYY-MM"`, **Asia/Manila calendar**), `region`, `rank`, `score`, `visitCount`, `cafesVisited`, `reviewCount`, `avgRating` double precision, `likesReceived`, `photoCount`, `verifiedCount`, `regionDiversity` | — | `user_id → profiles.id` (cascade), `cafe_id → cafes.id` (cascade) | **`mls_type_year_month_idx`** unique on `(type, year_month, COALESCE(region,''), COALESCE(user_id::text,''), COALESCE(cafe_id::text,''))` — the COALESCEs exist because NULLs defeated the original index |
| `system_logs` | Admin audit trail | `uuid` | `action` text (create/update/delete/approve/reject/role_change), `entity_type` text, `entity_id` uuid, `before_value`/`after_value` jsonb, `user_agent`, `metadata` jsonb | — | `user_id → profiles.id` (**set null**, but column is NOT NULL — an inconsistency) | `system_logs_user_id_idx`, `_entity_type_idx`, `_created_at_idx` |
| `site_settings` | Key/value settings | `uuid` | `key` (unique), `value` text | — | — | `site_settings_key_unique` |
| `feature_flags` | Runtime toggles | **`key` text** (natural PK) | `enabled` | — | — | PK |

### 1.10 Inventory

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `inventory_items` | Per-cafe stock | `uuid` | `name`, `sku`, `category`, `stock`, `warning_threshold`, `expiry_date`, `cost_price` real, `last_restocked`, `link`, `status` | `inventory_item_status` (`active/inactive`) | `cafe_id → cafes.id` (cascade) | — |
| `inventory_restock_history` | Restock events | `uuid` | `date` (NOT NULL), `quantity` (NOT NULL), `unit_cost`, `total_amount`, `invoice_number`, `proof_url`, `supplier_name`, `order_reference` | — | `item_id → inventory_items.id` (cascade) | — |

### 1.11 Discounts / vouchers

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `discount_campaigns` | A cafe's discount campaign | `uuid` | `name`, `discount_type`, `discount_value` real, `free_item_name/description`, `max_redemptions` (NOT NULL), `current_redemptions` (**counter updated by app code, no trigger**), `max_per_user`, `min_purchase_amount`, `code_prefix` default `'GROUNDS'`, `start_date`/`end_date` NOT NULL, `status`, `is_public`, `qr_code_enabled`, `terms_and_conditions`, `image_url`, `created_by` (NOT NULL) | `discount_type`, `discount_campaign_status` | `cafe_id → cafes.id` (cascade), `created_by → profiles.id` (cascade) | `…_cafe_id_idx`, `…_status_idx`, `…_start_date_idx` |
| `discount_vouchers` | Issued voucher codes | `uuid` | `code` (unique), `status`, `claimed_at`, `redeemed_at`, `redeemed_by_cafe_id`, `redemption_notes`, `expires_at` | `voucher_status` | `campaign_id → discount_campaigns.id` (cascade), `user_id → profiles.id` (set null), `redeemed_by_cafe_id → cafes.id` (set null) | `discount_vouchers_code_unique` + `…_code_idx`, plus campaign/user/status indexes |
| `voucher_redemption_logs` | Immutable redemption record | `uuid` | `code` (text copy), `discount_type`, `discount_value`, `free_item_name`, `redemption_method` (NOT NULL), `notes` | `discount_type` | `voucher_id`, `campaign_id`, `cafe_id` (cascade), `user_id` (set null), `redeemed_by` (**set null but NOT NULL column**) | 5 indexes (voucher/campaign/user/cafe/created_at) |

### 1.12 Chat (AI assistant)

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `chat_conversations` | One assistant conversation per `session_id` | `uuid` | `session_id` (text, **not unique**), `started_at`, `ended_at`, `metadata` jsonb | — | `user_id → profiles.id` (no action) | — |
| `chat_messages` | Turns within a conversation | `uuid` | `role` (text: `user`/`assistant`/`tool`), `content`, `tool_calls` jsonb, `tool_call_id` | — | `conversation_id → chat_conversations.id` (cascade) | — |
| `chat_feedback` | 👍/👎 | `uuid` | `session_id`, `rating` (1 / -1), `comment` | — | `message_id → chat_messages.id` (cascade), `user_id → profiles.id` | — |
| `chat_rate_limits` | Per-session quota window | **`session_id` text** | `used_count`, `window_started_at`, `updated_at` | — | — | PK only |

### 1.13 Menu suggestions

| Table | Purpose | PK | Notable columns | Enums | FKs | Unique / Index |
|---|---|---|---|---|---|---|
| `menu_item_suggestions` | Community/OCR menu proposals | `uuid` | `type` (text `add`/`edit`/`remove`), `target_item_id` (uuid, **not a real FK**), `suggested_data` jsonb (NOT NULL), `status` text default `'pending'`, `batch_id` (uuid, groups one menu-scan batch — added in `0025`), `admin_notes`, `reviewed_by/at` | — | `cafe_id → cafes.id` (cascade), `user_id → profiles.id` (cascade), `reviewed_by → profiles.id` | — |

### 1.14 Tables that exist in prod but not in the Drizzle schema

| Table | Rows | What it is |
|---|---|---|
| `cafes_payment_methods_backup_20261008` | 113 | Created by `scripts/backfill-payment-methods.ts` before its first write. `id` is **text**, not uuid (the script documents the cast that this requires). Has a PK. Never written again; reversible by one `UPDATE`. |
| `monthly_leaderboard_snapshots_backup_20261119` | 26,373 | Snapshot of the leaderboard table taken before the `0023` unique-index rework. **No PK, no indexes**, 3.8 MB — the single largest object in the database. |

---

## 2. Migration history (`drizzle/migrations/`)

30 `.sql` files, **23 journal entries**, 24 meta snapshots. The journal is the only thing
`drizzle-kit migrate` reads, so eight files on disk are dead weight and three snapshots are absent.

### 2.1 What is tracked (in `meta/_journal.json`)

`0000_careful_leopardon` → `0001_smart_nova` → `0002_ambitious_bastion` → `0003_lame_expediter` →
`0004_add-cafe-visits-table` → `0005_zippy_microbe` → `0006_steady_karnak` →
`0007_stormy_black_tarantula` → `0008_mighty_professor_monster` → `0009_colorful_champions` →
`0010_fine_power_pack` → `0011_good_anita_blake` → `0012_mysterious_white_queen` →
`0013_common_redwing` → `0014_confused_zarda` → `0015_silent_black_panther` →
`0016_slimy_emma_frost` → `0017_military_cloak` → `0018_quiet_bill_hollister` →
`0019_pink_cassandra_nova` → `0020_windy_franklin_richards` → `0023_abnormal_sharon_ventura` →
`0025_menu_scan_batch_id`.

Note the **gaps at 0021, 0022, 0024**: those snapshot/number slots were consumed by hand-written
migrations that were deliberately kept out of the journal.

### 2.2 Files present but NOT in the journal (never run by `db:migrate`)

| File | Intent | How it actually got applied |
|---|---|---|
| `0008_add-cafe-badge-stamp.sql` | `cafes.badge_stamp_url` | presumably `db:push` |
| `0009_add-blog-assets.sql` | `blog_posts.images`, `tagged_cafe_ids`, `crawl_id` | `db:push` |
| `0010_add-moderator-regions.sql` | `profiles.moderator_regions` | `db:push` |
| `0011_add-blog-pending-status.sql` | `ALTER TYPE blog_status ADD VALUE 'pending'` | `db:push` |
| `0012_add-blog-llm-review.sql` | `blog_posts.llm_review` | `db:push` |
| `0012_fix_price_level_data.sql` | **Manual data migration**: casts `price_level` to text, rewrites `low→budget`, `medium→mid`, `high→premium`, drops and recreates the `price_level` enum, casts back | run once by hand |
| `0018_enable_pg_trgm.sql` | `CREATE EXTENSION IF NOT EXISTS pg_trgm` | run by hand (extension is present in both DBs) |
| `0024_drop-search-cafes-function.sql` | `DROP FUNCTION public.search_cafes(text)`; the old `SECURITY DEFINER` body is preserved in a comment | run by hand |

Also note `0012` is used **three times**: the journal's `0012_mysterious_white_queen`, plus
`0012_add-blog-llm-review` and `0012_fix_price_level_data`. Similarly `0008`, `0009`, `0010`,
`0011`, `0018` each have two files. Drizzle only cares about the journal `tag`, so this "works", but
it makes the directory unreadable as a history and guarantees `drizzle-kit generate` will keep
producing confusing diffs.

### 2.3 Non-trivial content inside tracked migrations

* `0000_careful_leopardon` — the whole base schema. Two `search_vector tsvector` columns are created
  here (`cafes`, `blog_posts`) with **no index, no trigger, no generated expression**.
* `0001_smart_nova` — flips every Better Auth PK from `text` to `uuid` and adds `gen_random_uuid()`
  defaults; adds `passkey.aaguid`.
* `0004_add-cafe-visits-table` — `ALTER TYPE scout_rank ADD VALUE …` (three separate statements; enum
  `ADD VALUE` cannot be used in the same transaction as a use of the value on older PG), creates
  `cafe_visits`, and creates `cafe_visits_user_cafe_daily_unique` on
  `((visited_at AT TIME ZONE 'UTC')::date)` **plus** two plain indexes. None of those three indexes
  exist in any live DB (§5.2).
* `0007` — drops and recreates the `blog_posts.cafe_id` FK just to change `ON DELETE` to `set null`.
* `0015_silent_black_panther` — destructive cleanup of the abandoned cafe-subscription feature:
  `DROP TABLE cafe_subscriptions CASCADE`, `DROP TABLE featured_slot_requests CASCADE`,
  `cafes.membership_tier` column, `DROP FUNCTION get_cafe_tier CASCADE`, `DROP TYPE membership_tier`,
  `DROP TYPE subscription_status`. It left `can_add_menu_item()` behind referencing the dropped
  type (§4.1).
* `0016_slimy_emma_frost` — creates the discount tables and their three enums.
* `0023_abnormal_sharon_ventura` — hand-hardened: every statement is `IF EXISTS`/`IF NOT EXISTS` so it
  is re-runnable; drops and recreates `mls_type_year_month_idx` with `COALESCE(...)` on all nullable
  key parts, and creates the Manila-day unique index on `cafe_visits`.
* `0024` — drops `search_cafes(text)`; the original body is preserved in comments because it was
  `SECURITY DEFINER`, returned `SELECT *` (including `is_test` rows) and bypassed the app's
  visibility rules.
* **No migration creates a trigger, a function (other than `get_cafe_tier`, later dropped), a
  `GENERATED` column, or any extension except `pg_trgm`.** All trigger/function machinery in prod is
  outside Drizzle entirely (§4).

### 2.4 Journal vs. bookkeeping table

`drizzle.__drizzle_migrations` in **prod** holds exactly **23 rows** — one per journal entry — so the
bookkeeping is consistent with the journal. That bookkeeping was **seeded by
`scripts/baseline-migrations.ts`**, not by actually running the files: prod's schema was created with
`drizzle-kit push` and the migration rows were back-filled afterwards (hash = sha256 of the file
bytes, `created_at` = the journal `when`). Evidence: the two indexes from `0004` are missing, and the
schema matches `db/schema/*.ts` exactly — which is what `push` produces.

**`db:push`, not `db:migrate`, is the real source of truth for prod.** A second application must
treat the live catalog (or `db/schema/*.ts`) as authoritative, not the SQL files.

`scripts/baseline-migrations.ts` is idempotent and only inserts missing rows; it will not re-run a
migration or touch the schema. Reversing it is `DELETE FROM drizzle.__drizzle_migrations`.

---

## 3. DB-side machinery that lives outside Drizzle (scripts)

| Script | What it creates / does | Still relevant? |
|---|---|---|
| `scripts/setup-profile-trigger.ts` | `CREATE OR REPLACE FUNCTION public.handle_new_user()` (`SECURITY DEFINER`, plpgsql) + `DROP TRIGGER IF EXISTS on_auth_user_created ON "user"; CREATE TRIGGER … AFTER INSERT … EXECUTE FUNCTION handle_new_user()`. The function derives a username from the email local-part (strips non-`[a-zA-Z0-9_]`, falls back to `user_<id8>`, then loops incrementing a counter until unique), inserts the `profiles` row with `ON CONFLICT (id) DO NOTHING`, and seeds `passport` / `stats` JSON defaults. The script then backfills profiles for every `user` row that lacks one. | **Yes, mandatory.** `grep` shows *no application code inserts into `profiles`*. Without this trigger a signup produces a `user` row with no profile and the app treats the visitor as unauthenticated-ish. Prod has it; **dev does not** (§5.3). |
| `scripts/setup-profile-delete-trigger.ts` | `public.handle_user_deleted()` (`SECURITY DEFINER`) + `on_auth_user_deleted AFTER DELETE ON "user"` which deletes `profiles` by id. | **Yes** (prod only). Necessary because `profiles.id` has **no FK** to `user.id`. |
| `scripts/baseline-migrations.ts` | Seeds `drizzle.__drizzle_migrations` from `_journal.json` (§2.4). Bookkeeping only. | Historical; idempotent. |
| `scripts/migrate-visits-data.ts` | One-shot: reshapes legacy `profiles.passport.visits` JSON into `cafe_visits` rows. Has `--dry-run`. | One-shot, done. |
| `scripts/migrate-activity-points.ts` | One-shot: recomputes `profiles.stats.{activity_points, scout_rank, total_*}` for all users from cafes/reviews/edit-suggestions/visits. | One-shot, done. |
| `scripts/backfill-blog-blocks.ts` | Converts legacy markdown `blog_posts.content` into the ordered `blocks` JSON model (text/image/gallery/cafe/cafe-carousel/crawl blocks), auto-detecting `/cafes/<slug>` links. Idempotent unless `--force`; leaves `content` untouched. | Re-runnable, not scheduled. |
| `scripts/backfill-payment-methods.ts` | Folds legacy `cafes.payment_methods` tokens into the canonical vocabulary in `utils/payment-methods.ts` (`credit_card`/`debit_card → card`, `qrph`/`bank_transfer`/`BPI → qr_ph`). Dry-run by default, `--apply` writes, and copies every touched row into `cafes_payment_methods_backup_20261008` first. Deliberately does **not** touch `cafes.updated_at` (it feeds `sitemap lastmod`). | Done; the backup table remains. |
| `scripts/reset-auth-tables.ts` | Dev helper that wipes auth rows. | Destructive; dev only. |
| `scripts/report-broken-cafe-images.ts` | Read-only report over R2/image URLs. | Optional. |

Prod also carries **legacy Supabase-era functions that nothing calls** and that are now *broken*
because migration `0015` dropped the types/tables they reference. They are a trap for a new API
developer who greps the DB for "helpful" functions. Full detail in §4.1.

---

## 4. Live database reality

### 4.1 PROD (`groundsph`) — objects outside the Drizzle schema

**Schemas:** `public`, `auth`, `drizzle`, `extensions`.
`auth` and `extensions` are Supabase leftovers and are empty/unused by this app (only
`drizzle.__drizzle_migrations` is used, plus `public`).

**Extensions:** `plpgsql`, **`vector` (pgvector)**, **`pg_trgm`**, **`uuid-ossp`**.
`vector` and `uuid-ossp` are unused by the schema or app code; `pg_trgm` is installed but **no trgm
index exists**, so it currently buys nothing.

**Triggers (10) — these fire whether or not the writer is the Next app:**

| Table | Trigger | Timing | Function | Effect |
|---|---|---|---|---|
| `user` | `on_auth_user_created` | AFTER INSERT, row | `handle_new_user()` (SECURITY DEFINER) | Creates the `profiles` row (username uniquification loop, default `passport`/`stats` JSON). |
| `user` | `on_auth_user_deleted` | AFTER DELETE, row | `handle_user_deleted()` (SECURITY DEFINER) | Deletes the `profiles` row. |
| `reviews` | `on_review_change` | AFTER INSERT/UPDATE/DELETE, row | `update_cafe_rating_stats()` (SECURITY DEFINER) | Recomputes `cafe_rating_stats` for the affected cafe from **published** reviews only: `average_rating`, `total_reviews`, `rating_distribution` jsonb, `last_updated`. Upserts with `ON CONFLICT (cafe_id)`. |
| `reviews` | `on_review_change_update_user_stats` | AFTER INSERT/UPDATE/DELETE, row | `update_user_stats()` (SECURITY DEFINER) | Merges `profiles.stats.total_photos` (sum of `jsonb_array_length(images)`) and `stats.total_reviews` from published reviews. Uses `||` so other `stats` keys survive. |
| `reviews` | `set_updated_at_reviews` | BEFORE UPDATE, row | `update_updated_at_column()` | Forces `updated_at = now()`. |
| `cafes` | `set_updated_at_cafes` | BEFORE UPDATE, row | `update_updated_at_column()` | Forces `cafes.updated_at = now()` — **this drives sitemap `lastmod`**, so any write from the API bumps it. |
| `profiles` | `set_updated_at_profiles` | BEFORE UPDATE, row | `update_updated_at_column()` | Forces `profiles.updated_at = now()`. |
| `profiles` | `trigger_queue_avatar_deletion` | BEFORE DELETE, row | `queue_avatar_deletion()` (SECURITY DEFINER) | If `OLD.avatar_url` is not null, inserts into `avatar_deletion_queue` so the R2 object gets cleaned later. |
| `cafe_menu_items` | `trigger_cafe_menu_items_updated_at` | BEFORE UPDATE, row | `update_cafe_subscriptions_updated_at()` | Forces `updated_at = now()` (function name is a leftover from the dropped subscription feature). |
| `owner_review_responses` | `trigger_owner_review_responses_update` | BEFORE UPDATE, row | `update_owner_review_responses()` | Sets `is_edited = TRUE` when `response` changed, and `updated_at = now()`. |

**Non-trigger functions in `public`:**

| Function | Status |
|---|---|
| `is_cafe_owner(p_user_id uuid, p_cafe_id uuid)` → boolean | **Alive and correct.** `EXISTS (SELECT 1 FROM cafes WHERE id = p_cafe_id AND owner_ids @> ARRAY[p_user_id])`. Not called by app code (ownership is checked in TS), but a usable definition of "owner". |
| `get_cafes_in_bounds(sw_lat, sw_lng, ne_lat, ne_lng)` → SETOF cafes | Alive; `SELECT *` with `is_published = true`. **Ignores `is_test`, returns every column, and has no indexes to help** (`cafes` has no index on `lat`/`lng`). Superseded by in-app Drizzle queries. |
| `count_cafe_menu_items(p_cafe_id uuid)` → integer | Alive, trivial. |
| `can_add_menu_item(p_cafe_id uuid)` → boolean | **BROKEN.** References `membership_tier` and calls `get_cafe_tier()`, both dropped by migration `0015`. Calling it raises `type "membership_tier" does not exist`. |
| `get_admin_stats()` / `admin_get_stats()` → json | **BROKEN.** Read `auth.users`, `storage.objects`, `storage.buckets` (Supabase). |
| `approve_cafe_claim(claim_id, admin_id, notes)` | Supabase-era leftover, not called. |
| `update_updated_at_column`, `update_cafe_subscriptions_updated_at`, `update_owner_review_responses`, `update_cafe_rating_stats`, `update_user_stats`, `queue_avatar_deletion`, `handle_new_user`, `handle_user_deleted` | Alive — the trigger bodies above. |
| `search_cafes(text)`, `get_cafe_tier(uuid)` | **Gone** (dropped by `0024` / `0015`). Confirmed absent from prod. |

**Enums actually present in prod (21):** `badge_category`, `badge_rarity`, `blog_category`,
`blog_status` (`pending,draft,published,rejected,archived`), `coffee_style`,
`contribution_action_type`, `crawl_status`, `discount_campaign_status`, `discount_type`,
`event_status`, `interaction_type`, `inventory_item_status`, `mall_verification_status`,
`price_level` (`budget,mid,premium,luxury`), `review_status`, `scout_rank`
(`novice,scout,explorer,expert,vanguard,legend`), `slot_type`, `user_role`, `verification_status`,
`voucher_status`.
`membership_tier` and `subscription_status` are correctly gone.
`scout_rank` is defined but **not used by any column** — the rank lives inside `profiles.stats` JSON.

**No CHECK constraints at all** — rating ranges, price ≥ 0, `maxPerUser > 0`, "one owner response per
review" (that one *is* a unique index) and every other invariant are enforced only by TypeScript.

**No RLS anywhere.** Authorization is 100% application-level.

### 4.2 DEV (`gph-dev`) — schema-only scratch database

* 55 tables, **columns byte-for-byte identical to `db/schema/*.ts`** and to prod (verified by diffing
  a full `pg_attribute` dump both ways: zero columns exist on one side and not the other, ignoring
  index names and default literals).
* Index set **identical to prod** (105 indexes, same names), minus the backup-table PK.
* **Extensions: only `plpgsql` and `pg_trgm`. No `vector`, no `uuid-ossp`.**
* **No `drizzle` schema and no `__drizzle_migrations` table** — dev has never had migrations applied
  and has never been baselined. `bun db:migrate` pointed at dev would try to replay *all 23
  migrations* from `0000` (every `CREATE TABLE` already exists) and would fail. This is exactly the
  hazard `scripts/baseline-migrations.ts` was written for.
* **No triggers, no functions** (only the pg_trgm extension's own functions). So dev is missing
  `handle_new_user`, `handle_user_deleted`, `update_cafe_rating_stats`, `update_user_stats`,
  `queue_avatar_deletion`, and the three `updated_at` triggers.
* **No `auth` / `extensions` schemas.** No backup tables.
* **Contents: empty.** Every table has 0 rows except `verification` (3 rows).
  `user`, `profiles`, `cafes`, `feature_flags` are all 0.

### 4.3 Drift summary: code → dev vs code → prod

| Dimension | dev | prod | Drift that matters |
|---|---|---|---|
| Tables & columns | 55, match schema | 55 + 2 backups, match schema | **None.** `db/schema/*.ts` is accurate for both. |
| Indexes | 105 | 105 (+1 backup PK) | **None.** |
| Enums | same | same | None. |
| Triggers | **none** | 10 | **Severe.** Dev cannot reproduce profile creation, rating aggregation, avatar queueing, or `updated_at` stamping. Behaviour written and tested against dev *will differ in prod*. |
| Functions | none | 10 live + 4 broken/dead | Same severity. Dev cannot exercise `handle_new_user`, so a fresh dev signup leaves `user` without `profiles`. |
| Extensions | `plpgsql`, `pg_trgm` | `plpgsql`, `vector`, `pg_trgm`, `uuid-ossp` | Low, but any migration generated with `drizzle-kit` that emits an extension or vector column will behave differently. |
| `drizzle` bookkeeping | absent | 23 rows | `db:migrate` is unusable on dev, safe/no-op on prod. |
| Migration files that exist only in git | `0004`'s `cafe_visits_user_id_idx` / `cafe_visits_cafe_id_idx` and `cafe_visits_user_cafe_daily_unique` are **in a tracked migration but in neither database** | same | Confirms `push` (schema-as-truth), not `migrate`, produced both DBs. Do not "restore" those indexes without a plan: the UTC-day unique index contradicts the Manila-day one, and both uniques together would reject legitimate rows. |

The single most important operational fact for the new API: **the Drizzle TS schema is the contract;
the migration directory is a partial, partly-hand-edited record; and prod carries trigger behaviour
that dev does not have.**

---

## 5. Production scale (aggregate-only)

Database total: **18 MB**. Postgres has essentially nothing to do here yet; there is no sharding,
partitioning, or read-replica concern at this size.

| Table | Rows | Total size |
|---|---|---|
| `monthly_leaderboard_snapshots_backup_20261119` *(backup)* | 26,373 | 3,784 kB |
| `monthly_leaderboard_snapshots` | 1,541 | 1,608 kB |
| `cafe_page_views` | 4,688 | 688 kB |
| `cafes` | 116 | 448 kB |
| `account` | 129 | 248 kB |
| `chat_messages` | 170 | 232 kB |
| `system_logs` | 22 | 216 kB |
| `contribution_logs` | 213 | 176 kB |
| `session` | 203 | 160 kB |
| `blog_posts` | 4 | 152 kB |
| `profiles` | 126 | 144 kB |
| `user` | 126 | 112 kB |
| `collections` | 2 | 104 kB |
| `menu_item_suggestions` | 53 | 88 kB |
| `cafe_menu_items` | 192 | 80 kB |
| `cafe_visits` | 86 | 80 kB |
| `user_badges` | 130 | 80 kB |
| `cafes_payment_methods_backup_20261008` *(backup)* | 113 | 64 kB |
| `reviews` | 18 | 64 kB |
| `apikey` | 0 | 64 kB |
| `chat_conversations` | 53 | 32 kB |
| `cafe_rating_stats` | 18 | 32 kB |
| `cafe_edit_suggestions` | 15 | 32 kB |
| `chat_rate_limits` | 27 | 32 kB |
| `user_follows` | 23 | 40 kB |
| `badge_definitions` | 13 | 32 kB |
| `verification` | 7 | 64 kB |
| `review_interactions` | 6 | 24 kB |
| `collection_likes` | 3 | 24 kB |
| `passkey` | 3 | 48 kB |
| `feature_flags` | 1 | 32 kB |
| `featured_schedules` | 1 | 32 kB |
| `notifications` | 1 | 48 kB |
| `events`, `site_settings`, `discount_*`, `voucher_redemption_logs`, `inventory_*`, `cafe_crawls*`, `cafe_claims`, `cafe_reports`, `cafe_stories`, `blog_reports`, `owner_*`, `supporter_subscriptions`, `avatar_deletion_queue`, `mall_cafe_verifications`, `follow_requests`, `collection_saves`, `chat_feedback` | 0 (or −1 = never analysed) | 16–40 kB each |

Time ranges (all UTC):

| Table | min | max |
|---|---|---|
| `cafes` | 2025-12-01 22:36:49 | 2026-11-05 14:47:51 |
| `profiles` | 2025-12-22 16:38:23 | 2026-11-20 00:31:04 |
| `cafe_visits` | 2025-12-24 07:20:26 | 2026-10-31 06:38:52 |
| `reviews` | 2025-12-25 16:31:44 | 2026-11-28 06:02:35 |
| `contribution_logs` | 2025-12-25 04:41:11 | 2026-11-05 14:47:51 |
| `cafe_page_views` | 2025-12-28 19:03:31 | 2026-12-10 16:36:38 (still growing) |
| `system_logs` | 2026-07-16 03:38:49 | 2026-11-05 14:48:16 |
| `monthly_leaderboard_snapshots` | 2026-11-19 13:34:57 | 2026-11-30 16:00:18 |

Takeaways: prod is **small and read-mostly**; the only tables that grow without bound are
`cafe_page_views` (no index beyond PK, written on every cafe page view), `session`, `chat_messages`,
`system_logs` (pruned by cron to `log_retention_days`, default 180) and
`monthly_leaderboard_snapshots` (one row per user/cafe per month per region — it is already the
largest real table at 1.5k rows for one month of data, so it scales with `months × users × regions`).
The two backup tables should be dropped eventually; they are dead weight and
`monthly_leaderboard_snapshots_backup_20261119` is 21% of the database.

### 5.1 `search_vector` is dead weight

* `cafes.search_vector` and `blog_posts.search_vector` exist as plain `tsvector` columns.
* `information_schema.columns` reports `is_generated = NEVER` and no default for both.
* **No trigger, no function and no `to_tsvector` anywhere in the repository** maintains them
  (`grep -r to_tsvector` → 0 hits).
* **No GIN/GiST index** exists on either column.
* **Both columns are NULL for every row in prod** (`cafes`: 0/116 non-null, `blog_posts`: 0/4).
* Yet two read paths still filter on them: `app/api/actions/cafe.ts:650` (`search_vector @@
  plainto_tsquery('english', …)` with `ts_rank` ordering) and `app/api/actions/blog.ts:99`.
  With every value NULL those predicates match nothing.

Consequence for the API: **do not build search on `search_vector`.** It needs a real decision —
either a `GENERATED ALWAYS AS (to_tsvector('english', …)) STORED` column plus a GIN index, or a
trigger, or a different search stack. Whichever is chosen, *both* applications must agree who writes
it; today nobody does.

### 5.2 Index gaps worth knowing (both databases)

* `cafe_visits`: only the PK and the Manila-day unique. The two lookup indexes promised by migration
  `0004` are absent, so `WHERE user_id = …` is a seq scan (fine at 86 rows, not at scale).
* `cafes`: no index on `lat`/`lng`, `region`, `province`, `is_published`, `is_hidden_gem`, or
  `owner_ids` (the GIN index an array membership check wants). Map/browse queries are seq scans.
* `cafes.search_vector`, `blog_posts.search_vector`: unindexed (§5.1).
* `cafe_page_views`: no index on `cafe_id` or `viewed_at`, yet hidden-gem evaluation aggregates it
  per month.
* `reviews`: no index on `cafe_id`, `user_id`, or `status` — and the stats triggers scan it twice per
  review write.
* `menu_item_suggestions.batch_id`, `chat_messages.conversation_id`, `chat_conversations.session_id`,
  `notifications.read`: unindexed.
* Duplicate unique indexes on `slug` in `cafes`, `blog_posts`, `collections`, `cafe_crawls`
  (`*_slug_unique` from the column `.unique()` **and** `*_slug_idx` from the explicit
  `uniqueIndex(...)`). Harmless but wasteful; a second writer pays double index maintenance.

### 5.3 The dev-database trap for whoever builds the API

Because dev has **no `handle_new_user` trigger** and treats `cafes.is_test` as meaningful, a naive
"sign up on dev, expect a profile" test fails, and the API's user-provisioning path will look
broken in dev while working in prod. Either run `scripts/setup-profile-trigger.ts` against dev (it is
idempotent: `CREATE OR REPLACE FUNCTION` + `DROP TRIGGER IF EXISTS` + backfill) or have the API own
profile creation explicitly — but then **prod would create the profile twice** (trigger + app), which
is safe only because the trigger does `ON CONFLICT (id) DO NOTHING` while the app path would need the
same guard.

---

## 6. Environment variables

Consumer column: **S** = Next server only, **C** = inlined into the client bundle
(`NEXT_PUBLIC_*`, frozen at build time), **Both** = read on the server *and* inlined for the client.
"Missing from `.env.example`" means the code reads it but the example file does not list it, so a
fresh deployment silently loses the feature.

### 6.1 Variables in use

| Name | Consumer | Purpose | Next-specific? | Missing from `.env.example`? |
|---|---|---|---|---|
| `DATABASE_URL` | S | PostgreSQL connection string. The **only** DB config — `db/index.ts` passes it straight to `new Pool()` with **no `max`, timeout, SSL or statement-timeout settings**. `drizzle.config.ts` also reads it (via `dotenv` on `.env.local`). | No | No |
| `BETTER_AUTH_URL` | S | Better Auth base URL. Never referenced in code — the library reads it from `env`. Must equal the app origin for OAuth redirects to validate. | Better-Auth-specific, but effectively an app-origin setting. A second app needs its own value (or shared-cookie config). | No |
| `BETTER_AUTH_SECRET` | S | Signs session cookies and tokens. Never referenced in code (library reads it). **Must be identical across any app that wants to accept the same session cookie.** | No | No |
| `NEXT_PUBLIC_APP_URL` | Both | Canonical app origin; used for `trustedOrigins` in `lib/auth.ts` (single origin — see §8.7) and link building. | **Yes** — the `NEXT_PUBLIC_` prefix is a Next convention; the value is universal. | No |
| `NEXT_PUBLIC_SITE_URL` | **Both** (37 references) | Public site origin for absolute URLs: sitemap, RSS (`app/feed.xml`), robots, OG/canonical tags, and the manage-queue deep links inside Discord embeds (`utils/notifications/review-queues.ts`). Used in server code only today, but the `NEXT_PUBLIC_` prefix means it is *also* inlined into the client bundle, so it must be set at **build** time in Dokploy. | **Yes** (the prefix/mechanism) | No |
| `NEXT_PUBLIC_CARTO_API_KEY` | C | CARTO basemap tiles for Leaflet. Inlined at build time; without it CARTO serves an "API KEY REQUIRED" watermark tile. | **Yes** | No |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | S | Google OAuth provider | No | No |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | S | Discord OAuth provider | No | No |
| `ADMIN_USER_IDS` | S | Comma-separated user ids passed to Better Auth's `admin({ adminUserIds })` | No | No |
| `RESEND_API_KEY` | S | Resend transactional email. Captured at module scope in `utils/email.ts` (`new Resend(process.env.RESEND_API_KEY)`), so it is read once per process. | No | No |
| `R2_ACCOUNT_ID` | S | Cloudflare R2 account (endpoint host) | No | No |
| `R2_ACCESS_KEY_ID` | S | R2 S3-compatible access key | No | No |
| `R2_SECRET_ACCESS_KEY` | S | R2 secret | No | No |
| `R2_BUCKET_NAME` | S | **One** R2 bucket; logical buckets are key prefixes | No | No |
| `R2_PUBLIC_URL` | S | CDN origin for public objects (`cdn.grounds.ph`); used to build and re-parse public URLs | No | No |
| `OPENAI_COMPATIBLE_BASE_URL` | S | Base URL of any OpenAI-compatible endpoint (chat, OCR, excerpt, blog review) | No | No |
| `OPENAI_COMPATIBLE_API_KEY` | S | Key for that endpoint | No | No |
| `OPENAI_COMPATIBLE_MODEL` | S | Chat model override; default `gpt-4o-mini` (`utils/ai/openai-compatible.ts:267`) | No | **YES** — used in code, absent from `.env.example` |
| `OPENAI_COMPATIBLE_EXCERPT_MODEL` | S | Excerpt-generation model; default `gpt-4o-mini` | No | No |
| `OPENAI_COMPATIBLE_OCR_MODEL` | S | Menu-scan vision model; default `gpt-4o` | No | No |
| `BLOG_CHECK_MODEL` | S | Model used for the blog LLM review pass | No | No |
| `DISCORD_WEBHOOK_URL` | S | Single Discord webhook for **all** staff notifications (11 notifier functions in `app/api/actions/notify.ts`) | No | No |
| `KOFI_WEBHOOK_VERIFICATION_TOKEN` | S | Verifies inbound Ko-fi webhooks. **Captured as a module-level `const` at import time** in `utils/kofi.ts`, so a changed token needs a restart. | No | No |
| `CRON_SECRET` | S | Bearer token for `GET /api/cron/daily`. If unset the route returns 500; comparison is a plain `!==` (not constant-time). | No | No |
| `HIDDEN_GEM_VISITOR_THRESHOLD` | S | Unique-visitor count that graduates a hidden-gem cafe; default `50`. Read once at module scope in `app/api/actions/hidden-gems.ts`. | No | No |
| `CHAT_ENABLED` | S | Env-level override for the `feature_flags.chat_enabled` row (`utils/feature-flags.ts`). `true`/`1`/`false`/`0`; anything else falls through to the DB. | No | **YES** — read in code, absent from `.env.example` |
| `DISCOUNTS_ENABLED` | S | Same override pattern for the discount feature; defaults to `true` when unset. | No | **YES** |
| `NIXPACKS_NODE_VERSION` | build platform | Node version for the deploy host | Platform-specific | No |
| `NODE_ENV` | Both | Framework; gates dev-only behaviour (chat rate limit is skipped entirely when `development`, `utils/chat-rate-limit.ts:5-10`). | — | — |

### 6.2 Variables the code reads that `.env.example` omits (full list)

`OPENAI_COMPATIBLE_MODEL`, `CHAT_ENABLED`, `DISCOUNTS_ENABLED`,
`GOOGLE_SITE_VERIFICATION`, `YANDEX_SITE_VERIFICATION`, `YAHOO_SITE_VERIFICATION`
(all three feed `metadata.verification` in `app/layout.tsx`), and the two commented-out
Facebook OAuth vars `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET` (present in the `process.env`
sweep because the provider block is commented out in `lib/auth.ts`).

### 6.3 Variables present but **dead**

| Name | Where it appears | Reality |
|---|---|---|
| `HELIX_API_KEY`, `HELIX_WEBHOOK_SECRET`, `HELIX_PRO_PRODUCT_ID`, `HELIX_PREMIUM_PRODUCT_ID` | `.env.example` **and** `.env.local` | **Zero references in the codebase.** HelixPay was the abandoned cafe-subscription integration whose tables were dropped by migration `0015`. Carrying these into a new API would be pure cargo cult. |
| `CHAT_DEBUG`, `NEXT_PUBLIC_CHAT_DEBUG` | `.env.local` only | No `process.env.CHAT_DEBUG` read anywhere. |
| `NIXPACKS_NODE_VERSION` | both | Host build metadata, not app config. |

### 6.4 What a non-Next service needs equivalents for

| Current name | Why it is a problem for `api.grounds.ph` |
|---|---|
| `NEXT_PUBLIC_APP_URL` | The prefix is a Next build-time inlining convention. An Elysia/Bun service must read a plain `APP_URL`/`API_URL` at **runtime**; anything that must be visible to a browser has to be served by the browser bundle that already exists, not compiled in. |
| `NEXT_PUBLIC_SITE_URL` | Same, plus it is baked into Discord embed links at request time on the server — which is fine — but as a `NEXT_PUBLIC_` var it is *also* frozen into the frontend build. Two apps, two build-time values, one canonical site URL: it needs a single owner. |
| `NEXT_PUBLIC_CARTO_API_KEY` | Client-bundle concern only; the API never needs it. |
| `BETTER_AUTH_URL` | Not a Next prefix, but it is *the* origin Better Auth trusts. Set it to the wrong host and OAuth callbacks and CSRF checks fail. A second app either shares the cookie (needs `BETTER_AUTH_SECRET` identical + cookie `domain=.grounds.ph` + both origins in `trustedOrigins`) or does token-based auth of its own. |
| `DATABASE_URL` | Universal, but note the pool has **no `max`**. Two apps × N instances × default `max: 10` is the new connection ceiling — Postgres `max_connections` has not been checked and there is no PgBouncer evidence. |
| `CRON_SECRET` | If the API can also call `/api/cron/daily`, both platforms will fire the same job (§8.9). |

---

## 7. External service wiring

### 7.1 Cloudflare R2 (object storage)

* **One physical bucket** (`R2_BUCKET_NAME`), with ten **logical buckets implemented as key prefixes**:
  `cafes`, `reviews`, `avatars`, `blogs`, `events`, `menu-photos`, `badges`, `ownership-proofs`,
  `collections`, `crawls`. Object key = `` `${logicalBucket}/${path}` ``.
* **Public vs private:** every logical bucket is public **except `ownership-proofs`**
  (`utils/storage/types.ts:189`, `isPublic: false`). Public objects are served from `R2_PUBLIC_URL`
  (`cdn.grounds.ph`) and the URL is what gets stored in the DB columns (`thumbnail`, `gallery[]`,
  `avatar_url`, `images[]`, …). Private objects are referenced by **object key, not URL**, and read
  through `createSignedUrl()` (`@aws-sdk/s3-request-presigner`, `GetObjectCommand`, `expiresIn`
  seconds).
* **There are no presigned *upload* URLs.** Every upload is a server-side `PutObjectCommand`:
  * `POST /api/storage/upload` (`app/api/storage/upload/route.ts`) — `FormData` with `file`, `bucket`,
    optional `cafeId`. Requires a session (`getCurrentUser`). Rejects unknown buckets. Path selection:
    `cafes` → `cafe/<cafeId>` layout or user-namespaced when the cafe does not exist yet;
    `menu-photos` → **requires `cafeId`**; `events` → cafe-or-user prefix; `badges` → flat
    `Date.now()-random.ext`; default → `generateFilePath(user.id, name)`.
  * `utils/storage/actions.ts` — the domain server actions (`uploadCafeImageAction`,
    `uploadReviewImageAction`, …), which reuse the same provider.
* **Validation (`validateFile`, `utils/storage/helpers.ts`):** per-bucket `maxFileSize` (cafes/reviews
  5 MB, avatars 2 MB, photos 10 MB, proofs 10 MB), allowed **extensions**, allowed **MIME types**,
  and for image buckets a **magic-byte sniff** of the first 16 bytes (`sniffImageMime`: PNG, JPEG,
  GIF, WEBP, AVIF) that must both succeed and be in the bucket's allow-list.
* **Deletion:** `deleteFiles()` maps stored URLs back to keys via `extractPathFromUrl()` (regex on the
  public URL prefix, query strings stripped) and issues `DeleteObjects`. `ownership-proofs` objects
  are keyed, not URL'd, and are handled separately. `utils/storage/cleanup.ts` collects the URLs a
  cafe/blog/crawl still references so orphan sweeps (`adminCleanupOrphanedImages`) don't delete live
  images. `avatar_deletion_queue` is the trigger-fed queue for orphans.
* **What the API must be able to do:** authenticate the caller, accept `multipart/form-data`,
  reproduce the *same* validation, upload server-side into `<logicalBucket>/<path>` in the one bucket,
  return the CDN URL, and mint short-lived signed URLs for `ownership-proofs`. If it writes a
  different key layout, every existing URL→key round trip in the Next app breaks and orphan cleanup
  starts missing (or deleting) objects.

### 7.2 Resend (email)

`FROM_EMAIL = "GroundsPH <noreply@grounds.ph>"` (hard-coded, `utils/email.ts`). Eleven React Email
templates exist in `emails/`:

| Template | Sender |
|---|---|
| `PasswordResetEmail.tsx` | `sendPasswordResetEmail` (utils/email.ts), used by `app/api/auth/reset-password/route.ts` |
| `CafeApprovedEmail.tsx` / `CafeRejectedEmail.tsx` | `sendCafeApprovedEmail` / `sendCafeRejectedEmail`, called from admin actions |
| `SuggestionApprovedEmail.tsx` / `SuggestionRejectedEmail.tsx` | suggestion review |
| `EventApprovedEmail.tsx` / `EventRejectedEmail.tsx` | event review |
| `VerificationApprovedEmail.tsx` | owner/mall verification approval |
| `ClaimApprovedEmail.tsx` | sent **inline** from `app/api/actions/claim.ts:449` (not via `utils/email.ts`) |
| `ClaimRejectedEmail.tsx` | template exists, **not referenced anywhere** |
| `ContactEmail.tsx` | inbound contact form → staff (`app/api/actions/contact.ts`) |

API needs: send the same templates (or equivalents) from the same `From` domain, so SPF/DKIM/DMARC
stay valid — i.e. the API must not introduce a different sender identity without touching DNS.

### 7.3 Discord webhooks

One `DISCORD_WEBHOOK_URL` for everything. `app/api/actions/notify.ts` exposes 11 notifiers, each
posting one embed with `title`, `url`, `description`, `color`, `fields`, `footer`, `timestamp`:
`notifyDiscord` (cafe submission), `notifyDiscordReviewReport`, `notifyDiscordEditSuggestion`,
`notifyDiscordCafeClaim`, `notifyDiscordBlogSubmission`, `notifyDiscordBlogApproved`,
`notifyDiscordBlogReport`, `notifyDiscordEventSubmission`, `notifyDiscordCritical` (throttled by a
module-level `lastCriticalNotification` timestamp), `notifyDiscordMenuScanBatch`,
`notifyDiscordMenuSuggestion`.
Every embed's `url` points at a **Next.js manage-queue page** with a `?tab=` deep link
(`REVIEW_QUEUES` in `utils/notifications/review-queues.ts`) built from `NEXT_PUBLIC_SITE_URL`.
The Ko-fi webhook also posts its own Discord message (`formatKofiPaymentForDiscord`).

API needs: post to the same webhook with the same embed shape and the **same queue URLs** — if the
API rewrites those links to API-side admin URLs, staff lose their existing review workflow.

### 7.4 Ko-fi

`POST /api/webhooks/kofi` (`app/api/webhooks/kofi/route.ts`):
form-urlencoded body with a single `data` field containing JSON → `parseKofiPayload` →
`verifyKofiWebhook` (compares `verification_token` against `KOFI_WEBHOOK_VERIFICATION_TOKEN`) →
records `supporter_subscriptions` (unique on `kofi_transaction_id`, i.e. replay-safe) →
`parseKofiAmount` → `qualifiesForSupporterStatus` → sets `profiles.is_supporter`,
`support_since`, `supporter_expires_at` (`calculateSupporterExpiry`) → `checkAndAwardBadges`
(inserts `user_badges`) → Discord notification. Public endpoint, no session.

API needs (if it takes over): signature/token verification, idempotency keyed on
`kofi_transaction_id`, the same expiry arithmetic, badge awarding, and the Discord fan-out — or it
must simply *not* be duplicated, with one owner.

### 7.5 HelixPay

Configured in `.env.example` and `.env.local`, **zero code references**, and its tables were dropped
by migration `0015`. Treat as retired; do not carry the four variables forward.

### 7.6 AI / OpenAI-compatible

Everything funnels through `utils/ai/openai-compatible.ts` (`buildChatCompletionsUrl`,
`sanitizeUpstreamError`) reading `OPENAI_COMPATIBLE_BASE_URL` + `OPENAI_COMPATIBLE_API_KEY`. Three
model knobs with defaults: chat (`OPENAI_COMPATIBLE_MODEL`, default `gpt-4o-mini`), excerpt
(`OPENAI_COMPATIBLE_EXCERPT_MODEL`, default `gpt-4o-mini`), OCR (`OPENAI_COMPATIBLE_OCR_MODEL`,
default `gpt-4o`), plus `BLOG_CHECK_MODEL` for blog review. Consumers:

| Consumer | Route / module | Persists to |
|---|---|---|
| Site-wide chat assistant (streaming, tool-calling) | `app/api/chat/stream/route.ts` → `utils/ai/chat-stream.ts`, `tool-definitions.ts`, `tool-executor.ts` | `chat_conversations`, `chat_messages`, `chat_feedback`, `chat_rate_limits` |
| Menu photo OCR (streaming) | `app/api/ocr/stream/route.ts` → `utils/ai/menu-ocr.ts`, `ocr-stream-client.ts` | `cafe_menu_items`, `menu_item_suggestions` (+ triggers `recalculatePriceLevel`) |
| Blog excerpt + LLM review | `app/api/actions/blog.ts`, `utils/ai/grounds-info.ts` | `blog_posts.excerpt`, `blog_posts.llm_review` |

Chat is gated by `getChatEnabled()` (env override → `feature_flags.chat_enabled` row) and rate-limited
per `session_id` in `chat_rate_limits` (30 uses / 7-day window; **entirely skipped when
`NODE_ENV=development`**). Chat context/crawl drafting state is **client-side module state**
(`utils/chat-context.ts`), so it never crosses to a server.

API needs: all four model knobs, the same base-URL joining and error sanitisation, the same chat
gate + rate-limit semantics, and — if it streams — resumable SSE that matches
`utils/chat-stream-client.ts`.

### 7.7 Cron

A single endpoint, `GET /api/cron/daily` (`app/api/cron/daily/route.ts`), authorized by
`Authorization: Bearer $CRON_SECRET` (or the bare token), running five jobs **sequentially** and
returning `207 Multi-Status` with per-job results if any failed:

1. `check-subscriptions` → expires supporters (`profiles.is_supporter = false`, badge removal) and
   cafe subscriptions (feature retired; the module now only handles supporters).
2. `expire-vouchers` → `discount_campaigns.status = 'expired'` where active and past `end_date`;
   `discount_vouchers.status = 'expired'` where `available|claimed` and past `expires_at`.
3. `hidden-gems` → evaluates the **previous Manila month's** unique `cafe_page_views` visitors per
   hidden-gem cafe, graduates those above `HIDDEN_GEM_VISITOR_THRESHOLD`, stamps
   `hidden_gem_last_evaluated_period` so the month is processed once.
4. `leaderboard-snapshots` → freezes the **previous Manila month** for every region into
   `monthly_leaderboard_snapshots` (guarded by `sliceExists` + the unique index).
5. `system-logs-cleanup` → deletes `system_logs` older than `site_settings.log_retention_days`
   (default 180).

**There is no lock, no job table, and no idempotency beyond per-job guards.** Two callers (Next +
API, or two API replicas) racing this endpoint is a real failure mode: the leaderboard path would
collide on `mls_type_year_month_idx`, and hidden-gem graduation is a read-then-write check.

---

## 8. Where the system assumes a single owner of the data

This is the list of things that silently break or must be explicitly coordinated when a second
application writes the same tables.

### 8.1 Profile creation is a database side effect, and only that

No application code inserts into `profiles`. The row is created by the `on_auth_user_created` trigger
in prod. Consequences: (a) a second app that creates `user` rows gets profiles for free **only in
prod**; (b) in **dev, where the trigger does not exist**, nothing creates them; (c) if the API ever
creates profiles itself it must use `ON CONFLICT (id) DO NOTHING` and replicate the username
uniquification loop, the `passport`/`stats` JSON defaults, and the `created_at`/`updated_at` copy —
or usernames collide at the unique index with a ugly error.

### 8.2 Ten triggers maintain state nobody's application layer knows about

`cafe_rating_stats` (entire table), `profiles.stats.total_reviews` / `total_photos`,
`cafes/profiles/reviews/cafe_menu_items/owner_review_responses.updated_at`, the whole
`avatar_deletion_queue`, and profile deletion. An API that "helpfully" recomputes rating stats after
writing a review will race the trigger and can lose (or double-apply) an update. **Read the trigger,
do not duplicate it.**

Both stats triggers fire **per row** and both re-aggregate the *whole* cafe/user history with a fresh
`SELECT`, so a bulk insert of N reviews on one cafe does O(N²) work. Doing bulk writes from the API
will be materially slower than from the UI (which writes one review at a time).

### 8.3 `updated_at` is owned by triggers, and it is load-bearing

`cafes.updated_at` is forced to `now()` on **every** update and feeds `lastmod` in
`app/sitemap.ts`. Any API write to a cafe row silently re-announces that cafe to search engines.
`backfill-payment-methods.ts` deliberately avoids this by not touching `updated_at` — but it *cannot*
avoid the trigger, which is why that script notes the choice in a comment. There is no
`session_replication_role` trick in use.

### 8.4 Denormalised counters and derived columns maintained in TS

| Field | Maintained by | Risk if a second writer skips it |
|---|---|---|
| `cafes.price_level` | `app/api/actions/price-level.ts:recalculatePriceLevel()` (from `cafe_menu_items.price`) | Price level drifts from the menu; callers are menu-ocr, menu-suggestions, owner actions |
| `profiles.stats.activity_points` / `scout_rank` / `total_scouted` | `app/api/actions/admin.ts:updateUserActivityStats()` | Leaderboard/rank drift |
| `profiles.total_contribution` | contribution logging path | Drift |
| `reviews.likes_count` | app code on like/unlike | Drift (no trigger) |
| `collections.item_count/likes_count/saves_count/views_count`, `cafe_crawls.*` | app code | Drift |
| `discount_campaigns.current_redemptions` | app code | **Oversell** — a voucher can be redeemed past `max_redemptions` if the counter is not incremented inside the same transaction as the redemption log |
| `blog_posts.views_count` | app code | Drift |
| `cafe_visits` uniqueness | DB unique index on the Manila day **and** an app-level pre-check | A racing writer gets a `23505` unique violation the app currently treats as an error; the API must translate it into "already visited today" |
| `reviews` / `review_interactions` | nothing prevents duplicate likes (no unique index) | Two writers can double-like |

### 8.5 `cafes.cafe_rating_stats` vs. the leaderboard, and `profiles.passport` as a second truth

`profiles.passport` jsonb still holds `visited_ids`, `visits`, `favorite_ids`, `wishlist_ids`.
Visits are now read from `cafe_visits` (profile passport page, leaderboards), **but favourites and
wishlist are still read from the JSON only** — there is no table for them — and
`calculateActivityPoints()` still counts visits from `passport.visits`, which `recordVisit()` no
longer updates. So activity points already undercount visits today. A new writer must decide: keep
writing the JSON mirror, or fix the reader. Silently writing only `cafe_visits` makes the drift worse;
writing only the JSON makes the profile page wrong.

### 8.6 `search_vector` has no owner

Both tsvector columns are NULL for every row, unindexed, and read by two queries (§5.1). Whoever
writes `cafes` or `blog_posts` must either start maintaining them (trigger or generated column, one
owner) or stop pretending search works. Doing it in the API while the Next app writes the same rows
would produce a half-indexed corpus.

### 8.7 Sessions, cookies, and two origins

* Better Auth cookie sessions, 7-day expiry, `updateAge` 1 day, **`cookieCache` enabled for 15
  minutes** — a revoked session keeps working from the signed cookie for up to 15 minutes in *every*
  process that trusts that cookie.
* `trustedOrigins` is `[NEXT_PUBLIC_APP_URL]` — **one origin**. An API on `api.grounds.ph` that
  accepts the browser's cookie will be rejected as a cross-origin caller unless it is added.
* No cookie `domain` is configured, so the cookie is host-scoped (not `.grounds.ph`).
* `proxy.ts` (Next 16 middleware) does its **own** raw session lookup — `session.token` with the
  signature stripped (`token.split(".")[0]`) joined to `user` — a third reader of auth state, and a
  hot path on every protected navigation.
* Better Auth's built-in `rateLimit` (100 req/min) is per-process memory: two apps = two independent
  budgets, and a restart resets them.

### 8.8 In-process state that only one process can see

| Location | What | Consequence |
|---|---|---|
| `utils/analytics.ts` | client-side `Map` dedupe (1 hour per cafe) before `POST /api/analytics/page-view` | server-side dedupe does not exist; an API page-view endpoint will inflate `cafe_page_views`, and that table is the hidden-gem input |
| `app/api/actions/notify.ts:667` | module-level `lastCriticalNotification` timestamp | critical Discord alerts are throttled per process; two apps = double alerts |
| `utils/storage/providers/cloudflare-r2.ts:288` | `_instance` singleton | config captured at first use; env changes need a restart |
| `utils/chat-context.ts` | module-level `current` + listener set | browser-only per-tab state; the API cannot share it |
| `utils/chat-rate-limit.ts` | 30/7-day quota in `chat_rate_limits` **skipped entirely in development** | tests and dev will not catch quota bugs; and the read-then-write is not atomic (no `ON CONFLICT DO UPDATE`), so parallel requests can exceed the quota |
| `app/api/actions/weather.ts:38` | `inFlight` promise map | per-process request coalescing only |
| `db/index.ts` | lazy `Pool` singleton, `max` unset | per-process 10 connections by default; two apps double it |

### 8.9 `drizzle.__drizzle_migrations`, `db:push`, and who may migrate

Prod's schema was created by `drizzle-kit push` and the migration journal was baselined afterwards.
Therefore:

* **The API must never run `db:push` or `db:migrate`.** A `push` from a second, slightly divergent
  schema file set is the fastest way to wreck a live database (drizzle-kit happily emits
  `DROP COLUMN`).
* Exactly one deployable owns DDL. If the API needs a column, the Next repo's `db/schema/*.ts` must
  change first, and the change must be applied with an additive, human-approved migration.
* The dev database has no bookkeeping table at all, so `db:migrate` against dev is *destructive*.

### 8.10 Cron and unlockable side effects

The daily job has no lock (§7.7). Whoever owns it must be the only caller. The job also has
observable side effects the API cannot see: badge removal, `profiles.is_supporter` expiry, hidden-gem
graduation (which mutates `cafes` flags and therefore `updated_at` and the sitemap), and log deletion.

### 8.11 Invariants that live only in TypeScript

With **zero CHECK constraints**, every one of these is enforced per-call-site and must be re-enforced
by the API: `reviews.rating ∈ 1..5`; `cafe_menu_items.price ≥ 0`; `discount_vouchers` single-use;
`max_per_user`; `max_redemptions`; `cafe_visits.companions` ≤ 5 and never self; `cafes.owner_ids`
must be real profile ids (no FK on an array); `menu_item_suggestions.target_item_id` (no FK);
`cafes.lat`/`lng` must be inside the Philippines; `cafes.price_level` must agree with the menu;
`is_test` cafes must never be shown publicly (every read path filters it by hand — it is *not* a DB
policy).

### 8.12 Two FK/`NOT NULL` contradictions that will bite on delete

`system_logs.user_id` is `NOT NULL` but the FK is `ON DELETE SET NULL`, and
`voucher_redemption_logs.redeemed_by` is `NOT NULL` with `ON DELETE SET NULL`. Deleting a profile
that has either row raises a not-null violation — from *either* application. Profile deletion today
goes through the `on_auth_user_deleted` trigger (delete `user` → trigger deletes `profiles`), so an
API "delete my account" endpoint must expect this and decide whether to null/redact those rows first.

### 8.13 Practical coordination checklist for the API

1. Read `db/schema/*.ts` as the contract; never `db:push`/`db:migrate`.
2. Assume the ten prod triggers exist. Never write a column a trigger owns (`*_updated_at`,
   `cafe_rating_stats.*`, `profiles.stats.total_reviews/total_photos`, `avatar_deletion_queue`).
3. Let the DB create profiles; or use `ON CONFLICT (id) DO NOTHING` plus the same username rules.
4. Own exactly one cron caller, or add a lock (e.g. `pg_try_advisory_lock`) before either app runs it.
5. Treat `Asia/Manila` as the calendar authority for `cafe_visits`, `monthly_leaderboard_snapshots`,
   hidden-gem periods and any day/month boundary; assert absolute UTC instants in tests.
6. Re-implement the TS invariants (§8.11), including `is_test` filtering and payment-method
   normalisation (`utils/payment-methods.ts`).
7. Reuse the R2 key layout `<logicalBucket>/<path>` and the CDN URL shape, or the Next app's
   URL→key round trip breaks.
8. Decide the owner of every denormalised counter §8.4 — ideally by moving the increment into the
   same statement/transaction and documenting it once.
9. Do not duplicate Discord/Ko-fi/email fan-out. Whichever app performs a state change should emit the
   notification, and only one should.
10. Watch the pool: two apps × instances × default `max: 10` connections.
