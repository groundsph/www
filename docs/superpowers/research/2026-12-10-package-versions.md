# GroundsPH — package version report for the new ElysiaJS API service

Researched: **2026-12-10 (UTC)** against the live npm registry (`registry.npmjs.org`), the npm
advisory bulk API, the GitHub releases API, and package docs. The repo has **no `node_modules`**,
so every version below came from the registry, the repo's `bun.lock` (resolved versions), or an
empirical install in `/tmp`. Nothing inside `/Users/adrianbonpin/Documents/Code/personal/groundsph`
was modified.

Verification artefacts (all under `/tmp/groundsph-research/`):

| file | what it is |
|---|---|
| `bunlock-resolved.json` | every resolved version from the repo's `bun.lock` (1049 packages) |
| `advisories.txt` | advisory list for those exact locked versions (bulk advisory API) |
| `compatA/`, `compatB/`, `compatC/`, `compatC2/`, `compatD/` | throw-away installs proving each compatibility claim |
| `audit/` | the repo's `package.json` turned into an npm lockfile, plus `npm audit` output |

---

## 1. Elysia

| package | latest stable | pre-releases | engines / peers |
|---|---|---|---|
| `elysia` | **1.4.32** (2026-11-11) | `next` = 2.0.0-beta.32, `rc` = **2.0.0-rc.7** (2026-12-04), `experimental` = 2.0.0-exp.64 | 1.4.x: **no `engines`**; peers `@types/bun >=1.2.0` (opt), `@sinclair/typebox >=0.34 <1`, `openapi-types >=12`, `file-type >=20`, `exact-mirror >=0.2.9 <1`, `typescript >=5.0.0` (opt) |
| 2.0.0-rc.7 | — | — | **`engines.node >=22.18`**, peers `typebox >=1.3.35` (note: package `typebox`, *not* `@sinclair/typebox`), `@types/bun >=1.3.0`, `typescript >=5.7.0`, `exact-mirror >=1.2.8`, `openapi-types >=12` |

Elysia runtime facts (answers to the specific questions):

- **Bun**: officially "optimized for Bun". No `engines` field, but 1.4.x depends on Bun-native
  features: native static responses require **Bun ≥1.2.14**, request-server hooks are typed for
  Bun 1.3.0, and 1.4.30's changelog says its tests are on **Bun 1.4**. Practically: **Bun ≥1.4**.
  Local dev box has Bun **1.4.0**; registry `bun` / `bun-types` / `@types/bun` are all **1.4.5**.
- **Node**: yes, via an adapter. Two package names exist:
  - **`@elysia/node` 1.4.7** (2026-11-29) — the *current* one; docs' Node page imports `@elysia/node`;
    peer `elysia >=1.4.22`; depends on `srvx ^0.11.5` (engines `node >=20.16.0`) + `crossws ^0.4.5`.
  - `@elysiajs/node` 1.4.5 (2026-02-17) — the older name of the same adapter.
  So: **Node ≥20.16** for 1.4.x; **Node ≥22.18** if you ever move to Elysia 2.
- **TypeScript**: peer `typescript >=5.0.0` for 1.4.x, `>=5.7.0` for 2.0.
- **Zod / Standard Schema**: **no separate zod plugin needed.** Elysia 1.4 validates through
  **Standard Schema v1** natively — `params/query/body/response` accept a Zod schema directly
  (`{ params: z.object({ id: z.coerce.number() }) }`), and Zod 4 implements Standard Schema, so
  `zod@4.6.7` drops straight in. Changelog confirms Standard-Schema-aware paths (`1.4.27`
  "conditional async on getSchemaValidator when schema is Standard Schema", `1.4.23` formdata
  support). The native/`t` type system is **TypeBox** (`@sinclair/typebox` for 1.4, `typebox` 1.x
  for 2.0) — that is what `@elysia/openapi` turns into OpenAPI.

### `@elysiajs/*` — every package that exists (probed individually)

| package | latest stable | notes |
|---|---|---|
| `@elysiajs/openapi` | 1.4.17 | OpenAPI/Scalar docs. Peers `elysia >=1.4.0`, `typescript >=5`, `@sinclair/typebox >=0.34 <1` |
| `@elysiajs/static` | 1.4.12 | static file serving |
| `@elysiajs/eden` | 1.4.9 | type-safe client. Peer `elysia >=1.4.19` |
| `@elysiajs/opentelemetry` | 1.4.11 | OTel plugin |
| `@elysiajs/node` | 1.4.5 | Node adapter (**superseded by `@elysia/node` 1.4.7**) |
| `@elysiajs/bearer` | 1.4.4 | bearer token helper |
| `@elysiajs/cors` | 1.4.3 | CORS |
| `@elysiajs/cron` | 1.4.2 | cron (peer `croner`, optional) |
| `@elysiajs/html` | 1.4.2 | JSX/html responses |
| `@elysiajs/jwt` | 1.4.2 | JWT. Peer `elysia >=1.4.27` |
| `@elysiajs/apollo` | 1.4.1 | GraphQL Apollo |
| `@elysiajs/graphql-yoga` | 1.4.1 | GraphQL Yoga |
| `@elysiajs/server-timing` | 1.4.1 | Server-Timing header |
| `@elysiajs/swagger` | 1.3.1 | **soft-deprecated**: docs/registry now ship `@elysia/openapi` (Scalar UI, OpenAPI 3.0/3.1). Last publish 2025-06-27. Not flagged `deprecated` in the registry, but new work should use `openapi`. |
| `@elysiajs/lucia-auth` | 1.2.0 | stale Lucia auth plugin (2025-02) — not relevant, we use Better Auth |
| `@elysiajs/trpc` | 1.1.0 | 2024-07, untouched |
| `@elysiajs/stream` | 1.1.0 | 2024-07, untouched |
| `@elysiajs/cookie` | 0.8.0 | **legacy** (2023-12): cookies are built into Elysia core |
| `@elysiajs/websocket` | 0.2.8 | **legacy** (2023-01): WS is built into Elysia core |
| `@elysiajs/fn` | 0.6.1 | **legacy** (2023-08) |

No `@elysiajs/*` package carries a registry `deprecated: true` flag today; the deprecation is
documentary (docs + newer scope). I probed a much larger candidate list
(`access-log, better-auth, bun, cache, compress, corona, csrf, drizzle, etag, graphql-apollo, ip,
jwt…, multipart, rate-limit, session, sql, trpc…`) — the ones not in the table above **do not exist**.

### `@elysia/*` — the NEW scope (this is what the docs now tell you to install)

The core plugins were re-published under a short `@elysia/*` scope, back-ported at 1.4.x and
forward-ported at 2.0.x. Where both exist, **`@elysia/*` is the newer artefact**.

| package | latest stable | 2.0 line (`rc` tag) |
|---|---|---|
| `@elysia/openapi` | 1.4.17 | 2.0.0-rc.2 |
| `@elysia/node` | 1.4.7 | 2.0.0-rc.2 |
| `@elysia/eden` | **1.4.10** (newer than `@elysiajs/eden` 1.4.9) | 2.0.0-rc.2 |
| `@elysia/opentelemetry` | 1.4.12 | 2.0.0-rc.0 |
| `@elysia/static` | 1.4.12 | 2.0.0-rc.0 |
| `@elysia/bearer` | 1.4.4 | 2.0.0-rc.0 |
| `@elysia/cors` | 1.4.3 | 2.0.0-rc.1 |
| `@elysia/cron` | 1.4.2 | 2.0.0-rc.0 |
| `@elysia/jwt` | 1.4.2 | 2.0.0-rc.0 |
| `@elysia/server-timing` | 1.4.1 | 2.0.0-rc.0 |
| `@elysia/html` | 1.4.1 | 2.0.0-beta.1 |
| `@elysia/apollo` | 1.4.1 | — |
| `@elysia/graphql-yoga` | 1.4.1 | — |
| `@elysia/compress` | **2.0.0-beta.2 only** (needs `elysia >=2.0.0-beta.8`) | 2.0.0-rc.1 |

**Gotcha proven empirically:** `elysia@2.0.0-rc.7` + `@elysia/openapi@1.4.17` is a hard peer
conflict (`ERESOLVE`): the plugin's peer is `elysia >= 1.4.0`, and npm's semver does **not** let a
`2.0.0-rc.x` prerelease satisfy a non-prerelease range. If you go Elysia 2, every plugin must come
from the `rc` tag (`@elysia/openapi@2.0.0-rc.2`, `@elysia/cors@2.0.0-rc.1`, …).

**Recommendation: stay on Elysia 1.4.32 + `@elysia/*` 1.4.x.** Elysia 2 is RC-only, changes the
`schema`/typebox story to `typebox@1.x`, and renames plugin peers.

---

## 2. Better Auth

| package | latest stable | pre-releases | engines / peers |
|---|---|---|---|
| `better-auth` | **1.7.30** (2026-12-07) | `beta` 1.8.0-beta.13, `rc` 1.7.0-rc.6, `release-1.6` 1.6.35, `release-1.4` 1.4.22, `canary` 1.0.0-canary.14 | no `engines`. Direct dep **`zod ^4.6.6`**. Optional peers: `pg ^8`, `drizzle-orm ^0.45.2 \|\| >=1.0.0-rc.1 <2.0.0`, `drizzle-kit >=0.31.4 \|\| >=1.0.0-beta.1`, `next ^14\|\|^15\|\|^16`, `react/react-dom ^18\|\|^19`, `vitest ^2–^5`, `mysql2`, `mongodb`, `prisma`, `svelte`, `vue`, `solid-js`, `@tanstack/*-start`, `@lynx-js/react` |
| `auth` (CLI) | 1.7.30 | same tags | **`engines.node >=22.12.0`** |

`better-auth` 1.7.30 depends on (all pinned, so they always move together):
`@better-auth/core@1.7.30`, `@better-auth/utils@0.5.2`, `@better-auth/telemetry@1.7.30`,
`@better-auth/drizzle-adapter@1.7.30`, `@better-auth/kysely-adapter`, `@better-auth/memory-adapter`,
`@better-auth/mongo-adapter`, `@better-auth/prisma-adapter`, `better-call@1.4.6`, `kysely ^0.28.17 || ^0.29`,
`jose ^6.2.3`, `nanostores ^1.3.0`, `@better-fetch/fetch 1.3.3`, `@noble/hashes|ciphers ^2.2.0`, `defu ^6.1.4`.

Exports still include `./adapters/drizzle`, `./node`, `./minimal`, `./plugins`, `./client/plugins`
(57 subpaths) — so the repo's existing `import { drizzleAdapter } from "better-auth/adapters/drizzle"`
keeps working, though the 1.7 docs now show `import { drizzleAdapter } from "@better-auth/drizzle-adapter"`.

**Drizzle adapter requirements** (`@better-auth/drizzle-adapter@1.7.30`):
- peer `drizzle-orm`: **`^0.45.2 || >=1.0.0-rc.1 <2.0.0`** → 0.45.2–0.45.4 ✔, 1.0.0-rc.x ✔,
  1.0.0 final ✔ (and *not* 0.45.0/0.45.1, and nothing ≥2.0.0).
- peer `@better-auth/core ^1.7.30`, `@better-auth/utils ^0.4.2 || ^0.5.0`.
- `drizzle-kit` peer on `better-auth`: `>=0.31.4 || >=1.0.0-beta.1`.
- Adapter needs each Drizzle `relation()` passed separately in the adapter `schema` object (join
  support since 1.4.0). `npx auth@latest generate` emits the matching schema + relations.

**Zod**: Better Auth 1.7 has **`zod` as a regular dependency at `^4.6.6`** — v4 only, no peer range
to satisfy, so the app's `zod@4.6.7` dedupes to one copy. `better-call@1.4.9` declares an *optional*
peer `zod ^4.0.0` (again v4-only). No Zod-3 path exists in 1.7. Standard Schema is not something
Better Auth consumes; validation at the Elysia edge is where Standard Schema matters (see §1).

### `@better-auth/*` — every package that exists (probed)

All plugins below are **1.7.30** and peer `better-auth ^1.7.30` + `@better-auth/core ^1.7.30` +
`better-call ~1.4.5` (+ `@better-auth/utils ^0.4.2 || ^0.5.0`, `@better-fetch/fetch 1.3.3` where listed):

| package | version | extra peers / notes |
|---|---|---|
| `@better-auth/passkey` | 1.7.30 | + `nanostores ^1.0.1`; bundles `@simplewebauthn/{browser,server}` (server 14.2.0 needs Node ≥22) |
| `@better-auth/drizzle-adapter` | 1.7.30 | peer `drizzle-orm` (see above) |
| `@better-auth/kysely-adapter` | 1.7.30 | default adapter for non-Drizzle setups |
| `@better-auth/prisma-adapter` | 1.7.30 | |
| `@better-auth/mongo-adapter` | 1.7.30 | |
| `@better-auth/memory-adapter` | 1.7.30 | tests |
| `@better-auth/sso` | 1.7.30 | SAML/OIDC SSO |
| `@better-auth/oauth-provider` | 1.7.30 | run your own OAuth/OIDC IdP |
| `@better-auth/cimd` | 1.7.30 | needs `@better-auth/oauth-provider` |
| `@better-auth/mcp` | 1.7.30 | MCP auth |
| `@better-auth/scim` | 1.7.30 | SCIM (1.7 changes schema — see upgrade guide) |
| `@better-auth/stripe` | 1.7.30 | peer `stripe ^18–^23` |
| `@better-auth/api-key` | 1.7.30 | |
| `@better-auth/i18n` | 1.7.30 | |
| `@better-auth/telemetry` | 1.7.30 | pulled in by `better-auth` |
| `@better-auth/expo` | 1.7.30 | peers `expo-*` (all optional) |
| `@better-auth/electron` | 1.7.30 | `engines.node >=22`, peers `electron`/`conf` (optional) |
| `@better-auth/core` | 1.7.30 | peers `jose ^6.1.0`, `kysely ^0.28.5 \|\| ^0.29.0`, `nanostores`, `better-call`, `@opentelemetry/api` (opt) |
| `@better-auth/utils` | **0.5.3** | separate version line (not 1.7.x) |
| `@better-auth/agent-auth` | **0.6.2** | community-ish version line; peers `better-auth >=1.4.0`, `@better-auth/core >=1.4.0` |
| `@better-auth/infra` | **0.4.35** | dashboard/analytics; peers `zod >=4.1.12`, `better-auth >=1.4.0`, optional `expo-*`/`react-native` |
| `@better-auth/redis-storage` | 1.7.30 | secondary storage in Redis |
| `@better-auth/test-utils` | 1.7.30 | adapter authoring |

**There is no `@better-auth/elysia` package.** The official Elysia integration is
`better-auth.com/docs/integrations/elysia` and is pure `.mount(auth.handler)` + a `macro`/`resolve`
that calls `auth.api.getSession({ headers })`. Same pattern Elysia's own docs show. So the second
service reuses the *same* `betterAuth()` instance shape, same drizzle adapter, same session table.

**1.4 → 1.7 is a big jump; the 1.7 upgrade guide matters.** Highlights that touch this repo
(email+password, social OAuth, passkey, admin/apiKey plugins, drizzle):
- OAuth client table rename `oauthApplication` → `oauthClient` + new token tables (only if you run
  your own IdP); SCIM needs full reprovisioning; device-authorization needs dedupe first.
- 1.7.0–1.7.2 briefly required `account.issuer`; **1.7.3 removed it** — 1.7.30 is fine, but if a DB
  was migrated by a 1.7.0–1.7.2 CLI you must drop `account_issuer_accountId_uidx` and the NOT NULL.
- Check duplicate `(providerId, accountId)` pairs before migrating
  (`SELECT "providerId","accountId",count(*) FROM account GROUP BY 1,2 HAVING count(*)>1;`).
- CLI requires **Node ≥22.12** (`bun x auth@latest generate|migrate|upgrade`).

---

## 3. Drizzle ORM / Kit

| package | latest stable | 1.x line | notes |
|---|---|---|---|
| `drizzle-orm` | **0.45.4** (2026-10-08) | `rc` = **1.0.0-rc.6** (2026-11-20); many `1.0.0-beta.*` dist-tags | 0.45.4 peers `pg >=8`, `@types/pg`, `postgres`, `@neondatabase/serverless`, `bun-types`, … all optional |
| `drizzle-kit` | **0.31.11** (2026-09-21) | `rc` = **1.0.0-rc.6** | deps `tsx`, `esbuild ^0.25.4`, `@drizzle-team/brocli`, `@esbuild-kit/esm-loader` (the esbuild `<=0.24.2` advisory path, dev-only) |

So **drizzle-orm has a 1.x line, but `latest` is still 0.45.4** — 1.0 is RC-only. What 1.x changes,
especially for `pg` + a Better Auth adapter:

- **Drivers stop configuring output decoding.** `node-postgres`, `neon-http`, `vercel-postgres`,
  `pglite`, `mysql2`, `netlify-db` no longer install per-query parser overrides, and
  `types.setTypeParser(...)` overrides are no longer applied globally by Drizzle constructors. Output
  decoding now lives in Drizzle's **codecs**, per column/query.
- **`db.execute(sql\`…\`)` (raw) now honours the driver's configuration**, and **cast codecs were
  removed** — selected columns are no longer wrapped in `::text`/`cast(... as char)`; `toSQL()` lost
  its `withCastCodecs` switch. This fixes `select distinct … order by` on pg but changes what raw
  queries return. Custom parsing (`pg`'s `types.setTypeParser`, `postgres`' `types`, `mysql2`'s
  `typeCast`) now needs an explicit codec via `refineCodecs(...)`.
- **Relational queries throw on `undefined` in `where`** (use `EmptyFilter` from
  `drizzle-orm/relations`), and empty relation filters are skipped.
- `node-postgres` specifically: fewer mover calls, per-query raw text types exported
  (`nodePgRawTextTypes`) for proxies; `PreparedQuery.mapResult`/`mapBatchResult` removed (rc.4);
  RQBv1 removals in sqlite paths.
- `drizzle-kit@1.0.0-rc` also reworks generate/migrate UX; the repo's `db:push` on the dev DB and
  `drizzle/migrations/*` on prod both need re-verification before trusting a Kit jump.

**Verdict for us:** 0.45.4 (or stay at locked 0.45.2) is the low-risk choice, and it is *exactly*
what `better-auth@1.7.30` peer-declares (`^0.45.2 || >=1.0.0-rc.1 <2.0.0`) — but only from 0.45.2 up.
`1.0.0-rc.6` also resolves cleanly (§6), it just drags the decoding/codec changes above into a
second service that shares tables with the Next app.

Also available for reusing the Drizzle schema at the HTTP edge:
`drizzle-zod@0.8.3` (peers `zod ^3.25.0 || ^4.0.0`, `drizzle-orm >=0.36.0`) → `createInsertSchema()` →
feed to Elysia as Standard Schema. `drizzle-typebox@0.3.3` (peers `drizzle-orm >=0.36.0`,
`@sinclair/typebox >=0.34.8`) if you prefer Elysia-native `t` schemas. Elysia's own drizzle page
recommends `drizzle-typebox`.

---

## 4. The rest of the stack

| package | repo pin (resolved) | latest stable | pre-release | note |
|---|---|---|---|---|
| `zod` | ^4.6.7 (**4.6.7**) | **4.6.7** | `canary` 4.5.0-canary…, `beta` 4.1.13-beta.0, `next` 3.25.x | Already latest; what BA 1.7 wants (`^4.6.6`). No advisories |
| `pg` | ^8.20.0 (**8.20.0**) | **8.23.1** | `beta` 8.14.2-alpha.1 | `engines.node >=16`; optional peer `pg-native` |
| `@types/pg` | ^8.20.0 (**8.20.0**) | **8.23.1** | — | track `pg` minor |
| `typescript` | ^5 (**5.9.3**) | **7.0.2** (2026-07-08) | `beta` 7.1.0-beta, `rc` 7.1.1-rc, `next` 7.2.0-dev… | TS 7 is the native compiler line — a major toolchain change (per-platform binaries as deps). Elysia needs `>=5.0.0` (1.4) / `>=5.7.0` (2.0). Stay on 5.9.x for now |
| `@types/node` | ^20 (**20.19.25**) | **26.6.12** (`ts5.9`, `ts7.0` tags) | — | 20.x is EOL-ish; 22.x/24.x is the sane move (`old-version` tag = 22.20.8) |
| Bun runtime | local **1.4.0** | **1.4.5** (2026-11-19) | canary 1.4.5-canary.20261210.1 | `bun`/`bun-types`/`@types/bun` all 1.4.5. Elysia 1.4 wants ≥1.4 in practice |
| `next` | **16.4.5** (exact) | **16.5.1** | `rc` 16.5.0-rc.6, `preview` 16.5.0-preview.0, `canary` 16.6.0-canary.11 | `engines.node >=20.9`. `eslint-config-next` must move with it (pinned 16.4.5) |
| `eslint` | ^9 (**9.39.1**) | **10.16.0** | — | major; `eslint-config-next@16.5.1` still targets 9 — don't bump blind |

---

## 5. Compatibility matrix

Question: *can latest Better Auth + latest Drizzle ORM + latest Elysia + Zod v4 be installed in one
project with no peer conflicts?*

**Yes — for the 1.4-Elysia / 0.45-Drizzle / 1.7-Better-Auth / Zod-4 combination.** Proven, not
assumed: `npm install --package-lock-only --strict-peer-deps` **and** `bun install --dry-run` both
succeed for:

```
elysia 1.4.32 · @elysia/openapi 1.4.17 · @elysia/cors 1.4.3 · @sinclair/typebox 0.34.52
better-auth 1.7.30 · @better-auth/passkey 1.7.30 · @better-auth/drizzle-adapter 1.7.30
drizzle-orm 0.45.4 · drizzle-kit 0.31.11 · drizzle-zod 0.8.3
zod 4.6.7 · pg 8.23.1 · @types/pg 8.23.1 · typescript 5.9.3
```
(`/tmp/groundsph-research/compatA`) — **no peer warnings, no ERESOLVE**.

Same set with `drizzle-orm 1.0.0-rc.6` + `drizzle-kit 1.0.0-rc.6` also resolves cleanly
(`compatB`): Better Auth 1.7's peer range `>=1.0.0-rc.1 <2.0.0` deliberately covers Drizzle 1.0.

### Conflicts / traps found (each with the version that fixes it)

| # | conflict | detail | resolution |
|---|---|---|---|
| 1 | **Elysia 2 RC + 1.4 plugins** | `elysia@2.0.0-rc.7` + `@elysia/openapi@1.4.17` → `ERESOLVE`: `peer elysia ">= 1.4.0"` is not satisfied by a `2.0.0-rc.x` prerelease (`compatC`) | stay on `elysia@1.4.32`, **or** move every plugin to the `rc` tag: `@elysia/openapi@2.0.0-rc.2`, `@elysia/cors@2.0.0-rc.1`, `@elysia/node@2.0.0-rc.2` (works: `compatC2`) |
| 2 | **Existing repo pins are already peer-inconsistent** | `@better-auth/passkey@1.4.9` peer-requires `better-auth@1.4.9` **exactly**, but `package.json` has `better-auth ^1.4.10` (locked 1.4.10) → npm `ERESOLVE`; Bun installs it anyway (`compatD`) | upgrade both to `1.7.30`, which peers on `^1.7.30`. Never mix `1.4.x` passkey with `1.4.y` better-auth |
| 3 | **drizzle-orm floor** | Better Auth 1.7 peers `drizzle-orm ^0.45.2`, so 0.45.0/0.45.1 are excluded | pin `>=0.45.2` (0.45.4 is latest stable) |
| 4 | **`exact-mirror` split** | Elysia 1.4 needs `exact-mirror >=0.2.9 <1` (resolves to the `legacy-0.2` tag, 0.2.9); Elysia 2 needs `>=1.2.8` (latest tag 1.2.8). Both are peers *and* deps of `elysia` | don't run both Elysia lines in one install tree |
| 5 | **TypeBox package identity** | Elysia 1.4 → `@sinclair/typebox 0.34.x`; Elysia 2 → `typebox 1.x` (different package). `drizzle-typebox@0.3.3` peers `@sinclair/typebox >=0.34.8` | on 1.4, install `@sinclair/typebox@0.34.52`; on 2.0, `typebox@1.4.9` and no `@sinclair/typebox` |
| 6 | **Zod is single-major** | Better Auth 1.7 *depends* on `zod ^4.6.6`, `better-call` peers `zod ^4.0.0`, `drizzle-zod` peers `^3.25 || ^4` | one Zod 4 copy (4.6.7) for the whole workspace; never let a 3.x hoist in |
| 7 | Node floor (only if non-Bun) | `srvx` (behind `@elysia/node`) needs Node ≥20.16; `.mount(auth.handler)` + Better Auth want modern Web APIs | Bun ≥1.4 (preferred) or Node ≥22 |

---

## 6. Security advisories for the versions currently pinned

Method: `bun.lock` → resolved version for all 1049 packages → npm advisory **bulk** endpoint
(`/-/npm/v1/security/advisories/bulk`), i.e. the same data `npm audit` uses, but for the *exact*
locked versions. Cross-checked with `npm audit --package-lock-only` on a lockfile built from the
repo's `package.json`. Full list: `/tmp/groundsph-research/advisories.txt`
(**106 advisories: 4 critical, 56 high, 35 moderate, 11 low** across the tree).

### Direct dependencies that are actually vulnerable

| package (locked) | severity | advisory | fixed in |
|---|---|---|---|
| **better-auth 1.4.10** | **critical** | GHSA-965c-763c-88jm — *OAuth state can be used as a Magic Link to sign in as another user* (`>=1.4.0-beta.18 <1.7.7`) | **1.7.7+** |
| better-auth 1.4.10 | **critical** | GHSA-pw9m-5jxm-xr6h — OAuth refresh-token replay, missing client auth (oidc-provider/mcp plugins) | <1.6.11 |
| better-auth 1.4.10 | high | GHSA-qq9h-g4jm-xgf3 — account takeover via pre-account hijacking on magic-link / email-OTP (`>=1.1.3 <1.6.22`) | 1.6.22 |
| better-auth 1.4.10 | high | GHSA-9h47-pqcx-hjr4 — insecure oidcProvider crypto defaults (alg=none, plain PKCE) | 1.6.11 |
| better-auth 1.4.10 | high | GHSA-86j7-9j95-vpqj — stored XSS via `javascript:` redirect_uri (oidc-provider/mcp) | 1.6.13 |
| better-auth 1.4.10 | high | GHSA-g38m-r43w-p2q7 — account takeover via OAuth auto-link to unverified pre-registered email | 1.6.11 |
| better-auth 1.4.10 | high | GHSA-fmh4-wcc4-5jm3 — unauthorized invitation acceptance (organization plugin) | 1.6.11 |
| better-auth 1.4.10 | high | GHSA-7w99-5wm4-3g79 — authorization-code grant concurrent redemption | 1.6.11 |
| better-auth 1.4.10 | high | GHSA-392p-2q2v-4372 — refresh-token family fork on concurrent redemption (`>=1.4.8-beta.7 <1.6.0`) | 1.6.0 |
| better-auth 1.4.10 | high | GHSA-p6v2-xcpg-h6xw — rate limiter bypass via IPv6 prefix rotation | 1.4.17 |
| better-auth 1.4.10 | high | GHSA-q84f-53jg-9ppm — device-login approval lacks client/permission display (`<1.7.0-rc.3`) | 1.7.0 |
| better-auth 1.4.10 | moderate | GHSA-wxw3-q3m9-c3jr — OAuth callback accepts mismatched `state` without PKCE | 1.6.2 |
| better-auth 1.4.10 | low | GHSA-2vg6-77g8-24mp — stale sessions persist after user deletion | 1.6.11 |
| **@tiptap/core 3.22.1** | high | GHSA-j95f-988m-3j2f — quadratic ReDoS in markdown attribute parsing (`>=3.7.0 <3.30.5`) | **3.30.5** (latest 3.35.2) |
| @tiptap/core 3.22.1 | moderate | GHSA-cp6q-959q-f8rh — `mergeAttributes()` `__proto__` → executable DOM attributes | 3.30.4 |
| prosemirror-view 1.41.8 (via `@tiptap/pm`) | high | GHSA-c8x8-7fp4-3x9w — XSS in paste handling | 1.42.3 |
| @simplewebauthn/server 13.2.2 (via `@better-auth/passkey`) | low | GHSA-6hxq-p678-4hr2 — attestation trust-anchor not fully enforced | 13.3.2 (now 14.2.0) |
| kysely 0.28.9 (via better-auth **and** drizzle-orm) | high ×3 | GHSA-pv5w-4p9q-p3v2 / GHSA-wmrf-hv6w-mr66 / GHSA-8cpq-38p9-67gx — JSON-path & MySQL SQL injection surfaces | 0.28.17 (latest 0.29.9; better-auth 1.7 allows `^0.28.17 \|\| ^0.29.0`) |
| defu 6.1.4 (via better-auth) | high | GHSA-737v-mqg7-c878 — prototype pollution via `__proto__` in defaults | 6.1.5 (latest 6.1.7) |
| fast-xml-parser 5.2.5 (via `@aws-sdk/xml-builder`) | **critical** + high ×2 + moderate ×3 + low ×2 | GHSA-m7jm-9gc2-mpf2 (entity encoding bypass), GHSA-8gc5-j5rx-235r, GHSA-jmr7-xgp7-cmfj, GHSA-37qj-frw5-hhjh, GHSA-jp2q-39xq-3w4g, GHSA-gh4j-gqv2-49f6, GHSA-7cfw-w2rf-f3jc, GHSA-fj3w-jwp8-x2g3, GHSA-474x-hrwr-fgx4 | ≥5.12.1 (latest 5.12.1); needs an `@aws-sdk/*` bump or an `overrides` entry |
| uuid 10.0.0 (via `svix` ← `resend`) | moderate | GHSA-w5hq-g745-h8pq — missing bounds check in v3/v5/v6 | 11.1.1 (latest 14.0.3) |
| markdown-it 14.1.1 (via tiptap-markdown) | high ×2 + moderate ×2 + low | GHSA-gfr2-rv44-r23c, GHSA-r7fv-28h4-cvq7, GHSA-6v5v-wf23-mmfq, GHSA-253c-mchw-3w2r, GHSA-vfgh-jcmw-g37q | 14.3.3 |
| linkify-it 5.0.0 (via markdown-it) | high ×2 | GHSA-22p9-wv53-3rq4, GHSA-v245-v573-v5vm | 5.0.2 (latest 6.1.0) |

Clean at the pinned versions (no advisory on the package itself): **`next@16.4.5`,
`react/react-dom 19.2.6`, `drizzle-orm 0.45.2`, `zod 4.6.7`, `pg 8.20.0`, `bcrypt 6.0.0`,
`resend 6.6.0`, `@aws-sdk/client-s3 3.958.0`, `motion`, `date-fns`, `lucide-react`, `recharts`.**
`drizzle-kit@0.31.10` has no advisory of its own but is reported by `npm audit` through
`@esbuild-kit/esm-loader → esbuild <=0.24.2` (GHSA-67mh-4wv8-2f99, moderate, dev-only — a
`dev server` advisory that never runs in production).

### Dev-only chains (not shipped, still worth knowing)

`eslint@9` chain: `minimatch 3.1.2` (4× high ReDoS), `brace-expansion 1.1.12` (5× high + 2×
moderate), `js-yaml 4.1.1` (3× high + 1× moderate), `ajv 6.12.6` (moderate), `flatted 3.3.3` (2×
high), `@humanfs/node 0.16.7` (moderate), `cross-spawn 7.0.6` (1 critical + 2 high) — all
devDependency-only, fix by `eslint@10` (config change) or `overrides`.

Build/test chains: `postcss 8.5.6` (+`nanoid`, `source-map-js`, `picomatch`) — build-time;
`undici 7.21.0` (10 high + 16 moderate + 9 low) — via **`jsdom@28`**, i.e. `bun test` only;
`@babel/core 7.28.5` (low), `browserslist 4.28.1` (2 high), `baseline-browser-mapping 2.9.19`
(moderate), `@tailwindcss/typography → postcss-selector-parser 6.0.10` (moderate).

### The proposed new-service stack is advisory-clean

Bulk-querying the recommendation (`elysia 1.4.32`, `@elysia/*`, `@sinclair/typebox 0.34.52`,
`better-auth 1.7.30`, `@better-auth/{passkey,drizzle-adapter} 1.7.30`, `drizzle-orm 0.45.4`,
`drizzle-kit 0.31.11`, `zod 4.6.7`, `pg 8.23.1`, `@types/pg 8.23.1`, `typescript 5.9.3`,
`drizzle-zod 0.8.3`, `drizzle-typebox 0.3.3`, `kysely 0.28.17`, `typebox 1.4.9`,
`exact-mirror 0.2.9/1.2.8`, `@types/bun 1.4.5`) returns **zero advisories** for every one of them.

**Highest-priority real fixes for the existing app:** `better-auth` 1.4.10 → **1.7.30** (one
critical account-takeover advisory is unpatched until 1.7.7 and the pinned 1.4.10 misses 11 more),
`@tiptap/*` 3.22 → **3.35.2** (+`@tiptap/pm` for prosemirror-view 1.42.3+), `@aws-sdk/*` 3.958 →
3.1188.0 (or an `overrides` pin of `fast-xml-parser >=5.12.1`).

---

## 7. Flags for a second service sharing this repo

**Now-verified repo facts:** single package (`grounds-website`), no `bun.workspaces`, no
`node_modules`, `bun.lock` at the root, `drizzle.config.ts` loads `.env.local` with `dotenv` and
reads `DATABASE_URL`, `lib/auth.ts` builds one `betterAuth()` with `drizzleAdapter(db, {provider:"pg"})`
+ `admin`/`apiKey`/`lastLoginMethod` plugins + `@better-auth/passkey`, bcrypt hashing, and
`generateId: false`.

### Next-only (must NOT be installed by the Elysia service)

`next`, `eslint-config-next`, `@next/*` transitives, `react`, `react-dom`, `@types/react(-dom)`,
`@tailwindcss/postcss`, `tailwindcss`, `@tailwindcss/typography`, `postcss`, `baseline-browser-mapping`,
`@tanstack/react-virtual`, `@tiptap/*` + `tiptap-markdown` + `lowlight`, `leaflet`,
`react-leaflet`, `react-leaflet-cluster`, `@types/leaflet`, `recharts`, `motion`, `qrcode.react`,
`react-dropzone`, `react-easy-crop`, `canvas-confetti`/`@types/canvas-confetti`,
`browser-image-compression`, `web-haptics`, `react-markdown`/`remark-gfm`, `clsx`/`tailwind-merge`
(UI only), `fuse.js` (client search), `@chenglou/pretext`, `@react-email/*`, `jsdom`,
`@testing-library/react`.

Note: `next.config.ts` has **no `serverExternalPackages`**, so `pg`/`bcrypt` are currently bundled into
the Next server — a second service gives you a clean non-bundled consumer of the same packages.

### Genuinely shared backend packages (candidates to hoist)

`drizzle-orm` (95 files), `zod` (14), `better-auth` + `@better-auth/passkey` (3),
`resend` (3), `@aws-sdk/{client-s3,s3-request-presigner}` (1), `pg`, `@types/pg`, `bcrypt`/`@types/bcrypt`,
`drizzle-kit`, `tldts`, `date-fns`, `dotenv`, `typescript`, `@types/node`, `tsx`, plus the
`db/schema/*` + `lib/auth.ts` sources themselves.

### Duplication traps (the reason to make this a Bun workspace, not two folders)

1. **Two `betterAuth()` instances** over one `user`/`session` table: fine *if* they share the same
   `secret`, `baseURL`/`basePath`, cookie name/prefix, plugins and `generateId` settings — otherwise
   sessions minted by Next won't validate in Elysia (and `generateId: false` means IDs come from the
   DB, so both must keep that).
2. **Two `drizzleAdapter` schemas** to keep in sync — with joins enabled the adapter needs each
   Drizzle `relation()` passed explicitly, so a drift silently breaks `session`/`account` lookups.
3. **Two `pg` Pool instances** (and two copies of `drizzle-orm`, `better-auth`, `zod` if versions
   drift). `zod` duplication is the classic silent failure: two Zod 4 copies → `instanceof
   ZodError`/schema-identity checks fail in shared helpers. Bun's hoisting plus a single root
   `zod` version avoids it.
4. **`bun.lock`/`node_modules` for two apps**: without `workspaces`, the second package gets its own
   lockfile and its own copy of everything, doubling disk and guaranteeing version skew over time.
   Preferred shape: root `workspaces: ["apps/*", "packages/*"]` with `packages/db` (schema +
   drizzle.config) and `packages/auth` (the `betterAuth()` factory) consumed by both.
5. **`drizzle-kit` migrations must stay in ONE place.** Two `drizzle/` folders pointing at the same
   Postgres will produce conflicting migration histories; the new service must not generate
   migrations against the shared DB (and per the repo's AGENTS.md, never against prod).
6. **`overrides` (`@types/react`, `@types/react-dom`)** live in the current root `package.json`;
   moving to workspaces means they must move to the workspace root, or the Next app's type
   resolution changes.
7. Tooling skew to decide deliberately rather than by accident: **`typescript`** (repo `^5`/5.9.3 vs
   latest 7.0.2 — pin 5.9.x in both), **`@types/node`** (repo `^20`/20.19.25 vs latest 26.6.12 — pick
   one for both apps), **`eslint`** (9 vs 10).

---

## 8. Recommended pins for the new service (advisory-clean, peer-verified)

```jsonc
{
  "elysia": "1.4.32",
  "@elysia/openapi": "1.4.17",      // NOT @elysiajs/swagger; NOT @elysiajs/openapi
  "@elysia/cors": "1.4.3",
  "@elysia/node": "1.4.7",          // only if it must run on Node instead of Bun
  "@sinclair/typebox": "0.34.52",   // peer of elysia 1.4 + @elysia/openapi
  "better-auth": "1.7.30",
  "@better-auth/passkey": "1.7.30",
  "@better-auth/drizzle-adapter": "1.7.30",
  "drizzle-orm": "0.45.4",          // ≥0.45.2 required by better-auth 1.7
  "drizzle-kit": "0.31.11",         // dev only; one migration history for the repo
  "drizzle-zod": "0.8.3",           // optional: Drizzle schema -> Zod -> Elysia Standard Schema
  "zod": "4.6.7",
  "pg": "8.23.1",
  "@types/pg": "8.23.1",
  "typescript": "5.9.3",
  "bun": "1.4.5"                    // runtime; local box is 1.4.0
}
```

Do **not** put `elysia@2.0.0-rc.*` in the same install as `@elysia/*@1.4.*`; if Elysia 2 is chosen,
take the whole plugin set from the `rc` tag and swap `@sinclair/typebox` → `typebox@1.4.9`.
