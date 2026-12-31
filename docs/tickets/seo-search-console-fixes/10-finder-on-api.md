# 10: Cafe search talks to the API directly

**What to build:** On `/cafes`, search, filters, sort, paging and location lookup go straight from the browser to `api.grounds.ph`, and behave as before.

**Type:** feature

**Blocked by:** 09

**Group:** solo

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009. Existing: `apiBaseUrl` in `utils/api-base-url.ts`; `getAllCafes` in `app/api/actions/cafe.ts` (behaviour to match; other callers keep it); the finder in `components/cafe/CafesPageClient.tsx`; `api/openapi.json`.

**Seams:** the browser API client and its contract test (catches URL construction, errors, field drift; misses live network and React state).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/171
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Every finder filter, `open_now`, near-me, sort and search maps to the API query parameter; a table in the test lists each
- [ ] [test] Paging follows the API cursor with no duplicate or skipped cafe, and a stale response never replaces a newer filter's results
- [ ] [test] Reverse geocoding calls `/v1/explore/locations/reverse`; no browser request goes to Nominatim; a failed or rate-limited lookup leaves the unfiltered list usable
- [ ] [test] An API failure shows the finder's existing load-error state
- [ ] [test] The API origin is defined only in `utils/api-base-url.ts`
- [ ] [test] The contract test fails if any response field the client reads is removed from `api/openapi.json`
- [ ] [inspect] Differences from the old action's results (search matching, sort order, chain filtering) are listed with a query each; any behaviour loss is raised to the user
- [ ] [inspect] `.env.example` documents the origin and the build-time `NEXT_PUBLIC_API_URL` override

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
