import { spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { config } from "dotenv"
import { Client } from "pg"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

export interface TemporaryRehearsalDatabase {
    name: string
    url: string
    adminUrl: string
    drop: () => Promise<void>
}

const DEFAULT_REHEARSAL_URL = "postgresql://localhost:5432/groundsph_rehearsal"

function quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`
}

function databaseUrlFor(adminUrl: string, name: string): string {
    const url = new URL(adminUrl)
    url.pathname = `/${name}`
    return url.toString()
}

async function reachable(url: string): Promise<boolean> {
    const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 1500,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

function adminUrlFor(url: string): string {
    const parsed = new URL(url)
    parsed.pathname = "/postgres"
    return parsed.toString()
}

async function resolveAdminUrl(): Promise<string | null> {
    const candidates: string[] = []
    const explicit = process.env.TEST_DATABASE_URL
    if (explicit) candidates.push(explicit)
    const rehearsalUrl = process.env.REHEARSAL_DATABASE_URL ?? DEFAULT_REHEARSAL_URL
    candidates.push(adminUrlFor(rehearsalUrl))
    candidates.push("postgresql://localhost:5432/postgres")

    for (const candidate of Array.from(new Set(candidates))) {
        if (await reachable(candidate)) return candidate
    }
    return null
}

/**
 * Create an empty temporary database carrying the restored production schema
 * (tables, enums, foreign keys, existing triggers/functions) but no rows.
 * Returns null when no local PostgreSQL rehearsal copy is available, so the
 * tests can skip cleanly on a machine without one.
 */
export async function createTemporaryRehearsalDatabase(): Promise<TemporaryRehearsalDatabase | null> {
    const sourceUrl = process.env.SCHEMA_SOURCE_DATABASE_URL ?? process.env.REHEARSAL_DATABASE_URL ?? DEFAULT_REHEARSAL_URL
    if (!(await reachable(sourceUrl))) return null
    const adminUrl = await resolveAdminUrl()
    if (!adminUrl) return null

    const name = `groundsph_invariants_${process.pid}_${crypto
        .randomBytes(4)
        .toString("hex")}`
    const url = databaseUrlFor(adminUrl, name)
    const admin = new Client({ connectionString: adminUrl })
    await admin.connect()
    try {
        await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`)
    } finally {
        await admin.end()
    }

    try {
        const dump = spawnSync(
            "pg_dump",
            ["--schema-only", "--no-owner", "--no-privileges", sourceUrl],
            { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
        )
        if (dump.error) throw dump.error
        if (dump.status !== 0) {
            throw new Error(`pg_dump failed: ${dump.stderr || dump.stdout}`)
        }

        const restore = spawnSync(
            "psql",
            [
                "--no-psqlrc",
                "--quiet",
                "--set=ON_ERROR_STOP=1",
                `--dbname=${url}`,
            ],
            {
                input: dump.stdout,
                encoding: "utf8",
                maxBuffer: 64 * 1024 * 1024,
            }
        )
        if (restore.error) throw restore.error
        if (restore.status !== 0) {
            throw new Error(`schema restore failed: ${restore.stderr || restore.stdout}`)
        }
    } catch (error) {
        await dropDatabase(adminUrl, name).catch(() => {})
        throw error
    }

    return {
        name,
        url,
        adminUrl,
        drop: () => dropDatabase(adminUrl, name),
    }
}

async function dropDatabase(adminUrl: string, name: string): Promise<void> {
    const admin = new Client({ connectionString: adminUrl })
    await admin.connect()
    try {
        await admin.query(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
            [name]
        )
        await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`)
    } finally {
        await admin.end()
    }
}

export interface JournalEntry {
    idx: number
    tag: string
}

export function readJournalEntries(): JournalEntry[] {
    const journalPath = path.join(
        process.cwd(),
        "drizzle",
        "migrations",
        "meta",
        "_journal.json"
    )
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
        entries: JournalEntry[]
    }
    return journal.entries
}

/**
 * Apply every tracked migration at or after `fromIdx` in journal order. The
 * temporary database starts at the restored production snapshot, whose
 * migration history ends just before the shared-invariants migration.
 */
export async function applyMigrationsFrom(databaseUrl: string, fromIdx: number): Promise<string[]> {
    const entries = readJournalEntries()
        .filter((entry) => entry.idx >= fromIdx)
        .sort((a, b) => a.idx - b.idx)
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    const applied: string[] = []
    try {
        for (const entry of entries) {
            const filePath = path.join(
                process.cwd(),
                "drizzle",
                "migrations",
                `${entry.tag}.sql`
            )
            const sql = fs.readFileSync(filePath, "utf8")
            await client.query(sql)
            applied.push(entry.tag)
        }
    } finally {
        await client.end()
    }
    return applied
}

export async function withClient<T>(
    databaseUrl: string,
    fn: (client: Client) => Promise<T>
): Promise<T> {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end()
    }
}
