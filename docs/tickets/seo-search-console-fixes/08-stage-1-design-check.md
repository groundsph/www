# 08: Stage 1 design check

**What to build:** The cafe card and the empty-menu text are compared with their targets in both orientations. No code changes; deviations are filed against their owning ticket.

**Type:** test

**Blocked by:** 04, 05

**Group:** solo

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html` (card stack), the Visual targets of 04 and 05.

**Seams:** screenshots (catches visual deviation; misses behaviour).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/169
**Tracker state:** done
**Status:** done

- [x] [inspect] Before and after screenshots of the cafe card on `/cafes` and both empty-menu states on a cafe page, in portrait and landscape
- [x] [inspect] A per-element match/deviation table per surface with screenshot paths; surfaces no artefact defines are reported as under-specified

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
