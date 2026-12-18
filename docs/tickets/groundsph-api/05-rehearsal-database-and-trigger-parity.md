# 05: Rehearsal database and trigger parity

**What to build:** A copy of production exists that can be migrated and tested without risking live data,
and a test proves that copy and production agree on which database triggers and functions exist.

**Type:** infra

**Blocked by:** None (can start immediately)

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md` (Migration & Rollback),
`docs/adr/0006-invariants-shared-by-both-writers-live-in-the-database.md`, `GLOSSARY.md`.

**Seams:** the trigger-parity test and the migration rehearsal gate. Catches a scratch database that
behaves differently from production. Misses the API's own logic.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/48
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A test asserts the rehearsal database and production hold the same set of triggers and
  functions, and fails when they differ
- [ ] [test] A logical backup of production restores into the rehearsal database with row counts matching
- [ ] [inspect] The rehearsal database is a restore of production, not the empty scratch database, and the
  report names the backup it was restored from
- [ ] [inspect] The rehearsal database carries the migration history table, so a migration replay cannot
  destroy it
