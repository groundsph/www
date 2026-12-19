# Differential harness run — 2026-12-19T02:34:03.003Z

- Result: **PASS**
- Invocation: `bun run differential --report docs/rehearsals/2026-12-19-blog-published-list.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 1 (403.8 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### blog:published-posts (read) — PASS

- Equivalent result: `[{"author":{"avatar_url":"https://cdn.grounds.ph/avatars/2b919190-537d-4576-8b6f-3464d54bde33/1766771289085.jpg","display_name":"Adrian Bonpin","id":"2b919190-537d-4576-8b6f-3464d54bde33","username":"adrianbonpin"},"author_id":"2b919190-537…`
