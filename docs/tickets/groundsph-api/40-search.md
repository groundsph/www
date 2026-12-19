# 40: Search: unified and typed

**What to build:** One search box finds cafes, people, blog posts, crawls, collections, events and menu
items, and a client can search each of those on its own.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`search`), `GLOSSARY.md`,
ADR-0002.

**Seams:** the HTTP surface. Catches a search that returns a private profile or a **Test cafe**, and a
query built by string concatenation. Misses ranking quality.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/84
**Tracker state:** in_progress
**Status:** done

- [x] [test] Unified search returns results across every entity the product searches, with the
  person and menu-item prefixes preserved
- [x] [test] Typed search returns the same rows the unified search returns for that entity
- [x] [test] Search never returns a private profile, a **Test cafe** or an unpublished cafe
- [x] [test] A query containing pattern characters is treated as literal text
- [x] [test] Search is rate limited
- [x] [inspect] No search path uses the dead full-text column; the report names the column it searched on
