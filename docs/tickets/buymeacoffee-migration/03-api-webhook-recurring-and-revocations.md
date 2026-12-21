# 03: API webhook: memberships, recurring donations, refunds and cancellations

**What to build:** The webhook also handles the recurring and revocation sides of Buy Me a Coffee
events. `membership.started` and `recurring_donation.started` record a recurring payment whose
expiry contribution is the event's `current_period_end` plus 7 days (or the event created time
plus 37 days when no period end is supplied). Active membership/recurring updates extend the
contribution to a newer period end and never shorten it; a cancelled-status update follows the
cancellation rule. `donation.refunded` revokes the matching payment immediately.
`membership.cancelled` and `recurring_donation.cancelled` revoke immediately only when the
paid-through instant has passed; when it is still in the future the payment is left intact so
status runs to period end plus grace. Every cancellation/refund recomputes the account from its
remaining unrevoked payments, removing the **GroundsPH Supporter** badge when no valid payment
remains and keeping it when another valid payment exists. Revocations for an unmatched
transaction id mutate no payment.

**Type:** feature

**Blocked by:** 02

**Group:** C

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Event dispatch,
Expiry and status derivation), `GLOSSARY.md` (**Supporter payment**, **GroundsPH Supporter badge**).
From merged ticket 02: the incoming webhook route, signature/envelope handling, event ledger and
response shape in the API inbound module; the reusable supporter recompute and badge-award
capability. From merged ticket 01: `revoked_at`, `period_end_at`, `supporter_expires_at`,
`is_lifetime` columns.

**Seams:** API webhook route `POST /v1/inbound/webhooks/buymeacoffee` (recurring and revocation
behaviour) — catches expiry arithmetic, monotonic renewal, immediate refund revocation,
paid-through cancellation, unmatched revocations and recompute after partial revocation; misses
Buy Me a Coffee delivery behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/142
**Tracker state:** done
**Status:** done

- [x] [test] `membership.started` and `recurring_donation.started` record a recurring payment
  (`is_subscription` true) with contribution expiry = `current_period_end` + 7 days (asserted as
  an absolute UTC instant); with no `current_period_end` the contribution falls back to event
  created time + 37 days; the membership level name is stored as tier name when present.
- [x] [test] `membership.updated` / `recurring_donation.updated` with active status and a later
  `current_period_end` extends the stored contribution and account expiry; an earlier or equal
  period end never shortens them.
- [x] [test] A cancelled-status update is handled by the cancellation rule below.
- [x] [test] `donation.refunded` sets the matching payment's revocation immediately and
  recomputes. With another valid payment remaining, the account stays supporter with the badge;
  with none remaining, `is_supporter` is false, the badge is removed, and support dates are
  cleared.
- [x] [test] `membership.cancelled` / `recurring_donation.cancelled` with `current_period_end` in
  the future leaves the payment intact (still supporter, badge present, expiry at period end + 7
  days); with the paid-through instant already past the payment is revoked immediately and the
  account recomputed.
- [x] [test] A refund/cancellation for an unknown transaction id returns 200, records the event
  once, and mutates no payment or supporter state.
- [x] [test] `membership.paused` and unlisted recurring statuses return 200 and mutate nothing.
- [x] [test] Replaying any grant, refund or cancellation `event_id` is idempotent (no duplicate
  revocation, no expiry change, no badge change).
- [x] [inspect] The report names every event type the route handles or ignores and maps it to the
  spec's event dispatch table.
