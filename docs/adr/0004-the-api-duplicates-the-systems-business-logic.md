# The API duplicates the System's business logic rather than sharing it

**Status:** Accepted
**Date:** 2026-12-11

## Context

GroundsPH has one Next.js application — the **System** — whose backend is ~386 callable server
functions: 49 server-action files, 11 route handlers and 3 more `"use server"` modules under `utils/`.
A new **API** is being built at `api.grounds.ph` to serve a future web frontend and a native iOS app,
and it must reach parity with everything the System exposes.

The obvious move is to extract the framework-agnostic rules — validation schemas, the test-cafe
visibility gate, Manila-anchored leaderboard months, slug generation, price-level calculation, badge
logic, menu de-duplication — into a shared package both applications import. That would give one
implementation of every rule.

It was rejected. The System is being retired, not maintained: no new behaviour will be added to it,
and it keeps running only until the API carries its traffic. Extracting shared domain modules means
refactoring a frozen codebase, and every extracted module is a place where a future System fix and an
API fix can still diverge — the extraction buys less than it costs once the System has an end date.

What the API *does* share is the data contract and the identity contract, because both are properties
of the database rather than of either application: the API imports the root `db/schema`, the root
`drizzle.config.ts` and migration history, and one shared Better Auth config module. Business logic is
deliberately not in that set.

## Consequences

- Every rule exists twice until the System is retired. A rule changed in the API does not change what
  the website does, and vice versa.
- Anything that must hold regardless of which application wrote the row has to live in PostgreSQL —
  see ADR 0006. There is no second place the two agree.
- The API imports no business logic from the System: not validation, not server actions. It reads the
  schema, the auth config and the migration history. The one exception to "nothing else" is outbound
  mail: the password reset link is sent by the existing mail service, so the auth config pulls in
  `utils/email.ts`, `utils/password-reset.ts` and the `emails/` templates, and `api/Dockerfile` copies
  them.
- One business rule is shared on purpose: `removeSignInMethod` in `lib/auth-config.ts`, the lockout
  guard that refuses to remove the last way to sign in. Better Auth's own removal routes need it, and
  so do the API's `/v1/me` removal routes. It counts and deletes under one lock on the user row, so
  there is one copy, not two that could drift.
- Amendment (2026-12-27): read rules the API must report exactly as the website shows them live in
  `utils/` modules that both import, as `utils/filters.ts` and `utils/leaderboard.ts` already do; the
  profile page data is in `utils/profile/`. `api/Dockerfile` copies each one.
- Divergence is detected by a differential harness that drives the same operation through both
  implementations and compares the results. It is run at parity acceptance and on demand, not as a
  gate on every change, because it needs the System to stay runnable.
- The API's own contract suite is the regression net. It must stand on its own, because the
  differential harness will not exist forever.
- When the System is retired, every remaining duplicated rule and every surviving database trigger
  becomes a candidate for consolidation into the API.

## Considered options

- **Extract shared domain modules into a workspace package.** Rejected: it refactors a frozen
  codebase, and the workspace itself would couple the two Dokploy builds — Railpack installs from a
  single lockfile per build context, and adding the API to the root `workspaces` rewrites the root
  lockfile.
- **Have the System call the API over the network.** Rejected: it replaces the System's server actions
  with network calls, which is a rewrite of the thing being frozen, and it puts a hop in front of every
  server component.
- **Duplicate, and keep the System's server actions as the reference.** Rejected as a permanent
  arrangement, adopted as a transitional one: the reference is the System's *current behaviour*, which
  the verified inventory records, not its code.
