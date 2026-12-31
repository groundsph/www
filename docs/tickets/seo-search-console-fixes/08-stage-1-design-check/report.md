# 08: Stage 1 design check — report

**Type:** test (inspection only; no application code changed)
**Stage:** 1
**Surfaces:** the cafe card on `/cafes`; the desktop and mobile empty-menu states on `/cafes/stage-08-fixture-cafe`.
**Targets:** `docs/design/2026-12-31-city-landing-mockup.html` (card stack), `docs/brand-guidelines.md` §3.1, §4.2, §5.1, §5.2, §6.2, §6.4, ticket 04 Visual target, ticket 05 Visual target, `docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md` §Design.

## Provenance

| Run | Commit | Worktree | Build / serve | Viewports |
|---|---|---|---|---|
| Before | `83b034a799f713906e1fa98446da419477b58e98` | `/tmp/www-seo-wt/before-08` (detached) | `bun install --frozen-lockfile`; `bun run build`; `bunx next start -p 3106 -H 127.0.0.1` | 390×844 portrait, 1440×900 landscape |
| After | `0f8d729ea4c743c6468a4860c1e9f37fffbaaba3` (integration tip at dispatch; includes 04, 05 and 06) | `/private/tmp/www-seo-wt/ticket-08` | `bun install --frozen-lockfile`; `bun run build`; `bunx next start -p 3107 -H 127.0.0.1` | 390×844 portrait, 1440×900 landscape |

- Both servers ran on `127.0.0.1` ports **3106** (before) and **3107** (after); neither used port 3000. Both were stopped after capture.
- All browser captures used **headless** agent-browser Chromium with an explicit `--session` (`seo08-*`); no `--headed`, no `HEADED` env, no shared/auto-connected profile.
- `/cafes` was captured with the finder search filled with `Stage 08 Fixture Cafe`, so the card stack screenshot shows the fixture card alone. The card entrance animation was allowed to settle; the after/before card computed `opacity` at capture time was `1` (before uses `motion.a` on `/cafes`, after is plain server-rendered `a`; at rest both are `1`).
- The analytics notice was dismissed before capture. Screenshots are viewport captures (`*-portrait-390x844.png`, `*-landscape-1440x900.png`) plus element crops (`*-crop*.png`).
- At 390 px only the mobile layout exists (`section.md:hidden`); at 1440 px only the desktop layout exists (`section#desktop-body.hidden.md:grid`). The portrait/landscape pair therefore exercises both empty-menu states and both orientations; the hidden counterpart was not forced visible with CSS overrides.
- The fixture was visited from the shared `gph-dev` database (`.env.local` `DATABASE_URL`, port `6001/dev`); the commented prod URL was never used.

## Fixture rows seeded (shared `gph-dev`)

Left in place for reuse by later browser checks; no existing probe rows were touched.

| Table | Row | Key fields |
|---|---|---|
| `cafes` | id `08000000-0000-4000-8000-000000000008`, slug `stage-08-fixture-cafe`, name `Stage 08 Fixture Cafe` | `is_published = true`, `is_active = true`, `is_test = false`, `is_verified = false`, `is_hidden_gem = false`, `is_chain = false`, `price_level = premium`, `coffee_style = artisan`, `thumbnail = NULL` (resolves to the branded placeholder), address `12 Mabini Street, Cebu City`, `Cebu City / Cebu / Central Visayas`, all days `08:00–22:00`, `has_wifi = true`, `has_sockets = true`, `has_parking = true`, `is_work_friendly = true`, specialty `[specialty_coffee, pastries, brunch]`, tags `[cozy, minimalist, modern]` |
| `cafe_menu_items` | none for the fixture | **0 rows** — an empty menu is required so the pre-04/05 code also renders its empty-menu state; a temporary unavailable row was seeded for the first pass and deleted (see note below) |

Note: the shared DB already contained unrelated probe cafes (`existing-7d0dfd7a…` and `existing-515ec151…`, plus a later `menu-test-…` row created by another run); they were excluded by the search filter and left untouched. The fixture's temporary unavailable menu item (`08000000-0000-4000-8000-000000000108`) was deleted so both "before" and "after" render the empty-menu branch; with only an unavailable item the before code (`menuItems.length > 0`) renders the menu-preview branch instead of an empty state, while after renders the new empty state. That behavioural difference is covered by 05's test seam, not this visual pass.

## Screenshot index

| Surface / state | Before (83b034a7) | After (0f8d729e) |
|---|---|---|
| Cafe card on `/cafes`, portrait 390×844 | `before-card-portrait-390x844.png`, `before-card-crop-portrait.png` | `after-card-portrait-390x844.png`, `after-card-crop-portrait.png` |
| Cafe card on `/cafes`, landscape 1440×900 | `before-card-landscape-1440x900.png`, `before-card-crop-landscape.png` | `after-card-landscape-1440x900.png`, `after-card-crop-landscape.png` |
| Cafe page — mobile empty-menu state (portrait 390×844) | `before-menu-mobile-portrait-390x844.png`, `before-menu-mobile-crop.png` | `after-menu-mobile-portrait-390x844.png`, `after-menu-mobile-crop.png` |
| Cafe page — desktop empty-menu state (landscape 1440×900) | `before-menu-desktop-landscape-1440x900.png`, `before-menu-desktop-crop.png` | `after-menu-desktop-landscape-1440x900.png`, `after-menu-desktop-crop.png` |

All paths above are in this report directory (`docs/tickets/seo-search-console-fixes/08-stage-1-design-check/`).

Text change verified in the screenshots and DOM:

- Mobile empty state: before `No menu items available` → after `Know what they serve? Add the menu.`
- Desktop empty state: before `No menu items available yet` → after `Know what they serve? Add the menu.`
- Both states keep the two controls: `Log an Item` (the `SuggestMenuItemButton`) and `Scan Menu` (the `MenuOcrScanButton`). No `/menu` link is rendered in either empty state.

## Surface 1 — cafe card on `/cafes`

### Target

- Ticket 04 Visual target: "`docs/design/2026-12-31-city-landing-mockup.html` card stack: the existing card unchanged, `rounded-xl border-2 border-text/5 shadow-lg`, image `rounded-2xl`, single column"; brand guidelines §3.1, §4.2, §5.2, §6.2, §6.4.
- Mockup card stack markup (`docs/design/2026-12-31-city-landing-mockup.html`): `div.flex.flex-col > div.pb-6 > a.py-4.px-6.bg-background.rounded-xl.border-2.border-text/5.flex.flex-col-reverse.md:flex-row.gap-4.md:gap-0.group.shadow-lg.shadow-black/10`.

### Per-element table (after vs target; before noted)

Measured computed values are from the after production build at 1440×900 unless noted.

| Element | Target (artefact / rule) | After shipped (measured) | Before (83b034a7) | Verdict / basis |
|---|---|---|---|---|
| List stacking (`#cafes-list` + per-card wrapper) | Mockup card stack: `flex flex-col`, each card in `div.pb-6` | `#cafes-list.flex.flex-col`; each card in `div.pb-6` (`after-card-crop-*.png`; viewport `after-card-*.png`) | Same wrappers | **Match.** Single-column card stack. |
| Card anchor | `py-4 px-6 bg-background rounded-xl border-2 border-text/5 flex flex-col-reverse md:flex-row gap-4 md:gap-0 group shadow-lg shadow-black/10`; ticket 04: `rounded-xl border-2 border-text/5 shadow-lg`, no `opacity:0` | `<a href="/cafes/stage-08-fixture-cafe" data-cafe-slug="stage-08-fixture-cafe">`; computed `background rgb(248,244,225)` = `#F8F4E1` (`background` §3.1), `border 2px` `text/5`, `border-radius 12px` (`rounded-xl` §6.2), shadow `0 10px 15px -3px rgb(0 0 0 / .1)` (`shadow-lg`), padding `16px 24px`; portrait `flexDirection: column-reverse`, landscape `row` | Same class string on `motion.a`; at rest computed styles identical after entrance fade (`opacity:1`) | **Match** composition/tokens/radius/shadow. Before is hidden at `opacity:0` before hydration; after is server-rendered visible — required by ticket 04 criterion, not a visual deviation. |
| Card surface vs §6.4 | §6.4 general row: `bg-tertiary` + `border-border`, `rounded-xl` | `bg-background` + `border-2 border-text/5` + `rounded-xl` (matches mockup and ticket 04 exact class string) | Same | **Deviation from general §6.4 rule**, required by the more specific ticket 04/mockup target ("existing card unchanged", `border-2 border-text/5`); filed as target-conflict finding **04-F1**. |
| Image panel | `flex-1 relative object-clip aspect-square md:aspect-auto`; image `object-cover rounded-2xl` | Wrapper exact classes; `<img class="object-cover rounded-2xl">`, computed `object-fit: cover`, `border-radius: 16px` (`rounded-2xl` §6.2); portrait square on top (`flex-col-reverse`), landscape right half (`md:flex-row`) | Same classes/geometry; image served unoptimized before (83b034a7 predates 06), after includes 06 optimizer `srcset` — visual output identical | **Match.** `rounded-2xl` per target; optimizer difference is 06, not a design deviation. |
| Text column / header row | Mockup: `flex-1 flex flex-col md:pr-24`; header `flex flex-row`; name/address column `flex flex-col flex-1` | Exact classes | Same | **Match.** |
| Cafe name (`h3`) | Mockup: `text-xl md:text-2xl lg:text-3xl font-bold flex flex-row gap-x-2 flex-wrap items-center`; §3.1 `text` espresso; §4.2 | Computed at 1440: `font-size 30px`, `font-weight 700`, color `rgb(84,51,16)` (`#543310`); classes exact mockup | Same | **Match** to mockup/ticket 04. The mockup size/weight differs from §4.2's general "Page / card heading `text-lg sm:text-xl font-semibold`" row; required by the specific mockup/"existing card unchanged" target; filed as target-conflict finding **04-F1**. |
| Address | `text-xs md:text-sm font-semibold text-text/60` | Exact classes; computed `14px`, `600`, `text/60` | Same | **Match.** |
| Price pill | Mockup classes `text-xs md:text-sm font-semibold text-background px-3 py-1 bg-secondary h-max rounded-full`; §3.1 secondary `#AF8F6F` | Exact classes; computed `background rgb(175,143,111)` = `#AF8F6F`, text `background` `#F8F4E1`, `border-radius` full; fixture text `₱ ₱ ₱` | Same classes and spaced text | **Deviation (pre-existing)**: mockup shows compact `₱₱₱`, shipped renders spaced `₱ ₱ ₱` via `getPriceLevel`; ticket 04 requires the existing card unchanged and `CafeCard.test.tsx` asserts `₱ ₱ ₱`. Filed as **04-F1**. |
| Meta row: star, rating, review count, roaster, coffee style, bullets, open badge | Mockup: `flex flex-row flex-wrap items-center gap-2 mt-2 text-xs md:text-sm`; star `w-4 h-4 fill-text text-text`; counts/meta `text-text/60`; bullets `text-text/30`; open badge `text-xs font-bold px-2 py-0.5 rounded-full bg-green-200/40 text-green-700`; §3.1/§4.2 | Exact classes. Fixture renders `N/A`, `(0 reviews)`, `• Artisan`, `Open \| Closes at 10:00 PM` in the green status badge; §3.3 green status allowed | Same classes; fixture values identical | **Match** composition and classes. Fixture values (`10:00 PM`) differ from the mockup's example data (`9:00 PM`); data values are not a design deviation. |
| Divider | `h-0.5 w-full bg-text/20 mt-1` | Exact classes | Same | **Match.** |
| Amenity icon row | Container `flex flex-row items-center gap-3 mt-3`; icons Lucide `w-4 h-4` 16 px (§5.2), currentColor (§5.1) | Container exact; three icons (`WiFi`, `Power Outlets`, `Parking`) `w-4 h-4`; wrapper classes `text-text opacity-70 hover:opacity-100 transition-[color,opacity]`; computed `color rgb(84,51,16)`, `opacity 0.7`, transition `color, opacity` | Container same; wrapper `text-text/70 hover:text-text transition-colors` (computed `color text/70`, opacity `1`) | **Match at rest** (0.7 dim). Class deviation from mockup's static wrapper (`text-text opacity-70`, no hover classes) and from before; **required** by the AGENTS.md Lucide rule (dim icons with `opacity-*`, never slash-alpha colour; swap colour+opacity on hover) and brand §5.1 (`currentColor`). Visually required fix for overlapping Lucide strokes. |
| Description | `text-sm font-semibold text-text mt-2` (§4.2 compact body) | Exact classes | Same | **Match.** |
| Specialty chips | Row `flex flex-row overflow-x-auto gap-1.5 mt-5`; chips `text-xs px-2 py-0.5 bg-primary/10 text-nowrap h-max font-semibold capitalize` | Exact classes; fixture renders `Specialty Coffee`, `Pastries`, `Brunch` | Same | **Match** mockup/ticket target. |
| Vibe tags | Row `flex flex-row overflow-x-auto gap-1.5 mt-3`; chips `text-xs px-2 py-0.5 bg-tertiary/20 shadow-inner text-nowrap font-semibold rounded-full text-text/80 h-max` | Exact classes; fixture renders `#cozy`, `#minimalist`, `#modern` | Same | **Match** mockup/ticket target. |
| `View Details` row | Mockup: `py-1 w-max flex flex-row items-center gap-2 font-semibold italic text-text/60 mt-4 transition-colors group-hover:text-text relative overflow-clip px-1` with arrow `w-4 h-4` | Exact classes; visible row matches mockup. Additional hover swipe overlay nodes (absolute `right-full` / `opacity-0` children) are present in both before and after, hidden at rest | Same | **Match at rest.** Hover overlay is not defined by the mockup (see under-specified). |
| Orientation | Portrait: image above text (`flex-col-reverse`); landscape: text left/image right (`md:flex-row`) | Verified in `after-card-portrait-390x844.png` and `after-card-landscape-1440x900.png`; before same at rest (`before-card-*.png`) | Same | **Match.** |

## Surface 2 — empty-menu states on a cafe page

### Target

- Ticket 05 Visual target: "`docs/brand-guidelines.md` §4.2, §6.4. Composition is the existing empty-menu box, unchanged (`bg-tertiary/30 p-8 rounded-xl text-center space-y-4`, text `text-text/50`, two buttons); only its text changes. No mockup section covers the cafe page."
- Ticket 05 criterion: with no available item, both cafe-page empty states read "Know what they serve? Add the menu.", keep the Suggest and Scan buttons, and render no `/menu` link.

### Desktop empty state (landscape 1440×900, `#desktop-body`)

| Element | Target / rule | After shipped (measured) | Before (83b034a7) | Verdict / basis |
|---|---|---|---|---|
| Single composition box | Ticket 05: `bg-tertiary/30 p-8 rounded-xl text-center space-y-4` | `div.bg-tertiary/30.p-8.rounded-xl.text-center.space-y-4`; computed `background` tertiary/30, `border-radius 12px`, `padding 32px`, `text-align center` (`after-menu-desktop-crop.png`) | Same box classes and values; old text | **Match.** Exact quoted class list. |
| Box surface vs §6.4 | §6.4 general: `bg-tertiary` + `border-border`, `rounded-xl` | `bg-tertiary/30 rounded-xl`, no border | Same | **Deviation from general §6.4 rule**, required by ticket 05's exact quoted composition (`bg-tertiary/30 ... rounded-xl`); cite ticket 05 Visual target. |
| Text | Ticket 05: text `text-text/50`; copy "Know what they serve? Add the menu." | `<p class="text-text/50">Know what they serve? Add the menu.</p>` inside box; computed `16px`, `400` (§4.2 body), `text/50` | `<p class="text-text/50">No menu items available yet</p>` | **Match** after criterion; only the text changed. |
| Two buttons | Ticket 05: two buttons kept (Suggest and Scan); inside the box with `space-y-4` | Inside box: `Log an Item` (`SuggestMenuItemButton` default) and `Scan Menu` (`MenuOcrScanButton` default); both render as `<a>` to `/auth?redirect=…` because visitor is signed out; no `/menu` link | Same two controls/classes inside box | **Match** composition/criteria. UI label is "Log an Item" for the Suggest control in both before and after; criterion's "Suggest" names the control. |
| Screen context | Brand §4.2/§6.4; cafe page otherwise has no mockup | `after-menu-desktop-landscape-1440x900.png` shows the Menu section heading `text-xl font-semibold`, box, Reviews below; surrounding cafe page not defined by an artefact | Same at rest (`before-menu-desktop-landscape-1440x900.png`) | Under-specified outside the box (not graded). |

### Mobile empty state (portrait 390×844, `section.md:hidden`, Menu tab selected)

| Element | Target / rule | After shipped (measured) | Before (83b034a7) | Verdict / basis |
|---|---|---|---|---|
| Wrapper + box composition | Ticket 05 quoted single box `bg-tertiary/30 p-8 rounded-xl text-center space-y-4`; also "Composition is the existing empty-menu box, unchanged ... only its text changes" | Outer `div.space-y-4`; inner box `div.text-center.py-8.text-text/50.bg-tertiary/30.rounded-xl`; computed `padding 32px 0px` (`py-8`), `border-radius 12px`, `text-align center`, background tertiary/30; buttons are a sibling `div.flex.justify-center.gap-3` **outside** the box (`after-menu-mobile-crop.png`) | Same wrapper, box classes, padding and button placement; old text | **Deviation from the quoted class list**; **required** by "composition ... unchanged, only its text changes" since before already used `py-8` + external buttons. Filed as **05-F1** (the quoted class list describes only the desktop state). |
| Box surface vs §6.4 | §6.4 general `bg-tertiary` + `border-border` | `bg-tertiary/30`, no border, `rounded-xl` | Same | **Deviation from general §6.4 rule**, required by ticket 05's quoted composition and "unchanged" criterion. |
| Text | Ticket 05: text `text-text/50`; copy "Know what they serve? Add the menu." | `<p>Know what they serve? Add the menu.</p>`; `text-text/50` is on the box and inherited by `p` (computed `16px`, `400`, `text/50`); visually identical to desktop | `<p>No menu items available</p>` with `text-text/50` on box | **Match** after criterion (copy and rendered colour/type); only the text changed. |
| Two buttons | Ticket 05: two buttons kept; no `/menu` link | `Log an Item` and `Scan Menu` as `<a>` to `/auth?redirect=…` in `flex justify-center gap-3`; no `/menu` link | Same controls, placement and classes | **Match** unchanged composition/criteria. |
| Screen context | Brand §4.2/§6.4; no mockup for cafe page | `after-menu-mobile-portrait-390x844.png` shows hero, tabs with Menu active, empty state, footer; surrounding cafe page not defined by an artefact | Same at rest (`before-menu-mobile-portrait-390x844.png`) | Under-specified outside the empty state (not graded). |

## Under-specified surfaces (reported, not graded)

| Surface | Why under-specified | Derived / owner |
|---|---|---|
| `/cafes` surrounding page (heading, `MiniSubmitCafeBanner`, search/filter/sort controls, chat button, analytics notice, skeleton/empty/error states) | Mockup is a city landing page; ticket 04's Visual target is the card stack/card composition only; brand guidelines give general tokens/patterns, not this page's composition | Shipped page unchanged; owner is ticket 13 (catalogue) / product owner if a target is needed. |
| Card hover/focus and entrance-motion states | Mockup card stack is static HTML; it has no hover/active markup. Before/after keep the hover overlay; after removes the entrance fade on `/cafes` per ticket 04. | Ticket 04 owns behavior/seam; visual target defines resting state only. |
| Cafe page outside the empty-menu state (hero, badges, tabs, details sidebar, map, reviews, discounts, footer) | Ticket 05 Visual target covers only the empty-menu box; no mockup section covers the cafe page | Existing composition unchanged; no artefact defines it. |
| Empty-menu button styles (`Log an Item`, `Scan Menu`) | Ticket 05 fixes composition as unchanged and brand §4.2/§6.4 do not prescribe these inline button classes; §6.3 patterns are not cited by 05 | Existing classes preserved; owner 05/later if a shared Button primitive is desired (brand §12 gap 4). |
| Mobile/desktop empty-menu layout selection | Breakpoint layout (`md:hidden` vs `hidden md:grid`) means each orientation shows one state; no target defines a mobile desktop-style box or vice versa | Reported rather than graded; see 05-F1 for the quoted-class mismatch. |

## Findings filed against owning tickets

| ID | Owning ticket | Finding | Evidence |
|---|---|---|---|
| **04-F1** | 04 | Target-artefact conflicts, not code changes introduced by 04: (a) mockup card stack shows compact `₱₱₱` while shipped `getPriceLevel` renders spaced `₱ ₱ ₱` (before = after; `CafeCard.test.tsx` asserts spaced); (b) mockup card title uses `text-xl md:text-2xl lg:text-3xl font-bold` and card surface `bg-background border-2 border-text/5`, which differ from brand §4.2's page/card heading row and §6.4's `bg-tertiary` + `border-border`. Ticket 04 explicitly requires "the existing card unchanged" and cites the mockup card stack, so the shipped card is compliant with the specific target. Reconcile mockup/brand general rules or accept as an explicit card exception. | `after-card-crop-*.png`, `before-card-crop-*.png`; computed card styles in Surface 1 table. |
| **05-F1** | 05 | The quoted empty-menu composition `bg-tertiary/30 p-8 rounded-xl text-center space-y-4` matches the **desktop** state only. The **mobile** state is `div.space-y-4 > div.text-center py-8 text-text/50 bg-tertiary/30 rounded-xl` with the two buttons outside the box. The code change respects "composition ... unchanged, only its text changes" (before has the same mobile classes), but the target quote reads as if one box describes both states. Clarify the quote or align the mobile state in a later ticket. | `before-menu-mobile-crop.png` vs `after-menu-mobile-crop.png`; `before-menu-desktop-crop.png` vs `after-menu-desktop-crop.png`; computed styles in Surface 2 tables. |

No finding is filed against 05 for the button labels: `Log an Item` (the `SuggestMenuItemButton`) and `Scan Menu` (`MenuOcrScanButton`) are unchanged from before and kept in both states.
