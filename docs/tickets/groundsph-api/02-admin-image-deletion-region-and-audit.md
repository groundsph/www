# 02: Admin image deletion gains region scoping and a truthful audit entry

**What to build:** A moderator can only delete cafe images inside the regions they are assigned, and the
audit entry written for a deletion names the object that was actually deleted rather than a value scraped
out of a URL.

**Type:** bug

**Blocked by:** 01

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Constraints),
`GLOSSARY.md`, ADR-0006.

**Seams:** the admin authorisation boundary — the guard that resolves a staff role and a region.
Catches a moderator acting outside their regions. Misses the ownership rules inside a handler.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/49
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A moderator assigned to one region is refused a cafe image deletion for a cafe in another,
  with the same response a missing cafe would produce
- [ ] [test] An admin is not region-scoped and the deletion succeeds
- [ ] [test] The audit entry records the cafe and the object actually deleted, derived from the row
- [ ] [inspect] The audit entry no longer contains a value extracted from a caller-supplied URL
