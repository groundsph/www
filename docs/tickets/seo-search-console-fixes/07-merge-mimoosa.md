# 07: Merge the two Mimoosa records

**What to build:** Visitors find one Mimoosa Cats Café with the right name, place and hours; the old address redirects to it; nothing anyone attached to either record is lost.

**Type:** chore

**Blocked by:** 06 (both change the framework config)

**Group:** solo

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`. Existing: migrations in `drizzle/migrations/`, applied by the API's migrate job; redirects in `next.config.ts`.

**Seams:** the migration on a scratch database (catches row outcomes; misses real production rows) and the redirect.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/168
**Tracker state:** done
**Status:** done

- [x] [inspect] A row plan lists every table that references a cafe, with the duplicate's row count read through a read-only method or stated as unknown, and what happens to each
- [x] [test] On a scratch database, reviews, visits, favourites, collection and crawl entries and every other planned association move to the survivor; unique conflicts (same person, same day, same collection) are resolved without deleting a row
- [x] [test] The survivor's rating statistics are correct after the move
- [x] [test] The survivor gets: name `Mimoosa Cats Café`; address `2nd floor, Laugo Animal Hospital, 86 Borromeo St, Brgy. Taft, Surigao City, 8400 Surigao del Norte`; coordinates 9.789185, 125.496947; email `mimoosacatscafe@gmail.com`; hours 10:00–18:30 every day; its slug unchanged
- [x] [test] The duplicate is unpublished, not deleted
- [x] [test] The migration changes nothing when either slug is absent, and is safe to run once on any database
- [x] [test] `/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte` and its `/menu` permanently redirect to the survivor
- [x] [inspect] No `DELETE`, `DROP` or `TRUNCATE` in the migration

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.
