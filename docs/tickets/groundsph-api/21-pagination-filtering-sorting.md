# 21: Pagination, filtering, sorting and the include convention

**What to build:** Lists page with a stable cursor so an item inserted mid-scroll never repeats or
disappears, every list declares a closed set of sorts, and a detail screen can fetch everything it needs
in one round trip.

**Type:** feature

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Pagination, filtering, sorting),
`GLOSSARY.md`.

**Seams:** the HTTP surface. Catches an unstable page boundary, an undeclared sort and a chatty detail
screen. Misses query performance.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/65
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] Paging through a list while rows are inserted returns every row exactly once
- [ ] [test] A cursor whose sort key does not match the requested sort is refused
- [ ] [test] Every list endpoint accepts only sorts from its declared set, and equal sort values are
  ordered deterministically
- [ ] [test] A sort that would reorder a list when a row changes is not offered to ordinary callers
- [ ] [test] A detail endpoint with an include parameter returns the named related data in one response
- [ ] [inspect] No list endpoint pages by offset; the report names the pagination primitive it inspected
