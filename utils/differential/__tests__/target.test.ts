import { afterAll, describe, expect, test } from "bun:test"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"
import {
    assertRehearsalDatabaseUrl,
    verifyRestoredCopy,
} from "../target"

const rehearsalUrl =
    process.env.REHEARSAL_DATABASE_URL ??
    "postgresql://localhost:5432/groundsph_rehearsal"

async function adminClient(): Promise<Client | null> {
    const client = new Client({
        connectionString: "postgresql://localhost:5432/postgres",
        connectionTimeoutMillis: 1000,
    })
    try {
        await client.connect()
        return client
    } catch {
        await client.end().catch(() => {})
        return null
    }
}

const admin = await adminClient()
const rehearsal = new Client({
    connectionString: rehearsalUrl,
    connectionTimeoutMillis: 1000,
})
let rehearsalAvailable = false
try {
    await rehearsal.connect()
    rehearsalAvailable = true
} catch {
    await rehearsal.end().catch(() => {})
}

afterAll(async () => {
    await Promise.all([
        admin?.end().catch(() => {}),
        rehearsal.end().catch(() => {}),
    ])
})

describe("rehearsal target selection", () => {
    test("accepts a rehearsal database URL", () => {
        const url = assertRehearsalDatabaseUrl(rehearsalUrl)
        expect(url.pathname.replace(/^\//, "")).toContain("rehearsal")
    })

    test("refuses the empty scratch/dev databases and production", () => {
        const refused = [
            "postgresql://localhost:5432/dev",
            "postgresql://localhost:5432/gph-dev",
            "postgresql://db.example.test:6001/dev",
            "postgresql://db.example.test:6000/groundsph",
            "postgresql://localhost:5432/postgres",
            "postgresql://localhost:5432/template1",
            "mysql://localhost:3306/groundsph_rehearsal",
        ]
        for (const candidate of refused) {
            expect(() => assertRehearsalDatabaseUrl(candidate)).toThrow(
                /rehearsal|postgres/i,
            )
        }
    })
})

describe("restored copy verification", () => {
    test.skipIf(admin === null)(
        "refuses an empty scratch database even when its name says rehearsal",
        async () => {
            const name = `groundsph_rehearsal_empty_${process.pid}`
            const url = `postgresql://localhost:5432/${name}`
            try {
                await admin!.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
                await admin!.query(`CREATE DATABASE "${name}"`)
                const client = new Client({ connectionString: url })
                await client.connect()
                try {
                    await expect(verifyRestoredCopy(client)).rejects.toThrow()
                } finally {
                    await client.end()
                }
            } finally {
                await admin!.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
            }
        },
        15_000,
    )

    test.skipIf(!rehearsalAvailable)(
        "accepts the restored rehearsal copy and ties it to its backup manifest",
        async () => {
            const evidence = await verifyRestoredCopy(rehearsal, {
                backupDir:
                    process.env.GROUNDSPH_BACKUP_DIR ??
                    path.join(os.homedir(), "groundsph-backups"),
            })
            expect(evidence.database).toBe("groundsph_rehearsal")
            expect(evidence.manifestPath).toContain(".manifest.json")
            expect(evidence.manifest.backup.fileName).toMatch(
                /^groundsph-prod-.*\.sql$/,
            )
            expect(evidence.migrationHistory.exists).toBe(true)
            expect(evidence.migrationHistory.rows).toBeGreaterThan(0)
            expect(evidence.catalog.triggers.length).toBeGreaterThan(0)
            expect(evidence.catalog.functions.length).toBeGreaterThan(0)
            expect(Object.keys(evidence.rowCounts).length).toBeGreaterThan(0)
            expect(evidence.totalRows).toBeGreaterThan(0)
            expect(evidence.rowCountDiff.equal).toBe(true)
            expect(evidence.catalogDiff.equal).toBe(true)
        },
        15_000,
    )
})
