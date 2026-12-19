# 56: Manage: events and blog administration

**What to build:** Staff create, edit, publish, cancel and delete events, work the queue of submitted
community events, and administer blog posts including approval and featuring.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — queues,
Constraints), `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches an event author publishing their own queued event, and a
writer reaching an editorial action they are not allowed. Misses the notifications a decision sends.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/96
**Tracker state:** in_progress
**Status:** ready

- [ ] [test] Publishing and cancelling an event are staff actions; an author cannot publish their own
  queued event
- [ ] [test] Editing an event does not change its status
- [ ] [test] Approving and rejecting a submitted community event records the decision and notifies the
  submitter
- [ ] [test] A writer can reach their own posts and is refused an editorial action
- [ ] [test] Featuring a post is an admin action
- [ ] [test] A non-staff caller is refused every endpoint in this ticket
- [ ] [inspect] The report names which blog actions are writer-level and which are staff-level
