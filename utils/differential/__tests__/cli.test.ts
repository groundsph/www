import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"

const repoRoot = path.resolve(import.meta.dir, "../../..")
const cli = path.join(repoRoot, "scripts", "differential.ts")
const rehearsalUrl =
    process.env.REHEARSAL_DATABASE_URL ??
    "postgresql://localhost:5432/groundsph_rehearsal"

async function rehearsalReachable(): Promise<boolean> {
    const client = new Client({
        connectionString: rehearsalUrl,
        connectionTimeoutMillis: 1000,
    })
    try {
        await client.connect()
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

const rehearsalAvailable = await rehearsalReachable()

async function runCli(args: string[]) {
    const child = Bun.spawn(["bun", cli, ...args], {
        cwd: repoRoot,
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

describe("differential harness invocation", () => {
    test("is runnable on demand via its own script and is not a gate in CI or the test scripts", () => {
        const pkg = JSON.parse(
            fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
        ) as { scripts: Record<string, string> }
        expect(pkg.scripts.differential).toBeTruthy()
        expect(pkg.scripts.test).not.toContain("differential")
        const apiPkg = JSON.parse(
            fs.readFileSync(path.join(repoRoot, "api", "package.json"), "utf8"),
        ) as { scripts: Record<string, string> }
        expect(apiPkg.scripts.test).not.toContain("differential")
        const workflow = fs.readFileSync(
            path.join(repoRoot, ".github", "workflows", "api-tests.yml"),
            "utf8",
        )
        expect(workflow).not.toContain("differential")
        expect(fs.existsSync(cli)).toBe(true)
    })

    test("prints how it is invoked on demand", async () => {
        const result = await runCli(["--help"])
        expect(result.code).toBe(0)
        expect(result.stdout).toContain("bun run differential")
        expect(result.stdout).toContain("--self-check")
    })

    test("refuses the scratch database before connecting", async () => {
        const result = await runCli([
            "--database-url",
            "postgresql://localhost:5432/gph-dev",
            "--self-check",
        ])
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain("rehearsal")
    })

    test.skipIf(!rehearsalAvailable)(
        "runs self-check operations against the restored rehearsal copy and writes a named report",
        async () => {
            const dir = fs.mkdtempSync(
                path.join(os.tmpdir(), "groundsph-differential-"),
            )
            const reportPath = path.join(dir, "report.md")
            try {
                const result = await runCli([
                    "--self-check",
                    "--report",
                    reportPath,
                ])
                expect(result.code, result.stderr).toBe(0)
                expect(fs.existsSync(reportPath)).toBe(true)
                const report = fs.readFileSync(reportPath, "utf8")
                expect(report).toContain("Result: **PASS**")
                expect(report).toContain("Invocation: `bun run differential")
                expect(report).toContain("groundsph_rehearsal")
                expect(report).toContain("groundsph-prod-")
                expect(report).toContain("self-check:read-cafe-count")
                expect(report).toContain("self-check:write-probe")
                expect(report).toContain("migration history")
            } finally {
                fs.rmSync(dir, { recursive: true, force: true })
            }
        },
        20_000,
    )
})
