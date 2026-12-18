# GroundsPH — Identity migration: `profiles` into Better Auth's `user`

**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67   **Branch:** feat/api   **Date:** 2026-12-11

Companion specs: [API platform](2026-12-11-api-platform.md) ·
[public + signed-in](2026-12-11-api-public-surface.md) ·
[owner, admin + moderation](2026-12-11-api-owner-admin-surface.md) ·
[iOS capabilities](2026-12-11-api-ios-capabilities.md)

## Problem Statement

The database was originally Supabase, and the schema still carries that shape even though the instance
is plain PostgreSQL and authentication runs on Better Auth. One person is two rows: Better Auth's
`user`, and a `profiles` row keyed by the same id, created only by an `AFTER INSERT` trigger named
`handle_new_user` — the canonical Supabase trigger. Nothing in the application inserts a profile.

That shape produces four problems that recur:

- **Two role columns that disagree in production.** `profiles.role` is a PostgreSQL enum of `user`,
  `writer`, `moderator`, `admin`; `user.role` is nullable `text` added by Better Auth's `admin()` plugin
  and configured with no custom roles, so it cannot represent `writer` or `moderator`. The reconciler
  `getStaffRole()` has only two production call sites and one test, while roughly 95 inline reads of
  `profiles.role` across 17 files bypass it entirely.
- **Profile creation is trigger-only**, so a user created any other way comes out broken. No application
  code inserts or deletes a profile at all — only the two trigger function bodies do.
- **Two duplicated identity fields.** `profiles.displayName` shadows Better Auth's `name`;
  `profiles.avatarUrl` shadows its `image`.
- **A shadow table in the middle of the schema graph.** The Drizzle schema declares 46 foreign keys
  pointing at `profiles.id` across four schema files, and the latest migration snapshot agrees on 46 —
  the two further constraints once implied by the count of 48 were on tables dropped in an earlier
  migration. Sixty-four files contain 981 literal references to the table, 220 of them SQL statement
  sites, and `app/api/actions/admin.ts` alone holds a third of them.

Production is small — 126 users, 116 cafes, 18 MB — so the data is trivial. The schema graph is not.

## Solution

Collapse `profiles` into Better Auth's `user` table, in four steps, so that Better Auth owns the person
record natively and no application code writes a profile. This lands before the API depends on it, and
is the reason the API's shared auth configuration can be a single module.

## User Stories

1. As a developer, I want one table for a person, so that adding a profile field is one change rather
   than two.
2. As a developer, I want one role column, so that authorisation cannot read a different answer depending
   on which column a query happened to join.
3. As a developer, I want profile creation to be code rather than a trigger, so that it is visible,
   testable and not silently skipped by a stray insert.
4. As a developer, I want the duplicated `name` and `image` fields gone, so that the auth schema is the
   one Better Auth documents.
5. As an operator, I want the migration rehearsed against a restored copy of production and gated on the
   test suite, so that a schema change cannot corrupt live data.
6. As an operator, I want the destructive step separated and human-approved, so that nothing irreversible
   happens in the same release as the additive work.
7. As an operator, I want a backup that can restore production, so that a bad migration is recoverable.
8. As a user, I want to stay signed in through the migration, so that I am not logged out by a deploy.
9. As a user, I want my profile, reviews, visits, badges and collections intact afterwards, so that
   nothing I did disappears.
10. As a security reviewer, I want no application code to be able to forge a profile or a role, so that
    the identity record has one writer.

## Constraints & Non-Negotiables

- **No destructive SQL without a human-approved plan.** This repository's rule. The drop of `profiles`
  and its triggers is a separate, approved release.
- **Every step is backward compatible for one release**, because a push builds two applications serially
  and the System keeps serving the website throughout.
- **The migration is rehearsed before it touches production** (see Migration & Rollback).
- **Nothing is dropped that has not been verified unused.** `auth.users` is empty; the two functions
  that read Supabase's `auth.users` and `storage.objects` are called by nothing; the `vector` extension
  has no columns. Each is verified, not assumed.
- **The user-visible session survives.** Cookie names, the cookie prefix and the secure-cookie setting do
  not change, so no user is signed out by the migration.
- **No new `additionalFields` are introduced.** See Implementation Decisions.

## Boundaries

**In scope** — adding the profile columns to `user`; backfilling; repointing the foreign keys;
rewriting the 64 files that reference the table; deleting `getStaffRole()` and its test; configuring
`admin()` for four roles; constraining `user.role`; regenerating or removing the generated Supabase
`Database` type that still carries eighteen `referencedRelation: "profiles"` strings and is imported by
six files; dropping `profiles`, its two triggers, the empty `auth.users` table, the two dead Supabase
functions and the unused `vector` extension; the dependency upgrades the collapse depends on.

**Out of scope** — the API itself; `profiles.passport` and `profiles.stats`, which move unchanged and
remain denormalised; the `extensions` schema, which is left alone; anything about the System's business
logic, which is untouched.

## Implementation Decisions

### No `additionalFields`

`additionalFields` exists for fields Better Auth itself must read or write as part of the session.
Application data that happens to live on the `user` row does not qualify — Drizzle reads and writes it
directly, and the API exposes it as part of a profile resource.

Of the 16 `profiles` columns:

| Column | Fate |
|---|---|
| `displayName` | Maps onto Better Auth's core `name`, which is already `NOT NULL`. **Column removed.** |
| `avatarUrl` | Maps onto Better Auth's core `image`. **Column removed.** |
| `createdAt`, `updatedAt` | Already core `user` columns. **Removed.** |
| `role` | Already owned by `admin()`. **Removed**, with the plugin configured for the four roles. |
| `username`, `bio`, `isSupporter`, `supportSince`, `supporterExpiresAt`, `totalContribution`, `profileCompleted`, `isPrivate`, `passport`, `stats`, `moderatorRegions` | **Eleven plain Drizzle columns on `user`.** Not `additionalFields`. |

**And the four that exist today are dead.** `userMetadata`, `appMetadata`, `invitedAt` and
`lastSignInAt` are declared in the auth configuration and referenced nowhere else in the codebase; the
first two are literally Supabase's `auth.users` columns. All four go.

The result is that `additionalFields` ends up **empty** — the most native shape Better Auth has.

Keeping profile data out of the session has a second benefit: the 15-minute session cookie cache can no
longer serve stale role, privacy or profile-completion data. Authorisation reads from the database and
is always fresh. That is one extra query per request, foldable into the query that resolves the
session.

### Roles

`user.role` becomes `NOT NULL DEFAULT 'user'` with a CHECK constraint over `user`, `writer`,
`moderator`, `admin`. Better Auth's `admin()` plugin is configured with all four roles so it validates
what it writes; the constraint is the database-level backstop, because two applications write this table
(ADR 0006). `getStaffRole()` is deleted, not deprecated.

### The four steps

1. **Expand.** Add the eleven columns to `user`; backfill 126 rows; both tables are written while the
   System still reads `profiles`. Nothing breaks.
2. **Repoint.** The foreign keys move from `profiles.id` to `user.id`. The UUIDs are identical, so
   this is a constraint swap rather than a data move — but it is DDL on every one of them. The count is
   asserted against `pg_constraint` on the rehearsal copy, never against a number in a document: the
   schema declares 46, and a live database can carry constraints the schema does not.
3. **Cut over.** The 64 files read and write `user`. `getStaffRole()` and its test are deleted. The
   generated Supabase `Database` type is regenerated against the new shape or removed. A Better Auth
   create hook populates the new `user` columns for new accounts — new work, because no application code
   ever inserted a profile. **The two triggers keep running**: `profiles` still exists, every foreign key
   still points at it, and new accounts still need a row there until the contract step removes both
   together.
4. **Contract.** Drop `profiles` **and its two triggers together**, then the empty `auth.users` table, the
   two dead Supabase functions and the unused `vector` extension — in a separate, human-approved release.

### Dependency upgrades this depends on

Better Auth 1.4.10 → 1.7.30, which moves the api-key plugin to its own package and changes the `apikey`
table: `configId` is added with a default, and `referenceId` replaces `userId`. That is a **rename on
live data**, so it is a multi-step migration under the same human-approved plan, not a dependency bump.
Never pin 1.7.0 to 1.7.2 — they require an `account.issuer` column that 1.7.3 removed.

Before the upgrade, confirm the `account` table has no duplicate `(providerId, accountId)` pairs, because
Better Auth rejects a lookup matching more than one row.

## Design

None — this work changes no appearance.

## Testing Decisions

- **The rehearsal gate is the primary test.** A restored copy of production is migrated, then the full
  API suite and the differential pass run against it. Green is the gate for touching production.
- **A parity test asserts the scratch database and production agree on which triggers exist** — and,
  after the contract step, on which triggers are *absent*. Without it, a suite running against the
  scratch database proves nothing about profile creation or `updated_at` behaviour.
- **Every foreign key is asserted to point at `user`** after the repoint, so a missed constraint cannot
  survive.
- **The role constraint is tested by attempting a write outside the four values** and asserting the
  database rejects it.
- **A regression test asserts no application code inserts a profile row**, so the trigger-only hazard
  cannot return.
- **Session survival is tested by signing in before the migration and asserting the session is still
  valid after it.**

**E2E: NOT APPLICABLE.** No browser surface.

## Migration & Rollback

**Rehearsal, in order:**

1. A logical backup of production. It is 18 MB, so this takes seconds.
2. A restore into a **rehearsal database that is a copy of production** — not the scratch database, which
   is empty, has no triggers and no migration table, and would be destroyed by a migration replay.
3. The migration applied to the rehearsal copy.
4. The full suite and the differential pass run against it. **Green is the gate.**
5. Only then is production touched. The backup is the rollback path.

**Because the migration journal is broken** — 23 of 30 files tracked, six duplicated numbers, baselined
after the schema was pushed — the **expand** step is applied by diffing the TypeScript schema against
the live database, which is how production was actually built. A migration replay is never used. The
**contract** step is explicit, reviewed SQL.

**Rollback:** restore the backup. Because every step before the contract is additive and dual-written,
rolling back a single release is also possible without a restore.

## Docs & Communication

- `AGENTS.md` gains a note that the person record is one table and that no application code writes a
  profile.
- `docs/adr/0005-profiles-collapse-into-better-auth-user.md` records the decision and the alternatives.
- `docs/api-inventory.md` is superseded and should be marked stale.
- The repository's migration history note is updated to record that the journal is a partial record and
  the TypeScript schema is the contract.

## Domain Model

`GLOSSARY.md` is unchanged by this work: the vocabulary is the same, only the storage changes. The
relevant terms are **System**, **API**, **Parity**, and the roles the four-value constraint allows.

## Open Questions

| Item | Owner | Resolve when |
|---|---|---|
| `profiles.passport` remains a second source of truth alongside `cafe_visits` after the collapse | Platform | Tracked separately — it is a data-modelling problem, not an auth one |
| `totalContribution` has no writer anywhere in the codebase, yet the community directory orders by it | Product | Before the collapse lands; the column moves unchanged, so a missing writer stays missing |
| Whether a live production database carries foreign keys to `profiles` that the Drizzle schema does not declare | Platform | On the rehearsal copy, by querying `pg_constraint` before the repoint |
| The migration journal is broken and should be repaired | Platform | After this lands; repairing it first would put the rehearsal at risk |
| The `extensions` schema and its `uuid-ossp` and `vector` extensions | Platform | With the contract step, if `vector` is confirmed unused |
