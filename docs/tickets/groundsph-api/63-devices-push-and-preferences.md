# 63: Devices, push tokens and notification preferences

**What to build:** A client registers its device and push token, keeps them current across reinstalls and
restores, and a person chooses which notifications they receive.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Devices and push),
`GLOSSARY.md`.

**Seams:** the HTTP surface and the auth guard boundary. Catches a duplicated device after a token
change and a token that should have been pruned. Misses the push service's own delivery.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/103
**Tracker state:** blocked
**Status:** ready

- [ ] [test] Registering the same device with a new token updates the record rather than creating a second
- [ ] [test] A widget push token is registered separately from the notification token
- [ ] [test] A person reads and changes their notification preferences, and a disabled type is not sent
- [ ] [test] Deleting a device removes its tokens
- [ ] [test] An invalid token reported by the push service is pruned
- [ ] [test] A notification payload carries a structured deep link, never a URL for the client to parse
- [ ] [inspect] The report names the collapse identifier used so a burst of events becomes one
  notification
