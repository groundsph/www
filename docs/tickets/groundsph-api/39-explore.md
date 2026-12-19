# 39: Explore: nearby, map, featured, leaderboards, hidden gems, locations

**What to build:** A visitor can find cafes near them and inside a map viewport, see what is featured
today and in their area, read the monthly leaderboard for any month and region, and pick a Philippine
location without typing one.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`explore`), `GLOSSARY.md`,
ADR-0001, ADR-0002.

**Seams:** the HTTP surface. Catches a leaderboard month boundary that is not Philippine time and a
**Test cafe** appearing in a ranking. Misses the geocoding provider's accuracy.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/83
**Tracker state:** blocked
**Status:** done

- [x] [test] Nearby and map results exclude **Test cafes** and unpublished cafes
- [x] [test] The daily and location-featured endpoints return what the product features
- [x] [test] The leaderboard returns the live computation for the current month and the stored snapshot
  for a past month
- [x] [test] A month boundary is a Philippine midnight, so a late-night visit lands in the right month
- [x] [test] The location tree and reverse geocoding return Philippine regions, provinces and cities
- [x] [test] A city listing matches on both city and province, so every Metro Manila city does not
  return the whole province
- [x] [test] The weather feed returns the conditions the Surprise Me roll needs, and a cafe with no
  weather still answers
- [x] [test] A manually showcased item wins the roll over signatures, and the weather still weights
  the odds when several items are showcased
- [x] [test] Address-derived location is never used as a presence signal
- [x] [inspect] The differential harness reports the leaderboard as equivalent to the website's own
