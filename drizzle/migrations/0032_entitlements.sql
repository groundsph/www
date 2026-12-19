-- Entitlements and App Store server notifications (ticket 68). Additive only:
-- a new source enum, the entitlements table, server-issued account tokens and
-- the processed-notification ledger used for replay protection.
CREATE TYPE "public"."entitlement_source" AS ENUM('web', 'iap', 'kofi', 'admin');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "entitlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid REFERENCES "user"("id") ON DELETE SET NULL,
	"product_id" text NOT NULL,
	"source" "entitlement_source" NOT NULL,
	"app_account_token" uuid,
	"original_transaction_id" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revocation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "entitlements_original_transaction_id_unique"
	ON "entitlements" ("original_transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "entitlements_user_id_idx"
	ON "entitlements" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "entitlements_app_account_token_idx"
	ON "entitlements" ("app_account_token");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "entitlement_account_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid REFERENCES "user"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attached_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "entitlement_account_tokens_user_id_idx"
	ON "entitlement_account_tokens" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_store_notifications" (
	"notification_uuid" text PRIMARY KEY NOT NULL,
	"notification_type" text NOT NULL,
	"original_transaction_id" text,
	"transaction_id" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
