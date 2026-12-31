# 14: Stage 2 design check — report

**Type:** test (inspection only; no application code changed)
**Stage:** 2
**Surfaces:** the city landing page `/cafes/location/misamis-oriental/cagayan-de-oro`; `/cafes` loaded (server-rendered first page + "Browse by city" row); `/cafes` saved-location loading state; the cafe page with no available menu items `/cafes/stage-14-no-menu-cafe`.
**Targets:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md` §Design, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html`, ticket 11 Visual target, ticket 13 Visual target, ticket 05 Visual target, ticket 04 Visual target, and the earlier stage-1 report `docs/tickets/seo-search-console-fixes/08-stage-1-design-check/report.md` (existing findings 04-F1 and 05-F1 referenced, not re-filed).

## Provenance

| Item | Value |
|---|---|
| Integration SHA | `8b8a14411287efaa65440f0c7bf903054805ed35` (integration tip at dispatch; includes tickets 01–13) |
| Worktree / branch | `/private/tmp/www-seo-wt/ticket-14`, branch `seo/ticket-14` |
| Setup | `bun install --frozen-lockfile` (root and `api/`; lockfiles unchanged) |
| Build | `API_BASE_URL=http://127.0.0.1:3101 NEXT_PUBLIC_API_URL=http://127.0.0.1:3101 bun run build` (production build) |
| Web server | `bunx next start -p 3116 -H 127.0.0.1` — port **3116**, never 3000; stopped after capture |
| API server | `cd api && set -a && source ../.env.local && set +a && PORT=3101 CORS_ALLOWED_ORIGINS="http://127.0.0.1:3116,http://localhost:3116,https://localhost:3000,https://grounds.ph" bun run start` — port **3101**; stopped after capture |
| Database | `.env.local` `DATABASE_URL` = `postgresql://…@100.123.182.127:6001/dev` (`gph-dev` sandbox); the commented prod URL was never used |
| Browser | Playwright headless Chromium (`chromium_headless_shell` 1260, `headless: true`), light colour scheme, `deviceScaleFactor: 1`. No headed browser, no shared or auto-connected profile. |
| Viewports | portrait 390×844, landscape 1440×900 |
| Analytics banner | suppressed before load via `localStorage["analytics-acknowledged"] = "true"` so it does not overlay captures |
| Saved-location loading | `sessionStorage.grounds_location = {"city":"Cagayan de Oro","region":"Northern Mindanao"}` set via an init script **before page scripts**; browser requests matching `**/v1/cafes**` were delayed 20 s so the loading state persisted after hydration; capture taken ~1.2 s after `domcontentloaded` |
| `/cafes` loaded | headless geolocation is unavailable/denied, so the client finder fetch runs and replaces the server first page; captured after the card entrance animation settled (computed `opacity: 1`). The bottom viewport capture was taken after scrolling to the bottom, where the existing infinite scroll loaded the remaining 4 rows of the 14-cafe fixture database, and is positioned to show the last card, end-of-list text and the "Browse by city" row. |
| Checks | `bun lint` — 0 errors (87 pre-existing warnings); `bunx tsc --noEmit` — exit 0 (after `bun run build` generated ignored `next-env.d.ts`); `bun run build` — success; `bun run test` — 2031 pass, 0 fail across 284 files |

## Fixtures seeded in shared `gph-dev`

Left in place for later checks; no existing probe or fixture rows were modified or deleted. The shared `gph-dev` snapshot contained the 5 `stage-11-*` fixtures (the two Cagayan de Oro canonical variants, Opol, Tagoloan), 2 `stage-13-*` Baguio fixtures and 6 `existing-*` probe rows; the earlier `stage-08-fixture-cafe` row was not present in this snapshot.

| Table | Row | Key fields |
|---|---|---|
| `cafes` | id `14000000-0000-4000-8000-000000000014`, slug `stage-14-no-menu-cafe`, name `Stage 14 No Menu Cafe` | `is_published = true`, `is_active = true`, `is_verified = true`, `is_test = false`, `price_level = mid`, `coffee_style = classic`, address `42 Osmena Boulevard, Cebu City, 6000 Cebu`, `Cebu City / Cebu / Central Visayas`, all days `24 hours`, `has_wifi = true`, `has_sockets = true`, `has_parking = true`, `is_pet_friendly = false`, `is_work_friendly = true`, specialty `{specialty_coffee,pastries}`, tags `{cozy,modern}`, thumbnail a `cdn.grounds.ph` image |
| `cafe_menu_items` | id `14000000-0000-4000-8000-000000000114`, cafe_id `14000000-0000-4000-8000-000000000014`, `Seasonal Latte` | category `Specialty`, price `160`, **`is_available = false`** — 1 menu row, 0 available menu items, so the cafe page renders its empty-menu state |

This is why "Cebu City" appears in the `/cafes` "Browse by city" row and why `Stage 14 No Menu Cafe` is the first recommended card in the fixture database; these are fixture-data values, not design deviations.

## Screenshot index

All files are in this report directory (`docs/tickets/seo-search-console-fixes/14-design-check/`).

| Surface / state | Portrait 390×844 | Landscape 1440×900 | Element crops |
|---|---|---|---|
| City landing page `/cafes/location/misamis-oriental/cagayan-de-oro` | `city-portrait-390x844.png`, `city-full-portrait.png` | `city-landscape-1440x900.png`, `city-full-landscape.png` | `city-header-crop-{portrait,landscape}.png`, `city-card-crop-{portrait,landscape}.png`, `city-chip-row-crop-{portrait,landscape}.png` |
| `/cafes` loaded (server-rendered first page + Browse by city row) | `cafes-loaded-portrait-390x844.png`, `cafes-loaded-bottom-portrait-390x844.png` | `cafes-loaded-landscape-1440x900.png`, `cafes-loaded-bottom-landscape-1440x900.png` | `cafes-browse-city-crop-{portrait,landscape}.png` |
| `/cafes` saved-location loading state | `cafes-loading-portrait-390x844.png` | `cafes-loading-landscape-1440x900.png` | `cafes-loading-skeleton-crop-{portrait,landscape}.png` |
| Cafe page with no menu `/cafes/stage-14-no-menu-cafe` | `cafe-nomenu-portrait-390x844.png` (mobile state, Menu tab selected) | `cafe-nomenu-landscape-1440x900.png` (desktop state) | `cafe-nomenu-mobile-crop.png`, `cafe-nomenu-mobile-box-crop.png`, `cafe-nomenu-desktop-box-crop.png` |

Text verified in the screenshots and DOM:

- City page: H1 `Best Cafes in Cagayan de Oro, Misamis Oriental`; lede counts `3 cafes … 2 with WiFi, 2 with power outlets, 1 that is work-friendly and 2 that are pet-friendly`; all 3 canonical cafes (`stage-11-alpha-roast`, `stage-11-beta-brew`, `stage-11-gamma-cup`) render as cards; "Other cities in Misamis Oriental" chips link Opol and Tagoloan.
- `/cafes`: 10 server-rendered cafe links in HTML (`href="/cafes/…"`), "Browse by city" heading and 6 city landing links in the server HTML; loaded screenshots show the finder list; loading screenshots show 4 skeleton cards and **no** cafe card.
- Cafe page: both empty-menu states render `Know what they serve? Add the menu.` and keep `Log an Item` and `Scan Menu`; no `/menu` link is rendered, and the available menu is empty despite one unavailable menu row.

## Surface 1 — city landing page `/cafes/location/misamis-oriental/cagayan-de-oro`

### Target

- Ticket 11 Visual target: main `w-full min-h-screen px-6 py-12`; full width like the `/cafes` list with no `max-w-*` cap on the page or the card stack; header `flex flex-col gap-2 items-center text-center mb-8`; H1 `text-3xl md:text-4xl font-bold`; lede `text-text/70 max-w-2xl`; single-column card stack with `pb-6`; heading "Other cities in \<Province\>" `text-lg sm:text-xl font-semibold mb-3`; chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50`.
- Mockup `docs/design/2026-12-31-city-landing-mockup.html`: exact DOM/classes as quoted below; the card is the existing `CafeCard` unchanged.
- Brand guidelines §3.1, §3.2, §3.5, §4.2, §5.2, §6.2, §6.4.

### Per-element table

Measured computed styles are from the production build; portrait is 390×844 and landscape 1440×900.

| Element | Target / rule | Shipped (measured) | Screenshot / verdict |
|---|---|---|---|
| Page shell `main` | Mockup/ticket 11: `w-full min-h-screen px-6 py-12`; full width, no `max-w-*` cap | `<main class="w-full min-h-screen px-6 py-12">`; computed width `1440px` landscape / `390px` portrait, padding `48px` top/bottom and `24px` left/right, `max-width: none` | `city-{portrait,landscape}-*.png`, `city-full-*.png` — **Match.** |
| Header block | Mockup: `flex flex-col gap-2 items-center text-center mb-8` | Exact classes; computed `display:flex`, column, centered, gap `8px`, `margin-bottom: 32px`, `text-align:center` | `city-header-crop-{portrait,landscape}.png` — **Match.** |
| H1 | Ticket 11/mockup: `text-3xl md:text-4xl font-bold`; §4.2 weight 700 | Exact classes; `30px/36px/700` portrait, `36px/40px/700` landscape; color `rgb(84,51,16)` = `#543310` (`text` §3.1). Text `Best Cafes in Cagayan de Oro, Misamis Oriental` | `city-header-crop-*.png` — **Match.** |
| Lede | Ticket 11/mockup: `text-text/70 max-w-2xl`; carries accurate counts | Exact classes; computed `16px/400`, `max-width: 672px`, centered, `text/70`. Text carries `3 cafes`, `2 with WiFi`, `2 with power outlets`, `1 that is work-friendly`, `2 that are pet-friendly`. Singular/plural agreement (`that is`) adapts the mockup's example wording (`that are`) for a count of 1 | `city-header-crop-*.png` — **Match**; copy carrier verified against ticket 11 criterion. |
| Single-column card stack | Mockup/ticket 11: `div.flex.flex-col` with each card in `div.pb-6`; no max-width cap; full width | `div.flex.flex-col` > 3 × `div.pb-6`; `pb-6` wrapper class exact; full width (stack spans the `main` content width) | `city-portrait-390x844.png`, `city-landscape-1440x900.png` — **Match.** |
| Card anchor | Ticket 04/11 + mockup card stack: `py-4 px-6 bg-background rounded-xl border-2 border-text/5 flex flex-col-reverse md:flex-row gap-4 md:gap-0 group shadow-lg shadow-black/10`; existing card unchanged | Exact class string; `href="/cafes/<slug>"` and `data-cafe-slug` present. Computed `background-color: rgb(248,244,225)` = `#F8F4E1` (`background` §3.1), `border-top-width: 2px`, border `text/5`, `border-radius: 12px` (`rounded-xl` §6.2), `box-shadow` `0 10px 15px -3px rgb(0 0 0 / .1)` + `0 4px 6px -4px` (`shadow-lg`), padding `16px 24px`; portrait `flex-direction: column-reverse`, gap `16px`; landscape `row`, gap `0px` | `city-card-crop-{portrait,landscape}.png`, `city-landscape-1440x900.png` — **Match** composition/tokens/radius/shadow. Surface differs from general §6.4 (`bg-tertiary` + `border-border`) and heading from §4.2's page/card heading row; required by the specific mockup/"existing card unchanged" target and already documented as **04-F1** (not re-filed). |
| Image panel | Mockup: `flex-1 relative object-clip aspect-square md:aspect-auto`; image `object-cover rounded-2xl` | Wrapper exact classes; computed `flex-grow: 1`, `position: relative`; portrait `aspect-ratio: 1 / 1`, landscape `auto`. `<img class="object-cover rounded-2xl">` with Next image fill inline positioning; computed `object-fit: cover`, `border-radius: 16px` (`rounded-2xl` §6.2) | `city-card-crop-{portrait,landscape}.png` — **Match.** Optimizer `srcset`/blur placeholder comes from ticket 06, geometry matches the mockup. |
| Text column | Mockup: `flex-1 flex flex-col md:pr-24`; header row `flex flex-row`; name/address column `flex flex-col flex-1` | Exact classes | `city-card-crop-*.png` — **Match.** |
| Cafe name `h3` | Mockup: `text-xl md:text-2xl lg:text-3xl font-bold flex flex-row gap-x-2 flex-wrap items-center`; §3.1 `text` espresso | Exact classes; computed `20px/700` portrait, `30px/700` landscape, color `#543310`. Verified fixtures render the existing `lucide-badge-check w-5 h-5` icon inside the heading (card component behavior) | `city-card-crop-*.png` — **Match** mockup/existing card. Heading differs from §4.2 general card heading, documented in **04-F1**; the verified badge is data-driven existing card behavior (see under-specified). |
| Address | `text-xs md:text-sm font-semibold text-text/60` | Exact classes; computed `12px/600` portrait, `14px/600` landscape, `text/60`; e.g. `12 Don Apolinar Velez St, Cagayan de Oro, 9000 Misamis Oriental` | `city-card-crop-*.png` — **Match.** |
| Price pill | Mockup: `text-xs md:text-sm font-semibold text-background px-3 py-1 bg-secondary h-max rounded-full`; §3.1 secondary `#AF8F6F` | Exact classes; computed `background-color: rgb(175,143,111)` = `#AF8F6F`, color `rgb(248,244,225)` = `#F8F4E1`, `border-radius` full, `12px/600` portrait, `14px/600` landscape, padding `4px 12px`. Text renders spaced `₱ ₱ ₱` / `₱ ₱` / `₱` via `getPriceLevel` | `city-card-crop-*.png`, `city-landscape-1440x900.png` — **Match** classes/token. Spaced price characters vs mockup's compact `₱₱₱` is pre-existing and documented as **04-F1** (not re-filed). |
| Meta row (star, rating, reviews, roaster/style, bullets, open badge) | Mockup: `flex flex-row flex-wrap items-center gap-2 mt-2 text-xs md:text-sm`; star `w-4 h-4 fill-text text-text`; meta spans `text-text/60`; bullets `text-text/30`; open badge `text-xs font-bold px-2 py-0.5 rounded-full bg-green-200/40 text-green-700` | Exact classes. Computed row `display:flex`, `flex-wrap: wrap`, `align-items:center`, `gap: 8px`, `margin-top: 8px`, `12px` portrait / `14px` landscape. Star svg `lucide-star w-4 h-4 fill-text text-text`, `16px`, `color` and `fill` `#543310`. Fixture data renders `4.6`, `(42 reviews)`, bullets, `Roaster: Bukidnon Roasters`, `artisan` (`capitalize`), and green badge `Open 24 Hours` | `city-card-crop-*.png`, `city-landscape-1440x900.png` — **Match** composition/classes/tokens. Data values differ from the mockup's example (`N/A`, `(0 reviews)`, `Artisan`, closing time, absent roaster); data differences are not design deviations (see under-specified). |
| Divider | `h-0.5 w-full bg-text/20 mt-1` | Exact classes | `city-card-crop-*.png` — **Match.** |
| Amenity icon row | Mockup container `flex flex-row items-center gap-3 mt-3`; Lucide `w-4 h-4`, 16 px (§5.2), currentColor (§5.1) | Container exact; fixture alpha renders 5 icons (`WiFi`, `Power Outlets`, `Parking`, `Air Conditioning`, `Work Friendly`) from its truthy flags; mockup example shows 3. Each wrapper `text-text opacity-70 hover:opacity-100 transition-[color,opacity]`; computed color `#543310`, `opacity: 0.7`, transition `color, opacity` `0.3s`; svg `w-4 h-4`, computed `16px`, currentColor | `city-card-crop-*.png` — **Match at rest** to mockup/ticket target; wrapper uses `opacity-70` rather than slash-alpha, required by AGENTS.md Lucide rule and brand §5.1 (same as 08 report Surface 1). Icon count is data-driven (under-specified). |
| Description | `text-sm font-semibold text-text mt-2` | Exact classes; computed `14px/600`, `#543310` | `city-card-crop-*.png` — **Match.** |
| Specialty chips | Row `flex flex-row overflow-x-auto gap-1.5 mt-5`; chips `text-xs px-2 py-0.5 bg-primary/10 text-nowrap h-max font-semibold capitalize` | Exact classes; fixture renders `Specialty Coffee`, `Pastries` (text lowercase, CSS `capitalize`) | `city-card-crop-*.png` — **Match.** |
| Vibe tags | Row `flex flex-row overflow-x-auto gap-1.5 mt-3`; chips `text-xs px-2 py-0.5 bg-tertiary/20 shadow-inner text-nowrap font-semibold rounded-full text-text/80 h-max` | Exact classes; fixture renders `#cozy`, `#minimalist` | `city-card-crop-*.png` — **Match.** |
| "View Details" row | Mockup: `py-1 w-max flex flex-row items-center gap-2 font-semibold italic text-text/60 mt-4 transition-colors group-hover:text-text relative overflow-clip px-1`; arrow `w-4 h-4` | Exact classes; arrow `lucide-arrow-right w-4 h-4`. Existing hover overlay nodes (absolute `right-full` / `opacity-0` children) are hidden at rest | `city-card-crop-*.png` — **Match at rest**; hover state is under-specified. |
| "Other cities" section | Mockup/ticket 11: heading "Other cities in \<Province\>" `text-lg sm:text-xl font-semibold mb-3`; container `flex flex-row gap-2 flex-wrap`; chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50` (mockup also has `transition-all`) | `<section class="mt-4">`; `<h2 class="text-lg sm:text-xl font-semibold mb-3">Other cities in Misamis Oriental</h2>`; computed `18px/600` portrait, `20px/600` landscape, `margin-bottom: 12px`. Container `flex flex-row gap-2 flex-wrap`. Chips class exact plus mockup's `transition-all`; computed padding `4px 12px`, radius full, `12px/500`, `1px` border `text/20`, transparent background, `text/70`. Chips `Opol` → `/cafes/location/misamis-oriental/opol`, `Tagoloan` → `/cafes/location/misamis-oriental/tagoloan` | `city-chip-row-crop-{portrait,landscape}.png` — **Match** ticket 11 and mockup (the ticket's quoted chip list omits `transition-all`, which the mockup includes and the shipped chip row carries). |
| Orientation | Portrait: image above text (`flex-col-reverse`); landscape: text left, image right (`md:flex-row`) | Verified in `city-portrait-390x844.png` / `city-landscape-1440x900.png`; card crop portrait/landscape shows both orientations | **Match.** |

## Surface 2 — `/cafes` loaded

### Target

- Ticket 13 Visual target: brand §4.2, §6.2; **"The finder's composition is unchanged."** New "Browse by city" row below the list: heading `text-lg sm:text-xl font-semibold mb-3`, chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50` in `flex flex-row gap-2 flex-wrap`, as the chip row in `docs/design/2026-12-31-city-landing-mockup.html`.
- Ticket 13 server-render criterion: cookieless HTML contains the first page of cafe links and a link to every city landing page.
- Ticket 04/mockup card target applies to the card rows (same `CafeCard` component; documented 04-F1 applies).

### Per-element table

| Element | Target / rule | Shipped (measured) | Screenshot / verdict |
|---|---|---|---|
| Finder section shell | Ticket 13: finder composition unchanged | `section.w-full.flex-1.py-6.flex.flex-col.gap-6.px-6`; unchanged by ticket 13 (diff adds server wrappers and the city chip row) | `cafes-loaded-{portrait,landscape}-*.png` — **Match** unchanged composition. No artefact defines this shell's composition beyond brand tokens (under-specified, same as 08 report). |
| Finder heading + tagline | Pre-existing composition unchanged; §4.2 general | `<h2 class="font-semibold text-3xl md:text-4xl lg:text-5xl">Cafes</h2>` computed `30px/600` portrait, `48px/600` landscape; tagline `Find the perfect spot for your next brew or work session.` beneath. Typography does not match a §4.2 table row, but ticket 13 explicitly requires the finder composition unchanged; no change was made | `cafes-loaded-{portrait,landscape}-*.png` — **Match** ticket 13's "unchanged" criterion; pre-existing composition, reported under-specified rather than filed as a new deviation. |
| MiniSubmitCafeBanner, search, Filters, Recommended sort, Surprise Me, view toggle, chat button | Pre-existing composition unchanged | Existing components render unchanged (`Know a great cafe? Share it with our community!` banner, `Search cafes...`, `Filters`, `Recommended`, `Surprise Me`, list/map toggle) | `cafes-loaded-{portrait,landscape}-*.png` — **Unchanged/under-specified**; no artefact defines these elements. |
| Server-rendered first page + list wrappers | Ticket 13: first page cafe links present in cookieless HTML; server list hidden only when location is saved | Cookieless HTML contains `href="/cafes/stage-11-…"`, `href="/cafes/stage-13-…"`, `href="/cafes/stage-14-no-menu-cafe"` cards (10 first-page rows in the fixture DB). DOM: `#cafes-list.flex.flex-col` > `[data-cafes-server-loading].hidden` (`display:none`) + `[data-cafes-server-list]`. Loaded screenshots show the first card (`Stage 14 No Menu Cafe`) then list; first card computed `opacity: 1` after the client entrance animation settled | `cafes-loaded-portrait-390x844.png`, `cafes-loaded-landscape-1440x900.png`, `cafes-loaded-bottom-portrait-390x844.png`, `cafes-loaded-bottom-landscape-1440x900.png` — **Match.** |
| Card row composition | Existing `CafeCard` unchanged; ticket 04 target / mockup | Card anchor class/styling identical to Surface 1 (`py-4 px-6 bg-background rounded-xl border-2 border-text/5 flex flex-col-reverse md:flex-row … shadow-lg shadow-black/10`), computed `#F8F4E1`, `2px` `text/5` border, radius `12px`, shadow-lg; first row in `cafes-loaded` is the seeded `Stage 14 No Menu Cafe` fixture. After scrolling to the bottom, existing infinite scroll appended the remaining 4 fixture cafes (14 total) and showed `You have reached the end` | `cafes-loaded-*` — **Match** existing card/mockup; card surface/heading vs §4.2/§6.4 is documented **04-F1**, not re-filed. |
| "Browse by city" row | Ticket 13: new row below the list; heading `text-lg sm:text-xl font-semibold mb-3`; chips `px-3 py-1 rounded-full text-xs font-medium border bg-transparent text-text/70 border-text/20 hover:border-text/50` in `flex flex-row gap-2 flex-wrap`, mockup chip row style | `<section class="mt-4">` after `#cafes-list`; `<h2 class="text-lg sm:text-xl font-semibold mb-3">Browse by city</h2>` computed `18px/600` portrait, `20px/600` landscape, `margin-bottom: 12px`; container `flex flex-row gap-2 flex-wrap`; chip class exact plus mockup's `transition-all`; computed padding `4px 12px`, radius full, `12px/500`, `1px` border `text/20`, transparent background, `text/70`. Six chips in the fixture DB: `Baguio` → `/cafes/location/benguet/baguio`, `Cebu City` → `/cafes/location/cebu/cebu-city`, `Makati` → `/cafes/location/metro-manila/makati`, `Cagayan de Oro` → `/cafes/location/misamis-oriental/cagayan-de-oro`, `Opol` → `/cafes/location/misamis-oriental/opol`, `Tagoloan` → `/cafes/location/misamis-oriental/tagoloan`. Present in server HTML | `cafes-browse-city-crop-{portrait,landscape}.png`, `cafes-loaded-bottom-{portrait,landscape}-*.png` — **Match** ticket 13 and mockup chip row. |
| Orientation | Portrait/landscape both keep the single-column finder; chip row wraps (`flex-wrap`) | Portrait chips wrap onto 2 lines (`Baguio`, `Cebu City`, `Makati` / `Cagayan de Oro`, `Opol`, `Tagoloan`); landscape chips sit on one line. Both orientations show the list above the chip row | `cafes-loaded-bottom-portrait-390x844.png`, `cafes-loaded-bottom-landscape-1440x900.png` — **Match.** |

## Surface 3 — `/cafes` saved-location loading state

### Target

- Ticket 13 criterion: "With a saved location, the server list is hidden before first paint and the loading state shows until near-me results arrive."
- Ticket 13 inspect criterion: "Recorded screenshots or video of the saved-location load show no national list."
- Visual target: the loading state's detailed visual is not drawn by any artefact; the existing finder skeleton composition is the shipped loading state. Reported as under-specified beyond the criteria below.

### Per-element table

| Element | Target / rule | Shipped (measured) | Screenshot / verdict |
|---|---|---|---|
| Pre-paint hide/show script | Ticket 13: server list hidden before first paint and loading state shown | Inline script in server HTML reads `sessionStorage["grounds_location"]`, injects `<style id="cafes-saved-location-style">[data-cafes-server-list]{display:none!important}[data-cafes-server-loading]{display:block!important}</style>` into `<head>` before paint. Measured with saved location set before page scripts: style element present with exact text, `[data-cafes-server-list]` computed `display: none`, `[data-cafes-server-loading]` computed `display: block` | `cafes-loading-portrait-390x844.png`, `cafes-loading-landscape-1440x900.png` — **Match criterion.** |
| Server list / national list | Ticket 13 inspect criterion: no national list visible; server list hidden | `[data-cafes-server-list]` hidden (`display: none`, visible height false); after hydration with saved location the client clears `cafes` state (`[]`), so DOM cafe links in the server-list wrapper were 0 and visible cafe links were 0 at capture. Screenshots show no cafe card, only skeletons | `cafes-loading-{portrait,landscape}-*.png` — **Match criteria** ("no national list"). |
| Loading skeleton | Ticket 13: loading state shows until near-me results arrive; composition unchanged | `[data-cafes-server-loading]` visible with 4 skeleton cards; classes `py-4 px-6 bg-background shadow-lg shadow-black/10 rounded-xl flex flex-col-reverse md:flex-row gap-4 md:gap-0` with `animate-pulse` placeholder bars and rounded image block; portrait stack height `2232px`, landscape `992px`. The browser's `/v1/cafes` request was delayed 20 s, so the loading state was still pending at capture | `cafes-loading-{portrait,landscape}-*.png`, `cafes-loading-skeleton-crop-{portrait,landscape}.png` — **Match** loading state criterion; skeleton visual is existing finder composition, under-specified by any artefact. |
| Location/filter state during load | No artefact defines loading-state filter chrome | Active filter chip renders `Near Cagayan de Oro`; Filters control displays count `1`; this is the existing finder's auto-enabled near-me filter state while the near-me request is pending | `cafes-loading-{portrait,landscape}-*.png` — reported under-specified; consistent with ticket 13's saved-location near-me flow. |
| "Browse by city" row during load | Server-rendered row remains present below the list | Row present in DOM below the loading wrapper in both orientations (`cityRowPresent: true`); it is below the 4-card skeleton stack, so not in the initial viewport of the loading captures. No criterion requires it above the fold | DOM verified on both captures — **Match** server-rendered row unchanged. |
| Orientation | Portrait and landscape both show the loading skeleton with no cafe card | Verified in both viewport screenshots and crops | **Match.** |

## Surface 4 — cafe page with no menu `/cafes/stage-14-no-menu-cafe`

### Target

- Ticket 05 Visual target: brand §4.2, §6.4. "Composition is the existing empty-menu box, unchanged (`bg-tertiary/30 p-8 rounded-xl text-center space-y-4`, text `text-text/50`, two buttons); only its text changes. No mockup section covers the cafe page."
- Ticket 05 criterion: with no available item, both cafe-page empty states read "Know what they serve? Add the menu.", keep the Suggest and Scan buttons, and render no `/menu` link.
- Existing stage-1 findings **05-F1** (quoted class list describes the desktop state only; mobile composition is `div.space-y-4 > div.text-center py-8 text-text/50 bg-tertiary/30 rounded-xl` with the buttons outside the box) and the 08 report's box-surface/§6.4 note are referenced, not re-filed.

### Desktop empty state (landscape 1440×900, `#desktop-body` visible)

| Element | Target / rule | Shipped (measured) | Screenshot / verdict |
|---|---|---|---|
| Single composition box | Ticket 05: `bg-tertiary/30 p-8 rounded-xl text-center space-y-4` | `div.bg-tertiary/30.p-8.rounded-xl.text-center.space-y-4`; computed background tertiary/30, `border-radius: 12px`, padding `32px` all sides, `text-align: center`, no border | `cafe-nomenu-landscape-1440x900.png`, `cafe-nomenu-desktop-box-crop.png` — **Match** exact quoted class list. Box surface vs §6.4 general (`bg-tertiary` + `border-border`) is a deviation required by ticket 05's exact quoted composition, already noted in the 08 report (not re-filed). |
| Text | Ticket 05: text `text-text/50`; copy "Know what they serve? Add the menu." | `<p class="text-text/50">Know what they serve? Add the menu.</p>`; computed `16px/400` (§4.2 body), `text/50`. Menu section heading `Menu` (`text-xl font-semibold`) unchanged | `cafe-nomenu-desktop-box-crop.png`, `cafe-nomenu-landscape-1440x900.png` — **Match.** |
| Two buttons | Ticket 05: keep the Suggest and Scan buttons; inside the box | Inside the box: `Log an Item` (Suggest control) and `Scan Menu`, rendered as controls in `div.flex.justify-center.gap-3`; visible in desktop capture. No `/menu` link in the section (`menuLinkCountInSection: 0`) | `cafe-nomenu-desktop-box-crop.png`, `cafe-nomenu-landscape-1440x900.png` — **Match** criterion. |
| Surrounding cafe page | Brand §4.2/§6.4; no mockup covers the cafe page | Existing composition unchanged (amenities box, story placeholder, sidebar details/map/visitors, reviews, footer) | `cafe-nomenu-landscape-1440x900.png` — under-specified outside the box (not graded; same as 08). |

### Mobile empty state (portrait 390×844, `section.md:hidden` visible, Menu tab selected)

| Element | Target / rule | Shipped (measured) | Screenshot / verdict |
|---|---|---|---|
| Wrapper + box composition | Ticket 05 quoted single box `bg-tertiary/30 p-8 rounded-xl text-center space-y-4`; also "composition is the existing empty-menu box, unchanged … only its text changes" | Outer `div.space-y-4`; inner box `div.text-center.py-8.text-text/50.bg-tertiary/30.rounded-xl`; computed padding `32px 0px` (`py-8`), radius `12px`, centered, background tertiary/30; buttons are a sibling `div.flex.justify-center.gap-3` **outside** the box | `cafe-nomenu-portrait-390x844.png`, `cafe-nomenu-mobile-crop.png`, `cafe-nomenu-mobile-box-crop.png` — **Deviation from the literal quoted class list**, already documented as **05-F1**: the quote matches desktop only, and "composition unchanged, only its text changes" governs mobile (same classes as before). Not re-filed. |
| Box surface vs §6.4 | §6.4 general `bg-tertiary` + `border-border` | `bg-tertiary/30`, no border, `rounded-xl` | Same deviation as desktop, required by ticket 05's quoted composition/unchanged criterion; noted in 08 report (not re-filed). |
| Text | Ticket 05: text `text-text/50`; copy "Know what they serve? Add the menu." | `<p>Know what they serve? Add the menu.</p>` inside the box; `text-text/50` is on the box and inherited by the `p` (computed `16px/400`, `text/50`) | `cafe-nomenu-mobile-box-crop.png`, `cafe-nomenu-portrait-390x844.png` — **Match** copy/rendered colour/type (same as 08 report). |
| Two buttons | Ticket 05: keep the Suggest and Scan buttons; no `/menu` link | `Log an Item` and `Scan Menu` visible below the box in `flex justify-center gap-3`; no `/menu` link (`menuLinkCountInSection: 0`) | `cafe-nomenu-portrait-390x844.png`, `cafe-nomenu-mobile-crop.png` — **Match** criterion/unchanged composition. |
| Menu tab indicator | Not defined by ticket 05 | Existing `CafeTabs` Menu tab shows a small primary dot because `menuCount === 0`; About/Details/Reviews tabs unchanged | `cafe-nomenu-portrait-390x844.png` — existing unchanged behavior; under-specified. |
| Screen context / layout selection | Brand §4.2/§6.4; no mockup covers the cafe page; mobile/desktop sections switch at `md` | Portrait shows mobile section and Menu tab; landscape shows `#desktop-body`; hero, tabs, sidebar, map, reviews and footer are existing composition unchanged | `cafe-nomenu-portrait-390x844.png`, `cafe-nomenu-landscape-1440x900.png` — under-specified outside the empty-menu state (not graded; same as 08). |

## Under-specified surfaces (reported, not graded)

| Surface | Why under-specified | Derived / owner |
|---|---|---|
| City page render-failure state | Ticket 11 Visual target explicitly marks it under-specified (follows the finder's existing error state, owner ticket 11); not among the screens requested here | Ticket 11 / existing finder error-state pattern |
| City page and `/cafes` card data-driven variations (verified check badge inside `h3`, number of amenity icons, presence of roaster segment, open-status wording, rating/review counts, price spacing) | Mockup sample data uses unverified cafés with 3 amenity icons, `N/A`, `(0 reviews)`, no roaster, and compact `₱₱₱`; existing `CafeCard` renders from live fields. The price spacing difference is already documented as 04-F1 | Existing `CafeCard`; data values are fixtures, not design targets |
| `/cafes` surrounding page (heading typography, tagline, `MiniSubmitCafeBanner`, search/filter/sort/surprise/view-toggle controls, chat button, analytics notice, empty/error/end-of-list states) | Ticket 13 says the finder composition is unchanged; no mockup or ticket defines this page's composition beyond brand tokens | Owner ticket 13 / product owner if a target is needed (same as 08 report) |
| `/cafes` saved-location loading-state visual details (skeleton card count/shape, active `Near Cagayan de Oro` chip, Filters count `1`, placement of the city row below the skeleton) | Ticket 13 only requires that the server list is hidden before first paint, the loading state shows, and no national list is shown; no artefact draws the loading state | Existing finder skeleton; owner ticket 13 |
| Card hover/focus and entrance-motion states on city page and `/cafes` | Mockup is static HTML with no hover/active markup; hover overlay nodes remain hidden at rest, and entrance fade exists only on the client `AnimatedCafeCard` list | Ticket 04/13 behaviour seams; visual target defines resting state only |
| Cafe page outside the empty-menu state (hero, badges, tabs, details sidebar, map, reviews, story placeholder, footer, Menu-tab missing-menu dot) | Ticket 05 Visual target covers only the empty-menu box; no mockup covers the cafe page; existing composition unchanged | Existing cafe page; no artefact defines it |
| Empty-menu button styles (`Log an Item`, `Scan Menu`) | Ticket 05 fixes composition as unchanged and brand §4.2/§6.4 do not prescribe these inline button classes; §6.3 patterns are not cited by 05 | Existing classes preserved; owner 05/later if a shared Button primitive is desired (brand §12 gap 4; same as 08 report) |
| Mobile vs desktop empty-menu layout selection | Breakpoint layout (`section.md:hidden` vs `#desktop-body.hidden.md:grid`) means each orientation shows one state; no target defines a mobile desktop-style box or vice versa | Reported rather than graded; see 05-F1 for the quoted-class mismatch |

## Findings filed against owning tickets

No **new** findings are filed by ticket 14 against tickets 11, 13, 05 or 04. No owning ticket file was edited with a "Findings from 14" section.

| ID | Owning ticket | Status in this pass | Evidence |
|---|---|---|---|
| **04-F1** | 04 | **Existing, not re-filed.** Still visible on the city page and `/cafes`: mockup compact `₱₱₱` vs spaced `₱ ₱ ₱` via `getPriceLevel` (fixtures render spaced), and card title/surface classes differ from brand §4.2/§6.4; required by the specific mockup/"existing card unchanged" target | `city-card-crop-*.png`, `cafes-loaded-*.png`; computed card/title/price styles in Surface 1 and Surface 2 tables |
| **05-F1** | 05 | **Existing, not re-filed.** The quoted empty-menu composition `bg-tertiary/30 p-8 rounded-xl text-center space-y-4` matches the desktop state; mobile is `div.space-y-4 > div.text-center py-8 text-text/50 bg-tertiary/30 rounded-xl` with the buttons outside the box. Ticket 05 requires composition unchanged except text, so mobile is kept as-is | `cafe-nomenu-landscape-1440x900.png` + `cafe-nomenu-desktop-box-crop.png` vs `cafe-nomenu-portrait-390x844.png` + `cafe-nomenu-mobile-crop.png`; computed styles in Surface 4 tables |

No finding is filed against 11 or 13: the city landing page matches ticket 11's quoted classes and mockup element for element, and the `/cafes` "Browse by city" row matches ticket 13's quoted classes and the mockup chip row element for element, with the finder composition left unchanged.
