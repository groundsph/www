# 13: Cut over: moderation, reviews, mall verification, blog reports, search, logs

**What to build:** Queue joins, the one review-side passport write, search and the audit log's
per-person counts read a person's record from the authentication table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the queue joins and the search query. Catches a join still against the old table. Misses the
moderation rules.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/59
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No action in this batch references the profile table
- [ ] [test] The moderation queue, review author join, mall verification submitter join, blog report
  joins, global search and audit-log counts all return the same rows
- [ ] [test] The review-side passport write targets the authentication table
- [ ] [inspect] The report names the search query and confirms private profiles are still excluded
