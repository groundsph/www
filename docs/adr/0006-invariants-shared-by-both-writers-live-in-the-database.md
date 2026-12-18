# Invariants that must hold for both writers live in the database

**Status:** Accepted
**Date:** 2026-12-11

## Context

For the first time, two applications write the same PostgreSQL database. The System keeps its server
actions; the API duplicates the behaviour rather than sharing it (ADR 0004). Neither application
imports the other's business logic, so there is no shared function, no shared validation schema and no
shared helper where the two could agree on a rule.

That leaves exactly one place both writers converge: the database itself. Anything enforced only in
application code is enforced for one writer and not the other. A rule the API tightens — a validation,
an ownership check, a rate limit — is a rule the website still breaks, and the System will keep
breaking it until it is retired.

The repository already contains both kinds. Some aggregates are maintained by triggers
(`update_cafe_rating_stats`, `update_user_stats`) and some by TypeScript (`cafes.price_level`,
`current_redemptions`, `likes_count`). Some columns are maintained by triggers (`updated_at` on five
tables) and some only by convention. Production has 10 triggers and 10 functions; the scratch database
has none, so the two do not even behave the same way.

## Decision

An invariant that must hold regardless of which application wrote the row is expressed in PostgreSQL —
a constraint, a unique index, a CHECK, or a trigger — and not in either application.

Everything else is enforced by the API alone, and the System's older behaviour is accepted as legacy
until it is retired.

Concretely, in this work:

- The TypeScript-maintained counters (`cafes.price_level`, `current_redemptions`, `likes_count`) move
  into triggers, so one implementation serves both writers.
- `user.role` becomes `NOT NULL DEFAULT 'user'` with a CHECK constraint for the four roles, rather
  than relying on either application's validation.
- The five `updated_at` enforcers stay. `cafes.updated_at` drives the sitemap `lastmod`, so removing
  them would make the sitemap wrong for System writes.
- A one-time data sweep reports rows already in the database that the API's rules would reject, so the
  gap is known before any client depends on it.

The test for whether something belongs here is: **is there more than one writer, and do they share a
code path?** Where they do share one — the Better Auth config both applications import — the logic
belongs in that shared module, not in a trigger. Where there is only one writer, it belongs in the
application.

## Consequences

- Database triggers are not eliminated by this decision; they are made deliberate. Each surviving
  trigger has a stated reason, and each is a candidate for removal when the System is retired and the
  API becomes the only writer.
- The scratch database must be bootstrapped with the surviving triggers and functions, and a test
  asserts that it and production agree on which triggers exist. Otherwise the contract suite proves
  nothing about rating stats, profile creation or `updated_at` behaviour.
- A test asserts each database invariant actually rejects a violating write, so a future migration
  cannot silently weaken one.
- The API never writes a trigger-owned column. Profile creation, rating stats and user stats are
  computed by the database, not by either application.
- Application-only rules are documented as API-only, with the System's divergence noted, rather than
  silently assumed to be global.

## Considered options

- **Enforce everything in the API and let the System diverge.** Rejected: every rule that matters is
  bypassable through the website for the whole transition, and the data will already violate the API's
  rules by the time a client depends on it.
- **Move all logic out of triggers into the API.** Rejected for the transition: with two writers and no
  shared code path, the API is not a place both agree. It becomes correct once the System is retired.
- **Make the API authoritative and audit the System's writes for divergence.** Rejected: it adds a
  reconciliation surface nobody reads, when the same guarantee is available for free from a constraint.
