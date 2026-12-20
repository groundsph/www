# GroundsPH API changelog

Human-readable changelog for the **API** served at `https://api.grounds.ph`. The machine-readable
contract is the committed OpenAPI 3.1 document at [`api/openapi.json`](../api/openapi.json), and the
machine-readable deprecation list is published at `GET /v1/platform/deprecations`. See [api-deprecations.md](api-deprecations.md) for the deprecation
policy and current entries.

Changes within `/v1` are additive only: new endpoints, new optional fields, and new enum values
clients must tolerate. Removing or retyping a field requires a new major version.

Compatibility aliases (for example a `data` key alongside a named array key, and snake_case +
camelCase pagination fields such as `page_size`/`pageSize`) are retained for pre-1.0 compatibility.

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
