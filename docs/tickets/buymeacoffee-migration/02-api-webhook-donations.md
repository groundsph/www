# 02: API Buy Me a Coffee webhook: verify, record one-time donations and grant status

**What to build:** The API accepts Buy Me a Coffee webhooks at
`POST /v1/inbound/webhooks/buymeacoffee`. It verifies the HMAC-SHA256 signature over the raw
request body in constant time, validates the event envelope, ignores non-live test events, dedupes
replays on the event id through the event ledger, and processes `donation.created` into a supporter
payment: recorded with provider `buymeacoffee`, external transaction id from the provider, amount
and currency preserved, expiry contribution of 30 days from the event's created time (or lifetime
when the USD-converted amount is at or above 45), linked to an existing account by
case-insensitive email or stored unclaimed. A linked account's Supporter status is recomputed from
its unrevoked payments and the **GroundsPH Supporter** badge is kept in step; Discord is notified
on a best-effort basis. Ignored event types are acknowledged without mutation. The Ko-fi inbound
route, its module and its tests are deleted and the OpenAPI document is regenerated. The supporter
recompute and badge-award capability is exposed as a reusable API capability for the claim flow.

**Type:** feature

**Blocked by:** 01

**Group:** B

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Implementation
Decisions: API webhook contract, Event dispatch, Expiry and status derivation), `GLOSSARY.md`
(**Supporter payment**, **Support platform**, **GroundsPH Supporter badge**),
`docs/adr/0007-supporter-payments-are-provider-neutral.md`. From merged ticket 01: the
provider-neutral `supporter_subscriptions` columns, the event-ledger table, and the
`GroundsPH Supporter` badge definition in `db/schema/` and `drizzle/migrations/`.

**Seams:** API webhook route `POST /v1/inbound/webhooks/buymeacoffee` — catches forged/missing
signature, malformed body, test events, replay, one-time grant/recompute/badge effects, ignored
types, non-browser access, and the API error envelope; misses Buy Me a Coffee delivery behaviour
and Discord delivery. Deletion inventory: the Ko-fi inbound module (payload type, token verifier,
parser, amount parser, qualification rule, expiry calculator, Discord formatter, route), its two
test files, and its env var read all die here; the new route/tests re-home ingestion, the new
recompute capability re-homes expiry, and the new notification re-homes Discord — in this same
ticket. The shared `duplicate_notification` error-code definition stays in the catalogue (removing
it would change the public error enum); no route uses it.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/139
**Tracker state:** done
**Status:** done

- [x] [test] A request with a missing or wrong `x-signature-sha256` signature is refused with 401
  `unauthenticated` and leaves no event, payment, badge or supporter change; the comparison is
  constant-time over the raw body (asserted by a source-scan test that replaces the deleted Ko-fi
  token test).
- [x] [test] A malformed envelope or body (invalid JSON, missing/ill-typed envelope fields) is
  refused with 400 `malformed_request` and mutates nothing.
- [x] [test] A `live_mode: false` event returns 200 and writes no ledger row, payment or mutation.
- [x] [test] A replayed `event_id` returns 200 with `recorded: false` and causes no second
  payment, no second badge and no expiry change.
- [x] [test] `donation.created` below the lifetime threshold records one payment with provider
  `buymeacoffee`, the provider transaction id in `external_transaction_id`, original amount and
  currency, `created_at` from the event's created time, contribution expiry equal to that created
  time plus 30 days (asserted as an absolute UTC instant), linked to an account by
  case-insensitive email when one exists or stored unclaimed (`user_id` null) otherwise; a linked
  account is recomputed to supporter with `support_since` from its earliest non-revoked payment,
  `supporter_expires_at` set to the contribution expiry, and the **GroundsPH Supporter** badge
  present.
- [x] [test] A one-time donation at or above 45 USD-equivalent is lifetime (`is_lifetime` true, no
  expiry, supporter with null `supporter_expires_at`); a non-USD amount is converted with the
  existing conversion table and an unknown currency does not qualify for lifetime.
- [x] [test] A grant event for an already-recorded external transaction id updates that payment's
  expiry contribution/period rather than inserting a second row, and never shortens a later
  expiry.
- [x] [test] Ignored event types (extras, commissions, wishlist, paused memberships, unlisted
  types) return 200 and mutate nothing.
- [x] [test] The Ko-fi inbound route is gone: `POST` and `GET` on `/v1/inbound/webhooks/kofi`
  return 404; no API source reads `KOFI_WEBHOOK_VERIFICATION_TOKEN`; the Ko-fi inbound code and
  its tests no longer exist.
- [x] [test] Discord notification is sent best-effort after commit with embed accent `#74512D`
  and a footer naming Buy Me a Coffee and GroundsPH; an unreachable or failing Discord endpoint
  never fails or retries the delivery.
- [x] [test] The recompute capability ignores revoked payments and expired contributions, and is
  exposed for reuse without depending on the webhook route.
- [x] [test] Concurrent deliveries affecting the same account serialize (transactional recompute
  with account locking) so the final supporter status, expiry and badge reflect every applied
  payment with no lost update.
- [x] [test] `api/openapi.json` is regenerated: the Buy Me a Coffee route appears, the Ko-fi route
  does not, and `openapi:check` passes.
- [x] [inspect] The report lists every deleted Ko-fi item with its replacement coverage, and the
  response key set `{ success, recorded, userFound, supporterUpdated, badgeAwarded }`.
