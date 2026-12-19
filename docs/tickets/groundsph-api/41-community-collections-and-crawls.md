# 41: Community: collections and crawls

**What to build:** A visitor browses public collections and crawls, and a signed-in person creates,
edits, reorders and deletes their own, adds and removes cafes, and likes, saves and reports other
people's.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`community`), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a person editing another person's
collection and a like that double-counts. Misses the cafe-membership rules.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/85
**Tracker state:** in_progress
**Status:** done

- [x] [test] A visitor pages through public collections and crawls with sort and search
- [x] [test] A person creates, edits, reorders and deletes their own collection or crawl, and is refused
  someone else's
- [x] [test] A person adds and removes cafes in their own collection
- [x] [test] Liking, saving and reporting are toggles or one-shot actions that do not double-count
- [x] [test] A collection's member cafes exclude **Test cafes** for a visitor
- [x] [inspect] The differential harness reports collection and crawl reads as equivalent to the website's
