# 20: Identity: mount Better Auth, the guard macro, profile from the database

**What to build:** A route declares what it requires and the guard resolves or refuses it. Role,
privacy, profile-completion and moderator regions come from the database rather than the session, so a
cached session cannot serve stale authorisation.

**Type:** feature

**Blocked by:** 04, 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Identity),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Authorisation model), `GLOSSARY.md`,
ADR-0005.

**Seams:** the auth guard boundary. Catches a route shipped unprotected by omission, a role escalation
and a missing region scope. Misses business-rule authorisation inside a handler, such as ownership of a
specific cafe.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/64
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A route that declares no requirement is refused for an anonymous caller; a route that
  declares a session is refused for an anonymous caller and served for a signed-in one
- [ ] [test] A route that declares a staff role is refused for a signed-in non-staff caller
- [ ] [test] A moderator is refused a staff route whose resource lies outside their assigned regions,
  with the same response a missing resource produces
- [ ] [test] Role, privacy and profile-completion are read from the database on every request, so a
  change takes effect immediately rather than after the session cache expires
- [ ] [test] The API never accepts a caller-supplied viewer identity; privacy is derived from the session
- [ ] [test] A mutating route reached with a cookie session and an untrusted origin is refused
- [ ] [inspect] The authentication handler is mounted and its endpoints are reachable; the report names
  the mounted path
