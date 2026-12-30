-- Ticket 90: a Menu scan started during Submit a Cafe has no cafe yet. The job
-- stores its proposals privately for the upload owner; existing-cafe jobs keep
-- their cafe reference.
ALTER TABLE "ai_ocr_jobs"
	ALTER COLUMN "cafe_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_ocr_jobs"
	ALTER COLUMN "cafe_slug" DROP NOT NULL;
