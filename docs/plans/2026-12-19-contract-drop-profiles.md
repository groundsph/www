# Contract step: drop `profiles`, its triggers, `auth.users`, the dead functions and `vector`

**Ticket:** 18 — Contract: drop `profiles` and its triggers, the empty `auth.users`, the dead functions, the unused extension
**Spec:** `docs/superpowers/specs/2026-12-11-identity-migration.md` (Migration & Rollback)
**ADR:** `docs/adr/0005-profiles-collapse-into-better-auth-user.md`
**Status:** Human-approved for DEV execution only (production execution deferred)

## Approval and scope

The destructive statements in `docs/migrations/2026-12-19-contract-drop-profiles.sql`
are approved for the **DEV database only** — the `.env.local` `DATABASE_URL` whose
pathname is exactly `dev` (host `100.123.182.127:6001`, database `dev`).

**Production execution (`groundsph`, port 6000) is explicitly deferred** until the
website is deployed with the cutover. Production must not be connected to or
modified by this ticket's execution. `scripts/contract-drop-profiles.ts` refuses
any target whose pathname is not exactly `dev` before connecting.

The migration journal is a partial record and is not replayed. Every statement is
explicit reviewed SQL, executed in one transaction with `ON_ERROR_STOP`.

## Object inventory (verified on the target databases)

Verified against the rehearsal copy restored from production backup
`groundsph-prod-20261218T150628Z.restore.sql` (after ticket 07 expand and ticket 08
repoint: 0 foreign keys targeting `profiles`) and against the DEV database `dev`.

### Objects to drop

| Object | Kind | Where it attaches / notes | Production / rehearsal | DEV `dev` |
| :--- | :--- | :--- | :--- | :--- |
| `public.profiles` | table | 18 columns, 126 rows on prod/rehearsal, 0 rows on dev; constraints `profiles_pkey`, `profiles_username_unique`, `profiles_display_name_not_null`, `profiles_id_not_null`, `profiles_username_not_null`; indexes `profiles_pkey`, `profiles_username_unique`; triggers `set_updated_at_profiles` and `trigger_queue_avatar_deletion` drop with the table | present | present (0 rows) |
| `on_auth_user_created` | trigger on `public."user"` | AFTER INSERT, executes `public.handle_new_user()` | present | absent |
| `public.handle_new_user()` | function | inserts the `profiles` row | present | absent |
| `on_auth_user_deleted` | trigger on `public."user"` | AFTER DELETE, executes `public.handle_user_deleted()` | present | absent |
| `public.handle_user_deleted()` | function | deletes the `profiles` row | present | absent |
| `auth.users` | table | empty Supabase leftover (0 rows); constraints `users_pkey`, `users_role_check`, `users_id_not_null`; index `users_pkey`; no triggers | present (0 rows) | absent |
| `public.admin_get_stats()` | function | dead Supabase function reading `auth.users`/`storage.objects`; not called by code or triggers | present | absent |
| `public.get_admin_stats()` | function | second dead Supabase statistics function reading `auth.users`/`storage.objects`; not called by code or triggers | present | absent |
| `vector` | extension | schema `public`, version `1.0.0`; verified no `vector`/`halfvec`/`sparsevec` table columns, no vector indexes, and no non-extension dependants; dropped with `DROP EXTENSION` (no CASCADE) | present | absent |

The triggers `set_updated_at_profiles` and `trigger_queue_avatar_deletion`, and their
constraints/indexes listed above, are removed by dropping `public.profiles`. Their
functions `update_updated_at_column()` (shared with `cafes`/`reviews`) and
`queue_avatar_deletion()` (now unreferenced) are **not** dropped by this ticket.

### Survivor adaptation before the drop

`public.update_user_stats()` is a surviving trigger function attached to `reviews`
(`on_review_change_update_user_stats`, ADR 0006). In production it merged
`profiles.stats`. The SQL replaces its body first, pointing the merge at
`public."user".stats` (same shape; `profiles.stats` moved unchanged to `user.stats`
in ticket 07). The `DO` block is a no-op where the function is absent (DEV `dev`).

### Objects explicitly not dropped

- `public.update_updated_at_column()` — still used by `cafes` and `reviews`.
- `public.queue_avatar_deletion()` — its trigger is removed with `profiles`; the
  function is not named by this ticket and is left in place (unreferenced).
- `public.update_user_stats()` — retained, repointed to `"user"` as above.
- `auth` schema — only `auth.users` is dropped; the schema itself is out of scope.
- `extensions` schema, `uuid-ossp` and `pg_trgm` — out of scope.

## Preconditions

1. Apply only to DEV (`dev`) for now. Production execution is deferred.
2. On the target, 0 foreign keys target `public.profiles` (`pg_constraint`) —
   asserted by the script before beginning.
3. Ticket 07 expand and ticket 08 repoint are applied: `user` carries the profile
   columns and all 46 FKs point at `user.id`.
4. A logical backup of the target exists immediately before applying.

## Reviewed SQL

Executable file: `docs/migrations/2026-12-19-contract-drop-profiles.sql`.

```sql
-- 1. Repoint the surviving update_user_stats() trigger body from profiles.stats
--    to "user".stats (conditional: no-op where the function is absent).
DO $update_user_stats$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'update_user_stats'
    ) THEN
        EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.update_user_stats()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
AS $body$
DECLARE
    target_user_id UUID;
    new_total_photos INTEGER;
    new_total_reviews INTEGER;
BEGIN
    target_user_id := COALESCE(NEW.user_id, OLD.user_id);
    SELECT COALESCE(SUM(jsonb_array_length(to_jsonb(images))), 0)
    INTO new_total_photos FROM public.reviews
    WHERE user_id = target_user_id AND status = 'published' AND images IS NOT NULL;
    SELECT COUNT(*) INTO new_total_reviews FROM public.reviews
    WHERE user_id = target_user_id AND status = 'published';
    UPDATE public."user"
    SET stats = COALESCE(stats, '{}'::jsonb) || jsonb_build_object(
        'total_photos', new_total_photos,
        'total_reviews', new_total_reviews
    )
    WHERE id = target_user_id;
    RETURN NULL;
END;
$body$;
$fn$;
    END IF;
END
$update_user_stats$;

-- 2. The two triggers that kept profiles in step, and their functions.
DROP TRIGGER IF EXISTS on_auth_user_created ON public."user";
DROP TRIGGER IF EXISTS on_auth_user_deleted ON public."user";
DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.handle_user_deleted();

-- 3. The shadow table (constraints, indexes, its two triggers drop with it).
DROP TABLE IF EXISTS public.profiles;

-- 4. The two dead Supabase statistics functions.
DROP FUNCTION IF EXISTS public.admin_get_stats();
DROP FUNCTION IF EXISTS public.get_admin_stats();

-- 5. The empty Supabase authentication table.
DROP TABLE IF EXISTS auth.users;

-- 6. The unused pgvector extension.
DROP EXTENSION IF EXISTS vector;
```

## Execution

DEV only:

```sh
# dry run / inventory
DATABASE_URL="$DEV_DATABASE_URL" bun run scripts/contract-drop-profiles.ts
# required immediately before: logical backup of dev in ~/groundsph-backups
DATABASE_URL="$DEV_DATABASE_URL" bun run scripts/contract-drop-profiles.ts --apply
```

The script parses `DATABASE_URL`, refuses any database whose pathname is not
exactly `dev` before connecting, runs the SQL in one transaction, verifies the
after-state (profiles/auth.users/dropped triggers/functions/extension absent,
`user` profile columns present, no remaining `profiles` reference in
`update_user_stats`) and commits only when all checks pass.

Rehearsal only: apply the same SQL file to a temporary local copy of the restored
production database with `psql --single-transaction --set=ON_ERROR_STOP=1 -f
docs/migrations/2026-12-19-contract-drop-profiles.sql` (or let the rehearsal
script run it), then drop the temporary database.

## Rollback

Restore the logical backup taken immediately before the drop. On dev/dev
rehearsal the backup restores the pre-drop tables, triggers, functions and
extension exactly. On production the same backup is the rollback path.

## Verification after the drop

- Query `to_regclass('public.profiles')`, `to_regclass('auth.users')`,
  `pg_extension` for `vector`, `pg_trigger` on `"user"` and `pg_proc` for the four
  dropped functions: all absent.
- `"user"` still carries the profile columns and the role CHECK constraint, with
  its rows intact; all 46 previous foreign keys still reference `"user"`.
- Full API suite (`cd api && DATABASE_URL=... bun run test`) green.
- Differential harness green against the dropped rehearsal copy.
- Website sign-in and profile resolution work with the create hook
  (`lib/auth-config.ts` → `utils/auth/profile-provisioning.ts`) populating
  `"user"` rows, without any `profiles` table.
