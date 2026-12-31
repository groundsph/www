# 0009: Public reads live in the API and the browser calls it directly

**Status:** Accepted (amends 0004)
**Date:** 2026-12-31

## Context

ADR 0004 rejected "have the System call the API over the network" as a blanket rewrite of the
frozen application, and the System's public pages kept reading Postgres directly: the sitemap,
the city landing pages and the menu page import the schema, and the catalogue finder reads through
a server action. The API has since grown a complete public read surface — `GET /v1/cafes`,
`/v1/cafes/{slug}`, `/v1/cafes/locations/{province}/{city}`, `/{slug}/menu`, `/{slug}/reviews`,
`/v1/explore/locations/*` — and its CORS policy already allows the grounds.ph origins with
credentials. The Search Console export of 2026-12-31 showed that the site's crawlable output, not
its rankings, was the bottleneck: the catalogue page shipped zero cafe links and the city landing
pages shipped no cafe data at all.

## Decision

Public reads belong to the API. The browser calls `api.grounds.ph` directly for interactive
public reads — the catalogue finder and the location lookup — with no System route in front of
it: the System never proxies a client call. Server-rendered pages fetch the API only because the
server is the renderer of the HTML (the catalogue's first page, city landing pages, the sitemap).
Server actions and every mutation stay in the System until retirement, so ADR 0004's rejection of
replacing server actions with network calls is unchanged.

Sites that render from the API treat a failed read as a partial failure of that page, not as a
reason to fall back to the database.

## Consequences

- The System gains a render-time dependency on the API for the surfaces it renders: API downtime
  degrades those pages, and their error path must be a real error state, never a silent fallback.
- Anonymous public reads must stay credential-free; the CORS allow-list and the `Vary: Origin`
  behaviour are load-bearing for the website.
- Public read endpoints gain public cache headers, which must never apply to an authenticated
  response.
- The city canonicalisation rule has to be shared rather than duplicated a third time: the API
  serves the city listing and the System's sitemap enumerates the same cities.
- Business logic stays duplicated under 0004; only the read path moves.
- Cafe detail and menu pages are out of this decision's first step and keep their direct reads;
  moving them is a later change to this record's scope, not a new decision.
