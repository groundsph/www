# 10: Documentation, changelog and brand-guideline closure

**What to build:** The repository documentation and its guards tell the truth about the migrated
integration: the README webhook section points at the API route and the environment tables
replace the Ko-fi token with the API-only `BMC_WEBHOOK_SIGNING_SECRET`; `.env.example` carries
the new placeholder; the API inventory and changelog record the new inbound route, the claim field
change and the owner-approved removal of the Ko-fi route and `kofi_email`; the brand guidelines
close the badge-rename gap and note the legacy colour removal; the brand-usage test's old-name
whitelist entry is removed now that no scanned source carries it.

**Type:** docs

**Blocked by:** 04, 07, 08, 09

**Group:** solo

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Docs &
Communication, Migration & Rollback), `GLOSSARY.md`, `docs/brand-guidelines.md` §3.4 and §12 gap
8. From merged tickets: the API webhook route and claim fields (02, 04), the removed System
Ko-fi route (07), the rebranded donate and claim pages (08, 09), the badge rename (01).

**Seams:** Documentation and guard tests — catches stale references and the brand-usage whitelist;
misses runtime behaviour.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/145
**Tracker state:** done
**Status:** done

- [x] [inspect] `README.md` documents the webhook at the API route only, lists
  `BMC_WEBHOOK_SIGNING_SECRET` as API-only, removes `KOFI_WEBHOOK_VERIFICATION_TOKEN`, and the
  directory mention no longer claims System Ko-fi webhooks.
- [x] [inspect] `.env.example` replaces the Ko-fi token with an empty
  `BMC_WEBHOOK_SIGNING_SECRET` placeholder marked API-only.
- [x] [inspect] `docs/api-inventory.md` reflects the removed System Ko-fi webhook, the delegated
  claim action, the added API Buy Me a Coffee route and the updated claim contract.
- [x] [inspect] `docs/api-changelog.md` records the new inbound route, the claim body field
  change, and the removal of the Ko-fi route and `kofi_email` as owner-approved removals (not a
  deprecation).
- [x] [inspect] `docs/brand-guidelines.md` marks gap 8 resolved (badge renamed **GroundsPH
  Supporter** with existing holders kept) and records `#FF5E5B` removed from the donate and claim
  screens.
- [x] [test] `utils/__tests__/brand-usage.test.ts` no longer whitelists `Grounds Supporter` and
  the full suite passes.
- [x] [test] `api/openapi.json` matches its generator (`openapi:check` passes) after the API
  changes from 02 and 04.
- [x] [inspect] The report lists every document changed with the exact replacement made.
