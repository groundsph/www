# 01: Additive supporter ledger schema and GroundsPH Supporter badge migration

**What to build:** The supporter ledger gains its provider-neutral fields (provider, external
transaction id, period end, per-payment expiry contribution, lifetime flag, revocation time) with
legacy rows reading as Ko-fi, a webhook-event ledger table exists keyed by provider event id, the
entitlement source enum accepts `buymeacoffee`, and the stored badge is renamed to **GroundsPH
Supporter** with every existing holder re-pointed so nobody loses it. Every lookup of the badge
across both services uses the new name, and the daily expiry sweep removes the new badge for
expired supporters while leaving lifetime supporters alone. Existing Ko-fi rows, statuses and
awarded badges remain intact; no existing column or row is dropped or rewritten.

**Visual target:** `docs/design/2026-12-21-buymeacoffee-migration.md` §C and
`docs/brand-guidelines.md` **§1.1**: the displayed badge name is `GroundsPH Supporter` wherever a
supporter badge is shown (profile, community, admin views). The chip composition itself is
unchanged and not defined by the design note (existing surface; owner project owner — under-specified
for redesign, not for this copy change). The chosen option is a copy-only badge rename; no layout
or colour change.

**Type:** chore

**Blocked by:** None (can start immediately)

**Group:** solo

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Schema, Badge
migration), `GLOSSARY.md` (**GroundsPH Supporter badge**, **Supporter payment**, **Support
platform**), `docs/brand-guidelines.md` §1.1 and §12 gap 8,
`docs/design/2026-12-21-buymeacoffee-migration.md` §C, `docs/adr/0007-supporter-payments-are-provider-neutral.md`.

**Seams:** Daily expiry sweep (`checkSubscriptions`) — catches expiry clearing supporter status and
removing the **GroundsPH Supporter** badge by name, lifetime never swept; misses scheduler
configuration. Migration/schema — catches columns, enum value, badge row, re-point and
idempotency; misses production timing.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/135
**Tracker state:** done
**Status:** done

- [x] [test] The additive migration adds to `supporter_subscriptions`: `provider` (not null,
  default `'kofi'`), `external_transaction_id` (unique, nullable), `period_end_at`
  (timestamptz, nullable), `supporter_expires_at` (timestamptz, nullable), `is_lifetime`
  (boolean, not null, default false), `revoked_at` (timestamptz, nullable); relaxes
  `kofi_transaction_id` to nullable without modifying existing values; creates the webhook-event
  ledger table keyed on the provider event id with type, live mode, attempt and receipt time; adds
  `buymeacoffee` to `entitlement_source`. No destructive SQL (no drops, no rewrites, no deletes).
- [x] [test] The migration inserts a `badge_definitions` row named `GroundsPH Supporter` copying
  the old row's description, image, category, rarity and metadata; re-points every `user_badges`
  row from the old definition to the new one preserving `awarded_at` and `evidence_url`, skipping
  conflict rows where a user already holds the new definition; leaves the old definition row in
  place unreferenced. Re-running the migration is idempotent.
- [x] [test] The Drizzle schema type definitions expose the new columns and the migration has a
  journal entry so the API's migrator applies it; typecheck/build passes in both services.
- [x] [test] A pre-existing holder of the old-named badge ends up holding exactly one supporter
  badge, pointing at the `GroundsPH Supporter` definition.
- [x] [test] Every badge lookup in both services uses `"GroundsPH Supporter"`: System award logic
  and badge catalogue, System daily sweep, API badge rules, and the API claim repository. The
  daily sweep test proves an expired timed supporter loses `is_supporter` and the `GroundsPH
  Supporter` badge row, and a lifetime supporter (`supporter_expires_at` null) is never swept.
- [x] [test] Existing tests that seed or assert the old stored badge name are updated to the new
  name. The brand-usage whitelist entry for the old name stays in place for now because the donate
  and claim page copy still carries it until tickets 08 and 09.
- [x] [inspect] The report names the migration filename, its journal entry, and the exact lookup
  sites changed.
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket
