# Differential harness run against post-contract dev

> The differential CLI (`scripts/differential.ts`) refuses a database named `dev` by design
> (ticket 27: restored-copy guard). This post-drop dev smoke calls the same harness
> `runDifferential`/`operations` with `DATABASE_URL` pointing at the DEV database (`dev`).
> The restored-copy gate run is `docs/rehearsals/2026-12-19-contract-drop-profiles-differential.md`.
# Differential harness run — 2026-12-19T14:23:40.521Z

- Result: **PASS**
- Invocation: `bun run differential (post-contract dev smoke via runDifferential; CLI target guard refuses dev by design)`
- Target: `100.123.182.127/dev` (PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit)
- Operations: 8 (4727.7 ms)

## Operations

### blog:published-posts (read) — PASS

- Equivalent result: `[]`

### community:collections:list (read) — PASS

- Equivalent result: `[]`

### community:crawls:list (read) — PASS

- Equivalent result: `[]`

### explore:leaderboard (read) — PASS

- Equivalent result: `{"leaderboard":[],"region":null,"selectedMonth":"2026-12"}`

### explore:leaderboard-snapshot (read) — PASS

- Equivalent result: `{"leaderboard":[],"region":null,"selectedMonth":"2026-11"}`

### me:saved-lists (read) — PASS

- Equivalent result: `{"favourites":[],"visited":[],"wishlist":[]}`

### community:events:list (read) — PASS

- Equivalent result: `[{"address":"1 Test Street","cafe":null,"cafe_id":null,"city":null,"created_at":"2026-12-19T14:23:44.241Z","created_by":"eecd122d-462e-47b0-bcef-e657f3faedd4","creator":{"avatar_url":null,"display_name":"Test user","id":"eecd122d-462e-47b0-…`

### users:public-profile (read) — PASS

- Equivalent result: `{"avatar_url":null,"badges":[{"awarded_at":"2026-12-19T13:56:17.982Z","badge":{"category":"achievement","created_at":"2026-12-19T13:56:17.479Z","description":"Awarded to every account","id":"e5500114-b25e-440e-b9b7-92fe3fa7d9de","image_url"…`
