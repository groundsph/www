# `profiles` collapses into Better Auth's `user` table

**Status:** Accepted
**Date:** 2026-12-11

## Context

The database was originally Supabase, and the schema still carries that shape even though the instance
is now plain PostgreSQL and authentication runs on Better Auth. One person is two rows: Better Auth's
`user`, and a `profiles` row keyed by the same id. Nothing in the application inserts a profile — an
`AFTER INSERT` trigger named `handle_new_user`, the canonical Supabase trigger, creates it.

That shape produces four problems that keep recurring:

- **Two role columns.** `profiles.role` is a PostgreSQL enum (`user`, `writer`, `moderator`,
  `admin`); `user.role` is nullable `text`, added by Better Auth's `admin()` plugin and configured with
  no custom roles, so it cannot represent `writer` or `moderator`. They disagree in production, and the
  reconciler `getStaffRole()` has only two production call sites, while roughly 95 inline reads of
  `profiles.role` across 17 files bypass it.
- **Profile creation is trigger-only.** A user created any other way comes out with no profile.
- **Two duplicated identity fields.** `profiles.displayName` shadows Better Auth's `name`;
  `profiles.avatarUrl` shadows its `image`.
- **A shadow table in the middle of the schema graph.** The Drizzle schema declares 46 foreign keys
  pointing at `profiles.id` across four schema files, and 64 files contain 981 literal references to the
  table.

The cheap alternative was to make `user` authoritative and keep `profiles` as a derived mirror, so the
46 constraints and 64 files stay untouched. That was rejected: a mirror is a permanent tax. Every new
profile field needs a mirror column, every feature touches two places, and the shim survives until the
System is retired — which is not a date anyone has.

## Decision

Collapse `profiles` into Better Auth's `user` table, in four steps, with the destructive step
human-approved under this repository's no-destructive-SQL rule.

1. **Expand.** The 16 `profiles` columns become columns on `user`; 126 rows are backfilled; both tables
   are written while the System still reads `profiles`.
2. **Repoint.** The foreign keys move from `profiles.id` to `user.id`. The UUIDs are identical, so
   this is a constraint swap rather than a data move — but it is DDL on every one of them, and the count
   is asserted against `pg_constraint` on the rehearsal copy rather than against a number in a document.
3. **Cut over.** The 64 files read and write `user`. `getStaffRole()` is deleted. `admin()` is
   configured with all four roles. `user.role` becomes `NOT NULL DEFAULT 'user'` with a CHECK constraint
   for the four values. A Better Auth create hook populates the new `user` columns for new accounts.
   The two triggers keep running until the contract step, because `profiles` still exists and every
   foreign key still points at it.
4. **Contract.** `profiles` **and its two triggers together**, then the empty `auth.users` table, the
   two dead functions that read Supabase's `auth.users` and `storage.objects`, and the unused `vector`
   extension are dropped — in a separate, human-approved release.

`displayName` maps onto Better Auth's `name` and `avatarUrl` onto its `image`; both columns are removed
rather than carried forward.

**No `additionalFields` are added.** The four that exist today — `userMetadata`, `appMetadata`,
`invitedAt`, `lastSignInAt` — are declared in `lib/auth.ts` and referenced nowhere else, and the first
two are literally Supabase's `auth.users` columns. All four go. The remaining profile columns are
application data that Drizzle reads and writes directly; Better Auth does not need to know they exist.

## Consequences

- `additionalFields` ends up empty. The shared auth config declares no custom user fields, which is the
  most native shape Better Auth has.
- Profile data lives outside the session, so the 15-minute `cookieCache` can no longer serve stale
  role, privacy or profile-completion data. Authorisation reads from the database and is always fresh.
- Role, privacy, profile-completion and moderator regions are read by the API's own guard rather than
  taken from a session object. That is one extra query per request, foldable into the query that
  resolves the session.
- This is the largest single diff in the programme, and it lands in a codebase that is otherwise
  frozen. It is paid once.
- `profiles.passport` and `profiles.stats` move to `user` unchanged, so `passport` remains a second
  source of truth alongside `cafe_visits`. That is a data-modelling problem, not an auth one, and is
  tracked separately.
- The migration is rehearsed against a restored copy of production and gated on the full test suite
  before it touches production.

## Considered options

- **`user` authoritative, `profiles` as a derived mirror.** Rejected: it defers the destructive step
  indefinitely and makes every future profile field a two-place change.
- **Keep `profiles` and reconcile the role columns.** Rejected: it leaves the trigger-only profile
  hazard, the duplicated identity fields and the shadow table in the middle of the schema graph.
- **Move the columns into `additionalFields`.** Rejected: `additionalFields` is for fields Better Auth
  itself must read or write as part of the session. Application data on the same row does not qualify,
  and declaring it would put profile data back inside the session and its 15-minute cache.
