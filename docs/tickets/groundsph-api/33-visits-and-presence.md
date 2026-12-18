# 33: Visits and presence

**What to build:** A signed-in person records that they are at a cafe, and the record cannot be forged by
someone who merely knows the cafe's identifier. Companions can be tagged afterwards.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`visits`),
`docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Constraints), `GLOSSARY.md`, ADR-0001.

**Seams:** the HTTP surface and the auth guard boundary. Catches a **Visit** recorded without a
**Visit token**, a reused token, and a token bound to the wrong cafe. Misses the client's own presence
judgement.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/77
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A **Visit** cannot be recorded without a **Visit token** issued by a presence submission
- [ ] [test] A token is single-use, expires, and is refused for a different cafe or a different person
- [ ] [test] A presence submission carries its evidence and the server stores it without recomputing a
  prompt from raw samples
- [ ] [test] The optional attestation block is accepted and stored when present, and its absence does not
  fail the submission
- [ ] [test] A retry with the same idempotency key does not record a second **Visit** on the same day
- [ ] [test] Companions can be added to an existing visit by its author only
- [ ] [test] Two check-ins at one cafe on one day count as one **Visit**
- [ ] [inspect] The day boundary is anchored to Philippine time, not to the server's timezone
