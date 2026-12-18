# 10: Cut over: the profile surface and passport writes

**What to build:** A person's own profile reads and writes the authentication table, including the
passport mutations that write other users' records when a visit tags companions.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the profile read and write surface. Catches a passport mutation that still targets the old
table. Misses the privacy rules, which the guard ticket owns.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/56
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No profile action references the profile table
- [ ] [test] Wishlist, visited, favourites and companion-visit mutations write the same passport
  documents as before, including the writes that target another user's record
- [ ] [test] Profile update, privacy toggle and username change behave as before
- [ ] [inspect] The report names each passport write site and confirms it now targets the authentication
  table
