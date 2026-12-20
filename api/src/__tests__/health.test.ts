import { afterEach, describe, expect, test } from "bun:test"
import { resolve } from "node:path"

const apiRoot = resolve(import.meta.dir, "../..")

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

async function waitForHealth(url: string, child: ReturnType<typeof Bun.spawn>): Promise<Response> {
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

describe("liveness endpoint", () => {
    const children: ReturnType<typeof Bun.spawn>[] = []

    afterEach(async () => {
        for (const child of children.splice(0)) {
            child.kill()
            await child.exited
        }
    })

    test("the service starts with an unreachable database configured and answers without touching it", async () => {
        const port = await freePort()
        const child = Bun.spawn(["bun", "src/index.ts"], {
            cwd: apiRoot,
            env: {
                ...process.env,
                PORT: String(port),
                DATABASE_URL: "postgres://nobody:nobody@127.0.0.1:1/unreachable",
            },
            stdout: "pipe",
            stderr: "pipe",
        })
        children.push(child)

        const response = await waitForHealth(`http://127.0.0.1:${port}/healthz`, child)

        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toContain("application/json")
        expect(await response.json()).toEqual({ status: "ok" })
    }, 10_000)

    test("the service starts with no database configuration at all", async () => {
        const port = await freePort()
        const env = { ...process.env }
        delete env.DATABASE_URL
        const child = Bun.spawn(["bun", "src/index.ts"], {
            cwd: apiRoot,
            env: { ...env, PORT: String(port) },
            stdout: "pipe",
            stderr: "pipe",
        })
        children.push(child)

        const response = await waitForHealth(`http://127.0.0.1:${port}/healthz`, child)

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ status: "ok" })
    }, 10_000)
})
