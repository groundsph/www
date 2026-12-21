# Buy Me a Coffee migration

**Spec:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md`
**Baseline:** ec8be6e636821612495dcb4bc6faffdcf646c30d
**Branch:** feat/buymeacoffee-migration
**Spec issue:** https://git.ranio.xyz/groundsph/www/issues/134

## Graph

| Ticket | Group | Blocked by | Delivers |
|---|---|---|---|
| 01 Additive supporter ledger schema and GroundsPH Supporter badge migration | solo | — | Provider-neutral ledger columns, webhook-event ledger, enum value, badge renamed with holders re-pointed, badge lookups switched |
| 02 API Buy Me a Coffee webhook: verify, record one-time donations and grant status | B | 01 | Signed webhook ingestion with dedupe, one-time payment recording and supporter grant, Ko-fi route removed, OpenAPI regenerated |
| 03 API webhook: memberships, recurring donations, refunds and cancellations | C | 02 | Recurring expiry from period end plus grace, monotonic renewal, immediate refund revocation, paid-through cancellation |
| 04 API claim routes on the provider-neutral ledger | C | 02 | Ownership-checked `email`/`bmc_email` claim with race-safe linking, recompute and badge, OpenAPI regenerated |
| 05 API entitlement vocabulary and account export fields | B | 01 | `buymeacoffee` source accepted, historical `kofi` readable, export carries provider and external transaction id |
| 06 System claim action delegates to the deployed API | A | — | System claim action forwards cookie and email to the API and maps the result, no local ledger or badge logic |
| 07 Remove the System Ko-fi webhook, module and env references in code | solo | 02, 03, 06 | System carries no Ko-fi webhook route or utility module; ingestion lives in the API |
| 08 Donate page rebrand to Buy Me a Coffee | A | — | `/donate` shows the house-palette Buy Me a Coffee card linking to `buymeacoffee.com/adrianbonpin` |
| 09 Claim page rebrand to Buy Me a Coffee | A | — | `/profile/claim-supporter` copy, labels, button and metadata rebranded |
| 10 Documentation, changelog and brand-guideline closure | solo | 04, 07, 08, 09 | README, `.env.example`, API inventory and changelog, brand guidelines gap closed, whitelist cleared |
| 11 Fidelity gate: donate and claim screens against the committed design | solo | 08, 09 | Screenshot comparison of both changed screens against the design note and brand rules |

## Merge groups

- A = {06, 08, 09} — mutually unblocked, frontier-concurrent, module-disjoint (System claim
  action and its action test; donate page and its test; claim page component and its test).
- B = {02, 05} — both unblocked by 01; API inbound/OpenAPI versus API entitlements and account.
- C = {03, 04} — both unblocked by 02; API inbound event branches versus API claim routes and
  OpenAPI.
- 01, 07, 10, 11 run solo.

## Design inputs

| Input | Fixes | Where |
|---|---|---|
| `docs/brand-guidelines.md` | rules — colour tokens (§3.1), opacity ladder (§3.2), functional colour (§3.3), legacy colours (§3.4), colour rules (§3.5), radius (§6.2), buttons (§6.3), surfaces (§6.4), accessibility (§10), naming (§1.1), gap 8 (§12); cited by section ID | `docs/brand-guidelines.md` |
| `docs/design/2026-12-21-buymeacoffee-migration.md` | composition — §A `/donate` Buy Me a Coffee card; §B `/profile/claim-supporter`; §C copy-only badge display name. Chosen options recorded: house palette only (no BMC yellow, no `#FF5E5B`/`#29ABE0`), layout retained, committed note not a rendered mockup | `docs/design/2026-12-21-buymeacoffee-migration.md` |

Both committed and binding. The fidelity gate (ticket 11) is included; it is not skipped.
End-to-end browser testing is OPTED-OUT per the spec; unit tests cover the UI and routes.

## Notes

- No temporary capability gap is created: ticket 07 removes the System Ko-fi ingestion only after
  the API Buy Me a Coffee ingestion (02, 03) and the delegated claim action (06) have merged.
- Ticket 01's badge lookup switch and ticket 10's brand-usage whitelist removal are sequenced so
  the brand test passes at every step.
**Spec state:** done
