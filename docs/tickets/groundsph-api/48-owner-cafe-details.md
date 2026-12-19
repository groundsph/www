# 48: Owner: cafe details, images, story and badge stamp

**What to build:** A cafe owner edits their own listing — the fields they are allowed to change, the
photos, the story and the badge stamp — and cannot edit anyone else's or grant themselves a privilege.

**Type:** feature

**Blocked by:** 20, 29

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Authorisation model, Owner
endpoints), `docs/superpowers/specs/2026-12-11-api-platform.md` (Storage), `GLOSSARY.md`.

**Seams:** the auth guard boundary and the storage deletion boundary. Catches an owner editing a cafe
they do not own, a field outside the allowlist, and an image deletion by URL. Misses the menu and review
surfaces, which the next ticket owns.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/110
**Tracker state:** in_progress
**Status:** done

- [x] [test] An owner edits their own cafe and is refused a cafe they do not own
- [x] [test] An owner cannot change a field outside the owner allowlist — ownership, verification,
  publication and test flags in particular
- [x] [test] Staff can change fields an owner cannot, through the same endpoint
- [x] [test] An image deletion takes a row identifier and resolves the key server-side; supplying a URL
  is refused
- [x] [test] An owner cannot delete an image that is not in their own cafe's image set
- [x] [test] The story and the badge stamp can be set and removed by the owner and by staff
- [x] [inspect] The report names the owner field allowlist and confirms it matches the website's
