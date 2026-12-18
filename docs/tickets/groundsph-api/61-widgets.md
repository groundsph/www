# 61: Widgets: bundle endpoints and materialised snapshots

**What to build:** Each home-screen widget gets one small endpoint that returns everything it shows, and
the per-person part is computed on a schedule rather than on every read, so four widgets per person is a
cheap read rather than four aggregations.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Widgets),
`docs/superpowers/specs/2026-12-11-api-platform.md` (Pagination), `GLOSSARY.md`.

**Seams:** the HTTP surface and the response validators. Catches a payload over the size ceiling and a
widget that needs more than one request. Misses the widget's own rendering.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/101
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Each widget endpoint returns everything its widget shows in one response
- [ ] [test] Every widget payload is under the declared size ceiling, and the report states the measured
  size
- [ ] [test] The daily endpoint returns several days in one response, so a timeline needs one reload
- [ ] [test] The shared parts are served from a public path and the personal parts are not
- [ ] [test] A response carries a strong validator and an unchanged request returns no body
- [ ] [test] No widget endpoint returns an image; the client supplies those
- [ ] [inspect] The report names the schedule that materialises the per-person snapshot
