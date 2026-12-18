# 66: On-device grounding tools

**What to build:** An on-device model can answer questions about real cafes by calling small, cheap,
cacheable tool endpoints that return compact data rather than markup.

**Type:** feature

**Blocked by:** 20, 21

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (On-device grounding),
`GLOSSARY.md`, ADR-0002.

**Seams:** the HTTP surface. Catches a tool response too large for a context window and a result that
includes a **Test cafe**. Misses the model's reasoning.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/105
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Every tool endpoint caps its result count and its response size, and the report states both
- [ ] [test] A cafe summary stays under the declared token ceiling
- [ ] [test] Tool responses contain no markup and only absolute addresses
- [ ] [test] Results are stably ordered, so a repeat call returns the same order
- [ ] [test] No tool returns a **Test cafe** or a private profile
- [ ] [test] Each tool response carries a strong validator
- [ ] [inspect] The report names the token ceiling and the measured size of a cafe summary
