# 50: Owner: inventory

**What to build:** A cafe owner tracks what they have in stock, adjusts quantities, records restocks and
reads the history, and exports the lot.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Owner — inventory),
`GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches an owner adjusting another cafe's stock and an item
identified by a cafe it does not belong to. Misses the stock-level rules themselves.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/91
**Tracker state:** in_progress
**Status:** done

- [x] [test] An owner lists, creates and edits inventory for their own cafe and is refused another's
- [x] [test] An item is scoped to the cafe it belongs to, so an identifier from another cafe is refused
- [x] [test] Archiving and restoring an item are distinct from deleting it
- [x] [test] A stock adjustment and a restock both record history, and the history is readable
- [x] [test] The statistics and the export reflect the current items
- [x] [inspect] The report names the ownership check used for item-level operations
