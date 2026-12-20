-- Account deletion tombstones (ticket 64). Additive only: a soft-deleted
-- account keeps its row (reviews and visits stay attached) while personal
-- fields are anonymised immediately; hard_delete_at schedules the purge.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "hard_delete_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_deleted_at_idx" ON "user" ("deleted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_hard_delete_at_idx" ON "user" ("hard_delete_at") WHERE "hard_delete_at" IS NOT NULL;
