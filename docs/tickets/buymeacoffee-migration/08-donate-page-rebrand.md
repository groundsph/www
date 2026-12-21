# 08: Donate page rebrand to Buy Me a Coffee

**What to build:** The `/donate` page's featured card becomes a Buy Me a Coffee card in the house
palette, linking to `https://buymeacoffee.com/adrianbonpin`, with the exact surface, icon tile,
callout pill, copy and primary action button fixed by the design note. The Ko-fi branding,
Ko-fi colours and "Grounds Supporter" wording are gone from the card. The page header, QRPh card,
GCash card, "Why we need your support" grid and thank-you note are unchanged.

**Visual target:** `docs/brand-guidelines.md` **§1.1**, **§3.1**, **§3.2**, **§3.3**, **§3.4**,
**§3.5**, **§6.2**, **§6.3**, **§6.4**, **§10**; `docs/design/2026-12-21-buymeacoffee-migration.md`
§A, **Option house-palette-only** (the chosen option; using Buy Me a Coffee brand yellow
`#FFDD00`/`#0D0C22` was not chosen, and `#FF5E5B`/`#29ABE0` are retired legacy colours). Quoted
values: card container `bg-tertiary border-2 border-primary/30 rounded-xl p-6 relative overflow-hidden`;
callout pill `absolute top-3 right-3 flex items-center gap-1.5 bg-primary/90 text-background text-xs font-semibold px-2.5 py-1 rounded-full` with `Award` at `w-3.5 h-3.5` and text `Earn Supporter Badge`;
icon tile `w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center` with `Coffee` at `w-6 h-6 text-primary`;
heading `Buy Me a Coffee`; subtitle `One-time or monthly support`;
description `Support on Buy Me a Coffee to become a GroundsPH Supporter! You'll receive a special badge on your profile and help keep the platform running.`;
tip box `bg-text/5 border border-text/10 rounded-lg p-3 mb-4` with copy `💡 Tip: Use the same email as your GroundsPH account for automatic badge linking. Already donated? Claim your badge here` (link `/profile/claim-supporter`, `text-primary hover:underline`);
action button `inline-flex items-center gap-2 bg-primary text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-primary/90 transition-colors`, leading `Coffee` `w-4 h-4`, label `Support on Buy Me a Coffee`, trailing `ExternalLink` `w-4 h-4`, link target `_blank` rel `noopener noreferrer`.

**Type:** feature

**Blocked by:** None (can start immediately)

**Group:** A

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md`, `GLOSSARY.md`
(**Support platform**, **GroundsPH Supporter badge**), `docs/brand-guidelines.md` rules above,
`docs/design/2026-12-21-buymeacoffee-migration.md` §A, and the repository icon rule (dim Lucide
icons with `opacity-*`, never a slash-alpha text colour).

**Seams:** Donate page render — catches card copy, link destination/attributes and absence of
Ko-fi copy and legacy colours; misses visual judgement (bound by the design note and the fidelity
gate).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/137
**Tracker state:** done
**Status:** done

- [x] [test] The donate page renders the Buy Me a Coffee card with heading `Buy Me a Coffee`, the
  `Earn Supporter Badge` callout, the description carrying `GroundsPH Supporter`, and the action
  link to `https://buymeacoffee.com/adrianbonpin` labelled `Support on Buy Me a Coffee` with
  `target="_blank"` and `rel="noopener noreferrer"`.
- [x] [test] The rendered page contains no `Ko-fi`, no `Grounds Supporter` and none of the legacy
  colours `#FF5E5B` / `#29ABE0` or their gradient classes.
- [x] [test] The tip link to `/profile/claim-supporter` remains present; the QRPh and GCash cards,
  header, why-support cards and thank-you note are unchanged.
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket
