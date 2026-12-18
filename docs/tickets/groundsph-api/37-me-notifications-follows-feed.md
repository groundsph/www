# 37: `me`: notifications, follows and the feed

**What to build:** A signed-in person reads their own notifications, marks them read, follows and
unfollows people, answers follow requests, and sees a feed of check-ins from the people they follow.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-public-surface.md` (`me`, `users`), `GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a notification list scoped to a
caller-supplied identifier, and a follow that bypasses a private profile. Misses the notification
delivery path.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/81
**Tracker state:** blocked
**Status:** ready

- [ ] [test] A person reads only their own notifications; no endpoint accepts a user identifier for them
- [ ] [test] Marking one notification read and marking all read both work, and the unread count agrees
- [ ] [test] Following a private profile creates a request rather than a follow
- [ ] [test] A person accepts and declines a follow request, and the counts agree
- [ ] [test] The feed contains check-ins from followed people only and excludes **Test cafes**
- [ ] [inspect] The report names how the feed groups check-ins and confirms it matches the website
