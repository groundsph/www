# 30: Cafe sub-resources: menu, reviews, story, contributions, visits, collections, reports

**What to build:** Everything a visitor can read about one cafe is reachable, and a signed-in person can
see which of their own collections contain it and report the cafe.

**Type:** feature

**Blocked by:** 29

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`cafes`),
`docs/adr/0003-menu-writes-are-trusted-by-role.md`, `GLOSSARY.md`.

**Seams:** the HTTP surface. Catches a sub-resource that returns different data from the website. Misses
the review-writing rules, which belong to the reviews ticket.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/108
**Tracker state:** in_progress
**Status:** done

- [x] [test] A visitor reads a cafe's menu, its reviews, its story, its contributions and its visit
  statistics
- [x] [test] The menu response carries each item's allergens, size_options and showcase flag alongside
  signature, availability, hot/cold and food flags, and the cafe response carries payment methods and
  amenity flags, so the cafe preview order (showcased first), the Surprise Me roll, the New to Coffee
  picks and per-size pricing can be reproduced from the API
- [x] [test] A signed-in person sees which of their own collections contain the cafe
- [x] [test] A signed-in person reports a cafe, and the product's auto-hide threshold still applies
- [x] [test] A report is rate limited and a repeat report from the same person does not count twice
- [x] [test] A **Test cafe**'s sub-resources are unreachable for a visitor
- [x] [inspect] The differential harness reports each sub-resource as equivalent to the website's own
