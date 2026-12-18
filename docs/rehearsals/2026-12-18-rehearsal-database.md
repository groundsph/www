# Rehearsal database restore — 2026-12-18T14:34:17.548Z

- Result: **PASS**
- Logical backup of production: `groundsph-prod-20261218T143417Z.sql`
- Backup path: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T143417Z.sql`
- Backup SHA-256: `f72f777b27420c52fc5da87373807bd1e5dce3245384af1c772e8912fd8f996c`
- Backup size: 6474630 bytes
- Restored into the rehearsal database from: `groundsph-prod-20261218T143417Z.restore.sql`
- Restore script path: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T143417Z.restore.sql`
- Restore script SHA-256: `202b98c9af88fc69baca9148bf54da0cbaec760ae2085c4b9e00b9a5951141aa`
- Compatibility omission: 3 `pg_attver` column-option statements (unsupported by local PostgreSQL 18; no columns, rows, functions or triggers omitted)
- Backup manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T143417Z.manifest.json`
- Source: production database `groundsph` (PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit)
- Rehearsal target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Scratch database `gph-dev` was not used (it is empty, has no triggers or functions, and has no migration history table)

This is a restore of production, not the empty scratch database: it was created from the
logical backup named above, and its row counts, triggers and functions match the backup
snapshot.

## Verification

- Tables: 57 (34860 rows total)
- Row counts match the backup manifest: yes
- Triggers: 10 match the backup snapshot: yes
- Functions (non-extension, public schema): 15 match the backup snapshot: yes
- Migration history table `drizzle.__drizzle_migrations`: present with 23 rows (backup snapshot had 23)

## Restored row counts

| Table | Rows |
| :--- | ---: |
| `account` | 129 |
| `apikey` | 1 |
| `avatar_deletion_queue` | 0 |
| `badge_definitions` | 13 |
| `blog_posts` | 4 |
| `blog_reports` | 0 |
| `cafe_claims` | 0 |
| `cafe_crawl_items` | 0 |
| `cafe_crawl_likes` | 0 |
| `cafe_crawl_reports` | 0 |
| `cafe_crawl_saves` | 0 |
| `cafe_crawls` | 0 |
| `cafe_edit_suggestions` | 15 |
| `cafe_menu_items` | 262 |
| `cafe_page_views` | 4815 |
| `cafe_rating_stats` | 18 |
| `cafe_reports` | 0 |
| `cafe_stories` | 0 |
| `cafe_visits` | 86 |
| `cafes` | 117 |
| `cafes_payment_methods_backup_20261008` | 113 |
| `chat_conversations` | 53 |
| `chat_feedback` | 0 |
| `chat_messages` | 170 |
| `chat_rate_limits` | 27 |
| `collection_likes` | 3 |
| `collection_saves` | 0 |
| `collections` | 2 |
| `contribution_logs` | 216 |
| `discount_campaigns` | 0 |
| `discount_vouchers` | 0 |
| `events` | 0 |
| `feature_flags` | 1 |
| `featured_schedules` | 1 |
| `follow_requests` | 0 |
| `inventory_items` | 0 |
| `inventory_restock_history` | 0 |
| `mall_cafe_verifications` | 0 |
| `menu_item_suggestions` | 53 |
| `monthly_leaderboard_snapshots` | 1541 |
| `monthly_leaderboard_snapshots_backup_20261119` | 26373 |
| `notifications` | 1 |
| `owner_review_responses` | 0 |
| `owner_verification_requests` | 0 |
| `passkey` | 3 |
| `profiles` | 126 |
| `review_interactions` | 6 |
| `reviews` | 18 |
| `session` | 205 |
| `site_settings` | 0 |
| `supporter_subscriptions` | 0 |
| `system_logs` | 25 |
| `user` | 126 |
| `user_badges` | 130 |
| `user_follows` | 23 |
| `verification` | 184 |
| `voucher_redemption_logs` | 0 |
