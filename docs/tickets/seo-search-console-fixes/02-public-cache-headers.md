# 02: Cache public API reads

**What to build:** Anonymous reads of the catalogue, a cafe, a city listing, a menu, reviews and the location tree are cacheable for a short time; any request carrying auth stays `private, no-store`.

**Type:** perf

**Blocked by:** None (can start immediately)

**Group:** A

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, ADR-0009. Existing: the auth-carrying private-cache guard in `api/src/contract/plugin.ts`.

**Seams:** public read endpoints, anonymous and authenticated (catches header values; misses CDN behaviour).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/163
**Tracker state:** done
**Status:** done

- [x] [test] Anonymous GETs of the cafe list, cafe by slug, city listing, menu, reviews and `/v1/explore/locations` return `cache-control: public, max-age=60`
- [x] [test] The same requests with a session cookie or bearer token return `private, no-store`
- [x] [test] Reverse-geocode, lookup-from-IP, open-now lists and error responses gain no public cache header
- [x] [test] A cross-origin response still carries `Vary: Origin` and the allowed origin
- [x] [inspect] `docs/api-changelog.md` records the headers

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
