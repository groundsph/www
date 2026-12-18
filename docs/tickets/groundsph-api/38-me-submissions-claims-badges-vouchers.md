# 38: `me`: submissions, suggestions, claims, verifications, badges, vouchers

**What to build:** A signed-in person can see everything they have submitted or claimed — pending cafe
submissions, edit suggestions, menu suggestions, ownership claims, verification requests, mall
verifications — along with their badges, their vouchers and their preferred region.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`me`),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md`, `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a list scoped to a caller-supplied
identifier and a claim status leaking to someone who did not make it. Misses the review queues.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/82
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Every list in this ticket returns only the caller's own records
- [ ] [test] A person's badges, vouchers and preferred region are readable
- [ ] [test] A claim or verification status is readable by the person who submitted it and by staff
- [ ] [test] An empty list is an empty list, not an error
- [ ] [inspect] The report names each list and confirms none accepts a user identifier
