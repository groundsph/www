# Differential harness run — 2026-12-18T15:27:12.038Z

- Result: **PASS**
- Invocation: `bun run differential --self-check --report docs/rehearsals/2026-12-18-differential-harness.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 2 (10.0 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### self-check:read-cafe-count (read) — PASS

- Equivalent result: `{"count":116}`

### self-check:write-probe (write) — PASS

- Equivalent stored state: `[{"id":"probe-1","value":"stored"}]`
