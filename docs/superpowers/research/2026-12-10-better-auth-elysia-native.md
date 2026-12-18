# Better Auth 1.7.30 — Elysia API + native iOS research

Compiled 2026-12-10. Sources are the official docs (v1.7 line), GitHub releases, and the published
package tarballs (which I unpacked and read, because several documented behaviours differ from the
shipped code).

Versions used throughout:
- `better-auth` **1.7.30** (npm `latest`, published 2026-12-07)
- `1.8.0-beta.13` (npm `beta`, same day), `rc` = `1.7.0-rc.6`
- `@better-auth/passkey` 1.7.30, `@better-auth/api-key` 1.7.30, `@better-auth/expo` 1.7.30,
  `@better-auth/oauth-provider` 1.7.30 (the JWT plugin ships inside core as `better-auth/plugins/jwt`)
- `elysia` 1.4.32, `@elysiajs/cors` 1.4.3
- Repo currently declares `better-auth@^1.4.10`, `@better-auth/passkey@^1.4.9` (deps not installed locally)

---

## 1. Current version and breaking changes vs the repo's `lib/auth.ts`

Latest stable is **1.7.30**. Release cadence is very high (≈30 patch releases since Sept 2026).
Docs index for the 1.7 line: <https://better-auth.com/docs/llms.txt>

### Hard breakers for this repo

**A. `apiKey` no longer exists in `better-auth/plugins`.**
`lib/auth.ts` does `import { admin, apiKey, lastLoginMethod } from "better-auth/plugins"`.
I unpacked the tarballs: `apiKey` is exported from `dist/plugins/index.mjs` in **1.4.22**, and is gone
from **1.5.0** onward. It now lives in `@better-auth/api-key`
(`import { apiKey } from "@better-auth/api-key"`). Anything ≥1.5.0 fails at import time.
`passkey` was moved out of core even earlier (repo already uses `@better-auth/passkey` correctly).
Source: <https://better-auth.com/docs/plugins/api-key>

**B. The `apikey` table schema changed.** 1.7 requires `configId` (string, required, default
`"default"`) and `referenceId` (string, required). `userId` is no longer part of the plugin schema —
`referenceId` replaces it. `db/schema/auth.ts` has `userId` and neither of the new columns, so the
Drizzle adapter will fail schema validation for the api-key plugin. Migration SQL from the docs:

```sql
ALTER TABLE apikey ADD COLUMN config_id VARCHAR(255) NOT NULL DEFAULT 'default';
ALTER TABLE apikey ADD COLUMN reference_id VARCHAR(255);
UPDATE apikey SET reference_id = user_id WHERE reference_id IS NULL;
ALTER TABLE apikey ALTER COLUMN reference_id SET NOT NULL;
CREATE INDEX idx_apikey_reference_id ON apikey(reference_id);
CREATE INDEX idx_apikey_config_id ON apikey(config_id);
-- keep user_id around or drop it after verifying
```
Source: <https://better-auth.com/docs/plugins/api-key/reference#migration-from-previous-versions>

**C. `session.freshAge` now counts from `createdAt`** (breaking in 1.6.0). The repo does not set
`freshAge`, so the default **86400 s (1 day)** applies and is measured from session creation, not from
the last refresh. Relevant to `/list-sessions` and to step-up checks.
Source: <https://github.com/better-auth/better-auth/releases/tag/v1.6.0>

**D. 1.7.0–1.7.2 added a required `account.issuer` column and a unique index; 1.7.3 removed it.**
Never pin to 1.7.0/1.7.1/1.7.2. Confirmed in the upgrade guide ("The `account` schema is unchanged
from 1.6").
<https://better-auth.com/docs/guides/1-7-upgrade-guide>

**E. Renames / relocations:** `getIp` export → `getIP`; `experimental: { joins: true }` →
`advanced: { database: { joins: true } }`. Neither is used in `lib/auth.ts`.

### What is *not* broken in `lib/auth.ts`
`drizzleAdapter` + explicit `schema` map, `advanced.database.generateId: false`, custom
`emailAndPassword.password.hash/verify` (bcrypt cost 10), `databaseHooks.user.create.before`,
`admin({ adminUserIds })`, `lastLoginMethod()`, `session.cookieCache`, `account.accountLinking`,
`user.additionalFields`, `rateLimit`, `trustedOrigins`, Google/Discord providers — all still valid
in 1.7. The core `user` / `session` / `account` / `verification` column sets are unchanged.
Peer deps for 1.7.30 include `next ^14||^15||^16` and `@tanstack/react-start ^1.0.0`, so both the
current Next app and a TanStack Start app are supported first-class.

---

## 2. The official Elysia integration

**There is no `@better-auth/elysia` package.** I enumerated the whole `@better-auth/*` namespace on
npm (33 packages: `api-key`, `ciba`, `cimd`, `dash`, `electron`, `expo`, `i18n`, `infra`, `kysely-adapter`,
`mcp`, `memory-adapter`, `mongo-adapter`, `oauth-provider`, `passkey`, `prisma-adapter`,
`redis-storage`, `scim`, `sso`, `stripe`, `telemetry`, `test-utils`, `utils`, …) — no Elysia adapter,
and `elysia` is not a peer dependency of `better-auth`.

The "integration" is one line plus a hand-written macro:
<https://better-auth.com/docs/integrations/elysia>

```ts
import { Elysia } from "elysia"
import { cors } from "@elysiajs/cors"
import { auth } from "./auth"

const betterAuth = new Elysia({ name: "better-auth" })
  .mount("/api/auth", auth.handler)      // Elysia ≥1.4 supports .mount(prefix, handler)
  .macro({
    auth: {
      async resolve({ status, request: { headers } }) {
        const session = await auth.api.getSession({ headers })
        if (!session) return status(401)
        return { user: session.user, session: session.session }
      },
    },
  })

const app = new Elysia()
  .use(cors({ origin: ["https://grounds.ph"], credentials: true,
              methods: ["GET","POST","PUT","DELETE","OPTIONS"],
              allowedHeaders: ["Content-Type","Authorization","x-api-key"],
              exposedHeaders: ["set-auth-token","set-auth-jwt"] }))
  .use(betterAuth)
  .get("/user", ({ user }) => user, { auth: true })
  .listen(3000)
```

What it does: `auth.handler` is a WinterTC `(Request) => Response` function, so cookies flow natively
as `Set-Cookie` on the `Response`. Mounting at `/api/auth` matches the default `basePath` — do not
double-prefix (`basePath` is stripped internally from the URL pathname).

What it does **not** do:
- **No CORS.** `auth.handler` sets no CORS headers. You must use `@elysiajs/cors` and list
  `set-auth-token` in `exposedHeaders` or the iOS/web client cannot read the bearer token. (The bearer
  plugin does append `set-auth-token` to `Access-Control-Expose-Headers` itself, but only on responses
  where it actually set a session cookie — cross-origin clients still need `credentials`/origin CORS.)
- **No route protection.** Every Elysia route must opt in via the `macro` above (or call
  `auth.api.getSession({ headers })`). Nothing is authenticated by default.
- **No OpenAPI spec.** `better-auth/plugins/open-api` generates one for the auth endpoints only.
- **No typing.** The macro's `user`/`session` are untyped unless you annotate.

Elysia's own mount contract: <https://elysiajs.com/patterns/mount>

---

## 3. Native / mobile auth

### The Expo plugin
`@better-auth/expo` (server: `expo()` plugin; client: `@better-auth/expo/client`). Two jobs: it allows
the app's custom scheme in `trustedOrigins`, and the client stores cookies in `expo-secure-store` and
replays them manually. Docs: <https://better-auth.com/docs/integrations/expo> (written for Expo SDK 55).

Key facts, all of which transfer conceptually to a Swift client:
- `trustedOrigins: ["groundsph://", "exp://**", "exp://192.168.*.*:*/**"]` (dev wildcards only in dev).
- The native path is **cookie-based**: `await authClient.getCookie()` → `Cookie: <value>` header on
  manual fetches. In 1.7 the SecureStore access became async (`getCookie()` returns a Promise).
- Native `signIn.social` does **not** navigate; you handle it. `callbackURL` is rewritten to a deep
  link (`myapp://dashboard`).
- Preferred social flow on native is **ID-token sign-in**, which never touches redirects:
  `authClient.signIn.social({ provider: "google", idToken: { token, nonce } })` — supported for
  `google`, `apple`, `facebook` only.

### Generic native guidance (what actually applies to Swift)
Better Auth has **no Swift SDK and no documented Swift pattern**; every "native" doc is React Native /
Expo / Lynx. The pieces you compose yourself are:

| Mechanism | What it is | Lives | Rotation | Revocation |
|---|---|---|---|---|
| **bearer plugin** | the *session token* placed in `Authorization: Bearer <token>` | `better-auth/plugins` → `bearer()` | **none** — same token for the session's whole life | delete the `session` row (`/sign-out`, `/revoke-session`) |
| **JWT plugin** | JWKS-verifiable JWT for *other services* | `better-auth/plugins/jwt` | none; short `expirationTime` | not by revocation — it is a bearer credential until expiry |
| **apiKey plugin** | long-lived, per-key rate limits/scopes | `@better-auth/api-key` | none (static; `refillInterval` only refills a usage counter) | disable/delete the row |
| **OAuth provider plugin** | real OAuth 2.1 + OIDC for the iOS app as a client | `@better-auth/oauth-provider` | **yes** — rotating refresh tokens | revocation endpoint (RFC 7009) |
| **one-time token plugin** | single-use session token, for cross-domain/handoff | `better-auth/plugins/one-time-token` | single use | consumed on use |
| **device authorization** | RFC 8628 for TV/limited-input | `better-auth/plugins/device-authorization` | n/a | n/a |

How bearer actually works (I read `dist/plugins/bearer/index.mjs`): a `before` hook matches any request
with an `authorization` header, requires the `Bearer ` scheme, HMAC-verifies the token with
`BETTER_AUTH_SECRET`, and **injects it as the `session_token` cookie** before the router runs. With
`requireSignature: false` (the default) a plain un-signed session token is accepted. An `after` hook
copies the fresh session cookie value into the `set-auth-token` response header and adds
`set-auth-token` to `Access-Control-Expose-Headers`.
<https://better-auth.com/docs/plugins/bearer>

Consequences for Swift: `POST /api/auth/sign-in/email` → read `set-auth-token` from the response
headers → store in Keychain → send `Authorization: Bearer <token>` on every call. Server side,
`auth.api.getSession({ headers })` just works. The token lifetime is `session.expiresIn` (7 days here),
slid forward by `updateAge` (1 day) while the app keeps calling. **There is no refresh token and no
rotation** — a leaked token is live until the session expires or is revoked, so treat 7 days as your
worst case and shorten `expiresIn` for the native client (see §7 for how — it's global).

**Recommended pattern for a Swift/iOS client, in preference order:**
1. **`@better-auth/oauth-provider`** — register the iOS app as a native *public* client
   (`token_endpoint_auth_method: "none"`, `application_type: "native"`, redirect
   `groundsph://callback`), PKCE S256 mandatory, rotating refresh tokens with `offline_access`.
   This is the only option with real rotation, real revocation, and scoped access tokens.
   <https://better-auth.com/docs/plugins/oauth-provider>
2. **bearer + session token** — simplest, works today, no rotation.
3. **apiKey** — appropriate only for a *service/machine* credential or an explicitly low-privilege
   token, not for a user's primary app login (§4 explains why: 10 req/day default).

**Device management** (all core endpoints, from `dist/api/routes`):
`GET /list-sessions` (**requires a fresh session** — `freshSessionMiddleware`, default freshAge 1 day),
`POST /revoke-session` (by token), `POST /revoke-other-sessions`, `POST /revoke-sessions` (all),
`POST /update-session`. Sessions store `ipAddress` + `userAgent`, so you get a device list for free.

---

## 4. The `apiKey` plugin in detail

Package: **`@better-auth/api-key`** (not `better-auth/plugins`). Docs:
<https://better-auth.com/docs/plugins/api-key>, `.../advanced`, `.../reference`.

### How a key is verified
Two ways, and **`/api-key/verify` is not an HTTP route**. I grepped the 1.7.30 tarball: the only
`createAuthEndpoint` paths are `/api-key/create`, `/api-key/delete`, `/api-key/get`, `/api-key/list`,
`/api-key/update`. `verifyApiKey` is declared with `createAuthEndpoint.serverOnly(...)`, so it is
reachable only as **`auth.api.verifyApiKey({ body: { key, permissions?, configId? } })`** from server
code. (The docs sentence "verifying an API key via the `/api-key/verify` endpoint" does not match the
shipped code.)

```ts
const result = await auth.api.verifyApiKey({
  body: { key: "grounds_...", permissions: { cafes: ["read"] } },
})
if (!result.valid) → 401
```

Or, for a full session: enable `enableSessionForAPIKeys: true`, then
`auth.api.getSession({ headers: new Headers({ "x-api-key": key }) })`. Default header is `x-api-key`
(configurable via `apiKeyHeaders` / `customAPIKeyGetter`). Caveats straight from the docs:
- Mocked API-key sessions cannot list sessions, unlink accounts, invite org members, or CRUD API keys;
  they *can* update the user but never set a session cookie.
- **Double-increment trap:** calling `verifyApiKey()` *and* `getSession()` with the same key in one
  request increments the rate-limit counter twice. Pick one.

### Default rate limit — confirmed at 10 requests per 24 h, no refill
From `dist/index.mjs` in `@better-auth/api-key@1.7.30`:

```js
rateLimit: {
  enabled: config?.rateLimit?.enabled === undefined ? true : config?.rateLimit?.enabled,
  timeWindow: config?.rateLimit?.timeWindow ?? 864e5,   // 86,400,000 ms = 1 day
  maxRequests: config?.rateLimit?.maxRequests ?? 10,
}
```
and on create:
```js
rateLimitMax: rateLimitMax ?? opts.rateLimit.maxRequests ?? null,
rateLimitTimeWindow: rateLimitTimeWindow ?? opts.rateLimit.timeWindow ?? null,
```
So **a freshly created key with no overrides gets `rateLimitMax = 10`, `rateLimitTimeWindow =
86_400_000`** → 10 requests per day. The repo's DB column defaults (`rateLimitMax 10`,
`rateLimitTimeWindow 86400000`) happen to match the plugin defaults, so they are not the source of the
limit — the plugin writes those values explicitly on insert. Refill: `refillInterval` /
`refillAmount` are `null` by default, i.e. **no refill**; `remaining` is `null` by default = no usage
cap. Note the two limits are independent: `remaining` disables the key when it hits 0;
`rateLimitMax` just 429s until the window passes.

The sliding-window algorithm (`evaluateRateLimit`, verbatim behaviour):
`rateLimitEnabled === false` → skip; `rateLimitTimeWindow === null || rateLimitMax === null` → skip;
`lastRequest === null` → start (count = 1); `now - lastRequest > timeWindow` → reset (count = 1);
`requestCount >= rateLimitMax` → **deny** with `RATE_LIMIT_EXCEEDED` and `tryAgainIn` ms;
otherwise increment. So exactly 10 requests pass, the 11th is refused.

### Scopes / permissions
Permissions are `{ [resource: string]: string[] }` stored as JSON on `apikey.permissions`. All
required permissions must be present for `verifyApiKey` to return `valid: true`. Defaults can be set
plugin-wide with `permissions.defaultPermissions` (object or function of `referenceId`), and are
frozen into the key at creation. There is no scope *enforcement* on Better Auth's own endpoints —
you check permissions in your own Elysia routes.

### Can a key act as a full user session?
Only with `enableSessionForAPIKeys: true`, user-owned keys only, and with the deliberate holes listed
above. The docs warn against it: "a leaked api key can be used to impersonate a user." For
api.grounds.ph, do **not** enable it; verify the key and resolve the user yourself.

### Interop detail worth knowing
`defaultKeyHasher = base64url(SHA-256(key))` with no padding (`dist/index.mjs:2351`). It is
deterministic and secretless, so *any* service (including a non-Better-Auth worker) can validate a key
by hashing it and looking up `apikey.key`. `disableKeyHashing: true` stores plaintext instead.

---

## 5. Passkeys on iOS

Docs: <https://better-auth.com/docs/plugins/passkey> · package `@better-auth/passkey@1.7.30`.
Endpoints (from the tarball): `/passkey/generate-register-options`, `/passkey/verify-registration`,
`/passkey/generate-authenticate-options`, `/passkey/verify-authentication`,
`/passkey/list-user-passkeys`, `/passkey/update-passkey`, `/passkey/delete-passkey`.

### The single hard constraint for native: the challenge lives in a cookie
`verify-registration` and `verify-authentication` both do:

```js
const webAuthnCookie = ctx.context.createAuthCookie(options.advanced.webAuthnChallengeCookie)
const verificationToken = await ctx.getSignedCookie(webAuthnCookie.name, ctx.context.secret)
if (!verificationToken) throw CHALLENGE_NOT_FOUND
const data = await ctx.context.internalAdapter.consumeVerificationValue(verificationToken)
```

The challenge is consumed from the signed `better-auth-passkey` cookie, **not** from the request body.
There is no body/stateless alternative in 1.7.30 or 1.8.0-beta.13. A Swift client must therefore:
1. `POST /passkey/generate-authenticate-options` (or register-options) and capture `Set-Cookie`.
2. Run `ASAuthorizationPlatformPublicKeyCredentialProvider` with the returned options.
3. `POST /passkey/verify-*` **echoing that cookie** in `Cookie:`.

This is exactly why the Expo client ships a `cookiePrefix` option and why the docs tell you to include
a custom `webAuthnChallengeCookie` prefix in it. Same applies to Swift.

### RP ID / origin
- `rpID`: defaults to the hostname of `baseURL` (`localhost` if unset). For GroundsPH that must be
  **`grounds.ph`** (or `api.grounds.ph`) and it must be identical to the web app's RP ID if passkeys
  should be shared between web and app. A passkey is bound to its RP ID forever.
- `origin`: the expected `clientDataJSON.origin`. Default = the `baseURL` origin *plus* any origin
  listed **exactly** in `trustedOrigins` (`dist/index.mjs:37-44`). Wildcards explicitly do not count.
  iOS reports `https://<associated domain>` as the origin, so:
  - `origins` served by `apple-app-site-association` must be in `trustedOrigins` verbatim.
  - If api.grounds.ph is the `baseURL` but the app's associated domain is `grounds.ph`, set
    `passkey({ origin: ["https://grounds.ph", "https://api.grounds.ph"] })` or list both in
    `trustedOrigins`.
  - Anything else and you get `ORIGIN_NOT_CONFIGURED` (500) or a verification failure.
- `expectedRPID` is **documented but not wired** in 1.7.30: both verify calls pass
  `expectedRPID: getRpID(options, baseURL)` where `getRpID` reads `options.rpID || new URL(baseURL).hostname`.
  Do not rely on it.
- `clientExtensionResults`: returned only when the client asks with `returnWebAuthnResponse: true`
  (`result.webauthn.clientExtensionResults`). iOS supports `largeBlob` and `prf`; pass them via
  `extensions` in the options request.

### Server + app config
- `apple-app-site-association` must be served from the **RP ID host** at
  `https://<rpid>/.well-known/apple-app-site-association` (content-type `application/json`), listing
  `webcredentials: { apps: ["TEAMID.com.groundsph.app"] }` and `applinks`.
- Xcode: associated domain `webcredentials:grounds.ph`. `ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: "grounds.ph")`.
- WebAuthn options must arrive as `PublicKeyCredentialCreationOptionsJSON` /
  `RequestOptionsJSON` (base64url, unpadded). Swift's `ASUI` doesn't take JSON, so you decode the
  challenge/`user.id`/`credentialID`s from base64url yourself — a small but real sorting step.
- `authenticatorSelection`: default `residentKey: "preferred"`, `userVerification: "preferred"`.
  For iOS Face ID, set `userVerification: "required"` (globally, or per ceremony via
  `registration.userVerification` / `authentication.userVerification`).
- Legacy note: with the default `attestation: "none"`, Apple returns an all-zero AAGUID, so
  `getAuthenticatorName()` yields nothing — pass a `name` when registering.

### Documented-but-unreleased: `passkey.stepUp`
The docs describe `passkey.stepUp()`, `POST /passkey/step-up`, `auth.api.verifyPasskeyStepUp`, and a
`stepUp: { enabled, authorizeFirstPasskey, afterVerification }` option.
**None of it exists in `@better-auth/passkey` 1.7.30 or 1.8.0-beta.13** — I grepped both tarballs for
`stepUp`, `verifyPasskeyStepUp`, `STEP_UP_NOT_ENABLED`, `authorizeFirstPasskey`, `first-passkey`:
zero hits, and the endpoint list contains no `passkey/step-up`. Treat this as docs-ahead-of-code.
Passkey-based action confirmation has to be hand-rolled today (§8).

---

## 6. OAuth from a native iOS app

### Redirect URI constraints
`redirectURI` is a **per-provider static config** (`socialProviders.google.redirectURI`), defaulting to
`/api/auth/callback/<provider>`. It is not chosen per request. Consequence: one deployed auth service
has **one** Google callback. Google allows multiple authorised redirect URIs on the OAuth client, but
Better Auth sends only the one you configured.

### The flow that actually works from Swift (no redirect at all)
Use the native SDK, get an ID token, hand it to Better Auth:

```swift
// GoogleSignIn → idToken ; ASAuthorization Apple → identityToken
POST /api/auth/sign-in/social
{ "provider": "google", "idToken": { "token": "<jwt>", "nonce": "<optional>" } }
```
Docs: "If ID token is provided no redirection will happen, and the user will be signed in directly."

Because each platform's native SDK issues tokens under its own OAuth client ID, the server must
accept **multiple audiences**:

```ts
google: {
  clientId: [process.env.GOOGLE_WEB_CLIENT_ID!, process.env.GOOGLE_IOS_CLIENT_ID!], // + android
  clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
},
```
`clientId: string[]` (or `audience: string[]`) makes Better Auth accept ID tokens whose `aud` matches
any entry; entry 0 drives the code flow. All IDs must be in the same provider project.
<https://better-auth.com/docs/concepts/oauth#clientid> · <https://better-auth.com/docs/authentication/google#cross-platform-sign-in-web-ios-android>

For Apple the audience on native is the **bundle ID**, not the Services ID, so:
`appBundleIdentifier: "com.groundsph.app"`, or preferably `clientId: ["com.groundsph.app.si", "com.groundsph.app"]`.
Also `trustedOrigins: ["https://appleid.apple.com"]`. Apple emits `email` only on first authorisation.
<https://better-auth.com/docs/authentication/apple>

### If you insist on the browser redirect flow
Native schemes are only trusted if listed: `trustedOrigins: ["groundsph://"]` (the Expo plugin adds
this automatically; a Swift client has nothing to add it, so do it by hand). Then:
`ASWebAuthenticationSession` → `https://api.grounds.ph/api/auth/sign-in/social?provider=google&callbackURL=groundsph://auth` → callback sets the session cookie on the response → you must scrape
`Set-Cookie` from the final redirect, or better, bounce through the one-time-token plugin to exchange
the cookie session for a token. This is fragile; PKCE is handled server-side by Better Auth (state +
PKCE cookies are set on the redirect), which means the *cookie jar* of the auth session must survive
the whole round trip — doable with `ASWebAuthenticationSession`'s shared cookie store, but no docs
cover it.

**Universal links vs custom scheme:** Better Auth does no Universal Link handling. `grounds.ph`
Universal Links would need `applinks` in the AASA and a `callbackURL` on `https://grounds.ph/...`; a
custom scheme (`groundsph://`) plus `trustedOrigins` is the documented, simpler path — and it is safe
only because PKCE/state protect the code.

If you ever make api.grounds.ph a real OAuth provider, RFC 8252 native redirects are supported
explicitly: `application_type: "native"` permits `http://127.0.0.1:PORT/callback` (any port) and
`myapp://host/callback` (host + path required), rejects fragments and reserved schemes, and PKCE S256
is required for public clients. <https://better-auth.com/docs/plugins/oauth-provider/clients#redirect-uri-forms>

### App Store rule 4.8 — current wording
<https://developer.apple.com/app-store/review/guidelines/> (4.8 Login Services): apps using a third-party
or social login service (Google, Facebook, …) to establish the primary account **must also offer an
equivalent option** that (a) limits collection to name + email, (b) lets users keep their email private,
(c) doesn't collect in-app interactions for ads without consent. The "own account system" exemption
applies only if the app *exclusively* uses it — GroundsPH offers Google + Discord, so it does not
qualify. **Sign in with Apple is the standard way to satisfy this.** (Older guideline text explicitly
mandated "Sign in with Apple"; the current text is provider-agnostic about which service you add, but
Apple ID is the one that trivially meets all three conditions. Discord does not.)

Better Auth **has an Apple provider** (`socialProviders.apple`) with ID-token support, `audience` /
`clientId[]` / `appBundleIdentifier`, ES256 client-secret JWT generation via `jose`, and the
`profile.sub`-as-stable-identifier note. It does not support `localhost`/non-HTTPS callbacks.

---

## 7. Multi-client session sharing (Next.js + TanStack Start + iOS, one instance)

**Yes** — one `betterAuth({...})` instance can serve all three. Nothing is coupled to a framework;
`auth.handler` is a plain fetch function and `auth.api.*` is a plain async API. `better-auth@1.7.30`
even lists `next`, `@tanstack/react-start`, `@tanstack/solid-start`, `svelte`, `solid-js` as peers.

### One instance vs two
Two services can share the DB *and* the cookie jar only if all of these match exactly:
`BETTER_AUTH_SECRET` (HMAC/signing for cookies, bearer, encrypted fields), `advanced.cookiePrefix`,
`advanced.useSecureCookies` (or the derived `__Secure-` prefix — see below), `basePath`, and the
plugin list. If the secret differs, cookies and bearer tokens from one service are rejected by the
other. If the cookie *name* differs, the browser holds two sessions.

Cookie names are `${securePrefix}${cookiePrefix}.${name}`; `securePrefix` is `__Secure-` whenever
`baseURL` is https or `NODE_ENV=production` (`dist/cookies/index.mjs:20-40`). So production is
`__Secure-better-auth.session_token`, and moving a service from http→https silently renames the cookie
and logs everyone out. Depth of that file also confirms the other defaults:
`sameSite: "lax"`, `path: "/"`, `httpOnly: true`.

### Same-site vs cross-site: grounds.ph ↔ api.grounds.ph is **same-site**
`SameSite` is evaluated against the registrable domain (eTLD+1), which is `grounds.ph` for both. So
`SameSite=Lax` cookies **are** sent from `https://grounds.ph` to `https://api.grounds.ph` — you do
*not* need `SameSite=None`, you only need (a) `advanced.crossSubDomainCookies.domain = "grounds.ph"` so
the cookie is scoped to both hosts, and (b) CORS with `credentials: true` and an explicit origin.

```ts
advanced: {
  crossSubDomainCookies: { enabled: true, domain: "grounds.ph" },
  defaultCookieAttributes: { sameSite: "lax" }, // default; leave alone for Lax
},
trustedOrigins: ["https://grounds.ph", "https://www.grounds.ph", "https://app.grounds.ph", "groundsph://"],
```
The docs use `domain: "example.com"` (the Safari section) while the cross-subdomain example uses
`app.example.com`; either works — `.grounds.ph`-equivalent behaviour comes from the leading-dot-free
root domain. Note `crossSubDomainCookies` with a static string `baseURL` **requires** `domain` to be
set or it throws (`BetterAuthError: baseURL is required when crossSubdomainCookies are enabled` — the
check is on an empty domain).

**Do not use a cross-registrable-domain setup** for the web app: Safari ITP blocks third-party
cookies, so `frontend on app.domainB.com + auth on domainA.com` breaks in Safari. Fixes: reverse-proxy
the API under the frontend's own origin, or keep everything under one parent domain.
<https://better-auth.com/docs/concepts/cookies#safari-itp-and-cross-domain-setups>

### CSRF: cookie clients get protection, bearer clients are exempt by construction
From `dist` + docs (<https://better-auth.com/docs/reference/security#csrf-protection>), Better Auth
runs: (1) a "no simple requests" rule — state-changing operations require a non-simple header or
`application/json`; (2) **Origin validation** against `trustedOrigins` whenever the `Origin` header is
present; (3) `Sec-Fetch-*` Fetch-Metadata checks for first-login CSRF; and it states explicitly:

> "Only when the request carries neither Fetch Metadata headers nor an `Origin`/`Referer` header
> (typical of non-browser clients) does Better Auth fall back to permissive behavior, so
> server-to-server and native clients are not rejected."

So a Swift client sending no `Origin` passes; if you *do* send an `Origin`/`Referer` from a native
client it must be in `trustedOrigins`. Two important footnotes from the docs:
- These checks run only for requests that reach `auth.handler`. **Direct `auth.api.*` calls skip
  them**, along with `callbackURL`/`redirectTo` validation — so any custom Elysia route that mutates
  state must do its own `context.isTrustedOrigin(origin)` check.
- `disableCSRFCheck` and `disableOriginCheck` exist; `disableOriginCheck: true` also disables CSRF.

### Same DB, three clients — session semantics
A session row is a session row. Logging in from iOS (`/sign-in/email` with a bearer token) and from the
web creates **two** sessions for the same user; `/list-sessions` shows both, `/revoke-other-sessions`
kills the others. `session.cookieCache` (15 min here) only affects cookie-bearing clients — an iOS
client using the bearer token always reads the real session from the DB, so revocation is immediate for
iOS and delayed up to 15 min for the web (documented explicitly:
<https://better-auth.com/docs/concepts/session-management#cookie-cache>).

---

## 8. Step-up / re-authentication, vs the repo's hand-rolled confirmation layer

Repo today (`lib/action-confirmation.ts`, `app/api/actions/action-confirmation.ts`): an allowlist of
11 sensitive actions (`cafe:delete`, `user:ban`, `system:maintenance-mode`, …), a
`UserConfirmationStatus` probe (`hasPasskeySetup` via a `count(*)` on `passkey`, `hasTOTPSetup` via
`session.user.twoFactorEnabled` — which is currently always false, the 2FA plugin is not installed),
and `presentActionConfirmation` re-verifying password / TOTP / passkey before the mutation.

### What Better Auth gives you natively
| Need | Native? | Detail |
|---|---|---|
| "session created recently" gate | **Yes** | `session.freshAge`, default 86400 s from `createdAt`; `freshSessionMiddleware` → `403 SESSION_NOT_FRESH` (`BASE_ERROR_CODES`), used by `/list-sessions` and `/unlink-account`; `update-user` does the same check inline when no password is supplied |
| "prove the password" | **Yes, undocumented** | `POST /verify-password` exists in core 1.7.30 (`dist/api/routes/password.mjs:173`), `body: { password }`, `use: [sensitiveSessionMiddleware]`, returns `{ status: true }`, `BAD_REQUEST INVALID_PASSWORD` on failure. Exported from `better-auth/api`; not in the docs or the docs index. Call it as `auth.api.verifyPassword({ body: { password }, headers })` |
| "prove a TOTP code" | **Partially** | `POST /two-factor/verify-totp` with an **existing** session: `verifyTwoFactor` sets `isSignIn = !session.session`, so with a session it verifies the code and returns `{ token, user }` (the *same* session token) instead of creating one. It leaves **no** reusable "confirmed" flag — you must treat the 200 as proof inside that request. Requires `twoFactor()` plugin, which the repo does not have |
| "confirm with a passkey" | **No** | `passkey.stepUp` / `verifyPasskeyStepUp` are documented but absent from 1.7.30 and 1.8.0-beta.13 (§5) |
| "second factor on sign-in" | **Yes** | `twoFactor()` plugin: `twoFactorRedirect` + `twoFactorMethods` on sign-in, `/two-factor/verify-totp`, `/two-factor/verify-backup-code`, `trustDevice` cookie (default `trustDeviceMaxAge` 2592e3 s = 30 days), TOTP/backup-code single-use enforcement, `accountLockout` (`maxFailedAttempts` 10, `durationSeconds` 900) |
| "step-up for a specific named action" | **No** | nothing in Better Auth knows about `cafe:delete` |

### What has to be hand-rolled
Everything action-aware: the action allowlist, the "which factors does this user have" probe, the
confirmation UI, and — critically — **the verification of the assertion on the server**. Recommended
shape for api.grounds.ph, reusing as much as possible:

- **Password factor**: `auth.api.verifyPassword({ body: { password }, headers })` — deletes the repo's
  bespoke bcrypt comparison against `account.password`.
- **TOTP factor**: install `twoFactor()`; call `auth.api.verifyTOTP({ body: { code }, headers })` with
  the live session. It returns the same session token, so nothing to persist.
- **Passkey factor**: hand-rolled until `stepUp` ships. `POST /passkey/generate-authenticate-options`
  (scoped to the user) → Swift `ASAuthorization` → `POST /passkey/verify-authentication` **with the
  challenge cookie** → treat the 200 as proof. Note this is functionally the same as a sign-in
  ceremony; you are relying on it being bound to the current session and not minting a new one.
- **A confirmation token** (the repo's real value-add) is entirely yours: `{ userId, action, method,
  issuedAt, expiresAt }`, single-use, ≤5 min, persisted (a row, or Redis via secondary storage) and
  consumed atomically. Better Auth has no equivalent — its only built-in confirmation artefact is the
  passkey step-up record, which doesn't exist yet.
- Two footguns from the docs that also apply to a hand-rolled layer: the route "must receive the
  session cookie and the passkey challenge cookie" (see §5), and "a confirmation does not make the
  session count as fresh, so endpoints that check session age still apply `session.freshAge`".

---

## 9. Rate limiting, and behaviour behind a proxy

<https://better-auth.com/docs/concepts/rate-limit>

- **Disabled in development by default**; the repo sets `enabled: true, window: 60, max: 100`.
- **Storage**: `memory` (default), `"database"` (creates a `rateLimit` table — must be in the Drizzle
  schema and migrated; the CLI can't do it for Drizzle, use `npx auth generate` then your own
  migrations), `"secondary-storage"` (needs `secondaryStorage`), or `customStorage.consume(key, rule)`.
  In 1.7 custom rate-limit storage **must** be a single atomic `consume(key, rule)` returning
  `{ allowed, retryAfter }`; the old `get`/`set` shape is rejected. Memory storage is per-process, so
  with two Elysia replicas + the Next app you get 3 independent budgets — use `"database"` or Redis.
- **Per-path rules**: `customRules: { "/sign-in/email": { window: 10, max: 3 }, "/two-factor/*": fn,
  "/get-session": false }`. Built-ins: `/sign-in/email` = 3 / 10 s; `/two-factor/*` = 3 / 10 s.
  Plugins add their own (api-key: see §4; passkey/passkey step-up have their own).
- **Error**: HTTP 429 with an `X-Retry-After` header (seconds).
- **IP detection**: default header is `X-Forwarded-For`, which a client can spoof. Configure per
  topology:
  - proxy sets its own header → `advanced.ipAddress.ipAddressHeaders: ["cf-connecting-ip"]` (list only
    that header; the proxy must overwrite it)
  - proxies append to XFF → `advanced.ipAddress.trustedProxies: ["10.0.0.0/24", "192.0.2.10"]`
  - direct connections → `ipAddressHeaders: []` (all clients share one counter) or set your own header
    in server code and list it
  - no address found → one shared counter per path + a warning; dev/test uses 127.0.0.1
  - `advanced.ipAddress.disableIpTracking: true` disables the limiter for *all* HTTP requests and stops
    recording IPs on sessions
  - IPv6 is normalised; `ipv6Subnet` options exist for subnet-level limiting.
- **Behind a proxy generally**: if you switch to a **dynamic** `baseURL` (`{ allowedHosts: [...] }`),
  1.7 ignores forwarded headers unless `advanced.trustedProxyHeaders: true` — and only
  `x-forwarded-host` is consulted. With a static string `baseURL`, nginx/Cloudflare-style host
  rewriting needs no change. `baseURL` is treated as the server identity; canonicalise scheme+host at
  the route boundary if a TLS-terminating proxy rewrites them.

---

## 10. Sharing the existing schema with a new service — pitfalls

1. **`apiKey` table is out of date** (§1B). Blocks a 1.7 upgrade outright.
2. **Drizzle's schema check compares your Drizzle definitions, not the live database.** "Drizzle and
   Prisma are checked against your schema definitions, so the check cannot tell whether migrations were
   applied" (<https://better-auth.com/docs/concepts/database#schema-validation>). Two services with two
   copies of `db/schema/auth.ts` therefore drift *silently*. Export one shared schema module and import
   it from both, or the Elysia service will happily write columns Next.js doesn't know about.
   `advanced.database.validateSchema: false` disables the check; the option's documented default is
   "true outside production".
3. **`advanced.database.generateId: false`** (repo setting). `generateIdFunc` returns `false` for
   every model, so Better Auth omits `id` on insert and relies on the DB default
   (`uuid().defaultRandom()`), and reads the row back. Safe with `drizzleAdapter` + `.returning()`.
   Consequences to keep in mind: every auth table **must** have a DB-side default, and any bulk insert
   path, `verification` pre-reservation, or secondary-storage session id must cope with an id that
   isn't known until after the write. If you ever add a secondary-storage session backend, prefer
   `generateId: "uuid"` instead.
4. **`BETTER_AUTH_SECRET` must be byte-identical** across services — cookie signing, bearer HMAC,
   `twoFactor` secret encryption (`secretConfig`), and encrypted session-cache JWEs all derive from it.
   Versioned secrets (`secrets`) exist for rotation and keep old data readable.
5. **`session.cookieCache` invalidation is per-client and delayed.** With `maxAge: 15 * 60` a session
   revoked by the Elysia service can still be accepted by the Next.js app for up to 15 minutes, and
   vice versa. Documented: "revoked sessions may remain active on other devices until the cookie cache
   expires." Options: shorten `maxAge`, disable it, or pass `disableCookieCache: true` on endpoints that
   must be authoritative. Strategy choice matters: `compact` (base64url + HMAC), `jwt` (HS256, or
   asymmetric + JWKS with `sessionCookieCache` on the JWT plugin), `jwe` (encrypted) — all validated
   with the same secret, so both services must use the **same strategy**.
6. **Custom user fields must be declared identically.** `userMetadata`, `appMetadata`, `invitedAt`,
   `lastSignInAt` are all `input: false`, so client-sent values are ignored — good — but they only
   appear in `session.user` if declared in *both* configs. `role`/`banned`/`banReason`/`banExpires`
   come from `admin()`; if the Elysia app forgets `admin()`, admin checks silently fail there.
7. **`databaseHooks.user.create.before` (the `@grounds.ph` signup block) only runs in the service that
   declares it.** Any second `betterAuth()` instance that can create users must replicate the hook, or
   move the rule into a DB constraint.
8. **Cookie-name/config parity** (§7): differing `cookiePrefix`, `useSecureCookies`, or `basePath`
   yields two parallel sessions. `localhost` cannot share a `.grounds.ph` cookie, so local dev needs
   its own instance config.
9. **Rate-limit table**: only `storage: "database"` shares the counter across services; you'd add the
   `rateLimit` model to the Drizzle schema (`id`, `key`, `count`, `lastRequest`, plus indexes).
10. **`account` uniqueness**: before any upgrade run
    `SELECT "providerId","accountId",count(*) FROM account GROUP BY 1,2 HAVING count(*) > 1;` —
    Better Auth rejects lookups matching more than one row.
11. Never pin `better-auth` to 1.7.0–1.7.2 (required `issuer` column, §1D). Upgrade `better-auth` and
    every `@better-auth/*` package **together**, then `npx auth@latest generate` (Drizzle) and apply it
    with `bun db:generate` / `bun db:migrate`.

---

## Quick verdict for the spec

- Elysia: no adapter package; `.mount("/api/auth", auth.handler)` + a `macro`, plus `@elysiajs/cors`.
  Budget for writing your own auth guard, OpenAPI surface, and DTOs.
- iOS: `bearer()` + `set-auth-token` is the fastest path today, with no rotation. `@better-auth/oauth-provider`
  is the correct long-term answer (native public client, PKCE S256, rotating refresh tokens, revocation).
  Passkeys work only if the Swift client persists the `better-auth-passkey` challenge cookie; the
  documented `passkey.stepUp`/`verifyPasskeyStepUp` do not exist yet in any published package.
- Google/Apple: use native ID-token sign-in with `clientId: string[]`; no redirect handling needed.
  Plan on Sign in with Apple for App Store 4.8.
- Sharing one DB: one shared Drizzle schema module, one secret, identical plugin list; `apiKey` table
  migration is a prerequisite; cookie cache delays cross-service revocation by its `maxAge`.
- Step-up: Better Auth gives you `freshAge`, `sensitiveSessionMiddleware`, an undocumented
  `/verify-password`, and TOTP-as-a-session-holder check. The action-scoped confirmation token and the
  action allowlist stay hand-rolled.
