# Flow: city-variant-redirect

**Result: PASS**

## Request (cookieless plain HTTP)
```sh
curl -sS -D variant.headers.txt -o variant.body \
  -w "status=%{http_code} size=%{size_download}\n" \
  http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro-city
```

Response: `status=301`, 47 bytes, saved at `/tmp/www-seo-e2e-last/variant.headers.txt`.

```
HTTP/1.1 301 Moved Permanently
location: /cafes/location/misamis-oriental/cagayan-de-oro
Date: Thu, 31 Dec 2026 16:10:24 GMT
Connection: keep-alive
Keep-Alive: timeout=5
Transfer-Encoding: chunked
```

## Assertions

| Assertion | Expected | Observed | Result |
|---|---|---|---|
| Variant city slug status | 301 | `301 Moved Permanently` | PASS |
| `Location` header | `/cafes/location/misamis-oriental/cagayan-de-oro` | `location: /cafes/location/misamis-oriental/cagayan-de-oro` | PASS |
| Headless browser follows redirect to canonical page listing same cafes | lands on canonical, 3 cafes | URL `http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro`; title `Best Cafes in Cagayan de Oro, Misamis Oriental \| GroundsPH`; DOM slugs `["stage-11-alpha-roast","stage-11-beta-brew","stage-11-gamma-cup"]` | PASS |
| `/sitemap.xml` contains canonical city URL once | 1 occurrence | 1 `<loc>https://localhost:3000/cafes/location/misamis-oriental/cagayan-de-oro</loc>` | PASS |
| `/sitemap.xml` has no `cagayan-de-oro-city` entry | 0 | `grep -c 'cagayan-de-oro-city'` = 0 | PASS |

### Browser verification (headless, explicit session `www-seo-e2e-last`)
```sh
agent-browser --session www-seo-e2e-last set viewport 390 844
agent-browser --session www-seo-e2e-last open "http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro-city"
agent-browser --session www-seo-e2e-last get url
agent-browser --session www-seo-e2e-last get title
agent-browser --session www-seo-e2e-last eval "JSON.stringify({slugEls:[...document.querySelectorAll('[data-cafe-slug]')].map(e=>e.getAttribute('data-cafe-slug'))})"
```
Observed:
```
http://127.0.0.1:3121/cafes/location/misamis-oriental/cagayan-de-oro
Best Cafes in Cagayan de Oro, Misamis Oriental | GroundsPH
{"slugEls":["stage-11-alpha-roast","stage-11-beta-brew","stage-11-gamma-cup"]}
```

### Sitemap excerpt
```sh
curl -sS -o sitemap.xml -w "sitemap status=%{http_code} size=%{size_download}\n" http://127.0.0.1:3121/sitemap.xml
grep -o '<loc>[^<]*cagayan-de-oro[^<]*</loc>' sitemap.xml
grep -c 'cagayan-de-oro-city' sitemap.xml
```
Output:
```
sitemap status=200 size=8146
<loc>https://localhost:3000/cafes/location/misamis-oriental/cagayan-de-oro</loc>
0
```
All 6 location entries present once each (benguet/baguio, cebu/cebu-city, metro-manila/makati, misamis-oriental/cagayan-de-oro, misamis-oriental/opol, misamis-oriental/tagoloan). Total `<loc>` entries: 46.

## Difference from committed report (`docs/superpowers/e2e/city-variant-redirect.md`, pass on `79558dd0`)
- Identical status/headers/sitemap counts; sitemap byte size unchanged at 8146, 46 locs.
- Web port 3120 -> 3121; commit `79558dd0` -> `3616b73f`; screenshot not refreshed due to CDP timeout.
