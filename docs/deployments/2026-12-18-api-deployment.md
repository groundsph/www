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
- Both root endpoints remain deprecated-but-functional until the sunset date (`2027-12-11`) and are
  still the container/Dokploy health probes; they carry `Deprecation: true` and `Sunset` headers.
  Public clients should use `/v1/platform/health` and `/v1/platform/readyz`.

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
  connection that runs migrations.
- The journal cannot be replayed blindly: it tracks 23 of 30 files, has duplicated
  numbers and was baselined after the schema was built with `bun db:push`.
  A database can therefore have the schema without `drizzle.__drizzle_migrations`
  history (a pushed scratch database) or have history stop before additive
  migrations whose columns already exist (the restored production copy records
  history through `0025`, while `0026_add_allergens` and
  `0027_add_menu_item_showcase` are physically applied).
- Before applying anything, the runner parses each journal entry into the schema
  objects it creates, alters or drops (`api/src/migration-reconcile.ts`) and
  inspects the live PostgreSQL catalogs. It finds the most recent journal entry
  whose net objects are already present; pending entries up to that checkpoint
  are recorded in `drizzle.__drizzle_migrations` without executing their SQL.
  This makes an empty history against a pushed schema, and the production copy's
  0026/0027 tail, succeed without replaying `CREATE TYPE` or
  `ALTER TABLE ... ADD COLUMN` against existing objects.
- Entries beyond that checkpoint are genuinely pending. Additive entries execute
  only their missing statements inside a transaction and insert their history row
  in the same transaction, so a partially applied additive migration completes
  without duplicating what is already there. Entries containing destructive,
  data or otherwise unrecognised statements execute their full journaled SQL in a
  transaction and are recorded once. Reconciliation never drops or mutates
  existing objects; re-running the job is a no-op.
- The CLI reports the outcome, e.g.
  `GroundsPH API migrations from ...: 0 applied, 2 already present`.
- `api/src/__tests__/migrations.test.ts` creates temporary databases and verifies:
  two simultaneous instances apply a slow fixture migration exactly once
  (marker table has 1 row, `drizzle.__drizzle_migrations` has 1 row); a schema
  with an empty history (after `DROP SCHEMA drizzle CASCADE`) is reconciled
  instead of replaying `CREATE TYPE`; and additive migrations physically applied
  while history stops earlier are reconciled, after which a genuinely new
  journaled migration applies once and re-runs are idempotent.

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
