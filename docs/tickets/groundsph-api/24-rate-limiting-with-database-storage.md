# 24: Rate limiting with database storage

**What to build:** One rate-limit counter is shared by every process that serves the API, keyed on the
real client address rather than a header a client can forge, and a client is told when it may retry.

**Type:** feature

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Rate limiting),
`docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Constraints), `GLOSSARY.md`.

**Seams:** the HTTP surface. Catches a limit that differs between processes and a key a client can
choose. Misses the fairness of the limits themselves.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/67
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] Two processes share one counter, so a request against one reduces the allowance on the other
- [ ] [test] The bucket key comes from the real client address header, and a forged forwarded header does
  not change the bucket
- [ ] [test] A limited response carries the limit, remaining and reset headers and a retry-after value
- [ ] [test] Quota exhaustion is a distinct code from rate limiting
- [ ] [inspect] The counter is bucketed by user, then device, then address; the report names the order
