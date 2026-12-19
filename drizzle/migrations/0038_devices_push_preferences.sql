-- Devices, push tokens, topics and notification preferences (ticket 63).
-- Additive only: new enum and four new tables; no existing row is touched.
CREATE TYPE "public"."apns_environment" AS ENUM('sandbox', 'production');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"device_id" text NOT NULL,
	"platform" text DEFAULT 'ios' NOT NULL,
	"app_version" text,
	"os_version" text,
	"locale" text,
	"timezone" text,
	"apns_token" text,
	"apns_env" "apns_environment" DEFAULT 'production' NOT NULL,
	"bundle_id" text DEFAULT 'ph.grounds.app' NOT NULL,
	"push_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invalidated_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "devices_user_device_bundle_idx"
	ON "devices" ("user_id", "device_id", "bundle_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "devices_user_id_idx" ON "devices" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "devices_apns_token_idx" ON "devices" ("apns_token");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "device_topics" (
	"device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
	"topic" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("device_id", "topic")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "device_topics_topic_idx" ON "device_topics" ("topic");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "widget_push_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
	"kind" text DEFAULT 'widget' NOT NULL,
	"token" text NOT NULL,
	"environment" "apns_environment" DEFAULT 'production' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "widget_push_tokens_device_kind_idx"
	ON "widget_push_tokens" ("device_id", "kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "widget_push_tokens_token_idx"
	ON "widget_push_tokens" ("token");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notification_preferences" (
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"type" text NOT NULL,
	"channel" text DEFAULT 'push' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("user_id", "type", "channel")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_preferences_user_id_idx"
	ON "notification_preferences" ("user_id");
