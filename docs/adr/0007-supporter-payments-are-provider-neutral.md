# 0007: Supporter payments are provider-neutral, with legacy Ko-fi columns kept

**Status:** Accepted
**Date:** 2026-12-21

## Context

The payment ledger `supporter_subscriptions` was built for one provider: its unique key is
`kofi_transaction_id` (`UNIQUE NOT NULL`), and the `entitlement_source` enum carries a `kofi` value.
Ko-fi is being retired and Buy Me a Coffee becomes the provider; the production table already holds
Ko-fi rows, and destructive SQL is forbidden. Supporter status must also become recomputable from
the remaining payments after a partial refund, which the old record-a-single-expiry design could
not express.

## Decision

`supporter_subscriptions` is a provider-neutral ledger:

- `provider` (existing rows read `kofi`; new rows `buymeacoffee`) and a generic unique
  `external_transaction_id`.
- Each payment records its own contribution — `supporter_expires_at` and `is_lifetime` — plus
  `revoked_at` and the provider's `period_end_at`.
- `user.is_supporter` / `supporter_expires_at` / `support_since` are derived by recomputing from the
  account's non-revoked payments inside the mutating transaction, never by incremental patching.
- `kofi_transaction_id` is relaxed to nullable and left in place, values untouched; legacy rows are
  never rewritten.
- `entitlement_source` gains `buymeacoffee`; no entitlement rows are written by this path.

## Consequences

- Adding a third provider later is a new `provider` value, not new columns.
- Refunds and cancellations can be applied per payment and recomputed without losing other payments.
- The legacy `kofi_transaction_id` column remains dead weight; claim and export paths must match an
  external transaction id across both the generic and legacy columns.
- Every ingest path must compute and store the payment's expiry contribution at write time; the
  recompute is only as good as those contributions.
