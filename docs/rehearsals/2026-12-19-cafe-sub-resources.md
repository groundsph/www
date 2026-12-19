# Differential harness run — 2026-12-19T18:41:00.365Z

- Result: **PASS**
- Invocation: `bun run differential --operations scripts/differential/cafes.ts --report docs/rehearsals/2026-12-19-cafe-sub-resources.md`
- Target: `localhost:5432/groundsph_rehearsal` (PostgreSQL 18.6 (Homebrew) on aarch64-apple-darwin25.6.0, compiled by Apple clang version 21.0.0 (clang-2100.1.1.101), 64-bit)
- Operations: 9 (495.8 ms)
- Restored copy manifest: `/Users/adrianbonpin/groundsph-backups/groundsph-prod-20261218T150628Z.manifest.json`
- Logical backup of production: `groundsph-prod-20261218T150628Z.sql`
- Backup SHA-256: `59a4aa4923ce3764d9a08af2f1a1cf6ee26eda9e1d27d811bbb30c6e199a2ed2`
- Verification: 57 tables (34861 rows), 10 triggers, 15 functions, 23 migration history rows — matches the backup manifest

## Operations

### cafes:list (read) — PASS

- Equivalent result: `[{"address_display":"1260 Batangas, Makati City, 1234 Metro Manila","area":null,"average_rating":null,"brew_methods":["Espresso"],"city_municipality":"Makati","coffee_style":"classic","contributor_id":"2b919190-537d-4576-8b6f-3464d54bde33",…`

### cafes:detail (read) — PASS

- Equivalent result: `{"address_display":"352A F. Ortigas, Mandaluyong City, Metro Manila","area":"Barangay New Zaniga","average_rating":null,"brew_methods":["Espresso"],"city_municipality":"Mandaluyong","coffee_style":null,"contributor":{"avatar_url":null,"disp…`

### cafes:menu (read) — PASS

- Equivalent result: `[{"allergens":null,"cafe_id":"b9d8e260-d1ad-4955-8d66-cc8749bb7e62","calories":null,"category":"Coffee","community_submitted":true,"created_at":"2026-09-23T20:10:27.065Z","description":"Warm creamy light-brown color, thick smooth white foam…`

### cafes:reviews (read) — PASS

- Equivalent result: `{"has_more":false,"reviews":[{"author":{"avatar_url":"https://cdn.grounds.ph/avatars/7cdbd0f5-3a43-44ca-b374-072c48ad83ae/1771145468332.jpg?t=1771145468872","display_name":"iamAudrey","username":"sweetnestbyaudrey"},"comment":"The cafe ambi…`

### cafes:story (read) — PASS

- Equivalent result: `{"content":null}`

### cafes:contributions (read) — PASS

- Equivalent result: `[{"action_type":"CREATE","author":{"avatar_url":null,"display_name":"Meep Meep","id":"2fed84bc-3958-4221-9d74-08a0ee145281","username":"meepmeep"},"cafe_id":"c4895308-3c9b-4953-a36d-fa84c2c76323","created_at":"2026-01-03T13:35:12.120Z","det…`

### cafes:visits (read) — PASS

- Equivalent result: `{"totalVisits":2,"uniqueVisitors":2,"visitors":[]}`

### cafes:collections (read) — PASS

- Equivalent result: `[{"coverImage":"https://cdn.grounds.ph/collections/5d791c21-cdea-491a-8d66-1cc1dc01a3b1/1767372656286-9ysfxm.jpg","hasCafe":true,"id":"ba08bf45-923e-4235-b061-c5810065e3f6","isPublic":true,"itemCount":2,"slug":"usc-tc-spots","title":"USC-TC…`

### cafes:report (write) — PASS

- Equivalent stored state: `{"cafe":{"is_published":true},"reports":[{"details":"Differential probe","reason":"other","status":"pending"}]}`
