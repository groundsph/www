-- Widget snapshots (ticket 61). Additive only: the materialised per-person
-- widget payloads, keyed by (user_id, kind), refreshed on a schedule so widget
-- reads are a row read with a strong validator rather than an aggregation.
CREATE TABLE IF NOT EXISTS "widget_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"etag" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_until" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "widget_snapshots_user_id_kind_idx"
	ON "widget_snapshots" ("user_id", "kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "widget_snapshots_user_id_idx"
	ON "widget_snapshots" ("user_id");
