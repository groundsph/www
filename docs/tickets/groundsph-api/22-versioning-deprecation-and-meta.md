# 22: Versioning, deprecation and the meta endpoint

**What to build:** Everything lives under a version prefix and changes additively within it, a
deprecated endpoint announces itself in headers and in a machine-readable list, and a client can ask
whether its build is still supported.

**Type:** feature

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Versioning and deprecation),
`GLOSSARY.md`.

**Seams:** the HTTP surface and the meta endpoint. Catches a breaking change inside a version and a
client that cannot tell it is out of date. Misses the deprecation policy's calendar.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/66
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] Every route is served under the version prefix
- [ ] [test] A deprecated route carries the deprecation and sunset headers and appears in the
  machine-readable deprecation list
- [ ] [test] A client below the minimum supported version receives a distinct status that names the
  upgrade, not a generic failure
- [ ] [test] The meta endpoint returns server time, API version, minimum and latest client version,
  maintenance state, limits and the timezone, and touches no database
- [ ] [inspect] The meta response is small enough to serve as a connectivity probe; the report states its
  size
