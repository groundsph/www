# GroundsPH API deprecations

## Policy

The API is additive within `/v1`. A deprecated endpoint or field is never removed on short notice:
it is announced in response headers and in the machine-readable deprecation list, and stays
available for a minimum of **twelve months plus one app-release cycle** because App Store users can
remain on old builds for a long time.

When a route is deprecated:

- Every response from the route carries `Deprecation: true` and `Sunset: <HTTP-date>` (RFC 8594 /
  RFC 9745). The `Sunset` value matches the route's `sunset_at` in the deprecation list.
- The route is registered with a `deprecated` declaration in `api/src/platform/deprecations.ts` or
  via the Elysia `deprecated` route macro, so it appears automatically in the published list.
- The OpenAPI document marks the route deprecated and records the sunset/replacement metadata.

## Machine-readable list

`GET /v1/platform/deprecations` returns the currently
active deprecations as JSON. It is public, requires no authentication, and is exempt from the
client-version gate.

Response shape:

```json
{
  "deprecations": [
    {
      "id": "unversioned-healthz",
      "endpoint": "/healthz",
      "path": "/healthz",
      "method": "GET",
      "deprecated_at": "2026-12-11T00:00:00.000Z",
      "sunset_at": "2027-12-11T00:00:00.000Z",
      "sunset": "2027-12-11T00:00:00.000Z",
      "replacement": "/v1/platform/health",
      "message": "Use /v1/platform/health instead of the unversioned liveness endpoint.",
      "description": "The unversioned liveness endpoint is kept for the container health check; public clients use /v1/platform/health."
    }
  ]
}
```

Each entry always carries `id`, `endpoint`, `path`, `method`, `deprecated_at`, `sunset_at`,
`sunset`, `replacement` (or `null`) and `description`; `message` is present when a route declared
one. Entries are sorted by endpoint then method.

## Current deprecations

| Method | Endpoint | Deprecated | Sunset | Replacement |
| --- | --- | --- | --- | --- |
| `GET` | `/healthz` | 2026-12-11 | 2027-12-11 | `/v1/platform/health` |
| `GET` | `/readyz` | 2026-12-11 | 2027-12-11 | `/v1/platform/readyz` |

`/healthz` and `/readyz` remain deprecated-but-functional until their sunset date (`2027-12-11`)
and are still the container/Dokploy health probes. Public clients should use the versioned platform
endpoints instead.

## Owner-approved removals

On 2026-12-21 the project owner approved the immediate removal of the retired Ko-fi inbound route
(`POST /v1/inbound/webhooks/kofi`) and the `kofi_email` supporter-claim body field as an explicit
exception to the twelve-month-plus-one-app-release policy above. Buy Me a Coffee is the only
support platform, so no production client calls the removed route or field. The removal is
recorded in [api-changelog.md](api-changelog.md); removed routes and fields are not deprecations
and are not part of the machine-readable list.
