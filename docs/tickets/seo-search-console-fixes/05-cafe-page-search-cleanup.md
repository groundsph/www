# 05: Cafe page search cleanup

**What to build:** Cafe titles keep their intent words on mobile, structured data is valid, no page emits `keywords`, and a cafe with no available menu items is never advertised as having a menu.

**Visual target:** `docs/brand-guidelines.md` §4.2, §6.4. Composition is the existing empty-menu box, unchanged (`bg-tertiary/30 p-8 rounded-xl text-center space-y-4`, text `text-text/50`, two buttons); only its text changes. No mockup section covers the cafe page.

**Type:** bug

**Blocked by:** None (can start immediately)

**Group:** B

**Stage:** 1

**Builds on:** `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md`, `GLOSSARY.md`, `docs/brand-guidelines.md`. Existing: `buildCafeTitle`, `buildCafeJsonLd` and `buildMenuMetadata` in `utils/seo/cafe-seo.ts`; `buildMetadata` in `utils/seo/landing-metadata.ts`.

**Seams:** SEO builders (catches output; misses Google's reading) and the rendered cafe page (catches empty state and links).

**Tracker:** https://git.ranio.xyz/groundsph/www/issues/165
**Tracker state:** done
**Status:** done

- [x] [test] Cafe titles end `— Menu, Hours & Reviews` with no `| GroundsPH`; the city is still included only when the title stays within the existing length budget
- [x] [test] No metadata from the layout, cafe page, catalogue or city pages contains `keywords`
- [x] [test] `amenityFeature` contains only objects, never `false` or `null`
- [x] [test] `hasMenu` is present only with at least one available menu item
- [x] [test] With no available item, both cafe-page empty states read "Know what they serve? Add the menu.", keep the Suggest and Scan buttons, and render no `/menu` link
- [x] [test] An empty menu page stays `noindex`
- [x] [inspect] A Rich Results Test or schema validator run on the built cafe page JSON-LD reports no errors
- [x] [inspect] **Matches its `Visual target` element for element** in both orientations: the report
  carries a per-element match/deviation table with screenshot paths, and every deviation cites the
  criterion or rule that requires it, or is filed as a finding against its owning ticket

Report each closed criterion with the test that verified it or the artefact inspected. A changed test expectation names the test and derives the new value from the spec. Unticked criteria carry a reason and the closing ticket.

## Findings from 08

- **05-F1 (documented deviation):** the quoted empty-menu class list
  `bg-tertiary/30 p-8 rounded-xl text-center space-y-4` describes the desktop empty-menu state
  only; the mobile composition is `div.space-y-4 > div.text-center py-8 text-text/50
  bg-tertiary/30 rounded-xl` with the two buttons outside the box. This ticket requires the
  existing composition unchanged except its text, so the mobile state is kept as-is and the
  quote covers desktop only. See
  `docs/tickets/seo-search-console-fixes/08-stage-1-design-check/report.md` (Surface 2 and
  Findings filed against owning tickets).
