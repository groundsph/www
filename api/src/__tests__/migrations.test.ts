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
    return `"${value.replace(/"/g, "\"\"")}"`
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

interface FixtureMigration {
    tag: string
    sql: string
}

interface Fixture {
    dir: string
    base: number
}

/**
 * Write a Drizzle-compatible journal/folder into a temporary directory. The
 * `base` millisecond timestamp stays stable across rewrites so appended
 * entries keep strictly increasing `when` values.
 */
function writeFixture(
    migrations: FixtureMigration[],
    options?: { dir?: string; base?: number }
): Fixture {
    const dir =
        options?.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), "groundsph-migrations-"))
    const base = options?.base ?? Date.now()
    fs.mkdirSync(path.join(dir, "meta"), { recursive: true })
    fs.writeFileSync(
        path.join(dir, "meta", "_journal.json"),
        JSON.stringify(
            {
                version: "7",
                dialect: "postgresql",
                entries: migrations.map((migration, idx) => ({
                    idx,
                    version: "7",
                    when: base + idx * 1000,
                    tag: migration.tag,
                    breakpoints: true,
                })),
            },
            null,
            2
        )
    )
    for (const migration of migrations) {
        fs.writeFileSync(
            path.join(dir, `${migration.tag}.sql`),
            migration.sql
        )
    }
    return { dir, base }
}

function writeSlowFixtureMigrations(): string {
    return writeFixture([
        {
            tag: "0000_slow_marker",
            sql: [
                "SELECT pg_sleep(0.75);",
                "--> statement-breakpoint",
                "CREATE TABLE migration_once_marker (id serial PRIMARY KEY, note text NOT NULL);",
                "--> statement-breakpoint",
                "INSERT INTO migration_once_marker (note) VALUES ('applied');",
                "",
            ].join("\n"),
        },
    ]).dir
}

async function runMigrationProcess(
    databaseUrl: string,
    migrationsFolder: string
): Promise<{ code: number; stdout: string; stderr: string }> {
    const child = Bun.spawn(["bun", "src/migrate.ts"], {
        cwd: apiRoot,
        env: {
            ...process.env,
            DATABASE_URL: databaseUrl,
            MIGRATIONS_DIR: migrationsFolder,
        },
        stdout: "pipe",
        stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout as ReadableStream).text(),
        new Response(child.stderr as ReadableStream).text(),
    ])
    return { code, stdout, stderr }
}

async function runSql(
    url: string,
    sql: string,
    params?: unknown[]
): Promise<void> {
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        await client.query(sql, params)
    } finally {
        await client.end()
    }
}

async function countRows(url: string, sql: string, params?: unknown[]): Promise<number> {
    const client = new Client({ connectionString: url })
    await client.connect()
    try {
        const result = await client.query<{ count: string }>(sql, params)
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

    test.skipIf(adminUrl === null)(
        "reconciles a schema that already exists when migration history is empty",
        async () => {
            const database = await createTemporaryDatabase(adminUrl!)
            const fixture = writeFixture([
                {
                    tag: "0000_initial_schema",
                    sql: [
                        `CREATE TYPE "public"."badge_category" AS ENUM('achievement', 'monetary', 'social');`,
                        "--> statement-breakpoint",
                        `CREATE TABLE "baseline_marker" ("id" serial PRIMARY KEY, "category" "public"."badge_category" NOT NULL);`,
                        "",
                    ].join("\n"),
                },
            ])
            try {
                const first = await runMigrationProcess(database.url, fixture.dir)
                expect(first.code, first.stderr).toBe(0)
                expect(first.stdout).toContain("1 applied, 0 already present")

                // Simulate `bun db:push`: the schema exists but there is no
                // Drizzle migration history at all.
                await runSql(database.url, "DROP SCHEMA drizzle CASCADE")

                const second = await runMigrationProcess(database.url, fixture.dir)
                expect(second.code, second.stderr).toBe(0)
                expect(second.stdout).toContain("0 applied, 1 already present")
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM pg_type WHERE typname = 'badge_category'"
                    )
                ).toBe(1)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(1)

                const third = await runMigrationProcess(database.url, fixture.dir)
                expect(third.code, third.stderr).toBe(0)
                expect(third.stdout).toContain("0 applied, 0 already present")
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(1)
            } finally {
                fs.rmSync(fixture.dir, { recursive: true, force: true })
                await dropTemporaryDatabase(adminUrl!, database.name)
            }
        },
        15_000
    )

    test.skipIf(adminUrl === null)(
        "reconciles additive migrations applied out of band while history stops earlier",
        async () => {
            const database = await createTemporaryDatabase(adminUrl!)
            const migrations: FixtureMigration[] = [
                {
                    tag: "0000_create_menu_items",
                    sql: `CREATE TABLE "menu_items" ("id" serial PRIMARY KEY, "name" text NOT NULL);`,
                },
                {
                    tag: "0001_add_price",
                    sql: `ALTER TABLE "menu_items" ADD COLUMN "price" integer;`,
                },
                {
                    tag: "0002_add_allergens",
                    sql: `ALTER TABLE "menu_items" ADD COLUMN "allergens" text[];`,
                },
                {
                    tag: "0003_add_showcase",
                    sql: `ALTER TABLE "menu_items" ADD COLUMN "is_showcased" boolean DEFAULT false;`,
                },
            ]
            const fixture = writeFixture(migrations)
            try {
                const initial = await runMigrationProcess(database.url, fixture.dir)
                expect(initial.code, initial.stderr).toBe(0)
                expect(initial.stdout).toContain("4 applied, 0 already present")

                // Simulate production's copy: the 0002/0003 columns are
                // physically present, but history stops at 0001.
                await runSql(
                    database.url,
                    "DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= $1",
                    [fixture.base + 2000]
                )
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(2)

                const reconciled = await runMigrationProcess(database.url, fixture.dir)
                expect(reconciled.code, reconciled.stderr).toBe(0)
                expect(reconciled.stdout).toContain("0 applied, 2 already present")
                expect(
                    await countRows(
                        database.url,
                        `SELECT count(*)::text AS count
                         FROM information_schema.columns
                         WHERE table_name = 'menu_items'
                           AND column_name IN ('allergens', 'is_showcased')`
                    )
                ).toBe(2)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(4)

                const rerun = await runMigrationProcess(database.url, fixture.dir)
                expect(rerun.code, rerun.stderr).toBe(0)
                expect(rerun.stdout).toContain("0 applied, 0 already present")
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(4)

                // A genuinely new journaled migration after reconciliation is
                // applied once and only once.
                writeFixture(
                    [
                        ...migrations,
                        {
                            tag: "0004_add_spice_level",
                            sql: `ALTER TABLE "menu_items" ADD COLUMN "spice_level" integer;`,
                        },
                    ],
                    { dir: fixture.dir, base: fixture.base }
                )
                const applied = await runMigrationProcess(database.url, fixture.dir)
                expect(applied.code, applied.stderr).toBe(0)
                expect(applied.stdout).toContain("1 applied, 0 already present")
                expect(
                    await countRows(
                        database.url,
                        `SELECT count(*)::text AS count
                         FROM information_schema.columns
                         WHERE table_name = 'menu_items' AND column_name = 'spice_level'`
                    )
                ).toBe(1)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(5)

                const finalRerun = await runMigrationProcess(database.url, fixture.dir)
                expect(finalRerun.code, finalRerun.stderr).toBe(0)
                expect(finalRerun.stdout).toContain("0 applied, 0 already present")
            } finally {
                fs.rmSync(fixture.dir, { recursive: true, force: true })
                await dropTemporaryDatabase(adminUrl!, database.name)
            }
        },
        20_000
    )

    test.skipIf(adminUrl === null)(
        "does not baseline a drop-only migration against an empty database",
        async () => {
            const database = await createTemporaryDatabase(adminUrl!)
            const fixture = writeFixture([
                {
                    tag: "0000_create_objects",
                    sql: [
                        `CREATE TABLE "kept_table" ("id" serial PRIMARY KEY);`,
                        "--> statement-breakpoint",
                        `CREATE TABLE "retired_table" ("id" serial PRIMARY KEY);`,
                        "",
                    ].join("\n"),
                },
                {
                    tag: "0001_drop_retired",
                    sql: `DROP TABLE "retired_table";`,
                },
            ])
            try {
                const result = await runMigrationProcess(database.url, fixture.dir)
                expect(result.code, result.stderr).toBe(0)
                expect(result.stdout).toContain("2 applied, 0 already present")
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM information_schema.tables WHERE table_name = 'kept_table'"
                    )
                ).toBe(1)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM information_schema.tables WHERE table_name = 'retired_table'"
                    )
                ).toBe(0)
                expect(
                    await countRows(
                        database.url,
                        "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations"
                    )
                ).toBe(2)
            } finally {
                fs.rmSync(fixture.dir, { recursive: true, force: true })
                await dropTemporaryDatabase(adminUrl!, database.name)
            }
        },
        15_000
    )
})
