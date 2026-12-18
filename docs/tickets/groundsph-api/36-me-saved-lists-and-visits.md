# 36: `me`: saved lists and visits

**What to build:** A signed-in person can keep a wishlist, a favourites list and a visited list, and read
their own visit history and count.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`me`), `GLOSSARY.md`.

**Seams:** the HTTP surface. Catches a toggle that double-counts and a history that includes another
person's visits. Misses the visit-recording rules, which the visits ticket owns.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/80
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Toggling a cafe in the wishlist, favourites or visited list twice returns it to its original
  state
- [ ] [test] A person reads their own visit history and visit count, and never another person's
- [ ] [test] The visit count counts days, not taps
- [ ] [test] **Cafes visited** is reported as a distinct measure from the visit count
- [ ] [inspect] The differential harness reports the saved lists as equivalent to the website's own
