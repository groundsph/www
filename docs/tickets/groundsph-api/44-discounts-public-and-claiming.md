# 44: Discounts: public campaigns and claiming

**What to build:** A visitor sees a cafe's public campaigns, and a signed-in person claims a voucher from
a campaign or by entering a code.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`discounts`), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a claim that exceeds a campaign's limit
and a retry that claims twice. Misses the owner's redemption path.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/88
**Tracker state:** blocked
**Status:** done

- [x] [test] A visitor lists a cafe's public campaigns and reads one campaign's public fields
- [x] [test] A signed-in person claims a voucher from a campaign, and a retry with the same idempotency
  key does not claim a second one
- [x] [test] A signed-in person claims by code, and an unknown or already-claimed code is refused
- [x] [test] A campaign's claim limit is enforced
- [x] [test] An unauthenticated caller cannot claim
- [x] [inspect] The report names which campaign fields are public and confirms no owner-only field leaks
