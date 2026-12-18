# 62: Offline catalogue: snapshot, manifest and collection sync

**What to build:** A client can download the whole catalogue once, know when it has changed, and read a
person's saved collections against it — so a cafe, a map pin and a saved collection all work with no
network.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Offline catalogue),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Pagination), `GLOSSARY.md`, ADR-0002.

**Seams:** the HTTP surface, the manifest and the response validators. Catches a cafe that leaves the
catalogue but survives offline, and a client applying a pack it does not understand. Misses the client's
storage.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/102
**Tracker state:** blocked
**Status:** ready

- [ ] [test] The catalogue snapshot returns every published cafe and excludes **Test cafes**
- [ ] [test] A cafe removed from the catalogue is absent from the next snapshot, so nothing is
  resurrected offline
- [ ] [test] The manifest separates schema version from pack version, and a client refuses a pack whose
  schema it does not understand
- [ ] [test] An unchanged snapshot returns no body
- [ ] [test] A person's collections carry a revision, and a write reconciles against it
- [ ] [test] The snapshot's identifiers are compact enough that the whole catalogue stays under the
  declared size, and the report states the measured size
- [ ] [inspect] Pack bytes are served from the content delivery network, not through the API; the report
  names the address it fetched
