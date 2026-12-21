# GroundsPH API changelog

Human-readable changelog for the **API** served at `https://api.grounds.ph`. The machine-readable
contract is the committed OpenAPI 3.1 document at [`api/openapi.json`](../api/openapi.json), and the
machine-readable deprecation list is published at `GET /v1/platform/deprecations`. See [api-deprecations.md](api-deprecations.md) for the deprecation
policy and current entries.

Changes within `/v1` are additive only: new endpoints, new optional fields, and new enum values
clients must tolerate. Removing or retyping a field requires a new major version.

Compatibility aliases (for example a `data` key alongside a named array key, and snake_case +
camelCase pagination fields such as `page_size`/`pageSize`) are retained for pre-1.0 compatibility.

## 2026-12-21 — Buy Me a Coffee supporter migration

- New inbound webhook route `POST /v1/inbound/webhooks/buymeacoffee` for Buy Me a Coffee signed
  events. The route verifies `x-signature-sha256` as a hex HMAC-SHA256 of the raw request body
  against `BMC_WEBHOOK_SIGNING_SECRET` in constant time, rejects a missing or invalid signature
  with `401`, records each `event_id` idempotently, and responds `200` for processed, duplicate,
  ignored and `live_mode: false` test events. One-time donations, memberships, recurring
  donations, refunds and cancellations update the provider-neutral supporter ledger and recompute
  Supporter status and the GroundsPH Supporter badge; `membership.paused`, extras, commissions
  and wishlist events are acknowledged without mutation. No Buy Me a Coffee REST API is used.
- `POST /v1/me/supporter/claim` now accepts `email` and its `bmc_email` alias. The supplied email
  must match the signed-in account's email (case-insensitive, trimmed); an omitted email defaults
  to the account email. Response fields are unchanged. `kofi_email` is rejected as a validation
  error.
- **Removed (owner-approved removal, not a deprecation):** the `POST /v1/inbound/webhooks/kofi`
  inbound route and the `kofi_email` claim body field are removed immediately. This is an
  explicit owner-approved exception to the twelve-month-plus-one-app-release deprecation window
  in [api-deprecations.md](api-deprecations.md); Buy Me a Coffee is the only support platform and
  nothing in production calls the Ko-fi route after the switch. Historical Ko-fi supporter
  payments and statuses are preserved.
- `entitlement_source` gains the `buymeacoffee` value (no entitlement rows are written by this
  change), and the account export includes the supporter payment `provider` and
  `external_transaction_id` fields.
- `api/openapi.json` is regenerated: the Ko-fi inbound route and `kofi_email` no longer appear,
  and the Buy Me a Coffee route does.

## 2026-12-19 — v1 API platform

- The standalone Bun + Elysia API is served under `/v1` with a uniform error envelope,
  request/server-time headers, cursor pagination, filtering and sorting conventions, and a
  database-backed rate limiter shared across processes.
- Identity is mounted through Better Auth and the shared auth configuration module; native clients
  use OAuth with PKCE and rotating refresh tokens while web clients use cookie sessions.
- Platform endpoints are published: `/v1/platform/health`, `/v1/platform/readyz`,
  `/v1/platform/meta`, `/v1/platform/version`, `/v1/platform/status`,
  `/v1/platform/flags`, `/v1/platform/client-errors`, `/v1/platform/links/resolve`,
  `/v1/platform/deprecations`, the published error-code list at
  `/v1/errors`, and the admin-only OpenAPI document at `/v1/platform/openapi.json`.
- The public, owner, manage, community, AI, offline-sync, device, account/privacy and on-device
  tool surfaces are available under `/v1`; `manage/*` operations are tagged for client feature
  gating and ownership requirements are declared in the OpenAPI document.
- Entitlements are available at `/v1/me/entitlements`, `/v1/me/entitlements/account-token` and
  `/v1/me/entitlements/attach`, with the App Store Server Notifications V2 webhook at
  `/v1/inbound/webhooks/app-store`.
- The unversioned liveness and readiness endpoints `/healthz` and `/readyz` are deprecated with a
  sunset date of `2027-12-11`; they remain functional as the container/Dokploy health probes until
  then. Use `/v1/platform/health` and `/v1/platform/readyz` for client traffic.
- The API is deployed as the `groundsph-api` Dokploy application from `api/Dockerfile` with the
  repository-root build context; schema migrations run as the scheduled `drizzle-migrations` job.
