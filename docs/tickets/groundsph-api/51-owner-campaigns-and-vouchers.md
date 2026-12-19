# 51: Owner: campaigns and vouchers

**What to build:** A cafe owner creates and edits discount campaigns, generates vouchers, redeems a
customer's code at the counter, cancels one, and reads the redemption log.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Owner — campaigns and
vouchers), `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches an owner redeeming another cafe's voucher and a voucher
redeemed twice. Misses the campaign rules themselves.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/92
**Tracker state:** blocked
**Status:** done

- [x] [test] An owner creates, edits and deletes a campaign on their own cafe and is refused another's
- [x] [test] Generating vouchers produces unique codes and respects the campaign's limits
- [x] [test] Looking up a voucher by code is refused for a code belonging to another cafe
- [x] [test] Redeeming a voucher succeeds once and is refused a second time
- [x] [test] Cancelling a voucher prevents it being redeemed
- [x] [test] The redemption log records who redeemed what and when
- [x] [inspect] The report names the ownership check used for voucher operations
