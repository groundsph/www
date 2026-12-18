-- Direct-to-storage uploads (additive): the row binds the object key and
-- owner so completion and deletion never trust a caller-supplied path.
CREATE TABLE IF NOT EXISTS "media_uploads" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "purpose" text NOT NULL,
    "bucket" text NOT NULL,
    "object_path" text NOT NULL,
    "filename" text NOT NULL,
    "declared_content_type" text NOT NULL,
    "declared_size" integer NOT NULL,
    "actual_content_type" text,
    "actual_size" integer,
    "checksum_sha256" text,
    "status" text DEFAULT 'pending' NOT NULL,
    "public_url" text,
    "expires_at" timestamp with time zone NOT NULL,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_uploads_user_id_idx" ON "media_uploads" ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "media_uploads_bucket_object_path_unique" ON "media_uploads" ("bucket","object_path");
