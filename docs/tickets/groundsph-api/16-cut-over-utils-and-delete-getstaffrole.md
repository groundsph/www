# 16: Cut over: `utils/`, including deleting `getStaffRole`

**What to build:** Storage, badge logic, AI tools and region access read a person's record from the
authentication table, and the reconciler that existed only because there were two role columns is gone.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the region-access guard and the badge logic. Catches a read still against the old table, and
a role read that still goes through a reconciler. Misses the badge rules themselves.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/62
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No file in this batch references the profile table
- [ ] [test] The reconciler and its test no longer exist, and nothing calls them
- [ ] [test] Region access, badge awarding, avatar upload and the AI tools behave as before
- [ ] [inspect] The report names every role read it changed and confirms each now reads one column
