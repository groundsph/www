# 25: Shared database invariants and the one-time data sweep

**What to build:** The values two applications must agree on are computed by the database rather than by
either application, and a one-time sweep reports the rows already stored that the API's rules would
reject, so the gap is known before a client depends on it.

**Type:** feature

**Blocked by:** 05, 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Shared data invariants),
`docs/adr/0006-invariants-shared-by-both-writers-live-in-the-database.md`, `GLOSSARY.md`.

**Seams:** the database invariant layer. Catches a counter that diverges between two writers and a
constraint a migration could silently weaken. Misses anything SQL cannot express.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/68
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] The counters currently maintained in application code are computed by the database, and a
  write from either application produces the same value
- [ ] [test] The role column rejects a value outside the four allowed roles
- [ ] [test] Each invariant rejects a violating write, and a test fails if a migration removes one
- [ ] [test] The sweep reports every stored row that violates an API rule, and the report is reproducible
- [ ] [inspect] The sweep was run against the restored copy of production and its findings are recorded;
  the report names the artefact
