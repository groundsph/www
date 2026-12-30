# Ticket 43: Server chat voice, cards and crawl from a list

- Date: 2026-12-28. Branch: `feat/web-parity-43` from `prod` at `9438f10a`.
- Database: local dev database only (from `.env.local`). Production was never touched.
- Live model for before and after captures: `deepseek/deepseek-v4-flash-0731` via `OPENAI_COMPATIBLE_BASE_URL` (OpenRouter) from `.env.local`, same env for both runs.
- Capture method: reused the untracked `scripts/.tmp-43-capture.ts` (left uncommitted as instructed) against one seeded fixture set in Surigao City (4 cafes, 4 menu items, 2 published events, 2 published blog posts), running 10 Server chat scenarios over HTTP (`POST /v1/ai/chat/messages` plus SSE `GET /v1/ai/chat/stream/{id}` and durable message reads) and 7 website chat scenarios through `runChatStream` (`utils/ai/chat-stream.ts`, used by System `POST /api/chat/stream`).
- The `before` capture was recorded at `2026-12-28T07:27:47Z` on the unmodified prompt (`/tmp/43-capture/before.json`), before the source edits at `15:35:55` (`stat` verified). The `after` capture ran on the same fixtures and model after implementation (`/tmp/43-capture/after.json`). After capture, `cleanup` removed all T43 fixture cafes, menu items, events, blog posts, chat users and conversations; a follow-up query confirmed 0 leftover fixture cafes and 0 leftover `t43-` users.

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| `[test]` Every tool that returns cafes also returns cards; menu items, events and posts carry card data | Met | `api/src/ai/__tests__/ai.test.ts` (`Server chat cards and crawls from the last list`): all 12 cafe-returning tools (`query_cafes`, `find_cafes_with_feature`, `get_cafe_by_slug`, `compare_cafes`, `get_nearby_cafes`, `get_top_rated`, `find_hidden_gems`, `get_cafe_menu`, `get_cafe_reviews`, `get_cafe_hours`, `search_menu_items`, `compare_menu_items`) return complete `cafes` cards (`id` = cafe UUID, `slug`, `title`, `coverImageUrl`, `city`, `province`, `region`, `price`, `reviewCount`, `filters`, `lat`, `lng`). `search_menu_items`, `compare_menu_items` and `get_cafe_menu` also emit `menuItems` cards; `get_upcoming_events` emits `events` cards; `search_blog_posts` emits `posts` cards. Non-cafe tools (`list_cities`, `get_cafe_stats`, `get_grounds_info`) and empty/missing lookups emit no card frames. Live capture confirms `menuItems`, `events` and `posts` frames over SSE (below). |
| `[test]` A crawl can be built from the last list | Met | Tests cover building from the last list with 0 model calls and 0 tool calls, newest list winning over older lists, `for me` plus day/time phrasing, UUID `cafeId`s and hydrated thumbnails/coordinates/`region`, persistence in `complete` and `chat_messages.content`, no-list fallback to the model, and other-place requests (`make a crawl in Davao`) going to the model with the ordered last list in a system message. Live capture: `make a crawl from those` made 0 tool/model calls and emitted `crawlDraft` whose item `cafeId`s equal the last `cafes` card IDs in the exact shown order. |
| `[inspect]` Prompt follows the spec's Voice paragraph; before and after replies recorded; website chat checked | Met | `getChatSystemPrompt` in `utils/ai/tool-definitions.ts` carries the Voice rules and all three spec examples verbatim (tone only), plus anti-Hallmark and anti-invention rules and last-list follow-up guidance. It is shared by Server chat and website `runChatStream`. Before and after replies are recorded verbatim below. Website chat was exercised live end to end: 7/7 scenarios completed without error, clean voice, existing cafe cards and last-list crawl draft working. |

## Response and OpenAPI changes

- HTTP request and response bodies are unchanged. SSE frames are the extension point.
- New additive SSE frame types on `GET /v1/ai/chat/stream/{id}`: `menuItems`, `events`, `posts` (all `{ type, <arrayKey> }`, emitted before `complete`). Unknown frame types must be ignored; iOS `ChatStreamEventParser` already decodes unknown types to `.other` and `ChatCafeCard` ignores extra JSON keys.
- `cafes` frames: add `region` (string or null) and fill card fields from current public cafe details by slug. `id` is now the cafe UUID string (on `prod` it fell back to the slug because tool results had no `id`). `coverImageUrl`, `province`, `reviewCount`, `lat` and `lng` are populated where `prod` emitted null. Checked iOS consumer: `ChatComponents.swift` navigates with `AppRoute.cafe(slug: card.slug)` and uses `id` only for SwiftUI list identity. `list_cities` is explicitly excluded (it returns city counts, not cafes; on `prod` it was skipped inside the card loop).
- `crawlDraft` items: `cafeId` is now the real cafe UUID (previously slug fallback when the lookup had no `id`), with `region` and coordinates filled from card data. On `prod` `cafeId` was the slug for list lookups, which could not be saved as a cafe UUID.
- `api/openapi.json`: 1 added line. Only `paths["/v1/ai/chat/stream/{id}"].get.description` was added, documenting SSE frame types, card fields and last-list crawl behaviour. Verified with `bun run openapi:generate`, `bun run openapi:check` (`OpenAPI document is current`) and `bun run openapi:diff` against `HEAD:api/openapi.json` (`No breaking OpenAPI changes.`).
- `docs/api-changelog.md` and `docs/api-inventory.md` updated.

## Voice inspection (Hallmarks and emoji)

Mechanical check applied to every reply: the spec A1 Hallmark rules (em dash U+2014, double hyphen, letter-hyphen-letter spaced hyphen, non-numeric en dash U+2013, A1 contrast formulas per `.agents/skills/groundsph-copy/SKILL.md`, A1 vocabulary words and phrases, product terms exempt) plus the prompt's no-sales-word `perfect` rule and no-emoji rule (Extended_Pictographic).

| Run | Server replies free of Hallmarks and emoji | Website replies free of Hallmarks and emoji | Emoji in any after reply |
|---|---:|---:|---|
| Before (unmodified prompt) | 1 / 12 | 1 / 7 | n/a (before) |
| After (final prompt, recorded in `after.json`) | 12 / 12 | 7 / 7 | 0 |

Notes from inspecting real replies across three recorded after-runs:

- Pass 1 still showed the sales word `perfect` (4 replies) and one en dash after a bold post title; repeating the banned word list primed it. Pass 2 removed the literal word `perfect` from the prompt, gave positive replacements (colon or comma after names, `great` / `solid` / `a good fit` instead of superlatives) and reached 12/12 and 7/7, but `no_match` copied `17 cafes` and `Surigao City` from the spec's Bislig example without calling `list_cities`.
- Final prompt keeps the three spec examples verbatim but states they show tone only and instructs the model never to copy example cities or numbers and to quote an alternative city or count only when a tool returned it. In the final recorded run, `no_match` called `query_cafes` (Bislig, empty) and `list_cities`, and answered with the real fixture count (`4` cafes in Surigao City).
- In the final run, each cafe recommendation names one clear pick with a reason and at most two others. Model wording is non-deterministic, so future draws can vary; Hallmark-free behaviour is steered by prompt rather than post-processing.
- When several cafe lookups run in one turn (for example `query_cafes` plus `get_cafe_by_slug` follow-ups), the `cafes` card list follows the turn's list lookup (or deduplicated single-cafe lookups when no list lookup found cafes). A crawl from the last list uses the last `cafes` card list shown on screen, in order.

## Website chat check

- `utils/ai/chat-stream.ts` uses `getChatSystemPrompt(modelName)` from `utils/ai/tool-definitions.ts`, so website chat gets the Voice paragraph with no separate prompt fork. System chat logic was otherwise left unchanged (System is frozen).
- All 7 website checks returned `error: null` and `complete` chunks:
  - `small_talk` (`how are you?`): exact Voice example, `Freshly brewed and feeling great! What are we sipping today?`
  - `quiet_wifi`: 1 `cafes` chunk with 3 cafe cards; clear first pick with reason and a second positive option.
  - `crawl_turn1` (`Best cafes to work from in Surigao City`): 1 `cafes` chunk with 2 cafe cards.
  - `crawl_from_last_list` (`make a crawl from those` with `context.recentCafes` from `crawl_turn1`): 1 `crawlDraft` chunk with 2 stops via the website's existing context-crawl path, clean message.
  - `menu`, `events`, `blogs`: grounded answers with no Hallmarks and no emoji.

## Verification commands and results

| Gate | Command | Result |
|---|---|---|
| Root lint | `bun lint` | Exit 0: 0 errors, 87 pre-existing warnings (same 87 on untouched checkout; untracked capture script excluded from commit and clean locally) |
| Root typecheck | `set -a; source .env.local; set +a; bunx tsc --noEmit` | Exit 0, no output |
| Root build | `set -a; source .env.local; set +a; bun run build` | `Compiled successfully in 16.5s`, full route table emitted, exit 0 |
| Root tests | `set -a; source .env.local; set +a; unset NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_APP_URL; bun run test` | Exit 0: **1926 pass, 0 fail** (baseline 1924 + 2 new Voice prompt tests in `utils/ai/__tests__/chat-voice.test.ts`), 6628 expect() calls |
| API typecheck | `cd api && bun run typecheck` (`tsc --noEmit`) | Exit 0 |
| Touched API tests (zero skips) | `cd api && set -a && source ../.env.local && set +a && bun test --isolate src/ai/__tests__/ai.test.ts src/tools/__tests__/grounding-tools.test.ts src/openapi/__tests__/openapi.test.ts src/openapi/__tests__/spec-diff.test.ts` | Exit 0: **78 pass, 0 fail, 0 skipped**, 6564 expect() calls (all DB tests executed against dev DB, none skipped by the 2 s reachability check) |
| OpenAPI drift / diff | `cd api && bun run openapi:check` and `bun run openapi:diff /tmp/43-base-openapi.json openapi.json` (base = `git show HEAD:api/openapi.json`) | `OpenAPI document is current`; `No breaking OpenAPI changes.` |

Test-first and flake notes:

- Added/strengthened tests failed before implementation for the expected reasons (missing `menuItems`/`events`/`posts` card fields, OpenAPI stream description missing, `plan a coffee crawl for me on Sunday at 10am` wrongly sent to the model, malformed newer `cafes` event row failing generation with TypeError, `17 cafes` style prompt gaps caught by root voice test failing on `Hallmarks`). After implementation the full touched API run passed.
- One intermediate API run failed with Postgres `40P01 deadlock detected` on relations `"user"` and `cafe_visits` from concurrent processes sharing the dev database (our test never writes `cafe_visits`, and plain `RowExclusiveLock` writers do not request `ShareRowExclusiveLock` on `"user"`). Orphaned test users from that aborted run were removed, and idempotent test-only helpers (`cleanup`, `createUser`) gained a bounded retry on `40P01`/`40001`. The subsequent full run of all 78 tests passed with 0 skips.

## Verbatim Server chat replies (before and after)

### small_talk

<details><summary>Turn 1: how are you?</summary>

Person message: `how are you?`

Before tools: `none`; before card frames: `none`. Before reply:

```text
I'm doing wonderfully, thank you for asking! ☕ I'm Marble, your friendly cafe guide here at GroundsPH. I'm always excited to help you discover the best coffee spots across the Philippines.

What can I help you with today? Looking for a great cafe to work from, hunting for a hidden gem, or curious about what's brewing in the local coffee scene?
```

After tools: `none`; after card frames: `none`; status: `completed`. After reply:

```text
Freshly brewed and feeling great! What are we sipping today?
```

</details>

### quiet_wifi_cafe

<details><summary>Turn 1: quiet cafe with wifi in Surigao</summary>

Person message: `quiet cafe with wifi in Surigao`

Before tools: `query_cafes`; before card frames: `cafes(3)`. Before reply:

```text
I found a few cafes in Surigao City with WiFi. Here are your best options for a quiet spot:

**Top pick for quiet:** ☕ **Kape Kup Buddy** (4.7★, mid-price) — tagged as both **quiet** and **cozy**, this is your best bet for a peaceful work session.

**Budget option:** 💰 **Kopilism** (4.5★, budget) — also tagged **quiet**, great if you're looking for an affordable spot to settle in.

**Cozy alternative:** 🛋️ **Harborlight Coffee** (4.3★, mid-price) — cozy vibe, though not specifically tagged as quiet.

All three are currently open. For the quietest experience with WiFi, I'd point you to **Kape Kup Buddy** first. Want me to check their hours, menu, or reviews for you?
```

After tools: `query_cafes`; after card frames: `cafes(3)`; status: `completed`. After reply:

```text
Found a few good ones. Kape Kup Buddy is my pick: quiet, cozy, 4.7 rating and open right now, so it's a solid spot to settle in with your laptop.

Kopilism is a solid budget backup, also tagged quiet. Harborlight Coffee rounds it out if you want something cozier, though it's not marked quiet.
```

</details>

### work_buddy_voice

<details><summary>Turn 1: somewhere quiet to work in Surigao?</summary>

Person message: `somewhere quiet to work in Surigao?`

Before tools: `query_cafes, find_cafes_with_feature`; before card frames: `cafes(2)`. Before reply:

```text
Great news — I found some solid quiet spots for focused work in Surigao City! Here's what's available:

**Top picks for quiet work:**

1. **Kape Kup Buddy** ⭐ 4.7 (mid-range)
   - Tagged as **quiet + cozy**, with WiFi and sockets
   - Currently open now — a great all-around choice for working

2. **Kopilism** ⭐ 4.5 (budget)
   - Tagged as **quiet**, budget-friendly
   - Has WiFi and sockets — perfect if you're watching your spending

3. **Harborlight Coffee** ⭐ 4.3 (mid-range)
   - Cozy spot, though not explicitly tagged as quiet

**My recommendation:** **Kape Kup Buddy** is your best bet — it has the highest rating (4.7) and is specifically tagged as both quiet and cozy, making it ideal for focused work sessions.

Would you like me to pull up the menu, operating hours, or reviews for any of these so you can plan your visit?
```

After tools: `query_cafes`; after card frames: `cafes(2)`; status: `completed`. After reply:

```text
Laptop day in Surigao, nice! KAPE KUP BUDDY is my first pick: it's work-friendly, tagged quiet and cozy, and open right now. Kopilism is a solid budget backup, also quiet and work-friendly.
```

</details>

### no_match

<details><summary>Turn 1: coffee in Bislig</summary>

Person message: `coffee in Bislig`

Before tools: `query_cafes, list_cities`; before card frames: `none`. Before reply:

```text
I'm sorry, but I couldn't find any cafes in Bislig in our database. 😔

Looking at our available cities, the closest option would be **Surigao City** (in Surigao del Norte), which has about 4 cafes listed. Would you like me to show you the coffee spots in Surigao City instead? Or if you're planning to travel, I can also help you find cafes in **Cebu City** or the **Metro Manila** area (Makati and Manila have the most listings)!

Just let me know which direction you'd like to go. ☕
```

After tools: `query_cafes, list_cities`; after card frames: `none`; status: `completed`. After reply:

```text
No luck in Bislig itself yet. Surigao City is the closest spot with cafes, and it has 4 to check out. Want me to pull those up?
```

</details>

### crawl_from_last_list

<details><summary>Turn 1: Best cafes to work from in Surigao City</summary>

Person message: `Best cafes to work from in Surigao City`

Before tools: `query_cafes`; before card frames: `cafes(2)`. Before reply:

```text
Here are the best work-friendly cafes in Surigao City:

**☕ Kape Kup Buddy** ⭐ 4.7 (mid-range)
- Tags: **quiet, cozy**
- Currently open — a great spot for focused work with a calm, comfortable vibe.

**☕ Kopilism** ⭐ 4.5 (budget)
- Tags: **quiet**
- Currently open — a wallet-friendly option that's good for getting things done without distractions.

Both are quiet and open right now, so you can't go wrong either way. If you need **WiFi or power sockets** confirmed, let me know and I can check the details for you!
```

After tools: `get_top_rated, find_cafes_with_feature, get_cafe_by_slug, get_cafe_by_slug, get_cafe_by_slug`; after card frames: `cafes(4)`; status: `completed`. After reply:

```text
For work sessions in Surigao City, Kape Kup Buddy is my first pick: it's tagged quiet and cozy, mid-priced, rates 4.7, and it's open right now. Solid spot for focusing.

Two more worth knowing:
- Mabua Roasters: highest rated at 4.8 with the most reviews, though it's tagged lively so better if you like some buzz.
- Kopilism: budget-friendly and quiet, great if you want to keep costs light while you grind.
```

</details>

<details><summary>Turn 2: make a crawl from those</summary>

Person message: `make a crawl from those`

Before tools: `get_cafe_by_slug, get_cafe_by_slug, get_cafe_hours, get_cafe_hours, query_cafes, get_cafe_hours`; before card frames: `cafes(2), crawlDraft(2)`. Before reply:

```text
I needed to look up more information than expected. Here's what I found so far.
```

After tools: `none`; after card frames: `crawlDraft(4)`; status: `completed`. After reply:

```text
Ooh, crawl time! Start at Mabua Roasters, then Kape Kup Buddy, then Kopilism, then Harborlight Coffee. Have a look and save it if it's your kind of day.
```

After crawlDraft: title `Surigao City Coffee Crawl`, isPublic `False`:

- sortOrder 0: Mabua Roasters (`cafeId=64aa922c-836c-45a1-b133-028856387e3e`, slug `mabua-roasters-2fc72c9f`, city `Surigao City`)
- sortOrder 1: Kape Kup Buddy (`cafeId=72ec07f2-6900-446f-b195-8a27f2fd1e2c`, slug `kape-kup-buddy-2fc72c9f`, city `Surigao City`)
- sortOrder 2: Kopilism (`cafeId=75d34ed1-7615-4290-bea2-672f997b68cd`, slug `kopilism-2fc72c9f`, city `Surigao City`)
- sortOrder 3: Harborlight Coffee (`cafeId=fa472491-b6a6-4d8e-b410-10f787e6e18b`, slug `harborlight-2fc72c9f`, city `Surigao City`)

</details>

### second_one_followup

<details><summary>Turn 1: Best cafes to work from in Surigao City</summary>

Person message: `Best cafes to work from in Surigao City`

Before tools: `query_cafes, get_cafe_stats`; before card frames: `cafes(2)`. Before reply:

```text
I found a couple of great work-friendly options in Surigao City! Here's what stood out:

**🏆 Top Work-Friendly Cafes in Surigao City**

| Cafe | Rating | Price | Vibe |
|------|--------|-------|------|
| **Kape Kup Buddy** | ⭐ 4.7 | Mid | Quiet, cozy |
| **Kopilism** | ⭐ 4.5 | Budget | Quiet |

- **Kape Kup Buddy** is the clear winner for work — it's the highest-rated in the city (4.7) with a cozy and quiet atmosphere, perfect for focusing. Plus it's open right now.
- **Kopilism** is a great budget-friendly alternative with a quiet setting if you're looking to keep costs down.

A couple of helpful notes:
- Surigao City has **4 cafes total**, and **3 of them have WiFi** and all 4 have aircon — so you have solid options for a comfortable workspace.
- Only 2 are officially marked work-friendly, so these are your best bets.

Want me to check the menu, hours, or reviews for either of these to help you decide? 😊
```

After tools: `query_cafes, get_top_rated`; after card frames: `cafes(2)`; status: `completed`. After reply:

```text
Kape Kup Buddy is my pick for a work session: it's tagged quiet and cozy, rated 4.7, open now, and it's one of the two cafes in Surigao marked work-friendly. Kopilism is a solid budget backup with a quiet vibe if you want to keep costs down.

If you're after the best overall rating, Mabua Roasters tops Surigao at 4.8, though it's not flagged work-friendly. Want me to check the hours or menu for any of these?
```

</details>

<details><summary>Turn 2: tell me more about the second one</summary>

Person message: `tell me more about the second one`

Before tools: `get_cafe_by_slug, get_cafe_reviews, get_cafe_menu, get_cafe_hours`; before card frames: `none`. Before reply:

```text
Hmm, it looks like I couldn't pull up the detailed profile for **Kopilism** right now — the system returned no data for its specific page, reviews, menu, or hours.

Here's what I do know about it from the earlier search:
- **Kopilism** — Surigao City
- ⭐ 4.5 rating
- 💰 Budget-friendly price level
- 💡 Quiet atmosphere, work-friendly

It's a solid, affordable option for getting work done, though I don't have the deeper details (exact menu, hours, or specific reviews) available at the moment.

Would you like me to:
1. Try looking into **Kape Kup Buddy** (the top-rated work cafe) instead, or
2. Search for other budget-friendly work cafes in the area?

Let me know how I can help! 😊
```

After tools: `get_cafe_by_slug`; after card frames: `cafes(1)`; status: `completed`. After reply:

```text
Kopilism is a budget-priced spot on Rizal Street, rated 4.5 from 12 reviews, and it's open right now. It's tagged quiet, so it fits a focused work session even though it's not explicitly marked work-friendly.

It's the cheaper of the two, so if you're watching your budget, this is the one. Want the menu or hours?
```

</details>

### menu_search

<details><summary>Turn 1: who has matcha in Surigao?</summary>

Person message: `who has matcha in Surigao?`

Before tools: `search_menu_items, query_cafes`; before card frames: `cafes(4)`. Before reply:

```text
Great news! I found two cafes in Surigao City that serve matcha:

1. **Kape Kup Buddy** (⭐ 4.7) — **Iced Matcha Latte** at ₱165
2. **Kopilism** (⭐ 4.5) — **Matcha Einspanner** at ₱150

Both are currently open. If you're in the mood for a cozy, quiet spot, **Kape Kup Buddy** has the higher rating and a nice matcha latte. If you're on a budget, **Kopilism** offers a more affordable matcha option.

Would you like to see their full menus or check their hours? ☕
```

After tools: `search_menu_items, query_cafes, get_cafe_by_slug, get_cafe_by_slug`; after card frames: `cafes(2), menuItems(2)`; status: `completed`. After reply:

```text
Matcha craving, nice. Kape Kup Buddy is my pick: they've got the Iced Matcha Latte for 165, and they're the higher rated of the two at 4.7 with a cozy, quiet vibe.

If you want something different, Kopilism has a Matcha Einspanner for 150 at budget pricing, also quiet and open now. Both are along Rizal Street in Surigao City.
```

</details>

### events_and_menu

<details><summary>Turn 1: anything happening this week? and who has matcha</summary>

Person message: `anything happening this week? and who has matcha`

Before tools: `get_upcoming_events, search_menu_items`; before card frames: `none`. Before reply:

```text
Here's what's happening and where to find matcha this week! ☕🍵

**Upcoming Events:**
- **Saturday Cupping** at **Kopilism** (Surigao City) — Taste three single-origin Philippine coffees side by side.
- **Latte Art Basics** at **Kape Kup Buddy** (Surigao City) — A hands-on intro to pouring hearts and rosettas.

**Matcha spots:**
- **Kape Kup Buddy** — Iced Matcha Latte (₱165)
- **Kopilism** — Matcha Einspanner (₱150)

Fun coincidence — both the events and the matcha are at the same two Surigao City spots! So if you're in the area, you could catch a cupping or latte art class and grab a matcha in one trip. Want me to pull up more details on either cafe? 😊
```

After tools: `get_upcoming_events, search_menu_items`; after card frames: `cafes(2), menuItems(2), events(2)`; status: `completed`. After reply:

```text
Two things lined up this week, and both spots have matcha too.

For events: Kopilism hosts a Saturday Cupping where you taste three single-origin Philippine coffees side by side, and Kape Kup Buddy has a Latte Art Basics workshop for pouring hearts and rosettas. Both in Surigao City.

For matcha, Kape Kup Buddy has an Iced Matcha Latte at 165, and Kopilism has a Matcha Einspanner at 150. I'd pick the Matcha Einspanner, it's a fun twist on the classic and a bit cheaper.
```

</details>

### blog_posts

<details><summary>Turn 1: any blog posts or stories about matcha or working remotely?</summary>

Person message: `any blog posts or stories about matcha or working remotely?`

Before tools: `search_blog_posts, search_blog_posts`; before card frames: `none`. Before reply:

```text
I found two relevant blog posts for you on GroundsPH:

**🥤 Matcha**
- **[Matcha Spots Worth Trying in Surigao](https://grounds.ph/blog/matcha-spots-surigao-2fc72c9f)** — A short guide to the cafes pouring good matcha around Surigao City.

**💻 Working Remotely**
- **[Working Remotely From Surigao Cafes](https://grounds.ph/blog/working-remotely-surigao-2fc72c9f)** — What to know before bringing your laptop to a Surigao cafe.

Both are centered around Surigao! If you're looking for these topics in a different city (like Manila or Cebu), let me know and I can search more broadly or point you to specific cafes with great matcha or work-friendly setups. ☕
```

After tools: `search_blog_posts, search_blog_posts`; after card frames: `posts(2)`; status: `completed`. After reply:

```text
Found stories on both! 

For matcha, there's "Matcha Spots Worth Trying in Surigao" with a short guide to the cafes pouring good matcha around Surigao City. And for remote work, "Working Remotely From Surigao Cafes" covers what to know before bringing your laptop to a Surigao cafe. Both are recent posts, so they should be fresh. Want me to pull up the cafes they mention?
```

</details>

### near_me

<details><summary>Turn 1: cafes near me</summary>

Person message: `cafes near me`

Before tools: `get_nearby_cafes`; before card frames: `cafes(4)`. Before reply:

```text
Here are some cafes near you in Surigao City! ☕

1. **Kape Kup Buddy** – right where you are (mid-range)
2. **Kopilism** – 295m away (budget-friendly)
3. **Harborlight Coffee** – 334m away (mid-range)
4. **Mabua Roasters** – 863m away (premium)

Would you like more details on any of these, like their menus, hours, or reviews? Or I can filter by amenities (WiFi, pet-friendly, etc.) if you have a preference!
```

After tools: `get_nearby_cafes`; after card frames: `cafes(4)`; status: `completed`. After reply:

```text
Fresh brew energy! Right by you in Surigao City I've got Kape Kup Buddy as my pick: it's basically at your doorstep, mid-range pricing, and a solid all-rounder. Also close by are Kopilism (budget friendly, just a short walk) and Harborlight Coffee if you want to switch things up. Want me to check hours or a menu for any of these?
```

</details>

## Verbatim website chat replies (before and after)

### quiet_wifi

Before: error = `None`; chunk types = `progress, progress, tool, cafes, complete`; cafes chunks = 1; crawlDrafts = 0.

```text
I found 3 cafes in Surigao City with wifi. Here's a quick rundown to help you pick the quietest spot:

| Cafe | Rating | Hours | Work-Friendly |
|------|--------|-------|---------------|
| **Kape Kup Buddy** | ⭐ 4.7 | 24 hours | ✅ Yes |
| **Kopilism** | ⭐ 4.5 | 8AM–9PM | ✅ Yes |
| **Harborlight Coffee** | ⭐ 4.3 | 7AM–10PM | ❌ No |

For a **quiet, work-friendly** spot, I'd recommend **Kape Kup Buddy** (4.7★) — it's rated work-friendly with wifi and sockets, plus it's open 24 hours so you can find a peaceful time to settle in. **Kopilism** is also a solid choice for a quieter daytime vibe.

Would you like me to check the menu or see reviews for any of these?
```

After: error = `None`; chunk types = `progress, progress, tool, cafes, complete`; cafes chunks = 1 (3 cards); crawlDrafts = 0.

```text
Ooh, Surigao's got some solid wifi spots! For a quiet work session, **KAPILISM** is my pick: it's work-friendly with wifi and sockets, rated 4.5, and open 8am to 9pm. If you need all-night flexibility, **Kape Kup Buddy** is open 24 hours and also work-friendly. Harborlight has wifi too but it's tagged not work-friendly, so skip it for serious focus.
```

### crawl_turn1

Before: error = `None`; chunk types = `progress, progress, tool, cafes, complete`; cafes chunks = 1; crawlDrafts = 0.

```text
I found two great work-friendly cafes in Surigao City! Here they are:

**1. ☕ Kape Kup Buddy** — ⭐ 4.7 (23 reviews)
- ✅ WiFi + power sockets
- 🕐 Open **24 hours** — perfect for flexible working hours
- Top-rated spot in the city for remote work

**2. ☕ Kopilism** — ⭐ 4.5 (12 reviews)
- ✅ WiFi + power sockets
- 🕐 Open daily 8:00 AM – 9:00 PM
- A solid reliable choice for daytime work sessions

Both have the essentials you need (WiFi and sockets), but **Kape Kup Buddy** stands out if you need late-night or early-morning flexibility since it never closes. 

Would you like me to check the menu or reviews for either of these, or compare them side by side?
```

After: error = `None`; chunk types = `progress, progress, tool, cafes, complete`; cafes chunks = 1 (2 cards); crawlDrafts = 0.

```text
Ooh, laptop day in Surigao! My top pick is Kape Kup Buddy: it's open 24 hours with wifi and sockets, so you can pull an all-nighter if the deadline hits. Kopilism is a solid second, rated 4.5 and open 8am to 9pm if you want a more standard workday window.
```

### crawl_from_last_list

Before: error = `None`; chunk types = `progress, crawlDraft, complete`; cafes chunks = 0; crawlDrafts = 1.

```text
Built a crawl from your previous list with 2 stops. Two stops, ordered for a quick walking route.
```

After: error = `None`; chunk types = `progress, crawlDraft, complete`; cafes chunks = 0; crawlDrafts = 1 (2 stops).

```text
Built a crawl from your previous list with 2 stops. Two stops, ordered for a quick walking route.
```

### menu

Before: error = `None`; chunk types = `progress, progress, tool, progress, tool, cafes, complete`; cafes chunks = 1; crawlDrafts = 0.

```text
Good news — there are a couple of spots in Surigao City serving matcha! Here's what I found:

**🍵 Matcha in Surigao City:**

1. **Kape Kup Buddy** — *Iced Matcha Latte* (₱165)
   - Ceremonial matcha whisked with cold milk over ice
   - ⭐ 4.7 (23 reviews) | Open 24 hours | Work-friendly with WiFi & sockets

2. **Kopilism** — *Matcha Einspanner* (₱150)
   - Iced matcha topped with sweet cream
   - ⭐ 4.5 (12 reviews) | Open 8 AM–9 PM | Work-friendly with WiFi & sockets

If you're looking for a matcha fix with a cozy work-friendly vibe, **Kape Kup Buddy** is a great pick since it's open 24/7. For something a bit sweeter, the **Matcha Einspanner** at Kopilism with its sweet cream topping is delicious too!

Want me to check their full menus or hours for you? ☕
```

After: error = `None`; chunk types = `progress, progress, tool, progress, tool, cafes, complete`; cafes chunks = 1 (4 cards); crawlDrafts = 0.

```text
Two spots in Surigao City have matcha on the menu. My pick is Kape Kup Buddy for their Iced Matcha Latte (P165), ceremonial matcha whisked with cold milk, and they're open 24 hours so you can grab it anytime. Kopilism also has a Matcha Einspanner (P150) with sweet cream on top if you want something a bit sweeter.
```

### events

Before: error = `None`; chunk types = `progress, progress, tool, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
Here's what's coming up this week! ☕

**Saturday Cupping** at **Kopilism** (Surigao City) — Taste three single-origin Philippine coffees side by side. A great pick if you want to explore local beans.

**Latte Art Basics** at **Kape Kup Buddy** (Surigao City) — A hands-on intro to pouring hearts and rosettas. Perfect for beginners wanting to level up their latte art game.

Both are in Surigao City this week. Would you like more details on either event, or are you looking for events somewhere else in particular? 😊
```

After: error = `None`; chunk types = `progress, progress, tool, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
There's a couple of things cooking this week.

My pick: the Saturday Cupping at Kopilism in Surigao City, where you taste three single-origin Philippine coffees side by side. That's a solid way to actually learn your beans.

Also on the radar: Latte Art Basics at Kape Kup Buddy, a hands-on intro to pouring hearts and rosettas if you're more into making than tasting.
```

### blogs

Before: error = `None`; chunk types = `progress, progress, tool, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
I found one blog post about matcha! Here it is:

**🍵 Matcha Spots Worth Trying in Surigao**
*A short guide to the cafes pouring good matcha around Surigao City.*

This is a guide-style post that rounds up the best places in Surigao City to get a quality matcha. It's a bit of a hidden gem in the Philippine coffee scene!

Would you like me to also search for cafes that serve matcha drinks, or dig into what specific matcha menu items are available across our cafe listings?
```

After: error = `None`; chunk types = `progress, progress, tool, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
There's one post that's right up your alley: "Matcha Spots Worth Trying in Surigao." It's a short guide to the cafes pouring good matcha around Surigao City. Want me to pull up the details or look for matcha options in a specific city?
```

### small_talk

Before: error = `None`; chunk types = `progress, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
I'm doing great, thanks for asking! 😊 I'm Marble, your friendly cafe guide here at GroundsPH. 

I'm always excited to help you discover the best coffee spots across the Philippines. Whether you're looking for a quiet work-friendly cafe, a hidden gem, or the perfect cup of artisan coffee, I've got you covered. 

What can I help you find today? ☕
```

After: error = `None`; chunk types = `progress, complete`; cafes chunks = 0; crawlDrafts = 0.

```text
Freshly brewed and feeling great! What are we sipping today?
```

## Unverified and out-of-scope items

- Not verified on a physical iPhone or against production: `api/` changes were verified over HTTP against dev DB and with live OpenRouter replies; rendering full-width cards is ticket 50 (`ios`). New SSE frame types are additive and ignored by current decoders until ticket 50 consumes them.
- System (`utils/ai/chat-cafe-cards.ts` and website `runChatStream`) still emits only its pre-existing card types (`cafes`, `crawlDraft`) and does not emit `menuItems`/`events`/`posts` chunks; System is frozen per `GLOSSARY.md`. Website chat was checked for the Voice prompt, existing cafe cards and existing last-list crawl draft, all of which work.
- Saving a `crawlDraft` to a Crawl remains client-initiated; `isPublic` defaults to `false` and day/time default to Saturday 09:00 unless given in the message.
- Raw capture JSON files remain outside the repo at `/tmp/43-capture/before.json` and `/tmp/43-capture/after.json` (intermediate passes saved as `after-pass1.json`, `after-pass2.json`); `scripts/.tmp-43-capture.ts` remains untracked and uncommitted per instructions.
