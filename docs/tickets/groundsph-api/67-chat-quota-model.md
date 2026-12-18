# 67: Chat quota model

**What to build:** The server chat allowance is a first-class counter keyed on a person or a device
rather than a browser session, and the response says which scope it describes — so on-device chat is
unlimited and reads as a feature rather than a paywall.

**Type:** feature

**Blocked by:** 20, 45

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Chat quota),
`docs/superpowers/specs/2026-12-11-api-public-surface.md` (`ai`), `GLOSSARY.md`.

**Seams:** the HTTP surface and the quota counter. Catches an anonymous caller resetting the allowance by
clearing a cookie, and an on-device request decrementing the server allowance. Misses the model's cost.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/112
**Tracker state:** blocked
**Status:** ready

- [ ] [test] The usage endpoint returns the limit, the used count, the remaining count, the window, the
  reset time and the scope
- [ ] [test] The scope names the server, and an on-device request never decrements the counter
- [ ] [test] An anonymous caller's allowance is keyed on a device, not on a browser session
- [ ] [test] Reinstalling does not reset an anonymous allowance
- [ ] [test] Exhausting the allowance returns a code distinct from rate limiting
- [ ] [inspect] The report names how the counter is keyed for a signed-in and for an anonymous caller
