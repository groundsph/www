/**
 * Create or refresh the rehearsal database from a logical backup of production.
 *
 * A rehearsal database is a restored copy of production, never the empty
 * scratch database (`gph-dev`): it carries production's rows, triggers,
 * functions and the `drizzle.__drizzle_migrations` table, so a migration can
 * be rehearsed against it without risking live data.
 *
 * Usage:
 *   PRODUCTION_DATABASE_URL=... REHEARSAL_DATABASE_URL=... \
 *     bun run scripts/rehearsal-database.ts
 *
 * Environment:
 *   PRODUCTION_DATABASE_URL  Production connection string (required).
 *   REHEARSAL_DATABASE_URL   Rehearsal database connection string. Defaults
 *                            to postgresql://localhost:5432/groundsph_rehearsal
 *   GROUNDSPH_BACKUP_DIR     Where the dump and manifest are stored. Defaults
 *                            to ~/groundsph-backups
 *
 * Options:
 *   --production-url <url>   Override PRODUCTION_DATABASE_URL.
 *   --rehearsal-url <url>    Override REHEARSAL_DATABASE_URL.
 *   --backup-dir <dir>       Override GROUNDSPH_BACKUP_DIR.
 *   --report <path>          Write a markdown rehearsal report.
 *   --no-report              Do not write a report.
 *
 * The backup is taken with `pg_dump --format=custom` inside an exported
 * repeatable-read snapshot, and row counts/catalog/migration history are read
 * from that same snapshot and saved next to the dump as a manifest. The
 * rehearsal database is dropped and recreated, restored with `pg_restore`,
 * then verified against the manifest.
 */

import { spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"
import {
    diffCatalogs,
    diffRowCounts,
    formatCatalogDifference,
    formatRowCountDifference,
    readDatabaseCatalog,
    readMigrationHistory,
    readRowCounts,
    readServerIdentity,
    type DatabaseCatalog,
    type MigrationHistory,
    type RehearsalBackupManifest,
} from "@/utils/database/rehearsal"

const DEFAULT_REHEARSAL_URL = "postgresql://localhost:5432/groundsph_rehearsal"
const DEFAULT_BACKUP_DIR = path.join(os.homedir(), "groundsph-backups")

function argValue(args: string[], name: string): string | undefined {
    const index = args.indexOf(name)
    if (index === -1) return undefined
    const value = args[index + 1]
    if (!value) throw new Error(`${name} requires a value`)
    return value
}

function parseConnectionUrl(value: string, label: string): URL {
    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        throw new Error(`${label} is not a valid connection URL`)
    }
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        throw new Error(`${label} must use postgres:// or postgresql://`)
    }
    const database = parsed.pathname.replace(/^\//, "")
    if (!database) throw new Error(`${label} must name a database`)
    return parsed
}

function databaseName(url: URL): string {
    return decodeURIComponent(url.pathname.replace(/^\//, ""))
}

function targetLabel(url: URL): string {
    const port = url.port || "5432"
    return `${url.hostname}:${port}/${databaseName(url)}`
}

function assertSafeRehearsalTarget(productionUrl: URL, rehearsalUrl: URL): void {
    const production = targetLabel(productionUrl)
    const rehearsal = targetLabel(rehearsalUrl)
    if (production === rehearsal) {
        throw new Error(
            `Refusing to overwrite the production target (${production}) with a rehearsal restore`
        )
    }
    if (productionUrl.hostname === rehearsalUrl.hostname) {
        const samePort =
            (productionUrl.port || "5432") === (rehearsalUrl.port || "5432")
        if (samePort) {
            throw new Error(
                "Refusing to use a rehearsal database on the production server"
            )
        }
    }
    const name = databaseName(rehearsalUrl)
    if (["postgres", "template0", "template1"].includes(name)) {
        throw new Error(`Refusing to use maintenance database "${name}" as rehearsal`)
    }
    if (!/rehearsal/i.test(name)) {
        throw new Error(
            `Refusing to drop/create "${name}": the rehearsal database name must contain "rehearsal"`
        )
    }
}

function quoteIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`
}

function sha256File(filePath: string): string {
    return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex")
}

function sanitize(text: string, secrets: string[]): string {
    let output = text
    for (const secret of secrets) {
        if (!secret) continue
        output = output.split(secret).join("[redacted]")
    }
    return output
}

function runCommand(
    command: string,
    args: string[],
    secrets: string[]
): void {
    const result = spawnSync(command, args, { encoding: "utf8" })
    if (result.error) throw result.error
    if (result.status !== 0) {
        const detail = sanitize(
            [result.stderr, result.stdout].filter(Boolean).join("\n").trim(),
            secrets
        )
        throw new Error(`${command} failed (exit ${result.status}): ${detail}`)
    }
}

function backupTimestamp(date: Date): string {
    return date
        .toISOString()
        .replace(/\.\d{3}Z$/, "Z")
        .replace(/[-:]/g, "")
}

const COLUMN_VERSION_OPTION =
    /^\s*ALTER TABLE\s+.*\s+ALTER COLUMN\s+.*\s+SET\s*\(pg_attver=[^)]*\);\s*$/

/**
 * PostgreSQL 18 rejects the `pg_attver` column option production carries on
 * three array columns, so the restore-ready copy omits only those option
 * statements. Columns, defaults, data, functions and triggers are untouched.
 */
function buildRestoreScript(
    rawDumpPath: string,
    restorePath: string
): { omitted: number } {
    const rawLines = fs.readFileSync(rawDumpPath, "utf8").split(/\r?\n/)
    const kept: string[] = []
    let omitted = 0
    for (const line of rawLines) {
        if (COLUMN_VERSION_OPTION.test(line)) {
            omitted += 1
            continue
        }
        kept.push(line)
    }
    fs.writeFileSync(restorePath, kept.join("\n"))
    return { omitted }
}

interface Capture {
    catalog: DatabaseCatalog
    rowCounts: Record<string, number>
    migrationHistory: MigrationHistory
    identity: { database: string; serverVersion: string }
    snapshot: string
}

async function captureProductionSnapshot(
    productionUrl: string,
    backupPath: string
): Promise<Capture> {
    const client = new Client({ connectionString: productionUrl })
    await client.connect()
    try {
        await client.query(
            "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
        )
        const snapshotResult = await client.query<{ snapshot: string }>(
            "SELECT pg_export_snapshot() AS snapshot"
        )
        const snapshot = snapshotResult.rows[0]?.snapshot
        if (!snapshot) throw new Error("Production database did not export a snapshot")

        const catalog = await readDatabaseCatalog(client)
        const rowCounts = await readRowCounts(client)
        const migrationHistory = await readMigrationHistory(client)
        const identity = await readServerIdentity(client)

        runCommand(
            "pg_dump",
            [
                "--format=plain",
                "--no-owner",
                "--no-privileges",
                `--snapshot=${snapshot}`,
                `--file=${backupPath}`,
                productionUrl,
            ],
            [productionUrl]
        )

        await client.query("COMMIT")
        return { catalog, rowCounts, migrationHistory, identity, snapshot }
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {})
        throw error
    } finally {
        await client.end()
    }
}

async function recreateRehearsalDatabase(rehearsalUrl: URL): Promise<void> {
    const adminUrl = new URL(rehearsalUrl.toString())
    adminUrl.pathname = "/postgres"
    const name = databaseName(rehearsalUrl)
    const admin = new Client({ connectionString: adminUrl.toString() })
    await admin.connect()
    try {
        await admin.query(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
            [name]
        )
        await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(name)} WITH (FORCE)`)
        await admin.query(`CREATE DATABASE ${quoteIdentifier(name)}`)
    } finally {
        await admin.end()
    }
}

function restoreBackup(restorePath: string, rehearsalUrl: string): void {
    runCommand(
        "psql",
        [
            "--no-psqlrc",
            "--quiet",
            "--set=ON_ERROR_STOP=1",
            `--dbname=${rehearsalUrl}`,
            `--file=${restorePath}`,
        ],
        [rehearsalUrl]
    )
}

interface RestoreVerification {
    catalog: DatabaseCatalog
    rowCounts: Record<string, number>
    migrationHistory: MigrationHistory
    identity: { database: string; serverVersion: string }
    catalogDiff: ReturnType<typeof diffCatalogs>
    rowCountDiff: ReturnType<typeof diffRowCounts>
}

async function verifyRestore(
    rehearsalUrl: string,
    manifest: RehearsalBackupManifest
): Promise<RestoreVerification> {
    const client = new Client({ connectionString: rehearsalUrl })
    await client.connect()
    try {
        const catalog = await readDatabaseCatalog(client)
        const rowCounts = await readRowCounts(client)
        const migrationHistory = await readMigrationHistory(client)
        const identity = await readServerIdentity(client)
        return {
            catalog,
            rowCounts,
            migrationHistory,
            identity,
            catalogDiff: diffCatalogs(manifest.catalog, catalog),
            rowCountDiff: diffRowCounts(manifest.rowCounts, rowCounts),
        }
    } finally {
        await client.end()
    }
}

function buildReport(
    manifest: RehearsalBackupManifest,
    manifestPath: string,
    rehearsalUrl: URL,
    verification: RestoreVerification
): string {
    const tables = Object.keys(verification.rowCounts).sort()
    const totalRows = tables.reduce(
        (sum, table) => sum + verification.rowCounts[table],
        0
    )
    const lines = [
        `# Rehearsal database restore — ${manifest.createdAt}`,
        "",
        `- Result: **PASS**`,
        `- Logical backup of production: \`${manifest.backup.fileName}\``,
        `- Backup path: \`${manifest.backup.path}\``,
        `- Backup SHA-256: \`${manifest.backup.sha256}\``,
        `- Backup size: ${manifest.backup.bytes} bytes`,
        ...(manifest.restore
            ? [
                  `- Restored into the rehearsal database from: \`${manifest.restore.fileName}\``,
                  `- Restore script path: \`${manifest.restore.path}\``,
                  `- Restore script SHA-256: \`${manifest.restore.sha256}\``,
                  `- Compatibility omission: ${manifest.restore.omittedColumnVersionOptions} \`pg_attver\` column-option statements (unsupported by local PostgreSQL 18; no columns, rows, functions or triggers omitted)`,
              ]
            : []),
        `- Backup manifest: \`${manifestPath}\``,
        `- Source: production database \`${manifest.source.database}\` (${manifest.source.serverVersion})`,
        `- Rehearsal target: \`${targetLabel(rehearsalUrl)}\` (${verification.identity.serverVersion})`,
        "- Scratch database \`gph-dev\` was not used (it is empty, has no triggers or functions, and has no migration history table)",
        "",
        "This is a restore of production, not the empty scratch database: it was created from the",
        "logical backup named above, and its row counts, triggers and functions match the backup",
        "snapshot.",
        "",
        "## Verification",
        "",
        `- Tables: ${tables.length} (${totalRows} rows total)`,
        `- Row counts match the backup manifest: ${verification.rowCountDiff.equal ? "yes" : "NO"}`,
        `- Triggers: ${verification.catalog.triggers.length} match the backup snapshot: ${
            verification.catalogDiff.triggers.onlyInFirst.length === 0 &&
            verification.catalogDiff.triggers.onlyInSecond.length === 0
                ? "yes"
                : "NO"
        }`,
        `- Functions (non-extension, public schema): ${verification.catalog.functions.length} match the backup snapshot: ${
            verification.catalogDiff.functions.onlyInFirst.length === 0 &&
            verification.catalogDiff.functions.onlyInSecond.length === 0
                ? "yes"
                : "NO"
        }`,
        `- Migration history table \`drizzle.__drizzle_migrations\`: ${
            verification.migrationHistory.exists ? "present" : "ABSENT"
        } with ${verification.migrationHistory.rows} rows (backup snapshot had ${
            manifest.migrationHistory.rows
        })`,
        "",
        "## Restored row counts",
        "",
        "| Table | Rows |",
        "| :--- | ---: |",
        ...tables.map((table) => `| \`${table}\` | ${verification.rowCounts[table]} |`),
        "",
    ]
    return lines.join("\n")
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    const productionUrl =
        argValue(args, "--production-url") ??
        process.env.PRODUCTION_DATABASE_URL ??
        process.env.PROD_DATABASE_URL
    if (!productionUrl) {
        throw new Error(
            "PRODUCTION_DATABASE_URL is required (or pass --production-url)"
        )
    }
    const rehearsalUrl =
        argValue(args, "--rehearsal-url") ??
        process.env.REHEARSAL_DATABASE_URL ??
        DEFAULT_REHEARSAL_URL
    const backupDir =
        argValue(args, "--backup-dir") ??
        process.env.GROUNDSPH_BACKUP_DIR ??
        DEFAULT_BACKUP_DIR
    const reportArg = argValue(args, "--report")
    const writeReport = !args.includes("--no-report")

    const production = parseConnectionUrl(productionUrl, "Production URL")
    const rehearsal = parseConnectionUrl(rehearsalUrl, "Rehearsal URL")
    assertSafeRehearsalTarget(production, rehearsal)

    fs.mkdirSync(backupDir, { recursive: true })
    const now = new Date()
    const stamp = backupTimestamp(now)
    const backupPath = path.join(backupDir, `groundsph-prod-${stamp}.sql`)
    const restorePath = path.join(backupDir, `groundsph-prod-${stamp}.restore.sql`)
    const manifestPath = path.join(backupDir, `groundsph-prod-${stamp}.manifest.json`)

    console.log(`Backing up production database ${databaseName(production)} to ${backupPath}`)
    const capture = await captureProductionSnapshot(productionUrl, backupPath)
    const { omitted } = buildRestoreScript(backupPath, restorePath)
    const manifest: RehearsalBackupManifest = {
        format: 1,
        createdAt: now.toISOString(),
        backup: {
            fileName: path.basename(backupPath),
            path: backupPath,
            sha256: sha256File(backupPath),
            bytes: fs.statSync(backupPath).size,
        },
        restore: {
            fileName: path.basename(restorePath),
            path: restorePath,
            sha256: sha256File(restorePath),
            bytes: fs.statSync(restorePath).size,
            omittedColumnVersionOptions: omitted,
        },
        source: capture.identity,
        catalog: capture.catalog,
        rowCounts: capture.rowCounts,
        migrationHistory: capture.migrationHistory,
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    console.log(
        `Backup written: ${manifest.backup.bytes} bytes, sha256 ${manifest.backup.sha256}`
    )
    console.log(
        `Restore script written: ${manifest.restore.bytes} bytes (${omitted} unsupported pg_attver column options omitted)`
    )

    console.log(`Recreating rehearsal database ${targetLabel(rehearsal)}`)
    await recreateRehearsalDatabase(rehearsal)
    console.log("Restoring backup into rehearsal database")
    restoreBackup(restorePath, rehearsalUrl)
    console.log("Verifying restored rehearsal database against the backup manifest")

    const verification = await verifyRestore(rehearsalUrl, manifest)
    const failures: string[] = []
    if (!verification.rowCountDiff.equal) {
        failures.push(
            `Row counts differ:\n${formatRowCountDifference(
                manifest.rowCounts,
                verification.rowCountDiff
            )}`
        )
    }
    if (!verification.catalogDiff.equal) {
        failures.push(
            `Catalog differs:\n${formatCatalogDifference(
                manifest.catalog,
                verification.catalog,
                verification.catalogDiff
            )}`
        )
    }
    if (
        !verification.migrationHistory.exists ||
        verification.migrationHistory.rows !== manifest.migrationHistory.rows
    ) {
        failures.push(
            `Migration history mismatch: expected ${manifest.migrationHistory.rows} rows, found ${
                verification.migrationHistory.exists
                    ? verification.migrationHistory.rows
                    : "no table"
            }`
        )
    }
    if (failures.length > 0) {
        throw new Error(failures.join("\n\n"))
    }

    console.log(
        `Verified: ${Object.keys(verification.rowCounts).length} tables, ${verification.catalog.triggers.length} triggers, ${verification.catalog.functions.length} functions, ${verification.migrationHistory.rows} migration history rows`
    )
    console.log(`Backup: ${backupPath}`)
    console.log(`Restore script: ${restorePath}`)
    console.log(`Manifest: ${manifestPath}`)

    if (writeReport) {
        const reportPath =
            reportArg ??
            path.join(
                process.cwd(),
                "docs",
                "rehearsals",
                `${stamp}-rehearsal-database.md`
            )
        fs.mkdirSync(path.dirname(reportPath), { recursive: true })
        fs.writeFileSync(
            reportPath,
            buildReport(manifest, manifestPath, rehearsal, verification)
        )
        console.log(`Report: ${reportPath}`)
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
})
