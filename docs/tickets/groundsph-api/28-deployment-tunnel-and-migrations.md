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
**Status:** in_progress

- [ ] [test] The public hostname answers the liveness endpoint and the readiness endpoint, and the
  readiness endpoint fails when the database is unreachable
  - Deferred: local `/healthz` and `/readyz` behaviour is verified by `api/src/__tests__/readiness.test.ts`,
    but live verification of `https://api.grounds.ph` is pending after the `api` branch deploys.
- [x] [test] A push touching only the service directory does not rebuild the website, and a push touching
  only the website does not rebuild the service
- [x] [test] A migration runs exactly once even when two instances start at the same time
- [ ] [inspect] The tunnel route for the public hostname points at the service, and the report names what
  it targets
  - Deploy config and report verified: `deploy/dokploy.json` targets `api.grounds.ph` on port 3001 via
    tunnel `ranio-s1` → `http://localhost:80`, and `docs/deployments/2026-12-18-api-deployment.md` names
    the target application and port. Live verification that the route reaches the deployed service is
    pending after the `api` branch deploys.
- [x] [inspect] A failed build leaves the previous container serving
