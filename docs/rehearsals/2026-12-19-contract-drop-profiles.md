# Contract step: drop `profiles`, triggers, `auth.users`, dead functions and `vector`

- Result: **PASS (DEV execution only; production execution deferred)**
- Human-approved plan: `docs/plans/2026-12-19-contract-drop-profiles.md`
- Reviewed destructive SQL: `docs/migrations/2026-12-19-contract-drop-profiles.sql`
- Apply script: `scripts/contract-drop-profiles.ts` (refuses any database whose pathname is not exactly `dev`)
- Approval scope: destructive execution approved for **DEV only** — `.env.local`
  `DATABASE_URL` host `100.123.182.127:6001`, database `dev`. The **production database
  `groundsph` (port 6000) was not connected to or modified**. Production execution is
  explicitly **deferred** until after the website is deployed with the cutover.

## Backup immediately before the dev drop

- Path: `/Users/adrianbonpin/groundsph-backups/dev/groundsph-dev-20261219T134924Z.sql`
- SHA-256: `8b70af00a0fa1936ee26e5dc323f1c8d48bf9b7790b0d250ced46a8a573664a7`
- Bytes: `948280`
- Manifest: `/Users/adrianbonpin/groundsph-backups/dev/groundsph-dev-20261219T134924Z.manifest.json`
- Source: DEV database `dev` (PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu)
- Captured state: 76 tables (`profiles` 0 rows, `user` 198 rows), 11 triggers, 16 functions,
  41 migration history rows (see manifest for full row counts).
- Location note: stored in the `dev/` subdirectory so the root `~/groundsph-backups/*.manifest.json`
  lookup (`findLatestManifest`) continues to resolve the restored-production manifest used by the
  differential harness and rehearsal tests.

## Rehearsal (before the dev drop)

- Source restored copy: local `groundsph_rehearsal`, restored from production backup
  `groundsph-prod-20261218T150628Z.restore.sql`
  (`docs/rehearsals/2026-12-18-rehearsal-database.md`), with ticket 07 expand and ticket 08 repoint
  applied (126 `user` rows, 126 `profiles` rows, 0 FKs targeting `profiles`, all 46 moved to `user.id`).
- Temporary rehearsal database: `localhost:5432/groundsph_contract_rehearsal` (timezone UTC),
  cloned from `groundsph_rehearsal`; current additive API migrations `0031`–`0037` applied so the
  branch schema matches the API suite.
- Drop applied with the reviewed SQL in a single transaction
  (`psql --single-transaction --set=ON_ERROR_STOP=1 -f docs/migrations/2026-12-19-contract-drop-profiles.sql`).
- Before/after inventory on the rehearsal copy:

```text
BEFORE:
  public.profiles.set_updated_at_profiles -> update_updated_at_column
  public.profiles.trigger_queue_avatar_deletion -> queue_avatar_deletion
  public.user.on_auth_user_created -> handle_new_user
  public.user.on_auth_user_deleted -> handle_user_deleted
  functions: public.admin_get_stats, public.get_admin_stats, public.handle_new_user,
             public.handle_user_deleted, public.queue_avatar_deletion, public.update_user_stats
  extensions: pg_trgm, plpgsql, uuid-ossp, vector
  auth.users rows: 0; FKs referencing profiles: 0
AFTER:
  to_regclass('public.profiles') = ABSENT
  to_regclass('auth.users') = ABSENT
  vector extension = ABSENT
  user rows: 126 · user columns: 32
  remaining functions include public.queue_avatar_deletion (retained, unreferenced) and
  public.update_user_stats (retained, body now updates public."user".stats; 0 occurrences of "profiles")
  remaining FK constraints referencing user: 59 (46 repointed + 13 pre-existing/new-schema)
```

### Objects dropped

On the rehearsal copy restored from production:

1. `public.profiles` (18 columns, 126 rows) with constraints `profiles_pkey`,
   `profiles_username_unique`, `profiles_display_name_not_null`, `profiles_id_not_null`,
   `profiles_username_not_null`; indexes `profiles_pkey`, `profiles_username_unique`; and its
   triggers `set_updated_at_profiles` (function `update_updated_at_column`) and
   `trigger_queue_avatar_deletion` (function `queue_avatar_deletion`), which drop with the table.
2. Trigger `on_auth_user_created` on `public."user"` and function `public.handle_new_user()`.
3. Trigger `on_auth_user_deleted` on `public."user"` and function `public.handle_user_deleted()`.
4. Table `auth.users` (0 rows) with constraints `users_pkey`, `users_role_check`,
   `users_id_not_null` and index `users_pkey`.
5. Dead Supabase functions `public.admin_get_stats()` and `public.get_admin_stats()` (both read
   `auth.users` / `storage.objects`; no code or trigger callers).
6. Extension `vector` (schema `public`, version `1.0.0`; verified no vector/halfvec/sparsevec
   table columns, no vector indexes, and dropped with `DROP EXTENSION` without CASCADE).

On the DEV database `dev` at drop time:

- Dropped: `public.profiles` (0 rows) with constraints `profiles_pkey`,
  `profiles_username_unique`, `profiles_display_name_not_null`, `profiles_id_not_null`,
  `profiles_username_not_null` and indexes `profiles_pkey`, `profiles_username_unique`.
  DEV carried no triggers on `profiles`.
- Absent on DEV (verified before drop; no statement needed): `on_auth_user_created`,
  `on_auth_user_deleted`, `handle_new_user()`, `handle_user_deleted()`, `auth.users`,
  `admin_get_stats()`, `get_admin_stats()`, `update_user_stats()`, and the `vector` extension.
- Surviving `"user"` after drop: columns present (32 including `username`, `bio`, `dietary_allergens`,
  `passport`, `stats`), `user_role_check` present, following `user` FK constraints intact.

### Survivor adaptation

`public.update_user_stats()` (trigger `on_review_change_update_user_stats` on `reviews`, ADR 0006)
was repointed in the plan SQL from `public.profiles.stats` to `public."user".stats` before the drop,
so review-triggered stats maintenance continues without the shadow table. On DEV this function was
absent and the conditional statement was a no-op.

Not dropped (outside ticket scope): `update_updated_at_column()` (still shared by `cafes`/`reviews`),
`queue_avatar_deletion()` (trigger removed with `profiles`; function is now unreferenced), the `auth`
schema itself, `uuid-ossp`, `pg_trgm`, and the `extensions` schema.

## Rehearsal verification evidence

- **Differential harness**: `docs/rehearsals/2026-12-19-contract-drop-profiles-differential.md`
  — **PASS 7/7** operations against `groundsph_contract_rehearsal` after the drop, verified against
  the post-drop rehearsal manifest `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.contract-rehearsal.json`
  (derived from `groundsph-prod-20261218T150628Z.manifest.json`; 71 tables, 17 triggers,
  27 functions, 35 migration history rows).
- **Full API suite**: 297 pass, 0 fail (7279 expect calls, 50 files) against
  `groundsph_contract_rehearsal_schema` — a schema-only clone of the dropped rehearsal copy
  (`pg_dump --schema-only`, same DDL/triggers/functions, UTC timezone, zero rows; the data copy's
  production rows collide with tests' global list assertions, a pre-existing test-data sensitivity).
- **Website sign-in and profile resolution** against the dropped rehearsal copy:

```text
sign-up: 200 user=b44422f2-461d-40d4-bd75-06823e603088
create hook: username=contract1797688125577725696 name=Contract Check role=user private=false completed=false supporter=false
defaults: stats={"scout_rank":"novice","total_photos":0,"total_reviews":0,"total_scouted":0,"activity_points":0} passport={"visited_ids":[],"favorite_ids":[],"wishlist_ids":[],"favorite_region":""}
sign-in: 200 cookie=__Secure-better-auth.session_token session_user=b44422f2-461d-40d4-bd75-06823e603088
website profile: id=b44422f2-461d-40d4-bd75-06823e603088 username=contract1797688125577725696 display_name=Contract Check role=user is_private=false
```

Both temporary rehearsal databases were dropped afterwards.

## DEV apply and verification

- Dry run on dev:
  `Target database: dev · profiles table=profiles · auth.users=absent · vector=absent · user triggers=[] · profiles triggers=[] · functions=[] · FKs referencing profiles=0`
- Script refusal checks:
  - against `groundsph_contract_rehearsal`: refused (`this script only targets the DEV database ("dev")`)
  - against `postgresql://...:6000/groundsph`: refused before connecting
- Apply on dev (`DATABASE_URL="$DEV_URL" bun run scripts/contract-drop-profiles.ts --apply`):

```text
Target database: dev
Before: profiles table=profiles · auth.users=absent · vector=absent
Before: user triggers=[] · profiles triggers=[] · functions=[] · FKs referencing profiles=0
After: profiles table=absent · auth.users=absent · vector=absent
After: user triggers=[] · profile triggers=[] · functions=[]
Applied contract drop SQL to dev; after-state verified.
```

- Post-drop dev queries: `to_regclass('public.profiles')` = ABSENT, `to_regclass('auth.users')` =
  ABSENT, `vector` = ABSENT, dropped triggers/functions absent; `"user"` intact (32 columns,
  `user_role_check` present, 63 FK constraints referencing `user` across the current dev schema).
- **Full API suite against dev after drop**: 297 pass, 0 fail (7279 expect calls, 50 files);
  `cd api && bun run typecheck` pass; `bun run openapi:check` pass
  (`OpenAPI document is current.`).
  After merging the advanced `feat/api` tip (`d6a97098`, search + saved-lists/visits), the suite
  grew to 310 tests: 309 pass, 1 transient timeout in
  `entitlements > a revoked or expired entitlement is reflected in the read` on the remote dev DB;
  rerunning that file isolated passed 6/6. `typecheck` and `openapi:check` still pass.
  Root suite after merge: 1848 pass, 0 fail; `bun lint` 0 errors; `tsc --noEmit` and
  `bun run build` pass.
- **Differential harness against post-drop dev**: 7/7 pass before the merge, 8/8 pass after
  merging `feat/api` (adds the saved-lists operation) —
  `docs/rehearsals/2026-12-19-contract-drop-profiles-dev-differential.md`. The differential CLI
  target guard intentionally refuses a database named `dev` (ticket 27); the post-drop dev smoke
  invokes the same `runDifferential`/`operations` harness against `DATABASE_URL` = dev.
- **Website sign-in and profile resolution** on dev after drop:

```text
dev sign-up: 200 user=a64b5732-9299-4d30-9899-814f4f512fab username=devcontract1797689275377688673 name=Dev Contract Check role=user
dev sign-in: 200 cookie=__Secure-better-auth.session_token session_user=a64b5732-9299-4d30-9899-814f4f512fab
dev website profile: id=a64b5732-9299-4d30-9899-814f4f512fab username=devcontract1797689275377688673 display_name=Dev Contract Check role=user is_private=false
```

- Deployed API probe after the dev drop: `GET https://api.grounds.ph/healthz` → `{"status":"ok"}`,
  `GET https://api.grounds.ph/readyz` → `{"status":"ready"}`.

## Trigger duties accounted for

The two removed auth triggers' duties:

- **Profile creation**: `on_auth_user_created` / `handle_new_user()` is replaced by the Better Auth
  user-create hook in **`lib/auth-config.ts`** (`databaseHooks.user.create.after` → 
  `profileFieldsForNewUser()` in **`utils/auth/profile-provisioning.ts`**), which populates the
  profile columns on `user` (`username`, defaults for `passport`/`stats`, etc.). Verified by the
  sign-up checks above and `lib/__tests__/profile-create-hook.test.ts`.
- **Profile deletion**: `on_auth_user_deleted` / `handle_user_deleted()` only deleted the shadow
  `profiles` row; with the table gone there is no second row to delete. The dead `profiles` delete
  branch was removed from `api/src/account/repository.ts`; account rows remain keyed by `user.id`
  with foreign keys pointing at `user`.

## Repository references removed / confirmed clean

- Removed legacy scripts: `scripts/setup-profile-trigger.ts`,
  `scripts/setup-profile-delete-trigger.ts`.
- Removed obsolete expand scripts/helpers and their test:
  `scripts/expand-profile-columns.ts`, `utils/database/profile-expansion.ts`,
  `utils/database/__tests__/profile-expansion.test.ts`; updated
  `lib/__tests__/profile-create-hook.test.ts` to assert profile columns on `user` only.
- Removed `profiles` from `db/schema/tables.ts`; updated tests that imported `profiles` from the
  Drizzle schema to assert table names instead (`api/` and root tests).
- Updated `utils/database/sweep.ts` rules to read `user` instead of `profiles`; updated the sweep
  test; removed the dead `profiles` deletion branch in `api/src/account/repository.ts`; updated
  comments in `utils/database/user-summary.ts` / `utils/auth/profile-provisioning.ts`; removed
  `admin_get_stats`/`get_admin_stats` entries from `utils/types/database.types.ts`; removed the
  dropped profile trigger expectation from `utils/database/__tests__/invariants.test.ts`.
- Repo grep confirms no executable application/schema/script code queries or writes any dropped
  object. Remaining mentions are intentional: the new plan/SQL/apply script/this report, historical
  docs/rehearsals, the completed ticket-08 repoint tooling and its fixture/tests (catalog lookups
  returning zero rows after the drop), and cutover/type guard tests that assert `profiles` is absent.
- Final checks: `bun lint` 0 errors (85 pre-existing warnings), `node_modules/.bin/tsc --noEmit`
  pass, `bun run build` pass, root `bun run test` 1848 pass / 0 fail, API typecheck/test/openapi
  pass as above.

## Production execution deferred

Production (`groundsph`, port 6000) was **not** connected to or modified. The production drop,
including a fresh logical backup immediately before it and production after-state verification,
remains deferred until after the website is deployed with the cutover, per the human-approved scope.
The first ticket criterion ("No table, trigger, function or extension named in this ticket exists
afterwards") is evidenced on DEV/rehearsal only; production-side execution is intentionally pending.
