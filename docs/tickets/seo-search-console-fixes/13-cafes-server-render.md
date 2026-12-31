# 13: `/cafes` renders on the server

**What to build:** The catalogue arrives with cafes and city links already in its HTML, keeps near-me as the default, and never flashes non-local cafes to someone whose location is saved.

**Visual target:** `docs/brand-guidelines.md` §4.2, §6.2. The finder's composition is unchanged. New "Browse by city" row below the list: heading `text-lg sm:text-xl font-semibold mb-3`, chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50` in `flex flex-row gap-2 flex-wrap`, as the chip row in `docs/design/2026-12-31-city-landing-mockup.html`.

**Type:** feature

**Blocked by:** 10, 11

**Group:** solo

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html` (chip row). From 04: the server-safe `CafeCard` in `components/cafe/CafeCard.tsx` (explicit `openStatus`, no entrance fade). From 10: the browser API client module and the finder in `components/cafe/CafesPageClient.tsx`. From 11: the city chip row component and the city landing route `app/cafes/location/[province]/[city]/page.tsx`. Existing: `GET /v1/cafes` (canonical city filter, public cache header from `applyPublicReadCacheHeaders`).

**Seams:** cookieless `/cafes` HTML and the finder's first paint (catches links and state order; misses real geolocation timing).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/174
**Tracker state:** done
**Status:** done

- [x] [test] Cookieless HTML contains the first page of cafe links and a link to every city landing page
- [x] [test] With a saved location, the server list is hidden before first paint and the loading state shows until near-me results arrive
- [x] [test] With no saved location, the list shows immediately and filters to the city once location resolves
- [x] [test] With location denied or unavailable, the list stays and filters, search, sort, paging and view-all work
- [x] [test] The server data is cached for at most 5 minutes; an API failure renders the error state and the build succeeds with the API unreachable
- [x] [inspect] Recorded screenshots or video of the saved-location load show no national list
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.

## Evidence

API-unreachable build check (from repo root):

```sh
API_BASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_API_URL=http://127.0.0.1:9 bun run build
```

The build succeeds; route output still marks `ƒ /cafes`, `ƒ /cafes/location/[province]/[city]` and `ƒ /sitemap.xml` as dynamic (server-rendered on demand), so no page reads the database or requires the API at build time.
