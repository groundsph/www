# 68: Entitlements and the App Store webhook

**What to build:** A purchase made in the app can be attached to an account later, and the store's
server notifications are accepted only when they are genuine — even though the app launches with no
in-app purchase.

**Type:** feature

**Blocked by:** 20

**Builds on:** `docs/superpowers/specs/2026-12-11-api-ios-capabilities.md` (Entitlements), `GLOSSARY.md`.

**Seams:** the webhook endpoint and the entitlement read. Catches a forged notification and a purchase
that cannot be tied to an account. Misses the store's own behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/106
**Tracker state:** blocked
**Status:** ready

- [ ] [test] An entitlement records its source, its product, its expiry and its revocation
- [ ] [test] A purchase made before sign-in is attached to the account through the account token
- [ ] [test] A store notification with an invalid signature is refused
- [ ] [test] A replayed notification does not extend an entitlement twice
- [ ] [test] A revoked or expired entitlement is reflected in the read
- [ ] [test] Supporter status purchased outside the app is readable but not purchasable through the API
- [ ] [inspect] The report names the signature verification the webhook performs
