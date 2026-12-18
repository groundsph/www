# 04: Shared auth configuration module

**What to build:** The authentication configuration is one module that both applications import, so a
session minted by one is accepted by the other and the two cannot drift. The part of the existing
configuration that reads request headers stays in the website.

**Type:** refactor

**Blocked by:** None (can start immediately)

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Identity),
`docs/superpowers/specs/2026-12-11-identity-migration.md`, `GLOSSARY.md`, ADR-0005.

**Seams:** the configuration module's exported instance. Catches a configuration difference between the
two applications. Misses runtime session behaviour, which belongs to the guard ticket.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/47
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] The website still signs in, signs out and resolves a session exactly as before
- [ ] [test] A session created through the shared configuration is accepted by a second consumer of the
  same module
- [ ] [inspect] The exported configuration contains no framework-specific import; the report names the
  module and the import list it inspected
- [ ] [inspect] The four custom user fields that nothing reads are gone from the configuration
