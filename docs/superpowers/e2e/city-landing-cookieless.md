# Flow: city-landing-cookieless

**Result: PASS**

## Requests (cookieless plain HTTP)
```sh
curl -sS -D city.headers.txt -o city.html \
  -w "status=%{http_code} size=%{size_download}\n" \
  http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro

curl -sS -o tagoloan.html -w "status=%{http_code} size=%{size_download}\n" \
  http://127.0.0.1:3121/cafes/location/misamis-oriental/tagoloan

curl -sS -o unknown.html -w "status=%{http_code} size=%{size_download}\n" \
  http://127.0.0.1:3121/cafes/location/misamis-oriental/not-a-real-city
```

Raw files: `/tmp/www-seo-e2e-last/city.html`, `tagoloan.html`, `unknown.html`, `city.headers.txt`.

## Assertions

| Assertion | Expected | Observed | Result |
|---|---|---|---|
| Canonical city page 200 | 200 | `HTTP/1.1 200 OK`, 88880 bytes | PASS |
| Lists every cafe of canonical city as a card linking to it | 3 fixture cafes | 3 card anchors: `/cafes/stage-11-alpha-roast`, `/cafes/stage-11-beta-brew`, `/cafes/stage-11-gamma-cup`; names present (Stage 11 Alpha Roast / Beta Brew / Gamma Cup) | PASS |
| Lede counts accurate | 3 cafes, 2 WiFi, 2 outlets, 1 work-friendly, 2 pet-friendly | HTML lede: "lists 3 cafes … 2 with WiFi, 2 with power outlets, 1 that is work-friendly and 2 that are pet-friendly" | PASS |
| Province's other-city chip links | Opol, Tagoloan | both present under "Other cities in Misamis Oriental": `/cafes/location/misamis-oriental/opol` (Opol), `/cafes/location/misamis-oriental/tagoloan` (Tagoloan) | PASS |
| One-cafe city has `noindex` | `<meta name="robots" content="noindex…">` | Tagoloan (1 cafe) 200, 52370 bytes, `<meta name="robots" content="noindex, nofollow"/>` | PASS |
| Unknown city 404 | 404 | `status=404`, 16528 bytes for `/cafes/location/misamis-oriental/not-a-real-city` | PASS |
| Indexable canonical city metadata | index + canonical | `<meta name="robots" content="index, follow"/>`, `<link rel="canonical" href="https://localhost:3000/cafes/location/misamis-oriental/cagayan-de-oro"/>` | PASS |
| Headless network log has no Nominatim/OSM requests | 0 | 33 requests total; hosts `127.0.0.1:3121`, `localhost:3000`, `stat.ranio.xyz`; `nominatim\|openstreetmap\|overpass\|osm` matches = 0 | PASS |

### Raw excerpt — head/title/canonical
```html
<title>Best Cafes in Cagayan de Oro, Misamis Oriental | GroundsPH</title>
<meta name="robots" content="index, follow"/>
<link rel="canonical" href="https://localhost:3000/cafes/location/misamis-oriental/cagayan-de-oro"/>
```
(Base URL is `localhost:3000` because `.env.local` sets `NEXT_PUBLIC_SITE_URL="https://localhost:3000"` for local runs.)

### Raw excerpt — lede (comments stripped)
> Looking for a cafe in Cagayan de Oro? GroundsPH lists 3 cafes in Cagayan de Oro, Misamis Oriental, including 2 with WiFi, 2 with power outlets, 1 that is work-friendly and 2 that are pet-friendly. Compare menus, reviews and opening hours before you go.

### Raw excerpt — cards
```html
<a href="/cafes/stage-11-alpha-roast" data-cafe-slug="stage-11-alpha-roast" class="py-4 px-6 bg-background rounded-xl border-2 border-text/5 flex flex-col-reverse md:flex-row gap-4 md:gap-0 group shadow-lg shadow-black/10 ">
<a href="/cafes/stage-11-beta-brew" data-cafe-slug="stage-11-beta-brew" class="…">
<a href="/cafes/stage-11-gamma-cup" data-cafe-slug="stage-11-gamma-cup" class="…">
```

### Raw excerpt — chip row
```html
<h2 class="text-lg sm:text-xl font-semibold mb-3">Other cities in Misamis Oriental</h2>
<div class="flex flex-row gap-2 flex-wrap">
  <a href="/cafes/location/misamis-oriental/opol" class="…">Opol</a>
  <a href="/cafes/location/misamis-oriental/tagoloan" class="…">Tagoloan</a>
</div>
```

### Raw excerpt — Tagoloan (one-cafe city)
```html
<title>Best Cafes in Tagoloan, Misamis Oriental | GroundsPH</title>
<meta name="robots" content="noindex, nofollow"/>
<a href="/cafes/stage-11-tagoloan-cafe" data-cafe-slug="stage-11-tagoloan-cafe" class="…">
```
Lede counts: 1 cafe, 1 WiFi, 1 outlet, 1 work-friendly, 1 pet-friendly. Single card slug: `stage-11-tagoloan-cafe`.

### Unknown city
`GET /cafes/location/misamis-oriental/not-a-real-city` -> `404` (16528-byte error page).

## Headless browser check (explicit session `www-seo-e2e-last`, 390x844)
- URL: `http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro`
- Title: `Best Cafes in Cagayan de Oro, Misamis Oriental | GroundsPH`
- `data-cafe-slug` = `["stage-11-alpha-roast","stage-11-beta-brew","stage-11-gamma-cup"]`
- Links = the 3 cafe links plus the Opol and Tagoloan chips
- Computed card opacity zero count = 0
- Network log `/tmp/www-seo-e2e-last/city.network.json` (33 requests, 0 Nominatim/OSM hosts)

## Difference from committed report (`docs/superpowers/e2e/city-landing-cookieless.md`, pass on `79558dd0`)
- Canonical page HTML 88519 -> 88880 bytes (+361); unknown-city page 16244 -> 16528 (+284); same statuses, cafe cards, lede counts, chips and meta tags.
- Web port 3120 -> 3121; commit `79558dd0` -> `3616b73f`.
- Added explicit headless network log assertion (0 Nominatim/OSM requests); screenshot not refreshed due to CDP timeout.
