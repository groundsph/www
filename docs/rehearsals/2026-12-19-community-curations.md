# Differential harness run — 2026-12-19T02:31:13.606Z

- Result: **PASS**
- Invocation: `bun run differential --report docs/rehearsals/2026-12-19-community-curations.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 2 (391.7 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### community:collections:list (read) — PASS

- Equivalent result: `[{"author":{"avatar_url":"https://cdn.grounds.ph/avatars/5d791c21-cdea-491a-8d66-1cc1dc01a3b1/1767340445242.jpg?t=1767340445910","display_name":"Xander Jacob","id":"5d791c21-cdea-491a-8d66-1cc1dc01a3b1","username":"derxanity"},"cover_image"…`

### community:crawls:list (read) — PASS

- Equivalent result: `[]`
