-- Visits and presence (ticket 33). Additive only: presence submissions,
-- single-use Visit tokens bound to one person and one cafe, and stored
-- responses for idempotent visit recording. Nothing existing is altered.
CREATE TABLE IF NOT EXISTS "presence_sessions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "cafe_id" uuid NOT NULL REFERENCES "cafes"("id") ON DELETE CASCADE,
    "verdict" text NOT NULL,
    "evidence" jsonb NOT NULL,
    "attestation" jsonb,
    "source" text NOT NULL DEFAULT 'client',
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "presence_sessions_verdict_check" CHECK ("verdict" IN ('present', 'not_present')),
    CONSTRAINT "presence_sessions_source_check" CHECK ("source" IN ('client', 'server'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "presence_sessions_user_id_created_at_idx"
    ON "presence_sessions" ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "presence_sessions_cafe_id_created_at_idx"
    ON "presence_sessions" ("cafe_id", "created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "visit_tokens" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "token_hash" text NOT NULL,
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "cafe_id" uuid NOT NULL REFERENCES "cafes"("id") ON DELETE CASCADE,
    "presence_session_id" uuid NOT NULL REFERENCES "presence_sessions"("id") ON DELETE CASCADE,
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone,
    "used_visit_id" uuid REFERENCES "cafe_visits"("id") ON DELETE SET NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "visit_tokens_token_hash_unique"
    ON "visit_tokens" ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "visit_tokens_presence_session_id_unique"
    ON "visit_tokens" ("presence_session_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_tokens_user_id_expires_at_idx"
    ON "visit_tokens" ("user_id", "expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_tokens_cafe_id_idx"
    ON "visit_tokens" ("cafe_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "visit_idempotency_keys" (
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "operation" text NOT NULL DEFAULT 'record_visit',
    "idempotency_key" text NOT NULL,
    "response_status" integer NOT NULL DEFAULT 201,
    "response_body" jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "visit_idempotency_keys_pkey"
        PRIMARY KEY ("user_id", "operation", "idempotency_key")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_idempotency_keys_created_at_idx"
    ON "visit_idempotency_keys" ("created_at");
