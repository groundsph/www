-- Idempotency records for media upload creation and completion (additive).
-- A retry with the same user, operation and Idempotency-Key replays the
-- stored response without creating another upload or re-running storage checks.
CREATE TABLE IF NOT EXISTS "media_upload_idempotency_keys" (
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "response_status" integer NOT NULL DEFAULT 201,
    "response_body" jsonb NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "media_upload_idempotency_keys_pkey"
        PRIMARY KEY ("user_id", "operation", "idempotency_key")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_upload_idempotency_keys_created_at_idx"
    ON "media_upload_idempotency_keys" ("created_at");
