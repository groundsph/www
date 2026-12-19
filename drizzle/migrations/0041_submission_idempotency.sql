-- Idempotency records for cafe submissions (additive). A retry with the same
-- user, operation and idempotency key replays the stored response instead of
-- creating a second cafe.
CREATE TABLE IF NOT EXISTS "cafe_submission_idempotency_keys" (
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "response_status" integer NOT NULL DEFAULT 201,
    "response_body" jsonb NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "cafe_submission_idempotency_keys_pkey"
        PRIMARY KEY ("user_id", "operation", "idempotency_key")
);
