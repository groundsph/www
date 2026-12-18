# 46: Submissions, reports and contact

**What to build:** A signed-in person submits a cafe that is not yet listed, with photos and a menu, and
anyone can send a contact message.

**Type:** feature

**Blocked by:** 20, 26

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (Submissions, reports and
contact), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches an unauthenticated submission and an
unbounded contact form. Misses the review queue.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/90
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A signed-in person submits a cafe with photos and staged menu items, and duplicate detection
  by name and proximity still applies
- [ ] [test] A submission whose menu reaches five available items creates the cafe with a price level
  derived from its items (the submitter's selection is the fallback below five items)
- [ ] [test] A submitted cafe is queued for review and does not appear publicly
- [ ] [test] A retry with the same idempotency key does not create a second submission
- [ ] [test] The contact form is rate limited and does not require a session
- [ ] [test] A submission's uploaded objects are validated before the submission is accepted
- [ ] [inspect] The differential harness reports a submission as leaving equivalent stored state
