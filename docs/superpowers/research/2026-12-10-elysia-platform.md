# ElysiaJS — state of play for the GroundsPH API (researched 2026-12-10)

All versions read from the npm registry that day. Everything marked **[verified]** was executed locally
(Bun 1.4.0, macOS arm64) against the installed packages, not just read from docs.

---

## 1. Version, cadence, breaking changes, runtime support

**Current tags (`npm view elysia dist-tags`)**

| tag | version | published |
|---|---|---|
| `latest` | **1.4.32** | 2026-11-11 |
| `rc` | **2.0.0-rc.7** | 2026-12-04 |
| `next` | 2.0.0-beta.32 | 2026-10-15 |
| `experimental` | 2.0.0-exp.64 | 2026-08-16 |

**1.4.x is in security-only mode.** From the 1.4.30 release notes (2026-08-26): *"The current development
effort will be focused in Elysia 2 … 1.4.x will only publish security updates, no new features."*
Elysia 2 is developed on branch `kiana` (https://github.com/elysiajs/elysia/tree/kiana).

Recent 1.4 cadence (npm `time`): 1.4.26 2026-02-25 → 1.4.27 03-01 → 1.4.28 03-16 → *(3-month gap)* →
1.4.29 06-16 → 1.4.30 08-26 → 1.4.31 11-05 → 1.4.32 11-11. 418 `1.x` publishes total; the project ships
nightly-quality prereleases for 2.0 (7 RCs in 7 weeks). 1.4.32 itself is a one-line meta fix: *"emergency
override latest as 1.4.31 instead of 2.0.0-rc.4"* — i.e. a mis-tagged publish of 2.0.0-rc.4 to `latest`
had to be reverted.

**1.4.31 (2026-11-05) is a mass security release**: 28 GHSA advisories in one minor — multipart array
bounds, "harden generated route compilation / schema compilation / validation", "preserve authorization
across plugins", "strengthen signed-cookie decoding/verification", "harden streamed response framing",
"bound stream fan-out". Several are only reachable through the JIT-compiled fast path, i.e. they were
codegen injection / DoS holes. **Pin ≥ 1.4.31.** It also introduced a live regression (see §8).

**Elysia 2 breaking changes** (source: https://elysiajs.com/blog/elysia-20.html) — these matter because the
docs site is already half-migrated to 2.x:

- **Route argument order swapped**: `(path, hook, handler)` instead of `(path, handler, hook)`. The old
  order now throws at boot **[verified]**: `[Elysia] .post('/cafes', handler, hook) is a legacy order,
  use (path, hook, handler) instead`.
- Plugin scope renamed `@elysiajs/*` → **`@elysia/*`** ("leave `@elysiajs` to support Elysia 1.x plugins").
- `on` prefix dropped: `onRequest→request`, `onParse→parse`, `onTransform→transform`,
  `onBeforeHandle→beforeHandle`, `onAfterHandle→afterHandle`, `onAfterResponse→afterResponse`,
  `onError→error`, `onStart→setup`, `onStop→cleanup`.
- Error handling rewritten: `code`-based dispatch replaced by `.error(ErrorClass, handler)`; errors are
  serialised as **RFC 9457 Problem Details** with `application/problem+json`; new `problem()` helper.
- `.macro(name, definition)` removed (only the object form `.macro({ name: … })`).
- **`resolve` removed**; `derive` now runs at `beforeHandle` (old `resolve` semantics).
- `{ as: 'scope' }` → `'plugin'`; `.guard()`/`.group()` default to **override** (need
  `schema: 'standalone'` to stack).
- `aot: false` / dynamic mode removed; `file-type` no longer bundled (`setFileTypeDetector`);
  WebSocket is opt-in (`elysia/websocket`); `context.path` readonly; TypeBox 0.34 → **1.3**
  (package renamed `@sinclair/typebox` → `typebox`); `elysia/compose` export gone; new `defer()`.
- Codemod: `bunx @elysia/codemod@latest` (author claims ~95 % coverage, used to migrate the plugins).

**Runtime support**

- **Bun is the first-class target.** Bun 1.4.5 released 2026-11-19. Elysia uses `Bun.serve.routes`
  (native static-route dispatch, `systemRouter`), `SO_REUSEPORT` for cluster mode on Linux,
  `Bun.serve` static responses, `Bun.file`/`Bun.write` for the `file()` helper.
- **Node** works through an adapter: `@elysia/node` (`1.4.7`, rc `2.0.0-rc.2`). In 2.0 it is built on
  srvx 0.12 + crossws; WebSocket needs `@elysia/node/websocket`. Their own benchmark:
  Elysia/Bun 210,411 req/s vs Elysia/Node 93,845 req/s (Hono/Node 86,129). So Node is ~2.2× slower than
  Bun for the same app — it is viable, not representative.
- Also documented: Cloudflare Workers (needs AOT because Workers ban `new Function`), Deno, AWS Lambda
  (community plugin), Vercel/Netlify (web-standard `app.fetch`).
- Caveat for Node: pnpm does not auto-install peer deps — you must add `@sinclair/typebox` (v1) /
  `typebox` (v2) and `openapi-types` yourself.

**Recommendation for GroundsPH:** the API is a standalone service we control, serving web + iOS. Run it on
**Bun** in a container; do not target Node. Choose **1.4.32 + `@elysiajs/*`@1.4.x** for a build starting
now (stable, security-patched, all plugins ship for it), and treat 2.0 as a planned migration in ~1–2
quarters. 2.0-rc.7 is genuinely usable (its plugin set has `rc` tags and I booted openapi on it
**[verified]**), but RC + a rewritten core + half-migrated docs is not what you want under a
paying-customer API in the same quarter you are also porting 60+ server actions.

---

## 2. Official plugin inventory

Two scopes are published in parallel with identical version numbers for most packages. **Use `@elysia/*`
for new code** — it is the scope that will keep receiving 2.x releases; `@elysiajs/*` is frozen at 1.x.

| Package (`@elysia/*` / `@elysiajs/*`) | latest (1.4) | `rc` tag (2.x) | Status | What it does |
|---|---|---|---|---|
| `openapi` | 1.4.17 (2026-11-04) | 2.0.0-rc.2 | **official, active** | OpenAPI 3.1 spec + Scalar/Swagger-UI page, replaces swagger |
| `cors` | 1.4.3 (2026-11-05) | 2.0.0-rc.1 | official, active | CORS + preflight |
| `bearer` | 1.4.4 | 2.0.0-rc.0 | official, maintained | extracts `Authorization: Bearer` into context |
| `jwt` | 1.4.2 | 2.0.0-rc.0 | official, maintained | sign/verify JWT (`jose`-ish, `jwt.verify`) |
| `static` | 1.4.12 (2026-11-05) | 2.0.0-rc.0 | official, active | serve folders/files |
| `cron` | 1.4.2 | 2.0.0-rc.0 | official, maintained | `cron(pattern, handler)` via Bun.cron-ish scheduler |
| `html` | 1.4.1 | 2.0.0-rc.0 | official, maintained | `html()` tagged templates + `isHtml` |
| `server-timing` | 1.4.1 | 2.0.0-rc.0 | official, maintained | `Server-Timing` header from lifecycle phases |
| `opentelemetry` | 1.4.12 | 2.0.0-rc.0 | official, active | OTEL traces/metrics; forces `--external` for instrumented libs |
| `eden` | 1.4.10 (`@elysiajs` 1.4.9) | 2.0.0-rc.2 | official, active | end-to-end typed client (`treaty`, `edenFetch`) |
| `node` | 1.4.7 (`@elysiajs` 1.4.5) | 2.0.0-rc.2 | official, active | Node adapter |
| `graphql-yoga` | 1.4.1 | — | official, low activity | GraphQL Yoga mount |
| `apollo` | 1.4.1 | — | official, low activity | Apollo Server mount |

**Deprecated / no longer official** (all still installable, all removed from the docs plugin list):

| Package | latest | Last publish | Reality |
|---|---|---|---|
| `@elysiajs/swagger` | 1.3.1 | 2025-06-27 | **Explicitly deprecated.** Docs banner: *"Swagger plugin is deprecated and is no longer maintained. Please use OpenAPI plugin instead."* It was *replaced* by `openapi`, and `openapi` itself defaults to Scalar UI, not Swagger UI. |
| `@elysiajs/trpc` | 1.1.0 | 2024-07-16 | unmaintained ~2.5 years, dropped from docs; use `@trpc/server` fetch adapter with `parse: 'none'` |
| `@elysiajs/stream` | 1.1.0 | 2024-07-16 | superseded by native `ReadableStream`/async-generator responses + `sse()` |
| `@elysiajs/cookie` | 0.8.0 | 2023-12-23 | **obsolete** — cookies are core (`t.Cookie`, `cookie` context, signed cookies) |
| `@elysiajs/websocket` | 0.2.8 | 2023-01-30 | **obsolete** — WS is core `.ws()`; in 2.0 `import { websocket } from 'elysia/websocket'` |
| `@elysiajs/fn` | 0.6.1 | 2023-08 | dead |
| `@elysiajs/lucia-auth` | 1.2.0 | 2025-02-01 | dead (Lucia itself deprecated) |

**There is no official `logger`, `rate-limit`, `helmet`, `sse`, `compression`, `etag`, `session`, or
`body-limit` plugin.** Verified: `npm view` returns 404 for `@elysiajs/{rate-limit,helmet,sse,compression,etag,logger,trpc→exists}`;
the 1.4.32 export map has no `logger`/`compress`/`etag`/`rateLimit`/`helmet` symbol **[verified]**.
SSE is built in as the `sse()` payload helper, not a plugin.

Community packages you will actually need (quality varies — read the source before trusting):

| Gap | Package | latest |
|---|---|---|
| rate limiting | `elysia-rate-limit` | 5.1.2 (2026-10-27) |
| security headers | `elysiajs-helmet` | 1.0.5 (2026-04-04) |
| logging | `logixlysia` 6.17.0 (2026-12-10), `elysia-logger` 0.5.2 (2025-11) | |
| compression | `elysia-compression-bun` 1.0.6, `elysia-compress`, `@labzzhq/compressor` | |
| body limit | `elysia-body-limit` | 1.1.0 |
| client IP | `elysia-ip` | 2.0.0 (2026-07-03) |
| CSRF | `simple-csrf` (`@simple-csrf/elysia`) | 0.1.0 |
| healthcheck | `elysia-healthcheck` | 1.0.0 |

Sources: https://elysiajs.com/plugins/overview.html , npm registry `dist-tags`/`time` per package.

---

## 3. OpenAPI plugin in depth

Package: `@elysia/openapi` 1.4.17 (`@elysiajs/openapi` identical). Docs:
https://elysiajs.com/plugins/openapi.html and https://elysiajs.com/patterns/openapi.html

**Minimal use**

```ts
import { Elysia, t } from 'elysia'
import { openapi } from '@elysia/openapi'

new Elysia()
  .use(openapi())                 // UI at GET /openapi, spec at GET /openapi/json
  .get('/', () => 'hello')
```

**Full config surface** (from the shipped `.d.ts`, `ElysiaOpenAPIConfig`):

| key | default | notes |
|---|---|---|
| `enabled` | `true` | `false` = plugin registers nothing. Use for env gating. |
| `path` | `/openapi` | UI endpoint |
| `specPath` | `/${path}/json` | raw spec endpoint |
| `provider` | `'scalar'` | `'scalar'` \| `'swagger-ui'` \| `null` (spec only, no UI). Note docs prose writes "SwaggerUI" but the accepted literal is `'swagger-ui'`. |
| `openapiVersion` | **`'3.1.2'`** | `3.0.x` also accepted — this matters for iOS tooling (§6) |
| `documentation` | `{}` | any OpenAPI document: `info`, `tags`, `servers`, `components.securitySchemes`, `paths` |
| `exclude.methods` | — | e.g. `['head']` |
| `exclude.paths` | `[]` | string / RegExp / array **[verified works]** |
| `exclude.tags` | — | |
| `exclude.staticFile` | `true` | |
| `mapJsonSchema` | — | `{ zod: z.toJSONSchema }` (or `valibot`, `arktype`, `effect`, `yup`, `joi`, `typemap`) |
| `references` | — | extra schemas, or `fromTypes()` (type-level generation) |
| `scalar` | — | Scalar config + `version`, `cdn`; `withDefaultFonts`, self-host: `cdn: '/public/scalar-standalone.min.js'` |
| `swagger` | — | SwaggerUIOptions + `theme`, `version` (default 4.18.2), `cdn`, `autoDarkMode` |
| `embedSpec` | `false` | inlines the spec into the HTML — discouraged |

**Schema derivation.** Every route's `body`/`query`/`params`/`headers`/`cookie`/`response` schema is
converted to JSON Schema automatically, from a single source of truth (TypeBox natively; Standard Schema
via `~standard` or a `mapJsonSchema` mapper). `detail: { summary, description, tags, deprecated, hide,
security }`, instance-level `detail`/`tags` on `new Elysia({ ... })`, `t.Object(..., { description })`,
`model()` reference models ($ref sharing), and `withHeader(schema, headers)` (annotation only — it does not
enforce headers) all feed the document.

**Zod v4 [verified]** — with `mapJsonSchema: { zod: z.toJSONSchema }` a `z.object` body becomes a proper
request body schema; one real wart: `z.coerce.number().int().min(1).default(1)` in `query` emitted
`{"name":"page","in":"query","required":true,"schema":{"default":1,"type":"integer",…}}` — **`required:
true` despite the default**, which a generated Swift/TS client will then demand. Prefer
`.optional().default()` and check the emitted spec per route.

**Response schemas.** `response: { 200: …, 400: … }` produces per-status `responses` with
`description: "Response for status 200"` + content **[verified]**. Declaring `response` also *enables
response validation* — a handler returning a shape that doesn't match gets **HTTP 422 `{"type":
"validation","on":"response",…}`**, not a 500 **[verified]**. That is a client-visible status no client
expects from a server-side bug; either match your response schemas exactly or drop them on risky routes.

**Auth for the docs endpoint: none built in.** There is no `basicAuth`/`protect` option (the entire config
surface is the table above). Options: `enabled: process.env.NODE_ENV !== 'production'`; or register the
plugin inside a scoped plugin/guard and check a header in `onRequest` for `path.startsWith('/openapi')`;
or put the docs host behind your reverse proxy. Don't ship `/openapi` publicly on `api.grounds.ph` without
one of these — it enumerates your whole surface.

**Excluding routes:** `detail: { hide: true }` per route (keeps it out of the document but the route still
works), or `exclude.paths` globally. **[verified]** Routes registered *before* `.use(openapi())` are still
documented — collection happens at start, so ordering is not a trap.

**Type-level generation (`fromTypes`)** — reads your exported `typeof app` and generates docs from return
types as well as schemas; runtime schemas win. Caveats from the docs: needs an explicit `projectRoot` in
monorepos, a correct `tsconfigPath`, a pre-generated `.d.ts` in production bundles, and explicit
interface-typed returns need `Prettify<T>` to inline. This is a convenience for TS-only consumers; for a
cross-language contract, runtime schemas are the honest source.

**Other known limitations:** `t.Nullable()` still emits a non-compliant `anyOf`+`nullable` under 3.0
(issue #1577, open); `t.Date()` in `anyOf` emits an invalid `{type: Date}` (issue #1400, open);
`t.File()` has no `contentEncoding`/`contentMediaType` in 3.1 (issue #1378, open) so upload endpoints show
as `application/json`-ish multipart without binary semantics; Better Auth's routes only appear if you
merge `auth.api.generateOpenAPISchema()` into `documentation.paths`/`components` manually (§5).

---

## 4. Core capabilities we will rely on

### Validation: TypeBox is native, Zod v4 works via Standard Schema

- Native builder is `t` (TypeBox 0.34.x in 1.4; **TypeBox 1.3** + package rename in 2.0). One schema
  gives runtime validation + coercion + TS type + OpenAPI.
- **Standard Schema is fully supported** (1.4+): Zod 4, Valibot, ArkType, Effect Schema, Yup, Joi. There is
  no `@elysiajs/zod` plugin and none is needed — you pass the Zod schema straight in **[verified]** with
  `zod@4.6.7`.
- Zod specifics **[verified]**: query values arrive as strings, so `z.coerce.number()` is mandatory (a bare
  `z.number()` → 422 `"expected number, received string"`); `.default()` works; error messages surface as
  `message: "Too small: expected string to have >=3 characters"`.
- Response validation and serialisation are driven by the same `response` schema (`t.Date` → ISO string,
  `t.Transform` encode step, `normalize: true` strips unknown keys by default).
- Per-field custom messages: `t.String({ error: 'x must be a number' })` or `error({ errors, type })`;
  `validationDetail('msg')` adds field/expected detail.
- Coercion helpers: `t.Numeric()`, `t.Integer()`, `t.BooleanString()`, `t.ObjectString()`,
  `t.Array` query parsing supports both `a=1&a=2` and nuqs `a=1,2`.

### derive / resolve / macros / guards

- **1.4 ordering:** `request → parse → transform → (derive) → validation → beforeHandle → (resolve) →
  handler → afterHandle → mapResponse → afterResponse`, with `error` intercepting anywhere.
  `derive` runs **before** validation (transform stack), `resolve` runs **after** validation
  (beforeHandle stack). Docs' own advice: *"You might want to use resolve instead of derive in most
  cases."* Both are per-request scoped and type-narrow the context.
- Local hooks (`beforeHandle` inside a route's hook object) cannot contain `resolve` — wrap in `.guard()`.
- **Macros** are the mechanism for a reusable `auth`/`role`/`rateLimit` route option:
  `.macro({ auth: { resolve({ headers, status }) {…} } })`, then `.get('/', h, { auth: true })`.
  Macros may carry their own `schema` (validated + inferred), extend other macros, dedupe via `seed`, and
  are recursion-capped at 16.
- **Guards**: `.guard({...}, app => …)` applies schema/hooks to a group; schema precedence is *latest
  wins*, local over global; `schema: 'standalone'` stacks instead of overriding (2.0 makes override the
  default). Guards are also the only place to put `resolve` for a group.
- Plugin dedup by `name`/`seed` means a plugin used twice doesn't double-register hooks.

### Errors and a consistent envelope

This is the part with the most friction, because **the defaults are not an envelope**:

1.4.32 observed defaults **[verified]**:

| case | status | content-type | body |
|---|---|---|---|
| validation failure (dev) | 422 | `application/json` | `{"type":"validation","on":"body","property":"/name","message":"Expected string","summary":"Expected property 'name' to be string but found: 1","expected":{"name":""},"found":{"name":1},"errors":[…]}` |
| validation failure (`NODE_ENV=production`) | 422 | `application/json` | `{"type":"validation","on":"body","found":{"name":1}}` (details stripped; `allowUnsafeValidationDetails: true` restores them) |
| unknown route | 404 | **`text/plain`** | `NOT_FOUND` |
| thrown `Error` | 500 | **`text/plain`** | `kaboom` — **also in production** |
| `status(418, {…})` | 418 | `application/json` | your object, untouched |
| file too large | 413 | — | empty body |
| invalid file magic bytes | 422 | json | `code: 'INVALID_FILE_TYPE'` via `onError` |

So: **you must register an explicit `onError`** or your iOS client will receive `text/plain` "NOT_FOUND"
and stack traces as error responses. `onError` gives `{ code, error, set, status }` where `code` is one of
`NOT_FOUND | PARSE | VALIDATION | INTERNAL_SERVER_ERROR | INVALID_COOKIE_SIGNATURE | INVALID_FILE_TYPE |
UNKNOWN | <number>`; custom classes register with `.error({ MyError })` (1.4) or `.error(MyError, fn)` (2.0)
and can carry `status`/`toResponse()`. Returning from `onError` short-circuits; `throw status(x)` is caught,
`return status(x)` is not (a documented footgun).

Elysia 2 fixes the default posture and gives you an envelope for free **[verified, rc.7]**:

```
422 application/problem+json {"type":"validation","code":"validation","title":"Validation Error","status":422,
    "detail":"must be string","on":"body","property":"/name","found":{…},"expected":{…},"errors":[…]}
500 application/problem+json {"type":"internal-server-error","code":"internal-server-error","status":500,
    "title":"Internal Server Error"}     # no message leak in production
404 application/problem+json {"type":"not-found","code":"not-found","title":"Not Found"}
418 problem(418,{detail:'teapot'}) → {"type":"about:blank","detail":"teapot","status":418,"title":"I'm a teapot"}
```

**Design decision for the spec:** RFC 9457 problem+json is the sane envelope (2.0 gives it natively; on 1.4
you produce it yourself in `onError`). Either way, define the envelope once and assert it in tests — do not
let Elysia's per-version defaults leak to clients.

### Status typing

`status(code, body)` returns a typed `ElysiaCustomStatusResponse`; combined with `response: { 200: A, 404: B }`
this narrows return types per status (this is what makes Eden infer `data`/`error` unions). Named statuses
work: `status('Not Found')`, `status("I'm a teapot")`.

### Uploads, body limits, multipart

- Global cap: `new Elysia({ serve: { maxRequestBodySize: n } })`, **default 128 MB**; exceeding it gives
  **413 with an empty body** **[verified]** — format it in `onError`. `serve.maxPayloadLength` bounds WS
  frames; `serve.idleTimeout` default 30 s.
- Per-route: `t.File({ maxSize: '5m', type: 'image/*' })`, `t.Files({...})` for arrays. `maxSize` breach →
  413 **[verified]**; magic-byte mismatch → 422/`INVALID_FILE_TYPE` **[verified]** — but **only when `type`
  is set**: `t.File()` with no `type` performs no content sniffing at all (a `.txt` named `a.jpg` passed
  **[verified]**). 1.4 bundles `file-type` for this; **2.0 removes it** and requires
  `setFileTypeDetector(fileTypeFromFile)` — a silent security downgrade if you migrate without it.
- `image/svg+xml` uploads are rejected as `"Expected kind 'File'"` **[verified]** — SVGs are parsed as text.
  Relevant if owner docs/photos may be SVG.
- Content-type selection: with `t.Object({...})` Elysia assumes JSON; a 1-level object containing `t.File`
  switches to `multipart/form-data`; `t.URLEncoded` → form; you can force `parse: 'json' | 'text' |
  'formdata' | 'urlencoded' | 'none'` or a custom `parser()`. `parse: 'none'` is required when a
  third-party handler (Better Auth, tRPC, oRPC) wants to read the body itself — the Web `Request` body is
  single-use.

### SSE / streaming

Built in, no plugin **[verified]**: return an `AsyncGenerator` and tag payloads with `sse()`; Elysia emits
`content-type: text/event-stream` and `data: …\n\n` framing. Works from `ReadableStream` too (1.4.28 added
pull-based backpressure, #1803). For long-lived streams, raise `serve.idleTimeout`. Note 2.0 changed
`streamResponse` to yield raw body chunks and fixed SSE double-wrapping (#1663).

### WebSockets

1.4: core `.ws('/path', { open, message, close }, handler)` over Bun's WS (uWS); the `@elysiajs/websocket`
package is dead. Node requires `@elysia/node/websocket`. 2.0: opt-in `import { websocket } from
'elysia/websocket'` and generator-based `yield` handlers. Not needed for GroundsPH v1 — the iOS app will
poll or use SSE.

### Background work / queues

**No queue or worker primitive.** Available: the `cron` plugin (in-process schedules), `defer()` (2.0 only:
run after the response is flushed, queued after `afterResponse`), `afterResponse` (1.4/2.0) for logging, and
Bun's own primitives (`Bun.spawn`, `Bun.Queue`-style libs). Anything durable (email fan-out, image
transcode, R2 re-processing) needs an external queue or a `cron`-driven sweeper table. Treat "background
jobs" as a design decision the spec must own, not something Elysia hands you.

### Graceful shutdown

Elysia registers **no signal handlers at all** (grep for `process.on` in `elysia@1.4.32` and
`2.0.0-rc.7` dist: zero hits **[verified]**). `app.stop(closeActiveConnections?)` is graceful by default
and awaits in-flight requests; `onStop(app => …)` runs after the server stops. You must wire:

```ts
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, async () => { await app.stop(); await pool.end(); process.exit(0) })
```

Open bug #2043 ("remove process beforeExit listener on stop") means long-lived test suites can hang.

### CORS + preflight

`@elysia/cors` implements the whole thing: it intercepts `OPTIONS` with `access-control-request-method`
and answers itself. Observed **[verified]** on 1.4.3: preflight → **204** with
`access-control-allow-origin: <echoed>`, `-allow-credentials: true`, `-allow-headers: content-type`,
`-allow-methods: POST`, `-max-age: 5`, `vary: Origin`. Defaults: `origin: true`, `methods: '*'`,
`allowedHeaders: '*'`, `exposeHeaders: '*'`, `credentials: true`, `maxAge: 5`, `preflight: true`.

**Footgun:** the defaults *reflect any origin* — `use(cors())` with `origin: 'https://evil.example'`
returned `access-control-allow-origin: https://evil.example` **[verified]**. For an API serving cookies to
`grounds.ph` + a native app, set an explicit allow-list (`origin: ['https://grounds.ph',
'https://www.grounds.ph']` plus a callback for mobile — native clients send no Origin and are unaffected),
`credentials: true`, and raise `maxAge` to something like 600 to cut preflight chatter.

---

## 5. Better Auth integration

- **There is no `@better-auth/elysia` package** (npm 404 as of today; `better-auth` itself is `1.7.30`,
  2026-12-07). Integration is the documented pattern, not a package.
- Mount the framework-agnostic handler: `.mount(auth.handler)` (root → `/api/auth`) or
  `.mount('/auth', auth.handler)`; Better Auth's own `basePath` cannot be `/` or empty, so pick
  `basePath: '/api'` + prefix, or mount at the root and keep `/api/auth`.
- Session resolution belongs in a **macro**, and `derive`/`resolve` differs by version:

```ts
// 1.4 (current stable)
const betterAuth = new Elysia({ name: 'better-auth' })
  .mount(auth.handler)
  .macro({
    auth: {
      async resolve({ status, request: { headers } }) {
        const session = await auth.api.getSession({ headers })
        if (!session) return status(401)
        return { user: session.user, session: session.session }
      }
    }
  })
app.use(betterAuth).get('/me', ({ user }) => user, { auth: true })
```

In 2.0 the same macro uses `derive` (`resolve` no longer exists) — one-line change plus the new route arg
order.

- Protect routes by the macro (`{ auth: true }`), or `.guard({ auth: true }, app => …)` for whole groups.
  Because it is a macro, it can also carry a `schema` (e.g. required headers) and it type-narrows `user`
  into the handler and into Eden.
- Two integration details that will bite:
  - **CORS with credentials** must be exact (`origin` allow-list, `credentials: true`) or cookies silently
    fail on the web frontend.
  - **Docs**: add Better Auth's `openAPI()` plugin to the auth instance, then merge
    `auth.api.generateOpenAPISchema()` (`paths` + `components`) into `openapi({ documentation: {…} })` —
    otherwise the whole auth surface is invisible in your contract.
  - Elysia's own docs warn the `openAPI()` plugin is required for `generateOpenAPISchema` to exist.
- Sessions are cookie-based (or bearer via the Better Auth bearer plugin) — for iOS, decide early whether
  you use an `Authorization: Bearer` token flow (recommended for native) or shared cookies.

Docs: https://elysiajs.com/integrations/better-auth.html and
https://www.better-auth.com/docs/integrations/elysia (identical content).

---

## 6. Client typing: Eden Treaty vs generated OpenAPI client

**Eden** (`@elysia/eden` 1.4.10): export `type App = typeof app`, then
`treaty<App>('https://api.grounds.ph')` gives a proxy where `api.cafes({ id }).get()` is fully typed,
including per-status `data`/`error` unions derived from `response`, and WebSocket/Eden Fetch variants.
Pros: zero codegen, perfect types, no drift, works with TanStack Query (including a documented
TanStack-Start pattern where the server calls the app in-process and the client calls over HTTP).
Cons: **TypeScript-only** — nothing else can consume it; it drags the *entire* app type into every file
that imports `App`, which is the single biggest contributor to editor slowness (see §8); it leaks server
internals to clients; it requires the consumer to be in the same monorepo/build; and it is coupled to the
Elysia version on both ends. Community sentiment in the main type-perf issue includes calls to deprecate
Treaty in favour of OpenAPI-generated clients.

**Generated OpenAPI client**: emit `/openapi/json` at build time, feed it to `openapi-typescript` (TS) or
**`swift-openapi-generator`** (iOS). Costs: a codegen step, and the contract is only as good as your
schemas (see §3's `required: true` and `t.File` gaps).

**What native iOS can actually consume:** OpenAPI, full stop. Apple's `swift-openapi-generator` README
states: *"Works with OpenAPI Specification versions 3.0 and 3.1 and has preliminary support for version
3.2."* **[verified]** — so Elysia's default **3.1.2** output is acceptable to the Swift toolchain (set
`openapiVersion: '3.0.3'` only if you hit a 3.1-specific generator bug). Eden, TypeBox and Standard Schema
are invisible to Swift.

**Recommendation:** make the OpenAPI document the *primary artefact* (it is the only thing that can serve
web, iOS, and future partners), and additionally derive Eden types for the TanStack Start app from the
same schemas. Emit the spec as a build output, commit it, and diff it in CI so an accidental breaking change
to the iOS contract fails the build.

---

## 7. Deployment

- **Entry point**: `bun src/index.ts` in dev (`bun --hot`), and either `bun build --compile …` (single
  binary; recommended — *"reduces memory usage by 2-3×"*, and the runtime host doesn't need Bun) or a
  bundled JS file. Docker reference in the docs uses `oven/bun` build stage → `gcr.io/distroless/base`.
- **PORT**: Elysia does not read `PORT`; use `.listen(process.env.PORT ?? 3000)`. Hostname defaults to
  `0.0.0.0`, which is what container platforms expect.
- **Health checks**: nothing built in. Add explicit routes (`/healthz` liveness that touches nothing,
  `/readyz` that pings Postgres with a 1 s timeout) — do not point the probe at `/openapi`, and exclude
  both from the spec with `detail: { hide: true }`.
- **Cluster**: Elysia is single-threaded. Bun sets `SO_REUSEPORT` by default (Linux only), so N processes
  can bind one port; the docs' pattern is `node:cluster` with `os.availableParallelism()`. Memory
  multiplies per worker (2.0 blog: ~45 MB/worker after load test for Elysia, ~74 MB Hono, ~192 MB
  Fastify), so size the container accordingly.
- **Reverse proxy / Cloudflare Tunnel**:
  - Bun has **no `trust proxy` setting** and does not rewrite headers. Behind `cloudflared`, every request
    arrives from `127.0.0.1`; `server.requestIP(request)` (Bun) returns the *socket* address, i.e. the
    tunnel. To get a real client IP you must read `cf-connecting-ip` (Cloudflare) or the last hop of
    `x-forwarded-for`, and **only** trust it when the peer is your tunnel/ingress — otherwise you have
    built a spoofable rate-limit key. Wrap this in one `derive` and never read the header elsewhere.
  - Scheme: Cloudflare terminates TLS, so the app sees `http`; `x-forwarded-proto: https` is the only
    signal. Anything that builds absolute URLs or sets `Secure` cookies must be configured explicitly
    (Better Auth: `baseURL: 'https://api.grounds.ph'`, `trustedOrigins`, and secure cookie settings) —
    do not infer the scheme from the request.
  - If you also front with nginx/Caddy, set `proxy_set_header Host`, `X-Forwarded-For`,
    `X-Forwarded-Proto`, and raise `proxy_read_timeout` for SSE (`proxy_buffering off` for
    `text/event-stream`).
- **TLS**: `serve.tls` (cert/key) is supported natively (BoringSSL) if you ever terminate in-process;
  normally you don't.
- **OpenTelemetry + `--compile`**: instrumented libs must be `--external`'d and present in `node_modules`
  at runtime, and `--minify` mangles function names, so use `--minify-whitespace --minify-syntax`.

Sources: https://elysiajs.com/patterns/deploy.html , https://elysiajs.com/patterns/configuration.html

---

## 8. Sharp edges people hit in production

1. **Live 1.4.32 regression: numeric path params return 500 under Bun's native router.** Any params schema
   that needs coercion (`t.Numeric()`, `t.Number()`, `t.Integer()`) + `systemRouter` (the default) →
   `500 Attempting to change configurable attribute of unconfigurable property.` **[reproduced locally on
   1.4.32 + Bun 1.4.0]**. `t.Object({ id: t.String() })` and no schema are fine. Issue
   [#2045](https://github.com/elysiajs/elysia/issues/2045) (open, fix PR #2046 unmerged); present in
   1.4.31+, not in 1.4.30. **Workaround: `new Elysia({ systemRouter: false })`** (verified fix) — costs the
   native static-route fast path. Not present in 2.0.0-rc.7 **[verified]**. This is exactly the kind of
   thing to encode in a smoke test.
2. **Editor/type-check latency at scale.** [#1031](https://github.com/elysiajs/elysia/issues/1031) (open
   since 2025-01, 100+ routes, 10–20 s autocomplete) — the maintainer's answer: use 1.3+ (claimed −51 %),
   keep modules separate, prefer one final app instance over deep `.use()` nesting, and split Eden into
   per-module treaties. Measured here: `tsc --noEmit --skipLibCheck` on a synthetic 400-route app with
   5-field schemas = **8.6 s on 1.4.32, 10.8 s on 2.0.0-rc.7** (plus a Treaty client: ~7–11 s). Tolerable
   in CI, painful in tsserver. Mitigations: `Exclude`d `.d.ts` pre-generation, per-module Eden clients,
   `skipLibCheck`, and avoid `as const`-heavy return types.
3. **Plugin/hook ordering is positional.** `onError`/`onBeforeHandle`/`.use()` only apply to routes
   registered *after* them (`onRequest` is the sole global). "My auth hook isn't running" is almost always
   this. Same for `.guard()` — it wraps only the callback's routes.
4. **Body can be parsed once.** Mounting Better Auth / tRPC / oRPC without `parse: 'none'` yields
   `Body is already used`.
5. **Default error responses are `text/plain` and (on 1.4) leak `Error.message` in production**
   **[verified]**. Always ship an `onError`.
6. **Response-schema violations are 422, not 500** **[verified]** — they look like client errors in
   dashboards and to retry logic.
7. **`t.File` without `type` does no content sniffing** **[verified]**; 2.0 removes `file-type` entirely
   unless you call `setFileTypeDetector`. Never trust `file.type` from the client.
8. **Default `cors()` reflects any Origin** **[verified]** — one missing `origin` option away from a
   CSRF-ish hole with `credentials: true`.
9. **`@elysia/*` peer ranges don't match 2.0 prereleases.** `peerDependencies: { elysia: '>= 1.4.0' }`
   rejects `2.0.0-rc.7` under npm's semver prerelease rules (`ERESOLVE`) **[verified]** — you need
   `--legacy-peer-deps`/`overrides`, and you must install the plugins' `@rc` tags, because
   `@elysia/openapi@1.4.17` **crashes at boot** on Elysia 2 (`"body" is not a schema`) **[verified]**.
   There is no single "just works" combination across the 1.x/2.x boundary yet.
10. **Docs are mid-migration and mixed.** `elysiajs.com` serves 1.4-style lifecycle/macro/error pages
    next to 2.0-style `@elysia/node` + `adapter: node()` pages. Check whether an example uses `onError`
    (1.x) or `error(` (2.x) before copying. The Elysia 2 blog post is the only authoritative breaking-change
    list; there is no working `/migrate` page (404).
11. **Security-hardening churn**: 28 GHSAs in 1.4.31 alone, and they landed *after* 1.4.30 declared
    security-only. Budget for forced patch upgrades; pin exact versions and read advisories.
12. **`t.Numeric()` style coercion is silently repeated** in query arrays, multipart bounds, and
    `normalize` — 1.4.29 changed multipart normalisation from `getAll` to `get` for speed, which changes
    behaviour for repeated form keys (arrays). If you accept multi-file uploads, test repeated fields.
13. **`app.stop()` and signal handling** — nothing wired for you (§4). Containers will SIGTERM and you
    will drop in-flight requests unless you handle it.
14. **1.4.32 was a re-tag**: `latest` had briefly pointed at `2.0.0-rc.4`. If you use caret ranges, ensure
    lockfiles are pinned; check `bun pm ls elysia` in CI.

---

## Appendix: what I would pin today

```jsonc
{
  "elysia": "1.4.32",
  "@elysia/openapi": "1.4.17",
  "@elysia/cors": "1.4.3",
  "@elysia/bearer": "1.4.4",   // only if you use bearer tokens
  "@elysia/jwt": "1.4.2",      // only if you mint your own tokens (Better Auth may cover it)
  "@elysia/cron": "1.4.2",     // scheduled jobs
  "@elysia/server-timing": "1.4.1",
  "@elysia/eden": "1.4.10",    // web frontend only; never imported by the API itself
  "zod": "4.x"                 // Standard Schema; no @elysiajs/zod needed
}
```

Plus, from the community side, audit-before-use: `elysia-rate-limit`, `elysiajs-helmet`, a logger. And on
day one: `new Elysia({ systemRouter: false })` until #2045 is fixed, explicit `onError` envelope, explicit
CORS allow-list, explicit SIGTERM handling, and `openapiVersion` chosen for the Swift generator.
