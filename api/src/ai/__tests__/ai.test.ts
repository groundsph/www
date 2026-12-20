import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"
import type { MediaObjectStorage } from "../../media"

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
