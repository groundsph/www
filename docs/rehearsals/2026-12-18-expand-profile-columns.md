# Expand profile columns on `user` — rehearsal and backfill

- Result: **PASS**
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup path: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Backup size: `6474769` bytes
- Restore script: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.restore.sql` (SHA-256 `2dcbdf24cf52fea2bbb67b594c3b06e6842c31211534905159ff49debdbf2a82`)
- Backup manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Rehearsal database: `localhost:5432/groundsph_rehearsal`, recreated from the backup above with `bun run scripts/rehearsal-database.ts --no-report`
- Rehearsal restore verification: 57 tables, 10 triggers, 15 functions, 23 `drizzle.__drizzle_migrations` rows, row counts matching the backup manifest
- Rehearsal apply: `DATABASE_URL="$REHEARSAL_DATABASE_URL" bun run scripts/expand-profile-columns.ts --apply`
- Production apply (only after the rehearsal run and tests were green): `DATABASE_URL="$PRODUCTION_DATABASE_URL" bun run scripts/expand-profile-columns.ts --apply`
- Scratch database `gph-dev` was not used.

The expand step is additive and was applied by diffing the TypeScript Drizzle schema against the live
database (`scripts/expand-profile-columns.ts` applies only the `user` profile-column diff); the partial
migration journal was not replayed. `profiles` and its two triggers were left in place.

## Rehearsal run output

```text
$ DATABASE_URL="$REHEARSAL_DATABASE_URL" bun run scripts/expand-profile-columns.ts
Target database: groundsph_rehearsal
Missing user profile columns: 12 (username, bio, is_supporter, support_since, supporter_expires_at, total_contribution, profile_completed, is_private, passport, stats, moderator_regions, dietary_allergens)
Username unique constraint present: no
Dry run — pass --apply to add the columns and backfill.

$ DATABASE_URL="$REHEARSAL_DATABASE_URL" bun run scripts/expand-profile-columns.ts --apply
Target database: groundsph_rehearsal
Missing user profile columns: 12 (username, bio, is_supporter, support_since, supporter_expires_at, total_contribution, profile_completed, is_private, passport, stats, moderator_regions, dietary_allergens)
Username unique constraint present: no
Added 12 profile column(s) to "user".
Users: 126 · Profiles: 126 · Users without a profile: 0 · Mismatched rows: 126
Applied schema expansion and backfill to 126 account(s); verified 0 mismatched rows and a unique username.
```

## Verification after backfill (rehearsal and production)

- `user` rows: `126`; `profiles` rows: `126`; users without a profile: `0`
- Mismatched rows across all mapped columns (`username`, `name`/`display_name`,
  `image`/`avatar_url`, `bio`, `role`, `is_supporter`, `support_since`,
  `supporter_expires_at`, `total_contribution`, `profile_completed`, `is_private`,
  `passport`, `stats`, `moderator_regions`, `dietary_allergens`): `0`
- `username` values: `126` populated, `126` distinct, unique constraint `user_username_unique` present
- Roles after reconciliation: `admin` 3, `moderator` 2, `user` 121
- Triggers unchanged on both tables: `user.on_auth_user_created`,
  `user.on_auth_user_deleted` and `profiles.set_updated_at_profiles`,
  `profiles.trigger_queue_avatar_deletion`

## Column mapping and duplicated fields

| `user` column | `profiles` source |
| :--- | :--- |
| `username` | `username` |
| `name` | `display_name` |
| `image` | `avatar_url` |
| `bio` | `bio` |
| `role` | `role` |
| `is_supporter` | `is_supporter` |
| `support_since` | `support_since` |
| `supporter_expires_at` | `supporter_expires_at` |
| `total_contribution` | `total_contribution` |
| `profile_completed` | `profile_completed` |
| `is_private` | `is_private` |
| `passport` | `passport` |
| `stats` | `stats` |
| `moderator_regions` | `moderator_regions` |
| `dietary_allergens` | `dietary_allergens` |

`display_name` and `avatar_url` are not added to `user`; they map onto Better Auth's own `name` and
`image` fields. New accounts are populated by the shared auth configuration's user-create hook
(`lib/auth-config.ts`), using the same username and default profile rules as the `handle_new_user`
trigger, while the trigger still creates the `profiles` row.
