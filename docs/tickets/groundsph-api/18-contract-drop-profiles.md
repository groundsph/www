# 18: Contract: drop `profiles` and its triggers, the empty `auth.users`, the dead functions, the unused extension

**What to build:** One table for a person. The shadow table, the two triggers that populated it, the
empty authentication table left over from the previous provider, the two functions that read that
provider's tables, and the unused vector extension are all gone.

**Type:** refactor

**Blocked by:** 08, 09, 10, 11, 12, 13, 14, 15, 16, 17

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the database invariant layer and the full API suite. Catches a dropped object that something
still referenced. Misses nothing the suite does not cover, which is why it runs whole.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/73
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No table, trigger, function or extension named in this ticket exists afterwards
- [ ] [test] The full API suite and the differential pass run green against a rehearsed copy of
  production before anything is dropped from production
- [ ] [test] The website still signs in and resolves a profile after the drop
- [ ] [inspect] A human-approved plan for the destructive statements exists, and the report names it
- [ ] [inspect] A backup taken immediately before the drop exists and the report names it
- [ ] [inspect] Everything the two triggers did is accounted for: profile creation now happens in
  the authentication create hook delivered by 07, and the report names that hook
- [ ] [inspect] The report lists every object this ticket dropped and confirms nothing references
  any of them
