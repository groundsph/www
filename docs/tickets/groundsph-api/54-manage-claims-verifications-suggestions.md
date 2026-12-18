# 54: Manage: claims, verifications, mall verifications, suggestions, menu suggestions

**What to build:** Staff review the queues of ownership claims, verification requests, mall
verifications, cafe edit suggestions and menu suggestions, and approve or reject each — and an approval
applies only the fields it is allowed to change.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — queues,
Constraints), `docs/adr/0003-menu-writes-are-trusted-by-role.md`, `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches a moderator writing ownership, verification or publication
fields through an approval, and a batch approved item by item. Misses the notifications a decision sends.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/94
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Approving a suggestion applies only fields from a closed allowlist; a payload containing
  ownership, verification, publication or claim fields is refused rather than written
- [ ] [test] A menu suggestion batch is approved or rejected as one decision, not item by item
- [ ] [test] A moderator is refused a queue item outside their assigned regions
- [ ] [test] Approving a claim transfers ownership and records the decision
- [ ] [test] Proof documents are readable only through a short-lived signed address issued to staff
- [ ] [test] A non-staff caller is refused every endpoint in this ticket
- [ ] [inspect] The report names the approval field allowlist
