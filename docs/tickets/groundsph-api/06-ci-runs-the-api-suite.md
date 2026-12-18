# 06: CI runs the API suite

**What to build:** Every pull request and every push to the production branch runs the API's test suite,
so a regression is caught without someone remembering to run it.

**Type:** infra

**Blocked by:** 03

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Testing Decisions), `GLOSSARY.md`.

**Seams:** the workflow run itself. Catches a suite that only passes on one machine. Misses anything the
suite does not assert.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/50
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] A pull request runs the API suite and reports a failure when a test fails
- [ ] [test] A push to the production branch runs the same suite
- [ ] [inspect] The workflow does not deploy, and the report names the workflow file it inspected
