# API deployment — 2026-12-18

Deployment configuration lives in `deploy/dokploy.json`. It describes two Dokploy
Applications from `github.com/groundsph/www` on `prod`:

| Application | Build | Build path | Port | Domain | Watch paths |
| :--- | :--- | :--- | ---: | :--- | :--- |
| `groundsph-web` | Railpack | `/` | 3000 | `grounds.ph` | `**`, `!api/**` |
| `groundsph-api` | Dockerfile (`api/Dockerfile`, context `.`) | `/` | 3001 | `api.grounds.ph` | `api/**`, `db/**`, `drizzle/**`, `drizzle.config.ts`, `lib/auth-config.ts` |

## Public health endpoints

- `GET /healthz` is database-free and returns `{ "status": "ok" }` with `200`.
- `GET /readyz` runs `SELECT 1` and returns `{ "status": "ready" }` with `200`, or `{ "status": "unavailable" }` with `503` when `DATABASE_URL` is absent or PostgreSQL is unreachable. The connection/query timeout is 2 seconds.
- `api/src/__tests__/readiness.test.ts` starts the service on a local port and verifies liveness, readiness with an unreachable database, readiness with no database configuration, and readiness against a reachable database.

## Tunnel route

Inspected live through the Cloudflare API on 2026-12-18:

- Tunnel: `ranio-s1` (`97d491ba-55f5-4a28-a41e-838aaa93fe56`)
- Ingress rule: `api.grounds.ph` → `http://localhost:80`

The target is Dokploy's Traefik entry point (not the website's port 3000). The
API Application declares the `api.grounds.ph` domain on port 3001 in
`deploy/dokploy.json`, so Traefik routes that hostname to the `groundsph-api`
service. Before the API application is created on Dokploy,
`https://api.grounds.ph/healthz` returns Traefik's `404 page not found`.

## Migrations

- The migration CLI is `api/src/migrate.ts` (`bun run --cwd api migrate`), configured as
  the `drizzle-migrations` scheduled job (`0 3 * * *`) on the API application.
  `api/package.json`'s `start` script does not run migrations.
- It reads the repository-root `drizzle/migrations` history and serializes
  concurrent invocations with PostgreSQL advisory lock `2026121128` on the same
  connection that runs Drizzle's migrator.
- `api/src/__tests__/migrations.test.ts` creates a temporary database, launches two
  migration processes simultaneously against a slow fixture migration, and asserts
  both exit 0, the marker table has 1 row, and `drizzle.__drizzle_migrations` has 1 row.

## Failed build behaviour

`deploy/dokploy.json` enables `start-first` updates with `failureAction: rollback`
and parity `1`, and the container health check probes `/healthz`.

Dokploy's `deployApplication` runs repository clone, build and image creation
before `mechanizeDockerContainer` updates the Swarm service. A non-zero build exit
throws inside the build step and marks the deployment error; the previously
running Swarm service is never updated. Source:
`Dokploy/dokploy` (`packages/server/src/services/application.ts`, canary),
documented in `docs/superpowers/research/2026-12-10-dokploy-railpack-cloudflare.md`
§2 "Failed build ⇒ old container keeps serving".

## Verification run

- `cd api && bun run typecheck` — passed
- `cd api && bun run test` — 13 pass, 0 fail across 5 files
