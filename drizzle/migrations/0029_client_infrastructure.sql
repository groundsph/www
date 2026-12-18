-- Client infrastructure (ticket 65): additive flag targeting columns and
-- client error report storage with database-backed rate limiting.
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "platform" text;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "min_version" text;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN IF NOT EXISTS "rollout_pct" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "client_error_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'non_fatal' NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"platform" text,
	"app_version" text,
	"os_version" text,
	"device_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"context" jsonb,
	"request_id" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_error_reports_received_at_idx"
	ON "client_error_reports" ("received_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "client_error_rate_limits" (
	"bucket_key" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL
);
