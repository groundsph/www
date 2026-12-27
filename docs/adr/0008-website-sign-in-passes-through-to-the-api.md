# 0008: Website sign-in passes through to the API

**Status:** Accepted
**Date:** 2026-12-27

## Context

The website and the API each ran Better Auth from the shared `lib/auth-config.ts`. Sign-in is moving
to the API, but provider callbacks, passkeys, cookies and issued sessions are all tied to
`https://grounds.ph`, and the browser already calls the website's `/api/auth/*`.

## Decision

The website keeps `/api/auth/*` and its handler forwards each request to the API's `/v1/auth/*`
(`utils/auth/api-pass-through.ts`), returning the answer unchanged, redirects and every `Set-Cookie`
included.

The pass-through covers only `/api/auth/*`. The website process still runs Better Auth directly for:

- session reads (`auth.api.getSession`) in server components, server actions and route handlers;
- `auth.api.setPassword` (`app/api/actions/auth.ts`);
- `auth.api.listApiKeys`, `createApiKey` and `deleteApiKey` (`app/api/actions/api-keys.ts`);
- `auth.api.removeUser` (`app/api/actions/admin.ts`).

Cloudflare overwrites `CF-Connecting-IP` on the hop with the website server's address. The website
therefore sends the visitor's address in `x-grounds-visitor`, with a timestamp, signed with
`BETTER_AUTH_SECRET`. The API uses it for sign-in rate limits when the signature is valid and less
than 5 minutes old, and drops the header either way.

## Consequences

- Both services must hold the same `BETTER_AUTH_SECRET`, as they already must for cookies.
- The API's `BETTER_AUTH_URL` stays `https://grounds.ph`, so callbacks and the passkey relying party
  stay on the website. Provider credentials are read from the API's environment for website sign-in.
- Website sign-in is unavailable (`502 AUTH_SERVICE_UNAVAILABLE`) while the API is down.
- Reverting the one change restores sign-in in the website's process.
