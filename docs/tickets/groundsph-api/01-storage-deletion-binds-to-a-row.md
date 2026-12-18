# 01: Storage deletion binds to a row, not a URL

**What to build:** No caller-supplied string can delete an object from storage. Every deletion resolves its
object key from a row identifier the server looks up, and an owner can only delete objects that belong to
a cafe they own. The three delete exports nothing calls are removed rather than rewritten.

**Type:** bug

**Blocked by:** None (can start immediately)

**Builds on:** `docs/superpowers/specs/2026-12-11-api-platform.md` (Storage),
`docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Constraints),
`GLOSSARY.md`.

**Seams:** the storage deletion boundary — a public interface where the server resolves keys from rows.
Catches a caller-supplied string reaching a delete. Misses storage-provider failures.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/45
**Tracker state:** in_progress
**Status:** done

- [x] [test] No callable export accepts a URL or a path and deletes an object from it; every deletion
  takes a row identifier and resolves the key server-side
- [x] [test] A cafe owner supplying their own cafe id and another cafe's image identifier is refused
- [x] [test] A bare path with no scheme passed to any deletion is refused
- [x] [test] The badge-stamp deletion derives ownership from the cafe row, not from a path segment
- [x] [test] The three delete exports with no callers no longer exist
- [x] [inspect] Ownership-proof reads still work — the bare-path branch of the URL extractor is unchanged,
  and the report names the proof-read call site that proves it
- [x] [inspect] The existing test that mocks storage exports by name is updated and passes
