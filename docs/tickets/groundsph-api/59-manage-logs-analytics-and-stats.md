# 59: Manage: logs, analytics and system statistics

**What to build:** An admin reads the audit log, its statistics and its export, and reads site-wide
analytics and system statistics.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-owner-admin-surface.md` (Manage — logs,
analytics, flags, system), `GLOSSARY.md`.

**Seams:** the auth guard boundary. Catches a moderator reading the audit log, and a log entry written by
a client. Misses the analytics queries' performance.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/99
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Only an admin reaches the audit log, its statistics and its export
- [ ] [test] No endpoint accepts an audit entry; entries are written by the server as a side effect of a
  privileged action
- [ ] [test] A privileged action writes an entry naming the actor, the entity and what changed
- [ ] [test] The log pages with a stable cursor and its filters work
- [ ] [test] Site analytics and system statistics return the same figures the website reports
- [ ] [inspect] The report names the audit entry written by one privileged action it exercised
