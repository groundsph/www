# Fully migrate from Ko-fi to Buy Me a Coffee

**Baseline:** ec8be6e636821612495dcb4bc6faffdcf646c30d   **Branch:** feat/buymeacoffee-migration   **Date:** 2026-12-21

## Problem Statement

GroundsPH records supporter payments from Ko-fi. Ko-fi is retired: the project now collects support
through Buy Me a Coffee at `buymeacoffee.com/adrianbonpin`. Until the codebase stops reading Ko-fi's
webhook format and starts consuming Buy Me a Coffee's signed events, donations made on the new
platform are never recorded, supporters earn no badge, and the product still points visitors at a
dead Ko-fi page. The existing integration is also duplicated across the Next.js System and the API,
carries Ko-fi-specific column and field names, verifies webhook signatures without constant-time
comparison, accepts any email in the System claim action, and cannot recompute supporter status
after a partial refund. The stored supporter badge also still carries the retired short name.

## Solution

The Elysia API — the service the web frontend and the iOS app talk to, already deployed at
`api.grounds.ph` and already configured as the Buy Me a Coffee webhook destination — owns the
entire Buy Me a Coffee integration. It accepts signed webhooks at a provider-named route, verifies
each request's HMAC-SHA256 signature over the raw body, records the payment in a provider-neutral
supporter ledger, derives Supporter status from the account's unrevoked payments, awards or removes
the **GroundsPH Supporter** badge, and notifies Discord. One-time donations and recurring support
both grant status with published expiry rules; refunds revoke the payment immediately;
cancellations honour the paid-through period; claiming a payment by email requires the email to
match the signed-in account. The Next.js System no longer implements supporter payments: it keeps
the donate and claim pages, and its claim action becomes a thin client of the deployed API
(forwarding the browser's session cookie, as the System's account-deletion action already does).
All Ko-fi endpoints, code, configuration and copy are removed; historical Ko-fi payments and
statuses are preserved. The donate page and claim page are rebranded to Buy Me a Coffee in the
house palette. Existing holders of the old-named badge keep their badge under the new **GroundsPH
Supporter** name.

## User Stories

1. As a visitor, I want `/donate` to show a Buy Me a Coffee card with a working link to
   `buymeacoffee.com/adrianbonpin`, so that I can support the project on the current platform.
2. As a visitor, I want no Ko-fi branding, links or instructions anywhere on the donate or claim
   pages, so that I am not sent to a retired service.
3. As someone who donates once on Buy Me a Coffee (below the lifetime threshold), I want my payment
   recorded and my Supporter status and badge to last 30 days, so that my support is recognised.
4. As someone who donates once at or above the USD-equivalent lifetime threshold, I want lifetime
   Supporter status with no expiry, so that my badge is permanent.
5. As someone who starts a Buy Me a Coffee membership, I want Supporter status to run to my current
   period end plus a 7-day grace period, so that my paid time is honoured.
6. As someone who starts monthly recurring support, I want the same grant and expiry as a
   membership, so that recurring support is treated equally.
7. As someone whose membership or recurring support renews, I want a newer period end to extend my
   expiry, and an older or duplicate event never to shorten it, so that renewal is monotonic.
8. As someone supporting in a non-USD currency, I want my amount converted for the lifetime test
   and stored in its original currency, so that the threshold is fair and my record is faithful.
9. As someone who cancels while my paid period is still in the future, I want to keep Supporter
   status and my badge until my period end plus grace, so that I keep what I paid for.
10. As someone who cancels after my paid period has ended, I want the payment revoked and my status
    recomputed, so that my badge reflects reality.
11. As a donor whose one-time donation is refunded, I want that payment revoked immediately and my
    status recomputed from my other valid payments, so that a refund does not erase unrelated
    support and a refund of my only payment ends my status and removes my badge.
12. As an account with several payments, I want my `support_since` to be the earliest non-revoked
    payment and my badge to remain while any non-revoked payment is still unexpired, so that partial
    revocation behaves sensibly.
13. As the platform owner, I want any webhook request with a missing or wrong signature rejected
    with 401 and no mutation, so that forged requests cannot create payments or badges.
14. As the platform owner, I want the signature compared in constant time over the raw request body,
    so that the verification does not leak the secret through timing.
15. As the platform owner, I want a malformed webhook body rejected with 4xx and nothing recorded,
    so that broken deliveries do not corrupt state.
16. As the platform owner, I want a Buy Me a Coffee test event (`live_mode: false`) answered with
    200 and no mutation, so that dashboard test deliveries succeed without polluting the ledger.
17. As the platform owner, I want a replayed `event_id` answered with 200 and `recorded: false`
    and no mutation (no second payment, no second badge, no expiry change), so that retries and
    replays are idempotent.
18. As the platform owner, I want ignored event types (extras, commissions, wishlist, paused
    memberships) answered with 200 and no mutation, so that they never affect Supporter state.
19. As a person who supports with an email that does not match any account, I want my payment
    recorded as unclaimed, so that I can claim it after signing up with that email.
20. As a signed-in person, I want to claim by entering my Buy Me a Coffee email only when it matches
    my account email, so that nobody can claim a payment by guessing an email.
21. As a signed-in person claiming my newest unclaimed payment, I want my supporter status
    recomputed and my GroundsPH Supporter badge awarded, so that my support shows on my profile.
22. As a signed-in person who is already a supporter, I want the claim to report "already supporter"
    and change nothing, so that repeated claims are harmless.
23. As a signed-in person claiming a lifetime payment, I want lifetime status (no expiry), so that
    the claim honours the payment.
24. As a signed-in person whose claim fails (wrong email, no payment, already-claimed payment), I
    want a clear error and no state change, so that I know what happened.
25. As an API client, I want `GET /v1/me/supporter/claim` to tell me whether I can claim and with
    which account email, so that the client can present the flow correctly.
26. As an API client, I want the claim body to accept `email` (and `bmc_email`) and reject the
    retired `kofi_email`, so that the contract vocabulary matches the platform.
27. As a timer-based supporter, I want the daily sweep to expire my status and remove my badge when
    my expiry has passed, and I want lifetime supporters never swept, so that lapsed support ends.
28. As an existing Ko-fi supporter, I want my status, `support_since` and badge preserved through
    the migration, so that retiring Ko-fi does not remove my recognition before it lapses.
29. As an existing holder of the old-named badge, I want my badge preserved and displayed as
    **GroundsPH Supporter**, so that the rename does not lose my badge.
30. As a new supporter, I want my badge awarded under the **GroundsPH Supporter** name and removed
    by that name on expiry, so that awards and removals stay consistent.
31. As the platform owner, I want the Ko-fi webhook routes, token env var and Ko-fi code removed
    from both services, so that "fully migrated" is true of the code, not only the configuration.
32. As the platform owner, I want the API webhook route to answer within Buy Me a Coffee's
    15-second delivery budget with Discord notification best-effort, so that a notification outage
    never fails or retries a recorded payment.
33. As the platform owner, I want concurrent webhook/claim mutations for the same account to
    serialize so the recomputed status is never lost, so that parallel deliveries cannot corrupt
    supporter state.
34. As an API client, I want `GET /v1/me/entitlements` to keep returning the supporter block and an
    entitlement source enum that includes `buymeacoffee`, so that future entitlements vocabulary is
    in place without this work writing entitlement rows.
35. As an account holder, I want my account export to include the provider and external transaction
    id of my supporter payments and account deletion to keep its current privacy behaviour, so that
    data rights cover the new fields.
36. As an admin, I want the existing supporter flags and expiry on manage users to keep working
    through the provider change, so that moderation is unaffected.
37. As a signed-in website visitor, I want the claim page to claim through the deployed API, so that
    the website and the API agree on ownership rules and no supporter-payment logic is duplicated in
    the System.
38. As the platform owner, I want the System to hold no Buy Me a Coffee webhook endpoint, signature
    verification or payment-parsing code, so that only the API ingests supporter payments.

## Constraints & Non-Negotiables

- **Additive SQL only.** No dropped tables/columns, no data rewritten; the only data movements are
  the badge re-point and filling new columns with defaults. Applied via a committed migration and
  the scheduled migrations job — never `db:push` against production.
- **Signature verification is constant-time over the raw body.** The API verifies
  `x-signature-sha256` = hex HMAC-SHA256(rawBody, `BMC_WEBHOOK_SIGNING_SECRET`) before any parsing or
  mutation. The secret lives only in environment/dashboard configuration, never in a tracked file;
  `KOFI_WEBHOOK_VERIFICATION_TOKEN` is removed.
- **Webhook response contract:** 2xx for processed, duplicate and ignored/test events; 4xx for bad
  signature or malformed body; 5xx only for genuine processing failures so Buy Me a Coffee retries
  (up to 4 retries, auto-disable after 10 consecutive failures). Respond within 15 seconds.
- **No Buy Me a Coffee REST API usage.** Webhooks are the sole source of truth; no API token.
- **The API owns supporter payments by owner instruction.** Only the API ingests webhooks and
  enforces claim ownership. The System keeps UI, the delegate claim action, the daily expiry sweep
  and database reads; it holds no webhook route, no signature verification, no payment parsing and
  no claim-ownership or expiry arithmetic for supporter payments (a deliberate departure from the
  duplicated-logic convention of ADR 0004, consistent with the System being frozen and the API
  owning capabilities).
- **System delegation:** the System claim action calls the deployed API (`API_BASE_URL`, default
  `https://api.grounds.ph`, matching the existing account-deletion action) and forwards the
  browser's session cookie; the API remains the only enforcer of the claim rules.
- **No provider-specific vocabulary forward:** new routes, env var, columns and copy use Buy Me a
  Coffee or provider-neutral names; `kofi` survives only as the historical value on existing rows
  and the enum.
- **Removal of public API surface is an owner-approved exception.** `docs/api-deprecations.md`
  normally requires twelve months plus an app-release cycle before removing a client-facing endpoint
  or field; the owner explicitly chose to remove `/v1/inbound/webhooks/kofi` and reject `kofi_email`
  immediately. This must be recorded in `docs/api-changelog.md` as a removal, not silently.
- **Buy Me a Coffee account** is `buymeacoffee.com/adrianbonpin`; the platform's published webhook
  OpenAPI is the authority for payload field names, not memory.
- **Privacy:** payment email remains the join key and stays in the existing payment record; account
  export/deletion parity extends to the new columns.
- **Brand:** house palette only on the changed screens; see `## Design`.

## Boundaries

**In scope**

- Remove Ko-fi ingestion and vocabulary from both services: webhook routes, module code, env var,
  tests, copy.
- Add Buy Me a Coffee webhook ingestion at `POST /v1/inbound/webhooks/buymeacoffee` on the API
  only; the System hosts no Buy Me a Coffee webhook endpoint.
- Provider-neutral supporter ledger columns and a webhook-event ledger; supporter status derived by
  recompute from payments; per-payment revocation and expiry contribution.
- Grant/revoke event handling, expiry rules, currency conversion, lifetime threshold, grace period.
- Claim flow on the API with its field naming; the System claim action delegates to the deployed
  API with the browser session cookie forwarded.
- Badge rename to **GroundsPH Supporter** with existing holders re-pointed.
- `/donate` and `/profile/claim-supporter` rebrand per the design note.
- Discord notification copy/footer rebrand.
- OpenAPI regeneration, changelog, README, `.env.example`, `docs/api-inventory.md`,
  `docs/brand-guidelines.md` gap 8 closure, API account export/privacy updates, tests.

**Out of scope**

- Polling or reconciling against Buy Me a Coffee's read-only REST API.
- Writing `entitlements` rows from webhooks (only the enum value is added).
- Any new perk, feature gate or benefit tied to Supporter status.
- Handling `membership.paused`, `extra_purchase.*`, `commission_order.*`, `wishlist_payment.*`
  beyond acknowledging them without mutation.
- Changing the $45 lifetime threshold, 30-day one-time duration, 7-day grace, or the currency
  conversion table's contents.
- Retiring the System or merging its code with the API.
- Migrating other System server functions to the API beyond the supporter claim action; this change
  is the first, not the wholesale migration.
- Moving the daily supporter-expiry sweep to the API.
- Redesigning the donate/claim pages beyond the design note; touching QRPh/GCash cards.
- iOS client code changes (the contract change is documented in the API changelog).
- The Buy Me a Coffee dashboard configuration itself (owned by the project owner; the API address
  is already configured).
- Historical Ko-fi rows being rewritten or relabelled.

## Implementation Decisions

### API webhook contract

- Path: `POST /v1/inbound/webhooks/buymeacoffee` on the API (no GET); the System has no webhook
  route.
- Verify `x-signature-sha256` against `BMC_WEBHOOK_SIGNING_SECRET` using constant-time comparison
  (`timingSafeEqual` over SHA-256 digests or equal-length buffers) on the **raw request body**
  before JSON parsing. Invalid or missing signature → `401`.
- Body: Buy Me a Coffee JSON envelope `{ event_id, type, live_mode, created, attempt, data }`.
  Malformed JSON or missing/ill-typed required envelope fields → `400` (API: `malformed_request`).
- `live_mode === false` → `200`, no ledger row, no mutation.
- One database transaction per delivery: insert `event_id` into the webhook-event ledger; a
  conflict means a duplicate delivery → `200` with `recorded: false` and no mutation. On success,
  perform the dispatch, recompute the affected account, and commit.
- Payment-to-account linking: when the payment's email matches an existing account
  (case-insensitive, trimmed), the payment is linked to that account; otherwise it is stored
  unclaimed (`user_id` null) and remains claimable later.
- A grant event for an already-recorded transaction (same external transaction id) updates that
  payment's period end / expiry contribution rather than inserting a second row.
- Response body keeps the existing key set: `{ success, recorded, userFound, supporterUpdated,
  badgeAwarded }` (API wrapped in its standard response/schema as before).
- Discord notification is best-effort after commit: failure is logged, never fails or retries the
  delivery. Embed accent is `0x74512D` (`primary` token `#74512D`), never Ko-fi brand colours;
  title and footer name Buy Me a Coffee and GroundsPH.

### Event dispatch

| Event | Action |
| :--- | :--- |
| `donation.created` | Record one-time payment; grant/extend |
| `membership.started`, `membership.updated` (status active) | Record or update recurring payment; grant/extend |
| `recurring_donation.started`, `recurring_donation.updated` (status active) | Record or update recurring payment; grant/extend |
| `donation.refunded` | Revoke matching payment immediately |
| `membership.cancelled`, `recurring_donation.cancelled` | Revoke immediately if the paid-through instant is not in the future; otherwise record the cancellation and leave the payment intact so status runs to period end + grace |
| `membership.updated` / `recurring_donation.updated` with status `cancelled` | Treated as cancellation above |
| `membership.paused`, extras, commissions, wishlist, any unlisted type | Acknowledge `200`, no mutation |

`external_transaction_id` is the provider's identifier for the payment, taken from the payload's
transaction id (the same id is used by its later update/cancel/refund events). A revocation for an
unmatched transaction id mutates nothing and is logged.

### Expiry and status derivation

- Recurring (membership or recurring donation): contribution expiry = `current_period_end` (Unix
  seconds from the payload) + 7 days; when absent, event time + 37 days.
- One-time donation: amount converted to USD with the existing static currency table; converted
  amount ≥ 45 USD → **lifetime** (no expiry); otherwise contribution expiry = payment time + 30
  days. Currencies outside the conversion table do not qualify for lifetime.
- Payment time is the envelope's `created` timestamp, falling back to receipt time.
- Merge / recompute for an account, over its linked, non-revoked payments:
  - any lifetime payment → supporter, `supporter_expires_at = null`;
  - else effective expiry = max contribution expiry, supporter iff that expiry is in the future,
    `supporter_expires_at` = that expiry;
  - `support_since` = earliest payment `created_at` among non-revoked payments;
  - when no non-revoked payments remain: not supporter, both dates cleared.
- Badge: `user_badges` row for the **GroundsPH Supporter** definition exists iff the account is a
  supporter; award on transition to supporter, delete on transition away.
- Recompute and badge write happen inside the same transaction as the triggering mutation, with the
  account row locked/serialised so concurrent deliveries cannot interleave stale recomputes.

### Schema (additive migration)

- `supporter_subscriptions` gains: `provider` (text, not null, default `'kofi'`),
  `external_transaction_id` (text, unique, nullable), `period_end_at` (timestamptz, nullable),
  `supporter_expires_at` (timestamptz, nullable), `is_lifetime` (boolean, not null, default false),
  `revoked_at` (timestamptz, nullable). `kofi_transaction_id` is relaxed to nullable; existing
  values untouched. New rows are written with `provider = 'buymeacoffee'`, their contribution and
  ids in the new columns.
- New webhook-event ledger table keyed by the provider `event_id` (primary key), recording type,
  live mode, attempt and receipt time — mirroring the existing App Store notification ledger.
- `entitlement_source` enum gains `buymeacoffee`.
- Badge migration: insert a `badge_definitions` row named **GroundsPH Supporter** copying the old
  row's description, image, category, rarity and metadata (idempotent insert when absent); re-point
  every `user_badges` row from the old definition to the new, preserving `awarded_at` and
  `evidence_url`, avoiding the uniqueness conflict on rows where the user already holds a
  definition of that name; leave the old
  definition row in place, unreferenced. The re-point skips a row whose user already holds the new
  definition. All badge lookups (award, cron expiry, API badge rules, badge catalog) switch to the
  new name.

### Claim flows

- The API enforces the claim rules: the supplied email must equal the signed-in account's email
  (case-insensitive, trimmed); omitted email defaults to the account email; mismatch → forbidden.
- An account that is already a supporter gets the already-supporter result and no state change.
- Find the newest unclaimed payment (`user_id IS NULL`) matching the email; link it with a
  conditional `UPDATE … WHERE user_id IS NULL` inside the transaction (race-safe); then run the
  recompute and badge rule over the account's linked payments.
- API request accepts `email` and `bmc_email`; `kofi_email` is rejected as an unknown/validation
  error. Response fields for the claim endpoints are otherwise unchanged; `GET` keeps reporting
  `can_claim`, account email and current supporter fields.
- The System claim action keeps its existing result shape and UI wiring, but becomes a thin client:
  it requires a signed-in session, forwards the browser cookie and `{ email }` to
  `POST {API_BASE_URL}/v1/me/supporter/claim` resolved the same way as the System's account-deletion
  action (`API_BASE_URL || NEXT_PUBLIC_API_URL`, production default `https://api.grounds.ph`, local
  default `http://localhost:3001`), and maps the API response/errors onto `ClaimResult`
  (`already_supporter`, `is_lifetime`, `badge_awarded`, `error` message). No expiry arithmetic,
  database writes, payment linking or badge logic remains in the System for supporter claims.

### Other surfaces

- API account export includes the new provider and external transaction id fields for supporter
  payments; account deletion/privacy keeps its current behaviour over the same table.
- `/v1/me/entitlements` returns the `supporter` block as today; the entitlement source unions gain
  `buymeacoffee`; no entitlement row is written.
- The System daily sweep keeps its behaviour (timed supporters expired, `supporter_expires_at`
  left in place, lifetime never swept), removing the **GroundsPH Supporter** badge by the new name.
- Existing reads of `is_supporter`, `support_since` and `supporter_expires_at` across profile,
  community, search and manage-users surfaces are unchanged by this work.
- OpenAPI is regenerated from the implementation; the Ko-fi inbound route and `kofi_email` no longer
  appear, the Buy Me a Coffee route does.
- The System carries no Buy Me a Coffee module: no parser, no verifier, no expiry constants, no
  Discord formatter; its Ko-fi module and webhook route are deleted outright.
- The API is the only service sending the Discord notification for Buy Me a Coffee payments.

## Design

Binding artefacts:

- **Rules:** `docs/brand-guidelines.md` — §1.1 naming, §3.1 core tokens, §3.2 opacity ladder, §3.3
  status/functional colour, §3.4 legacy colours, §3.5 colour rules, §6.2 corner radius, §6.3 button
  patterns, §6.4 surfaces, §10 accessibility, §12 gap 8 — plus the repository icon rule (dim Lucide
  icons with `opacity-*`, never slash-alpha colour).
- **Composition:** `docs/design/2026-12-21-buymeacoffee-migration.md` — section A fixes the
  `/donate` Buy Me a Coffee card (container, callout pill, icon tile, icon, heading, subtitle,
  description, tip box, primary action button and exact copy); section B fixes the
  `/profile/claim-supporter` copy, input label/placeholder/helper and primary button class;
  section C records that no other screen changes appearance except the badge display name.
- **Chosen options:** house palette only for the BMC card (owner, 2026-12-21); existing layout
  retained; committed note rather than a rendered mockup (owner, 2026-12-21).
- **Under-specified:** none remaining on the touched screens. Untouched areas — QRPh/GCash cards,
  the "Why we need your support" grid, the claim page's success/error panels, profile surfaces other
  than the badge name — keep their existing appearance and are owned by the project owner if later
  changes are wanted.
- **Committed artefacts:** `docs/design/2026-12-21-buymeacoffee-migration.md` (added this phase and
  committed with this spec).

## Testing Decisions

- **Approved seams** (module map for parallel work; owning different seams is disjoint, the schema
  migration is a shared prerequisite):
  1. API webhook route `POST /v1/inbound/webhooks/buymeacoffee` — catches forged/missing signature,
     malformed body, test events, replay, grant/revoke/recompute/badge effects, non-browser access,
     and the API error envelope. Misses BMC delivery behaviour and Discord delivery.
  2. API claim routes `GET/POST /v1/me/supporter/claim` — catches ownership enforcement,
     `email`/`bmc_email` accepted with `kofi_email` rejected, already-supporter, lifetime, linking
     and recompute. Misses UI.
  3. System claim action `claimSupporterStatus` — catches cookie forwarding and request shape to the
     deployed API, resolution of the API base, and mapping of API outcomes/errors (success, already
     supporter, lifetime, forbidden, not found, unreachable API) onto `ClaimResult`. Misses the API
     ownership and payment rules (covered by seam 2).
  4. System claim page render — catches the updated copy/label/placeholder/button classes and that
     submission goes through the claim action. Misses visual judgement (bound by the design note).
  5. Daily expiry sweep — catches expiry clearing status and removing the **GroundsPH Supporter**
     badge; lifetime never swept. Misses scheduler configuration.
  6. Donate page render — catches BMC card copy and `buymeacoffee.com/adrianbonpin` link and absence
     of Ko-fi copy. Misses visual judgement (bound by the design note).
- **What makes a good test here:** public interface only; raw-body HMAC fixtures computed
  independently (not by calling the code under test); absolute expected instants (e.g.
  `current_period_end + 7d` as a fixed UTC timestamp) rather than local getters; live-DB route tests
  like the existing API webhook suite with cleanup; no mocking of internal helpers. Run the suite
  both with ambient timezone and `TZ=UTC`.
- **Parallel slices for Phase 2:** the additive migration is a shared prerequisite. After it, the
  API seams (1, 2) and the System seams (3, 4, 5, 6) are independent streams; OpenAPI regeneration
  and the docs/changelog updates follow the API stream. The System proxy seam (3) can be built
  against the API contract before the API claim route exists.
- **Prior art:** `api/src/inbound/__tests__/kofi-webhook.test.ts` (DB-backed route flow, token
  comparison source check in `kofi-token.test.ts`), `api/src/owner-verification/__tests__/owner-verification.test.ts`,
  `app/__tests__/identity-cutover-application-files.test.ts`,
  `app/api/actions/__tests__/identity-cutover-small-actions.test.ts`,
  `utils/badges/__tests__/badge-logic-cutover.test.ts`, `api/src/entitlements/__tests__/entitlements.test.ts`,
  `api/src/account/__tests__/account-privacy.test.ts`.
- **E2E: OPTED-OUT.** No browser E2E flow is added; the changed UI is covered by unit tests on the
  donate page render and the claim flows.

## Migration & Rollback

- **Migration order:** committed additive migration (`drizzle/migrations`) applied by the scheduled
  migrations job on deploy. It adds columns/enum value, creates the event ledger, inserts the
  **GroundsPH Supporter** badge definition, and re-points existing `user_badges` rows. No table or
  column dropped; legacy `kofi_transaction_id` values and historical rows remain readable.
- **Deployment prerequisites (owner):** `BMC_WEBHOOK_SIGNING_SECRET` set in Dokploy for
  `groundsph-api` before its redeploy (the System does not need the signing secret); the Buy Me a
  Coffee dashboard webhook is already pointed at `api.grounds.ph`
  (`https://api.grounds.ph/v1/inbound/webhooks/buymeacoffee`) subscribed to the eight consumed
  events; keep its delivery toggle off until the deploy finishes, then send a test event
  (`live_mode: false`, expect 200). The System claim page requires the System to reach the API via
  `API_BASE_URL` (default `https://api.grounds.ph`, already in production use for account
  deletion).
- **Compatibility:** `/v1/inbound/webhooks/kofi` is removed; Buy Me a Coffee is the only provider, so
  nothing production calls it after the switch. `kofi_email` is removed from the API claim body.
  Both removals are owner-approved exceptions to the API's twelve-month deprecation policy and are
  recorded in `docs/api-changelog.md`; the OpenAPI document is regenerated and must match
  `openapi:check`. Outstanding Ko-fi supporter statuses are untouched and will lapse on the daily
  sweep as scheduled.
- **Failed delivery recovery:** relies on Buy Me a Coffee's retry loop (up to 4) plus `event_id`
  idempotency; no reconciliation job exists by decision.
- **Rollback:** redeploy the previous code release; the additive schema, event ledger and re-pointed
  badge rows are harmless to the old code, except that old code looks up the retired
  `Grounds Supporter` badge name — a rollback restores awards only if the badge re-point is reversed
  (the old definition row still exists, so re-pointing back is a symmetric `UPDATE`). No data loss
  in either direction.

## Docs & Communication

- `README.md`: webhook section (now only
  `POST https://api.grounds.ph/v1/inbound/webhooks/buymeacoffee`), env tables
  (`BMC_WEBHOOK_SIGNING_SECRET`, removal of `KOFI_WEBHOOK_VERIFICATION_TOKEN`), directory mention.
- `.env.example`: replace the Ko-fi token with `BMC_WEBHOOK_SIGNING_SECRET=""` marked API-only,
  alongside the existing `API_BASE_URL` note for the System's delegated claim.
- `docs/api-changelog.md`: new Buy Me a Coffee inbound route, supplier-claim field change, removal
  of the Ko-fi route and `kofi_email` (recorded as a removal).
- `api/openapi.json`: regenerated; `openapi:check` green.
- `docs/api-inventory.md`: route and claim-action rows updated.
- `docs/brand-guidelines.md`: close gap 8 (badge rename done) and note `#FF5E5B` removal on the
  donate/claim screens.
- `GLOSSARY.md`: **Support platform**, **Supporter payment**, **GroundsPH Supporter badge**;
  retired-name ambiguity resolved.
- Consumers: project owner operates the BMC dashboard and Dokploy env; iOS/API clients read the
  changelog for the removed field/route.

## Domain Model

- `GLOSSARY.md` additions: **Support platform** (external service people pay through; Buy Me a
  Coffee current, Ko-fi retired), **Supporter payment** (one recorded payment with provider, expiry
  contribution and revocation state), **GroundsPH Supporter badge** (the badge held while Supporter
  status holds); **Supporter** refined to derive status from Supporter payments. Ambiguities
  resolved: "Grounds Supporter" as retired badge name, "Ko-fi" as retired synonym for support
  platform.
- ADR `docs/adr/0007-supporter-payments-are-provider-neutral.md`: provider-neutral ledger with
  generic external transaction id and per-payment expiry contribution, legacy Ko-fi column retained.

## Open Questions

None blocking. Deferred:
- Whether a **paused** membership extends, pauses or ends Supporter status — project owner; resolve
  only if membership pausing is enabled on the Buy Me a Coffee account.
- Whether Buy Me a Coffee payments ever write `entitlements` rows (source `buymeacoffee`) — project
  owner; resolve when an entitlement-backed perk exists for web payments.
- Whether to add read-API reconciliation if missed webhooks prove a real problem — project owner;
  resolve after observing live deliveries.
