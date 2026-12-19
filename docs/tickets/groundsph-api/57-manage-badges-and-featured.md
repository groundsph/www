# 57: Manage: badges and featured schedules

**What to build:** An admin manages badge definitions, awards and revokes badges individually and in
bulk, and schedules featured cafes with conflict detection.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — badges,
featured, users), `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches a non-admin reaching a badge or schedule action. Misses the
badge-earning rules.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/97
**Tracker state:** in_progress
**Status:** done

- [x] [test] Only an admin reaches every endpoint in this ticket
- [x] [test] A badge definition can be created, edited and deleted, and a deletion does not orphan an
  awarded badge
- [x] [test] Awarding and revoking a badge changes the person's badge set
- [x] [test] Awarding a badge to everyone is idempotent
- [x] [test] A featured schedule reports a conflict before it is created
- [x] [test] A featured schedule can be created, edited and deleted
- [x] [inspect] The report names how a badge award records its evidence
