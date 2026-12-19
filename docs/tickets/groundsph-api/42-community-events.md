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
**Tracker state:** in_progress
**Status:** done

- [x] [test] A visitor lists events filtered by month, region, cafe and national scope
- [x] [test] A month filter is anchored to Philippine time
- [x] [test] A submitted community event is queued for review, and a staff submitter's event is published
- [x] [test] An author cannot publish, cancel or edit the status of their own queued event
- [x] [test] An unpublished or cancelled event does not appear in a visitor's list
- [x] [inspect] The differential harness reports event listing as equivalent to the website's own
