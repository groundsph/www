# 08: Repoint the foreign keys

**What to build:** Every foreign key that constrained a column against the profile table now constrains
it against the authentication table, so the schema graph no longer routes through a shadow table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the database invariant layer. Catches a constraint left pointing at the old table, and a
constraint the schema does not declare but the live database carries. Misses application reads, which
the cut-over tickets move.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/54
**Tracker state:** in_progress
**Status:** done

- [x] [test] A query against the live catalogue finds no foreign key still referencing the profile table
- [x] [test] The set of repointed constraints matches the set the live catalogue reported before the
  change, compared by table and column rather than by a count in a document
- [x] [test] Cascade and set-null behaviour is unchanged for every repointed constraint
- [x] [inspect] The repoint was rehearsed against the restored copy of production, and the report names
  the before-and-after constraint lists
