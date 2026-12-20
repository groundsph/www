# Differential harness run — 2026-12-19T02:10:11.753Z

- Result: **PASS**
- Invocation: `bun run differential --report docs/rehearsals/2026-12-19-public-profiles.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 1 (303.4 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### users:public-profile (read) — PASS

- Equivalent result: `{"avatar_url":"https://lh3.googleusercontent.com/a/ACg8ocIUh-ZtiptmbMA4XpcYjYAlkQZta8sr2uOGvZLOuE8EraJ4jqzF=s96-c","badges":[],"bio":null,"created_at":"2026-05-25T06:33:42.426Z","display_name":"Abeljake Solloso","id":"939e08a4-d796-4ad2-8ec…`
