import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"
import { splitStatements } from "../migration-reconcile"
import { reachableDatabaseUrl } from "./support"

const apiRoot = path.resolve(import.meta.dir, "../..")
const migrationsDir = path.resolve(apiRoot, "../drizzle/migrations")
const journal = JSON.parse(
    readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf-8")
) as { entries: Array<{ idx: number; when: number; tag: string }> }

function migrationTag(): string {
    const entry = journal.entries.find((candidate) =>
        candidate.tag.startsWith("0048_")
    )
    if (!entry) throw new Error("0048 migration missing from journal")
    return entry.tag
}

function migrationStatements(): string[] {
    const sql = readFileSync(path.join(migrationsDir, `${migrationTag()}.sql`), "utf-8")
    return splitStatements(sql)
}

const databaseUrl = await reachableDatabaseUrl()

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

function safeDatabaseUrl(url: string | null): string | null {
    if (!url) return null
    try {
        const database = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""))
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return url
}

const liveUrl = safeDatabaseUrl(databaseUrl)
const migrationSql = readFileSync(
    path.join(migrationsDir, `${migrationTag()}.sql`),
    "utf-8"
)

describe("supporter ledger additive migration", () => {
    test("has a journal entry and removes no columns, tables or rows", () => {
        expect(migrationTag()).toStartWith("0048_")
        expect(migrationSql).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE|CONSTRAINT|INDEX|DATABASE|SCHEMA)\b/i)
        expect(migrationSql).not.toMatch(/\bTRUNCATE\b/i)
        expect(migrationSql).not.toMatch(/\bDELETE\s+FROM\b/i)
        expect(migrationSql).toMatch(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"provider"/i)
        expect(migrationSql).toMatch(/ALTER\s+COLUMN\s+"kofi_transaction_id"\s+DROP\s+NOT\s+NULL/i)
        expect(migrationSql).toMatch(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"webhook_events"/i)
        expect(migrationSql).toMatch(/ADD\s+VALUE\s+IF\s+NOT\s+EXISTS\s+'buymeacoffee'/i)
    })

    test.skipIf(liveUrl === null)(
        "adds the supporter columns, unique external transaction id, webhook ledger and enum value",
        async () => {
            await withClient(async (client) => {
                const columns = await client.query<{
                    column_name: string
                    is_nullable: string
                    column_default: string | null
                    data_type: string
                }>(
                    `SELECT column_name, is_nullable, column_default, data_type
                       FROM information_schema.columns
                      WHERE table_schema = 'public'
                        AND table_name = 'supporter_subscriptions'`
                )
                const byName = new Map(columns.rows.map((row) => [row.column_name, row]))
                expect(byName.get("provider")).toMatchObject({
                    is_nullable: "NO",
                    data_type: "text",
                })
                expect(byName.get("provider")?.column_default).toContain("kofi")
                expect(byName.get("external_transaction_id")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "text",
                })
                expect(byName.get("period_end_at")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "timestamp with time zone",
                })
                expect(byName.get("supporter_expires_at")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "timestamp with time zone",
                })
                expect(byName.get("is_lifetime")).toMatchObject({
                    is_nullable: "NO",
                    data_type: "boolean",
                })
                expect(byName.get("is_lifetime")?.column_default).toContain("false")
                expect(byName.get("revoked_at")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "timestamp with time zone",
                })
                expect(byName.get("kofi_transaction_id")?.is_nullable).toBe("YES")

                const indexes = await client.query<{ indexdef: string }>(
                    `SELECT indexdef FROM pg_indexes
                      WHERE schemaname = 'public'
                        AND tablename = 'supporter_subscriptions'`
                )
                expect(
                    indexes.rows.some(
                        (row) =>
                            /UNIQUE/i.test(row.indexdef) &&
                            /\(external_transaction_id\)/.test(row.indexdef)
                    )
                ).toBe(true)
                expect(
                    indexes.rows.some(
                        (row) =>
                            /UNIQUE/i.test(row.indexdef) &&
                            /\(kofi_transaction_id\)/.test(row.indexdef)
                    )
                ).toBe(true)

                const webhookColumns = await client.query<{
                    column_name: string
                    is_nullable: string
                }>(
                    `SELECT column_name, is_nullable
                       FROM information_schema.columns
                      WHERE table_schema = 'public'
                        AND table_name = 'webhook_events'`
                )
                const webhookByName = new Map(
                    webhookColumns.rows.map((row) => [row.column_name, row])
                )
                for (const column of [
                    "event_id",
                    "type",
                    "live_mode",
                    "attempt",
                    "received_at",
                ]) {
                    expect(webhookByName.get(column)).toBeDefined()
                }
                const primaryKey = await client.query<{ column_name: string }>(
                    `SELECT a.attname AS column_name
                       FROM pg_index i
                       JOIN pg_attribute a
                         ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
                      WHERE i.indrelid = 'public.webhook_events'::regclass
                        AND i.indisprimary`
                )
                expect(primaryKey.rows.map((row) => row.column_name)).toEqual([
                    "event_id",
                ])

                const labels = await client.query<{ enumlabel: string }>(
                    `SELECT e.enumlabel
                       FROM pg_enum e
                       JOIN pg_type t ON t.oid = e.enumtypid
                      WHERE t.typname = 'entitlement_source'`
                )
                const values = labels.rows.map((row) => row.enumlabel)
                expect(values).toContain("buymeacoffee")
                expect(values).toContain("kofi")
            })
        }
    )

    test.skipIf(liveUrl === null)(
        "re-points a pre-existing holder to GroundsPH Supporter, preserves award data and is idempotent",
        async () => {
            await withClient(async (client) => {
                await client.query("BEGIN")
                try {
                    const newBadge = await client.query<{ id: string }>(
                        `SELECT id FROM badge_definitions
                          WHERE name = 'GroundsPH Supporter'
                          ORDER BY created_at ASC NULLS LAST, id ASC
                          LIMIT 1`
                    )
                    expect(newBadge.rows[0]?.id).toBeDefined()

                    const oldBadgeId = randomUUID()
                    await client.query(
                        `INSERT INTO badge_definitions
                            (id, name, description, image_url, category, rarity, metadata)
                         VALUES ($1, 'Grounds Supporter', 'Legacy description',
                                 'https://cdn.test/legacy.png', 'monetary', 'common',
                                 '{"legacy":true}'::jsonb)`,
                        [oldBadgeId]
                    )

                    const userId = randomUUID()
                    const username = `mig_${randomUUID().slice(0, 8)}`
                    await client.query(
                        `INSERT INTO "user"
                            (id, name, email, email_verified, username, created_at, updated_at)
                         VALUES ($1, 'Migration Holder', $2, true, $3, now(), now())`,
                        [userId, `${username}@example.test`, username]
                    )
                    const awardedAt = new Date("2026-01-02T03:04:05.000Z")
                    await client.query(
                        `INSERT INTO user_badges (user_id, badge_id, awarded_at, evidence_url)
                         VALUES ($1, $2, $3, 'https://evidence.test/award')`,
                        [userId, oldBadgeId, awardedAt]
                    )

                    const statements = migrationStatements()
                    for (const statement of statements) {
                        await client.query(statement)
                    }

                    const held = await client.query<{
                        badge_id: string
                        awarded_at: Date
                        evidence_url: string | null
                        name: string
                    }>(
                        `SELECT ub.badge_id, ub.awarded_at, ub.evidence_url, bd.name
                           FROM user_badges ub
                           JOIN badge_definitions bd ON bd.id = ub.badge_id
                          WHERE ub.user_id = $1`,
                        [userId]
                    )
                    expect(held.rows).toHaveLength(1)
                    expect(held.rows[0]).toMatchObject({
                        badge_id: newBadge.rows[0]!.id,
                        name: "GroundsPH Supporter",
                        evidence_url: "https://evidence.test/award",
                    })
                    expect(new Date(held.rows[0]!.awarded_at).toISOString()).toBe(
                        awardedAt.toISOString()
                    )

                    const oldStillPresent = await client.query(
                        "SELECT id FROM badge_definitions WHERE id = $1",
                        [oldBadgeId]
                    )
                    expect(oldStillPresent.rowCount).toBe(1)

                    // Re-running the migration statements is idempotent.
                    for (const statement of statements) {
                        await client.query(statement)
                    }
                    const heldAgain = await client.query<{ count: string }>(
                        `SELECT count(*)::text AS count
                           FROM user_badges ub
                           JOIN badge_definitions bd ON bd.id = ub.badge_id
                          WHERE ub.user_id = $1 AND bd.name = 'GroundsPH Supporter'`,
                        [userId]
                    )
                    expect(heldAgain.rows[0]?.count).toBe("1")

                    // A user who already holds the new definition is skipped
                    // instead of tripping the user_id+badge_id uniqueness.
                    const conflictBadgeId = randomUUID()
                    await client.query(
                        `INSERT INTO badge_definitions
                            (id, name, description, image_url, category, rarity)
                         VALUES ($1, 'Grounds Supporter', 'Legacy two',
                                 'https://cdn.test/legacy2.png', 'monetary', 'common')`,
                        [conflictBadgeId]
                    )
                    await client.query(
                        `INSERT INTO user_badges (user_id, badge_id, awarded_at)
                         VALUES ($1, $2, now())`,
                        [userId, conflictBadgeId]
                    )
                    for (const statement of statements) {
                        await client.query(statement)
                    }
                    const conflictRows = await client.query<{ badge_id: string }>(
                        "SELECT badge_id FROM user_badges WHERE user_id = $1 ORDER BY badge_id",
                        [userId]
                    )
                    expect(conflictRows.rows.map((row) => row.badge_id)).toContain(
                        newBadge.rows[0]!.id
                    )
                    expect(conflictRows.rows).toHaveLength(2)
                } finally {
                    await client.query("ROLLBACK")
                }
            })
        }
    )
})
