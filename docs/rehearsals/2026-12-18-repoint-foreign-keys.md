# Repoint foreign keys from `profiles.id` to `user.id`

- Result: **PASS**
- Applied at: 2026-12-18T16:24:16.199Z
- Target database: `groundsph_rehearsal` at `localhost:5432`, the restored copy of production from `groundsph-prod-20261218T150628Z.sql` (see `docs/rehearsals/2026-12-18-rehearsal-database.md` and `docs/rehearsals/2026-12-18-expand-profile-columns.md`) after the ticket 07 expand; the empty scratch database was not used
- Before: 46 foreign key(s) referenced `profiles`; 4 already referenced `user`
- After: 0 foreign key(s) reference `profiles`; 46 repointed foreign key(s) reference `user` with unchanged actions
- Pre-existing foreign keys referencing `user` (unchanged): 4
- Production was not connected to or modified by this run.

## Before: foreign keys referencing `profiles`

| Old constraint | Table | Column | Referenced | On delete | On update |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `blog_posts_author_id_profiles_id_fk` | `blog_posts` | `author_id` | `profiles.id` | NO ACTION | NO ACTION |
| `blog_posts_rejected_by_profiles_id_fk` | `blog_posts` | `rejected_by` | `profiles.id` | NO ACTION | NO ACTION |
| `blog_reports_reporter_id_profiles_id_fk` | `blog_reports` | `reporter_id` | `profiles.id` | CASCADE | NO ACTION |
| `blog_reports_reviewed_by_profiles_id_fk` | `blog_reports` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `cafe_claims_reviewed_by_profiles_id_fk` | `cafe_claims` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `cafe_claims_user_id_profiles_id_fk` | `cafe_claims` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_crawl_likes_user_id_profiles_id_fk` | `cafe_crawl_likes` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reporter_id_profiles_id_fk` | `cafe_crawl_reports` | `reporter_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reviewed_by_profiles_id_fk` | `cafe_crawl_reports` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `cafe_crawl_saves_user_id_profiles_id_fk` | `cafe_crawl_saves` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_crawls_user_id_profiles_id_fk` | `cafe_crawls` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_edit_suggestions_reviewed_by_profiles_id_fk` | `cafe_edit_suggestions` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `cafe_edit_suggestions_user_id_profiles_id_fk` | `cafe_edit_suggestions` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_menu_items_last_updated_by_profiles_id_fk` | `cafe_menu_items` | `last_updated_by` | `profiles.id` | NO ACTION | NO ACTION |
| `cafe_reports_user_id_profiles_id_fk` | `cafe_reports` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafe_visits_user_id_profiles_id_fk` | `cafe_visits` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `cafes_contributor_id_profiles_id_fk` | `cafes` | `contributor_id` | `profiles.id` | SET NULL | NO ACTION |
| `chat_conversations_user_id_profiles_id_fk` | `chat_conversations` | `user_id` | `profiles.id` | NO ACTION | NO ACTION |
| `chat_feedback_user_id_profiles_id_fk` | `chat_feedback` | `user_id` | `profiles.id` | NO ACTION | NO ACTION |
| `collection_likes_user_id_profiles_id_fk` | `collection_likes` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `collection_saves_user_id_profiles_id_fk` | `collection_saves` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `collections_user_id_profiles_id_fk` | `collections` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `contribution_logs_user_id_profiles_id_fk` | `contribution_logs` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `discount_campaigns_created_by_profiles_id_fk` | `discount_campaigns` | `created_by` | `profiles.id` | CASCADE | NO ACTION |
| `discount_vouchers_user_id_profiles_id_fk` | `discount_vouchers` | `user_id` | `profiles.id` | SET NULL | NO ACTION |
| `events_created_by_profiles_id_fk` | `events` | `created_by` | `profiles.id` | SET NULL | NO ACTION |
| `follow_requests_requester_id_profiles_id_fk` | `follow_requests` | `requester_id` | `profiles.id` | CASCADE | NO ACTION |
| `follow_requests_target_id_profiles_id_fk` | `follow_requests` | `target_id` | `profiles.id` | CASCADE | NO ACTION |
| `mall_cafe_verifications_reviewed_by_profiles_id_fk` | `mall_cafe_verifications` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `mall_cafe_verifications_submitted_by_profiles_id_fk` | `mall_cafe_verifications` | `submitted_by` | `profiles.id` | CASCADE | NO ACTION |
| `menu_item_suggestions_reviewed_by_profiles_id_fk` | `menu_item_suggestions` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `menu_item_suggestions_user_id_profiles_id_fk` | `menu_item_suggestions` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `monthly_leaderboard_snapshots_user_id_profiles_id_fk` | `monthly_leaderboard_snapshots` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `notifications_user_id_profiles_id_fk` | `notifications` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `owner_review_responses_owner_id_profiles_id_fk` | `owner_review_responses` | `owner_id` | `profiles.id` | CASCADE | NO ACTION |
| `owner_verification_requests_reviewed_by_profiles_id_fk` | `owner_verification_requests` | `reviewed_by` | `profiles.id` | NO ACTION | NO ACTION |
| `owner_verification_requests_user_id_profiles_id_fk` | `owner_verification_requests` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `review_interactions_user_id_profiles_id_fk` | `review_interactions` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `reviews_user_id_profiles_id_fk` | `reviews` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `supporter_subscriptions_user_id_profiles_id_fk` | `supporter_subscriptions` | `user_id` | `profiles.id` | SET NULL | NO ACTION |
| `system_logs_user_id_profiles_id_fk` | `system_logs` | `user_id` | `profiles.id` | SET NULL | NO ACTION |
| `user_badges_user_id_profiles_id_fk` | `user_badges` | `user_id` | `profiles.id` | CASCADE | NO ACTION |
| `user_follows_follower_id_profiles_id_fk` | `user_follows` | `follower_id` | `profiles.id` | CASCADE | NO ACTION |
| `user_follows_following_id_profiles_id_fk` | `user_follows` | `following_id` | `profiles.id` | CASCADE | NO ACTION |
| `voucher_redemption_logs_redeemed_by_profiles_id_fk` | `voucher_redemption_logs` | `redeemed_by` | `profiles.id` | SET NULL | NO ACTION |
| `voucher_redemption_logs_user_id_profiles_id_fk` | `voucher_redemption_logs` | `user_id` | `profiles.id` | SET NULL | NO ACTION |

## After: repointed foreign keys referencing `user`

| New constraint | Table | Column | Referenced | On delete | On update |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `blog_posts_author_id_user_id_fk` | `blog_posts` | `author_id` | `user.id` | NO ACTION | NO ACTION |
| `blog_posts_rejected_by_user_id_fk` | `blog_posts` | `rejected_by` | `user.id` | NO ACTION | NO ACTION |
| `blog_reports_reporter_id_user_id_fk` | `blog_reports` | `reporter_id` | `user.id` | CASCADE | NO ACTION |
| `blog_reports_reviewed_by_user_id_fk` | `blog_reports` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_claims_reviewed_by_user_id_fk` | `cafe_claims` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_claims_user_id_user_id_fk` | `cafe_claims` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_likes_user_id_user_id_fk` | `cafe_crawl_likes` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reporter_id_user_id_fk` | `cafe_crawl_reports` | `reporter_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reviewed_by_user_id_fk` | `cafe_crawl_reports` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_crawl_saves_user_id_user_id_fk` | `cafe_crawl_saves` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawls_user_id_user_id_fk` | `cafe_crawls` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_edit_suggestions_reviewed_by_user_id_fk` | `cafe_edit_suggestions` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_edit_suggestions_user_id_user_id_fk` | `cafe_edit_suggestions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_menu_items_last_updated_by_user_id_fk` | `cafe_menu_items` | `last_updated_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_reports_user_id_user_id_fk` | `cafe_reports` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_visits_user_id_user_id_fk` | `cafe_visits` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafes_contributor_id_user_id_fk` | `cafes` | `contributor_id` | `user.id` | SET NULL | NO ACTION |
| `chat_conversations_user_id_user_id_fk` | `chat_conversations` | `user_id` | `user.id` | NO ACTION | NO ACTION |
| `chat_feedback_user_id_user_id_fk` | `chat_feedback` | `user_id` | `user.id` | NO ACTION | NO ACTION |
| `collection_likes_user_id_user_id_fk` | `collection_likes` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `collection_saves_user_id_user_id_fk` | `collection_saves` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `collections_user_id_user_id_fk` | `collections` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `contribution_logs_user_id_user_id_fk` | `contribution_logs` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `discount_campaigns_created_by_user_id_fk` | `discount_campaigns` | `created_by` | `user.id` | CASCADE | NO ACTION |
| `discount_vouchers_user_id_user_id_fk` | `discount_vouchers` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `events_created_by_user_id_fk` | `events` | `created_by` | `user.id` | SET NULL | NO ACTION |
| `follow_requests_requester_id_user_id_fk` | `follow_requests` | `requester_id` | `user.id` | CASCADE | NO ACTION |
| `follow_requests_target_id_user_id_fk` | `follow_requests` | `target_id` | `user.id` | CASCADE | NO ACTION |
| `mall_cafe_verifications_reviewed_by_user_id_fk` | `mall_cafe_verifications` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `mall_cafe_verifications_submitted_by_user_id_fk` | `mall_cafe_verifications` | `submitted_by` | `user.id` | CASCADE | NO ACTION |
| `menu_item_suggestions_reviewed_by_user_id_fk` | `menu_item_suggestions` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `menu_item_suggestions_user_id_user_id_fk` | `menu_item_suggestions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `monthly_leaderboard_snapshots_user_id_user_id_fk` | `monthly_leaderboard_snapshots` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `notifications_user_id_user_id_fk` | `notifications` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `owner_review_responses_owner_id_user_id_fk` | `owner_review_responses` | `owner_id` | `user.id` | CASCADE | NO ACTION |
| `owner_verification_requests_reviewed_by_user_id_fk` | `owner_verification_requests` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `owner_verification_requests_user_id_user_id_fk` | `owner_verification_requests` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `review_interactions_user_id_user_id_fk` | `review_interactions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `reviews_user_id_user_id_fk` | `reviews` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `supporter_subscriptions_user_id_user_id_fk` | `supporter_subscriptions` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `system_logs_user_id_user_id_fk` | `system_logs` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `user_badges_user_id_user_id_fk` | `user_badges` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `user_follows_follower_id_user_id_fk` | `user_follows` | `follower_id` | `user.id` | CASCADE | NO ACTION |
| `user_follows_following_id_user_id_fk` | `user_follows` | `following_id` | `user.id` | CASCADE | NO ACTION |
| `voucher_redemption_logs_redeemed_by_user_id_fk` | `voucher_redemption_logs` | `redeemed_by` | `user.id` | SET NULL | NO ACTION |
| `voucher_redemption_logs_user_id_user_id_fk` | `voucher_redemption_logs` | `user_id` | `user.id` | SET NULL | NO ACTION |

## After: all foreign keys referencing `user` (including unchanged)

| Constraint | Table | Column | Referenced | On delete | On update |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `account_user_id_user_id_fk` | `account` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `apikey_user_id_user_id_fk` | `apikey` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `blog_posts_author_id_user_id_fk` | `blog_posts` | `author_id` | `user.id` | NO ACTION | NO ACTION |
| `blog_posts_rejected_by_user_id_fk` | `blog_posts` | `rejected_by` | `user.id` | NO ACTION | NO ACTION |
| `blog_reports_reporter_id_user_id_fk` | `blog_reports` | `reporter_id` | `user.id` | CASCADE | NO ACTION |
| `blog_reports_reviewed_by_user_id_fk` | `blog_reports` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_claims_reviewed_by_user_id_fk` | `cafe_claims` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_claims_user_id_user_id_fk` | `cafe_claims` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_likes_user_id_user_id_fk` | `cafe_crawl_likes` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reporter_id_user_id_fk` | `cafe_crawl_reports` | `reporter_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawl_reports_reviewed_by_user_id_fk` | `cafe_crawl_reports` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_crawl_saves_user_id_user_id_fk` | `cafe_crawl_saves` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_crawls_user_id_user_id_fk` | `cafe_crawls` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_edit_suggestions_reviewed_by_user_id_fk` | `cafe_edit_suggestions` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_edit_suggestions_user_id_user_id_fk` | `cafe_edit_suggestions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_menu_items_last_updated_by_user_id_fk` | `cafe_menu_items` | `last_updated_by` | `user.id` | NO ACTION | NO ACTION |
| `cafe_reports_user_id_user_id_fk` | `cafe_reports` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafe_visits_user_id_user_id_fk` | `cafe_visits` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `cafes_contributor_id_user_id_fk` | `cafes` | `contributor_id` | `user.id` | SET NULL | NO ACTION |
| `chat_conversations_user_id_user_id_fk` | `chat_conversations` | `user_id` | `user.id` | NO ACTION | NO ACTION |
| `chat_feedback_user_id_user_id_fk` | `chat_feedback` | `user_id` | `user.id` | NO ACTION | NO ACTION |
| `collection_likes_user_id_user_id_fk` | `collection_likes` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `collection_saves_user_id_user_id_fk` | `collection_saves` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `collections_user_id_user_id_fk` | `collections` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `contribution_logs_user_id_user_id_fk` | `contribution_logs` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `discount_campaigns_created_by_user_id_fk` | `discount_campaigns` | `created_by` | `user.id` | CASCADE | NO ACTION |
| `discount_vouchers_user_id_user_id_fk` | `discount_vouchers` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `events_created_by_user_id_fk` | `events` | `created_by` | `user.id` | SET NULL | NO ACTION |
| `follow_requests_requester_id_user_id_fk` | `follow_requests` | `requester_id` | `user.id` | CASCADE | NO ACTION |
| `follow_requests_target_id_user_id_fk` | `follow_requests` | `target_id` | `user.id` | CASCADE | NO ACTION |
| `mall_cafe_verifications_reviewed_by_user_id_fk` | `mall_cafe_verifications` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `mall_cafe_verifications_submitted_by_user_id_fk` | `mall_cafe_verifications` | `submitted_by` | `user.id` | CASCADE | NO ACTION |
| `menu_item_suggestions_reviewed_by_user_id_fk` | `menu_item_suggestions` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `menu_item_suggestions_user_id_user_id_fk` | `menu_item_suggestions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `monthly_leaderboard_snapshots_user_id_user_id_fk` | `monthly_leaderboard_snapshots` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `notifications_user_id_user_id_fk` | `notifications` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `owner_review_responses_owner_id_user_id_fk` | `owner_review_responses` | `owner_id` | `user.id` | CASCADE | NO ACTION |
| `owner_verification_requests_reviewed_by_user_id_fk` | `owner_verification_requests` | `reviewed_by` | `user.id` | NO ACTION | NO ACTION |
| `owner_verification_requests_user_id_user_id_fk` | `owner_verification_requests` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `passkey_user_id_user_id_fk` | `passkey` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `review_interactions_user_id_user_id_fk` | `review_interactions` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `reviews_user_id_user_id_fk` | `reviews` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `session_user_id_user_id_fk` | `session` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `supporter_subscriptions_user_id_user_id_fk` | `supporter_subscriptions` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `system_logs_user_id_user_id_fk` | `system_logs` | `user_id` | `user.id` | SET NULL | NO ACTION |
| `user_badges_user_id_user_id_fk` | `user_badges` | `user_id` | `user.id` | CASCADE | NO ACTION |
| `user_follows_follower_id_user_id_fk` | `user_follows` | `follower_id` | `user.id` | CASCADE | NO ACTION |
| `user_follows_following_id_user_id_fk` | `user_follows` | `following_id` | `user.id` | CASCADE | NO ACTION |
| `voucher_redemption_logs_redeemed_by_user_id_fk` | `voucher_redemption_logs` | `redeemed_by` | `user.id` | SET NULL | NO ACTION |
| `voucher_redemption_logs_user_id_user_id_fk` | `voucher_redemption_logs` | `user_id` | `user.id` | SET NULL | NO ACTION |

## Verification

- Foreign keys still referencing `profiles`: 0
- Repointed set matches the before set by table and column: yes
- Delete and update actions match for every repointed constraint: yes
