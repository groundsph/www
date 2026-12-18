# 32: Menu suggestions, scans and comparison

**What to build:** A signed-in person can propose adding, editing or removing a menu item, scan a menu
photo and have the extracted items reviewed as one batch, and compare prices across cafes.

**Type:** feature

**Blocked by:** 20, 26

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`menu`),
`docs/adr/0003-menu-writes-are-trusted-by-role.md`, `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a suggestion that targets an item
belonging to a different cafe, and a scan that writes straight to a menu for a stranger. Misses the OCR
model's accuracy.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/76
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A suggestion whose target item belongs to a different cafe is refused
- [ ] [test] Allergens and size_options carried by a suggestion land on the approved item through the
  single suggestion mapper (both single-item and batch approval)
- [ ] [test] A menu scan returns per-size pricing as size_options entries (label + total price), never
  as size/price text inside the description
- [ ] [test] Approving a suggestion or batch recomputes the cafe's price level under the same
  five-item rule
- [ ] [test] A scan started by anyone other than the cafe's owner or a staff member produces one batch
  of suggestions rather than writing to the menu
- [ ] [test] A scan by the cafe's owner or a staff member writes to the menu directly and records the
  provenance
- [ ] [test] A scan job reports its status and its extracted items, and the extracted items are
  de-duplicated against the existing menu
- [ ] [test] Cross-cafe price comparison returns items with their cafe and price
- [ ] [inspect] A **Menu scan** changes nothing until it is accepted; the report names the state a scan
  leaves the menu in
