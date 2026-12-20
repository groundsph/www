# GroundsPH API

**Spec:** `docs/superpowers/specs/2026-12-11-api-platform.md`
**Baseline:** 1f040ec9f6efd91bf27c7902de9fc027d6370c67
**Branch:** feat/api
**Spec issue:** https://git.ranio.xyz/groundsph/www/issues/44

The spec issue is the platform spec. Four companion specs carry the rest of the destination and are
cited per ticket in its `Builds on` line: `2026-12-11-identity-migration.md`,
`2026-12-11-api-public-surface.md`, `2026-12-11-api-owner-admin-surface.md` and
`2026-12-11-api-ios-capabilities.md`, all under `docs/superpowers/specs/`.

## Graph

| Ticket | Blocked by | Delivers |
|---|---|---|
| 01 Storage deletion binds to a row, not a URL | — | No caller-supplied string can delete an object |
| 02 Admin image deletion gains region scoping and a truthful audit entry | 01 | A moderator cannot act outside their regions; the log names what was deleted |
| 03 API scaffold | — | The service builds as a container and answers a liveness check |
| 04 Shared auth configuration module | — | One configuration both applications import |
| 05 Rehearsal database and trigger parity | — | A restored copy of production, and a test proving it matches |
| 06 CI runs the API suite | 03 | Every pull request and production push runs the tests |
| 07 Expand: profile columns on `user`, backfilled, with a create hook | 04, 05 | A person's profile data lives on the authentication table |
| 08 Repoint the foreign keys | 07 | The schema graph no longer routes through a shadow table |
| 09 Cut over: the admin surface | 07 | The administration actions read `user` |
| 10 Cut over: the profile surface and passport writes | 07 | The profile actions read and write `user` |
| 11 Cut over: social, blog and events | 07 | The follow graph and author lookups read `user` |
| 12 Cut over: crawls, community, owner, suggestions, claims, cafes | 07 | Author and claimant joins read `user` |
| 13 Cut over: moderation, reviews, mall verification, blog reports, search, logs | 07 | Queue joins and search read `user` |
| 14 Cut over: the twelve small actions | 07 | Role gates read `user` |
| 15 Cut over: non-action application files | 07 | Sitemap, webhook, cron and Open Graph read `user` |
| 16 Cut over: `utils/`, including deleting `getStaffRole` | 07 | Shared helpers read `user`; the reconciler is gone |
| 17 Cut over: scripts, the schema test and the generated type | 07 | Nothing in the repository still asserts a profile table |
| 18 Contract: drop `profiles` and its triggers, the empty `auth.users`, the dead functions, the unused extension | 08, 09–17 | One table for a person |
| 19 Request and response contract | 03 | Every response carries the same envelope |
| 20 Identity: mount Better Auth, the guard macro, profile from the database | 04, 19 | A route declares its requirement and the guard resolves it |
| 21 Pagination, filtering, sorting and the include convention | 19 | Stable cursor paging and one round trip per screen |
| 22 Versioning, deprecation and the meta endpoint | 19 | Additive-only `/v1` and a cheap probe |
| 23 OpenAPI generation, publication and the spec diff | 19, 21 | The document is the contract |
| 24 Rate limiting with database storage | 19 | One counter across every process |
| 25 Shared database invariants and the one-time data sweep | 05, 19 | The counters are triggers; the known violations are reported |
| 26 Uploads: presigned direct-to-R2 with server re-validation | 01, 19 | A phone uploads without the write timeout; the address is never a trust boundary |
| 27 The differential harness against the System | 19 | Divergence from the website is caught |
| 28 Deployment: the Dokploy application, the tunnel route, migrations as a scheduled job | 03 | The API is reachable and migrations run once |
| 29 Cafe discovery: list, count, bulk, detail | 20, 21 | A visitor browses the catalogue |
| 30 Cafe sub-resources | 29 | Everything readable about one cafe |
| 31 Reviews | 29 | Write, edit, delete, like, report |
| 32 Menu suggestions, scans and comparison | 20, 26 | Propose a menu change; scan a photo; compare prices |
| 33 Visits and presence | 20, 21 | A **Visit** needs a **Visit token** |
| 34 Public profiles | 20, 21 | A private profile is indistinguishable from a missing one |
| 35 `me`: identity, settings and security | 20 | Profile, privacy, auth methods, sessions, keys, confirmations |
| 36 `me`: saved lists and visits | 20 | Wishlist, favourites, visited, history |
| 37 `me`: notifications, follows and the feed | 20 | Own notifications; the follow graph; the feed |
| 38 `me`: submissions, suggestions, claims, verifications, badges, vouchers | 20 | Everything a person has submitted or claimed |
| 39 Explore | 20, 21 | Nearby, map, featured, leaderboards, hidden gems, locations |
| 40 Search | 20, 21 | Unified and typed search |
| 41 Community: collections and crawls | 20, 21 | Curated lists and routes |
| 42 Community: events | 20, 21 | Browse and submit events |
| 43 Blog | 20, 21 | Read, submit and report posts |
| 44 Discounts: public campaigns and claiming | 20 | See offers and claim a voucher |
| 45 AI: the durable chat log, OCR jobs, excerpt, models, usage | 20, 26 | An answer survives a dropped connection |
| 46 Submissions, reports and contact | 20, 26 | Submit a cafe; report one; send a message |
| 47 Inbound: the Ko-fi webhook | 19 | A genuine payment notification is accepted once |
| 48 Owner: cafe details, images, story and badge stamp | 20, 29 | An owner edits their own listing |
| 49 Owner: menu items, review responses, pinning, analytics | 48 | An owner keeps their menu current and engages |
| 50 Owner: inventory | 20 | Stock, adjustments, restocks, export |
| 51 Owner: campaigns and vouchers | 20 | Run an offer and redeem a code |
| 52 Owner: verification, claims, mall verification, supporter claim | 20, 26 | Prove a fact rather than assert it |
| 53 Manage: the cafe queue and lifecycle | 20, 29 | Approve, reject, unpublish, delete |
| 54 Manage: claims, verifications, mall verifications, suggestions, menu suggestions | 20 | Approve only the fields an approval may change |
| 55 Manage: review moderation, community posts, blog reports | 20 | Work the moderation queues |
| 56 Manage: events and blog administration | 20 | Publish, cancel, approve, feature |
| 57 Manage: badges and featured schedules | 20 | Badge definitions, awards, featured slots |
| 58 Manage: users, roles and regions | 20 | Delegate authority without escalation |
| 59 Manage: logs, analytics and system statistics | 20 | Read the audit trail |
| 60 Manage: feature flags, leaderboard snapshots and housekeeping | 20 | Toggle, repair and clean up |
| 61 Widgets | 20, 21 | One small endpoint per widget |
| 62 Offline catalogue | 20, 21 | The whole catalogue, and when it changed |
| 63 Devices, push tokens and notification preferences | 20 | Tokens survive reinstall; a person chooses what they receive |
| 64 Account deletion, data export and the privacy inventory | 20 | The app becomes submittable |
| 65 Client infrastructure | 19 | Version gating, flags, status, links, associated domains |
| 66 On-device grounding tools | 20, 21 | An on-device model can answer about real cafes |
| 67 Chat quota model | 20, 45 | The allowance is a counter, and on-device chat is unlimited |
| 68 Entitlements and the App Store webhook | 20 | A purchase can be tied to an account later |
| 69 Documentation and environment | 03, 22 | A developer can run and configure the API without reading the source |

**Initial frontier:** 01, 03, 04, 05.

## Design inputs

None — this pass changes no appearance. All five specs record `## Design` as "None — this work changes
no appearance", so no ticket carries a `Visual target` and **no fidelity gate applies**. There is no
rules document and no mockup to cite.

## Updates from the website (2026-12-18 session)

The website changes from 2026-12-18 are now on `prod` (`4c8a3d1`, followed by `d989312` and `9d36530`).
The baseline `1f040ec9` is where the API spec was written, so the differential harness absorbs the
following when it is built:

- **Surprise Me roll**: the roll card shows a weather-weighted recommended item — the owner's
  showcased item first, then signatures, then drinks, then food only when nothing else exists; the
  weather score is the draw weight — plus payment-method and amenity chips. Absorbed by tickets **30**
  and **39**; the two endpoints it needs are named in `2026-12-11-api-public-surface.md`
  (`GET /v1/cafes/:slug/menu` flags, `GET /v1/explore/weather`).
- **Owner showcase item** (`9d36530`): `cafe_menu_items.is_showcased` (migration `0027`), one per cafe,
  cleared on siblings when set. It leads the cafe page menu preview (ahead of specialty and signature
  items) with a Featured badge and wins the roll; the menu page badges it too. Absorbed by tickets
  **30**, **39** and **49**.
- **Allergens** (migration `0026`): `cafe_menu_items.allergens text[]` and
  `profiles.dietary_allergens text[]`, tokens from the closed Big 9 vocabulary in `utils/allergens.ts`.
  All menu write paths carry the field (owner add/update/read, suggestion approval both mapper branches,
  cafe submission, admin/owner modal, shared suggestion/submission forms). The cafe page and menu page
  show `Contains: …`, the signed-in visitor's private preferences flag `Contains your allergen: …`, and
  the profile edits/displays them. Absorbed by tickets **30**, **32**, **35** and **49**; the profile
  field is private — it must never appear on `/v1/users/:username`.
- **New to Coffee** (`7fa1b8f`): pure `suggestBeginnerDrinks()` in `utils/new-to-coffee.ts` derives mild
  first-cup picks from the cafe's menu items (milk-based and mild; never black coffee, cold brew or
  pour over; hidden when the menu has no clear signal). It is client-side logic over
  `GET /v1/cafes/:slug/menu` — no new endpoint; ticket **30** carries the menu fields it reads.
- **City landing pages**: `/cafes/location/<province>/<city>` now requires the city **and** province to
  match and is in the sitemap; cafe and menu pages carry richer metadata and JSON-LD. Absorbed by
  tickets **30** and **39**; the city listing endpoint is named in the public-surface spec.
- **Gallery uploads on iOS** (`dd16797`, `d989312`): HEIC/HEIF originals and empty-MIME photos are
  accepted, the website compresses to WebP client-side, and the client no longer caps the original file
  size (server limits apply to the uploaded object). Gallery caps are twelve images per cafe. Absorbed
  by ticket **26** and the Storage section of `2026-12-11-api-platform.md`.
- **Price level recompute**: every menu write path now recomputes `cafes.price_level` from the
  available items (average price, applied only once the cafe has at least five available items) —
  owner add/update/delete, suggestion approve, batch approve and menu-scan save. A cafe submission
  with menu items computes the level **before** inserting the cafe row (so the created row is
  accurate; the submitter's pick is the fallback below five items) and refreshes it after the items
  are written. `scripts/recompute-price-levels.ts` (dry run by default, `--apply` to write) backfilled
  existing cafes: 6 cafes with menu items, 2 below the five-item threshold, 0 changes needed.
  Absorbed by tickets **32**, **46** and **49**.
- **Menu size options** (`fix/ocr-size-options`): menu items carry `size_options` — a flat list of
  `{ label, price }` where `price` is the total for that size (e.g. "Hot 12oz" ₱190). The OCR menu
  extractor now asks for `size_options` explicitly and is told never to put sizes or per-size prices
  in `description`; scanned items map through into suggestions, direct writes and the submission form.
  `scripts/backfill-menu-size-options.ts` (dry run by default, `--apply` to write) converted existing
  descriptions: 262 menu items, 31 converted (31 OCR scan items had size text in description). The
  menu page, cafe page preview, comparison table and suggestion queue render sizes as totals (not
  "+₱" surcharges). Absorbed by tickets **30**, **32**, **49** and **54**.
- **Brand and type**: user-facing copy and metadata read **GroundsPH** everywhere (no dotted or spaced
  variants) and the site is DM Sans only. No API surface changes; API error copy and OpenAPI examples
  should follow the same naming rule.

## Notes

- Tickets 19–24 are shared-contract tickets: the envelope, the guard, pagination, versioning, the
  document and the rate limiter. They are prefactoring in the sense the board allows — a shared shape
  consolidated once rather than re-derived per endpoint — and each is verifiable on its own against a
  conformance test rather than against a feature.
- Tickets 09–17 touch disjoint file sets and are intended to run in parallel after 07. They all change
  the same table's readers, so a merge conflict is possible if two touch a shared helper; the
  orchestrator should serialise any pair that does.
- Ticket 18 is the only destructive step and requires a human-approved plan before it runs.
- Ticket 27 is a test-shaped ticket that adds no product behaviour.
**Spec state:** done
