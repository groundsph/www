# Flow: cafes-cookieless

**Result: PASS**

## Setup
- Commit: `3616b73f` (branch `feat/seo-search-console-fixes-s2`)
- API: `PORT=3101 CORS_ALLOWED_ORIGINS="https://grounds.ph,http://127.0.0.1:3121" bun run start` (against `gph-dev` from `.env.local`)
- Web: `API_BASE_URL=http://127.0.0.1:3101 NEXT_PUBLIC_API_URL=http://127.0.0.1:3101 bun run build` then `bun start -- -p 3121`
- No cookies, no JavaScript for the primary assertions: plain `curl` fetch.

## Request
```sh
curl -sS -D cafes.headers.txt -o cafes.html \
  -w "status=%{http_code} size=%{size_download}\n" http://127.0.0.1:3121/cafes
```

Observed: `HTTP/1.1 200 OK`, 138353 bytes, `Content-Type: text/html; charset=utf-8`.
Headers saved at `/tmp/www-seo-e2e-last/cafes.headers.txt`; raw HTML at `/tmp/www-seo-e2e-last/cafes.html`.

```
HTTP/1.1 200 OK
Vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding
Link: </>; rel=preconnect; crossorigin=""
X-Powered-By: Next.js
Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate
Content-Type: text/html; charset=utf-8
```

## Assertions

| Assertion | Expected | Observed | Result |
|---|---|---|---|
| HTML contains cafe links `href="/cafes/…"` with `data-cafe-slug` | 10 cards with matching hrefs | 10 cards with `data-cafe-slug`; 10 matching `href="/cafes/<slug>"`; slug set equals href set | PASS |
| Cards have no `opacity:0` | 0 card elements dimmed | 0 of 10 card `<a>` tags carry `opacity` or inline `style`; headless computed style: `cardsWithOpacityZero: 0` | PASS |
| No `/menu` links in empty-menu state | 0 menu links | `grep href*="/menu"` -> 0; `stage-14-no-menu-cafe` card segment contains no `/menu` | PASS |
| "Browse by city" row links every city landing page | all 6 canonical city pages | `<h2>Browse by city</h2>` present; 6 chips: Baguio, Cebu City, Makati, Cagayan de Oro, Opol, Tagoloan — same 6 city URLs as `/sitemap.xml` | PASS |
| Headless network log has no Nominatim/OSM requests | 0 | 33 requests total; hosts `127.0.0.1:3121`, `127.0.0.1:3101`, `localhost:3000`, `stat.ranio.xyz`; `nominatim\|openstreetmap\|overpass\|osm` matches = 0 | PASS |

### Card slugs (10, first-page order)
```
stage-14-no-menu-cafe
stage-13-baguio-beta
stage-13-baguio-alpha
stage-11-opol-cafe
stage-11-tagoloan-cafe
stage-11-gamma-cup
stage-11-beta-brew
stage-11-alpha-roast
existing-77ab3d31-4204-4977-a9b8-d76e55b5c1a9
existing-2f30297c-e7aa-48fb-af79-345578b4a746
```

### Raw excerpt — card anchor (empty-menu cafe)
```html
<a href="/cafes/stage-14-no-menu-cafe" data-cafe-slug="stage-14-no-menu-cafe" class="py-4 px-6 bg-background rounded-xl border-2 border-text/5 flex flex-col-reverse md:flex-row gap-4 md:gap-0 group shadow-lg shadow-black/10 "><div class="flex-1 flex flex-col md:pr-24"><div class="flex flex-row"><div class="flex flex-col flex-1"><h3 class="text-xl md:text-2xl lg:text-3xl font-bold flex flex-row gap-x-2 flex-wrap items-center">Stage 14 No Menu Cafe<svg … class="lucide lucide-badge-check w-5 h-5" aria-hidden="true">…</svg></h3>…
```
No `/menu` href in that card. The verified badge is still rendered for this fixture (true).

### Raw excerpt — "Browse by city" row
```html
<section class="mt-4"><h2 class="text-lg sm:text-xl font-semibold mb-3">Browse by city</h2><div class="flex flex-row gap-2 flex-wrap"><a href="/cafes/location/benguet/baguio" class="…">Baguio</a><a href="/cafes/location/cebu/cebu-city" class="…">Cebu City</a><a href="/cafes/location/metro-manila/makati" class="…">Makati</a><a href="/cafes/location/misamis-oriental/cagayan-de-oro" class="…">Cagayan de Oro</a><a href="/cafes/location/misamis-oriental/opol" class="…">Opol</a><a href="/cafes/location/misamis-oriental/tagoloan" class="…">Tagoloan</a></div></section>
```

### Other opacity usage
`grep 'opacity:0\|opacity-0\|opacity: 0' cafes.html` -> 12 occurrences, all outside cafe cards (header logo/chevron containers and hover-reveal image controls). No card element is dimmed.

## Browser check (headless, explicit session `www-seo-e2e-last`, 390x844)
```sh
agent-browser --session www-seo-e2e-last set viewport 390 844
agent-browser --session www-seo-e2e-last open "http://127.0.0.1:3121/cafes"
agent-browser --session www-seo-e2e-last eval "…"
agent-browser --session www-seo-e2e-last network requests --json > cafes.network.json
```
Result: `{"cardCount":10,"cardsWithOpacityZero":0,"menuLinks":0,"browseHeading":"Browse by city","cities":6}`.
Title: `Cafes in the Philippines — Browse by City, WiFi & Menu | GroundsPH`.
Network log: `/tmp/www-seo-e2e-last/cafes.network.json` (33 requests, 0 Nominatim/OSM hosts).

Screenshot capture via CDP `Page.captureScreenshot` timed out in this headless environment; DOM/computed-style checks above passed instead.

## Difference from committed report (`docs/superpowers/e2e/cafes-cookieless.md`, pass on `79558dd0`)
- HTML byte size 137992 -> 138353 (+361); same 10 slugs/order, same 6 city chips, same 0 card opacity/menu assertions.
- Web port 3120 -> 3121 per task; commit `79558dd0` -> `3616b73f`; `/cafes` header now includes `Link: </>; rel=preconnect; crossorigin=""`.
- Added explicit headless network log assertion (0 Nominatim/OSM requests); screenshots not refreshed due to CDP timeout.
