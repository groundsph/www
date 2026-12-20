# Differential harness run — 2026-12-19T13:48:09.765Z

- Result: **PASS**
- Invocation: `bun run differential --database-url postgresql://localhost:5432/groundsph_contract_rehearsal --manifest /Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.contract-rehearsal.json --report docs/rehearsals/2026-12-19-contract-drop-profiles-differential.md`
- Target: `localhost:5432/groundsph_contract_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 7 (448.1 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.contract-rehearsal.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 71 tables (34735 rows), 17 triggers, 27 functions, 35 migration history rows — matches the backup manifest

## Operations

### blog:published-posts (read) — PASS

- Equivalent result: `[{"author":{"avatar_url":"https://cdn.grounds.ph/avatars/2b919190-537d-4576-8b6f-3464d54bde33/1766771289085.jpg","display_name":"Adrian Bonpin","id":"2b919190-537d-4576-8b6f-3464d54bde33","username":"adrianbonpin"},"author_id":"2b919190-537…`

### community:collections:list (read) — PASS

- Equivalent result: `[{"author":{"avatar_url":"https://cdn.grounds.ph/avatars/5d791c21-cdea-491a-8d66-1cc1dc01a3b1/1767340445242.jpg?t=1767340445910","display_name":"Xander Jacob","id":"5d791c21-cdea-491a-8d66-1cc1dc01a3b1","username":"derxanity"},"cover_image"…`

### community:crawls:list (read) — PASS

- Equivalent result: `[]`

### explore:leaderboard (read) — PASS

- Equivalent result: `{"leaderboard":[{"avgRating":null,"cafeId":"37aa0f0d-8a40-499b-b27f-2e45098b2fe8","name":"Man•apsol - Baguio","nationwideRank":null,"rank":1,"region":"CAR - Cordillera Administrative Region","reviewCount":0,"score":19,"slug":"manapsol-bagui…`

### explore:leaderboard-snapshot (read) — PASS

- Equivalent result: `{"leaderboard":[{"avgRating":5,"cafeId":"6b1b43da-fbc4-405e-b30c-26a152de6d9b","name":"Meraki Bakery & Coffee","nationwideRank":null,"rank":1,"region":"Region XIII - Caraga","reviewCount":1,"score":62,"slug":"meraki-bakery-coffee","thumbnai…`

### community:events:list (read) — PASS

- Equivalent result: `[]`

### users:public-profile (read) — PASS

- Equivalent result: `{"avatar_url":"https://lh3.googleusercontent.com/a/ACg8ocIUh-ZtiptmbMA4XpcYjYAlkQZta8sr2uOGvZLOuE8EraJ4jqzF=s96-c","badges":[],"bio":null,"created_at":"2026-05-25T06:33:42.426Z","display_name":"Abeljake Solloso","id":"939e08a4-d796-4ad2-8ec…`
