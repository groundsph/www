import { describe, expect, it } from "bun:test"
import {
    diffCatalogs,
    diffRowCounts,
    formatCatalogDifference,
    formatRowCountDifference,
    type DatabaseCatalog,
} from "@/utils/database/rehearsal"

const productionCatalog: DatabaseCatalog = {
    triggers: [
        "public.reviews.on_review_change",
        "public.cafes.set_updated_at_cafes",
    ],
    functions: [
        "public.update_updated_at_column()",
        "public.update_cafe_rating_stats()",
    ],
}

describe("database catalog parity", () => {
    it("reports no difference when the trigger and function sets match", () => {
        const rehearsalCatalog: DatabaseCatalog = {
            triggers: [...productionCatalog.triggers].reverse(),
            functions: [...productionCatalog.functions].reverse(),
        }

        const diff = diffCatalogs(productionCatalog, rehearsalCatalog)

        expect(diff.equal).toBe(true)
        expect(diff.triggers.onlyInFirst).toEqual([])
        expect(diff.triggers.onlyInSecond).toEqual([])
        expect(diff.functions.onlyInFirst).toEqual([])
        expect(diff.functions.onlyInSecond).toEqual([])
        expect(formatCatalogDifference(productionCatalog, rehearsalCatalog, diff)).toBe("")
    })

    it("fails a comparison when rehearsal is missing a production trigger", () => {
        const rehearsalCatalog: DatabaseCatalog = {
            triggers: ["public.cafes.set_updated_at_cafes"],
            functions: productionCatalog.functions,
        }

        const diff = diffCatalogs(productionCatalog, rehearsalCatalog)

        expect(diff.equal).toBe(false)
        expect(diff.triggers.onlyInFirst).toEqual([
            "public.reviews.on_review_change",
        ])
        expect(diff.triggers.onlyInSecond).toEqual([])
        expect(formatCatalogDifference(productionCatalog, rehearsalCatalog, diff)).toContain(
            "missing from rehearsal: public.reviews.on_review_change"
        )
    })

    it("fails a comparison when rehearsal has a trigger production does not", () => {
        const rehearsalCatalog: DatabaseCatalog = {
            triggers: [...productionCatalog.triggers, "public.reviews.on_extra"],
            functions: productionCatalog.functions,
        }

        const diff = diffCatalogs(productionCatalog, rehearsalCatalog)

        expect(diff.equal).toBe(false)
        expect(diff.triggers.onlyInFirst).toEqual([])
        expect(diff.triggers.onlyInSecond).toEqual([
            "public.reviews.on_extra",
        ])
    })

    it("fails a comparison when the function sets differ", () => {
        const rehearsalCatalog: DatabaseCatalog = {
            triggers: productionCatalog.triggers,
            functions: [
                "public.update_cafe_rating_stats()",
                "public.queue_avatar_deletion()",
            ],
        }

        const diff = diffCatalogs(productionCatalog, rehearsalCatalog)

        expect(diff.equal).toBe(false)
        expect(diff.functions.onlyInFirst).toEqual([
            "public.update_updated_at_column()",
        ])
        expect(diff.functions.onlyInSecond).toEqual([
            "public.queue_avatar_deletion()",
        ])
        const message = formatCatalogDifference(
            productionCatalog,
            rehearsalCatalog,
            diff
        )
        expect(message).toContain(
            "function missing from rehearsal: public.update_updated_at_column()"
        )
        expect(message).toContain(
            "extra function in rehearsal: public.queue_avatar_deletion()"
        )
    })
})

describe("backup row-count verification", () => {
    it("reports matching row counts", () => {
        const diff = diffRowCounts(
            { cafes: 117, user: 126 },
            { user: 126, cafes: 117 }
        )

        expect(diff.equal).toBe(true)
        expect(diff.mismatched).toEqual([])
        expect(diff.missingFromTarget).toEqual([])
        expect(diff.extraInTarget).toEqual([])
        expect(formatRowCountDifference({ cafes: 117 }, diff)).toBe("")
    })

    it("reports a restored database whose row counts differ", () => {
        const backupCounts = { cafes: 117, user: 126, profiles: 126 }
        const rehearsalCounts = { cafes: 117, user: 0, reviews: 18 }

        const diff = diffRowCounts(backupCounts, rehearsalCounts)

        expect(diff.equal).toBe(false)
        expect(diff.mismatched).toEqual([
            { table: "user", expected: 126, actual: 0 },
        ])
        expect(diff.missingFromTarget).toEqual(["profiles"])
        expect(diff.extraInTarget).toEqual(["reviews"])
        const message = formatRowCountDifference(backupCounts, diff)
        expect(message).toContain("user: expected 126, got 0")
        expect(message).toContain("missing table in rehearsal: profiles")
        expect(message).toContain("extra table in rehearsal: reviews")
    })

    it("reports a table missing from the restored database", () => {
        const diff = diffRowCounts(
            { cafes: 1, user: 2 },
            { cafes: 1 }
        )

        expect(diff.equal).toBe(false)
        expect(diff.missingFromTarget).toEqual(["user"])
    })
})

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"
import { config } from "dotenv"
import {
    findLatestManifest,
    formatCatalogDifference as formatCatalog,
    formatRowCountDifference as formatRows,
    readDatabaseCatalog,
    readMigrationHistory,
    readRehearsalBackupManifest,
    readRowCounts,
} from "@/utils/database/rehearsal"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const rehearsalUrl = process.env.REHEARSAL_DATABASE_URL
const productionUrl =
    process.env.PRODUCTION_DATABASE_URL ?? process.env.PROD_DATABASE_URL
const liveConfigured = Boolean(rehearsalUrl && productionUrl)

if (liveConfigured) {
    describe("rehearsal database and production", () => {
        it("hold the same set of triggers and functions", async () => {
            const production = new Client({ connectionString: productionUrl })
            const rehearsal = new Client({ connectionString: rehearsalUrl })
            await Promise.all([production.connect(), rehearsal.connect()])
            try {
                const [productionCatalog, rehearsalCatalog] = await Promise.all([
                    readDatabaseCatalog(production),
                    readDatabaseCatalog(rehearsal),
                ])
                const diff = diffCatalogs(productionCatalog, rehearsalCatalog)
                expect(formatCatalog(productionCatalog, rehearsalCatalog, diff)).toBe("")
                expect(diff.equal).toBe(true)
                expect(rehearsalCatalog.triggers.length).toBeGreaterThan(0)
                expect(rehearsalCatalog.functions.length).toBeGreaterThan(0)
            } finally {
                await Promise.all([production.end(), rehearsal.end()])
            }
        })

        it("was restored from the latest logical production backup with matching row counts", async () => {
            const backupDir =
                process.env.GROUNDSPH_BACKUP_DIR ??
                path.join(os.homedir(), "groundsph-backups")
            const manifestPath =
                process.env.REHEARSAL_BACKUP_MANIFEST ??
                findLatestManifest(backupDir)
            expect(manifestPath).not.toBeNull()
            expect(fs.existsSync(manifestPath!)).toBe(true)
            const manifest = readRehearsalBackupManifest(manifestPath!)

            const rehearsal = new Client({ connectionString: rehearsalUrl })
            await rehearsal.connect()
            try {
                const rowCounts = await readRowCounts(rehearsal)
                const diff = diffRowCounts(manifest.rowCounts, rowCounts)
                expect(formatRows(manifest.rowCounts, diff)).toBe("")
                expect(diff.equal).toBe(true)
                expect(Object.keys(rowCounts).length).toBe(
                    Object.keys(manifest.rowCounts).length
                )
            } finally {
                await rehearsal.end()
            }
        })

        it("carries the migration history table so a replay cannot destroy it", async () => {
            const rehearsal = new Client({ connectionString: rehearsalUrl })
            await rehearsal.connect()
            try {
                const history = await readMigrationHistory(rehearsal)
                expect(history.exists).toBe(true)
                expect(history.rows).toBeGreaterThan(0)
            } finally {
                await rehearsal.end()
            }
        })
    })
}

describe("rehearsal configuration safety", () => {
    it("locates the latest backup manifest in a directory", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "groundsph-manifest-"))
        try {
            fs.writeFileSync(path.join(dir, "a.manifest.json"), "{}")
            fs.writeFileSync(path.join(dir, "b.manifest.json"), "{}")
            fs.writeFileSync(path.join(dir, "ignore.txt"), "")
            const latest = findLatestManifest(dir)
            expect(latest).not.toBeNull()
            expect(latest!.endsWith(".manifest.json")).toBe(true)
        } finally {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })
})
