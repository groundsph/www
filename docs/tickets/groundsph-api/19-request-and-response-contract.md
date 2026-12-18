# 19: Request and response contract

**What to build:** Every response the API produces — including ones the framework generates — carries the
same envelope, so a client can branch on a machine-readable code instead of parsing prose, and no error
leaks an internal message.

**Type:** feature

**Blocked by:** 03

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Request and response contract,
Runtime), `GLOSSARY.md`.

**Seams:** the HTTP surface. Catches an envelope violation, a wrong status class and a leaked internal
message. Misses behaviour that only appears under real data.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/52
**Tracker state:** in_progress
**Status:** in_progress

- [ ] [test] Every error response — validation, not-found, forbidden, unauthenticated, rate-limited,
  payload-too-large and unhandled — carries the same envelope with a code, a message, details, a
  retryable flag, a request identifier and a server timestamp
- [ ] [test] An unhandled error in production returns the envelope and contains no internal message or
  stack
- [ ] [test] A response that violates its declared schema is reported as a server fault, not as a client
  validation error
- [ ] [test] The published code list is served and every code a route can emit appears in it
- [ ] [inspect] The framework's default cross-origin behaviour reflects only the allow-listed origins,
  and the report names the response headers it inspected
- [ ] [inspect] The framework's path-parameter regression is disabled and a smoke test covers a numeric
  path parameter
- [ ] [inspect] The process shuts down gracefully on a termination signal, draining in-flight requests
