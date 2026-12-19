# 34: Public profiles

**What to build:** A visitor can read another person's public profile and everything attached to it, and
a private profile is indistinguishable from one that does not exist.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`users`),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Constraints), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a private profile leaking its
existence, and a caller asserting who they are. Misses the follow rules.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/78
**Tracker state:** blocked
**Status:** ready

- [x] [test] A visitor reads a person's profile, reviews, collections, crawls, visits, badges and
  contributions
- [x] [test] A private profile returns a response byte-identical to a missing profile
- [x] [test] An approved follower can read a private profile
- [x] [test] No endpoint accepts a caller-supplied viewer identity
- [x] [test] Follower and following lists page with a stable cursor and respect privacy
- [x] [inspect] The differential harness reports the public profile as equivalent to the website's own
