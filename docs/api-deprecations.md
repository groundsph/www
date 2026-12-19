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

`GET /v1/platform/deprecations` (and its alias `GET /v1/meta/deprecations`) returns the currently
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

The unversioned endpoints remain available for the container health check and deployment checks
until their sunset date; public clients should use the versioned platform endpoints.
