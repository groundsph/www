# 09: Cut over: the admin surface

**What to build:** The administration actions read and write a person's record on the authentication
table. The role check repeated across dozens of actions becomes one call, so a role change cannot be
applied inconsistently.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the admin authorisation boundary. Catches a role read that still goes to the old table.
Misses the behaviour of any individual admin action.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/55
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No admin action references the profile table
- [ ] [test] The role gate resolves the same role as before for every admin action that uses it
- [ ] [test] User listing, role change, moderator-region assignment and badge backfill all return the
  same results as before the change
- [ ] [inspect] The repeated role query has been replaced by a single call, and the report names how many
  call sites it replaced
