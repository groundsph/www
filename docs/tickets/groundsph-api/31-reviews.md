# 31: Reviews

**What to build:** A signed-in person can write, edit and delete their own review with photos, like and
report other people's, and see recent reviews across the catalogue.

**Type:** feature

**Blocked by:** 29

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`reviews`), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a person editing another person's review
and a like that double-counts. Misses the badge rules a review triggers.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/109
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A signed-in person creates a review with photos, and a retry with the same idempotency key
  does not create a second one
- [ ] [test] A person edits and deletes their own review and is refused someone else's
- [ ] [test] Liking a review twice removes the like rather than counting it twice
- [ ] [test] Reporting a review reaches the product's auto-flag threshold
- [ ] [test] A person can read their own review for a cafe without listing every review
- [ ] [test] Recent reviews across the catalogue exclude **Test cafes**
- [ ] [inspect] The differential harness reports review creation as leaving equivalent stored state
