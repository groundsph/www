# 07: Expand: profile columns on `user`, backfilled, with a create hook

**What to build:** A person's profile data lives on the authentication table. Existing accounts are
backfilled, new accounts get their profile data written by an authentication create hook, and the
website keeps working because the old table is still written and still populated by its trigger.

**Type:** refactor

**Blocked by:** 04, 05

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`, ADR-0006.

**Seams:** the database invariant layer and the trigger-parity test. Catches a new account whose profile
columns are empty. Misses anything about the website's own reads, which the cut-over tickets move.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/51
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] Every existing account's profile columns on the authentication table match its profile row
  after backfill, compared column by column
- [ ] [test] A newly created account has its profile columns populated by the create hook, including the
  username
- [ ] [test] The profile table is still populated for new accounts, because the trigger still runs
- [ ] [test] The website's profile pages and profile gate still behave as before
- [ ] [inspect] The backfill was rehearsed against the restored copy of production before it ran anywhere
  else, and the report names the rehearsal run
- [ ] [inspect] The duplicated display-name and avatar columns are not carried across; they map onto the
  authentication table's own name and image fields
