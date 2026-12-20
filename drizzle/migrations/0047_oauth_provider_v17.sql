-- Better Auth 1.7 OAuth provider + JWT plugin tables (additive).
-- The legacy 1.4 oauth_application/oauth_access_token/oauth_consent tables
-- remain in place for one release and are retired separately.
CREATE TABLE IF NOT EXISTS "jwks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"alg" text,
	"crv" text
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_client" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[] DEFAULT '{}',
	"user_id" uuid REFERENCES "user"("id") ON DELETE CASCADE,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean DEFAULT false,
	"reference_id" text,
	"metadata" jsonb,
	CONSTRAINT "oauth_provider_client_client_id_unique" UNIQUE ("client_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_client_user_id_idx"
	ON "oauth_provider_client" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_client_discovery_id_idx"
	ON "oauth_provider_client" ("client_discovery_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_resource" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean DEFAULT false,
	"disabled" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"policy_version" integer DEFAULT 1,
	"metadata" jsonb,
	CONSTRAINT "oauth_provider_resource_identifier_unique" UNIQUE ("identifier")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_client_resource" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_provider_client"("client_id") ON DELETE CASCADE,
	"resource_id" text NOT NULL REFERENCES "oauth_provider_resource"("identifier") ON DELETE CASCADE,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_provider_client_resource_client_resource_unique"
	ON "oauth_provider_client_resource" ("client_id", "resource_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_client_resource_client_id_idx"
	ON "oauth_provider_client_resource" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_client_resource_resource_id_idx"
	ON "oauth_provider_client_resource" ("resource_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_refresh_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_provider_client"("client_id") ON DELETE CASCADE,
	"session_id" uuid REFERENCES "session"("id") ON DELETE SET NULL,
	"user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_provider_refresh_token_token_unique" UNIQUE ("token")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_refresh_token_client_id_idx"
	ON "oauth_provider_refresh_token" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_refresh_token_session_id_idx"
	ON "oauth_provider_refresh_token" ("session_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_refresh_token_user_id_idx"
	ON "oauth_provider_refresh_token" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_refresh_token_auth_code_id_idx"
	ON "oauth_provider_refresh_token" ("authorization_code_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_access_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_provider_client"("client_id") ON DELETE CASCADE,
	"session_id" uuid REFERENCES "session"("id") ON DELETE SET NULL,
	"user_id" uuid REFERENCES "user"("id") ON DELETE CASCADE,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" uuid REFERENCES "oauth_provider_refresh_token"("id") ON DELETE SET NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_provider_access_token_token_unique" UNIQUE ("token")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_access_token_client_id_idx"
	ON "oauth_provider_access_token" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_access_token_session_id_idx"
	ON "oauth_provider_access_token" ("session_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_access_token_user_id_idx"
	ON "oauth_provider_access_token" ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_access_token_auth_code_id_idx"
	ON "oauth_provider_access_token" ("authorization_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_access_token_refresh_id_idx"
	ON "oauth_provider_access_token" ("refresh_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_consent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL REFERENCES "oauth_provider_client"("client_id") ON DELETE CASCADE,
	"user_id" uuid REFERENCES "user"("id") ON DELETE CASCADE,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_consent_client_id_idx"
	ON "oauth_provider_consent" ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_provider_consent_user_id_idx"
	ON "oauth_provider_consent" ("user_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_provider_client_assertion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
