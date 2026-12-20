#!/usr/bin/env bun
/**
 * Apply the reviewed apikey user_id retirement
 * (docs/migrations/2026-12-20-retire-apikey-user-id.sql) to the DEV database
 * only. Refuses any connection whose database pathname is not exactly `dev`,
 * before opening a connection. Never connects to production.
 *
 * Dry run by default; pass --apply to execute inside one transaction and
 * verify the after-state before committing.
 */
import { config } from "dotenv"
config({ path: ".env.local", quiet: true })

import fs from "node:fs"
import path from "node:path"
import { Client } from "pg"

const APPLY = process.argv.includes("--apply")
const SQL_PATH = path.join(
    process.cwd(),
    "docs",
    "migrations",
    "2026-12-20-retire-apikey-user-id.sql",
)

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
    console.error("DATABASE_URL is required")
    process.exit(1)
}

function databaseName(raw: string): string {
    let parsed: URL
    try {
        parsed = new URL(raw)
    } catch {
        throw new Error("DATABASE_URL is not a valid connection URL")
    }
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        throw new Error("DATABASE_URL must use postgres:// or postgresql://")
    }
    return decodeURIComponent(parsed.pathname.replace(/^\//, ""))
}

const targetName = databaseName(connectionString)
if (targetName !== "dev") {
    console.error(
        `Refusing to retire apikey.user_id on "${targetName || "(unnamed)"}": this script only targets the DEV database ("dev"). Production execution is deferred.`,
    )
    process.exit(1)
}

async function inventory(client: Client) {
    const columns = await client.query<{ column_name: string; is_nullable: string }>(
        `SELECT column_name, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'apikey'
            AND column_name IN ('config_id', 'reference_id', 'user_id')
          ORDER BY column_name`,
    )
    const constraints = await client.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'public.apikey'::regclass
            AND conname = 'apikey_user_id_user_id_fk'`,
    )
    const indexes = await client.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes
          WHERE schemaname = 'public' AND tablename = 'apikey'
            AND indexname = 'apikey_userId_idx'`,
    )
    const counts = await client.query<{
        total: string
        null_reference: string
        new_rows_without_legacy: string
    }>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE reference_id IS NULL)::text AS null_reference,
                count(*) FILTER (WHERE reference_id IS NOT NULL)::text AS new_rows_without_legacy
           FROM apikey`,
    )
    return {
        columns: columns.rows,
        constraints: constraints.rows.map((row) => row.conname),
        indexes: indexes.rows.map((row) => row.indexname),
        counts: counts.rows[0]!,
    }
}

const client = new Client({ connectionString })
await client.connect()
try {
    const database = await client.query<{ database: string }>(
        "SELECT current_database() AS database",
    )
    console.log(`Target database: ${database.rows[0]?.database}`)
    if (database.rows[0]?.database !== "dev") {
        throw new Error(
            `Connected database "${database.rows[0]?.database}" is not "dev"; refusing`,
        )
    }

    const before = await inventory(client)
    const columnNames = before.columns.map((column) => column.column_name)
    console.log(
        `Before: columns=[${before.columns
            .map((column) => `${column.column_name}${column.is_nullable === "YES" ? "?" : ""}`)
            .join(", ")}] constraints=[${before.constraints.join(", ")}] indexes=[${before.indexes.join(", ")}] rows=${before.counts.total} null_reference_id=${before.counts.null_reference}`,
    )

    if (columnNames.includes("user_id")) {
        if (!columnNames.includes("config_id") || !columnNames.includes("reference_id")) {
            throw new Error(
                "apikey is missing config_id/reference_id; apply migration 0046 first",
            )
        }
        if (Number(before.counts.null_reference) > 0) {
            throw new Error(
                "apikey has rows with NULL reference_id; backfill before retiring user_id",
            )
        }
    }

    if (!APPLY) {
        console.log(
            "Dry run — pass --apply to retire apikey.user_id on DEV after taking a fresh backup.",
        )
        process.exitCode = 0
    } else {
        const sql = fs.readFileSync(SQL_PATH, "utf8")
        await client.query("BEGIN")
        try {
            if (columnNames.includes("user_id")) {
                await client.query(sql)
            }
            const after = await inventory(client)
            const afterColumns = after.columns.map((column) => column.column_name)
            if (afterColumns.includes("user_id")) {
                throw new Error("apikey.user_id still present after retirement")
            }
            if (!afterColumns.includes("config_id") || !afterColumns.includes("reference_id")) {
                throw new Error("apikey config_id/reference_id missing after retirement")
            }
            if (after.constraints.length > 0 || after.indexes.length > 0) {
                throw new Error("legacy apikey user_id constraint/index still present")
            }
            if (after.counts.total !== before.counts.total) {
                throw new Error(
                    `apikey row count changed from ${before.counts.total} to ${after.counts.total}`,
                )
            }
            await client.query("COMMIT")
            console.log(
                `Committed: apikey.user_id retired (rows preserved: ${after.counts.total}).`,
            )
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {})
            throw error
        }
    }
} finally {
    await client.end().catch(() => {})
}
