# 58: Manage: users, roles and regions

**What to build:** An admin lists people, assigns roles, assigns the regions a moderator may act in, and
deletes an account — and a moderator cannot escalate their own privileges.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — badges,
featured, users, Constraints), `docs/adr/0005-profiles-collapse-into-better-auth-user.md`, `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches a moderator assigning themselves a role, a role outside the
four allowed values, and a deletion without confirmation. Misses the account-deletion behaviour, which
the iOS ticket owns.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/98
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Only an admin reaches every endpoint in this ticket
- [ ] [test] A role assignment outside the four allowed values is refused
- [ ] [test] A moderator cannot change their own role or their own regions
- [ ] [test] Assigning regions changes what a moderator can reach immediately
- [ ] [test] Deleting an account requires a confirmation and writes an audit entry
- [ ] [test] The people list and the staff list page with a stable cursor
- [ ] [inspect] The report names the audit entry written for a role change
