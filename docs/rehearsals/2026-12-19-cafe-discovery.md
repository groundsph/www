# Differential harness run — 2026-12-19T12:24:25.817Z

- Result: **PASS**
- Invocation: `bun run differential --operations scripts/differential/cafes.ts --report docs/rehearsals/2026-12-19-cafe-discovery.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 2 (284.3 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### cafes:list (read) — PASS

- Equivalent result: `[{"address_display":"1260 Batangas, Makati City, 1234 Metro Manila","area":null,"average_rating":null,"brew_methods":["Espresso"],"city_municipality":"Makati","coffee_style":"classic","contributor_id":"2b919190-537d-4576-8b6f-3464d54bde33",…`

### cafes:detail (read) — PASS

- Equivalent result: `{"address_display":"352A F. Ortigas, Mandaluyong City, Metro Manila","area":"Barangay New Zaniga","average_rating":null,"brew_methods":["Espresso"],"city_municipality":"Mandaluyong","coffee_style":null,"contributor":{"avatar_url":null,"disp…`
