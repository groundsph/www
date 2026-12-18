import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "pg"
import { createApp } from "../app"
import {
    CLIENT_ADDRESS_HEADER,
    DatabaseRateLimitStore,
    DEVICE_ID_HEADER,
    rateLimitScopeFromPath,
    resolveRateLimitSubject,
    type RateLimitIdentity,
} from "../rate-limit"

const apiRoot = path.resolve(import.meta.dir, "../..")

function readRootEnvLocalDatabaseUrl(): string | null {
    try {
        const envPath = path.resolve(apiRoot, "../.env.local")
        const text = fs.readFileSync(envPath, "utf8")
        for (const line of text.split(/\r?\n/)) {
            const match = /^\s*DATABASE_URL\s*=\s*(.+)\s*$/.exec(line)
            if (!match) continue
            return match[1].trim().replace(/^["']|["']$/g, "")
        }
    } catch {
        // No local env file.
    }
    return null
}

async function reachableDatabaseUrl(): Promise<string | null> {
    const candidates = [
        process.env.TEST_DATABASE_URL,
        process.env.DATABASE_URL,
        readRootEnvLocalDatabaseUrl(),
        "postgresql://localhost:5432/postgres",
    ]
    for (const candidate of candidates) {
        if (!candidate) continue
        const client = new Client({
            connectionString: candidate,
            connectionTimeoutMillis: 1500,
        })
        try {
            await client.connect()
            await client.query("SELECT 1 FROM rate_limit_buckets LIMIT 0")
            return candidate
        } catch {
            // Try the next candidate.
        } finally {
            await client.end().catch(() => {})
        }
    }
    return null
}

const liveDatabaseUrl = await reachableDatabaseUrl()
const store = liveDatabaseUrl ? new DatabaseRateLimitStore({ connectionString: liveDatabaseUrl }) : null
const scopes: string[] = []
let cleanupClient: Client | null = null

async function cleanupScopes(): Promise<void> {
    if (scopes.length === 0 || !liveDatabaseUrl) return
    if (!cleanupClient) {
        cleanupClient = new Client({ connectionString: liveDatabaseUrl })
        await cleanupClient.connect()
    }
    await cleanupClient.query("DELETE FROM rate_limit_buckets WHERE scope = ANY($1::text[])", [
        scopes.splice(0),
    ])
}

afterEach(async () => {
    await cleanupScopes()
})

afterAll(async () => {
    await cleanupScopes()
    await cleanupClient?.end().catch(() => {})
    await store?.close()
})

function uniqueScope(label: string): string {
    const scope = `test-rate-limit-${label}-${randomUUID()}`
    scopes.push(scope)
    return scope
}

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
        retryable: boolean
    }
    request_id: string
    server_time: string
}

function buildRateLimitApp(options: {
    scope: string
    limit?: number
    windowMs?: number
    code?: "rate_limited" | "quota_exhausted"
    resolveIdentity?: (request: Request) => RateLimitIdentity | Promise<RateLimitIdentity>
}) {
    const app = createApp({
        rateLimit: {
            store: store!,
            resolveIdentity: options.resolveIdentity
                ? ({ request }) => options.resolveIdentity!(request)
                : undefined,
        },
    })
    app.get("/v1/rate-limit-test", () => ({ ok: true }), {
        auth: "public",
        rateLimit: {
            scope: options.scope,
            limit: options.limit ?? 1,
            windowMs: options.windowMs ?? 60_000,
            code: options.code,
        },
    })
    return app
}

function requestWithAddress(
    address: string | undefined,
    extraHeaders: Record<string, string> = {},
): Request {
    const headers: Record<string, string> = { ...extraHeaders }
    if (address !== undefined) headers[CLIENT_ADDRESS_HEADER] = address
    return new Request("http://localhost/v1/rate-limit-test", { headers })
}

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

async function waitForHealth(url: string, child: ReturnType<typeof Bun.spawn>): Promise<void> {
    const deadline = Date.now() + 5000
    let lastError: unknown
    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            const stderr = await new Response(child.stderr as ReadableStream).text()
            throw new Error(`service exited with code ${child.exitCode}: ${stderr}`)
        }
        try {
            const response = await fetch(url)
            if (response.ok) return
        } catch (error) {
            lastError = error
            await Bun.sleep(30)
        }
    }
    throw new Error(`service did not answer ${url}: ${String(lastError)}`)
}

describe("rate limit subject resolution", () => {
    test("reads the client address from CF-Connecting-IP only", () => {
        const request = new Request("http://localhost/v1/rate-limit-test", {
            headers: {
                [CLIENT_ADDRESS_HEADER]: "198.51.100.20",
                "x-forwarded-for": "203.0.113.9, 10.0.0.1",
                "x-real-ip": "203.0.113.10",
            },
        })
        const subject = resolveRateLimitSubject(request)
        expect(subject).toEqual({
            type: "ip",
            id: "198.51.100.20",
            key: "ip:198.51.100.20",
        })
    })

    test("prefers user, then device, then address", () => {
        const request = new Request("http://localhost/v1/rate-limit-test", {
            headers: {
                [CLIENT_ADDRESS_HEADER]: "198.51.100.30",
                [DEVICE_ID_HEADER]: "device-1",
            },
        })
        expect(resolveRateLimitSubject(request, { userId: "user-1" })).toEqual({
            type: "user",
            id: "user-1",
            key: "user:user-1",
        })
        expect(resolveRateLimitSubject(request, { deviceId: "device-2" })).toEqual({
            type: "device",
            id: "device-2",
            key: "device:device-2",
        })
        expect(resolveRateLimitSubject(request)).toEqual({
            type: "device",
            id: "device-1",
            key: "device:device-1",
        })
        expect(
            resolveRateLimitSubject(
                new Request("http://localhost/v1/rate-limit-test", {
                    headers: { [CLIENT_ADDRESS_HEADER]: "198.51.100.31" },
                }),
            ),
        ).toEqual({
            type: "ip",
            id: "198.51.100.31",
            key: "ip:198.51.100.31",
        })
    })

    test("derives the scope from the /v1 route group", () => {
        expect(rateLimitScopeFromPath("/v1/cafes/example/menu")).toBe("cafes")
        expect(rateLimitScopeFromPath("/v1/ai/chat")).toBe("ai")
        expect(rateLimitScopeFromPath("/healthz")).toBe("healthz")
    })
})

describe("database rate limiting", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "two processes share one counter so a request against one reduces the allowance on the other",
        async () => {
            const scope = uniqueScope("shared-processes")
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grounds-api-rate-limit-"))
            const fixture = path.join(dir, "server.ts")
            const appModule = path.resolve(apiRoot, "src/app.ts")
            const serverModule = path.resolve(apiRoot, "src/server.ts")
            fs.writeFileSync(
                fixture,
                `import { createApp } from ${JSON.stringify(appModule)}
import { startServer } from ${JSON.stringify(serverModule)}
const app = createApp()
app.get("/v1/rate-limit-shared", () => ({ ok: true }), {
    auth: "public",
    rateLimit: {
        scope: process.env.RATE_LIMIT_SCOPE!,
        limit: 2,
        windowMs: 60_000,
    },
})
const running = startServer(app, {
    port: Number(process.env.PORT),
    hostname: "127.0.0.1",
    installSignalHandlers: false,
})
console.log("ready " + running.port)
`,
            )
            const children: ReturnType<typeof Bun.spawn>[] = []
            try {
                const start = async () => {
                    const port = await freePort()
                    const child = Bun.spawn(["bun", fixture], {
                        cwd: apiRoot,
                        env: {
                            ...process.env,
                            DATABASE_URL: liveDatabaseUrl!,
                            PORT: String(port),
                            RATE_LIMIT_SCOPE: scope,
                        },
                        stdout: "pipe",
                        stderr: "pipe",
                    })
                    children.push(child)
                    await waitForHealth(`http://127.0.0.1:${port}/healthz`, child)
                    return `http://127.0.0.1:${port}`
                }

                const first = await start()
                const second = await start()
                const headers = { [CLIENT_ADDRESS_HEADER]: "198.51.100.40" }

                const firstResponse = await fetch(`${first}/v1/rate-limit-shared`, { headers })
                expect(firstResponse.status).toBe(200)
                expect(firstResponse.headers.get("ratelimit-limit")).toBe("2")
                expect(firstResponse.headers.get("ratelimit-remaining")).toBe("1")

                const secondResponse = await fetch(`${second}/v1/rate-limit-shared`, {
                    headers,
                })
                expect(secondResponse.status).toBe(200)
                expect(secondResponse.headers.get("ratelimit-limit")).toBe("2")
                expect(secondResponse.headers.get("ratelimit-remaining")).toBe("0")

                const limited = await fetch(`${second}/v1/rate-limit-shared`, { headers })
                expect(limited.status).toBe(429)
                const envelope = (await limited.json()) as ErrorEnvelope
                expect(envelope.error.code).toBe("rate_limited")
                expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
            } finally {
                for (const child of children) {
                    if (child.exitCode === null) child.kill()
                    await child.exited
                }
                fs.rmSync(dir, { recursive: true, force: true })
            }
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the bucket key comes from the real client address and a forged forwarded header does not change it",
        async () => {
            const scope = uniqueScope("client-address")
            const app = buildRateLimitApp({ scope, limit: 1 })

            const first = await app.handle(
                requestWithAddress("198.51.100.50", {
                    "x-forwarded-for": "203.0.113.1",
                }),
            )
            expect(first.status).toBe(200)

            const forged = await app.handle(
                requestWithAddress("198.51.100.50", {
                    "x-forwarded-for": "203.0.113.99, 10.0.0.7",
                    "x-real-ip": "203.0.113.100",
                }),
            )
            expect(forged.status).toBe(429)
            const envelope = (await forged.json()) as ErrorEnvelope
            expect(envelope.error.code).toBe("rate_limited")

            const otherClient = await app.handle(
                requestWithAddress("198.51.100.51", {
                    "x-forwarded-for": "203.0.113.1",
                }),
            )
            expect(otherClient.status).toBe(200)

            const client = new Client({ connectionString: liveDatabaseUrl! })
            await client.connect()
            try {
                const rows = await client.query<{
                    subject_type: string
                    subject_id: string
                }>(
                    `SELECT subject_type, subject_id
                     FROM rate_limit_buckets
                     WHERE scope = $1
                     ORDER BY subject_id`,
                    [scope],
                )
                expect(rows.rows).toEqual([
                    { subject_type: "ip", subject_id: "198.51.100.50" },
                    { subject_type: "ip", subject_id: "198.51.100.51" },
                ])
            } finally {
                await client.end()
            }
        },
        15_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a limited response carries limit, remaining and reset headers and a retry-after value",
        async () => {
            const scope = uniqueScope("headers")
            const app = buildRateLimitApp({ scope, limit: 2, windowMs: 60_000 })

            const allowed = await app.handle(requestWithAddress("198.51.100.60"))
            expect(allowed.status).toBe(200)
            expect(allowed.headers.get("ratelimit-limit")).toBe("2")
            expect(allowed.headers.get("ratelimit-remaining")).toBe("1")
            expect(Number(allowed.headers.get("ratelimit-reset"))).toBeGreaterThanOrEqual(1)
            expect(Number(allowed.headers.get("x-ratelimit-limit"))).toBe(2)
            expect(Number(allowed.headers.get("x-ratelimit-remaining"))).toBe(1)

            const second = await app.handle(requestWithAddress("198.51.100.60"))
            expect(second.status).toBe(200)
            expect(second.headers.get("ratelimit-remaining")).toBe("0")

            const limited = await app.handle(requestWithAddress("198.51.100.60"))
            expect(limited.status).toBe(429)
            expect(limited.headers.get("ratelimit-limit")).toBe("2")
            expect(limited.headers.get("ratelimit-remaining")).toBe("0")
            expect(Number(limited.headers.get("ratelimit-reset"))).toBeGreaterThanOrEqual(1)
            expect(Number(limited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)
            expect(Number(limited.headers.get("x-ratelimit-reset"))).toBeGreaterThanOrEqual(1)

            const envelope = (await limited.json()) as ErrorEnvelope
            expect(envelope.error.code).toBe("rate_limited")
            expect(envelope.error.retryable).toBe(true)
            expect(envelope.request_id).toBeTruthy()
            expect(envelope.server_time).toBeTruthy()
        },
        10_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "quota exhaustion is a distinct code from rate limiting and both are published",
        async () => {
            const rateLimitApp = buildRateLimitApp({
                scope: uniqueScope("rate-code"),
                limit: 1,
            })
            const quotaApp = buildRateLimitApp({
                scope: uniqueScope("quota-code"),
                limit: 1,
                code: "quota_exhausted",
            })

            await rateLimitApp.handle(requestWithAddress("198.51.100.70"))
            const rateLimited = await rateLimitApp.handle(requestWithAddress("198.51.100.70"))
            expect(rateLimited.status).toBe(429)
            const rateEnvelope = (await rateLimited.json()) as ErrorEnvelope
            expect(rateEnvelope.error.code).toBe("rate_limited")

            await quotaApp.handle(requestWithAddress("198.51.100.71"))
            const quotaExhausted = await quotaApp.handle(requestWithAddress("198.51.100.71"))
            expect(quotaExhausted.status).toBe(429)
            const quotaEnvelope = (await quotaExhausted.json()) as ErrorEnvelope
            expect(quotaEnvelope.error.code).toBe("quota_exhausted")
            expect(quotaEnvelope.error.code).not.toBe(rateEnvelope.error.code)
            expect(Number(quotaExhausted.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)

            const published = await rateLimitApp.handle(new Request("http://localhost/v1/errors"))
            expect(published.status).toBe(200)
            const body = (await published.json()) as {
                errors: Array<{ code: string; status: number }>
            }
            const codes = body.errors.map((entry) => entry.code)
            expect(codes).toContain("rate_limited")
            expect(codes).toContain("quota_exhausted")
            expect(
                body.errors.find((entry) => entry.code === "rate_limited")?.status,
            ).toBe(429)
            expect(
                body.errors.find((entry) => entry.code === "quota_exhausted")?.status,
            ).toBe(429)
        },
        10_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "buckets are keyed by user, then device, then address",
        async () => {
            const scope = uniqueScope("bucket-order")
            const app = buildRateLimitApp({
                scope,
                limit: 1,
                resolveIdentity: (request) => ({
                    userId: request.headers.get("x-test-user") ?? undefined,
                    deviceId: request.headers.get("x-test-device") ?? undefined,
                }),
            })

            const identityRequest = (
                address: string,
                identity: { user?: string; device?: string },
            ) =>
                requestWithAddress(address, {
                    ...(identity.user ? { "x-test-user": identity.user } : {}),
                    ...(identity.device ? { "x-test-device": identity.device } : {}),
                })

            // User outranks device and address.
            expect(
                (
                    await app.handle(
                        identityRequest("192.0.2.1", {
                            user: "user-a",
                            device: "device-a",
                        }),
                    )
                ).status,
            ).toBe(200)
            expect(
                (
                    await app.handle(
                        identityRequest("192.0.2.2", {
                            user: "user-a",
                            device: "device-b",
                        }),
                    )
                ).status,
            ).toBe(429)

            // Device outranks address.
            expect(
                (
                    await app.handle(
                        identityRequest("192.0.2.3", { device: "device-c" }),
                    )
                ).status,
            ).toBe(200)
            expect(
                (
                    await app.handle(
                        identityRequest("192.0.2.4", { device: "device-c" }),
                    )
                ).status,
            ).toBe(429)
            expect(
                (
                    await app.handle(
                        identityRequest("192.0.2.4", { device: "device-d" }),
                    )
                ).status,
            ).toBe(200)

            // Address is the fallback.
            expect((await app.handle(requestWithAddress("192.0.2.5"))).status).toBe(200)
            expect((await app.handle(requestWithAddress("192.0.2.5"))).status).toBe(429)

            const client = new Client({ connectionString: liveDatabaseUrl! })
            await client.connect()
            try {
                const rows = await client.query<{
                    subject_type: string
                    subject_id: string
                }>(
                    `SELECT subject_type, subject_id
                     FROM rate_limit_buckets
                     WHERE scope = $1
                     ORDER BY subject_type, subject_id`,
                    [scope],
                )
                expect(rows.rows).toEqual([
                    { subject_type: "device", subject_id: "device-c" },
                    { subject_type: "device", subject_id: "device-d" },
                    { subject_type: "ip", subject_id: "192.0.2.5" },
                    { subject_type: "user", subject_id: "user-a" },
                ])
            } finally {
                await client.end()
            }
        },
        15_000,
    )
})
