# 49: Owner: menu items, review responses, pinning, analytics

**What to build:** A cafe owner keeps their menu current without waiting for review, responds to
reviews, pins one, and reads how their cafe is performing.

**Type:** feature

**Blocked by:** 48

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Owner endpoints),
`docs/adr/0003-menu-writes-are-trusted-by-role.md`, `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches an owner writing to another cafe's menu and a response
attributed to the wrong cafe. Misses the menu suggestion queue, which belongs to the moderation tickets.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/113
**Tracker state:** in_progress
**Status:** done

- [x] [test] An owner adds, edits and removes menu items on their own cafe and is refused another's
- [x] [test] An owner's direct menu write records its provenance as community-submitted
- [x] [test] An owner writes allergens (known tokens only) and size_options (label + total price per
  size) on a menu item and showcases exactly one item — showcasing a second clears the first
- [x] [test] A menu write recomputes the cafe's price level from the available items, and leaves it
  untouched when the cafe has fewer than five available items
- [x] [test] An owner responds to a review on their own cafe, removes their response, and pins and
  unpins one
- [x] [test] An owner cannot respond to or pin a review on a cafe they do not own
- [x] [test] An owner reads their cafe's analytics and exports them, and is refused another cafe's
- [x] [inspect] The report names the analytics window and confirms it matches the website's
