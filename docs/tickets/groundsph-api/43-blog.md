# 43: Blog

**What to build:** A visitor reads published and featured posts and opens one by its address, and a
signed-in person submits a community post and reports one.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`blog`), `GLOSSARY.md`,
ADR-0002.

**Seams:** the HTTP surface. Catches a pending or rejected post appearing publicly and an unbounded
anonymous write. Misses the editorial workflow.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/87
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Only published posts appear in the list, the featured list and the single-post response
- [ ] [test] A post attached to a **Test cafe** does not appear
- [ ] [test] A view count increment is rate limited and an anonymous caller cannot inflate it without
  limit
- [ ] [test] A submitted community post is queued for moderation
- [ ] [test] Reporting a post records the report and is rate limited
- [ ] [inspect] The differential harness reports the published list as equivalent to the website's own
