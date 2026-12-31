# 10: Cafe search talks to the API directly

**What to build:** On `/cafes`, search, filters, sort, paging and location lookup go straight from the browser to `api.grounds.ph`, and behave as before.

**Type:** feature

**Blocked by:** 09

**Group:** solo

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009. Existing: `apiBaseUrl` in `utils/api-base-url.ts`; `getAllCafes` in `app/api/actions/cafe.ts` (behaviour to match; other callers keep it); the finder in `components/cafe/CafesPageClient.tsx`; `api/openapi.json`. Stage-1 code now in place: `GET /v1/cafes` (canonical `city` filter, `open_now`, sort, cursor pagination) and `GET /v1/explore/locations/reverse` in `api/openapi.json`; the finder in `components/cafe/CafesPageClient.tsx` renders `AnimatedCafeCard` (`components/cafe/AnimatedCafeCard.tsx`) over `CafeCard` (`components/cafe/CafeCard.tsx`, which takes an explicit `openStatus`) and memoizes its open status on `[cafes]`; anonymous public reads carry `public, max-age=60` with `Vary: Authorization, Cookie` from `applyPublicReadCacheHeaders` (`api/src/contract/plugin.ts`).

**Seams:** the browser API client and its contract test (catches URL construction, errors, field drift; misses live network and React state).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/171
**Tracker state:** done
**Status:** done

- [x] [test] Every finder filter, `open_now`, near-me, sort and search maps to the API query parameter; a table in the test lists each
- [x] [test] Paging follows the API cursor with no duplicate or skipped cafe, and a stale response never replaces a newer filter's results
- [x] [test] Reverse geocoding calls `/v1/explore/locations/reverse`; no browser request goes to Nominatim; a failed or rate-limited lookup leaves the unfiltered list usable
- [x] [test] An API failure shows the finder's existing load-error state
- [x] [test] The API origin is defined only in `utils/api-base-url.ts`
- [x] [test] The contract test fails if any response field the client reads is removed from `api/openapi.json`
- [x] [inspect] Differences from the old action's results (search matching, sort order, chain filtering) are listed with a query each; any behaviour loss is raised to the user
- [x] [inspect] `.env.example` documents the origin and the build-time `NEXT_PUBLIC_API_URL` override

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.

## Behaviour differences (raised to the user)

The finder now calls `GET /v1/cafes` instead of `getAllCafes` (`app/api/actions/cafe.ts`). Each difference from the old action, with the confirming query:

- **Search relevance ordering (`ts_rank`) is replaced by the selected sort.** Old: `getAllCafes(1, 10, { search: "coffee baguio" })` ordered full-text matches by `ts_rank(cafes.search_vector, plainto_tsquery('english', 'coffee baguio')) DESC`. New: `GET /v1/cafes?search=coffee+baguio&sort=recommended` keeps the `plainto_tsquery` match (with the ILIKE name fallback) but orders by the selected sort (`recommended` = `cafes.created_at DESC, cafes.id DESC`; also `sort=rating|reviews|name`). This is the one real behaviour loss and was raised to the user by the orchestrator.
- **Chains are excluded during search unless `include_chains=true`.** Old: `getAllCafes(1, 10, { search: "starbucks" })` ran the search branch without the chain filter and returned chain cafes. New: `GET /v1/cafes?search=starbucks` applies `(cafes.is_chain = false OR cafes.is_chain IS NULL)`; `GET /v1/cafes?search=starbucks&include_chains=true` includes them.
- **Unrated cafes sort last with stable ties.** Old: `getAllCafes(1, 10, { sortBy: "rating" })` ordered by `average_rating DESC` alone (`NULL` first on a descending sort in Postgres, no tie-break). New: `GET /v1/cafes?sort=rating` orders by `coalesce(cafe_rating_stats.average_rating, 0) DESC, cafes.id DESC`; `GET /v1/cafes?sort=reviews` uses `coalesce(total_reviews, 0) DESC, cafes.id DESC`; every sort adds `cafes.id` as the tie-breaker.
- **`open_now` now actually filters.** Old: ticking Open Now on `/cafes` called `getAllCafes(1, 10, { sortBy: "recommended" })` with no `open_now` key. New: `GET /v1/cafes?open_now=true` filters on the cafe's Manila open state at the current or supplied `as_of` instant and returns `as_of`; a cursor page repeats it: `GET /v1/cafes?open_now=true&as_of=2026-01-05T12:00:00.000Z&cursor=<next_cursor>`.
- **Cursor paging replaces offset paging.** Old: `getAllCafes(page, 10, filters)` used `LIMIT 10 OFFSET (page - 1) * 10`. New: `GET /v1/cafes?limit=10` returns `page.next_cursor` and the next page is `GET /v1/cafes?limit=10&cursor=<next_cursor>`, a keyset on `(sort value, cafes.id)` bound to the filter set and `as_of`.
