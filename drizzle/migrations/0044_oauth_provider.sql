-- Additive identity configuration: Better Auth OAuth provider tables.
-- Native clients use the authorization-code + PKCE flow against the shared
-- Better Auth configuration. No existing table is touched.
CREATE TABLE IF NOT EXISTS "oauth_application" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"icon" text,
	"metadata" text,
	"client_id" text NOT NULL,
	"client_secret" text,
	"redirect_urls" text NOT NULL,
	"type" text NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"user_id" uuid REFERENCES "user"("id") ON DELETE CASCADE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_application_client_id_unique" UNIQUE ("client_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_application_client_id_idx"
	ON "oauth_application" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_application_userId_idx"
	ON "oauth_application" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_access_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text NOT NULL,
	"access_token_expires_at" timestamp with time zone NOT NULL,
	"refresh_token_expires_at" timestamp with time zone NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_application"("client_id") ON DELETE CASCADE,
	"user_id" uuid REFERENCES "user"("id") ON DELETE CASCADE,
	"scopes" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_access_token_access_token_unique" UNIQUE ("access_token"),
	CONSTRAINT "oauth_access_token_refresh_token_unique" UNIQUE ("refresh_token")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_access_token_clientId_idx"
	ON "oauth_access_token" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_access_token_userId_idx"
	ON "oauth_access_token" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_consent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_application"("client_id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"scopes" text NOT NULL,
	"consent_given" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_consent_clientId_idx"
	ON "oauth_consent" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_consent_userId_idx"
	ON "oauth_consent" ("user_id");
