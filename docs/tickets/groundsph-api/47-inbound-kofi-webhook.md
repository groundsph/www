# 47: Inbound: the Ko-fi webhook

**What to build:** A payment notification from the support platform is accepted only when it is genuine
and has not been seen before, and it updates supporter status and awards badges.

**Type:** feature

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`inbound`),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Constraints), `GLOSSARY.md`.

**Seams:** the webhook endpoint. Catches a forged notification and a replayed one. Misses the platform's
own delivery behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/71
**Tracker state:** in_progress
**Status:** done

- [x] [test] A notification with a wrong verification token is refused
- [x] [test] The token comparison is constant-time
- [x] [test] A replayed notification is refused and does not award a badge twice
- [x] [test] A genuine notification records the payment, updates supporter status and awards badges
- [x] [test] The endpoint is not reachable by a browser session
- [x] [inspect] The report names how replay protection is stored
