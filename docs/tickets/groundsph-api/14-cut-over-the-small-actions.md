# 14: Cut over: the twelve small actions

**What to build:** The role gates and submitter lookups in the twelve smallest action files read a
person's record from the authentication table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the role gates in these files. Catches a gate still reading the old table. Misses the
behaviour each action performs.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/60
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No action in this batch references the profile table
- [ ] [test] Every role gate in this batch resolves the same role as before
- [ ] [test] The one test in this batch that mocks the profile table is updated and passes
- [ ] [inspect] The report lists the twelve files it changed
