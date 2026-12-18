# 65: Client infrastructure: meta, flags, status, deprecations, client errors, links, associated domains

**What to build:** A client can tell whether it is supported, read server-driven flags, see that the
service is degraded, report a crash, resolve a shared link, and open the app from a link in a message.

**Type:** feature

**Blocked by:** 19

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Client infrastructure),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Versioning and deprecation), `GLOSSARY.md`.

**Seams:** the HTTP surface. Catches a client that cannot tell it is out of date, and an associated-domains
file that a device rejects. Misses the client's own behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/72
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A client below the minimum supported version receives a distinct status naming the upgrade
- [ ] [test] Flags are readable without a session and can vary by build
- [ ] [test] The status endpoint reports a degraded service
- [ ] [test] The deprecation list is machine-readable and agrees with the deprecation headers
- [ ] [test] Client error reports are accepted and rate limited
- [ ] [test] A shared address resolves to a structured target
- [ ] [test] The associated-domains file is served as JSON with no redirect, from both the apex and the
  www host
- [ ] [inspect] The report names the response status and content type of the associated-domains file
