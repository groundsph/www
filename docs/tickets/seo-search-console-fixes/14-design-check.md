# 14: Design check

**What to build:** Every changed screen is compared with its target in both orientations. No code changes; deviations are filed against their owning ticket.

**Type:** test

**Blocked by:** 13

**Group:** solo

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html`, the Visual targets of 04, 05, 11 and 13.

**Seams:** screenshots (catches visual deviation; misses behaviour).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/175
**Tracker state:** blocked
**Status:** ready

- [ ] [inspect] Portrait and landscape screenshots of a city page, `/cafes` (loaded and saved-location loading), and a cafe page with no menu
- [ ] [inspect] A per-element match/deviation table per screen with screenshot paths; surfaces no artefact defines are reported as under-specified

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
