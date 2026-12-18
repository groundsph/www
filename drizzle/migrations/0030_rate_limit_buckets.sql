-- Shared fixed-window rate-limit counters for the API (additive).
CREATE TABLE "rate_limit_buckets" (
  "bucket_key" text PRIMARY KEY NOT NULL,
  "scope" text NOT NULL,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "window_started_at" timestamp with time zone NOT NULL,
  "request_count" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "rate_limit_buckets_subject_type_check" CHECK ("subject_type" IN ('user', 'device', 'ip'))
);
--> statement-breakpoint
CREATE INDEX "rate_limit_buckets_scope_idx" ON "rate_limit_buckets" ("scope");
