#!/usr/bin/env bun
/**
 * Differential harness against the System.
 *
 * Drives the same read or write operation through the API and the System and
 * compares the results (or the stored state left behind). It is not part of
 * the API test suite or CI: run it on demand or at parity acceptance against
 * the rehearsal database restored from production.
 *
 * Usage:
 *   bun run differential --self-check [--report <path>]
 *   bun run differential --operations <module.ts> [--report <path>]
 *
 * Environment:
 *   REHEARSAL_DATABASE_URL        Rehearsal database restored from production
 *                                 (default postgresql://localhost:5432/groundsph_rehearsal)
 *   REHEARSAL_BACKUP_MANIFEST     Restored-copy backup manifest
 *                                 (default: latest *.manifest.json in GROUNDSPH_BACKUP_DIR
 *                                 or ~/groundsph-backups)
 *   GROUNDSPH_BACKUP_DIR          Directory holding backup manifests
 */

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"
import {
    assertRehearsalDatabaseUrl,
    formatDifferentialReport,
    runDifferential,
    verifyRestoredCopy,
    type DifferentialContext,
    type DifferentialOperation,
} from "@/utils/differential"
import {
    SELF_CHECK_PROBE_TABLE,
    selfCheckOperations,
} from "@/utils/differential/self-check"

const repoRoot = path.resolve(import.meta.dir, "..")
const DEFAULT_DATABASE_URL = "postgresql://localhost:5432/groundsph_rehearsal"

function argValue(args: string[], name: string): string | undefined {
    const index = args.indexOf(name)
    if (index === -1) return undefined
    const value = args[index + 1]
    if (!value) throw new Error(`${name} requires a value`)
    return value
}

function shellQuote(value: string): string {
    return /^[A-Za-z0-9_./:=+-]+$/.test(value)
        ? value
        : JSON.stringify(value)
}

function helpText(): string {
    return [
        "Differential harness — compares the System and the API on demand.",
        "",
        "Usage:",
        "  bun run differential --self-check [options]",
        "  bun run differential --operations <module.ts> [options]",
        "",
        "This harness is not part of the API test suite or CI; run it at parity",
        "acceptance and on demand against the rehearsal copy of production.",
        "",
        "Options:",
        `  --database-url <url>  Rehearsal database (default REHEARSAL_DATABASE_URL or ${DEFAULT_DATABASE_URL})`,
        "  --manifest <path>     Restored-copy backup manifest (default REHEARSAL_BACKUP_MANIFEST or latest)",
        "  --backup-dir <dir>    Directory holding backup manifests (default GROUNDSPH_BACKUP_DIR or ~/groundsph-backups)",
        "  --operations <path>   Module exporting operations (default scripts/differential/operations.ts)",
        "  --self-check          Run the built-in harness self-check read and write operations",
        "  --list                List operations and exit",
        "  --report <path>       Write the markdown report to this path",
        "  --help                Show this help",
        "",
    ].join("\n")
}

async function loadOperations(explicitPath: string | undefined): Promise<DifferentialOperation[]> {
    const modulePath = explicitPath
        ? path.resolve(process.cwd(), explicitPath)
        : path.join(repoRoot, "scripts", "differential", "operations.ts")
    if (!fs.existsSync(modulePath)) {
        throw new Error(`Operations module not found: ${modulePath}`)
    }
    const loaded = (await import(modulePath)) as {
        operations?: DifferentialOperation[]
        default?: DifferentialOperation[]
    }
    const operations = loaded.operations ?? loaded.default ?? []
    if (!Array.isArray(operations)) {
        throw new Error(`Operations module ${modulePath} must export an array of operations`)
    }
    return operations
}

function redactedTarget(url: URL): string {
    const port = url.port || "5432"
    return `${url.hostname}:${port}`
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)
    if (args.includes("--help") || args.includes("-h")) {
        console.log(helpText())
        return
    }

    const databaseUrlRaw =
        argValue(args, "--database-url") ??
        process.env.REHEARSAL_DATABASE_URL ??
        DEFAULT_DATABASE_URL
    const manifestPath = argValue(args, "--manifest") ?? process.env.REHEARSAL_BACKUP_MANIFEST
    const backupDir =
        argValue(args, "--backup-dir") ??
        process.env.GROUNDSPH_BACKUP_DIR ??
        path.join(os.homedir(), "groundsph-backups")
    const operationsPath = argValue(args, "--operations")
    const reportPath = argValue(args, "--report")
    const selfCheck = args.includes("--self-check")
    const listOnly = args.includes("--list")

    // `--self-check` is the harness's own smoke test and runs without the
    // endpoint operations, which need the API service running. Passing
    // `--operations <path>` explicitly still combines both.
    const operations = operationsPath
        ? await loadOperations(operationsPath)
        : selfCheck
          ? []
          : await loadOperations(undefined)
    if (selfCheck) operations.push(...selfCheckOperations())

    if (listOnly) {
        if (operations.length === 0) {
            console.log("No operations registered.")
        }
        for (const operation of operations) {
            console.log(
                `${operation.name} (${operation.kind})${operation.description ? ` — ${operation.description}` : ""}`,
            )
        }
        return
    }

    if (operations.length === 0) {
        throw new Error(
            "No operations registered: pass --operations <module.ts> or --self-check",
        )
    }

    // Refuse a scratch or production database before opening a connection.
    const targetUrl = assertRehearsalDatabaseUrl(databaseUrlRaw)

    const client = new Client({ connectionString: targetUrl.toString() })
    await client.connect()
    try {
        const evidence = await verifyRestoredCopy(client, {
            manifestPath,
            backupDir,
        })

        if (selfCheck) {
            await client.query(`
                create temp table if not exists ${SELF_CHECK_PROBE_TABLE} (
                    id text primary key,
                    value text not null
                )
            `)
        }

        const context: DifferentialContext = {
            databaseUrl: targetUrl.toString(),
            apiBaseUrl: process.env.API_BASE_URL ?? "http://127.0.0.1:3001",
            systemBaseUrl: process.env.SYSTEM_BASE_URL ?? "http://127.0.0.1:3000",
            fetch: globalThis.fetch,
            query: async <T = Record<string, unknown>>(
                sql: string,
                params?: unknown[],
            ): Promise<T[]> => {
                const result = await client.query(sql, params)
                return result.rows as T[]
            },
        }

        const invocation = [
            "bun run differential",
            ...args.map(shellQuote),
        ].join(" ")

        const run = await runDifferential({
            invocation,
            target: {
                database: evidence.database,
                serverVersion: evidence.serverVersion,
                host: redactedTarget(targetUrl),
            },
            restoredCopy: evidence,
            context,
            operations,
        })

        const report = formatDifferentialReport(run)
        if (reportPath) {
            const resolved = path.resolve(process.cwd(), reportPath)
            fs.mkdirSync(path.dirname(resolved), { recursive: true })
            fs.writeFileSync(resolved, report)
            console.log(`Report: ${resolved}`)
        }

        const passed = run.operations.filter((operation) => operation.status === "pass").length
        console.log(
            `Differential harness ${run.ok ? "PASS" : "FAIL"}: ${passed}/${run.operationCount} operations matched against ${evidence.database}`,
        )
        for (const outcome of run.operations) {
            if (outcome.status !== "pass") {
                console.error(
                    `  ${outcome.name} (${outcome.kind}): ${outcome.status}${outcome.error ? ` — ${outcome.error}` : ""}`,
                )
                for (const difference of outcome.differences) {
                    console.error(
                        `    ${difference.path}: system ${difference.systemFormatted} vs api ${difference.apiFormatted}`,
                    )
                }
            }
        }
        if (!run.ok) process.exitCode = 1
    } finally {
        await client.end().catch(() => {})
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
})
