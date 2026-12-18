# 27: The differential harness against the System

**What to build:** The same operation can be driven through the API and through the website's own
implementation, and the two results compared, so a rule that quietly diverges is caught rather than
discovered by a user.

**Type:** test

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Testing Decisions),
`docs/adr/0004-the-api-duplicates-the-systems-business-logic.md`, `GLOSSARY.md`.

**Seams:** the differential harness. Catches behavioural divergence caused by duplication. Misses bugs
the website's implementation itself has, which the harness inherits as correct.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/70
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A read operation driven through both implementations returns equivalent results, and a
  deliberate divergence is reported rather than swallowed
- [ ] [test] A write operation driven through both implementations leaves equivalent stored state
- [ ] [test] The harness runs against the restored copy of production, not against the empty scratch
  database
- [ ] [inspect] The harness is runnable on demand and is not a gate on every change; the report names how
  it is invoked
