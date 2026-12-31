# Search Console fixes — crawlable catalogue, canonical cities, valid cafe data

**Baseline:** efbf7532eecb4be1d7dde20451bc621772d6e6e8   **Branch:** feat/seo-search-console-fixes   **Date:** 2026-12-31

## Problem Statement

The Google Search Console export for grounds.ph covering 2026-09-30 → 2026-12-29 shows the site
is being found but not clicked, and the deficiency is on the site, not in its rankings:

- **110,570 impressions produced 762 clicks (0.69 % CTR) at an average position of 7.92.** Position
  is stable and flat across the quarter (October 7.73, November 7.90, December 8.14), and monthly
  impressions are flat-to-slightly-up (35,057 → 37,043 → 37,452). The site does not have a ranking
  problem; it has a snippet-and-coverage problem.
- **88.8 % of impressions (100,225) land on cafe detail pages at 0.56 % CTR.** Menu pages account
  for only 6.1 % of impressions but convert at 2.27 % — four times better — and the two menu pages
  with real traffic (common-ground, h-proper-roasters) alone produced 144 of the 762 clicks.
- **Of the top 16 cafe pages by impressions (~60,000 impressions, 53 % of the quarter), 14 have no
  menu page at all and 8 have no reviews and no rating.** The single highest-impression page on the
  site — manapsol-baguio, 19,531 impressions — renders "No menu items available yet", "No reviews
  yet", "Ratings - / 5", and 2,418 characters of boilerplate.
- **The structured data is not producing a single rich result.** The Search Appearance export is
  empty across the whole quarter. The cafe markup emits `hasMenu` pointing at `/cafes/<slug>/menu`
  even where the menu is empty and that page is `noindex`, and its `amenityFeature` array serialises
  `false` and `null` entries into JSON-LD.
- **`/cafes` ships zero crawlable cafe links.** Its HTML contains 0 occurrences of `href="/cafes/…"`
  (verified against the live page): the page is a server shell whose list is fetched client-side
  after geolocation resolves. It ranks at position 18.88 for "cafes in <city>" with 417
  impressions.
- **Duplicate URLs split signals.** Two live city pages for the same city —
  `cagayan-de-oro` (3 cafes) and `cagayan-de-oro-city` (2 cafes, both duplicates of the first
  page's listings), 597 impressions and 0 clicks between them — and two live cafe records for the
  same cafe (`mimosa-cat-cafe-…` 12 clicks, `mimoosa-cat-cafe-…` 183 impressions, 0 clicks).
- **City landing pages are thin.** They `SELECT` thumbnail, WiFi, pet-friendly and work-friendly
  fields and never render them; the page is a bare grid of name + city. Together they cover 1.2 %
  of impressions, with the cities people actually search — Baguio (11,418 impressions, 1.00 % CTR),
  Cebu (5,058, 0.43 %), Tagaytay (2,229, 0.09 %), Siargao (2,169, 0.28 %) — sitting far below what
  a substantive page would win.
- **Titles spend their length on a brand suffix and metadata carries a dead field.** Titles run
  `{Name}, {City} — Menu, Hours & Reviews | GroundsPH` (58 characters for manapsol-baguio), and 82 %
  of impressions are mobile where the snippet truncates hard; mobile CTR is 0.59 % against desktop
  1.18 %. Every page also emits a `keywords` meta tag that Google has ignored for years.
- **Images are served unoptimized.** `images.unoptimized: true` means every photo is delivered at
  source resolution with no `srcset`, on a site whose traffic is 82 % mobile and whose pages are
  photo-led.

Rybbit Analytics for the full year 2025-12-25 → 2026-12-31 (7,597 sessions, 21,301 pageviews,
6,944 users, 66.4 % bounce, 2.8 pages per session, 154 s average session) corroborates the export
from the visitor side and adds what a search export cannot see:

- **Search is 34.5 % of sessions; social is 13.4 % and direct is 49.8 %.** Referrals are dominated
  by Google (56.9 %) but not owned by it — bing.com is 5.9 %, reddit 8.0 %, facebook 7.7 %,
  instagram 3.4 %. AI referrals are a real but small channel: **146 sessions, 1.9 %**, of which
  chatgpt.com is 44.
- **The homepage is the site's front door: 41.8 % of all entry sessions (3,172) and 26.2 % of
  pageviews, with a 46.4 % bounce rate.** Visual evidence of the title problem also lands here —
  landing titles are 60-plus characters ("MARINA Surigao Boat Club Cafè — Menu, Hours & Reviews |
  GroundsPH" is 69).
- **`/cafes` is a well-used page search cannot find.** 1,034 views, 1,668 pageviews, 53 s on page
  and a 15.3 % bounce rate — the best engaged surface on the site — while the Search Console export
  shows it at position 18.88 with 417 impressions. It is a page people use, not one search
  delivers; that is precisely what the crawlable-first-page fix addresses.
- **Cafe pages entered from search bounce hard and thin ones bounce hardest** — manapsol-baguio
  466 entries at 90.8 % bounce and 16.6 s, hana-coffee 92.5 % at 2.4 s, merci-bakery-brunch 88.4 %,
  concordias-cafe 85.2 % — while menu pages hold visitors (`common-ground/menu`: 270 views,
  69.6 % bounce; `h-proper-roasters/menu`: 74 views).
- **Mobile is the majority of visits (56.2 %, bounce 67.6 %) against desktop 43.8 %**, while 82 % of
  search impressions are mobile and mobile CTR (0.59 %) is half desktop's (1.18 %). Mobile
  impressions are not converting into visits, which is what a truncated snippet and an unoptimised
  photo-heavy page predict. The Google Search app's own browser accounts for 1.5 % of sessions, and
  Facebook and Instagram in-app browsers 4.9 % and 1.8 %.
- **Depth fell while sessions recovered**: 2025-12 ran 851 sessions with 4.3 pageviews per session,
  2026-12 ran 740 sessions with 1.6. Traffic volume recovered from the mid-year trough (337
  sessions in June) while per-visit depth halved — consistent with more arrivals landing on a
  single cafe page that has nothing further to offer.

Separately, the codebase has no public read path the browser can use: `api.grounds.ph` already
exposes every public read these pages need (cafes, cafe by slug, city listings, menu, reviews,
location lookup) and already allows the grounds.ph origins in CORS, but the System reads Postgres
directly for its server-rendered pages and through server actions for its interactive ones.

## Solution

The site becomes crawlable and accurate where the export says it is neither, and the public read
path moves onto the API that already serves it:

1. **Menus stop being advertised where they do not exist.** Cafe structured data carries `hasMenu`
   only when at least one available menu item exists; the cafe page's empty-menu state becomes an
   owner-facing prompt instead of "No menu items available yet"; an empty menu page stays `noindex`
   and is no longer linked. The remainder of the menu gap is content entry, which is out of scope.
2. **`/cafes` renders a crawlable first page.** The first page of the national catalogue is
   rendered on the server (data cached for a short interval) so the HTML contains cafe links. The
   near-me default is preserved: a visitor whose location is already known keeps the loading state
   and is never shown a flash of non-local cafes; a visitor with no known location sees the
   national list immediately and it filters to their city when location resolves — which also
   replaces today's blank skeleton during the up-to-10-second geolocation wait.
3. **The catalogue finder and location lookup talk to `api.grounds.ph` directly** from the browser
   through one new browser client module, including reverse geocoding (today a third-party
   Nominatim call). Nothing is proxied through a System route.
4. **One canonical city, and it is a shared rule.** Case, punctuation and a trailing "City" never
   create a second city: the city listing serves one canonical result set, a variant slug
   permanently redirects to the canonical one, and the sitemap emits the canonical URL once.
5. **City landing pages become real listing pages** composed from the site's existing card and
   chip design, showing each cafe's photo, rating, price, open state and amenities, plus links to
   the other cities in the same province.
6. **The duplicate cafe is merged non-destructively**: its reviews and visits move to the surviving
   record, the duplicate is unpublished (not deleted), and its slug redirects to the survivor.
7. **Titles and metadata are trimmed**: the cafe title carries the intent words within the mobile
   snippet; the `keywords` field is removed everywhere it is emitted.
8. **Images are optimized** by enabling the framework's image optimizer with the remote hosts that
   are already configured.
9. **The sitemap and the two rewritten SEO surfaces read from the API**: a new sitemap-feed
   endpoint on the API supplies every sitemap-eligible slug, and the catalogue's first page and the
   city landing pages fetch their data from the API at render time.

## User Stories

1. As Googlebot, I want `/cafes`' HTML to contain links to cafe pages and city landing pages, so
   that the catalogue has a crawl path beyond the sitemap and internal link equity reaches the cafe
   pages.
2. As a visitor arriving from a search for a cafe's menu, hours or reviews, I want the title to
   keep those intent words within the width a mobile result shows, so that I can tell the page
   answers my query before I click.
3. As a visitor on mobile, I want cafe photos delivered at a size suited to my screen, so the
   page loads quickly and the image does not delay the content I came for.
4. As Googlebot, I want the cafe page's JSON-LD to be valid — no `false` or `null` entries in
   `amenityFeature`, and no `hasMenu` when the menu is empty — so that the markup is not discarded
   as malformed.
5. As the owner of a cafe with no menu yet, I want the cafe page to show me a prompt to add one,
   instead of a public "No menu items available yet" line, so that the page is not thin content
   and I know what to do.
6. As Googlebot, I want an empty menu page to stay `noindex` and not be linked from the cafe page,
   so that the index contains no empty menu URLs.
7. As a visitor who lands on a city landing page, I want to see each cafe's photo, rating, price
   level, open state, amenities and a link to its page, so that I can choose a cafe without
   opening every listing.
8. As a visitor on a city landing page, I want links to the other cities in the same province, so
   that I can move to a neighbouring city without going back to the catalogue.
9. As a visitor searching for cafes in a city whose name is stored two ways, I want one page that
   lists every cafe in that city, so that I do not have to check two half-empty pages.
10. As Googlebot, I want the variant city URL to redirect permanently to the canonical one, so
    that duplicates do not compete and signals concentrate on one URL.
11. As Googlebot, I want the sitemap to list each canonical city URL once, so that the index
    is offered no duplicate city entries.
12. As a visitor on `/cafes` whose location is already known from a previous visit, I want the
    finder to keep its loading state until my local cafes arrive, so that I never see a list of
    distant cafes flash and then get replaced.
13. As a first-time visitor on `/cafes`, I want a list of cafes immediately rather than a blank
    skeleton while geolocation resolves, and I want it to filter to my city once my location
    arrives, so that the page is useful before and after I grant location access.
14. As a visitor on `/cafes` who has denied location access, I want the catalogue to stay usable
    with all my filters, search, sort and pagination as they behave today, so that nothing is lost
    by the change.
15. As a visitor, I want the search, filter, sort and pagination requests to go straight from my
    browser to the API, so that they are one hop instead of three and the site stays in sync with
    the API's catalogue rules.
16. As a visitor, I want reverse geocoding to use GroundsPH's own API instead of a third-party
    service, so that my location lookup does not depend on an outside rate-limited endpoint.
17. As a visitor who denies or cannot obtain location, I want the catalogue to render and behave
    without an error, so that the page still works.
18. As a developer, I want one browser client module with one API base URL, so that the API origin
    is a single value that can be changed in one place.
19. As a developer, I want a test that fails when a field the browser client reads disappears from
    the committed API contract, so that a contract change cannot silently blank a rendered field.
20. As an API consumer (the iOS app and the web frontend), I want existing public read response
    shapes to stay unchanged, so that nothing already shipped breaks.
21. As an API consumer, I want anonymous public reads to carry cache headers and authenticated
    responses to stay `private, no-store`, so that public data can be cached without ever leaking
    a private response.
22. As a site operator, I want the duplicate cafe's reviews and visits to end up on the surviving
    record with the duplicate unpublished and its URL redirected, so that no review is orphaned and
    no row is destroyed.
23. As a site operator, I want the merge migration to be reviewed and approved before it runs, so
    that a wrong mapping cannot remove a cafe's data.
24. As a maintainer, I want the canonical city rule to exist in exactly one module that both the
    API and the sitemap use, so that the two cannot disagree about which city a page belongs to.
25. As a maintainer, I want the sitemap to obtain its data from one API endpoint, so that the
    sitemap is not the last place reading every table directly.
26. As a maintainer, I want the sitemap-feed endpoint to be covered by the API's contract suite and
    `openapi.json` regenerated, so that the OpenAPI check passes.
27. As a maintainer, I want the catalogue's first page and the city landing pages to fetch the API
    at render time and render a real error state if that read fails, so that a failure is visible
    rather than silently rendered as an empty page.
28. As a developer, I want the rendered surfaces to be assertable without JavaScript, so that the
    crawlable output is provably present rather than assumed.

## Constraints & Non-Negotiables

- **No destructive SQL.** The duplicate-cafe merge moves rows and unpublishes one profile of a
  cafe; it deletes no row. It runs only after a human approves the row-level plan, per the repo's
  migration rule.
- **Additive migrations only**; existing public API response shapes unchanged. New fields would be
  additive; no field removal.
- **No new runtime dependency** in the System or the API for the browser client (hand-written, no
  codegen), and no new dependency for the city rule or the sitemap feed.
- **Mutations stay in the System.** Server actions do not move; nothing gets proxied. The browser
  calls `api.grounds.ph` directly for public reads, and the System server calls the API only
  because it is the HTML renderer.
- **Cache headers never leak.** `private, no-store` must continue to apply to any request that
  carries auth, whatever new public cache headers are added.
- **One API origin, one source of truth.** The browser client and the server helper resolve the
  API base from the same module; the hardcoded production origin lives in one place.
- **The near-me default is not changed.** Local-first ordering remains the default; "view all" stays
  a manual toggle.
- **No escape hatches:** no `any`, no `@ts-ignore`, no disabled tests, no weakened lint.
- The API must be sourced from `.env.local` to run its tests
  (`cd api && set -a && source ../.env.local && set +a && bun run test`), and `bun run openapi:check`
  must pass.
- Root tests are run isolated (`bun run test`, `--isolate`); root test files do not compile under
  `tsconfig.json`.

## Boundaries

**In scope**

- The seven fixes from the export, on their code side: menu surface/markup fixes; server-rendered
  crawlable `/cafes` first page; rich-result/schema validity; duplicate city canonicalisation and
  the duplicate-cafe merge; title and `keywords` cleanup; substantive city landing pages; image
  optimizer.
- The public read switch to `api.grounds.ph` for the catalogue finder, reverse geocoding, the
  catalogue's server-rendered first page, the city landing pages and the sitemap.
- API additions: public cache headers on anonymous public reads, canonical city matching on the
  city listing, one sitemap-feed endpoint, `openapi.json` regeneration.
- The browser API client module and its contract test.
- The city landing page composition, as committed in the mockup.

**Out of scope**

- Menu data entry for existing cafes (content ops, not code) — and any Google Search Console
  import pipeline. Cafe page views are already recorded; no product surface is built on them.
- Moving the cafe detail page or the cafe menu page to the API; they keep their current reads.
- Rewriting stored `city_municipality` values in production; canonicalisation is at query time.
- New API endpoints beyond the sitemap feed.
- Changing the robots policy or the AI-crawler block.
- Search Console result measurement or reporting.
- Any iOS changes.

## Implementation Decisions

### API

- **Public cache headers.** Anonymous public reads (cafes list, cafe by slug, city listing, menu,
  reviews, explore locations) gain a public cache lifetime; authenticated responses keep
  `private, no-store`. The guard that distinguishes them is the existing auth-carrying check.
- **Canonical city.** City matching ignores case, punctuation and a trailing "City", so a city
  stored two ways yields one result set from the API's city listing and from the `city` filter on
  the catalogue. The rule is a pure module with no database dependency, used by the API and by the
  System's sitemap; the API's Docker build must copy it.
- **Sitemap feed.** One endpoint returns every sitemap-eligible slug and `updatedAt` per section
  (cafes, menu-bearing cafes, blog posts, collections, crawls, public profiles, city pairs). It is
  public and listed in `openapi.json`; `bun run openapi:generate` is run and `openapi:check` passes.
- **No shape changes** to the existing public reads the website and app consume.

### System

- **Browser API client.** One hand-written module owning: the API base (via the existing single
  source-of-truth helper), the catalogue list request (same filters, sort and cursor pagination the
  finder uses today), and reverse geocoding via the API's location-reverse endpoint. It returns
  typed results and maps failures to a typed error. It is the only place the browser constructs an
  API URL.
- **Contract test** asserting that every response field the browser client reads is present in the
  committed `api/openapi.json` for that endpoint.
- **`/cafes`.** The first page of the national listing is rendered on the server from a
  server-side fetch of the API cached for a short interval. On the client: location known →
  loading state retained, no national paint, near-me fetched; location unknown → the rendered list
  stays until location resolves and then filters to the visitor's city. Reverse geocoding uses the
  API. Filters, search, sort, pagination and the "view all" toggle are unchanged in behaviour and
  now call the API directly.
- **City landing page.** Server component fetching the API's city listing, rendering the committed
  mockup's composition (the existing cafe card as a single-column stack, the province's other
  cities as a chip row). It renders with no client JavaScript. Its `noindex` rule for cities with
  fewer than two cafes is preserved. A variant city slug permanently redirects to the canonical
  slug.
- **Sitemap** becomes a consumer of the API's sitemap feed and emits canonical city URLs only.
- **Cafe SEO builders**: the cafe title drops the brand suffix so the intent words survive mobile
  truncation; `keywords` is removed from every metadata builder that emits it (layout, cafe page,
  catalogue, city pages); `hasMenu` is emitted only when the menu has at least one available item;
  `amenityFeature` never serialises `false`/`null`; the cafe page's empty-menu state becomes an
  owner prompt and renders no `/menu` link.
- **Merge.** The surviving record is `mimosa-cat-cafe-surigao-city-surigao-del-norte` (it holds the
  traffic and keeps its slug). Everything people attached to the duplicate (reviews, visits,
  favourites, collection and crawl entries, and any other association the row plan lists) moves to
  it, the duplicate is unpublished, and `mimoosa-cat-cafe-surigao-city-surigao-del-norte`
  permanently redirects to the survivor. The duplicate's photos and details stay on the hidden
  record. The row plan is approved before the migration reaches `prod`, and the migration changes
  nothing where the two records do not exist.
- **Corrected cafe details** (verified 2026-12-31): name **Mimoosa Cats Café**, the spelling on the
  cafe's own Facebook page and logo; address **2nd floor, Laugo Animal Hospital, 86 Borromeo St,
  Brgy. Taft, Surigao City, 8400 Surigao del Norte**; coordinates **9.789185, 125.496947** (the
  Google Maps pin of the building, 12 m from the cafe's own pin). The survivor also takes the
  duplicate's email, `mimoosacatscafe@gmail.com`. The duplicate's stored pin (10.32192, 123.981)
  was in Cebu. Opening hours are 10:00–18:30 daily (approved by the user, 2026-12-31).
- **Render-time failures are visible.** Where a rendered surface reads the API and that read
  fails, the page renders its error state; it never renders an empty list or a silent fallback to
  the database.
- **Images**: the global `unoptimized` flag is removed, keeping the already-configured remote
  image hosts, and a local production build serves an optimized image successfully. Images from
  any other source (provider avatars, sponsor logos, pasted URLs, local previews) stay
  unoptimized and keep displaying.
- **Cards without JavaScript.** Server-rendered listings use the existing cafe card's markup
  without its entrance fade, so every card is visible before any script runs.
- **No flash for a known location.** The server cannot read a saved location, so a small inline
  script hides the server-rendered list and shows the loading state before first paint when a
  location is already saved.
- **City chips on `/cafes`.** A "Browse by city" chip row below the list links every city landing
  page, in the mockup's chip style, present in the server HTML.
- **Empty menu.** Both empty-menu states on the cafe page keep their box and their Suggest and Scan
  buttons for every visitor; only the text changes, to "Know what they serve? Add the menu."

### Release order

Two releases. **Stage 1** is the API work plus the website work that does not depend on it, and ends
when the API is confirmed live. **Stage 2** is the website work that reads the new API behaviour.

### Independent areas (for slicing and parallel work)

Six areas with disjoint seams, safe to work as one stream:

- **A — API:** public cache headers, canonical city matching, the sitemap-feed endpoint, contract
  suite, `openapi.json`. Seam S1.
- **B — Browser client:** the client module, its contract test, the catalogue finder switch and the
  reverse-geocoding switch. Seam S2.
- **C — SEO builders:** title trim, `keywords` removal, `hasMenu` gating, JSON-LD serialisation,
  canonical city slug/path and sitemap dedupe. Seam S3.
- **D — Rendered composition:** the `/cafes` server-rendered first page and the city landing page
  against the committed mockup. Seam S4.
- **E — Routing and data:** the permanent redirects and the duplicate-cafe merge migration. Seam S5.
- **F — Images:** the optimizer configuration and its verification. No seam; a one-line change with
  its own check.

A and B share the contract in `openapi.json`, so B's contract test is written against A's
regenerated contract; D consumes B's client for the `/cafes` first page only, which is why D can
render against a stubbed client result.

## Design

- **Rules:** `docs/brand-guidelines.md` — §3.1 core tokens, §3.2 opacity ladder, §3.5 colour rules,
  §4.2 type scale, §5.2 icon sizes, §6.2 corner radius, §6.4 surfaces, §6.5 motion. Tickets cite
  those sections rather than inventing values.
- **Composition:** `docs/design/2026-12-31-city-landing-mockup.html` fixes the city landing page:
  the server-rendered shell, the H1/lede copy carrying the counts, the existing cafe card as a
  single-column stack, and the "other cities in this province" chip row built from the finder's
  existing filter-chip classes. The mockup renders with the site's compiled Tailwind CSS copied
  from the live sibling page and reuses the live site's markup, so it is the shipped design system
  rather than a new one. The `/cafes` change has no visual change: its composition is unchanged and
  only its first paint and data source change.
- **Chosen options (recorded by the user, 2026-12-31):** server-rendered city page with the
  existing cafe card; no new card variant; the mockup is a committed real file, not a description;
  the catalogue's composition is untouched.
- **Under-specified:** the city landing page's render-failure state is not drawn; it follows the
  site's existing error states, owned by the city page ticket.
- **Width (user, 2026-12-31):** the city landing page is full width with the `/cafes` list's side
  padding and no maximum width. Its heading and lede are centered like the `/cafes` heading.
- **Amendment (approved 2026-12-31):** `/cafes` gains the "Browse by city" chip row, composed like
  the mockup's chip row; the cafe page's empty-menu text changes as recorded above. These are the
  only visible changes outside the city landing page.
- **Committed artefacts:** `docs/design/2026-12-31-city-landing-mockup.html`,
  `docs/adr/0009-public-reads-live-in-the-api.md`.

## Testing Decisions

- **Seams**
  - **S1 — API public read contract** (`GET /v1/cafes`, `/v1/cafes/{slug}`,
    `/v1/cafes/locations/{province}/{city}`, `/{slug}/menu`, `/{slug}/reviews`,
    `/v1/explore/locations/reverse`, `/v1/sitemap`). Catches: response shape, filters, cursor
    pagination, canonical city matching, cache headers on anonymous vs authenticated requests,
    sitemap-feed contents. Misses: what the System renders; real browser CORS.
  - **S2 — System browser API client** (one module plus its contract test). Catches: request URL and
    query construction, base-URL resolution, error mapping, drift between the fields it reads and
    `api/openapi.json`. Misses: live network, React state.
  - **S3 — SEO builders** (`utils/seo/cafe-seo.ts`, `utils/seo/location-query.ts`,
    `utils/seo/sitemap.ts`, `utils/seo/landing-metadata.ts`). Catches: title/meta output, absence of
    `keywords`, `hasMenu` gating, JSON-LD serialisation, canonical city slug/path, sitemap dedupe,
    `noindex` rules. Misses: how Google interprets the markup; redirect wiring.
  - **S4 — Server-rendered listing composition** (`/cafes` first page, city landing page). Catches,
    through cookieless HTML assertions: links present without JavaScript, cafe fields rendered, no
    menu link when empty, near-me default intact. Misses: hydration timing, network.
  - **S5 — Routing and the merge migration** (301s for a canonical city and the duplicate cafe;
    the merge migration). Catches: redirect status and target, row-level outcome (reviews/visits
    moved, duplicate unpublished) on a scratch database. Misses: production data review, CDN cache.
- **What makes a good test here:** public behaviour and independent expected values. Fixtures hold
  absolute expected URLs and slugs, never values derived from the implementation; no mocking of
  internals; API tests run against the real database as the API suite already does.
- **Prior art:** `utils/seo/__tests__/cafe-seo.test.ts` and `app/__tests__/sitemap.test.ts` for
  the pure builders; `api`'s contract suite for the API surface; the differential harness pattern
  for contract drift.
- **E2E: OPTED-IN** — cookieless HTML assertions for `/cafes` and a city landing page (links and
  listing text present without JavaScript), and the redirect/canonical behaviour for a variant city
  slug.

## Migration & Rollback

- The canonical city change is read-time and reversible: nothing in the database changes; the
  redirect and the matching rule can be reverted in one change.
- The duplicate-cafe merge is the only data change: reviews and visits move, the duplicate is
  unpublished and a permanent redirect is added. The row-level plan is approved before it runs, and
  because no row is deleted the pre-merge state can be restored by reversing the moves.
- The API additions are additive: new endpoint, new cache headers, a matching rule. Rolling them
  back leaves the existing shapes intact.
- Enabling the image optimizer is a one-line revert.
- Rolling back the API switch on any surface is a per-surface change: each surface fetches the API
  in one place.

## Docs & Communication

- `GLOSSARY.md` gains **Canonical city**, **City landing page** and **Duplicate cafe**.
- `docs/adr/0009-public-reads-live-in-the-api.md` records the amendment to ADR 0004 that the
  consumer of this spec needs to read.
- `docs/api-changelog.md` records the new sitemap-feed endpoint and the public cache headers;
  `api/openapi.json` is regenerated.
- `.env.example` documents the new browser API origin behaviour and the build-time requirement for
  any override.
- No README change is required; the runbook for the one-off merge is the migration's own plan.

## Domain Model

- **Glossary:** **Canonical city** (the one identity a province+city pair resolves to, with
  variants redirecting to it), **City landing page** (the page for one canonical city), **Duplicate
  cafe** (two records for one real cafe: one survives, the other is unpublished and redirects).
- **ADR 0009** amends ADR 0004: public reads live in the API, the browser calls it directly, and
  the server fetches it only when rendering HTML. Mutations and server actions stay put.

## Open Questions

- **Menu data entry** for high-impression cafes: owned by the site operator, to be worked from a
  Search Console export since the demand signal lives outside the database. Needed before the
  menu-page win can be realised.
- **Importing Search Console impressions** into the product (a data pipeline) — owner: the site
  operator; resolve when menu prioritisation needs a repeatable signal.
- **Menu priority list** — no ticket; a one-off read-only query over recorded page views, handed to
  the site operator on request.
- **Row-level approval of the duplicate-cafe merge** — owner: the site operator, must be resolved
  before the migration runs.
- **Stored `city_municipality` cleanup** (normalising the values themselves rather than matching at
  query time) — deferred; revisit if new duplicates keep appearing.
- **Moving the cafe detail and menu pages onto the API** — a later amendment to ADR 0009's scope.
- **Whether the AI-crawler block in the robots policy should stay** — out of scope, but now
  measurable: AI referrals are 146 sessions (1.9 %) with chatgpt.com at 44, while `robots.ts`
  disallows GPTBot, ChatGPT-User, CCBot, Google-Extended, anthropic-ai and Claude-Web. Owner: the
  site operator; resolve separately.
- **The homepage as an entry page** — 41.8 % of entry sessions with a 46.4 % bounce rate, and it
  carries no cafe links a visitor arriving on a cafe query can act on. Owner: the site operator;
  resolve after this spec lands, since the catalogue directory and the city pages are the surfaces
  meant to absorb that traffic first.
- **A retired Ko-fi link is still being clicked** — `ko-fi.com/adrianbonpin` recorded 4 outbound
  clicks in the year after the Buy Me a Coffee migration. Out of scope here; reported to the site
  operator as a leftover to remove.
