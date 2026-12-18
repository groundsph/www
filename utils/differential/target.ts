import fs from "node:fs"
import type { Client } from "pg"
import {
    diffCatalogs,
    diffRowCounts,
    findLatestManifest,
    formatCatalogDifference,
    formatRowCountDifference,
    readDatabaseCatalog,
    readMigrationHistory,
    readRehearsalBackupManifest,
    readRowCounts,
    readServerIdentity,
    type DatabaseCatalog,
    type DatabaseCatalogDiff,
    type MigrationHistory,
    type RehearsalBackupManifest,
    type RowCountDiff,
} from "@/utils/database/rehearsal"

type Queryable = Pick<Client, "query">

export interface RestoredCopyEvidence {
    database: string
    serverVersion: string
    manifestPath: string
    manifest: RehearsalBackupManifest
    catalog: DatabaseCatalog
    rowCounts: Record<string, number>
    migrationHistory: MigrationHistory
    totalRows: number
    catalogDiff: DatabaseCatalogDiff
    rowCountDiff: RowCountDiff
}

export function assertRehearsalDatabaseUrl(raw: string): URL {
    let parsed: URL
    try {
        parsed = new URL(raw)
    } catch {
        throw new Error("Differential target is not a valid database URL")
    }
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
        throw new Error(
            "Differential target must use postgres:// or postgresql://",
        )
    }
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""))
    if (!name) {
        throw new Error("Differential target must name a database")
    }
    const lower = name.toLowerCase()
    if (["postgres", "template0", "template1"].includes(lower)) {
        throw new Error(
            `Refusing to use maintenance database "${name}": target must be a rehearsal database restored from production`,
        )
    }
    if (/(^|[_-])(dev|scratch|gph-dev)([_-]|$)/i.test(name)) {
        throw new Error(
            `Refusing to run the differential harness against scratch database "${name}": target must be a rehearsal database restored from production`,
        )
    }
    if (!/rehearsal/i.test(name)) {
        throw new Error(
            `Refusing to run the differential harness against "${name}": target must be a rehearsal database restored from production (database name must contain "rehearsal")`,
        )
    }
    return parsed
}

export interface VerifyRestoredCopyOptions {
    manifestPath?: string
    backupDir?: string
}

export async function verifyRestoredCopy(
    client: Queryable,
    options: VerifyRestoredCopyOptions = {},
): Promise<RestoredCopyEvidence> {
    const backupDir =
        options.backupDir ?? process.env.GROUNDSPH_BACKUP_DIR
    const manifestPath =
        options.manifestPath ??
        process.env.REHEARSAL_BACKUP_MANIFEST ??
        (backupDir ? findLatestManifest(backupDir) : null)
    if (!manifestPath) {
        const searched = backupDir ?? "(no backup directory configured)"
        throw new Error(
            `No restored-copy backup manifest found in ${searched}; refusing to run the differential harness without proof the target was restored from production`,
        )
    }
    if (!fs.existsSync(manifestPath)) {
        throw new Error(
            `Restored-copy backup manifest not found: ${manifestPath}`,
        )
    }

    const manifest = readRehearsalBackupManifest(manifestPath)
    const catalog = await readDatabaseCatalog(client)
    const rowCounts = await readRowCounts(client)
    const migrationHistory = await readMigrationHistory(client)
    const identity = await readServerIdentity(client)
    const catalogDiff = diffCatalogs(manifest.catalog, catalog)
    const rowCountDiff = diffRowCounts(manifest.rowCounts, rowCounts)
    const totalRows = Object.values(rowCounts).reduce(
        (sum, count) => sum + count,
        0,
    )

    const failures: string[] = []
    if (catalog.triggers.length === 0) {
        failures.push("no database triggers present")
    }
    if (catalog.functions.length === 0) {
        failures.push("no database functions present")
    }
    if (!migrationHistory.exists) {
        failures.push(
            "migration history table drizzle.__drizzle_migrations is missing",
        )
    } else if (migrationHistory.rows === 0) {
        failures.push(
            "migration history table drizzle.__drizzle_migrations is empty",
        )
    }
    if (totalRows === 0) {
        failures.push("database has no rows")
    }
    if (!rowCountDiff.equal) {
        failures.push(
            `Row counts differ from the restored backup manifest:\n${formatRowCountDifference(manifest.rowCounts, rowCountDiff)}`,
        )
    }
    if (!catalogDiff.equal) {
        failures.push(
            `Catalog differs from the restored backup manifest:\n${formatCatalogDifference(manifest.catalog, catalog, catalogDiff)}`,
        )
    }
    if (
        !manifest.migrationHistory.exists ||
        manifest.migrationHistory.rows !== migrationHistory.rows
    ) {
        failures.push(
            `Migration history rows ${migrationHistory.rows} differ from the backup snapshot's ${manifest.migrationHistory.rows}`,
        )
    }

    if (failures.length > 0) {
        throw new Error(
            `Target is not the restored copy of production:\n- ${failures.join("\n- ")}`,
        )
    }

    return {
        database: identity.database,
        serverVersion: identity.serverVersion,
        manifestPath,
        manifest,
        catalog,
        rowCounts,
        migrationHistory,
        totalRows,
        catalogDiff,
        rowCountDiff,
    }
}
