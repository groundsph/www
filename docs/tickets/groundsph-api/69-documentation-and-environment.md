# 69: Documentation and environment

**What to build:** A developer can find out what the API is, how to run it, what it needs configured and
how to test it, without reading the source — and the environment example lists what the code actually
reads.

**Type:** docs

**Blocked by:** 03, 22

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Docs & Communication),
`docs/superpowers/specs/2026-12-11-api-public-surface.md` (Docs & Communication),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Docs & Communication),
`docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Docs & Communication), `GLOSSARY.md`.

**Seams:** the documentation and the environment example themselves. Catches a variable the code reads
that the example omits, and a stale inventory that contradicts the code. Misses anything the
documentation does not claim.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/107
**Tracker state:** blocked
**Status:** ready

- [ ] [inspect] The project README describes the API: what it is, how to run it locally, the
  environment variables it needs, and how to run its tests
- [ ] [inspect] The agent guide describes the API's commands and the two deployed services
- [ ] [test] Every environment variable the code reads appears in the environment example, and every
  variable in the example is read by something
- [ ] [inspect] The superseded API inventory is marked stale or removed, so nothing points a reader at a
  document that undercounts the surface by half
- [ ] [inspect] The published changelog and the machine-readable deprecation list are described
- [ ] [inspect] The report names the four dead environment variables it removed and the ones it added
