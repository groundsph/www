-- Ticket 01: additive provider-neutral supporter ledger and GroundsPH Supporter
-- badge rename. Only additions/defaults, a nullable relaxation, and the badge
-- re-point are performed. Legacy rows and the old badge definition stay.
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "provider" text DEFAULT 'kofi' NOT NULL;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "external_transaction_id" text;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "period_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "supporter_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "is_lifetime" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supporter_subscriptions"
	ALTER COLUMN "kofi_transaction_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supporter_subscriptions_external_transaction_id_unique"
	ON "supporter_subscriptions" USING btree ("external_transaction_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "webhook_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"live_mode" boolean NOT NULL,
	"attempt" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TYPE "public"."entitlement_source" ADD VALUE IF NOT EXISTS 'buymeacoffee';--> statement-breakpoint
INSERT INTO "badge_definitions"
	("name", "description", "image_url", "category", "rarity", "metadata")
SELECT
	'GroundsPH Supporter',
	old."description",
	old."image_url",
	old."category",
	old."rarity",
	old."metadata"
FROM "badge_definitions" old
WHERE old."name" = 'Grounds Supporter'
	AND NOT EXISTS (
		SELECT 1
		FROM "badge_definitions" existing
		WHERE existing."name" = 'GroundsPH Supporter'
	)
ORDER BY old."created_at" ASC NULLS LAST, old."id" ASC
LIMIT 1;--> statement-breakpoint
UPDATE "user_badges" ub
SET "badge_id" = nb."id"
FROM "badge_definitions" old_badge,
	(
		SELECT "id"
		FROM "badge_definitions"
		WHERE "name" = 'GroundsPH Supporter'
		ORDER BY "created_at" ASC NULLS LAST, "id" ASC
		LIMIT 1
	) nb
WHERE ub."badge_id" = old_badge."id"
	AND old_badge."name" = 'Grounds Supporter'
	AND NOT EXISTS (
		SELECT 1
		FROM "user_badges" held
		WHERE held."user_id" = ub."user_id"
			AND held."badge_id" = nb."id"
	);
