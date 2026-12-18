# 17: Cut over: scripts, the schema test and the generated type

**What to build:** The migration scripts, the schema test and the generated database type all describe
the new shape, so nothing in the repository still asserts that a separate profile table exists.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the schema test and the generated type's consumers. Catches a script that would recreate the
old table, and a type that still names it. Misses runtime behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/63
**Tracker state:** blocked
**Status:** ready

- [ ] [test] The schema test asserts the new shape and no longer asserts a profile table
- [ ] [test] The generated database type no longer names the profile table as a referenced relation
- [ ] [inspect] The report names the scripts that create the two triggers and says they are scheduled
  for removal with the contract step, not run now
- [ ] [inspect] Every file that imported the generated type still compiles
