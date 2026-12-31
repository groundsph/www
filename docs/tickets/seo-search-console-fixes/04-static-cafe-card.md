# 04: Cafe card works without JavaScript

**What to build:** A server-rendered cafe card is visible and complete before any script runs, and looks the same as today's card.

**Visual target:** `docs/brand-guidelines.md` §3.1, §4.2, §5.2, §6.2, §6.4. `docs/design/2026-12-31-city-landing-mockup.html` card stack: the existing card unchanged, `rounded-xl border-2 border-text/5 shadow-lg`, image `rounded-2xl`, single column.

**Type:** refactor

**Blocked by:** None (can start immediately)

**Group:** B

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, `docs/brand-guidelines.md`, `docs/design/2026-12-31-city-landing-mockup.html` (card stack). Existing: `CafeCard` in `components/cafe/CafeCard.tsx` (its entrance fade starts at opacity 0).

**Seams:** server-rendered card markup (catches visibility and fields without JavaScript; misses hydration).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/164
**Tracker state:** done
**Status:** done

- [x] [test] Server-rendering the card yields no `opacity:0` and contains the name, address, price, rating, open state, amenities and a link to `/cafes/<slug>`
- [x] [test] The catalogue finder keeps its entrance animation and click behaviour
- [x] [test] Server markup does not depend on the current time in a way that causes a hydration mismatch for the open state
- [x] [inspect] There is one card composition, not a duplicated copy of the markup
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.

## Findings from 08

- **04-F1 (target-artefact conflict, documented deviation):** the mockup card stack shows compact
  `₱₱₱` while the shipped card renders spaced `₱ ₱ ₱` via `getPriceLevel`; the mockup card heading
  and surface classes (`text-xl md:text-2xl lg:text-3xl font-bold`, `bg-background border-2
  border-text/5`) differ from brand guidelines §4.2 and §6.4. This ticket's own target — the
  existing card unchanged, matching the mockup card stack — governs, so the shipped card is
  compliant as a documented deviation. See
  `docs/tickets/seo-search-console-fixes/08-stage-1-design-check/report.md` (Surface 1 and
  Findings filed against owning tickets).
