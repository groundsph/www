# 15: Cut over: non-action application files

**What to build:** The sitemap, the payment webhook, the scheduled subscription check, the Open Graph
images, the public profile route and the request gate read a person's record from the authentication
table.

**Type:** refactor

**Blocked by:** 07

**Builds on:** `docs/superpowers/specs/2026-12-11-identity-migration.md`,
`docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the sitemap, the webhook and the request gate. Catches a read still against the old table.
Misses the routing rules the gate enforces.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/61
**Tracker state:** blocked
**Status:** ready

- [ ] [test] No file in this batch references the profile table
- [ ] [test] The sitemap lists the same profile URLs as before
- [ ] [test] The payment webhook still sets and clears supporter status
- [ ] [test] The request gate still redirects an incomplete profile to setup
- [ ] [inspect] The report names the Open Graph images and confirms they render the same fields
