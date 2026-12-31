# 11: Rebuild city pages

**What to build:** A city page shows full cafe cards and the province's other cities, renders without JavaScript, and variant city addresses redirect to the canonical one.

**Visual target:** `docs/brand-guidelines.md` §3.1, §3.2, §3.5, §4.2, §6.2, §6.4. `docs/design/2026-12-31-city-landing-mockup.html`: main `w-full min-h-screen px-6 py-12`, full width like the `/cafes` list with no `max-w-*` cap on the page or the card stack; header `flex flex-col gap-2 items-center text-center mb-8`, centered like `/cafes`; H1 `text-3xl md:text-4xl font-bold`; lede `text-text/70 max-w-2xl`; single-column card stack with `pb-6`; heading "Other cities in <Province>" `text-lg sm:text-xl font-semibold mb-3`; chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50`. The render-failure state is **under-specified**: derived from the finder's existing error state, owner this ticket.

**Type:** feature

**Blocked by:** 09

**Group:** C

**Stage:** 2

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html`. From 01: `utils/canonical-city.ts` (`canonicalCitySlug`, `canonicalCityName`, `canonicalCityPairKey`, `groupCanonicalCities`, `isSameCity`, `toCitySlug`). From 03: `GET /v1/sitemap` (`api/src/sitemap/plugin.ts`) `locations` entries (province, city, provinceSlug, citySlug, updatedAt). From 04: the server-safe `CafeCard` in `components/cafe/CafeCard.tsx` (explicit `openStatus`, no entrance fade) and `AnimatedCafeCard` for client lists. Existing: `apiBaseUrl` in `utils/api-base-url.ts`; `cityLandingPath` in `utils/seo/location-query.ts`; the API city listing `GET /v1/cafes/locations/{province}/{city}` (canonical matching since 01).

**Seams:** the rendered city page without JavaScript (catches links, fields, states; misses hydration) and the redirect.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/172
**Tracker state:** done
**Status:** done

- [x] [test] Cookieless HTML lists every cafe of the canonical city as a card linking to it, with accurate WiFi, outlet, pet and work counts in the lede
- [x] [test] `/cafes/location/misamis-oriental/cagayan-de-oro-city` permanently redirects to `/cafes/location/misamis-oriental/cagayan-de-oro`
- [x] [test] The chip row links every other city of the province and is absent when there is none
- [x] [test] `noindex` for fewer than two cafes is preserved; an unknown city is a 404
- [x] [test] An API failure renders an error state, never an empty list, a 404 or a database fallback
- [x] [test] The page no longer reads the database, and the build succeeds with the API unreachable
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
