# 06: System claim action delegates to the deployed API

**What to build:** The System's `claimSupporterStatus` server action stops touching the supporter
ledger and becomes a thin client of the deployed API. It requires a signed-in session, forwards
the browser's session cookie and `{ email }` to `POST {API_BASE_URL}/v1/me/supporter/claim`, with
the base resolved the same way the account-deletion action already resolves it (explicit
`API_BASE_URL` or `NEXT_PUBLIC_API_URL`, production default `https://api.grounds.ph`, local
default `http://localhost:3001`), and maps the API response and errors onto the existing
`ClaimResult` shape (`success`, `alreadySupporter`, `badgeAwarded`, `isLifetime`, `error`). No
supporter expiry arithmetic, payment lookup/linking, user update or badge award remains in the
System. The claim page component keeps working with its unchanged result type.

**Type:** feature

**Blocked by:** None (can start immediately)

**Group:** A

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Claim flows,
Constraints: System delegation), `GLOSSARY.md` (**Supporter**, **GroundsPH Supporter badge**).
Existing repo precedent for base resolution and cookie forwarding: the System account-deletion
action (`deleteOwnAccount` in `app/api/actions/account.ts`). The live API claim route already
accepts `email`.

**Seams:** System claim action `claimSupporterStatus` — catches cookie forwarding, request shape
and API base resolution, and mapping of API outcomes/errors (success, already supporter,
lifetime, forbidden, not found, unauthenticated, API unreachable) onto `ClaimResult`; misses the
API's ownership and payment rules (those live in the API claim routes).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/136
**Tracker state:** done
**Status:** done

- [x] [test] A signed-in call forwards the session cookie and `{ email }` to
  `POST <base>/v1/me/supporter/claim` at the resolved base (each of: explicit `API_BASE_URL`,
  `NEXT_PUBLIC_API_URL`, production default, local default).
- [x] [test] A successful API response maps to a successful `ClaimResult` carrying
  `alreadySupporter`, `badgeAwarded` and `isLifetime`.
- [x] [test] API failures map to `success: false` with a readable message: forbidden /
  validation / not-found responses surface the API's message, an unauthenticated response names
  sign-in, and an unreachable API reports a service-unavailable message.
- [x] [test] No signed-in session returns failure without calling the API.
- [x] [test] The action no longer reads or writes supporter payments, the user table or
  user badges, and no longer imports the Ko-fi expiry module (asserted by the action's tests).
- [x] [test] The existing small-actions claim test is re-derived to assert API delegation instead
  of database writes; the report states the old expectation and why the new one follows from the
  spec.
- [x] [test] The claim page component compiles against the unchanged `ClaimResult` type.
