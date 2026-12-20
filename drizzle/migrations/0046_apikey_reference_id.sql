-- Better Auth 1.7 api-key plugin: additive config_id + reference_id columns,
-- backfill reference_id from the legacy user_id UUID, then require it.
-- The legacy user_id column is retired by a separately reviewed step
-- (docs/migrations/2026-12-20-retire-apikey-user-id.sql).
ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "config_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "reference_id" text;--> statement-breakpoint
-- Transitional dual-write: old Better Auth 1.4 inserts still supply user_id,
-- new 1.7 inserts stop writing it until the separately reviewed retirement.
ALTER TABLE "apikey" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
UPDATE "apikey" SET "reference_id" = "user_id"::text WHERE "reference_id" IS NULL;--> statement-breakpoint
ALTER TABLE "apikey" ALTER COLUMN "reference_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "apikey_config_id_idx" ON "apikey" USING btree ("config_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "apikey_reference_id_idx" ON "apikey" USING btree ("reference_id");
