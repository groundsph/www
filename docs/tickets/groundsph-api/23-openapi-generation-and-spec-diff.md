# 23: OpenAPI generation, publication and the spec diff

**What to build:** The OpenAPI document is the contract: every route declares its request, response and
error schemas, the document is emitted as a build output and committed, and a change that would break a
generated client fails the build.

**Type:** feature

**Blocked by:** 19, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Documentation), `GLOSSARY.md`.

**Seams:** the OpenAPI document. Catches a route missing from the document, a schema that disagrees with
the runtime, and an accidental breaking change. Misses behaviour the schemas do not describe.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/74
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Every registered route appears in the document with its request, response and error schemas
- [ ] [test] A change that removes a field or narrows a type fails the document diff
- [ ] [test] A query parameter with a default is emitted as optional, so a generated client does not
  demand it
- [ ] [inspect] The documentation endpoint is not publicly reachable; the report names how it is protected
- [ ] [inspect] The document is emitted at a version a Swift client generator supports, and the report
  names that version
