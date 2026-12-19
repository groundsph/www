# 55: Manage: review moderation, community posts, blog reports

**What to build:** Staff moderate reported and flagged reviews, work the queue of community blog posts,
resolve blog reports and read moderation statistics.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — queues),
`GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches a moderator acting on a review outside their regions and a
non-staff caller reaching a queue. Misses the notification a decision sends.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/95
**Tracker state:** in_progress
**Status:** done

- [x] [test] A non-staff caller is refused every endpoint in this ticket
- [x] [test] A moderator is refused a review or post outside their assigned regions
- [x] [test] Moderating a review changes its status and records the decision
- [x] [test] Resolving a blog report records the resolution and can archive the post
- [x] [test] Rejecting a community post records the reason
- [x] [test] The moderation statistics agree with the queues they summarise
- [x] [inspect] The report names which actions are region-scoped
