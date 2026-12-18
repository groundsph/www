# 64: Account deletion, data export and the privacy inventory

**What to build:** A person can delete their account from inside the app, download their data, and read
what the product collects and how long it keeps it — which is what makes the app submittable at all.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Account, export and
privacy), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a deletion that leaves a session valid
or a push token alive, and a deletion performed by a stolen session. Misses the hard-delete schedule.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/104
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Deleting an account requires re-authentication
- [ ] [test] After deletion every session is invalid, every push token is gone and personal data is nulled
- [ ] [test] The account's reviews and visits survive under a tombstoned account rather than disappearing
- [ ] [test] The export returns the person's data as a downloadable archive
- [ ] [test] The privacy inventory names what is collected, the retention windows and the deletion
  behaviour
- [ ] [test] A deleted account cannot be read through any endpoint
- [ ] [inspect] The report states the window within which the hard delete happens
