# 11: Fidelity gate: donate and claim screens against the committed design

**What to build:** A verification pass, adding no code and patching nothing, that screenshots the
changed surfaces — `/donate` and `/profile/claim-supporter` — in both orientations and compares
each element against its committed target: `docs/design/2026-12-21-buymeacoffee-migration.md`
§A and §B, with the values fixed by `docs/brand-guidelines.md` §1.1, §3.1–§3.5, §6.2–§6.4 and
§10. The report carries a per-element match/deviation table with screenshot paths; every
deviation either cites the criterion or rule that requires it or is filed as a finding against
its owning ticket (08 for `/donate`, 09 for `/profile/claim-supporter`). Any surface the design
does not define is reported as under-specified with what was derived and who owns closing it,
not as a failure.

**Type:** test

**Blocked by:** 08, 09

**Group:** solo

**Builds on:** `docs/design/2026-12-21-buymeacoffee-migration.md` §A and §B,
`docs/brand-guidelines.md` §1.1, §3.1–§3.5, §6.2–§6.4, §10,
`docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Design).

**Seams:** None — inspection artefact only. Catches visual deviation from the committed design;
does not assert behaviour (behaviour is covered by the seams of 06, 08 and 09).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/141
**Tracker state:** done
**Status:** done

- [x] [inspect] Screenshots of `/donate` and `/profile/claim-supporter` are captured in both
  orientations, and the report names each screenshot path.
- [x] [inspect] A per-element match/deviation table compares each surface against its design
  note section and rule IDs, measuring the quoted values rather than describing impressions;
  every deviation cites a rule/criterion or is filed as a finding against ticket 08 or 09.
- [x] [inspect] Under-specified surfaces (anything the design does not define) are listed with
  what was derived and the project owner as owner; no code is changed by this ticket.
