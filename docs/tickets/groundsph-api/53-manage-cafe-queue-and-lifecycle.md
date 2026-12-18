# 53: Manage: the cafe queue and lifecycle

**What to build:** Staff work the queue of submitted cafes — approve, reject with a reason, unpublish,
delete — and browse the whole catalogue with administrative filters.

**Type:** feature

**Blocked by:** 20, 29

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — queues),
`GLOSSARY.md`, ADR-0002.

**Seams:** the auth guard boundary. Catches a moderator acting outside their regions and a non-staff
caller reaching a queue. Misses the notifications a decision sends.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/111
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A non-staff caller is refused every endpoint in this ticket
- [ ] [test] A moderator sees only cafes in their assigned regions, and a cross-region action returns the
  same response as a missing cafe
- [ ] [test] Approving and rejecting a cafe records the decision and notifies the submitter
- [ ] [test] Unpublishing and deleting are restricted to an admin
- [ ] [test] The administrative list pages with a stable cursor and returns the filter options
- [ ] [test] A **Test cafe** is invisible to staff through the queue and the list, and only settable
  through the explicit flag endpoint
- [ ] [inspect] The report names which actions are region-scoped and which are admin-only
