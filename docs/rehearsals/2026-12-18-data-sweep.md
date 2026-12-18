# Shared-invariants data sweep

- Database: `groundsph_rehearsal`
- Rules evaluated: 28
- Total findings: 2
- Restored-copy artefact: `groundsph-prod-20261218T150628Z.sql`
- Artefact path: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.sql`
- Artefact SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Backup manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`

Reproducible: running the same sweep against the same database state produces
the same counts, rows and details, in the same order.

## Rule summary

| Rule | Findings | Description |
| :--- | ---: | :--- |
| `user_role_invalid` | 0 | user.role is null or outside the four roles (user, writer, moderator, admin) |
| `review_rating_out_of_range` | 0 | reviews.rating is outside the accepted 1..5 range |
| `menu_item_price_negative` | 0 | cafe_menu_items.price is null or negative |
| `menu_item_allergen_invalid` | 0 | cafe_menu_items.allergens contains a token outside the closed Big 9 vocabulary |
| `profile_dietary_allergen_invalid` | 0 | profiles.dietary_allergens contains a token outside the closed Big 9 vocabulary |
| `cafe_gallery_too_large` | 1 | cafes.gallery carries more than 12 images |
| `cafe_coordinates_outside_philippines` | 1 | cafes.lat/lng fall outside the Philippines bounding box |
| `cafe_required_location_missing` | 0 | a non-hidden-gem cafe is missing coordinates or an address |
| `cafe_owner_orphan` | 0 | cafes.owner_ids names a profile that does not exist |
| `cafe_price_level_drift` | 0 | cafes.price_level disagrees with the average of its available menu items (>= 5 items) |
| `menu_suggestion_target_orphan` | 0 | menu_item_suggestions.target_item_id points at a menu item that does not exist |
| `visit_too_many_companions` | 0 | cafe_visits.companions carries more than 5 people |
| `visit_companion_is_self` | 0 | cafe_visits.companions includes the visiting user |
| `visit_companion_unknown` | 0 | cafe_visits.companions names a profile that does not exist |
| `discount_campaign_invalid` | 0 | discount_campaigns has an invalid redemption cap, per-user cap, discount value or date range |
| `discount_campaign_redemptions_drift` | 0 | discount_campaigns.current_redemptions disagrees with its redemption log count |
| `discount_campaign_oversold` | 0 | discount_campaigns has more redemptions than max_redemptions |
| `discount_voucher_redeemed_twice` | 0 | a discount voucher has more than one redemption log |
| `discount_max_per_user_exceeded` | 0 | a user holds more claimed/redeemed vouchers than the campaign's max_per_user |
| `review_likes_count_drift` | 0 | reviews.likes_count disagrees with the like rows in review_interactions |
| `review_duplicate_like` | 0 | a user has more than one like row on the same review |
| `collection_likes_count_drift` | 0 | collections.likes_count disagrees with its collection_likes rows |
| `collection_item_count_drift` | 0 | collections.item_count disagrees with the length of items |
| `collection_saves_count_drift` | 0 | collections.saves_count disagrees with its collection_saves rows |
| `cafe_crawl_likes_count_drift` | 0 | cafe_crawls.likes_count disagrees with its cafe_crawl_likes rows |
| `cafe_crawl_item_count_drift` | 0 | cafe_crawls.item_count disagrees with its cafe_crawl_items rows |
| `cafe_crawl_saves_count_drift` | 0 | cafe_crawls.saves_count disagrees with its cafe_crawl_saves rows |
| `cafe_multiple_showcase_items` | 0 | a cafe has more than one menu item marked as the single showcase item |

## Findings

### `cafe_gallery_too_large` — 1

- `e6b13cc9-44ac-4c82-9ca7-c0fb06e086fe`: `{"gallery_count":13,"max_gallery":12}`

### `cafe_coordinates_outside_philippines` — 1

- `053ea57b-5546-4a08-9a69-a8b83a521ea5`: `{"lat":10.328257,"lng":483.90964}`
