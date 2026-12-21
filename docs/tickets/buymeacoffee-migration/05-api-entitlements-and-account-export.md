# 05: API entitlement vocabulary and account export for the new ledger columns

**What to build:** The API's entitlement and account surfaces reflect the provider-neutral ledger
without writing any entitlement rows. The entitlement source vocabulary accepts `buymeacoffee`
while historical `kofi` values stay readable; `GET /v1/me/entitlements` keeps returning the
supporter block exactly as today. The account export carries each supporter payment's `provider`
and `external_transaction_id` alongside the existing payment fields, and account deletion keeps
its current privacy behaviour over the same table (payment rows detach rather than delete;
supporter fields clear).

**Type:** chore

**Blocked by:** 01

**Group:** B

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Other surfaces,
Constraints), `GLOSSARY.md` (**Supporter payment**, **Support platform**). From merged ticket 01:
the new `supporter_subscriptions` columns (`provider`, `external_transaction_id`, `revoked_at`,
`supporter_expires_at`, `is_lifetime`, `period_end_at`) and the `buymeacoffee` enum value.

**Seams:** API account and entitlement reads — catches export field coverage, deletion parity,
entitlement source vocabulary acceptance and supporter block shape; misses webhook write paths.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/140
**Tracker state:** done
**Status:** done

- [x] [test] `GET /v1/me/entitlements` still returns the supporter block (`is_supporter`,
  `support_since`, `supporter_expires_at`) and reads historical entitlement rows with source
  `kofi`; a row with source `buymeacoffee` is accepted and returned with that source; no
  entitlement row is written by supporter flows.
- [x] [test] The account export includes each supporter payment's `provider` and
  `external_transaction_id` (plus existing payment fields) for payments linked to the user, and
  never exports another user's payments.
- [x] [test] Account deletion keeps the existing privacy behaviour: supporter payment rows
  detach with `user_id` null and survive, while the user's `is_supporter` and supporter dates
  clear.
- [x] [inspect] The report names the exported fields and confirms the privacy inventory carries
  no provider-specific naming.
