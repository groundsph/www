# 04: API claim routes on the provider-neutral ledger

**What to build:** The API supporter claim endpoints work on the provider-neutral ledger. The
`POST /v1/me/supporter/claim` body accepts `email` and `bmc_email` and rejects the retired
`kofi_email`; the supplied email must equal the signed-in account's email (case-insensitive,
trimmed), with an omitted email defaulting to the account email, and a mismatch is forbidden. A
claim picks the newest unclaimed, non-revoked payment (`user_id` null) matching the email, links
it with a conditional update so concurrent claims cannot both win, and recomputes supporter
status and the **GroundsPH Supporter** badge through the reusable API capability from ticket 02.
An account that is already a supporter gets the already-supporter result with no change; a
lifetime payment claims to lifetime status. `GET /v1/me/supporter/claim` keeps reporting
`is_supporter`, `support_since`, `supporter_expires_at`, `claim_email` and `can_claim`. The claim
response key set is unchanged. The OpenAPI document is regenerated for the renamed fields.

**Type:** feature

**Blocked by:** 02

**Group:** C

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Claim flows),
`GLOSSARY.md` (**Supporter**, **Supporter payment**, **GroundsPH Supporter badge**),
`docs/adr/0007-supporter-payments-are-provider-neutral.md`. From merged ticket 02: the reusable
supporter recompute and badge-award capability. From merged ticket 01: the provider-neutral
payment columns and the `GroundsPH Supporter` badge definition.

**Seams:** API claim routes `GET/POST /v1/me/supporter/claim` — catches ownership enforcement,
`email`/`bmc_email` accepted with `kofi_email` rejected, linking race safety, recompute and badge
award, already-supporter, lifetime, and the API error envelope; misses browser UI wiring.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/143
**Tracker state:** done
**Status:** done

- [x] [test] `POST` with the account's own email links the newest unclaimed payment, recomputes
  supporter state, awards the **GroundsPH Supporter** badge, and returns the existing key set
  `{ success, already_supporter, is_lifetime, badge_awarded, support_since,
  supporter_expires_at }`.
- [x] [test] `bmc_email` is accepted as an alias for `email`; `kofi_email` is rejected with a
  validation error and links nothing.
- [x] [test] A supplied email that differs from the signed-in account's email is refused with 403
  `forbidden`; the victim's payment stays unclaimed and their supporter state/badge are unchanged.
- [x] [test] Omitting the email defaults to the signed-in account's email and succeeds.
- [x] [test] No unclaimed non-revoked payment matching the email returns the existing not-found /
  validation error with no change; a revoked unclaimed payment alone is not claimable.
- [x] [test] An already-supporter account receives `already_supporter: true` and no state change.
- [x] [test] A lifetime payment claims with `is_lifetime: true` and a null supporter expiry.
- [x] [test] A second claim after a successful one cannot link the same payment again (already
  supporter or no matching payment) and no duplicate badge row is created.
- [x] [test] `GET` reports `can_claim` true only when not already a supporter and an unclaimed
  non-revoked payment exists, `claim_email` equal to the account email, and the supporter fields.
- [x] [test] `api/openapi.json` is regenerated: the claim body shows `email`/`bmc_email` and no
  `kofi_email`; `openapi:check` passes.
