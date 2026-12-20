# Better Auth 1.7 api-key rename: `apikey.user_id` → `config_id` / `reference_id`

**Spec:** `docs/superpowers/specs/2026-12-11-identity-migration.md` (Dependency upgrades this
depends on) · `docs/superpowers/specs/2026-12-11-api-platform.md` (Technology)
**Status:** Human-approved for DEV execution only; production execution deferred
**Date:** 2026-12-20

## Preconditions verified on DEV

- `account` duplicate `(provider_id, account_id)` check returned zero rows (Better Auth 1.7 rejects
  a lookup matching more than one row).
- Better Auth 1.7.30 (`@better-auth/api-key@1.7.30`) requires `apikey.config_id` (required, default
  `"default"`) and `apikey.reference_id` (required); `user_id` is no longer part of the plugin
  schema.
- Never pin Better Auth 1.7.0–1.7.2 (required `account.issuer`, removed in 1.7.3).

## Multi-step plan

1. **Expand (additive, `drizzle/migrations/0046_apikey_reference_id.sql`, journal idx 43,
   `when` 1797706000000):**
   - `ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "config_id" text DEFAULT 'default' NOT NULL`;
   - `ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "reference_id" text`;
   - `ALTER TABLE "apikey" ALTER COLUMN "user_id" DROP NOT NULL` — transitional dual-write: the old
     Better Auth 1.4 writes still supply `user_id`; the new 1.7 writes do not until retirement.
2. **Backfill (same migration):**
   - `UPDATE "apikey" SET "reference_id" = "user_id"::text WHERE "reference_id" IS NULL`;
   - `ALTER TABLE "apikey" ALTER COLUMN "reference_id" SET NOT NULL`;
   - add `apikey_config_id_idx` and `apikey_reference_id_idx`.
3. **OAuth provider/JWT tables (additive, `drizzle/migrations/0047_oauth_provider_v17.sql`, journal
   idx 44, `when` 1797707000000):**
   - create `jwks` and the Better Auth 1.7 OAuth provider tables (`oauth_provider_client`,
     `oauth_provider_resource`, `oauth_provider_client_resource`, `oauth_provider_refresh_token`,
     `oauth_provider_access_token`, `oauth_provider_consent`, `oauth_provider_client_assertion`).
   - The legacy 1.4 tables (`oauth_application`, `oauth_access_token`, `oauth_consent`) are empty and
     left untouched for a separate approved retirement.
4. **Contract / retirement (reviewed SQL,
   `docs/migrations/2026-12-20-retire-apikey-user-id.sql`):**
   - `ALTER TABLE "apikey" DROP CONSTRAINT IF EXISTS "apikey_user_id_user_id_fk"`;
   - `DROP INDEX IF EXISTS "apikey_userId_idx"`;
   - `ALTER TABLE "apikey" DROP COLUMN IF EXISTS "user_id"`.
   - Applied by `scripts/retire-apikey-user-id.ts`, which refuses any database whose pathname is not
     exactly `dev`, runs inside one transaction, verifies the row count is preserved, and checks the
     legacy column/constraint/index are absent and `config_id`/`reference_id` remain.

## DEV execution

- `DATABASE_URL` from `.env.local` points at the DEV database `dev` on `100.123.182.127:6001`.
- Fresh logical backup immediately before retirement:
  - `/Users/adrianbonpin/groundsph-backups/dev/groundsph-dev-20261220T020737Z.sql`
  - SHA-256 `0ca1720289e840b10ed576978d2308d677e9a82a975df1a95a5310d9e7eba05a`
  - size 2,400,758 bytes
  - manifest `/Users/adrianbonpin/groundsph-backups/dev/groundsph-dev-20261220T020737Z.manifest.json`
    (SHA-256 `139b727d5ca42476102c50ba761c21d38e7a462756d308260a8c6563e06512fd`)
- Applied `cd api && bun run migrate` → `2 applied, 0 already present` (0046, 0047).
- Applied `bun run scripts/retire-apikey-user-id.ts --apply` → committed; `apikey` columns now
  `config_id NOT NULL`, `reference_id NOT NULL`; `user_id`, its FK and index are absent.

## Production

**Production (`groundsph`) was not connected to or modified.** Defer `0046`/`0047` and the retirement
script until after the System/API release that upgrades both services to Better Auth 1.7.30. Run
`bun run migrate` (or the scheduled `drizzle-migrations` job) first, then the retirement script with a
database guard that refuses `groundsph`; production retirement requires its own human approval and
fresh backup/restore rehearsal.

## Rollback

Restore the DEV backup above, or for a schema-only rollback add `user_id` back as nullable and add
`reference_id` back from `reference_id`/`user_id` mapping. Because step 1–2 are additive and step 4 is
retired only on DEV, production rollback before execution is a no-op.
