import { describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"
import { splitStatements } from "../migration-reconcile"
import { reachableDatabaseUrl } from "./support"

const apiRoot = path.resolve(import.meta.dir, "../..")
const migrationsDir = path.resolve(apiRoot, "../drizzle/migrations")
const journal = JSON.parse(
    readFileSync(path.join(migrationsDir, "meta", "_journal.json"), "utf-8"),
) as { entries: Array<{ idx: number; when: number; tag: string }> }

function migrationTag(): string {
    const entry = journal.entries.find((candidate) =>
        candidate.tag.startsWith("0051_"),
    )
    if (!entry) throw new Error("0051 migration missing from journal")
    return entry.tag
}

const migrationSql = readFileSync(
    path.join(migrationsDir, `${migrationTag()}.sql`),
    "utf-8",
)

function migrationStatements(): string[] {
    return splitStatements(migrationSql)
}

const databaseUrl = await reachableDatabaseUrl()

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

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

describe("App Store supporter payment migration", () => {
    test("has a journal entry and only adds the environment and signed_at columns", () => {
        expect(migrationTag()).toStartWith("0051_")
        expect(migrationSql).not.toMatch(
            /\bDROP\s+(TABLE|COLUMN|TYPE|CONSTRAINT|INDEX|DATABASE|SCHEMA)\b/i,
        )
        expect(migrationSql).not.toMatch(/\bTRUNCATE\b/i)
        expect(migrationSql).not.toMatch(/\bDELETE\s+FROM\b/i)
        expect(migrationSql).not.toMatch(/\bUPDATE\s+/i)
        expect(migrationSql).toMatch(
            /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"environment"/i,
        )
        expect(migrationSql).toMatch(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"signed_at"/i)
    })

    test.skipIf(liveUrl === null)(
        "adds nullable environment and signed_at columns to supporter_subscriptions",
        async () => {
            await withClient(async (client) => {
                const columns = await client.query<{
                    column_name: string
                    is_nullable: string
                    data_type: string
                }>(
                    `SELECT column_name, is_nullable, data_type
                       FROM information_schema.columns
                      WHERE table_schema = 'public'
                        AND table_name = 'supporter_subscriptions'
                        AND column_name IN ('environment', 'signed_at')`,
                )
                const byName = new Map(columns.rows.map((row) => [row.column_name, row]))
                expect(byName.get("environment")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "text",
                })
                expect(byName.get("signed_at")).toMatchObject({
                    is_nullable: "YES",
                    data_type: "timestamp with time zone",
                })
            })
        },
    )

    test.skipIf(liveUrl === null)(
        "runs on a database that already has Buy Me a Coffee, Ko-fi and lifetime payments without changing their status or end date",
        async () => {
            await withClient(async (client) => {
                await client.query("BEGIN")
                try {
                    const usernames = [
                        `mig_bmc_${randomUUID().slice(0, 8)}`,
                        `mig_kofi_${randomUUID().slice(0, 8)}`,
                        `mig_life_${randomUUID().slice(0, 8)}`,
                    ]
                    const userIds = usernames.map(() => randomUUID())
                    const emails = usernames.map(
                        (username) => `${username}@example.test`,
                    )
                    for (let index = 0; index < userIds.length; index += 1) {
                        await client.query(
                            `INSERT INTO "user"
                                (id, name, email, email_verified, username, created_at, updated_at)
                             VALUES ($1, 'Migration Supporter', $2, true, $3, now(), now())`,
                            [userIds[index], emails[index], usernames[index]],
                        )
                    }

                    const bmcEnd = new Date("2027-02-01T00:00:00.000Z")
                    const kofiCreated = new Date("2026-12-20T00:00:00.000Z")
                    const kofiEnd = new Date(kofiCreated.getTime() + 30 * 86_400_000)
                    await client.query(
                        `UPDATE "user"
                            SET is_supporter = true, support_since = $2, supporter_expires_at = $3
                          WHERE id = $1`,
                        [userIds[0], new Date("2026-12-10T00:00:00.000Z"), bmcEnd],
                    )
                    await client.query(
                        `UPDATE "user"
                            SET is_supporter = true, support_since = $2, supporter_expires_at = $3
                          WHERE id = $1`,
                        [userIds[1], kofiCreated, kofiEnd],
                    )
                    await client.query(
                        `UPDATE "user"
                            SET is_supporter = true, support_since = $2, supporter_expires_at = NULL
                          WHERE id = $1`,
                        [userIds[2], new Date("2026-11-01T00:00:00.000Z")],
                    )

                    const bmcPaymentId = randomUUID()
                    const kofiPaymentId = randomUUID()
                    const lifetimePaymentId = randomUUID()
                    const bmcExternalId = `bmc-${bmcPaymentId}`
                    const kofiTransactionId = `kofi-${kofiPaymentId}`
                    const lifetimeExternalId = `bmc-${lifetimePaymentId}`
                    await client.query(
                        `INSERT INTO supporter_subscriptions
                            (id, user_id, provider, external_transaction_id, kofi_transaction_id,
                             email, from_name, amount, currency, is_subscription, is_lifetime,
                             supporter_expires_at, created_at)
                         VALUES
                            ($1, $2, 'buymeacoffee', $3, NULL, $4, 'BMC', 10, 'USD', true, false, $5, $6),
                            ($7, $8, 'kofi', NULL, $9, $10, 'Ko-fi', 12, 'USD', false, false, NULL, $11),
                            ($12, $13, 'buymeacoffee', $14, NULL, $15, 'Lifetime', 50, 'USD', false, true, NULL, $16)`,
                        [
                            bmcPaymentId,
                            userIds[0],
                            bmcExternalId,
                            emails[0],
                            bmcEnd,
                            new Date("2026-12-10T00:00:00.000Z"),
                            kofiPaymentId,
                            userIds[1],
                            kofiTransactionId,
                            emails[1],
                            kofiCreated,
                            lifetimePaymentId,
                            userIds[2],
                            lifetimeExternalId,
                            emails[2],
                            new Date("2026-11-01T00:00:00.000Z"),
                        ],
                    )

                    const snapshot = async () => {
                        const users = await client.query(
                            `SELECT id, is_supporter, support_since, supporter_expires_at
                               FROM "user"
                              WHERE id = ANY($1::uuid[])
                              ORDER BY id`,
                            [userIds],
                        )
                        const payments = await client.query(
                            `SELECT id, user_id, provider, external_transaction_id,
                                    kofi_transaction_id, is_lifetime, supporter_expires_at
                               FROM supporter_subscriptions
                              WHERE id = ANY($1::uuid[])
                              ORDER BY id`,
                            [[bmcPaymentId, kofiPaymentId, lifetimePaymentId]],
                        )
                        return { users: users.rows, payments: payments.rows }
                    }

                    const before = await snapshot()
                    for (const statement of migrationStatements()) {
                        await client.query(statement)
                    }
                    const after = await snapshot()
                    expect(after).toEqual(before)

                    const legacyColumns = await client.query<{
                        id: string
                        environment: string | null
                        signed_at: Date | null
                    }>(
                        `SELECT id, environment, signed_at
                           FROM supporter_subscriptions
                          WHERE id = ANY($1::uuid[])`,
                        [[bmcPaymentId, kofiPaymentId, lifetimePaymentId]],
                    )
                    expect(legacyColumns.rows).toHaveLength(3)
                    for (const row of legacyColumns.rows) {
                        expect(row.environment).toBeNull()
                        expect(row.signed_at).toBeNull()
                    }
                } finally {
                    await client.query("ROLLBACK")
                }
            })
        },
    )
})
