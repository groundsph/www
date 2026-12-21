# Buy Me a Coffee migration — fidelity gate report (ticket 11)

**Branch:** `bmc-ticket-11` (worktree on integration `feat/buymeacoffee-migration`)
**Integration SHA verified:** `9171ca60e3ec0af41c699c8aa4e226898f67dc39` (includes integrated tokens 01, 06, 08, 09)
**Targets:** `docs/design/2026-12-21-buymeacoffee-migration.md` §A and §B, with
`docs/brand-guidelines.md` §1.1, §3.1–§3.5, §6.2–§6.4, §10, the repo icon rule, and
`docs/superpowers/specs/2026-12-21-buymeacoffee-migration.md` (Design).
**Status:** verification pass only. No product code was edited and nothing outside this report and
its screenshots was changed.

## Check results

Commands were run in this worktree at `9171ca60`, with the main-checkout `.env.local` sourced for
build/server/API commands (`SETUP=none`).

| Check | Result | Detail |
| :--- | :--- | :--- |
| `bun lint` | **PASS** (exit 0) | 85 warnings, 0 errors (`/tmp/groundsph-bmc-staging/ticket-11/lint.log`) |
| `node_modules/.bin/tsc --noEmit && (cd api && bun run typecheck)` | **PASS** (exit 0) | clean (`typecheck.log`) |
| `bun run build` | **PASS** (exit 0) | production build; `/donate` and `/profile/claim-supporter` built (`build.log`) |
| `bun run test` | **RED only on the known pre-existing failure** | 1872 pass, 2 skip, 3 fail — exactly the known pre-existing root `utils/database/__tests__/sweep.test.ts` 3 failures (`test.log`) |
| `cd api && bun run openapi:check` | **PASS** (exit 0) | "OpenAPI document is current." (`openapi.log`) |

Note on the test run: running the suite with the local `.env.local` sourced sets
`NEXT_PUBLIC_SITE_URL=https://localhost:3000`, which additionally fails the unfixed
`utils/seo/__tests__/metadata.test.ts` expectation of the production default (`https://grounds.ph`).
Running the root suite with that local override unset (the repository's normal test invocation)
reproduces only the 3 known `sweep.test.ts` failures. The API suite was not rerun; this ticket
changes no code and the verified tree's product diff is the integrated 06/08/09 work already
covered by the integration checks.

## Method and evidence

- Own production build served at `http://127.0.0.1:3124` (`next start -p 3124`).
- Own Playwright script `/tmp/groundsph-bmc-staging/ticket-11/shoot.mjs` captured all screenshots
  and measured live DOM/computed styles/bboxes into `/tmp/groundsph-bmc-staging/ticket-11/dom-report.json`.
- Viewports: **desktop landscape** 1440×900, **mobile portrait** 390×844, **mobile landscape**
  844×390. Every capture is a full-page screenshot at the named viewport width (height recorded
  below).
- `/profile/claim-supporter` is auth-protected; the existing dev-DB session cookie was supplied.
  The already-supporter, new-claim and error states were rendered in the built app by pointing a
  second production server (`:3125`) at a throwaway fixture API on `:3999` via runtime
  `API_BASE_URL` (`/tmp/groundsph-bmc-staging/ticket-11/mock-api.ts`); no product code or DB rows
  were changed. The form and filled-form states came from the normal server on `:3124`.
- The screenshots were viewed by this verification pass, and the measured values below come from
  `dom-report.json` (not from impressions).

### Screenshot inventory (all committed at the named paths)

| Screenshot path (under `docs/superpowers/verification/screenshots/`) | Surface / state | Orientation | Viewport → image size |
| :--- | :--- | :--- | :--- |
| `donate-desktop-landscape.png` | `/donate` | desktop landscape | 1440×900 → 1440×2875 |
| `donate-mobile-portrait.png` | `/donate` | mobile portrait | 390×844 → 390×3250 |
| `donate-mobile-landscape.png` | `/donate` | mobile landscape | 844×390 → 844×2895 |
| `claim-form-desktop-landscape.png` | `/profile/claim-supporter` empty form (disabled button) | desktop landscape | 1440×900 → 1440×1425 |
| `claim-form-mobile-portrait.png` | `/profile/claim-supporter` empty form (disabled button) | mobile portrait | 390×844 → 390×1736 |
| `claim-form-mobile-landscape.png` | `/profile/claim-supporter` empty form (disabled button) | mobile landscape | 844×390 → 844×1165 |
| `claim-form-filled-desktop-landscape.png` | `/profile/claim-supporter` filled form (enabled button) | desktop landscape | 1440×900 → 1440×1425 |
| `claim-form-filled-mobile-portrait.png` | `/profile/claim-supporter` filled form (enabled button) | mobile portrait | 390×844 → 390×1736 |
| `claim-form-filled-mobile-landscape.png` | `/profile/claim-supporter` filled form (enabled button) | mobile landscape | 844×390 → 844×1165 |
| `claim-already-supporter-desktop-landscape.png` | `/profile/claim-supporter` already-supporter success | desktop landscape | 1440×900 → 1440×1425 |
| `claim-already-supporter-mobile-portrait.png` | `/profile/claim-supporter` already-supporter success | mobile portrait | 390×844 → 390×1736 |
| `claim-already-supporter-mobile-landscape.png` | `/profile/claim-supporter` already-supporter success | mobile landscape | 844×390 → 844×1171 |
| `claim-new-claim-desktop-landscape.png` | `/profile/claim-supporter` new-claim success | desktop landscape | 1440×900 → 1440×1425 |
| `claim-new-claim-mobile-portrait.png` | `/profile/claim-supporter` new-claim success | mobile portrait | 390×844 → 390×1736 |
| `claim-new-claim-mobile-landscape.png` | `/profile/claim-supporter` new-claim success | mobile landscape | 844×390 → 844×1191 |
| `claim-error-desktop-landscape.png` | `/profile/claim-supporter` error panel | desktop landscape | 1440×900 → 1440×1425 |

No horizontal overflow in any viewport: `scrollWidth` equals viewport width (1440, 390, 844).

## §A `/donate` — Buy Me a Coffee featured card

Per-element comparison against design note §A. Classes are literal DOM `class` strings; computed
colours use the rendered sRGB values (`rgb(...)` / Tailwind `oklab(...)` alpha tokens).

| Element | Committed target (§A / rules) | Measured on built page | Verdict |
| :--- | :--- | :--- | :--- |
| Card container | `bg-tertiary border-2 border-primary/30 rounded-xl p-6 relative overflow-hidden` | Exact class string in all 3 orientations. Box: desktop `(384,380) 672×290`; portrait `(24,372) 342×386`; landscape `(86,380) 672×290`. `background-color: rgb(241,222,201)` = `tertiary`; `border-width: 2px`, `border-color: primary/30`; `border-radius: 12px` (`rounded-xl`, §6.2). | **Match** |
| Callout pill (top-right) | `absolute top-3 right-3 flex items-center gap-1.5 bg-primary/90 text-background text-xs font-semibold px-2.5 py-1 rounded-full`, `Award` `w-3.5 h-3.5`, text `Earn Supporter Badge` | Exact class string. Box desktop `(872,394) 170×24`; portrait `(182,386) 170×24`; landscape `(574,394) 170×24`. `bg-primary/90`, `color: rgb(248,244,225)` = `background`; `rounded-full` (computed pill radius); text exact. `Award` = `lucide lucide-award w-3.5 h-3.5`, `14×14`, inherits `rgb(248,244,225)`. **Portrait collision with heading:** see D-01. | **Match to §A classes**; responsive collision D-01 |
| Icon tile | `w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center` | Exact class string; `48×48` desktop `(410,406)` / portrait `(50,398)` / landscape `(112,406)`; `bg-primary/10`; `border-radius: 8px` (`rounded-lg`, §6.2). | **Match** |
| Coffee icon | Lucide `Coffee` `w-6 h-6 text-primary` (full strength; never `text-primary/20`) | `class="lucide lucide-coffee w-6 h-6 text-primary"`, `24×24`, `color: rgb(116,81,45)` = `primary`, `opacity: 1`; no slash-alpha. | **Match** |
| Heading | `Buy Me a Coffee` (`text-xl font-semibold text-text`) | Text exact `Buy Me a Coffee`; class exact; `20px`, weight `600`, `color: rgb(84,51,16)` = `text`; box desktop `(470,406) 188×28`, portrait `(110,398) 188×28`, landscape `(172,406) 188×28`. **Portrait overlap:** see D-01. | **Match**; collision D-01 |
| Subtitle | `One-time or monthly support` (`text-text/60 text-sm`) | Text exact; class exact; `14px`; `text-text/60` (computed alpha 0.6); box `188×20` at `(470,434)` desktop / `(110,426)` portrait / `(172,434)` landscape. | **Match** |
| Description | `Support on Buy Me a Coffee to become a **GroundsPH Supporter**! You'll receive a special badge on your profile and help keep the platform running.` (`text-text/70 text-sm`) | Text exact (`innerText` verified); inner `<strong>` text exactly `GroundsPH Supporter`; class `text-text/70 text-sm mb-4` — the target classes are present verbatim plus the pre-existing `mb-4` retained under §A's "existing layout retained" / untouched-layout decision. Computed color `text-text/70`; box `620×40` desktop/landscape, `290×80` portrait (wrapped, no overflow). | **Match** (pre-existing `mb-4` retained) |
| Tip box | `bg-text/5 border border-text/10 rounded-lg p-3 mb-4`; copy `💡 Tip: Use the same email as your GroundsPH account for automatic badge linking. Already donated? Claim your badge here` with `Claim your badge here` → `/profile/claim-supporter` `text-primary hover:underline` | Exact box class; `bg-text/5`, border `text-text/10`, `border-radius: 8px`; box desktop `620×58` / landscape `620×58` / portrait `290×90`. Rendered tip text exact including emoji; `<strong>` `💡 Tip:` with pre-existing `text-text/80`; link text `Claim your badge here`, `href="/profile/claim-supporter"`, class `text-primary hover:underline`, computed `rgb(116,81,45)`. | **Match** |
| Action button | Link `href="https://buymeacoffee.com/adrianbonpin"`, `target="_blank"`, `rel="noopener noreferrer"`, classes `inline-flex items-center gap-2 bg-primary text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-primary/90 transition-colors`; leading `Coffee` `w-4 h-4`, label `Support on Buy Me a Coffee`, trailing `ExternalLink` `w-4 h-4` | All attributes exact (href/target/rel verified); class string exact; label exact; leading icon `lucide lucide-coffee w-4 h-4` and trailing `lucide lucide-external-link w-4 h-4` (16×16 desktop/landscape; rendered 15×16 and wrapped at 390 portrait — see D-02). Computed `background-color: rgb(116,81,45)`, `color: rgb(255,255,255)`, `border-radius: 8px`, weight `600`; box `300×44` desktop/landscape, `290×68` portrait (two-line wrap). | **Match to §A classes**; wrap D-02 |
| Forbidden in card | No `#FF5E5B`, `#29ABE0`, provider gradient, Ko-fi wordmark/copy, or `text-*` slash-alpha on Lucide icons | All orientations: body text Ko-fi regex `false`; old `Grounds Supporter` regex `false`; `#FF5E5B`/`#29ABE0` in HTML `false`; `from-[#`/`to-[#` classes `false`; every SVG class on the card is free of `text-*/\d+` (list empty). Card icons computed colours are `background` or `primary` only. | **Match** |
| Everything else on page | Header, QRPh card, GCash card, "Why we need your support" grid, thank-you note unchanged (§A) | `git show dd304c37 -- app/donate/page.tsx` changes only the featured card block (surface, icon tile/icon, heading, description, tip copy, action href/classes/label). No other page section was edited in this work. Visible unchanged in the 3 donate screenshots. | **Match** |

### `/donate` deviations / findings

| ID | Observation (measured) | Judgement / owner |
| :--- | :--- | :--- |
| **D-01** | At **390×844 portrait**, the absolutely positioned callout pill overlaps the heading: pill box `(182,386) 170×24`, heading box `(110,398) 188×28`; intersection `x 182–298` (`116 px` wide) × `y 398–410` (`12 px` high), area **1395 px²** (`overlaps: true`). Visually confirmed in `donate-mobile-portrait.png`. At 1440×900 and 844×390 the same pair has zero overlap. | **Required by §A's exact classes** (`absolute top-3 right-3 ...` in a `relative` card) combined with the retained layout; the implementation matches every target class verbatim. It is **not a ticket 08 implementation deviation**. The design note does not define a portrait responsive collision rule, so this is filed as a **design-owner (project owner) finding**; closing it would require a design decision (e.g. responsive non-absolute placement or reserved clearance), not a ticket 08 patch. |
| **D-02** | At **390×844 portrait**, the action link is `290×68` (two lines: "Support on Buy Me a / Coffee"); its `w-4 h-4` icons render `15×16` because flex shrinks them. Desktop and 844×390 render `300×44` on one line with `16×16` icons. | **Required by §A's exact classes** (no `whitespace-nowrap` / `shrink-0`); no implementation deviation. Filed to **design owner (project owner)** as under-specified responsive behaviour if one-line/no-shrink is desired. |
| Note | Description carries pre-existing `mb-4` beyond the §A class list; tip `<strong>` has pre-existing `text-text/80`. | Retained under §A "existing layout retained" / only stated surfaces/copy changed; **not a deviation**. |

## §B `/profile/claim-supporter`

Per-element comparison against design note §B. Base page shell (`main.min-h-screen.bg-background.py-12.px-6`,
header `h1`, header `Award` tile) is pre-existing and not re-specified by §B except the copy below.

| Element | Committed target (§B / rules) | Measured on built page | Verdict |
| :--- | :--- | :--- | :--- |
| Page metadata description | `Link your Buy Me a Coffee donation to receive your GroundsPH Supporter badge` | `<meta name="description">` exact string; title `Claim Supporter Badge \| GroundsPH`. | **Match** |
| Header paragraph | `Already donated on Buy Me a Coffee? Link your donation to receive your badge.` | Text exact; class `text-text/70`; box `448×48` desktop/mobile landscape, `342×48` portrait. | **Match** |
| Success (already supporter) copy | `Your profile already shows the GroundsPH Supporter badge.` | Rendered in already-supporter state: heading `You're already a supporter!`, paragraph exact target text (`text-text/70 text-sm mb-4`), box `(521,449) 398×28` desktop / `(49,449) 292×28` portrait. Panel `bg-green-500/10 border border-green-500/30 rounded-xl p-6 text-center mb-6`; `CheckCircle` `text-green-500`. | **Match** |
| Success (new claim) copy | `Thank you for your support! Your badge is now visible on your profile.` (unchanged) | Rendered in new-claim state: heading `Badge Claimed Successfully!`, paragraph exact target text; panel same green status treatment. | **Match** |
| Email label | `Buy Me a Coffee Email Address` | Exact label text; pre-existing class `block text-sm font-medium text-text mb-2`. | **Match** |
| Input placeholder | `your-email@example.com` | `placeholder="your-email@example.com"` exact; `type="email"`, `required`, empty in form state and `bmc-inspect@example.com` in filled state; class `w-full px-4 py-3 bg-background border border-text/20 rounded-lg text-text placeholder:text-text/40 focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary`; box `398×50` desktop/landscape, `292×50` portrait; `border-radius: 8px` (§6.2). | **Match** |
| Helper text | `Enter the email you used when donating on Buy Me a Coffee` | Text exact in all states; pre-existing class `text-text/50 text-xs mt-2`; `12px`, `text-text/50`. | **Match to §B copy**; see finding 09-F1 for retained class |
| Submit button classes | `w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:bg-text/20 text-white disabled:text-text/40 font-semibold px-5 py-3 rounded-lg transition-colors` (replaces `bg-[#FF5E5B]`) | Exact class string in both empty and filled states. Empty: `disabled=true`, computed `bg-text/20`, `color: text/40`, box `448×48` desktop/landscape, `342×48` portrait. Filled (`bmc-inspect@example.com`): `disabled=false`, computed `background-color: rgb(116,81,45)` = `primary`, `color: rgb(255,255,255)`, `border-radius: 8px`, weight `600`. | **Match** |
| Submit label / icons | `Claim My Badge` (unchanged); icons unchanged | Label exact; `Coffee` icon `lucide lucide-coffee w-5 h-5` (`20×20`), inherits white when enabled / `text-text/40` when disabled. Loading branch remains `Loader2 w-5 h-5 animate-spin` + `Checking...` in source. | **Match** |
| Info footer link | `Support GroundsPH on Buy Me a Coffee` → `/donate` | Link text exact, `href="/donate"`, class `text-primary hover:underline`, computed `rgb(116,81,45)`; enclosing paragraph `text-text/50 text-xs` (box `448×16` desktop/landscape, `342×32` portrait where it wraps to two lines). | **Match**; see 09-F1 for paragraph class |
| Success / error panels | Keep existing green/red status treatments (§3.3) unchanged | Success panel green `bg-green-500/10 border border-green-500/30 rounded-xl p-6 text-center mb-6` with `CheckCircle` `w-12 h-12 text-green-500`; error panel `bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-6` with `AlertCircle` `w-5 h-5 text-red-500` and message `text-text/80 text-sm`. Both pair icon + text, not colour alone (§10). Error measured with fixture `403 forbidden`: `"The email does not match your account email."`. | **Match** (§B unchanged treatment) |
| Forbidden copy/colours | No `Ko-fi`, no retired `Grounds Supporter` text, no `#FF5E5B` | All orientations and states: body-text Ko-fi regex `false`; old `Grounds Supporter` regex `false`; `#FF5E5B`/`#29ABE0` in HTML `false`; no SVG class carries a `text-*/\d+` slash-alpha. | **Match** (back-link inherited-alpha note below) |

### `/profile/claim-supporter` deviations / findings

| ID | Observation (measured) | Judgement / owner |
| :--- | :--- | :--- |
| **09-F1** | Helper text `Enter the email you used when donating on Buy Me a Coffee` renders `12px` in `text-text/50`; footer note `Haven't donated yet? …` also renders `12px` in `text-text/50`. Brand §10 says body copy is `text` or an opacity step down to `text/60` ("below that, it is decoration only"), and §3.2 lists `/50` for footer links/disabled controls; the measured text/50 over the page background is below AA. | **Finding against ticket 09 / design owner (pre-existing, not introduced by 09).** §B fixes the helper *copy* but not its class, so the class is under-specified; the existing class was retained. Not patched here per verification-only scope. Owner to decide whether to lift to at least `text-text/60` in a follow-up. |
| Observation | Back link (`Back to Donate`) and its `ArrowLeft` icon are pre-existing outside §B: link `text-text/60 ...`, icon `lucide-arrow-left w-4 h-4` inherits `text-text/60` rather than using its own full-strength colour + `opacity-*` per the repo icon rule. | §B does not define the back link; §C / unchanged-surface convention means it was not touched. Not a deviation from §B; noted for ticket 09/design owner if that screen is revisited. |
| Observation | On 390×844 portrait the footer note wraps to two lines (`342×32` vs `448×16` desktop/landscape); no horizontal overflow. Success panel height grows (242 px portrait vs 222 px desktop) due to text wrapping. | §B fixes copy/classes, not responsive layout; no rule violated, layout wraps cleanly. Under-specified layout, project owner. |

No implementation deviation was found against any value that §B explicitly fixes.

## Under-specified surfaces (what the design note does not define)

These are not failures; they are the places where the committed design note leaves the result to
derivation or to unchanged pre-existing markup. Owner for all: **project owner** (with ticket 08/09
for any follow-up implementation).

1. **`/donate` responsive behaviour at portrait widths.** §A fixes the callout as `absolute top-3
   right-3 ...` and fixes the action classes without wrap/no-shrink utilities. It does not define
   how the pill avoids the heading or how the button wraps at 390 px. Derived solely from the exact
   §A classes; the resulting collision (D-01) and wrap (D-02) are recorded above.
2. **`/donate` elements outside the featured card** (header, QRPh, GCash, why-support grid,
   thank-you note): explicitly unchanged by §A, so no new values are specified; verified untouched.
   (Pre-existing GCash `#007DFE` provider colour and thank-you `text-text/50` are outside this
   card's change set and retained by §A.)
3. **`/profile/claim-supporter` classes for elements whose copy §B fixes but whose classes it does
   not write out:** form panel (`bg-text/5 border border-text/10 rounded-xl p-6`), label, input,
   helper (`text-text/50`), back link, footer paragraph, header icon/tile, and the success/error
   panel markup (§B says to keep their existing green/red status treatments unchanged, without
   re-listing classes). Derived from the pre-existing component markup and house tokens; measured
   above.
4. **Claim page responsive layout:** no orientation rules are given for 390×844 / 844×390. Derived
   by the existing `max-w-md`/padding layout; footer note and success text wrap without overflow.
5. **Design artefact form:** the committed design note has no rendered mockup ("committed note
   rather than a rendered mockup"); pixel positions are therefore derived from the class tokens
   above.
6. **Third-party Rybbit analytics notice** visible in mobile portrait captures is external overlay
   UI injected in the served page, not application markup; outside this design.

## Ticket 11 criteria

- [ ] Screenshots of `/donate` and `/profile/claim-supporter` captured in both orientations, and
  the report names each screenshot path — **done** (16 paths in the inventory above, all own
  captures).
- [ ] Per-element match/deviation tables compare each surface against its design note section and
  rule IDs, measure quoted values, and every deviation cites a rule/criterion or is filed as a
  finding against ticket 08/09 or design owner — **done** (D-01/D-02 required by §A and filed to
  design owner; 09-F1 filed to ticket 09/design owner).
- [ ] Under-specified surfaces listed with what was derived and project owner as owner; no code
  changed — **done**.

Traps/checkboxes above are intentionally left unticked and the ticket Status remains `in_progress`
for the merger.
