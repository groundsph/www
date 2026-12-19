/**
 * One-time read-only data sweep: report every stored row that violates an API
 * rule, so the gap is known before a client depends on the database.
 *
 * Never writes. The connection is put in read-only transaction mode before
 * any query runs.
 *
 * Usage:
 *   bun run scripts/sweep-data.ts \
 *     --database-url postgresql://localhost:5432/groundsph_rehearsal \
 *     --manifest ~/groundsph-backups/groundsph-prod-<stamp>.manifest.json \
 *     --report docs/rehearsals/<date>-data-sweep.md
 *
 * Options:
 *   --database-url <url>   Database to sweep. Defaults to SWEEP_DATABASE_URL,
 *                          then DATABASE_URL.
 *   --report <path>        Write the Markdown report to this path.
 *   --manifest <path>      Rehearsal backup manifest naming the restored
 *                          production artefact the database was built from.
 *   --artefact <label>     Human label for the restored artefact (overrides
 *                          the manifest's backup file name).
 *   --json                 Print the JSON report instead of Markdown.
 */

import fs from "node:fs"
import path from "node:path"
import { Client } from "pg"
import { config } from "dotenv"
import { readRehearsalBackupManifest } from "@/utils/database/rehearsal"
import {
    formatDataSweepMarkdown,
    runDataSweep,
    serializeDataSweepReport,
    type DataSweepArtefact,
} from "@/utils/database/sweep"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

function argValue(args: string[], name: string): string | undefined {
    const index = args.indexOf(name)
    if (index === -1) return undefined
    const value = args[index + 1]
    if (!value) throw new Error(`${name} requires a value`)
    return value
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    const databaseUrl =
        argValue(args, "--database-url") ??
        process.env.SWEEP_DATABASE_URL ??
        process.env.DATABASE_URL
    if (!databaseUrl) {
        throw new Error(
            "A database URL is required (--database-url, SWEEP_DATABASE_URL or DATABASE_URL)"
        )
    }

    const manifestPath = argValue(args, "--manifest")
    const artefactLabel = argValue(args, "--artefact")
    let artefact: DataSweepArtefact | undefined
    if (manifestPath) {
        const manifest = readRehearsalBackupManifest(manifestPath)
        artefact = {
            label: artefactLabel ?? manifest.backup.fileName,
            path: manifest.backup.path,
            sha256: manifest.backup.sha256,
            manifestPath,
        }
    } else if (artefactLabel) {
        artefact = { label: artefactLabel }
    }

    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    try {
        await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        const report = await runDataSweep(client)

        if (args.includes("--json")) {
            process.stdout.write(serializeDataSweepReport(report))
        } else {
            process.stdout.write(formatDataSweepMarkdown(report, { artefact }))
        }

        const reportPath = argValue(args, "--report")
        if (reportPath) {
            fs.mkdirSync(path.dirname(reportPath), { recursive: true })
            fs.writeFileSync(
                reportPath,
                formatDataSweepMarkdown(report, { artefact })
            )
            console.error(`Report written to ${reportPath}`)
        }
    } finally {
        await client.end()
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
})
