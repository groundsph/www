# 42: Community: events

**What to build:** A visitor browses events by month, region, cafe and national scope, and a signed-in
person submits a community event, which is queued unless they are staff.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`community`),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Constraints), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches an author publishing their own event
past moderation. Misses the moderation queue.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/86
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A visitor lists events filtered by month, region, cafe and national scope
- [ ] [test] A month filter is anchored to Philippine time
- [ ] [test] A submitted community event is queued for review, and a staff submitter's event is published
- [ ] [test] An author cannot publish, cancel or edit the status of their own queued event
- [ ] [test] An unpublished or cancelled event does not appear in a visitor's list
- [ ] [inspect] The differential harness reports event listing as equivalent to the website's own
