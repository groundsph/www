# 35: `me`: identity, settings and security

**What to build:** A signed-in person can read and edit their own profile, control their privacy, see
which authentication methods they have, add a password, manage their sessions and API keys, and confirm
a sensitive action before it happens.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`me`),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Identity), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a person reading someone else's settings
and a confirmation reused for a different action. Misses the actions the confirmation protects.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/79
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A person reads and edits their own profile, including username, and the username
  availability check is rate limited
- [ ] [test] A person reads and changes their privacy setting
- [ ] [test] A person reads and edits their private `dietary_allergens`, and that field never appears
  on a public profile response
- [ ] [test] A person sees which authentication methods they have, and the one that requires a plugin the
  product does not install is reported as unavailable rather than as present
- [ ] [test] A person adds a password and the existing password policy still applies
- [ ] [test] A person lists their sessions and revokes one
- [ ] [test] API key management is refused for a non-staff caller and capped at three keys per person
- [ ] [test] A confirmation is single-use, expires, and is refused for a different named action
- [ ] [test] No endpoint accepts a caller-supplied user identifier for any of these
