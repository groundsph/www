-- Idempotency records for setting favourite membership (additive). A retry
-- with the same user, cafe operation and Idempotency-Key replays the stored
-- response instead of changing membership again.
CREATE TABLE IF NOT EXISTS "favorite_idempotency_keys" (
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "response_status" integer NOT NULL DEFAULT 200,
    "response_body" jsonb NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "favorite_idempotency_keys_pkey"
        PRIMARY KEY ("user_id", "operation", "idempotency_key")
);
