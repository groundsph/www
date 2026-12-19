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
**Status:** done (DEV execution; production deferred)

- [x] [test] No table, trigger, function or extension named in this ticket exists afterwards
  (verified within the user-approved dev-only scope: `public.profiles`, `auth.users`, the two
  profile triggers/functions, the two dead functions and `vector` are absent on the DEV database
  and on the rehearsed copy per the report; production `groundsph` execution remains deferred until
  after the website cutover deploy)
- [x] [test] The full API suite and the differential pass run green against a rehearsed copy of
  production before anything is dropped from production
- [x] [test] The website still signs in and resolves a profile after the drop
- [x] [inspect] A human-approved plan for the destructive statements exists, and the report names it
- [x] [inspect] A backup taken immediately before the drop exists and the report names it
- [x] [inspect] Everything the two triggers did is accounted for: profile creation now happens in
  the authentication create hook delivered by 07, and the report names that hook
- [x] [inspect] The report lists every object this ticket dropped and confirms nothing references
  any of them

## Report

- Plan: `docs/plans/2026-12-19-contract-drop-profiles.md`
- SQL: `docs/migrations/2026-12-19-contract-drop-profiles.sql`
- Rehearsal/dev report: `docs/rehearsals/2026-12-19-contract-drop-profiles.md`
- Differential reports: `docs/rehearsals/2026-12-19-contract-drop-profiles-differential.md`,
  `docs/rehearsals/2026-12-19-contract-drop-profiles-dev-differential.md`
- Dev backup immediately before drop: `/Users/adrianbonpin/groundsph-backups/dev/groundsph-dev-20261219T134924Z.sql`
  (SHA-256 `8b70af00a0fa1936ee26e5dc323f1c8d48bf9b7790b0d250ced46a8a573664a7`)
- Create hook accounting for the removed triggers: `lib/auth-config.ts` (`databaseHooks.user.create.after`)
  → `utils/auth/profile-provisioning.ts` (`profileFieldsForNewUser`).
- **Production execution is deferred** until after the website cutover deploy; production was not
  connected to or modified. DEV `dev` executed and verified after rehearsal.
