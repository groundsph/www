import { afterEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"
import { Client } from "pg"

const apiRoot = resolve(import.meta.dir, "../..")
const localDatabaseUrl =
    process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    "postgresql://localhost:5432/postgres"

async function reachableDatabaseUrl(): Promise<string | null> {
    const client = new Client({
        connectionString: localDatabaseUrl,
        connectionTimeoutMillis: 1000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return localDatabaseUrl
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachableDatabaseUrl()

async function freePort(): Promise<number> {
    const probe = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Response("probe"),
    })
    const port = probe.port
    await probe.stop(true)
    if (port === undefined) throw new Error("probe server did not bind a port")
    return port
}

async function waitForUrl(url: string, child: ReturnType<typeof Bun.spawn>): Promise<Response> {
    const deadline = Date.now() + 5000
    let lastError: unknown
    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            const stderr = await new Response(child.stderr as ReadableStream).text()
            throw new Error(`service exited with code ${child.exitCode}: ${stderr}`)
        }
        try {
            return await fetch(url)
        } catch (error) {
            lastError = error
            await Bun.sleep(50)
        }
    }
    throw new Error(`service did not answer ${url}: ${String(lastError)}`)
}

describe("liveness and readiness endpoints", () => {
    const children: ReturnType<typeof Bun.spawn>[] = []

    afterEach(async () => {
        for (const child of children.splice(0)) {
            child.kill()
            await child.exited
        }
    })

    async function start(env: Record<string, string | undefined>) {
        const port = await freePort()
        const childEnv: Record<string, string | undefined> = {
            ...process.env,
            PORT: String(port),
            ...env,
        }
        for (const [key, value] of Object.entries(childEnv)) {
            if (value === undefined) delete childEnv[key]
        }
        const child = Bun.spawn(["bun", "src/index.ts"], {
            cwd: apiRoot,
            env: childEnv as Record<string, string>,
            stdout: "pipe",
            stderr: "pipe",
        })
        children.push(child)
        const base = `http://127.0.0.1:${port}`
        await waitForUrl(`${base}/healthz`, child)
        return base
    }

    test("the liveness endpoint answers and readiness fails when the database is unreachable", async () => {
        const base = await start({
            DATABASE_URL: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
        })

        const health = await fetch(`${base}/healthz`)
        expect(health.status).toBe(200)
        expect(await health.json()).toEqual({ status: "ok" })

        const ready = await fetch(`${base}/readyz`)
        expect(ready.status).toBe(503)
        expect(ready.headers.get("content-type")).toContain("application/json")
        expect(await ready.json()).toEqual({ status: "unavailable" })
    }, 10_000)

    test("readiness fails when no database is configured", async () => {
        const base = await start({ DATABASE_URL: undefined })

        const ready = await fetch(`${base}/readyz`)
        expect(ready.status).toBe(503)
        expect(await ready.json()).toEqual({ status: "unavailable" })
    }, 10_000)

    test.skipIf(liveDatabaseUrl === null)(
        "readiness succeeds when the database is reachable",
        async () => {
            const base = await start({ DATABASE_URL: liveDatabaseUrl! })

            const ready = await fetch(`${base}/readyz`)
            expect(ready.status).toBe(200)
            expect(ready.headers.get("content-type")).toContain("application/json")
            expect(await ready.json()).toEqual({ status: "ready" })
        },
        10_000
    )
})
