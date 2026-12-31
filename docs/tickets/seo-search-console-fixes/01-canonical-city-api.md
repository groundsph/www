# 01: One canonical city in the API

**What to build:** A city stored two ways is one city: the API's city listing and catalogue `city` filter return the same full result set for every variant (case, punctuation, trailing "City"). The rule is one pure module with no database dependency that the website can also use.

**Type:** feature

**Blocked by:** None (can start immediately)

**Group:** A

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0004, ADR-0009. Existing: `getCityLandingCafes` in `api/src/explore/city-listing.ts`; `slugifyLocation` and `cityLandingPath` in `utils/seo/location-query.ts`.

**Seams:** the city rule module (catches normalisation; misses SQL matching) and the public city listing and catalogue endpoints (catches result sets; misses website rendering).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/162
**Tracker state:** done
**Status:** done

- [x] [test] `cagayan-de-oro` and `cagayan-de-oro-city` under `misamis-oriental` return identical cafe sets containing both stored spellings
- [x] [test] The canonical slug for the pair is `cagayan-de-oro`; `Cebu City` keeps the slug `cebu-city` when it is the only stored spelling, so no existing single-spelling URL changes
- [x] [test] A city whose name only contains another city's name as a substring is not merged into it
- [x] [test] The catalogue `city` filter matches every spelling of the city
- [x] [test] Response shapes are unchanged and hidden, test, unpublished and inactive cafes stay excluded as before
- [x] [inspect] The API container build includes the rule module; `bun run typecheck` and `openapi:check` pass
- [x] [inspect] `docs/api-changelog.md` records the matching change

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
