# 09: Claim page rebrand to Buy Me a Coffee

**What to build:** The `/profile/claim-supporter` page and its claim form are rebranded to Buy Me
a Coffee per the design note: page metadata description, header paragraph, already-supporter
success copy, email label, placeholder, helper text, primary submit button styling and footer
link text. The form continues to submit the entered email through the claim action. Ko-fi wording
and the legacy button colour are gone.

**Visual target:** `docs/brand-guidelines.md` **§1.1**, **§3.1**, **§3.4**, **§3.5**, **§6.2**,
**§6.3**, **§10**; `docs/design/2026-12-21-buymeacoffee-migration.md` §B, **Option house-palette-only**
(the chosen option; Buy Me a Coffee brand yellow and Ko-fi `#FF5E5B` were not chosen). Quoted
values: metadata description `Link your Buy Me a Coffee donation to receive your GroundsPH Supporter badge`;
header paragraph `Already donated on Buy Me a Coffee? Link your donation to receive your badge.`;
already-supporter copy `Your profile already shows the GroundsPH Supporter badge.`;
new-claim copy `Thank you for your support! Your badge is now visible on your profile.` (unchanged);
label `Buy Me a Coffee Email Address`; placeholder `your-email@example.com`;
helper `Enter the email you used when donating on Buy Me a Coffee`;
submit button `w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:bg-text/20 text-white disabled:text-text/40 font-semibold px-5 py-3 rounded-lg transition-colors`
with label `Claim My Badge`; footer link `Support GroundsPH on Buy Me a Coffee` → `/donate`.

**Type:** feature

**Blocked by:** None (can start immediately)

**Group:** A

**Builds on:** `docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md`, `GLOSSARY.md`
(**Support platform**, **GroundsPH Supporter badge**), `docs/brand-guidelines.md` rules above,
`docs/design/2026-12-21-buymeacoffee-migration.md` §B, and the repository icon rule (dim Lucide
icons with `opacity-*`, never a slash-alpha text colour).

**Seams:** System claim page render — catches updated metadata, copy, label/placeholder/helper,
button classes and submit wiring; misses visual judgement (bound by the design note and the
fidelity gate).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/138
**Tracker state:** done
**Status:** done

- [x] [test] The claim page metadata description matches `Link your Buy Me a Coffee donation to
  receive your GroundsPH Supporter badge`, and the rendered page shows the new header paragraph,
  the `Buy Me a Coffee Email Address` label, the `your-email@example.com` placeholder, the helper
  text and the footer link `Support GroundsPH on Buy Me a Coffee`.
- [x] [test] The success state for an already-supporter shows `Your profile already shows the
  GroundsPH Supporter badge.`.
- [x] [test] The rendered page and its component contain no `Ko-fi` or `Grounds Supporter` text
  and no `#FF5E5B` class; the submit button carries the primary button classes from the target.
- [x] [test] Submitting the form still calls the claim action with the entered email.
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket
