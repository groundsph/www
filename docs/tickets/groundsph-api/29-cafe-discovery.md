# 29: Cafe discovery: list, count, bulk, detail

**What to build:** A visitor can browse the catalogue with the filters the product already offers, page
through it without rows repeating, and open a cafe's full detail in one request.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`cafes`),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Route-group map), `GLOSSARY.md`, ADR-0002.

**Seams:** the HTTP surface and the auth guard boundary. Catches a filter that behaves differently from
the website and a detail response that needs several round trips. Misses query performance.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/75
**Tracker state:** in_progress
**Status:** done

- [x] [test] A visitor lists cafes with the product's existing filters and pages through them with a
  stable cursor
- [x] [test] The published count matches the number of rows the list returns across all pages
- [x] [test] A bulk request by identifier or slug returns the requested cafes and refuses more than the
  declared maximum
- [x] [test] A detail request with an include parameter returns the named related data in one response
- [x] [test] A **Test cafe** never appears in the list, the count, the bulk response or the detail
  response for a visitor
- [x] [test] A cafe that is unpublished or deactivated does not appear for a visitor
- [x] [test] A missing cafe returns the not-found code, distinct from forbidden
- [x] [inspect] The differential harness reports the list and detail results as equivalent to the
  website's own
