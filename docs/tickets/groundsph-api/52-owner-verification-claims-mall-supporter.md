# 52: Owner: verification, claims, mall verification, supporter claim

**What to build:** A person can ask to be recognised as a cafe's owner, request verification, submit a
mall verification with documents, and claim supporter status — and none of those can be asserted by
someone who has not proved the underlying fact.

**Type:** feature

**Blocked by:** 20, 26

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Owner — verification and
claims, Constraints), `GLOSSARY.md`.

**Seams:** the auth guard boundary and the upload completion trust boundary. Catches a mall flag flipped
by any signed-in account, a supporter claim made with someone else's address, and a proof document read
by someone who should not see it. Misses the review queues.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/93
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Submitting a mall verification requires a document and queues the request; it does not set
  the mall flag directly
- [ ] [test] A claim on a cafe the caller does not own is refused, and the proof document is not readable
  by the claimant
- [ ] [test] A verification request is queued and does not mark the cafe verified
- [ ] [test] Claiming supporter status requires proof the caller owns the payment; supplying another
  person's address is refused
- [ ] [test] Proof documents are readable only through a short-lived signed address issued to staff
- [ ] [inspect] The report names what proof a supporter claim requires
