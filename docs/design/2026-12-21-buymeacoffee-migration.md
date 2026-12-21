# Buy Me a Coffee migration — design note

**Date:** 2026-12-21
**Owner decision-maker:** project owner (interview, 2026-12-21)
**Binding on:** the `/donate` Buy Me a Coffee card and the `/profile/claim-supporter` screen.
**Rules source:** `docs/brand-guidelines.md` (this note never overrides it; where a class is written out it
is derived from those rules).

## Rules referenced

| Rule | What it fixes |
| :--- | :--- |
| §1.1 Naming rules | Product copy says GroundsPH; the retired "Grounds Supporter" badge name is replaced by **GroundsPH Supporter** |
| §3.1 Core tokens | `text`, `background`, `primary`, `secondary`, `tertiary`, `accent`; no other brand colour |
| §3.2 Opacity ladder | `text-text`, `text-text/80`, `/60`, `/50`; washes `bg-text/5`, `bg-text/10` |
| §3.3 Status and functional colour | Third-party colours are limited to provider sign-in buttons; no provider colour on the card |
| §3.4 Legacy colours | `#FF5E5B` and `#29ABE0` are legacy one-offs — removed on touch |
| §3.5 Colour rules | Always token classes; cards sit on `background` filled with `tertiary`; icons inherit `currentColor` |
| §6.2 Corner radius | `rounded-lg` buttons/inputs, `rounded-xl` cards, `rounded-full` pills |
| §6.3 Buttons | Primary: `bg-primary text-white rounded-lg font-medium hover:bg-primary/90` |
| §6.4 Surfaces | Page `bg-background text-text`; card `bg-tertiary` + border |
| §10 Accessibility | WCAG AA contrast for text; state never by colour alone |
| §12 gap 8 | The stored "Grounds Supporter" badge name is corrected via the additive migration |

Icon rule (repo `AGENTS.md`): Lucide icons inherit `currentColor`; dim by `opacity-*`, never by a
slash-alpha text colour.

## Chosen options (recorded)

- **BMC card colour treatment:** house palette only — owner, 2026-12-21. No BMC yellow, no
  `#FF5E5B`/`#29ABE0`.
- **Layout:** the existing donate-page layout is retained; only the featured card's surface, button,
  icons and copy change.
- **Design artefact form:** this committed note (no rendered mockup) — owner, 2026-12-21.

## A. `/donate` — Buy Me a Coffee featured card

Replaces the Ko-fi card in the same slot (first card, above QRPh and GCash). Everything else on the
page (header, QRPh card, GCash card, "Why we need your support" grid, thank-you note) is unchanged.

| Element | Exact classes / value |
| :--- | :--- |
| Card container | `bg-tertiary border-2 border-primary/30 rounded-xl p-6 relative overflow-hidden` |
| Callout pill (top-right) | `absolute top-3 right-3 flex items-center gap-1.5 bg-primary/90 text-background text-xs font-semibold px-2.5 py-1 rounded-full` containing `Award` icon `w-3.5 h-3.5` and text `Earn Supporter Badge` |
| Icon tile | `w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center` |
| Icon | Lucide `Coffee` `w-6 h-6 text-primary` (full strength; never `text-primary/20`) |
| Heading | `Buy Me a Coffee` (`text-xl font-semibold text-text`) |
| Subtitle | `One-time or monthly support` (`text-text/60 text-sm`) |
| Description | `Support on Buy Me a Coffee to become a `**`GroundsPH Supporter`**`! You'll receive a special badge on your profile and help keep the platform running.` (`text-text/70 text-sm`) |
| Tip box | `bg-text/5 border border-text/10 rounded-lg p-3 mb-4`; copy: `💡 Tip: Use the same email as your GroundsPH account for automatic badge linking. Already donated? Claim your badge here` with `Claim your badge here` linking to `/profile/claim-supporter` using `text-primary hover:underline` |
| Action button | Link `href='https://buymeacoffee.com/adrianbonpin'`, `target='_blank'`, `rel='noopener noreferrer'`; classes `inline-flex items-center gap-2 bg-primary text-white font-semibold px-5 py-2.5 rounded-lg hover:bg-primary/90 transition-colors`; leading Lucide `Coffee` `w-4 h-4`, label `Support on Buy Me a Coffee`, trailing Lucide `ExternalLink` `w-4 h-4` |

Forbidden in this card: `#FF5E5B`, `#29ABE0`, any `from-[…]/10 to-[…]/10` gradient using those,
Ko-fi wordmark or copy, `text-*` slash-alpha on Lucide icons.

## B. `/profile/claim-supporter`

| Element | Exact value |
| :--- | :--- |
| Page metadata description | `Link your Buy Me a Coffee donation to receive your GroundsPH Supporter badge` |
| Header paragraph | `Already donated on Buy Me a Coffee? Link your donation to receive your badge.` |
| Success (already supporter) copy | `Your profile already shows the GroundsPH Supporter badge.` |
| Success (new claim) copy | `Thank you for your support! Your badge is now visible on your profile.` (unchanged) |
| Email label | `Buy Me a Coffee Email Address` |
| Input placeholder | `your-email@example.com` |
| Helper text | `Enter the email you used when donating on Buy Me a Coffee` |
| Submit button classes | `w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:bg-text/20 text-white disabled:text-text/40 font-semibold px-5 py-3 rounded-lg transition-colors` (replaces `bg-[#FF5E5B]`) |
| Submit label | `Claim My Badge` (unchanged); icons unchanged |
| Info footer link | `Support GroundsPH on Buy Me a Coffee` → `/donate` |

The success and error panels keep their existing green/red status treatments (§3.3) unchanged.

## C. Copy-only changes elsewhere

- Badge display name everywhere (profile, community chips, copy): **GroundsPH Supporter** — carried
  by the badge-definition migration, not by this note.
- No other screen changes appearance in this work.
