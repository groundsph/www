-- Reviewed DEV-only retirement step for the Better Auth 1.7 apikey rename.
-- Migration 0046 added config_id/reference_id, backfilled reference_id from
-- user_id and made the legacy user_id nullable for the dual-write release.
-- This step removes the legacy FK, index and column after verification.
-- Production execution is deferred; apply only to DEV ("dev").
ALTER TABLE "apikey" DROP CONSTRAINT IF EXISTS "apikey_user_id_user_id_fk";
DROP INDEX IF EXISTS "apikey_userId_idx";
ALTER TABLE "apikey" DROP COLUMN IF EXISTS "user_id";
