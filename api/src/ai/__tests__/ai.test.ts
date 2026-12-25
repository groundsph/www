import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { readFileSync } from "node:fs"
import { localDatabaseUrl } from "../../__tests__/support"
import type { MediaObjectStorage } from "../../media"
import { getChatSystemPrompt } from "@/utils/ai/tool-definitions"
import { buildChatCafeCards } from "../tool-events"
import { executeTool } from "../tool-registry"

setDefaultTimeout(30_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0,
])

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM chat_messages LIMIT 0")
        await client.query("SELECT 1 FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT 1 FROM media_uploads LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL ??= liveDatabaseUrl
const { createApp } = await import("../../app")

class MemoryStorage implements MediaObjectStorage {
    private objects = new Map<string, Uint8Array>()

    put(bucket: string, path: string, bytes: Uint8Array): void {
        this.objects.set(`${bucket}/${path}`, bytes)
    }

    async createPresignedUploadUrl() {
        return { success: true, signedUrl: "https://r2.test/put" }
    }

    async head(bucket: string, path: string) {
        const bytes = this.objects.get(`${bucket}/${path}`)
        if (!bytes) return { success: true, exists: false }
        return { success: true, exists: true, size: bytes.length, contentType: "image/png" }
    }

    async readPrefix(bucket: string, path: string, maxBytes: number) {
        const bytes = this.objects.get(`${bucket}/${path}`)
        if (!bytes) return { success: false, error: "not found" }
        return { success: true, bytes: bytes.slice(0, maxBytes) }
    }

    async upload() {
        return { success: true, path: "x", url: "https://cdn.test/x" }
    }

    async delete() {
        return { success: true, deleted: 0 }
    }

    getPublicUrl(bucket: string, path: string) {
        return `https://cdn.test/${bucket}/${path}`
    }
}

const createdCafeIds: string[] = []
const createdUserIds: string[] = []
const createdDeviceIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function cleanup(): Promise<void> {
    if (!liveDatabaseUrl) return
    const userIds = createdUserIds.splice(0)
    const deviceIds = createdDeviceIds.splice(0)
    await withClient(async (client) => {
        const subjectIds = [...userIds, ...deviceIds]
        if (subjectIds.length > 0) {
            await client.query(
                "DELETE FROM chat_usage_counters WHERE subject_id = ANY($1::text[])",
                [subjectIds],
            )
        }
        if (userIds.length > 0) {
            await client.query(
                "DELETE FROM chat_conversations WHERE user_id = ANY($1::uuid[])",
                [userIds],
            )
            await client.query("DELETE FROM ai_ocr_jobs WHERE user_id = ANY($1::uuid[])", [
                userIds,
            ])
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
        if (deviceIds.length > 0) {
            await client.query(
                "DELETE FROM chat_conversations WHERE session_id = ANY($1::text[])",
                [deviceIds.map((id) => `device:${id}`)],
            )
        }
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
    })
}

afterEach(cleanup)

async function createUser(label = "ai"): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role) VALUES ($1, $2, $3, 'user')`,
            [id, `${label} ${id.slice(0, 6)}`, `${label}-${id}@example.test`],
        )
    })
    createdUserIds.push(id)
    return id
}

async function createCafe(): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `ai-test-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region, price_level, owner_ids, is_published, is_active, is_test)
             VALUES ($1, $2, $3, '123 Test Street', 'Cebu City', 'Cebu', 'Central Visayas', 'budget', '{}'::uuid[], true, true, false)`,
            [id, `Cafe ${slug}`, slug],
        )
    })
    createdCafeIds.push(id)
    return { id, slug }
}

async function seedMenuItem(cafeId: string, name: string, price: number): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_menu_items (id, cafe_id, name, category, price, sort_order, is_available)
             VALUES ($1, $2, $3, 'Coffee', $4, 0, true)`,
            [randomUUID(), cafeId, name, price],
        )
    })
}

async function createUploadRow(userId: string, objectPath: string): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO media_uploads
                (id, user_id, purpose, bucket, object_path, filename,
                 declared_content_type, declared_size, actual_content_type,
                 actual_size, status, expires_at, completed_at)
             VALUES ($1, $2, 'menu_scan', 'menu-photos', $3, 'menu.png',
                     'image/png', $4, 'image/png', $4, 'ready', now(), now())`,
            [id, userId, objectPath, PNG_BYTES.length],
        )
    })
    return id
}

function buildApp(options: { ai?: unknown; storage?: MemoryStorage } = {}) {
    return createApp({
        resolveSession: async (request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id: `session-${id}`,
                userId: id,
                user: { id, email: `${id}@example.test`, name: "Test" },
            }
        },
        storage: options.storage,
        ai: options.ai as never,
    })
}

async function request(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { user?: string; device?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.user) headers["x-test-user"] = options.user
    if (options.device) headers["x-device-id"] = options.device
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let json: any = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = text
    }
    return { response, json, text }
}

interface SseFrame {
    id?: number
    event?: string
    data?: any
    raw: string
}

function parseSse(buffer: string): SseFrame[] {
    const frames: SseFrame[] = []
    for (const raw of buffer.split("\n\n")) {
        if (raw.trim().length === 0) continue
        let id: number | undefined
        let event: string | undefined
        const dataLines: string[] = []
        for (const line of raw.split("\n")) {
            if (line.startsWith("id:")) {
                const parsed = Number(line.slice(3).trim())
                if (Number.isFinite(parsed)) id = parsed
            } else if (line.startsWith("event:")) {
                event = line.slice(6).trim()
            } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim())
            }
        }
        let data: any
        if (dataLines.length > 0) {
            try {
                data = JSON.parse(dataLines.join("\n"))
            } catch {
                data = dataLines.join("\n")
            }
        }
        frames.push({ id, event, data, raw })
    }
    return frames
}

async function readStreamUntil(
    reader: { read: () => Promise<{ done: boolean; value?: Uint8Array }> },
    predicate: (buffer: string) => boolean,
    timeoutMs = 5000,
): Promise<string> {
    const decoder = new TextDecoder()
    let buffer = ""
    const deadline = Date.now() + timeoutMs
    while (!predicate(buffer)) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) {
            throw new Error(`Timed out reading stream. Buffer so far: ${buffer}`)
        }
        let timer: ReturnType<typeof setTimeout> | undefined
        const result = await Promise.race([
            reader.read(),
            new Promise<{ timeout: true }>((resolve) => {
                timer = setTimeout(() => resolve({ timeout: true }), remaining)
            }),
        ])
        if (timer) clearTimeout(timer)
        if ("timeout" in result) {
            throw new Error(`Timed out reading stream. Buffer so far: ${buffer}`)
        }
        if (result.done) break
        buffer += decoder.decode(result.value, { stream: true })
    }
    return buffer
}

async function pollMessages(
    app: ReturnType<typeof createApp>,
    conversationId: string,
    userId: string,
): Promise<any[]> {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
        const { json } = await request(
            app,
            "GET",
            `/v1/ai/chat/messages?conversation_id=${conversationId}`,
            { user: userId },
        )
        const messages = json?.messages ?? []
        const assistant = messages.find((message: any) => message.role === "assistant")
        if (assistant && assistant.status === "completed") return messages
        await Bun.sleep(20)
    }
    throw new Error("assistant message did not complete")
}

async function pollOcrJob(
    app: ReturnType<typeof createApp>,
    jobId: string,
    userId: string,
): Promise<any> {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
        const { json } = await request(app, "GET", `/v1/ai/ocr/jobs/${jobId}`, {
            user: userId,
        })
        if (json?.status === "completed" || json?.status === "failed") return json
        await Bun.sleep(20)
    }
    throw new Error("OCR job did not finish")
}

async function readRemaining(
    reader: { read: () => Promise<{ done: boolean; value?: Uint8Array }> },
    timeoutMs = 3000,
): Promise<string> {
    const decoder = new TextDecoder()
    let buffer = ""
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const result = await Promise.race([
            reader.read(),
            new Promise<{ timeout: true }>((resolve) => {
                timer = setTimeout(() => resolve({ timeout: true }), Math.max(1, deadline - Date.now()))
            }),
        ])
        if (timer) clearTimeout(timer)
        if ("timeout" in result) {
            throw new Error(`Timed out waiting for stream close. Buffer: ${buffer}`)
        }
        if (result.done) break
        buffer += decoder.decode(result.value, { stream: true })
    }
    return buffer
}

function controlledGenerator(options: { chunks?: string[]; holdAfterFirst?: boolean } = {}) {
    const chunks = options.chunks ?? ["Hello ", "world"]
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
        release = resolve
    })
    let calls = 0
    const generator = async (_input: unknown, emit: (type: string, data: any) => Promise<void>) => {
        calls += 1
        if (chunks.length > 0) {
            await emit("delta", { type: "delta", delta: chunks[0] })
        }
        if (options.holdAfterFirst) await gate
        for (const chunk of chunks.slice(1)) {
            await emit("delta", { type: "delta", delta: chunk })
        }
        return { content: chunks.join("") }
    }
    return { generator, release, calls: () => calls }
}

const describeDb = liveDatabaseUrl ? describe : describe.skip

function captureUpstream() {
    const calls: Array<{ url: string; body: any }> = []
    const original = globalThis.fetch
    globalThis.fetch = (async (url: any, init: any) => {
        calls.push({
            url: String(url),
            body: init?.body ? JSON.parse(String(init.body)) : null,
        })
        return new Response(
            JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
            { status: 200, headers: { "content-type": "application/json" } },
        )
    }) as typeof fetch
    return {
        calls,
        restore: () => {
            globalThis.fetch = original
        },
    }
}

function scriptedUpstream(
    responder: (call: number, body: any) => unknown,
) {
    const calls: Array<{ url: string; body: any }> = []
    const original = globalThis.fetch
    globalThis.fetch = (async (url: any, init: any) => {
        const body = init?.body ? JSON.parse(String(init.body)) : null
        calls.push({ url: String(url), body })
        const next = await responder(calls.length, body)
        if (next instanceof Response) return next
        if (next === "PENDING") return new Promise<Response>(() => {})
        return new Response(JSON.stringify(next), {
            status: 200,
            headers: { "content-type": "application/json" },
        })
    }) as typeof fetch
    return {
        calls,
        restore: () => {
            globalThis.fetch = original
        },
    }
}

async function withAiEnv<T>(
    overrides: Record<string, string | undefined>,
    fn: () => Promise<T>,
): Promise<T> {
    const keys = new Set([
        "OPENAI_COMPATIBLE_BASE_URL",
        "OPENAI_COMPATIBLE_API_KEY",
        "OPENAI_COMPATIBLE_MODEL",
        "AI_TOOL_LOOP_ENABLED",
        ...Object.keys(overrides),
    ])
    const previous = new Map<string, string | undefined>()
    for (const key of keys) previous.set(key, process.env[key])
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
    }
    try {
        return await fn()
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function seedLoopCafe(input: {
    name: string
    slug: string
    city: string
    lat?: number
    lng?: number
    hasWifi?: boolean
}): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const openAllDay = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map(
        (day) => ({ day, open: "00:00", close: "23:59", is_24_hours: true }),
    )
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, lat, lng, owner_ids, is_published, is_active, is_test,
                 has_wifi, operating_hours)
             VALUES ($1, $2, $3, '123 Loop Street', $4, 'Cebu', 'Central Visayas',
                     'mid', $5, $6, '{}'::uuid[], true, true, false, $7, $8)`,
            [
                id,
                input.name,
                input.slug,
                input.city,
                input.lat ?? null,
                input.lng ?? null,
                input.hasWifi ?? null,
                JSON.stringify(openAllDay),
            ],
        )
    })
    createdCafeIds.push(id)
    return { id, slug: input.slug }
}

describe("Chat cafe card price", () => {
    test.skipIf(!liveDatabaseUrl)(
        "every card-feeding lookup carries the price level onto the card",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const city = `Price City ${suffix}`
            const cafe = await seedLoopCafe({
                name: `Price Cafe ${suffix}`,
                slug: `price-${suffix}`,
                city,
                lat: 10.3157,
                lng: 123.8854,
                hasWifi: true,
            })
            await withClient((client) =>
                client.query(
                    "UPDATE cafes SET is_hidden_gem = true, is_verified = true WHERE id = $1",
                    [cafe.id],
                ),
            )

            const calls: Array<[string, Record<string, unknown>]> = [
                ["query_cafes", { city }],
                ["find_cafes_with_feature", { city, features: ["wifi"] }],
                ["get_cafe_by_slug", { slug: cafe.slug }],
                ["compare_cafes", { slugA: cafe.slug, slugB: cafe.slug }],
                ["get_top_rated", { city }],
                ["find_hidden_gems", { city }],
                ["get_nearby_cafes", { lat: 10.3157, lng: 123.8854, radiusKm: 0.1 }],
            ]
            for (const [toolName, args] of calls) {
                const outcome = await executeTool(toolName, args, {
                    databaseUrl: liveDatabaseUrl!,
                })
                const { cafes } = buildChatCafeCards([{ toolName, ...outcome }])
                const card = cafes.find((entry) => entry.slug === cafe.slug)
                expect([toolName, card?.price]).toEqual([toolName, "mid"])
            }
        },
    )

    test("a lookup without a price yields a null card price", () => {
        const { cafes } = buildChatCafeCards([
            {
                toolName: "get_top_rated",
                params: {},
                result: [{ slug: "a", name: "A" }],
            },
        ])
        expect(cafes[0]?.price).toBeNull()
    })
})

describe("Chat generation input contract", () => {
    test("the system prompt is the shared Marble persona with the configured model name", async () => {
        const previousBase = process.env.OPENAI_COMPATIBLE_BASE_URL
        const previousKey = process.env.OPENAI_COMPATIBLE_API_KEY
        const previousModel = process.env.OPENAI_COMPATIBLE_MODEL
        process.env.OPENAI_COMPATIBLE_BASE_URL = "https://ai.test/v1"
        process.env.OPENAI_COMPATIBLE_API_KEY = "test-key"
        process.env.OPENAI_COMPATIBLE_MODEL = "gpt-4o-mini"
        const upstream = captureUpstream()
        try {
            const { defaultChatGenerator } = await import("../generation")
            await defaultChatGenerator(
                {
                    message: "Where can I get good coffee?",
                    messageId: randomUUID(),
                    conversationId: randomUUID(),
                    sessionId: "test-session",
                    subjectKey: "user:test",
                    history: [],
                },
                () => {},
            )
            expect(upstream.calls.length).toBe(1)
            const messages = upstream.calls[0].body.messages
            const system = messages.find((message: any) => message.role === "system")
            expect(system.content).toBe(getChatSystemPrompt("gpt-4o-mini"))
            expect(system.content).toContain(
                "You are Marble, the friendly and knowledgeable cafe guide for GroundsPH",
            )
            expect(system.content).toContain("You are powered by the gpt-4o-mini model.")
            expect(upstream.calls[0].body.model).toBe("gpt-4o-mini")
        } finally {
            upstream.restore()
            if (previousBase === undefined) delete process.env.OPENAI_COMPATIBLE_BASE_URL
            else process.env.OPENAI_COMPATIBLE_BASE_URL = previousBase
            if (previousKey === undefined) delete process.env.OPENAI_COMPATIBLE_API_KEY
            else process.env.OPENAI_COMPATIBLE_API_KEY = previousKey
            if (previousModel === undefined) delete process.env.OPENAI_COMPATIBLE_MODEL
            else process.env.OPENAI_COMPATIBLE_MODEL = previousModel
        }
    })

    test("a conversation with 40 prior messages sends the latest 19 prior messages plus the current message once", async () => {
        const previousBase = process.env.OPENAI_COMPATIBLE_BASE_URL
        const previousKey = process.env.OPENAI_COMPATIBLE_API_KEY
        process.env.OPENAI_COMPATIBLE_BASE_URL = "https://ai.test/v1"
        process.env.OPENAI_COMPATIBLE_API_KEY = "test-key"
        const upstream = captureUpstream()
        try {
            const { defaultChatGenerator } = await import("../generation")
            const history = Array.from({ length: 40 }, (_, index) => ({
                role: index % 2 === 0 ? "user" : "assistant",
                content: `prior-${index}`,
            }))
            await defaultChatGenerator(
                {
                    message: "current-question",
                    messageId: randomUUID(),
                    conversationId: randomUUID(),
                    sessionId: "test-session",
                    subjectKey: "user:test",
                    history,
                },
                () => {},
            )
            const messages = upstream.calls[0].body.messages
            const conversation = messages.filter(
                (message: any) => message.role === "user" || message.role === "assistant",
            )
            expect(conversation.length).toBe(20)
            expect(conversation[0].content).toBe("prior-21")
            expect(conversation[conversation.length - 1]).toEqual({
                role: "user",
                content: "current-question",
            })
            expect(
                conversation.filter((message: any) => message.content === "current-question")
                    .length,
            ).toBe(1)
            expect(
                conversation.some((message: any) => message.content === "prior-20"),
            ).toBe(false)
        } finally {
            upstream.restore()
            if (previousBase === undefined) delete process.env.OPENAI_COMPATIBLE_BASE_URL
            else process.env.OPENAI_COMPATIBLE_BASE_URL = previousBase
            if (previousKey === undefined) delete process.env.OPENAI_COMPATIBLE_API_KEY
            else process.env.OPENAI_COMPATIBLE_API_KEY = previousKey
        }
    })

    test("client_context coordinates reach the generation input verbatim", async () => {
        const previousBase = process.env.OPENAI_COMPATIBLE_BASE_URL
        const previousKey = process.env.OPENAI_COMPATIBLE_API_KEY
        process.env.OPENAI_COMPATIBLE_BASE_URL = "https://ai.test/v1"
        process.env.OPENAI_COMPATIBLE_API_KEY = "test-key"
        const upstream = captureUpstream()
        try {
            const { defaultChatGenerator } = await import("../generation")
            const clientContext = {
                latitude: 10.3157,
                longitude: 123.8854,
                locality: "Cebu City",
            }
            await defaultChatGenerator(
                {
                    message: "cafes near me",
                    messageId: randomUUID(),
                    conversationId: randomUUID(),
                    sessionId: "test-session",
                    subjectKey: "user:test",
                    history: [],
                    clientContext,
                },
                () => {},
            )
            const messages = upstream.calls[0].body.messages
            const contextMessage = messages.find(
                (message: any) =>
                    message.role === "system" &&
                    message.content === `Client context: ${JSON.stringify(clientContext)}`,
            )
            expect(contextMessage).toBeDefined()
        } finally {
            upstream.restore()
            if (previousBase === undefined) delete process.env.OPENAI_COMPATIBLE_BASE_URL
            else process.env.OPENAI_COMPATIBLE_BASE_URL = previousBase
            if (previousKey === undefined) delete process.env.OPENAI_COMPATIBLE_API_KEY
            else process.env.OPENAI_COMPATIBLE_API_KEY = previousKey
        }
    })

    test("the persona import stays within the API's own boundaries and has no web/Next dependency", () => {
        const generation = readFileSync(new URL("../generation.ts", import.meta.url), "utf8")
        expect(generation).toContain('from "@/utils/ai/tool-definitions"')
        const shared = readFileSync(
            new URL("../../../../utils/ai/tool-definitions.ts", import.meta.url),
            "utf8",
        )
        expect(shared).not.toMatch(/^\s*import\s/m)
        expect(shared).not.toMatch(/\brequire\(/)
        const dockerfile = readFileSync(new URL("../../../Dockerfile", import.meta.url), "utf8")
        expect(dockerfile).toContain("utils/ai/tool-definitions.ts")
    })
})

describeDb("AI durable chat, usage and OCR", () => {
    test("chat streams progress and completion with headers that defeat buffering and compression", async () => {
        const user = await createUser("stream")
        const controlled = controlledGenerator({ chunks: ["answer"], holdAfterFirst: false })
        const app = buildApp({
            ai: {
                chatGenerator: controlled.generator,
                keepAliveMs: 20,
            },
        })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "Where should I go for coffee?" },
        })
        expect(started.response.status).toBe(202)
        expect(typeof started.json.message_id).toBe("string")
        expect(typeof started.json.conversation_id).toBe("string")
        expect(started.json.stream).toBe(`/v1/ai/chat/stream/${started.json.message_id}`)

        const stream = await app.handle(
            new Request(`http://localhost${started.json.stream}`, {
                headers: { "x-test-user": user },
            }),
        )
        expect(stream.status).toBe(200)
        expect(stream.headers.get("content-type")).toContain("text/event-stream")
        const cacheControl = stream.headers.get("cache-control") ?? ""
        expect(cacheControl).toContain("no-cache")
        expect(cacheControl).toContain("no-store")
        expect(stream.headers.get("x-accel-buffering")).toBe("no")
        expect(stream.headers.get("content-encoding")).toBe("identity")
        expect(stream.headers.get("connection")).toBe("keep-alive")

        const body = await stream.text()
        const frames = parseSse(body)
        const ids = frames.map((frame) => frame.id).filter((id): id is number => id !== undefined)
        expect(ids.length).toBeGreaterThanOrEqual(3)
        expect(new Set(ids).size).toBe(ids.length)
        expect(body).toContain("retry:")
        expect(body).toContain(": ")
        expect(frames.some((frame) => frame.data?.type === "complete")).toBe(true)
        const done = frames.find((frame) => frame.event === "done" || frame.data?.type === "done")
        expect(done).toBeDefined()
        expect(done?.data?.message_id).toBe(started.json.message_id)
        expect(done?.data?.usage).toBeDefined()
    })

    test("generation continues and the answer is retrievable after the client disconnects mid-stream", async () => {
        const user = await createUser("disconnect")
        const controlled = controlledGenerator({ holdAfterFirst: true })
        const app = buildApp({ ai: { chatGenerator: controlled.generator } })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "Tell me about cafes" },
        })
        expect(started.response.status).toBe(202)
        const { message_id: messageId, conversation_id: conversationId } = started.json

        const stream = await app.handle(
            new Request(`http://localhost${started.json.stream}`, {
                headers: { "x-test-user": user },
            }),
        )
        const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
        const seen = await readStreamUntil(reader, (buffer) =>
            parseSse(buffer).some((frame) => frame.data?.delta === "Hello "),
        )
        expect(seen).toContain("Hello")
        await reader.cancel()
        reader.releaseLock()

        const usageBefore = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(usageBefore.json.used).toBe(0)

        controlled.release()

        const messages = await pollMessages(app, conversationId, user)
        const assistant = messages.find((message: any) => message.role === "assistant")
        expect(assistant.id).toBe(messageId)
        expect(assistant.content).toBe("Hello world")
        expect(assistant.status).toBe("completed")

        const usage = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(usage.response.status).toBe(200)
        expect(usage.json.used).toBe(1)
        expect(usage.json.remaining).toBe(usage.json.limit - 1)
        expect(controlled.calls()).toBe(1)
    })

    test("a reconnect with Last-Event-ID replays from the durable log rather than restarting", async () => {
        const user = await createUser("replay")
        const controlled = controlledGenerator({ chunks: ["A", "B"], holdAfterFirst: true })
        const app = buildApp({ ai: { chatGenerator: controlled.generator } })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "Replay this" },
        })
        const { message_id: messageId, conversation_id: conversationId, stream: streamPath } =
            started.json

        const firstStream = await app.handle(
            new Request(`http://localhost${streamPath}`, {
                headers: { "x-test-user": user },
            }),
        )
        const reader = (firstStream.body as ReadableStream<Uint8Array>).getReader()
        let buffer = ""
        let lastId = 0
        const deadline = Date.now() + 5000
        while (lastId === 0 && Date.now() < deadline) {
            const chunk = await reader.read()
            if (chunk.done) break
            buffer += new TextDecoder().decode(chunk.value, { stream: true })
            const frames = parseSse(buffer)
            const deltaA = frames.find((frame) => frame.data?.delta === "A")
            if (deltaA?.id !== undefined) lastId = deltaA.id
        }
        expect(lastId).toBeGreaterThan(0)
        await reader.cancel()
        reader.releaseLock()

        controlled.release()
        await pollMessages(app, conversationId, user)

        const resumed = await app.handle(
            new Request(`http://localhost${streamPath}`, {
                headers: {
                    "x-test-user": user,
                    "last-event-id": String(lastId),
                },
            }),
        )
        expect(resumed.status).toBe(200)
        const resumedBody = await resumed.text()
        const frames = parseSse(resumedBody)
        expect(frames.every((frame) => frame.id === undefined || frame.id > lastId)).toBe(true)
        expect(resumedBody).not.toContain("\"delta\":\"A\"")
        expect(resumedBody).toContain("\"delta\":\"B\"")
        expect(frames.some((frame) => frame.data?.type === "complete")).toBe(true)
        expect(frames.some((frame) => frame.event === "done" || frame.data?.type === "done")).toBe(
            true,
        )
        expect(controlled.calls()).toBe(1)
        expect(messageId).toBeString()
    })

    test("the stream sends keep-alive comments and emits events before generation finishes", async () => {
        const user = await createUser("keepalive")
        const controlled = controlledGenerator({ chunks: ["eventual"], holdAfterFirst: true })
        const app = buildApp({
            ai: { chatGenerator: controlled.generator, keepAliveMs: 20 },
        })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "slow" },
        })
        const stream = await app.handle(
            new Request(`http://localhost${started.json.stream}`, {
                headers: { "x-test-user": user },
            }),
        )
        const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
        try {
            const body = await readStreamUntil(
                reader,
                (buffer) =>
                    buffer.includes("keep-alive") &&
                    buffer.includes("\"type\":\"progress\""),
            )
            expect(body).toContain(": ")
            expect(body).toContain("keep-alive")
            // A progress event arrives while generation is still blocked.
            expect(body).toContain("\"type\":\"progress\"")
        } finally {
            await reader.cancel()
            reader.releaseLock()
            controlled.release()
        }
        await pollMessages(app, started.json.conversation_id, user)
    })

    test("usage is scoped to the server, keyed on user or device, and on-device never decrements it", async () => {
        const user = await createUser("usage")
        const controlled = controlledGenerator({ chunks: ["metered"], holdAfterFirst: false })
        const app = buildApp({ ai: { chatGenerator: controlled.generator } })

        const before = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(before.response.status).toBe(200)
        expect(before.json).toMatchObject({
            limit: 30,
            used: 0,
            remaining: 30,
            window: "rolling_7d",
            scope: "server",
        })
        expect(typeof before.json.resets_at).toBe("string")
        expect(Number.isNaN(Date.parse(before.json.resets_at))).toBe(false)

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "meter me" },
        })
        await pollMessages(app, started.json.conversation_id, user)

        const after = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(after.json.used).toBe(1)
        expect(after.json.remaining).toBe(29)

        const onDeviceApp = buildApp({ ai: { chatGenerator: controlled.generator } })
        const onDeviceStart = await request(onDeviceApp, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "on device", scope: "on_device" },
        })
        expect(onDeviceStart.response.status).toBe(202)
        await pollMessages(onDeviceApp, onDeviceStart.json.conversation_id, user)
        const afterOnDevice = await request(onDeviceApp, "GET", "/v1/ai/chat/usage", { user })
        expect(afterOnDevice.json.used).toBe(1)

        const deviceId = `device-${randomUUID()}`
        createdDeviceIds.push(deviceId)
        const deviceApp = buildApp({ ai: { chatGenerator: controlled.generator } })
        const deviceUsage = await request(deviceApp, "GET", "/v1/ai/chat/usage", {
            device: deviceId,
        })
        expect(deviceUsage.response.status).toBe(200)
        expect(deviceUsage.json.used).toBe(0)
        expect(deviceUsage.json.scope).toBe("server")

        const quotaUser = await createUser("quota")
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO chat_usage_counters
                    (subject_type, subject_id, feature, window_started_at, window_ends_at, used, "limit", updated_at)
                 VALUES ('user', $1, 'chat', now(), now() + interval '7 days', 30, 30, now())`,
                [quotaUser],
            )
        })
        const blocked = await request(app, "POST", "/v1/ai/chat/messages", {
            user: quotaUser,
            body: { message: "over the allowance" },
        })
        expect(blocked.response.status).toBe(429)
        expect(blocked.json.error.code).toBe("quota_exhausted")
        expect(blocked.response.headers.get("retry-after")).toBeTruthy()
    })

    test("the usage endpoint reports limit, used, remaining, window, reset time and the server scope", async () => {
        const user = await createUser("usage-shape")
        const fixedNow = new Date("2026-12-19T00:00:00.000Z")
        const app = buildApp({ ai: { now: () => fixedNow } })

        const usage = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(usage.response.status).toBe(200)
        expect(usage.json).toMatchObject({
            limit: 30,
            used: 0,
            remaining: 30,
            window: "rolling_7d",
            resets_at: "2026-12-26T00:00:00.000Z",
            reset_at: "2026-12-26T00:00:00.000Z",
            scope: "server",
        })
        expect(usage.json.on_device).toEqual({ unlimited: true, consults_quota: false })
    })

    test("the scope names the server and an on-device request never decrements the counter", async () => {
        const user = await createUser("on-device")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["ok"] }).generator },
        })

        const serverStart = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "server question" },
        })
        expect(serverStart.response.status).toBe(202)
        await pollMessages(app, serverStart.json.conversation_id, user)
        const afterServer = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(afterServer.json.scope).toBe("server")
        expect(afterServer.json.used).toBe(1)
        expect(afterServer.json.remaining).toBe(29)

        const onDeviceStart = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "on device", scope: "on-device" },
        })
        expect(onDeviceStart.response.status).toBe(202)
        await pollMessages(app, onDeviceStart.json.conversation_id, user)
        const afterOnDevice = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(afterOnDevice.json.used).toBe(1)
        expect(afterOnDevice.json.remaining).toBe(29)

        const exhaustedUser = await createUser("on-device-exhausted")
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO chat_usage_counters
                    (subject_type, subject_id, feature, window_started_at, window_ends_at, used, "limit", updated_at)
                 VALUES ('user', $1, 'chat', now(), now() + interval '7 days', 30, 30, now())`,
                [exhaustedUser],
            )
        })
        const unlimitedOnDevice = await request(app, "POST", "/v1/ai/chat/messages", {
            user: exhaustedUser,
            body: { message: "still on device", scope: "on_device" },
        })
        expect(unlimitedOnDevice.response.status).toBe(202)
        await pollMessages(app, unlimitedOnDevice.json.conversation_id, exhaustedUser)
        const exhaustedUsage = await request(app, "GET", "/v1/ai/chat/usage", {
            user: exhaustedUser,
        })
        expect(exhaustedUsage.json.used).toBe(30)
        expect(exhaustedUsage.json.remaining).toBe(0)
    })

    test("an anonymous caller's allowance is keyed on a device, not on a browser session", async () => {
        const deviceId = `device-${randomUUID()}`
        const otherDeviceId = `device-${randomUUID()}`
        createdDeviceIds.push(deviceId, otherDeviceId)
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["device answer"] }).generator },
        })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            device: deviceId,
            headers: { cookie: "better-auth.session_token=browser-session-one" },
            body: { message: "anonymous question" },
        })
        expect(started.response.status).toBe(202)
        const stream = await request(app, "GET", started.json.stream, { device: deviceId })
        expect(stream.response.status).toBe(200)
        expect(stream.text).toContain("\"type\":\"done\"")

        const row = await withClient(async (client) => {
            const result = await client.query(
                `SELECT subject_type, subject_id, used
                   FROM chat_usage_counters
                  WHERE subject_type = 'device' AND subject_id = $1 AND feature = 'chat'`,
                [deviceId],
            )
            return result.rows[0]
        })
        expect(row).toEqual({ subject_type: "device", subject_id: deviceId, used: 1 })

        const changedCookie = await request(app, "GET", "/v1/ai/chat/usage", {
            device: deviceId,
            headers: { cookie: "better-auth.session_token=browser-session-two" },
        })
        expect(changedCookie.response.status).toBe(200)
        expect(changedCookie.json.used).toBe(1)
        expect(changedCookie.json.remaining).toBe(29)

        const otherDevice = await request(app, "GET", "/v1/ai/chat/usage", {
            device: otherDeviceId,
        })
        expect(otherDevice.json.used).toBe(0)

        const cookieOnly = await request(app, "GET", "/v1/ai/chat/usage", {
            headers: { cookie: "better-auth.session_token=browser-session-three" },
        })
        expect(cookieOnly.response.status).toBe(401)
        expect(cookieOnly.json.error.code).toBe("unauthenticated")
    })

    test("reinstalling does not reset an anonymous allowance", async () => {
        const deviceId = `device-${randomUUID()}`
        createdDeviceIds.push(deviceId)
        const firstInstall = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["before reinstall"] }).generator },
        })

        const started = await request(firstInstall, "POST", "/v1/ai/chat/messages", {
            device: deviceId,
            headers: { cookie: "better-auth.session_token=install-one" },
            body: { message: "before reinstall" },
        })
        expect(started.response.status).toBe(202)
        const stream = await request(firstInstall, "GET", started.json.stream, {
            device: deviceId,
        })
        expect(stream.response.status).toBe(200)
        expect(stream.text).toContain("\"type\":\"done\"")
        const before = await request(firstInstall, "GET", "/v1/ai/chat/usage", {
            device: deviceId,
        })
        expect(before.json.used).toBe(1)

        const reinstalled = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["after reinstall"] }).generator },
        })
        const after = await request(reinstalled, "GET", "/v1/ai/chat/usage", {
            device: deviceId,
        })
        expect(after.response.status).toBe(200)
        expect(after.json.used).toBe(1)
        expect(after.json.remaining).toBe(29)

        const secondStart = await request(reinstalled, "POST", "/v1/ai/chat/messages", {
            device: deviceId,
            body: { message: "after reinstall" },
        })
        expect(secondStart.response.status).toBe(202)
        const secondStream = await request(reinstalled, "GET", secondStart.json.stream, {
            device: deviceId,
        })
        expect(secondStream.response.status).toBe(200)
        expect(secondStream.text).toContain("\"type\":\"done\"")
        const afterSecond = await request(reinstalled, "GET", "/v1/ai/chat/usage", {
            device: deviceId,
        })
        expect(afterSecond.json.used).toBe(2)
        expect(afterSecond.json.remaining).toBe(28)
    })

    test("exhausting the allowance returns quota_exhausted, distinct from rate limiting", async () => {
        const user = await createUser("exhausted")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["never sent"] }).generator },
        })
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO chat_usage_counters
                    (subject_type, subject_id, feature, window_started_at, window_ends_at, used, "limit", updated_at)
                 VALUES ('user', $1, 'chat', now(), now() + interval '7 days', 30, 30, now())`,
                [user],
            )
        })

        const blocked = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "one too many" },
        })
        expect(blocked.response.status).toBe(429)
        expect(blocked.json.error.code).toBe("quota_exhausted")
        expect(blocked.json.error.code).not.toBe("rate_limited")
        expect(Number(blocked.response.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)

        const conversations = await request(app, "GET", "/v1/ai/chat/conversations", {
            user,
        })
        expect(conversations.json.conversations).toEqual([])

        const published = await request(app, "GET", "/v1/errors")
        expect(published.response.status).toBe(200)
        const codes = published.json.errors.map((entry: any) => entry.code)
        expect(codes).toContain("quota_exhausted")
        expect(codes).toContain("rate_limited")
    })

    test("conversations, messages, feedback and models work for a signed-in caller", async () => {
        const user = await createUser("history")
        const app = buildApp({
            ai: {
                chatGenerator: controlledGenerator({ chunks: ["history answer"] }).generator,
                models: ["model-a", "model-b"],
            },
        })

        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "remember this" },
        })
        const { message_id: messageId, conversation_id: conversationId } = started.json
        await pollMessages(app, conversationId, user)

        const conversations = await request(app, "GET", "/v1/ai/chat/conversations", { user })
        expect(conversations.response.status).toBe(200)
        expect(
            conversations.json.conversations.some((item: any) => item.id === conversationId),
        ).toBe(true)

        const messages = await request(
            app,
            "GET",
            `/v1/ai/chat/messages?conversation_id=${conversationId}`,
            { user },
        )
        expect(messages.response.status).toBe(200)
        expect(messages.json.messages.map((message: any) => message.role)).toEqual([
            "user",
            "assistant",
        ])
        expect(messages.json.messages[0].content).toBe("remember this")
        expect(messages.json.messages[1].content).toBe("history answer")

        const feedback = await request(app, "POST", "/v1/ai/chat/feedback", {
            user,
            body: { message_id: messageId, rating: 1, comment: "helpful" },
        })
        expect(feedback.response.status).toBe(201)
        expect(feedback.json.success).toBe(true)

        const models = await request(app, "GET", "/v1/ai/models", { user })
        expect(models.response.status).toBe(200)
        expect(models.json.models).toEqual(["model-a", "model-b"])
    })

    test("the durable history window and client_context reach generation input and quota counts one message per send", async () => {
        const user = await createUser("window")
        const captured: any[] = []
        const app = buildApp({
            ai: {
                chatGenerator: async (input: any) => {
                    captured.push(input)
                    return { content: "answer" }
                },
            },
        })
        const seed = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "seed" },
        })
        expect(seed.response.status).toBe(202)
        const conversationId = seed.json.conversation_id
        await pollMessages(app, conversationId, user)

        await withClient(async (client) => {
            await client.query("DELETE FROM chat_messages WHERE conversation_id = $1", [
                conversationId,
            ])
            for (let index = 0; index < 40; index += 1) {
                await client.query(
                    `INSERT INTO chat_messages (conversation_id, role, content, status, created_at)
                     VALUES ($1, $2, $3, 'completed', now() + ($4 || ' milliseconds')::interval)`,
                    [
                        conversationId,
                        index % 2 === 0 ? "user" : "assistant",
                        `prior-${index}`,
                        String(index),
                    ],
                )
            }
        })
        captured.length = 0

        const clientContext = {
            latitude: 10.3157,
            longitude: 123.8854,
            locality: "Cebu City",
        }
        const sent = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: {
                message: "cafes near me",
                conversation_id: conversationId,
                client_context: clientContext,
            },
        })
        expect(sent.response.status).toBe(202)
        const deadline = Date.now() + 5000
        let used = 1
        while (Date.now() < deadline) {
            const usage = await request(app, "GET", "/v1/ai/chat/usage", { user })
            used = usage.json.used
            if (used === 2) break
            await Bun.sleep(20)
        }

        expect(captured.length).toBe(1)
        expect(captured[0].history.length).toBe(19)
        expect(captured[0].history[0].content).toBe("prior-21")
        expect(captured[0].history[18].content).toBe("prior-39")
        expect(captured[0].message).toBe("cafes near me")
        expect(captured[0].clientContext).toEqual(clientContext)
        expect(used).toBe(2)
    })

    test("excerpt generation requires a session and degrades when AI is unconfigured", async () => {
        const app = buildApp({
            ai: {
                excerptGenerator: async (content: string) => `Short: ${content.slice(0, 20)}`,
            },
        })
        const unauth = await request(app, "POST", "/v1/ai/excerpt", {
            body: { content: "A".repeat(80) },
        })
        expect(unauth.response.status).toBe(401)
        expect(unauth.json.error.code).toBe("unauthenticated")

        const user = await createUser("excerpt")
        const ok = await request(app, "POST", "/v1/ai/excerpt", {
            user,
            body: { content: "A".repeat(80) },
        })
        expect(ok.response.status).toBe(200)
        expect(ok.json.success).toBe(true)
        expect(typeof ok.json.excerpt).toBe("string")

        const previousBase = process.env.OPENAI_COMPATIBLE_BASE_URL
        const previousKey = process.env.OPENAI_COMPATIBLE_API_KEY
        process.env.OPENAI_COMPATIBLE_BASE_URL = ""
        process.env.OPENAI_COMPATIBLE_API_KEY = ""
        try {
            const unconfigured = buildApp()
            const excerpt = await request(unconfigured, "POST", "/v1/ai/excerpt", {
                user,
                body: { content: "B".repeat(80) },
            })
            expect(excerpt.response.status).toBe(200)
            expect(excerpt.json.success).toBe(false)
            expect(typeof excerpt.json.error).toBe("string")

            const models = await request(unconfigured, "GET", "/v1/ai/models", { user })
            expect(models.response.status).toBe(200)
            expect(models.json.success).toBe(false)
            expect(models.json.models).toEqual([])

            const chat = await request(unconfigured, "POST", "/v1/ai/chat/messages", {
                user,
                body: { message: "are you there?" },
            })
            expect(chat.response.status).toBe(503)
            expect(chat.json.error.code).toBe("service_unavailable")
        } finally {
            if (previousBase === undefined) delete process.env.OPENAI_COMPATIBLE_BASE_URL
            else process.env.OPENAI_COMPATIBLE_BASE_URL = previousBase
            if (previousKey === undefined) delete process.env.OPENAI_COMPATIBLE_API_KEY
            else process.env.OPENAI_COMPATIBLE_API_KEY = previousKey
        }
    })

    test("an OCR job starts from an uploaded object rather than an image in the request body", async () => {
        const user = await createUser("ocr")
        const cafe = await createCafe()
        await seedMenuItem(cafe.id, "Americano", 120)
        const storage = new MemoryStorage()
        const objectPath = `uploads/${randomUUID()}.png`
        storage.put("menu-photos", objectPath, PNG_BYTES)
        const uploadId = await createUploadRow(user, objectPath)
        const app = buildApp({
            storage,
            ai: {
                extractMenuItems: async () => ({
                    items: [
                        { name: "Latte", category: "Espresso Drinks", price: 150 },
                        { name: "Americano", category: "Coffee", price: 120 },
                    ],
                }),
            },
        })

        const rejected = await request(app, "POST", "/v1/ai/ocr/jobs", {
            user,
            body: {
                cafe_id: cafe.id,
                image_base64: Buffer.from(PNG_BYTES).toString("base64"),
            },
        })
        expect(rejected.response.status).toBe(422)
        expect(rejected.json.error.code).toBe("validation_failed")

        const started = await request(app, "POST", "/v1/ai/ocr/jobs", {
            user,
            body: { cafe_id: cafe.id, upload_id: uploadId },
        })
        expect(started.response.status).toBe(202)
        expect(typeof started.json.job_id).toBe("string")

        const status = await pollOcrJob(app, started.json.job_id, user)
        expect(status.status).toBe("completed")
        expect(status.items.map((item: any) => item.name)).toEqual(["Latte"])
        expect(status.extracted_items.map((item: any) => item.name)).toEqual([
            "Latte",
            "Americano",
        ])
        expect(status.duplicates).toEqual(["Americano"])

        const row = await withClient(async (client) => {
            const result = await client.query(
                "SELECT status, cafe_id FROM ai_ocr_jobs WHERE id = $1",
                [started.json.job_id],
            )
            return result.rows[0]
        })
        expect(row.status).toBe("completed")
        expect(row.cafe_id).toBe(cafe.id)
    })

    test("the AI surface enforces the session and device boundary", async () => {
        const app = buildApp()
        const cases: Array<[string, string, unknown?]> = [
            ["POST", "/v1/ai/chat/messages", { message: "hello" }],
            ["GET", "/v1/ai/chat/stream/00000000-0000-0000-0000-000000000000"],
            ["GET", "/v1/ai/chat/usage"],
            ["GET", "/v1/ai/chat/conversations"],
            ["DELETE", "/v1/ai/chat/conversations/00000000-0000-0000-0000-000000000000"],
            ["GET", "/v1/ai/chat/messages?conversation_id=00000000-0000-0000-0000-000000000000"],
            ["POST", "/v1/ai/chat/feedback", { message_id: "x", rating: 1 }],
            ["POST", "/v1/ai/ocr/jobs", { cafe_id: "x", upload_id: "y" }],
            ["GET", "/v1/ai/ocr/jobs/00000000-0000-0000-0000-000000000000"],
            ["POST", "/v1/ai/excerpt", { content: "A".repeat(80) }],
            ["POST", "/v1/ai/excerpt"],
            ["POST", "/v1/ai/chat/messages"],
            ["GET", "/v1/ai/models"],
        ]
        for (const [method, path, body] of cases) {
            const { response, json } = await request(app, method, path, { body })
            expect(response.status, `${method} ${path}`).toBe(401)
            expect(json.error.code).toBe("unauthenticated")
        }
    })
})

describeDb("AI config helpers", () => {
    test("a device identifier authenticates a device chat request", async () => {
        const deviceId = `device-${randomUUID()}`
        createdDeviceIds.push(deviceId)
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["ok"] }).generator },
        })
        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            device: deviceId,
            body: { message: "device chat" },
        })
        expect(started.response.status).toBe(202)
        const stream = await request(app, "GET", started.json.stream, { device: deviceId })
        expect(stream.response.status).toBe(200)
        expect(typeof stream.text).toBe("string")
    })
})


describeDb("Server chat tool loop and grounded SSE events", () => {
    test(
        "a cafe question validates query_cafes, streams matching cafes before complete, and persists tool_calls",
        async () => {
            const user = await createUser("tool-query")
            const suffix = randomUUID().slice(0, 8)
            const city = `ToolLoopCity ${suffix}`
            const seed = await seedLoopCafe({
                name: `ToolLoop Cafe ${suffix}`,
                slug: `toolloop-${suffix}`,
                city,
                hasWifi: true,
            })

            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                    OPENAI_COMPATIBLE_MODEL: "gpt-4o-mini",
                    AI_TOOL_LOOP_ENABLED: undefined,
                },
                async () => {
                    const upstream = scriptedUpstream((call) => {
                        if (call === 1) {
                            return {
                                choices: [
                                    {
                                        message: {
                                            content: null,
                                            tool_calls: [
                                                {
                                                    id: "call_query",
                                                    type: "function",
                                                    function: {
                                                        name: "query_cafes",
                                                        arguments: JSON.stringify({
                                                            city,
                                                            hasWifi: true,
                                                            limit: 5,
                                                        }),
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                        }
                        return {
                            choices: [
                                {
                                    message: { content: "I found a cafe for you." },
                                },
                            ],
                        }
                    })
                    try {
                        const app = buildApp()
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: { message: `Find cafes in ${city}` },
                        })
                        expect(started.response.status).toBe(202)
                        const stream = await request(app, "GET", started.json.stream, { user })
                        expect(stream.response.status).toBe(200)
                        const frames = parseSse(stream.text)

                        const toolIndex = frames.findIndex(
                            (frame) => frame.data?.type === "tool",
                        )
                        const cafesIndex = frames.findIndex(
                            (frame) => frame.data?.type === "cafes",
                        )
                        const completeIndex = frames.findIndex(
                            (frame) => frame.data?.type === "complete",
                        )
                        expect(toolIndex).toBeGreaterThanOrEqual(0)
                        expect(cafesIndex).toBeGreaterThan(toolIndex)
                        expect(completeIndex).toBeGreaterThan(cafesIndex)

                        expect(frames[toolIndex].data.toolName).toBe("query_cafes")
                        expect(frames[toolIndex].data.params).toMatchObject({
                            city,
                            hasWifi: true,
                        })
                        const cafeCards = frames[cafesIndex].data.cafes
                        expect(Array.isArray(cafeCards)).toBe(true)
                        expect(cafeCards[0]).toMatchObject({
                            slug: seed.slug,
                            title: `ToolLoop Cafe ${suffix}`,
                        })
                        expect(frames[completeIndex].data.message).toBe(
                            "I found a cafe for you.",
                        )

                        const messages = await request(
                            app,
                            "GET",
                            `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                            { user },
                        )
                        const assistant = messages.json.messages.find(
                            (message: any) => message.role === "assistant",
                        )
                        expect(Array.isArray(assistant.tool_calls)).toBe(true)
                        expect(assistant.tool_calls).toHaveLength(1)
                        expect(assistant.tool_calls[0].toolName).toBe("query_cafes")
                        const toolResultSlugs = assistant.tool_calls[0].result.cafes.map(
                            (cafe: any) => cafe.slug,
                        )
                        expect(toolResultSlugs).toContain(seed.slug)
                        expect(cafeCards.map((card: any) => card.slug)).toEqual(
                            toolResultSlugs,
                        )
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "a near-me question passes client_context coordinates into get_nearby_cafes instead of guessed ones",
        async () => {
            const user = await createUser("tool-nearby")
            const suffix = randomUUID().slice(0, 8)
            const nearby = await seedLoopCafe({
                name: `Near Me Cafe ${suffix}`,
                slug: `near-${suffix}`,
                city: "Cebu City",
                lat: 10.3157,
                lng: 123.8854,
            })
            const farAway = await seedLoopCafe({
                name: `Far Cafe ${suffix}`,
                slug: `far-${suffix}`,
                city: "Manila",
                lat: 14.5995,
                lng: 120.9842,
            })

            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                },
                async () => {
                    const upstream = scriptedUpstream((call) => {
                        if (call === 1) {
                            return {
                                choices: [
                                    {
                                        message: {
                                            content: null,
                                            tool_calls: [
                                                {
                                                    id: "call_nearby",
                                                    type: "function",
                                                    function: {
                                                        name: "get_nearby_cafes",
                                                        arguments: JSON.stringify({
                                                            lat: 0,
                                                            lng: 0,
                                                            radiusKm: 5,
                                                        }),
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                        }
                        return {
                            choices: [{ message: { content: "Here are nearby cafes." } }],
                        }
                    })
                    try {
                        const app = buildApp()
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: {
                                message: "Cafes near me",
                                client_context: {
                                    latitude: 10.3157,
                                    longitude: 123.8854,
                                    locality: "Cebu City",
                                },
                            },
                        })
                        expect(started.response.status).toBe(202)
                        const stream = await request(app, "GET", started.json.stream, { user })
                        expect(stream.response.status).toBe(200)
                        const frames = parseSse(stream.text)
                        const toolFrame = frames.find(
                            (frame) => frame.data?.type === "tool",
                        )
                        expect(toolFrame?.data?.toolName).toBe("get_nearby_cafes")
                        expect(toolFrame?.data?.params).toMatchObject({
                            lat: 10.3157,
                            lng: 123.8854,
                            radiusKm: 5,
                        })

                        const messages = await request(
                            app,
                            "GET",
                            `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                            { user },
                        )
                        const assistant = messages.json.messages.find(
                            (message: any) => message.role === "assistant",
                        )
                        const record = assistant.tool_calls[0]
                        expect(record.params).toMatchObject({
                            lat: 10.3157,
                            lng: 123.8854,
                        })
                        const resultSlugs = record.result.map((cafe: any) => cafe.slug)
                        expect(resultSlugs).toContain(nearby.slug)
                        expect(resultSlugs).not.toContain(farAway.slug)
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "the loop hard-stops at six tool calls, decrements quota once, and returns the honest partial copy",
        async () => {
            const user = await createUser("tool-max")
            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                },
                async () => {
                    let upstreamCalls = 0
                    const upstream = scriptedUpstream((call) => {
                        upstreamCalls = call
                        if (call > 12) {
                            throw new Error("tool loop did not stop at six calls")
                        }
                        return {
                            choices: [
                                {
                                    message: {
                                        content: null,
                                        tool_calls: [
                                            {
                                                id: `call_${call}`,
                                                type: "function",
                                                function: {
                                                    name: "query_cafes",
                                                    arguments: JSON.stringify({
                                                        city: "Nowhere",
                                                        limit: 1,
                                                    }),
                                                },
                                            },
                                        ],
                                    },
                                },
                            ],
                        }
                    })
                    try {
                        const app = buildApp()
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: { message: "Keep searching" },
                        })
                        expect(started.response.status).toBe(202)
                        const stream = await request(app, "GET", started.json.stream, { user })
                        expect(stream.response.status).toBe(200)
                        const frames = parseSse(stream.text)
                        const { PARTIAL_TOOL_LOOP_COPY } = await import("../generation")
                        expect(upstreamCalls).toBe(6)
                        expect(
                            frames.filter((frame) => frame.data?.type === "tool"),
                        ).toHaveLength(6)
                        const complete = frames.find(
                            (frame) => frame.data?.type === "complete",
                        )
                        expect(complete?.data?.message).toBe(PARTIAL_TOOL_LOOP_COPY)

                        const messages = await request(
                            app,
                            "GET",
                            `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                            { user },
                        )
                        const assistant = messages.json.messages.find(
                            (message: any) => message.role === "assistant",
                        )
                        expect(assistant.tool_calls).toHaveLength(6)

                        const remainingFrame = frames.find(
                            (frame) => frame.data?.type === "remaining",
                        )
                        expect(remainingFrame?.data?.remaining).toBe(29)
                        const done = frames.find((frame) => frame.data?.type === "done")
                        expect(done?.data?.remaining).toBe(29)
                        const usage = await request(app, "GET", "/v1/ai/chat/usage", {
                            user,
                        })
                        expect(usage.json.used).toBe(1)
                        expect(usage.json.remaining).toBe(29)
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "each model/tool call is bounded at 60 s and a slow provider terminates instead of hanging",
        async () => {
            const { TOOL_CALL_TIMEOUT_MS, MODEL_CALL_TIMEOUT_MS } = await import(
                "../generation"
            )
            expect(TOOL_CALL_TIMEOUT_MS).toBe(60_000)
            expect(MODEL_CALL_TIMEOUT_MS).toBe(60_000)

            const user = await createUser("tool-timeout")
            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                },
                async () => {
                    const upstream = scriptedUpstream(() => "PENDING")
                    try {
                        const app = buildApp({ ai: { modelCallTimeoutMs: 25 } })
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: { message: "slow provider" },
                        })
                        const began = Date.now()
                        const stream = await request(app, "GET", started.json.stream, {
                            user,
                        })
                        const frames = parseSse(stream.text)
                        expect(Date.now() - began).toBeLessThan(3000)
                        const errorFrame = frames.find(
                            (frame) => frame.data?.type === "error",
                        )
                        expect(errorFrame?.data?.error).toContain("timed out")
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "invalid tool arguments are rejected with validation_failed and never executed",
        async () => {
            const user = await createUser("tool-invalid")
            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                },
                async () => {
                    const upstream = scriptedUpstream((call) => {
                        if (call === 1) {
                            return {
                                choices: [
                                    {
                                        message: {
                                            content: null,
                                            tool_calls: [
                                                {
                                                    id: "call_bad",
                                                    type: "function",
                                                    function: {
                                                        name: "get_cafe_by_slug",
                                                        arguments: "{}",
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                        }
                        return {
                            choices: [
                                {
                                    message: {
                                        content: "Which cafe slug did you mean?",
                                    },
                                },
                            ],
                        }
                    })
                    try {
                        const app = buildApp()
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: { message: "Tell me about a cafe" },
                        })
                        const stream = await request(app, "GET", started.json.stream, {
                            user,
                        })
                        const frames = parseSse(stream.text)
                        expect(
                            frames.some((frame) => frame.data?.type === "cafes"),
                        ).toBe(false)
                        const toolFrame = frames.find(
                            (frame) => frame.data?.type === "tool",
                        )
                        expect(toolFrame?.data?.error?.code).toBe("validation_failed")

                        const messages = await request(
                            app,
                            "GET",
                            `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                            { user },
                        )
                        const assistant = messages.json.messages.find(
                            (message: any) => message.role === "assistant",
                        )
                        expect(assistant.tool_calls[0].error.code).toBe(
                            "validation_failed",
                        )
                        expect(assistant.tool_calls[0].result.error.code).toBe(
                            "validation_failed",
                        )
                        expect(assistant.content).toBe("Which cafe slug did you mean?")
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "crawl drafts stream additively and an older decoder ignores unknown events and still renders the final message",
        async () => {
            const user = await createUser("tool-compat")
            const suffix = randomUUID().slice(0, 8)
            const city = `CrawlCity ${suffix}`
            const seed = await seedLoopCafe({
                name: `Crawl Cafe ${suffix}`,
                slug: `crawl-${suffix}`,
                city,
            })
            await withAiEnv(
                {
                    OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                    OPENAI_COMPATIBLE_API_KEY: "test-key",
                },
                async () => {
                    const upstream = scriptedUpstream((call) => {
                        if (call === 1) {
                            return {
                                choices: [
                                    {
                                        message: {
                                            content: null,
                                            tool_calls: [
                                                {
                                                    id: "call_crawl",
                                                    type: "function",
                                                    function: {
                                                        name: "query_cafes",
                                                        arguments: JSON.stringify({
                                                            city,
                                                            limit: 5,
                                                        }),
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                ],
                            }
                        }
                        return {
                            choices: [
                                {
                                    message: {
                                        content: "Here is a crawl through your cafes.",
                                    },
                                },
                            ],
                        }
                    })
                    try {
                        const app = buildApp()
                        const started = await request(app, "POST", "/v1/ai/chat/messages", {
                            user,
                            body: {
                                message: `Plan a cafe crawl in ${city} on Saturday at 9am`,
                            },
                        })
                        const stream = await request(app, "GET", started.json.stream, {
                            user,
                        })
                        const frames = parseSse(stream.text)

                        for (const type of [
                            "tool",
                            "cafes",
                            "crawlDraft",
                            "remaining",
                            "complete",
                        ]) {
                            expect(
                                frames.some((frame) => frame.data?.type === type),
                                `missing ${type} event`,
                            ).toBe(true)
                        }
                        const crawlFrame = frames.find(
                            (frame) => frame.data?.type === "crawlDraft",
                        )
                        expect(crawlFrame?.data?.crawlDraft?.items?.[0]?.slug).toBe(
                            seed.slug,
                        )

                        // Simulate an older client decoder that only knows the
                        // pre-ticket-16 event types and ignores everything else.
                        let rendered: string | null = null
                        let decoderError: string | null = null
                        for (const frame of frames) {
                            const type = frame.data?.type
                            if (type === "progress" || type === "delta") continue
                            if (type === "complete") {
                                rendered = String(frame.data.message)
                            } else if (type === "error") {
                                decoderError = String(frame.data.error)
                            } else if (type === "done") {
                                break
                            }
                            // Unknown additive types (tool, cafes, crawlDraft, remaining)
                            // are deliberately ignored.
                        }
                        expect(decoderError).toBeNull()
                        expect(rendered).toBe("Here is a crawl through your cafes.")
                    } finally {
                        upstream.restore()
                    }
                },
            )
        },
    )

    test(
        "with the feature flag off the generator behaves exactly as the pre-tool-loop path",
        async () => {
            const upstream = scriptedUpstream(() => ({
                choices: [{ message: { content: "Legacy answer" } }],
            }))
            try {
                await withAiEnv(
                    {
                        OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                        OPENAI_COMPATIBLE_API_KEY: "test-key",
                        OPENAI_COMPATIBLE_MODEL: "gpt-4o-mini",
                        AI_TOOL_LOOP_ENABLED: "false",
                    },
                    async () => {
                        const { defaultChatGenerator } = await import("../generation")
                        const events: Array<{ type: string; data: any }> = []
                        const result = await defaultChatGenerator(
                            {
                                message: "Where is good coffee?",
                                messageId: randomUUID(),
                                conversationId: randomUUID(),
                                sessionId: "test-session",
                                subjectKey: "user:test",
                                history: [],
                            },
                            (type, data) => {
                                events.push({ type, data })
                            },
                        )
                        expect(upstream.calls).toHaveLength(1)
                        expect(upstream.calls[0].body.tools).toBeUndefined()
                        expect(upstream.calls[0].body.tool_choice).toBeUndefined()
                        expect(upstream.calls[0].body.stream).toBe(true)
                        expect(result.content).toBe("Legacy answer")
                        expect(result.toolCalls).toBeUndefined()
                        const types = events.map((event) => event.type)
                        expect(types).toContain("delta")
                        expect(types).not.toContain("tool")
                        expect(types).not.toContain("cafes")
                        expect(types).not.toContain("crawlDraft")
                    },
                )
            } finally {
                upstream.restore()
            }
        },
    )

    test(
        "with the feature flag off the SSE chat route emits only legacy events and replays history unchanged",
        async () => {
            const user = await createUser("flag-off-route")
            const upstream = scriptedUpstream((call) => ({
                choices: [
                    {
                        message: {
                            content:
                                call === 1
                                    ? "Legacy answer"
                                    : "Second legacy answer",
                        },
                    },
                ],
            }))
            try {
                await withAiEnv(
                    {
                        OPENAI_COMPATIBLE_BASE_URL: "https://ai.test/v1",
                        OPENAI_COMPATIBLE_API_KEY: "test-key",
                        OPENAI_COMPATIBLE_MODEL: "gpt-4o-mini",
                        AI_TOOL_LOOP_ENABLED: "false",
                    },
                    async () => {
                        const app = buildApp()
                        const started = await request(
                            app,
                            "POST",
                            "/v1/ai/chat/messages",
                            { user, body: { message: "Where is good coffee?" } },
                        )
                        expect(started.response.status).toBe(202)
                        const stream = await request(
                            app,
                            "GET",
                            started.json.stream,
                            { user },
                        )
                        expect(stream.response.status).toBe(200)
                        const frames = parseSse(stream.text)
                        const types = frames
                            .map((frame) => frame.data?.type)
                            .filter((type): type is string => typeof type === "string")
                        for (const type of [
                            "progress",
                            "delta",
                            "complete",
                            "done",
                        ]) {
                            expect(types).toContain(type)
                        }
                        for (const type of [
                            "tool",
                            "cafes",
                            "crawlDraft",
                            "remaining",
                        ]) {
                            expect(types).not.toContain(type)
                        }

                        expect(upstream.calls).toHaveLength(1)
                        expect(upstream.calls[0].body.stream).toBe(true)
                        expect(upstream.calls[0].body.tools).toBeUndefined()
                        expect(upstream.calls[0].body.tool_choice).toBeUndefined()
                        const firstMessages = upstream.calls[0].body
                            .messages as Array<{ role: string; content: string }>
                        expect(firstMessages.map((message) => message.role)).toEqual([
                            "system",
                            "user",
                        ])
                        expect(firstMessages[1]?.content).toBe(
                            "Where is good coffee?",
                        )

                        const messages = await request(
                            app,
                            "GET",
                            `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                            { user },
                        )
                        const assistant = messages.json.messages.find(
                            (message: any) => message.role === "assistant",
                        )
                        expect(assistant.status).toBe("completed")
                        expect(assistant.content).toBe("Legacy answer")
                        expect(assistant.tool_calls).toBeNull()

                        const second = await request(
                            app,
                            "POST",
                            "/v1/ai/chat/messages",
                            {
                                user,
                                body: {
                                    message: "And tea?",
                                    conversation_id: started.json.conversation_id,
                                },
                            },
                        )
                        expect(second.response.status).toBe(202)
                        const secondStream = await request(
                            app,
                            "GET",
                            second.json.stream,
                            { user },
                        )
                        parseSse(secondStream.text)
                        expect(upstream.calls).toHaveLength(2)
                        const secondMessages = upstream.calls[1].body
                            .messages as Array<{ role: string; content: string }>
                        expect(
                            secondMessages.map((message) => [
                                message.role,
                                message.content,
                            ]),
                        ).toEqual([
                            ["system", expect.any(String)],
                            ["user", "Where is good coffee?"],
                            ["assistant", "Legacy answer"],
                            ["user", "And tea?"],
                        ])
                    },
                )
            } finally {
                upstream.restore()
            }
        },
    )

    test(
        "chat error events redact provider secrets instead of leaking raw text",
        async () => {
            const user = await createUser("error-redaction")
            const app = buildApp({
                ai: {
                    chatGenerator: async () => {
                        throw new Error(
                            "upstream failed with sk-secret-abc123 and Bearer token.super.secret",
                        )
                    },
                },
            })
            const started = await request(app, "POST", "/v1/ai/chat/messages", {
                user,
                body: { message: "trigger an error" },
            })
            expect(started.response.status).toBe(202)
            const stream = await request(app, "GET", started.json.stream, { user })
            expect(stream.response.status).toBe(200)
            const frames = parseSse(stream.text)
            const errorFrame = frames.find(
                (frame) => frame.data?.type === "error",
            )
            expect(errorFrame).toBeDefined()
            const errorText = String(errorFrame?.data?.error ?? "")
            expect(errorText).toContain("[REDACTED]")
            expect(errorText).not.toContain("sk-secret-abc123")
            expect(errorText).not.toContain("token.super.secret")

            const messages = await request(
                app,
                "GET",
                `/v1/ai/chat/messages?conversation_id=${started.json.conversation_id}`,
                { user },
            )
            const assistant = messages.json.messages.find(
                (message: any) => message.role === "assistant",
            )
            expect(assistant.status).toBe("failed")
            expect(String(assistant.error)).toContain("[REDACTED]")
            expect(String(assistant.error)).not.toContain("sk-secret-abc123")
        },
    )
})

describeDb("Conversation deletion", () => {
    test("an owner's delete removes the conversation and its messages; a second delete returns the already-deleted result, not an error", async () => {
        const user = await createUser("delete")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["answer"] }).generator },
        })
        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "delete me" },
        })
        expect(started.response.status).toBe(202)
        const { message_id: messageId, conversation_id: conversationId } = started.json
        await pollMessages(app, conversationId, user)

        const counts = async () =>
            withClient(async (client) => {
                const conv = await client.query(
                    "SELECT count(*)::int AS n FROM chat_conversations WHERE id = $1",
                    [conversationId],
                )
                const msgs = await client.query(
                    "SELECT count(*)::int AS n FROM chat_messages WHERE conversation_id = $1",
                    [conversationId],
                )
                const events = await client.query(
                    "SELECT count(*)::int AS n FROM chat_message_events WHERE message_id = $1",
                    [messageId],
                )
                return {
                    conv: conv.rows[0].n,
                    msgs: msgs.rows[0].n,
                    events: events.rows[0].n,
                }
            })

        const before = await counts()
        expect(before.conv).toBe(1)
        expect(before.msgs).toBeGreaterThanOrEqual(2)
        expect(before.events).toBeGreaterThan(0)

        const deleted = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { user },
        )
        expect(deleted.response.status).toBe(200)
        expect(deleted.json.success).toBe(true)
        expect(deleted.json.id).toBe(conversationId)
        expect(deleted.json.deleted).toBe(true)
        expect(deleted.json.already_deleted).toBe(false)
        expect(await counts()).toEqual({ conv: 0, msgs: 0, events: 0 })

        const replayed = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { user },
        )
        expect(replayed.response.status).toBe(200)
        expect(replayed.json.success).toBe(true)
        expect(replayed.json.id).toBe(conversationId)
        expect(replayed.json.deleted).toBe(false)
        expect(replayed.json.already_deleted).toBe(true)

        const neverExisted = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${randomUUID()}`,
            { user },
        )
        expect(neverExisted.response.status).toBe(200)
        expect(neverExisted.json.success).toBe(true)
        expect(neverExisted.json.already_deleted).toBe(true)
    })

    test("a non-owner (wrong session, non-owning device) is refused — the conversation is untouched", async () => {
        const owner = await createUser("owner")
        const intruder = await createUser("intruder")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["ok"] }).generator },
        })
        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user: owner,
            body: { message: "private" },
        })
        const conversationId = started.json.conversation_id
        await pollMessages(app, conversationId, owner)

        const wrongUser = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { user: intruder },
        )
        expect(wrongUser.response.status).toBe(404)
        expect(wrongUser.json.error.code).toBe("not_found")

        const wrongDevice = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { device: `device-${randomUUID()}` },
        )
        expect(wrongDevice.response.status).toBe(404)
        expect(wrongDevice.json.error.code).toBe("not_found")

        const untouched = await withClient(async (client) => {
            const conv = await client.query(
                "SELECT count(*)::int AS n FROM chat_conversations WHERE id = $1",
                [conversationId],
            )
            const msgs = await client.query(
                "SELECT count(*)::int AS n FROM chat_messages WHERE conversation_id = $1",
                [conversationId],
            )
            return { conv: conv.rows[0].n, msgs: msgs.rows[0].n }
        })
        expect(untouched).toEqual({ conv: 1, msgs: 2 })

        const deviceId = `device-${randomUUID()}`
        createdDeviceIds.push(deviceId)
        const otherDeviceId = `device-${randomUUID()}`
        const deviceStarted = await request(app, "POST", "/v1/ai/chat/messages", {
            device: deviceId,
            body: { message: "device private" },
        })
        expect(deviceStarted.response.status).toBe(202)
        const deviceConversationId = deviceStarted.json.conversation_id
        const deviceStream = await request(app, "GET", deviceStarted.json.stream, {
            device: deviceId,
        })
        expect(deviceStream.response.status).toBe(200)

        const deviceWrong = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${deviceConversationId}`,
            { device: otherDeviceId },
        )
        expect(deviceWrong.response.status).toBe(404)
        expect(deviceWrong.json.error.code).toBe("not_found")

        const sessionWrong = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${deviceConversationId}`,
            { user: owner },
        )
        expect(sessionWrong.response.status).toBe(404)
        expect(sessionWrong.json.error.code).toBe("not_found")

        const deviceOwned = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${deviceConversationId}`,
            { device: deviceId },
        )
        expect(deviceOwned.response.status).toBe(200)
        expect(deviceOwned.json.deleted).toBe(true)
    })

    test("an in-flight generation for a deleted conversation emits nothing further to its stream, and no row recreates the conversation after the delete", async () => {
        const user = await createUser("inflight")
        const controlled = controlledGenerator({ chunks: ["Hello ", "world"], holdAfterFirst: true })
        const app = buildApp({ ai: { chatGenerator: controlled.generator, keepAliveMs: 20 } })
        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "slow" },
        })
        const { message_id: messageId, conversation_id: conversationId, stream: streamPath } =
            started.json

        const streamResponse = await app.handle(
            new Request(`http://localhost${streamPath}`, {
                headers: { "x-test-user": user },
            }),
        )
        const reader = (streamResponse.body as ReadableStream<Uint8Array>).getReader()
        const seen = await readStreamUntil(reader, (buffer) =>
            parseSse(buffer).some((frame) => frame.data?.delta === "Hello "),
        )
        expect(seen).toContain("Hello")

        const deleted = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { user },
        )
        expect(deleted.response.status).toBe(200)
        expect(deleted.json.deleted).toBe(true)

        controlled.release()
        const tail = await readRemaining(reader, 3000)
        expect(tail).not.toContain("world")
        expect(tail).not.toContain("\"complete\"")
        expect(tail).not.toContain("\"done\"")
        reader.releaseLock()

        await Bun.sleep(200)
        const rows = await withClient(async (client) => {
            const conv = await client.query(
                "SELECT count(*)::int AS n FROM chat_conversations WHERE id = $1",
                [conversationId],
            )
            const msgs = await client.query(
                "SELECT count(*)::int AS n FROM chat_messages WHERE conversation_id = $1",
                [conversationId],
            )
            const events = await client.query(
                "SELECT count(*)::int AS n FROM chat_message_events WHERE message_id = $1",
                [messageId],
            )
            return {
                conv: conv.rows[0].n,
                msgs: msgs.rows[0].n,
                events: events.rows[0].n,
            }
        })
        expect(rows).toEqual({ conv: 0, msgs: 0, events: 0 })
        const usage = await request(app, "GET", "/v1/ai/chat/usage", { user })
        expect(usage.json.used).toBe(0)
    })

    test("the conversations list and message reads no longer include the deleted conversation", async () => {
        const user = await createUser("gone")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["ok"] }).generator },
        })
        const started = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "gone" },
        })
        const { conversation_id: conversationId, message_id: messageId } = started.json
        await pollMessages(app, conversationId, user)

        const deleted = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${conversationId}`,
            { user },
        )
        expect(deleted.response.status).toBe(200)

        const list = await request(app, "GET", "/v1/ai/chat/conversations", { user })
        expect(list.response.status).toBe(200)
        expect(
            list.json.conversations.some((item: any) => item.id === conversationId),
        ).toBe(false)

        const messages = await request(
            app,
            "GET",
            `/v1/ai/chat/messages?conversation_id=${conversationId}`,
            { user },
        )
        expect(messages.response.status).toBe(404)
        expect(messages.json.error.code).toBe("not_found")

        const stream = await request(app, "GET", `/v1/ai/chat/stream/${messageId}`, { user })
        expect(stream.response.status).toBe(404)
    })

    test("deletion is per-conversation only — other conversations, including the same owner's others, are untouched", async () => {
        const user = await createUser("solo")
        const other = await createUser("other-owner")
        const app = buildApp({
            ai: { chatGenerator: controlledGenerator({ chunks: ["ok"] }).generator },
        })
        const first = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "first" },
        })
        const second = await request(app, "POST", "/v1/ai/chat/messages", {
            user,
            body: { message: "second" },
        })
        const foreign = await request(app, "POST", "/v1/ai/chat/messages", {
            user: other,
            body: { message: "foreign" },
        })
        await pollMessages(app, first.json.conversation_id, user)
        await pollMessages(app, second.json.conversation_id, user)
        await pollMessages(app, foreign.json.conversation_id, other)

        const deleted = await request(
            app,
            "DELETE",
            `/v1/ai/chat/conversations/${first.json.conversation_id}`,
            { user },
        )
        expect(deleted.response.status).toBe(200)
        expect(deleted.json.deleted).toBe(true)

        const list = await request(app, "GET", "/v1/ai/chat/conversations", { user })
        const ids = list.json.conversations.map((item: any) => item.id)
        expect(ids).toContain(second.json.conversation_id)
        expect(ids).not.toContain(first.json.conversation_id)

        const secondMessages = await request(
            app,
            "GET",
            `/v1/ai/chat/messages?conversation_id=${second.json.conversation_id}`,
            { user },
        )
        expect(secondMessages.response.status).toBe(200)
        expect(secondMessages.json.messages.length).toBe(2)
        expect(secondMessages.json.messages[0].content).toBe("second")

        const foreignMessages = await request(
            app,
            "GET",
            `/v1/ai/chat/messages?conversation_id=${foreign.json.conversation_id}`,
            { user: other },
        )
        expect(foreignMessages.response.status).toBe(200)
        expect(foreignMessages.json.messages.length).toBe(2)
    })
})

describe("Conversation deletion OpenAPI contract", () => {
    test("the OpenAPI document gains the DELETE route with its owner-scoping documented", async () => {
        const { buildOpenApiDocument } = await import("../../openapi")
        const { createApp } = await import("../../app")
        const document = buildOpenApiDocument(createApp()) as any
        const operation = document.paths["/v1/ai/chat/conversations/{id}"]?.delete
        expect(operation).toBeDefined()
        expect(operation["x-auth-requirement"]).toBe("session_or_device")
        expect(String(operation.description ?? "")).toMatch(/owner/i)
        expect(String(operation.description ?? "")).toMatch(/idempotent|already/i)
        const params = (operation.parameters ?? []).map((param: any) => param.name)
        expect(params).toContain("id")
        const schema =
            operation.responses["200"]?.content?.["application/json"]?.schema
        expect(schema?.properties).toHaveProperty("success")
        expect(schema?.properties).toHaveProperty("deleted")
        expect(schema?.properties).toHaveProperty("already_deleted")
    })
})
