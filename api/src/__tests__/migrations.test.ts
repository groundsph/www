import { describe, expect, test } from "bun:test"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"

const apiRoot = resolveApiRoot()

function resolveApiRoot(): string {
    return path.resolve(import.meta.dir, "../..")
}

function candidateAdminUrls(): string[] {
    const explicit =
        process.env.MIGRATION_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL
    const urls = explicit ? [explicit] : []
    const databaseUrl = process.env.DATABASE_URL
    if (databaseUrl) {
        try {
            const host = new URL(databaseUrl).hostname
            if (["localhost", "127.0.0.1", "::1"].includes(host)) {
                urls.push(databaseUrl)
            }
        } catch {
            // Ignore malformed ambient configuration.
        }
    }
    urls.push("postgresql://localhost:5432/postgres")
    return urls
}

async function reachableAdminUrl(): Promise<string | null> {
    for (const candidate of candidateAdminUrls()) {
        const client = new Client({
            connectionString: candidate,
            connectionTimeoutMillis: 1000,
        })
        try {
            await client.connect()
            await client.query("SELECT 1")
            return candidate
        } catch {
            // Try the next candidate.
        } finally {
            await client.end().catch(() => {})
        }
    }
    return null
}

function quoteIdentifier(value: string): string {
    return `"${value.replace(/"/g, '""')}"`
}

function databaseUrlFor(adminUrl: string, name: string): string {
    const url = new URL(adminUrl)
    url.pathname = `/${name}`
    return url.toString()
}

async function createTemporaryDatabase(adminUrl: string): Promise<{
    name: string
    url: string
}> {
    const name = `groundsph_api_migrate_${process.pid}_${crypto
        .randomBytes(4)
        .toString("hex")}`
    const admin = new Client({ connectionString: adminUrl })
    await admin.connect()
    try {
        await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`)
    } finally {
        await admin.end()
    }
    return { name, url: databaseUrlFor(adminUrl, name) }
}

async function dropTemporaryDatabase(adminUrl: string, name: string): Promise<void> {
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

function writeSlowFixtureMigrations(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "groundsph-migrations-"))
    fs.mkdirSync(path.join(dir, "meta"), { recursive: true })
    const when = Date.now()
    fs.writeFileSync(
        path.join(dir, "meta", "_journal.json"),
        JSON.stringify(
            {
                version: "7",
                dialect: "postgresql",
                entries: [
                    {
                        idx: 0,
                        version: "7",
                        when,
                        tag: "0000_slow_marker",
                        breakpoints: true,
                    },
                ],
            },
            null,
            2
        )
    )
    fs.writeFileSync(
        path.join(dir, "0000_slow_marker.sql"),
        [
            "SELECT pg_sleep(0.75);",
            "--> statement-breakpoint",
            "CREATE TABLE migration_once_marker (id serial PRIMARY KEY, note text NOT NULL);",
            "--> statement-breakpoint",
            "INSERT INTO migration_once_marker (note) VALUES ('applied');",
            "",
        ].join("\n")
    )
    return dir
}

async function countRows(url: string, sql: string): Promise<number> {
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        const result = await client.query<{ count: string }>(sql)
        return Number(result.rows[0]?.count ?? 0)
    } finally {
        await client.end()
    }
}

const adminUrl = await reachableAdminUrl()

describe("scheduled migration runner", () => {
    test("targets the repository's single root migration history", () => {
        const migrationsFolder = path.resolve(apiRoot, "../drizzle/migrations")
        expect(fs.existsSync(path.join(migrationsFolder, "meta", "_journal.json"))).toBe(true)
        const pkg = JSON.parse(
            fs.readFileSync(path.join(apiRoot, "package.json"), "utf8")
        ) as { scripts: Record<string, string> }
        expect(pkg.scripts.start).not.toContain("migrate")
        expect(pkg.scripts.migrate).toBeTruthy()
    })

    test.skipIf(adminUrl === null)(
        "runs a migration exactly once when two instances start at the same time",
        async () => {
            const database = await createTemporaryDatabase(adminUrl!)
            const fixtureDir = writeSlowFixtureMigrations()
            try {
                const runMigration = () =>
                    Bun.spawn(["bun", "src/migrate.ts"], {
                        cwd: apiRoot,
                        env: {
                            ...process.env,
                            DATABASE_URL: database.url,
                            MIGRATIONS_DIR: fixtureDir,
                        },
                        stdout: "pipe",
                        stderr: "pipe",
                    })

                const first = runMigration()
                const second = runMigration()
                const [firstCode, secondCode] = await Promise.all([
                    first.exited,
                    second.exited,
                ])
                const [firstErr, secondErr] = await Promise.all([
                    new Response(first.stderr as ReadableStream).text(),
                    new Response(second.stderr as ReadableStream).text(),
                ])

                expect(firstCode, firstErr).toBe(0)
                expect(secondCode, secondErr).toBe(0)

                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM migration_once_marker"
                    )
                ).toBe(1)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(1)
            } finally {
                fs.rmSync(fixtureDir, { recursive: true, force: true })
                await dropTemporaryDatabase(adminUrl!, database.name)
            }
        },
        15_000
    )
})
