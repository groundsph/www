# GroundsPH — second Bun/Elysia service on Dokploy + Cloudflare Tunnel: deployment constraints

Researched 2026. Repo state checked locally: `bun.lock` at root, no `packageManager`
field seen in `package.json` head, `prod` is current+default branch, no `api/` dir yet,
`tsconfig.json` includes `**/*.ts`.

Legend: **[F]** = sourced fact (URL given). **[R]** = my reasoning / recommendation.

---

## 1. Railpack: Bun detection, start command, monorepo, two services from one repo

### [F] Detection & install
- Railpack has **no separate Bun provider**; a repo with `package.json` is handled by the
  Node provider, and Bun is selected as *package manager + runtime*.
  https://railpack.com/languages/bun/
- Bun is chosen when, in order: `packageManager` field declares it; else Mise resolves
  exactly one of pnpm/yarn/bun/npm from `package.json`; else lockfile
  (`bun.lock` / `bun.lockb`); else `engines.bun`. Default npm if nothing found.
  https://railpack.com/languages/node/ , core/providers/node/node.go
  (`getPackageManager`), core/providers/node/package_manager.go
- Install command is always **`bun install --frozen-lockfile`** (no fallback).
  https://railpack.com/languages/bun/ , package_manager.go
- Bun version: `RAILPACK_BUN_VERSION` → `packageManager` → `engines.bun` → `.bun-version`
  / `mise.toml` / `.tool-versions`; default `latest`.
  https://railpack.com/languages/bun/
- Node is also installed alongside Bun when any `package.json` script mentions `node`,
  or when Astro/Vite is detected, or when deps exist and node-gyp may be needed.
  node.go (`requiresNode`, `requiresBun`); railpack station thread confirms the
  "node in a script" trigger.
- Build step runs `bun run build` **only if a `build` script exists**; a Bun/Elysia service
  therefore needs no build step at all (Bun runs TS directly).
  https://railpack.com/languages/node/ ("Executes the build script if defined")
- Start command precedence: 1) `scripts.start`, 2) `main` field, 3) root `index.js`/`index.ts`,
  4) framework/Nx fallbacks. For Bun, `scripts.start` is executed as `bun run start`.
  https://railpack.com/languages/node/ , node.go `GetStartCommand`, package_manager.go
  (`RunCmd` → `bun run <script>`).
  1. `PORT`: Railpack does **not** invent a port for a plain Bun service; the process must
  read `process.env.PORT` (or Bun/Elysia's default) itself. Nothing in the Railpack docs
  passes PORT automatically; Dokploy only injects the env vars you define
  (https://docs.dokploy.com/docs/core/variables). **[F/R]**
- Railpack injects at runtime: `NODE_ENV=production`, `CI=true`, `NPM_CONFIG_*`,
  `BUN_INSTALL_GLOBAL_STORE=0`. https://railpack.com/languages/bun/
- Dokploy exposes these Railpack build variables as env vars on the app:
  `RAILPACK_BUILD_CMD`, `RAILPACK_START_CMD`, `RAILPACK_PACKAGES`,
  `RAILPACK_BUILD_APT_PACKAGES`, `RAILPACK_DEPLOY_APT_PACKAGES`, plus a pinned
  `railpackVersion` field. https://docs.dokploy.com/docs/core/applications/build-type
  (Dokploy's DB default for `railpackVersion` is `0.15.4`,
  packages/server/src/db/schema/application.ts)

### [F] Monorepo / subdirectory ("root directory")
- Railpack supports workspaces (npm/bun/yarn `workspaces`, pnpm-workspace.yaml, Nx,
  Turborepo), but its **only** answer for "build one package in a subdir" is: define
  build/start scripts at the root package.json, or supply custom commands / Nx app name.
  https://railpack.com/languages/node/ ("If your monorepo requires building a specific
  workspace package, ensure your build and start scripts are defined in the root
  `package.json` … or use a configuration file to specify custom commands")
- Railpack itself has no "service path" concept — the app root is set by the caller.
  Railway staff: "The root directory is set outside of Railpack so it should currently
  work." https://station.railway.com/feedback/feedback-railpack-409fc7d5
- **Dokploy sets that root via the build path, and it is passed as both the Railpack app
  directory and the docker build context.** Verified in source:
  - `getRailpackCommand`: `railpack prepare <buildAppDirectory> --plan-out
    <buildAppDirectory>/railpack-plan.json` … `docker buildx build … -f
    <buildAppDirectory>/railpack-plan.json --output type=docker,name=<appName>
    <buildAppDirectory>`
    https://github.com/Dokploy/dokploy/blob/canary/packages/server/src/utils/builders/railpack.ts
  - `getBuildAppDirectory` = `<APPLICATIONS_PATH>/<appName>/code/<buildPath>` (buildPath
    from `buildPath`/`gitlabBuildPath`/… per source type)
    https://github.com/Dokploy/dokploy/blob/canary/packages/server/src/utils/filesystem/directory.ts
  Consequence: with build path `/api`, Railpack sees **only** `api/` — the root
  `package.json`/`bun.lock` are outside the context, so the API is detected as its own
  project. **[F from source]**
- Dokploy's UI calls this field **Root Directory / Build Path** (per-source: `buildPath` for
  GitHub). https://docs.dokploy.com/docs/core/applications/build-type ,
  https://docs.dokploy.com/docs/api/reference-application (`application.saveGithubProvider`
  takes `buildPath`, `branch`, `watchPaths`)

### [F] Two services from one repo
- Nothing prevents it: an Application is "a single service, entity or container"
  (https://docs.dokploy.com/docs/core/applications), each app gets its own clone
  (`…/applications/<appName>/code`) and its own build path and its own Webhook/auto-deploy
  configuration. Per-app fields: `buildPath`, `branch`, `watchPaths`, `buildType`,
  `railpackVersion`, env, domains, health check.
  (source: schema/application.ts, `application.saveGithubProvider` /
  `application.saveBuildType` / `application.update`)
- Watch paths decide *whether* a webhook push triggers that app:
  `shouldDeploy(watchPaths, modifiedFiles)` → `micromatch(modifiedFiles, watchPaths).length > 0`;
  empty/undefined watch paths ⇒ always deploy.
  https://github.com/Dokploy/dokploy/blob/canary/packages/server/src/utils/watch-paths/should-deploy.ts
  https://docs.dokploy.com/docs/core/watch-paths (glob features: `**`, `!negation`,
  `+(x|y)`, braces…) — matching is done on the provider's changed-file list, i.e.
  **repo-root-relative paths**, not build-path-relative. **[F]**

### [R] Practical consequences for GroundsPH
- Two Dokploy applications, same repo, same branch `prod`:
  - `grounds-web`: buildPath `/` (or empty), Railpack (current setup), domain `grounds.ph`.
  - `grounds-api`: buildPath `/api`, Railpack, domain `api.grounds.ph`, internal port e.g. 3001.
- Commit **`api/bun.lock`** (or set `"packageManager": "bun@1.x"` *and* commit a lockfile).
  `bun install --frozen-lockfile` fails otherwise, and Railway/Dokploy lockfile detection
  is what selects Bun at all.
- Give `api/package.json` a `"start": "bun src/index.ts"` and **no** `build` script
  (or a trivial one) — otherwise Railpack runs a build step you don't need.
- Do **not** add `api` to the root `package.json` `workspaces`. Keeping the two projects
  with separate `package.json` + separate lockfile is what makes the split build work with
  a build path, and it stops any API dependency change from rewriting the root `bun.lock`
  (which would rebuild the web app).
- Also give the *web* app watch paths that exclude `api/`:
  `["**", "!api/**"]`-style negation is supported by the glob engine; the API app gets
  `["api/**"]`. Verify the exact pattern form once against a real push — the matching is
  micromatch over repo-relative paths, so a leading `/` may or may not be needed. **[R]**

---

## 2. Dokploy specifics

### [F] Creating a second Application from the same GitHub repo
Apps → Create Application → Git/GitHub provider → same repo, branch `prod`, **build path
`api`** → build type Railpack → env → domain. Every field above is per-application
(`application.saveGithubProvider`, `application.saveBuildType`).
https://docs.dokploy.com/docs/core/applications

### [F] Build types
Six: `nixpacks` (default), `railpack`, `dockerfile`, `heroku_buildpacks`,
`paketo_buildpacks`, `static`. Dockerfile adds `dockerfile path`,
`docker context path`, `docker build stage`, build-time args and build secrets.
https://docs.dokploy.com/docs/core/applications/build-type

### [F] Build-time vs runtime env
- Railpack: every service env var (service + `${{environment.*}}` + `${{project.*}}`,
  vault refs resolved first) is passed both to `railpack prepare --env` **and** to
  `buildx --secret id=KEY,env=KEY`. So yes, `NEXT_PUBLIC_*` values are present at build.
  (railpack.ts, `getRailpackCommand`)
- Dockerfile: build args / build-time secrets are separate fields; Dokploy warns that
  args are baked into the image and secrets are not.
  https://docs.dokploy.com/docs/core/applications/build-type
- Runtime: the same prepared list becomes the Swarm service `Env`; `createEnvFile` writes a
  literal `.env` file and is used by the **dockerfile** builder only
  (`createEnvFileCommand` in builders/utils.ts, not referenced by railpack.ts).
- Env layers: project-level `${{project.X}}`, environment-level `${{environment.X}}`,
  service-level, plus vault refs `${{vault.<provider>.<ref>}}` resolved before the others.
  https://docs.dokploy.com/docs/core/variables ,
  https://docs.dokploy.com/docs/core/secrets-providers

### [F] Health checks, zero downtime, port mapping
- Default behaviour: stop old container, start new one (Swarm default) → brief 502.
  https://docs.dokploy.com/docs/core/applications/zero-downtime
- Zero downtime = Advanced → Cluster → Swarm Settings → health check JSON:
  `{"Test":["CMD","curl","-f","http://localhost:3000/health"],"Interval":30000000000,
  "Timeout":10000000000,"StartPeriod":30000000000,"Retries":3}` **and**
  UpdateConfig `{"Parallelism":1,"Delay":10000000000,"FailureAction":"rollback",
  "Order":"start-first"}`. https://docs.dokploy.com/docs/core/applications/rollbacks
- Health check `Test` runs **inside the container** → `curl` (or `wget`) must exist in the
  image. The Railpack Bun/Node runtime image includes neither necessarily; use
  `RAILPACK_DEPLOY_APT_PACKAGES=curl` or make the test a `CMD-SHELL` bun one-liner. **[R]**
- Ports: the Domains tab port must equal the port the container listens on; mismatch is the
  #1 502 cause. https://docs.dokploy.com/docs/core/applications/build-type ,
  https://www.bitdoze.com/dokploy-python-railpack-uv/ (independent writeup of the same
  failure mode)

### [F] Internal service-to-service networking
- Every service joins the shared overlay network **`dokploy-network`** by default and is
  reachable by **service name**; you can attach extra networks or detach from
  `dokploy-network` (detaching breaks Traefik routing for that service).
  https://docs.dokploy.com/docs/core/networks
- Traefik reaches services over `dokploy-network`, which is why the Cloudflare Tunnel route
  `http://dokploy-traefik:80` works at all.
  https://docs.dokploy.com/docs/core/guides/cloudflare-tunnels
⇒ the Next app can call the API at `http://<apiAppName>:3001` with no Cloudflare hop. **[F/R]**

### [F] Logs
- Per-app Logs tab (container logs), `application.readLogs` API (tail up to 10000, `since`).
  https://docs.dokploy.com/docs/api/reference-application
- Optional shipping of container logs + host/container metrics to an external provider
  (Loki, Datadog, Better Stack, Elastic, Influx, New Relic, Splunk, Prometheus remote-write,
  AWS CloudWatch) via a Vector agent. https://docs.dokploy.com/docs/core/logs-and-metrics

### [F] Failed build ⇒ old container keeps serving
Source of truth, `deployApplication`:
```
let command = "set -e;";
command += await cloneGithubRepository(...);
command += await getBuildCommand(application);   // clone + railpack prepare + buildx
await execAsync(commandWithLog);                 // any non-zero exit throws (set -e)
await mechanizeDockerContainer(application);     // Swarm service update happens ONLY here
```
The `catch` marks the deployment and application `error` and re-throws; the running Swarm
service is never touched. So a broken API build leaves the previous API container serving.
https://github.com/Dokploy/dokploy/blob/canary/packages/server/src/services/application.ts

### [F] Build queue / concurrency (matters for "does a broken API build block web deploys")
- Deployments go through a queue **partitioned per server**; default concurrency **1**, so
  builds on a server run one at a time. Builds of the *same* app/service are always
  serialized regardless of concurrency. Configurable 1–100 per server
  (Dashboard → Settings → Deployments).
  https://docs.dokploy.com/docs/core/concurrent-builds
⇒ A failing API build does **not** break the web app, but it *does* occupy the single build
slot, delaying the web build behind it (and vice versa). **[F]**
- Queued deployments can be cancelled; running builds can be "Kill Build"'d.
  https://docs.dokploy.com/docs/core/deployments-queue

### [F] One-off jobs (migrations)
- Schedule Jobs → "Application Jobs" run `docker exec -it <container> <command>` inside a
  running container on a cron expression (cron only; there is no documented manual
  "release phase"/pre-deploy hook). Server jobs run bash on the host.
  https://docs.dokploy.com/docs/core/schedule-jobs
- "Run Command" (Advanced tab) executes a custom command in the container after it is built
  and running. https://docs.dokploy.com/docs/core/applications
- Registry-based rollbacks need a configured Docker registry; Swarm rollback needs the
  health check + `FailureAction: rollback`. https://docs.dokploy.com/docs/core/applications/rollbacks

---

## 3. Cloudflare Tunnel in front of the API

### [F] Ingress / second hostname
- A tunnel maps **one public hostname → one local service**; you can publish many
  applications on one tunnel; each published app is one ingress rule; config must end with
  a catch-all (`http_status:404`). ~5,000–10,000 published apps per tunnel (1 MB config).
  https://developers.cloudflare.com/tunnel/concepts/routing/
- Service value forms: `http://localhost:8080`, `http://<container>:<port>` (`HTTP`),
  `https://…` (+ `noTLSVerify`, `originServerName`), `unix:`, TCP/SSH/RDP/SMB, `http_status`.
  https://developers.cloudflare.com/tunnel/concepts/routing/ ,
  https://developers.cloudflare.com/tunnel/reference/origin-parameters/
- Dokploy's own guide documents the two routing options and recommends the first:
  1. **Through Traefik**: service URL `http://dokploy-traefik:80` (one wildcard/route,
     Traefik routes by the domain configured in Dokploy).
  2. **Direct to container**: `http://<appName>:<port>` (bypasses Traefik; Dokploy domains
     then don't apply). App name is the Dokploy service name, usually
     `project-serviceName-hash`.
  https://docs.dokploy.com/docs/core/guides/cloudflare-tunnels
- Origin parameters (defaults): `connectTimeout 30s`, `tlsTimeout 10s`,
  `keepAliveTimeout 1m30s`, `tcpKeepAlive 30s`, `httpHostHeader ""`,
  `disableChunkedEncoding false`, `http2Origin false`.
  https://developers.cloudflare.com/tunnel/reference/origin-parameters/

### [F] TLS termination and what it means for the origin
- TLS terminates at Cloudflare's edge. Dokploy's tunnel guide: "disable Let's Encrypt in
  Dokploy and use HTTP instead of HTTPS for internal connections"; set Cloudflare SSL/TLS to
  **Full or Full (strict)**, never **Flexible** (redirect loops), and don't enable Dokploy's
  HTTPS toggle/certificate on a tunnel-fronted domain.
  https://docs.dokploy.com/docs/core/guides/cloudflare-tunnels
- The zone SSL/TLS mode does not change the tunnel's service URL or origin validation;
  `cloudflared` validates the origin certificate independently.
  https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/
- Implication: origin sees plain HTTP. `X-Forwarded-Proto` is set by the edge to the visitor's
  scheme (`https` here). https://developers.cloudflare.com/fundamentals/reference/http-headers/
  ⇒ app must trust `X-Forwarded-Proto`/`CF-Visitor` for `secure` cookies and absolute URLs;
  `Strict-Transport-Security` is fine to emit (Cloudflare passes response headers except the
  `X-Accel-*` family and `Alt-Svc`/`Cache-Tag`). **[F]**

### [F] Request body size (uploads, OCR base64)
- Max upload size by plan: Free 100 MB, Pro 100 MB, Business 200 MB, Enterprise up to 5 GB
  (self-serve, zone Network page). Exceeding → **413 Request Entity Too Large** generated by
  Cloudflare, before your origin. https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/
- Also: URL limit 16 KB, request headers 128 KB total, response headers 128 KB.
  https://developers.cloudflare.com/fundamentals/reference/connection-limits/
⇒ a 10 MB image and a base64 OCR payload (≈1.33× the image) are far inside the limit. The
real ceilings are Dokploy/Next's own limits (Next server actions body 10 MB — repo AGENTS.md;
`app/api/storage/upload` route) and Elysia's default body limit. **[F/R]**

### [F] Timeouts / 524
- **Proxy Read Timeout = 125 s** → `524`. **Proxy Write Timeout = 30 s** → `524`.
  TCP ack 90 s → 522; connection establishment 19 s → 522; proxy idle 900 s → 520;
  keep-alive 30 s → 520. Only Proxy Read Timeout is raisable, and only for Enterprise
  (up to 6,000 s via Cache Rule `read_timeout` or the zone API).
  https://developers.cloudflare.com/fundamentals/reference/connection-limits/ ,
  https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/
- **Two timeout layers apply to tunnel published apps**: the CDN layer above, and the tunnel
  layer (`connectTimeout`, `tlsTimeout` between `cloudflared` and origin). The **shorter one
  wins**. https://developers.cloudflare.com/tunnel/reference/origin-parameters/
⇒ any API endpoint that can exceed ~2 minutes (long OCR/LLM call) must either stream, or
return 202 + a poll endpoint. Note the 90 s TCP-ack limit bites first for non-streaming
requests that produce no bytes for 90 s. **[F/R]**

### [F] SSE / streaming
- **`cloudflared` buffers proxied responses by default; it streams only when the origin sends
  `Content-Type: text/event-stream`.** (Explicitly documented.)
  https://developers.cloudflare.com/tunnel/troubleshooting/ ("Cloudflare Tunnel is buffering
  my streaming response instead of streaming it live … unless the origin server includes the
  `Content-Type: text/event-stream` response header")
- `Cache-Control: no-transform` is the documented switch that stops Cloudflare from
  compressing/transforming a response (which is what re-buffers a stream) — it must be set by
  the origin. https://developers.cloudflare.com/speed/optimization/content/compression/
- Cloudflare's Response Body Buffering (Configuration Rules) defaults to "Standard" and can be
  set to **None** per path to stream without inspection; `no-transform` prevents body
  *changes* but not read-only inspection.
  https://developers.cloudflare.com/rules/configuration-rules/response-body-inspection/
- `X-Accel-Buffering` is **stripped by Cloudflare** before it reaches the visitor, so it only
  helps for a local nginx between cloudflared and the app; it does not affect Cloudflare's own
  buffering. https://developers.cloudflare.com/fundamentals/reference/http-headers/ (Removed
  response headers)
- Compression note: Cloudflare may drop `Content-Length` when it compresses; `no-transform`
  preserves it. Compression only applies to a fixed content-type list (includes
  `application/json`, not `text/event-stream`).
  https://developers.cloudflare.com/speed/optimization/content/compression/
- Field reports: SSE through cloudflared has a long history of buffering
  (https://github.com/cloudflare/cloudflared/issues/199), declared fixed, regressed, refixed
  (#1496). Practical fixes people converge on: `Content-Type: text/event-stream`,
  `Cache-Control: no-cache, no-transform`, no `Content-Length`, a `: keepalive` comment every
  ~15 s. **[F: issue threads; R: keepalive interval]**

### [F] WebSockets
- Supported on all plans through the proxy; zone toggle Network → WebSockets must be on;
  idle connections are closed by Cloudflare (no published number; keepalives required);
  Cloudflare may restart servers, terminating WS. WAF inspects only the 101 request.
  https://developers.cloudflare.com/network/websockets/
- Cloudflare Tunnel: "full support for Websockets" (Tunnel FAQ).
  https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/

### [F] Real client IP
- `CF-Connecting-IP` = the visitor IP; `X-Forwarded-For` is **appended** by Cloudflare — if the
  client sent its own XFF, its values come first, so the left-most entry is attacker
  controlled. `X-Forwarded-Proto` is overwritten to the visitor's scheme.
  https://developers.cloudflare.com/fundamentals/reference/http-headers/
- `CF-IPCountry` requires the "Add visitor location headers" Managed Transform (off by
  default). Same doc.
- Tunnel **replaces the TCP source IP**: "Replaced by `cloudflared`, though HTTP origins can
  read the `CF-Connecting-IP` header" (connector comparison table); Tunnel FAQ: "Does
  Cloudflare Tunnel send visitor IPs to my origin? No. When using Cloudflare Tunnel, all
  requests to the origin are made internally between `cloudflared` and the origin."
  https://developers.cloudflare.com/cloudflare-one/networks/connectors/choose-a-connector/ ,
  https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/
- Cloudflare explicitly warns these headers are not authentication and must not drive
  IP allowlists unless the Cloudflare→origin leg is authenticated (mTLS / AOP), and that
  Tunnel + no public origin is the accepted alternative.
  https://developers.cloudflare.com/fundamentals/reference/http-headers/
- Traefik (Dokploy) is an extra hop: it will set/append its own `X-Forwarded-For`. With the
  direct-to-container tunnel route that hop disappears. **[R]**
⇒ rate limiting must key on `CF-Connecting-IP` (first, single-value) with an explicit trust
decision; never on `X-Forwarded-For[0]`, and never on the socket address (which is
`cloudflared`/Traefik). **[R]**

---

## 4. Separate Dokploy Application vs Compose service vs separate repo

### [F] Building blocks
- One Dokploy Application = one container/service, own build path, own env, own domain, own
  health check, own watch paths, own build queue slot.
  https://docs.dokploy.com/docs/core/applications
- Docker Compose service in Dokploy manages several containers from one compose file; it has
  its own env layer, `COMPOSE_PROJECT_NAME` must not be changed for jobs, and domains are
  configured per compose service. https://docs.dokploy.com/docs/core/docker-compose ,
  https://docs.dokploy.com/docs/core/schedule-jobs
- Per-server build concurrency default 1 across all services on that server.
  https://docs.dokploy.com/docs/core/concurrent-builds

### [R] Trade-off table for GroundsPH
| | 2 Applications, same repo (build path `/api`) | One Compose stack in the repo | Separate repo |
|---|---|---|---|
| Build isolation | Good — separate context, separate lockfile, separate Docker image | Good if two images are defined, but one deploy unit | Total |
| Env 1:1 | Native: project/env-level shared vars + per-service overrides | Same env layer for all services; per-service env inside compose env | Duplicated by hand (or a shared vault) |
| Deploy coupling | Independent triggers; but share the single build slot (serialized) | **All-or-nothing** deploy unit — one bad service blocks the whole stack deploy | Independent, including queue |
| Shared code | Shared repo, but **not** importable across the build contexts (no workspace) — share by copying or by publishing a package | Same | Needs a published package |
| Watch paths | Per app (`api/**` vs `!api/**`) | One set for the stack | Trivial |
| Ops surface | One Dokploy project, one PR flow, one repo | One more moving part (compose YAML), less Dokploy UI support for health checks/domains | Two repos = two PR flows, version skew |

### [R] Recommendation
Two Dokploy **Applications** in the same project/environment, same repo, branch `prod`,
build paths `/` and `/api`. That is the only option that gives per-service env 1:1, per-service
health checks and domains, independent deploys, and watch-path isolation, without a second
repo. Compose is the weakest choice here: it collapses the two services into one deploy unit,
so a broken API image blocks the web deploy. A separate repo is only worth it if the API grows
its own release cadence/team.

---

## 5. Secrets & consistent env between web and API

### [F] Dokploy's layering (this is the 1:1 mechanism)
- Project-level shared vars, referenced as `${{project.NAME}}`; environment-level as
  `${{environment.NAME}}`; service-level as plain `NAME=value` (overrides/derives); vault
  refs `${{vault.<provider>.<ref>}}` resolve before project/environment interpolation.
  https://docs.dokploy.com/docs/core/variables
- Shared vars can be referenced from **all** services in the project/environment; a
  project-level shared var is evaluated by every environment.
  https://docs.dokploy.com/docs/core/variables
- Railpack resolves `${{project.*}}`/`${{environment.*}}` before the build too
  (`withResolvedVaultRefs` + `prepareEnvironmentVariables` inside
  `getRailpackCommand`), so build-time `NEXT_PUBLIC_*` picks up shared values as well.
- Note: `NEXT_PUBLIC_*` is inlined into the client bundle at **build** time, so it must exist
  as a *build-time* value (repo AGENTS.md, `## Environment`). Same for `NEXT_PUBLIC_CARTO_API_KEY`.

### [R] Concrete plan (1:1 with per-service overrides)
1. Move the whole current app env list into **project-level shared variables** for
   `Name=value` pairs that are genuinely identical: `DATABASE_URL`, `BETTER_AUTH_SECRET`,
   `GOOGLE_*`, `DISCORD_*`, `ADMIN_USER_IDS`, `RESEND_API_KEY`, `R2_*`, `OPENAI_COMPATIBLE_*`,
   `BLOG_CHECK_MODEL`, `DISCORD_WEBHOOK_URL`, `KOFI_*`, `CRON_SECRET`, `HELIX_*`,
   `HIDDEN_GEM_VISITOR_THRESHOLD`.
2. In each service, reference them: `DATABASE_URL=${{project.DATABASE_URL}}` etc. That gives
   the 1:1 set with one place to rotate.
3. **Must differ per service** (service-level overrides):
   - `BETTER_AUTH_URL` — web `https://grounds.ph`, API `https://api.grounds.ph` (Better Auth
     validates `Origin` against the baseURL; a mismatch silently drops requests — see the
     Dokploy×Cloudflare Access note on `BETTER_AUTH_TRUSTED_ORIGINS`
     https://docs.dokploy.com/docs/core/guides/cloudflare-tunnels). Better Auth's `trustedOrigins`
     must list **both** hosts if either service accepts browser requests.
   - `NEXT_PUBLIC_SITE_URL` / `NEXT_PUBLIC_APP_URL` / `NEXT_PUBLIC_CARTO_API_KEY` — only the web
     app builds a client bundle; harmless but meaningless on the API.
   - `PORT` — web 3000, API 3001 (must match the Domains tab port).
   - `DATABASE_URL` — *may* stay identical; if you want separate connection-pool sizes or a
     read replica for the API, override it.
   - Any cookie `Domain`: if auth cookies must be shared across `grounds.ph` and
     `api.grounds.ph`, set `Domain=.grounds.ph` (Better Auth `advanced.crossSubDomainCookies`)
     — otherwise keep per-host cookies and don't call the API cross-site with credentials.
   - `RAILPACK_*` build variables are per-service by nature.
4. Never put a connection string or secret in a tracked file — `github.com/groundsph/www` is
   public (repo AGENTS.md).

---

## 6. Observability & operations

### [F] Health/readiness
- Dokploy's health check is the Docker/Swarm healthcheck `Test` (executed in-container), used
  for the rollback/zero-downtime logic. No separate "readiness probe" concept.
  https://docs.dokploy.com/docs/core/applications/zero-downtime
- Swarm automatic rollback requires the health check **and**
  `updateConfigSwarm {"FailureAction":"rollback","Order":"start-first"}` and `curl` in the
  image. https://docs.dokploy.com/docs/core/applications/rollbacks
- Elysia/Bun: expose `GET /healthz` returning 200 (cheap, no DB), and optionally `/readyz`
  that pings Postgres. Use `/healthz` for the Swarm test so a DB blip doesn't roll the
  deploy back. **[R]**

### [F] Logs, restart policy, crash behaviour
- Container logs in the app's Logs tab / `application.readLogs`; optional Vector shipping to
  an external store. https://docs.dokploy.com/docs/core/logs-and-metrics
- Restart behaviour is Swarm service restart policy; `restartPolicySwarm` is a per-app field
  (schema/application.ts) — set `{"Condition":"any","MaxAttempts":0}` for always-restart. **[F/R]**
- Tunnel side: cloudflared connects out on 7844 (QUIC, falls back to http2), runs 4 connections
  to ≥2 data centers; `--metrics` exposes Prometheus metrics (`cloudflared_tunnel_*`);
  dashboard shows Healthy/Degraded/Inactive/Down and can stream live logs.
  https://developers.cloudflare.com/tunnel/observability/ ,
  https://developers.cloudflare.com/tunnel/configuration/
  Note: "Tunnel status only reflects the connection between cloudflared and the Cloudflare
  network. It does not indicate whether cloudflared can reach your internal services."
  (same page) — so a Healthy tunnel can still 502 (`Unable to reach the origin service`).

### [F] One-off jobs (migrations)
- Schedule Jobs (cron) → `docker exec` inside the app container; "Run Command" in Advanced
  runs a command after deploy; "Terminal" tab gives a shell. No documented pre-deploy/release
  hook. https://docs.dokploy.com/docs/core/schedule-jobs ,
  https://docs.dokploy.com/docs/core/applications
- If migrations must gate the deploy, the only built-in sequencing is to put them in the start
  command (`sh -c "bunx drizzle-kit migrate && bun src/index.ts"`) — but that makes every
  replica race, and it makes a migration failure look like a crash loop. **[R]**

### [R] Operational shape I'd recommend
- API health check: `CMD-SHELL wget -qO- http://127.0.0.1:3001/healthz || exit 1`
  (or install curl via `RAILPACK_DEPLOY_APT_PACKAGES=curl` — Bun's distroless-ish runtime
  image may not ship curl).
- Migrations: a Dokploy Schedule Job (`0 3 * * *`, or manual "Run now") on the **API** service
  with `bunx drizzle-kit migrate`, plus a `preDeploy`-style guard: the API refuses to serve
  until `drizzle.__drizzle_migrations` contains the expected latest hash. Do not auto-migrate
  from every container start.
- Deploy ordering: because a `prod` push builds both apps serially (concurrency 1), migrations
  must be backward compatible for one release (expand → deploy → contract) — the web app may be
  running the old code against the new schema, or vice versa, for the duration of the second build.

---

## 7. What breaks if the API lives in `/api` next to the Next.js app

### [F] Verified against this repo
1. **`next build` type-checks `api/**`.** `tsconfig.json` includes `["next-env.d.ts",
   "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", ".next/dev/types/**/*.ts", "**/*.mts"]`
   and excludes only `node_modules`, `test-setup.ts`, `scripts/**`, `__tests__`, `*.test.ts(x)`.
   Next runs the TypeScript checker over that set, so Elysia/`bun:sqlite`/`Bun.*` types (and
   any type error) inside `api/` will fail the web build — and the `Bun` global isn't in the
   web project's types. Add `"api/**"` to `exclude` (and give the API its own tsconfig).
2. **`bun lint` (ESLint via `eslint-config-next`) lints the whole repo** — an `api/` tree with
   different conventions will produce lint failures unrelated to the web app. Add an ignore
   for `api/**` (or a separate ESLint config inside `api/`).
3. **`bun run test` (`bun test --isolate`) discovers tests repo-wide** — API tests would run
   in the web suite; and its JSDOM preload (`test-setup.ts` via bunfig.toml) is wrong for a
   server runtime.
4. **The root `bun.lock` does not cover `api/`.** Correct-by-design for the build-path split,
   but it means `bun install` at the root will not install the API's deps, and any editor
   tooling that assumes one `node_modules` will not resolve `elysia` inside `api/`. Run
   `bun install` in `api/` separately.
5. **Railpack in the root context.** With build path `/`, Railpack sees the root
   `package.json` and `bun.lock` and builds the Next app exactly as today — no change, because
   `api/` is invisible to that build (it is simply unused files in the image unless excluded).
   With build path `api`, Railpack never sees the root `package.json` — that is what makes the
   second service work. **Do not add `api` to root `workspaces`**: that pulls the API into the
   root install/lockfile, couples the two builds, and changes what `bun install
   --frozen-lockfile` resolves for the web build.
6. **Dokploy watch paths are repo-relative.** Without watch paths, every push to `prod`
   rebuilds both services. With none set on the API app, an API-breaking commit also burns the
   single build slot on the web app. Set `api/**` on the API and a negated pattern
   (`["**", "!api/**"]`) on the web app, and verify the exact form once — `shouldDeploy` uses
   `micromatch` over the provider's changed-file list.
7. **`.env` handling.** Dokploy's `createEnvFile` is a Dockerfile-builder feature, not a
   Railpack one, so nothing writes `api/.env` at build; env arrives as build secrets and Swarm
   runtime env. Locally, `api/` needs its own `.env`/`.env.local` (gitignored —
   `.env.*` is already excluded apart from `.env.example`), and `dotenv` in
   `drizzle.config.ts` loads `.env.local` from the **process CWD**, so running drizzle commands
   from `api/` needs its own config/env file. Also: `next dev` and Bun both load `.env*` from
   their own CWD — no cross-talk, but no shared file either.
8. **`.dockerignore`.** Railpack's build context is the build path; put an `api/.dockerignore`
   (`node_modules`, `.env*`) — the root `.dockerignore` (if any) is out of scope for the API
   context.
9. **Naming collision risk with Next.js routes.** `app/api/**` is the Next.js route tree; a
   sibling top-level `api/` is *not* a route, but it is one keystroke away from confusion, and
   any `next.config.ts` `outputFileTracingRoot`/`turbopack.root` reasoning now spans two
   projects. Consider `apps/api/` or `server/` if you want to avoid the `app/api` vs `/api`
   confusion; the Dokploy build path just follows.
10. **The `api.grounds.ph` tunnel route already exists** — decide now whether it points at
    `http://dokploy-traefik:80` or at a container. If it points at a container name/port, that
    name must be the **API** app's Swarm service name and the API's internal port; if it points
    at Traefik, you only need to add a Dokploy Domain `api.grounds.ph` → port 3001 on the API
    app (and, per Dokploy's guide, no HTTPS/Let's Encrypt in Dokploy). Check the tunnel's
    published-application route before deploying, or the first deploy will 502/404.
    https://docs.dokploy.com/docs/core/guides/cloudflare-tunnels

### [R] Minimum change list to make the split safe
- `tsconfig.json`: `exclude += "api/**"`; `api/tsconfig.json` of its own (module `ESNext`,
  types `bun-types`, no DOM).
- `eslint.config.mjs`: ignore `api/**` (or per-dir config).
- `bunfig.toml`/root scripts: keep `bun run test` from picking up `api/**/*.test.ts`.
- `api/package.json`: `"start": "bun src/index.ts"`, `"packageManager": "bun@1.x"`,
  no `build` script, committed `api/bun.lock`.
- Dokploy: API app build path `api`, Railpack, internal port 3001, `PORT=3001`,
  watch paths `api/**`; web app watch paths `["**","!api/**"]`.
- Cloudflare: nothing new if the tunnel route goes through Traefik; otherwise repoint the
  `api.grounds.ph` route to the API service name:3001.

---

## Source index
Dokploy: applications · build-type · variables · secrets-providers · watch-paths · networks ·
zero-downtime · rollbacks · concurrent-builds · deployments-queue · logs-and-metrics ·
schedule-jobs · cloudflare-tunnels · API reference (docs.dokploy.com)
Dokploy source (canary): utils/builders/railpack.ts · utils/builders/index.ts ·
utils/filesystem/directory.ts · utils/watch-paths/should-deploy.ts · services/application.ts ·
db/schema/application.ts · utils/builder/utils.ts (createEnvFileCommand)
Railpack: railpack.com/languages/bun · /languages/node · core/providers/node/node.go ·
package_manager.go · station.railway.com/feedback/feedback-railpack-409fc7d5
Cloudflare: tunnel/concepts/routing · tunnel/configuration · tunnel/reference/origin-parameters ·
tunnel/reference/run-parameters · tunnel/observability · tunnel/troubleshooting ·
tunnel/troubleshooting/https-origins · cloudflare-one/faq/cloudflare-tunnels-faq ·
fundamentals/reference/connection-limits · fundamentals/reference/http-headers ·
support/…/error-524 · support/…/error-413 · speed/optimization/content/compression ·
rules/configuration-rules/response-body-inspection · network/websockets
