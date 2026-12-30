-- Ticket 03: App Store purchases become Supporter payments in the existing
-- ledger. Additive only: record the store environment and Apple's signing date.
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "environment" text;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "signed_at" timestamp with time zone;
