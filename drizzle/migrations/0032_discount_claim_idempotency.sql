-- Idempotency records for discount voucher claims (additive). A retry with
-- the same user, operation and idempotency key replays the stored response
-- instead of claiming a second voucher.
CREATE TABLE IF NOT EXISTS "discount_claim_idempotency_keys" (
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "response_status" integer NOT NULL DEFAULT 200,
    "response_body" jsonb NOT NULL,
    "created_at" timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "discount_claim_idempotency_keys_pkey"
        PRIMARY KEY ("user_id", "operation", "idempotency_key")
);
