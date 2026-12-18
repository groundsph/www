# 11: Cut over: social, blog and events

**What to build:** The follow graph and the author lookups for blog posts and events read a person's
record from the authentication table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the follow graph and author-lookup queries. Catches a join still against the old table.
Misses the follow rules themselves.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/57
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No action in this batch references the profile table
- [ ] [test] Follower and following lists, follow requests and the following feed return the same rows
- [ ] [test] Blog author and event creator lookups return the same names and avatars
- [ ] [inspect] The report names the repeated author-lookup pattern and says how many copies it replaced
