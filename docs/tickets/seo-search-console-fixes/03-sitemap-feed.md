# 03: Sitemap feed endpoint

**What to build:** One public API call returns everything the sitemap lists, with each canonical city once.

**Type:** feature

**Blocked by:** 01

**Group:** solo

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009. Existing: `app/sitemap.ts` defines the current section rules. From 01: the canonical city rule module at `utils/canonical-city.ts` (`canonicalCityPairKey`, `groupCanonicalCities`, `canonicalCitySlug`, `canonicalCityName`, `toCitySlug`, `normalizeCityName`, `normalizeProvinceName`, `isSameCity`, `isSameProvince`) — imported via `@/utils/canonical-city`, which the API Dockerfile already copies.

**Seams:** `GET /v1/sitemap` (catches contents and visibility; misses XML output).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/167
**Tracker state:** done
**Status:** done

- [x] [test] `GET /v1/sitemap` is public and returns, each with slug or name and `updatedAt`: cafes, menu-bearing cafes (at least one available item), published blog posts, public collections, public published crawls, public completed profiles (capped at 500 as today), and canonical (province, city) pairs
- [x] [test] Unpublished, inactive and test cafes and private profiles are absent from every section
- [x] [test] Two spellings of one city yield one pair
- [x] [test] The response carries the public cache header for anonymous callers
- [x] [inspect] `openapi.json` is regenerated, `openapi:check` passes and `docs/api-changelog.md` records the endpoint

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
