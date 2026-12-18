# 12: Cut over: crawls, community, owner, suggestions, claims, cafes

**What to build:** Author, contributor, claimant and owner joins across six action files read a person's
record from the authentication table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the join queries in these six files. Catches a join still against the old table. Misses the
ownership rules, which the guard ticket owns.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/58
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No action in this batch references the profile table
- [ ] [test] Crawl and collection author joins, community directory ordering, owner review joins,
  suggestion authors, claimants and cafe contributors all return the same rows
- [ ] [inspect] The report names each join it changed and confirms the ordering by contribution total is
  unchanged
