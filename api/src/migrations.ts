import { resolve } from "node:path"
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator"
import { Client } from "pg"
import {
    effectSatisfied,
    evaluateNetState,
    loadSchemaMetadata,
    netSingleState,
    parseMigration,
    type ParsedMigration,
    type SchemaMetadata,
} from "./migration-reconcile"

export const MIGRATION_LOCK_KEY = 2026121128
export const MIGRATION_SCHEMA = "drizzle"
export const MIGRATION_TABLE = "__drizzle_migrations"

export const DEFAULT_MIGRATIONS_FOLDER = resolve(
    import.meta.dir,
    "../../drizzle/migrations"
)

export interface RunMigrationsOptions {
    databaseUrl: string
    migrationsFolder?: string
    lockKey?: number
}

export interface MigrationRunResult {
    applied: number
    reconciled: number
}

function historyTable(): string {
    return `"${MIGRATION_SCHEMA}"."${MIGRATION_TABLE}"`
}

async function ensureHistoryTable(client: Client): Promise<void> {
    await client.query(
        `CREATE SCHEMA IF NOT EXISTS "${MIGRATION_SCHEMA}"`
    )
    await client.query(
        `CREATE TABLE IF NOT EXISTS ${historyTable()} (
            id SERIAL PRIMARY KEY,
            hash text NOT NULL,
            created_at bigint
        )`
    )
}

async function readRecordedMigrations(client: Client): Promise<Set<string>> {
    const result = await client.query<{ created_at: string | number | null }>(
        `SELECT created_at FROM ${historyTable()}`
    )
    const recorded = new Set<string>()
    for (const row of result.rows) {
        if (row.created_at !== null) recorded.add(String(row.created_at))
    }
    return recorded
}

async function insertHistoryRow(
    client: Client,
    migration: MigrationMeta
): Promise<void> {
    await client.query(
        `INSERT INTO ${historyTable()} ("hash", "created_at") VALUES ($1, $2::bigint)`,
        [migration.hash, String(migration.folderMillis)]
    )
}

async function inTransaction(
    client: Client,
    action: () => Promise<void>
): Promise<void> {
    await client.query("BEGIN")
    try {
        await action()
        await client.query("COMMIT")
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    }
}

function pendingStatements(
    parsed: ParsedMigration,
    metadata: SchemaMetadata
): string[] {
    return parsed.statements
        .filter((statement) => !effectSatisfied(statement.effect, metadata))
        .map((statement) => statement.raw)
}

async function executeMigration(
    client: Client,
    migration: MigrationMeta,
    parsed: ParsedMigration,
    metadata: SchemaMetadata
): Promise<void> {
    if (parsed.additiveOnly) {
        const statements = pendingStatements(parsed, metadata)
        await inTransaction(client, async () => {
            for (const statement of statements) {
                await client.query(statement)
            }
            await insertHistoryRow(client, migration)
        })
        return
    }

    await inTransaction(client, async () => {
        for (const chunk of migration.sql) {
            if (chunk.trim().length === 0) continue
            await client.query(chunk)
        }
        await insertHistoryRow(client, migration)
    })
}

export async function runMigrations({
    databaseUrl,
    migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
    lockKey = MIGRATION_LOCK_KEY,
}: RunMigrationsOptions): Promise<MigrationRunResult> {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    let acquired = false
    try {
        await client.query("SELECT pg_advisory_lock($1::bigint)", [lockKey])
        acquired = true

        await ensureHistoryTable(client)
        const migrations = readMigrationFiles({ migrationsFolder })
        const parsedMigrations = migrations.map(parseMigration)
        const singleStates = parsedMigrations.map(netSingleState)
        const recorded = await readRecordedMigrations(client)

        let metadata = await loadSchemaMetadata(client)
        let result: MigrationRunResult = { applied: 0, reconciled: 0 }

        // Find the most recent journal entry whose own net schema is already
        // present. Because the journal is linear, a database that contains
        // that entry's objects has been carried through at least that entry
        // (for example by `bun db:push` or an out-of-band expand). Pending
        // entries at or below it are recorded without being replayed.
        let baselineIndex = -1
        for (let index = migrations.length - 1; index >= 0; index--) {
            if (evaluateNetState(singleStates[index], metadata)) {
                baselineIndex = index
                break
            }
        }

        for (let index = 0; index <= baselineIndex; index++) {
            const migration = migrations[index]
            if (recorded.has(String(migration.folderMillis))) continue
            await insertHistoryRow(client, migration)
            recorded.add(String(migration.folderMillis))
            result.reconciled += 1
        }

        for (let index = baselineIndex + 1; index < migrations.length; index++) {
            const migration = migrations[index]
            const marker = String(migration.folderMillis)
            if (recorded.has(marker)) continue

            const parsed = parsedMigrations[index]
            if (evaluateNetState(singleStates[index], metadata)) {
                await insertHistoryRow(client, migration)
                recorded.add(marker)
                result.reconciled += 1
                continue
            }

            await executeMigration(client, migration, parsed, metadata)
            recorded.add(marker)
            result.applied += 1
            metadata = await loadSchemaMetadata(client)
        }

        return result
    } finally {
        if (acquired) {
            await client
                .query("SELECT pg_advisory_unlock($1::bigint)", [lockKey])
                .catch(() => {})
        }
        await client.end().catch(() => {})
    }
}
