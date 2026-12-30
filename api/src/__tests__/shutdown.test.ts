import { afterEach, describe, expect, test } from "bun:test"
import { access, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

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

async function waitForLine(
    stream: ReadableStream<Uint8Array>,
    prefix: string,
    child: ReturnType<typeof Bun.spawn>,
): Promise<void> {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    let buffer = ""

    const readUntilPrefix = (async () => {
        for (;;) {
            const chunk = await reader.read()
            if (chunk.done) return false
            buffer += decoder.decode(chunk.value, { stream: true })
            if (buffer.includes(prefix)) return true
        }
    })()

    const found = await Promise.race([
        readUntilPrefix,
        Bun.sleep(5000).then(() => false),
    ])

    if (found) {
        await reader.cancel().catch(() => undefined)
        return
    }

    const stderr = child.stderr
        ? await new Response(child.stderr as ReadableStream).text().catch(() => "")
        : ""
    if (child.exitCode !== null) {
        throw new Error(`service exited early with code ${child.exitCode}: ${stderr}`)
    }
    throw new Error(`service did not print ${prefix}: stdout=${buffer} stderr=${stderr}`)
}

describe("graceful shutdown", () => {
    const children: ReturnType<typeof Bun.spawn>[] = []
    const dirs: string[] = []

    afterEach(async () => {
        for (const child of children.splice(0)) {
            if (child.exitCode === null) child.kill("SIGKILL")
            await child.exited
        }
        for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
    })

    test("SIGTERM drains an in-flight request before exiting cleanly", async () => {
        const port = await freePort()
        const dir = await mkdtemp(join(tmpdir(), "grounds-api-shutdown-"))
        dirs.push(dir)
        const fixture = join(dir, "slow-service.ts")
        const markerPath = join(dir, "slow-started")
        await writeFile(
            fixture,
            `import { writeFileSync } from "node:fs"
import { createApp } from ${JSON.stringify(resolve(apiRoot, "src/app.ts"))}
import { startServer } from ${JSON.stringify(resolve(apiRoot, "src/server.ts"))}
const app = createApp()
app.get("/slow", async () => {
    const markerPath = process.env.SLOW_MARKER_PATH
    if (!markerPath) throw new Error("SLOW_MARKER_PATH is required")
    writeFileSync(markerPath, "started")
    await Bun.sleep(400)
    return { drained: true }
}, { auth: "public" })
const started = startServer(app, { port: Number(process.env.PORT), hostname: "127.0.0.1" })
console.log("LISTENING " + started.port)
`,
        )

        const child = Bun.spawn(["bun", fixture], {
            cwd: apiRoot,
            env: { ...process.env, PORT: String(port), SLOW_MARKER_PATH: markerPath },
            stdout: "pipe",
            stderr: "pipe",
        })
        children.push(child)

        await waitForLine(child.stdout as ReadableStream<Uint8Array>, "LISTENING", child)

        const slowRequest = fetch(`http://127.0.0.1:${port}/slow`)
        const markerDeadline = Date.now() + 5000
        let handlerStarted = false
        while (Date.now() < markerDeadline) {
            try {
                await access(markerPath)
                handlerStarted = true
                break
            } catch {
                await Bun.sleep(10)
            }
        }
        if (!handlerStarted) {
            throw new Error("slow handler did not start before the wait deadline")
        }
        child.kill("SIGTERM")

        const response = await Promise.race([
            slowRequest,
            Bun.sleep(5000).then(() => {
                throw new Error("in-flight request did not drain before the shutdown timeout")
            }),
        ])
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ drained: true })

        const exitCode = await Promise.race([
            child.exited,
            Bun.sleep(5000).then(() => {
                child.kill("SIGKILL")
                throw new Error("service did not exit after SIGTERM")
            }),
        ])
        expect(exitCode).toBe(0)
    })

    test("the real entrypoint exits cleanly on SIGTERM", async () => {
        const port = await freePort()
        const child = Bun.spawn(["bun", "src/index.ts"], {
            cwd: apiRoot,
            env: { ...process.env, PORT: String(port) },
            stdout: "pipe",
            stderr: "pipe",
        })
        children.push(child)

        const deadline = Date.now() + 5000
        let answered = false
        while (Date.now() < deadline) {
            if (child.exitCode !== null) {
                throw new Error(`service exited early with code ${child.exitCode}`)
            }
            try {
                const response = await fetch(`http://127.0.0.1:${port}/healthz`)
                if (response.ok) {
                    answered = true
                    break
                }
            } catch {
                await Bun.sleep(50)
            }
        }
        expect(answered).toBe(true)

        child.kill("SIGTERM")
        const exitCode = await Promise.race([
            child.exited,
            Bun.sleep(5000).then(() => {
                child.kill("SIGKILL")
                throw new Error("entrypoint did not exit after SIGTERM")
            }),
        ])
        expect(exitCode).toBe(0)
    })
})
