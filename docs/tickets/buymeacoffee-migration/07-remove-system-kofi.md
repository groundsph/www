# 07: Remove the System Ko-fi webhook, module and env references in code

**What to build:** The Next.js System no longer carries any Ko-fi payment code: the Ko-fi webhook
route (POST and GET) is gone, its Ko-fi utility module is deleted, and no System source reads
`KOFI_WEBHOOK_VERIFICATION_TOKEN`. The System's cutover test that exercised the Ko-fi webhook is
removed, while its scheduled-sweep section stays. Supporter payment ingestion is supplied by the
API (merged in 02 and 03 before this ticket) and the System claim action already delegates to the
API (06), so no capability becomes unavailable and no temporary gap is created.

**Type:** chore

**Blocked by:** 02, 03, 06

**Group:** solo

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (boundaries, Ko-fi
removal), `GLOSSARY.md` (**Support platform**). From merged ticket 02/03: the API Buy Me a Coffee
webhook route replacing Ko-fi ingestion. From merged ticket 06: the System claim action no longer
importing the Ko-fi module.

**Deletion inventory (everything that dies and its re-homing):**
- System Ko-fi webhook route (POST ingestion, GET status probe) — ingestion re-homed by the API
  webhook (tickets 02/03); the GET status probe has no successor and no consumer, because the Buy
  Me a Coffee dashboard points at the API.
- System Ko-fi utility module (payload/shop/shipping types, token verifier, payload parser, amount
  parser, supporter qualification, Discord formatter, expiry constants/calculator, lifetime
  helper) — expiry and qualification re-homed by the API supporter logic (02/03); Discord
  notification re-homed by the API notification (02).
- Tests asserting the Ko-fi webhook flow — re-homed by the API webhook tests (02/03).
- Tests' Ko-fi token/claim fixtures — claim action fixtures already replaced in 06.

**Seams:** System Ko-fi route absence — catches that `/api/webhooks/kofi` POST and GET no longer
exist and no System module imports the Ko-fi module; misses the API behaviour covered in 02/03.

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/144
**Tracker state:** done
**Status:** done

- [x] [test] `POST` and `GET` on `/api/webhooks/kofi` are no longer served (404), and the Ko-fi
  route and utility module files no longer exist; no System source imports the Ko-fi module.
- [x] [test] No System source (app, components, utils, lib, hooks) reads
  `KOFI_WEBHOOK_VERIFICATION_TOKEN`.
- [x] [test] The cutover test no longer covers the Ko-fi webhook; its scheduled expiry sweep
  section still passes against the **GroundsPH Supporter** badge name.
- [x] [test] The full System test suite and lint pass after the deletion.
- [x] [inspect] The report carries the deletion inventory with each item's re-homing ticket and
  states that no capability was left unavailable (API ingestion merged first).
