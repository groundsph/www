# 12: Sitemap reads the feed

**What to build:** The sitemap is built from the API's feed and lists each city once.

**Type:** refactor

**Blocked by:** 09

**Group:** C

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009. From 03: `GET /v1/sitemap` (`api/src/sitemap/plugin.ts`) returning `cafes`, `menus`, `blogs`, `collections`, `crawls`, `profiles` (cap 500) and canonical `locations`. From 01: `utils/canonical-city.ts`. Existing: `buildSitemapEntries` in `utils/seo/sitemap.ts`; `apiBaseUrl` in `utils/api-base-url.ts`; `app/sitemap.ts`.

**Seams:** the sitemap builder and route (catches URLs and failure handling; misses crawler behaviour).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/173
**Tracker state:** done
**Status:** done

- [x] [test] Every section and static page the old sitemap listed is still listed, with canonical city URLs once each
- [x] [test] An API failure makes the sitemap request fail rather than return a partial sitemap
- [x] [test] The sitemap no longer imports the database
- [x] [inspect] The URL sets of the old and new sitemap are compared and every difference is explained

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.

## Evidence

Old-vs-new sitemap URL set comparison:

- Fixture dataset: 26 old URLs vs 25 new URLs.
- Live dev feed: 42 old URLs vs 41 new URLs.
- The only difference is the duplicate variant city URL: the old sitemap emitted both spellings of the same city; the new feed supplies canonical locations grouped by the shared rule (`utils/canonical-city.ts`), so the canonical city URL is emitted once.
- All static page, cafe, menu, blog, collection, crawl and profile URLs are identical between the old and new sets.
