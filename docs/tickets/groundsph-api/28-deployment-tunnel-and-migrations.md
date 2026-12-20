# 28: Deployment: the Dokploy application, the tunnel route, migrations as a scheduled job

**What to build:** The API is reachable at its public hostname, deploys from the same repository and
branch as the website without the two triggering each other, and schema migrations run as a scheduled job
rather than in a start command.

**Type:** infra

**Blocked by:** 03

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Deployment), `GLOSSARY.md`.

**Seams:** the container health check and the public hostname. Catches a deploy that cannot reach the
shared root files and a migration that runs twice. Misses anything about request handling.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/53
**Tracker state:** in_progress
**Status:** done

- [x] [test] The public hostname answers the liveness endpoint and the readiness endpoint, and the
  readiness endpoint fails when the database is unreachable
  - Verified live on 2026-12-20: `GET https://api.grounds.ph/healthz` → `200 {"status":"ok"}` and
    `GET https://api.grounds.ph/readyz` → `200 {"status":"ready"}`, both `application/json;charset=utf-8`
    with `x-request-id`/`x-server-time` headers. The unreachable/no-database failure path cannot be
    induced in production, so it is covered by `api/src/__tests__/readiness.test.ts`
    (3 pass / 0 fail on 2026-12-20): unreachable `DATABASE_URL` → `/readyz` `503 {"status":"unavailable"}`,
    absent `DATABASE_URL` → `503 {"status":"unavailable"}`, reachable database → `200 {"status":"ready"}`.
- [x] [test] A push touching only the service directory does not rebuild the website, and a push touching
  only the website does not rebuild the service
- [x] [test] A migration runs exactly once even when two instances start at the same time
- [x] [inspect] The tunnel route for the public hostname points at the service, and the report names what
  it targets
  - Deploy config and report verified: `deploy/dokploy.json` targets `api.grounds.ph` on port 3001 via
    tunnel `ranio-s1` → `http://localhost:80`, and `docs/deployments/2026-12-18-api-deployment.md` names
    the target application and port. Verified live on 2026-12-20: `https://api.grounds.ph` reaches the
    deployed API service — `GET /v1/cafes?limit=1` → `200` with a cursor-paginated `data`/`page` body,
    and `GET /v1/nope` → `404` with the uniform error envelope
    (`error.code` `not_found`, `request_id`, `server_time`), i.e. API responses rather than Traefik's
    plain-text 404.
- [x] [inspect] A failed build leaves the previous container serving
