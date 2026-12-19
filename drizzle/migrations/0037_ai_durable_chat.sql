-- AI durable chat log, usage counters and OCR jobs (ticket 45). Additive only:
-- the stream event log, subject-keyed usage counters, and durable OCR jobs.
CREATE TYPE "public"."usage_subject_type" AS ENUM('user', 'device', 'ip');--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN IF NOT EXISTS "title" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'completed' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "error" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_message_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"message_id" uuid NOT NULL REFERENCES "chat_messages"("id") ON DELETE CASCADE,
	"event_type" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_message_events_message_id_id_idx"
	ON "chat_message_events" ("message_id", "id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_usage_counters" (
	"subject_type" "usage_subject_type" NOT NULL,
	"subject_id" text NOT NULL,
	"feature" text DEFAULT 'chat' NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"limit" integer DEFAULT 30 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chat_usage_counters_subject_feature_unique"
	ON "chat_usage_counters" ("subject_type", "subject_id", "feature");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_ocr_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"cafe_id" uuid NOT NULL REFERENCES "cafes"("id") ON DELETE CASCADE,
	"cafe_slug" text NOT NULL,
	"media_upload_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"extracted_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duplicates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"batch_id" uuid,
	"outcome" text,
	"saved" integer DEFAULT 0 NOT NULL,
	"queued" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_ocr_jobs_user_id_created_at_idx"
	ON "ai_ocr_jobs" ("user_id", "created_at");
