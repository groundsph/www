# 60: Manage: feature flags, leaderboard snapshots and housekeeping

**What to build:** An admin toggles feature flags, inspects and repairs leaderboard snapshots, and runs
the storage housekeeping jobs.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — logs,
analytics, flags, system), `GLOSSARY.md`, ADR-0001.

**Seams:** the auth guard boundary. Catches a non-admin reaching a flag or a backfill, and a backfill
that runs twice. Misses the flag's effect on a client.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/100
**Tracker state:** in_progress
**Status:** done

- [x] [test] Only an admin reaches every endpoint in this ticket
- [x] [test] Toggling a flag changes what a client sees on its next meta request
- [x] [test] Snapshot status reports which months are missing, and a backfill fills exactly those
- [x] [test] A backfill run twice does not duplicate a snapshot
- [x] [test] Deleting a snapshot removes exactly that month
- [x] [test] The housekeeping jobs delete only objects no row references
- [x] [inspect] The report names how a housekeeping run decides an object is orphaned
