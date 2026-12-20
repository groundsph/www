-- One cafe report per person per cafe (additive, ticket 30). A repeat report
-- from the same person cannot be recorded twice or push the auto-hide
-- threshold, and the System's unique-per-user check gets a database backstop.
CREATE UNIQUE INDEX IF NOT EXISTS "cafe_reports_cafe_user_unique_idx"
	ON "cafe_reports" ("cafe_id","user_id");
