# Search Console fixes

**Spec:** docs/superpowers/specs/2026-12-31-seo-search-console-fixes.md
**Baseline:** efbf7532eecb4be1d7dde20451bc621772d6e6e8
**Branch:** feat/seo-search-console-fixes
**Spec issue:** https://git.ranio.xyz/groundsph/www/issues/161

## Graph

| Ticket | Group | Blocked by | Delivers |
|---|---|---|---|
| 01 One canonical city in the API | A | None (can start immediately) | A city stored two ways is one city: the API's city listing and catalogue `city` filter return the same full result set for every variant (case, punctuation, trailing "City"). The rule is one pure module with no database dependency that the website can also use. |
| 02 Cache public API reads | A | None (can start immediately) | Anonymous reads of the catalogue, a cafe, a city listing, a menu, reviews and the location tree are cacheable for a short time; any request carrying auth stays `private, no-store`. |
| 03 Sitemap feed endpoint | solo | 01 | One public API call returns everything the sitemap lists, with each canonical city once. |
| 04 Cafe card works without JavaScript | B | None (can start immediately) | A server-rendered cafe card is visible and complete before any script runs, and looks the same as today's card. |
| 05 Cafe page search cleanup | B | None (can start immediately) | Cafe titles keep their intent words on mobile, structured data is valid, no page emits `keywords`, and a cafe with no available menu items is never advertised as having a menu. |
| 06 Resize images | solo | None (can start immediately) | Cafe photos are delivered at screen size, and every other image that displays today still displays. |
| 07 Merge the two Mimoosa records | solo | 06 (both change the framework config) | Visitors find one Mimoosa Cats Café with the right name, place and hours; the old address redirects to it; nothing anyone attached to either record is lost. |
| 08 Stage 1 design check | solo | 04, 05 | The cafe card and the empty-menu text are compared with their targets in both orientations. No code changes; deviations are filed against their owning ticket. |
| 09 Checkpoint: API live | solo | 02, 03, 07, 08 | Stage 1 is reviewed, merged, deployed and confirmed, with the Mimoosa row plan approved before the merge. |
| 10 Cafe search talks to the API directly | solo | 09 | On `/cafes`, search, filters, sort, paging and location lookup go straight from the browser to `api.grounds.ph`, and behave as before. |
| 11 Rebuild city pages | C | 09 | A city page shows full cafe cards and the province's other cities, renders without JavaScript, and variant city addresses redirect to the canonical one. |
| 12 Sitemap reads the feed | C | 09 | The sitemap is built from the API's feed and lists each city once. |
| 13 `/cafes` renders on the server | solo | 10, 11 | The catalogue arrives with cafes and city links already in its HTML, keeps near-me as the default, and never flashes non-local cafes to someone whose location is saved. |
| 14 Design check | solo | 13 | Every changed screen is compared with its target in both orientations. No code changes; deviations are filed against their owning ticket. |
| 15 Checkpoint: final release | solo | 12, 14 | Stage 2 is reviewed, merged, deployed and verified on grounds.ph. |

## Stages

| Stage | Goal | Checkpoint | Merge | Confirm |
|---|---|---|---|---|
| 1 | API live, plus website work that does not depend on it | 09 | agent | human |
| 2 | Website reads the new API | 15 | agent | none |

## Design inputs

| Input | Fixes | Where |
|---|---|---|
| City landing mockup | composition: card stack and city chip row (existing card chosen, no new variant) | `docs/design/2026-12-31-city-landing-mockup.html` |
| Brand guidelines | rules: colour, type, radius, surfaces, cited by section | `docs/brand-guidelines.md` |

Fidelity gates: ticket 08 for stage 1 (04, 05) and ticket 14 for stage 2.
**Spec state:** done
