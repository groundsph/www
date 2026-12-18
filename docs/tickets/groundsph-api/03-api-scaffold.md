# 03: API scaffold

**What to build:** A new service directory exists, builds as a container from a repository-root context,
runs on Bun, and answers a liveness check that touches no database. The repository's type-checker, linter
and test runner no longer see it.

**Type:** infra

**Blocked by:** None (can start immediately)

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Runtime, Deployment),
`GLOSSARY.md`.

**Seams:** the container build and the liveness endpoint. Catches a build that cannot reach the shared
root files, and a service that boots without its dependencies. Misses anything about request handling.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/46
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] The service starts and its liveness endpoint answers without touching a database
- [ ] [test] The service's own test runner runs its tests with no browser DOM preload
- [ ] [inspect] The container image contains the service and the shared root files it needs, and does not
  contain the website's dependency tree; the report names the image contents it inspected
- [ ] [inspect] The repository's type-check, lint and test commands all pass with the service directory
  present
- [ ] [inspect] The service directory is not declared as a root workspace, and has its own manifest,
  lockfile, type configuration, container ignore file and ignore file
