import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "./support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT id FROM cafes LIMIT 0")
        await client.query("SELECT passport FROM \"user\" LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../app")
const { buildOpenApiDocument } = await import("../openapi")

const TRUSTED_ORIGIN = "https://grounds.ph"

interface TestUser {
    id: string
    username: string
    name: string
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(options: { name?: string } = {}): Promise<TestUser> {
    const id = randomUUID()
    const username = `t47_${id.replace(/-/g, "").slice(-14)}`
    const name = options.name ?? `Ticket 47 ${id.slice(0, 8)}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, name, `${username}@example.com`, username],
    )
    createdUserIds.push(id)
    return { id, username, name }
}

async function createCafe(options: { name?: string } = {}): Promise<{ id: string; name: string; slug: string }> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-12)
    const name = options.name ?? `Cafe ${suffix}`
    const slug = `t47-cafe-${suffix}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, '1 Test Street', 'Manila', 'Metro Manila', 'NCR',
                 'budget', false, true, true)`,
        [id, name, slug],
    )
    createdCafeIds.push(id)
    return { id, name, slug }
}

function makeApp() {
    const tokens = new Map<string, string>()
    const security = {
        tokens,
        resolveSession: async (request: Request) => {
            const cookie = request.headers.get("cookie") ?? ""
            const match = cookie.match(/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/)
            if (!match) return null
            const userId = tokens.get(match[1]!)
            if (!userId) return null
            return {
                id: `session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.com`,
                    name: userId,
                    image: null,
                },
            }
        },
    }
    const app = createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        identity: { resolveSession: security.resolveSession },
    })
    function authHeaders(user: TestUser, extra: Record<string, string> = {}) {
        const token = `t-${user.id}`
        tokens.set(token, user.id)
        return {
            cookie: `better-auth.session_token=${token}`,
            origin: TRUSTED_ORIGIN,
            ...extra,
        }
    }
    async function request(
        method: string,
        path: string,
        options: {
            user?: TestUser
            body?: unknown
            headers?: Record<string, string>
        } = {},
    ) {
        const headers: Record<string, string> = { ...options.headers }
        if (options.user) Object.assign(headers, authHeaders(options.user, options.headers))
        if (options.body !== undefined) headers["content-type"] = "application/json"
        return app.handle(
            new Request(`http://localhost${path}`, {
                method,
                headers,
                body: options.body === undefined ? undefined : JSON.stringify(options.body),
            }),
        )
    }
    return { app, request }
}

async function idempotencyRowCount(userId: string, key: string): Promise<number> {
    const db = await dbClient()
    const result = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count
           FROM favorite_idempotency_keys
          WHERE user_id = $1 AND idempotency_key = $2`,
        [userId, key],
    )
    return result.rows[0]?.count ?? 0
}

async function favoriteIdsFor(userId: string): Promise<string[]> {
    const db = await dbClient()
    const result = await db.query<{ passport: { favorite_ids?: string[] } | null }>(
        "SELECT passport FROM \"user\" WHERE id = $1",
        [userId],
    )
    return result.rows[0]?.passport?.favorite_ids ?? []
}

beforeEach(() => {
    createdUserIds.length = 0
    createdCafeIds.length = 0
})

afterEach(async () => {
    if (!client) return
    if (createdUserIds.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [createdUserIds])
    }
    if (createdCafeIds.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [createdCafeIds])
    }
})

describe("me favourites idempotent set endpoint", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "PUT with favorited true on a non-favourite cafe adds it exactly once and returns favorited true",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const cafe = await createCafe({ name: "Set Favourite Cafe" })
            const { request } = makeApp()

            const response = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": randomUUID() },
            })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ favorited: true })

            const favorites = await favoriteIdsFor(alice.id)
            expect(favorites.filter((id) => id === cafe.id).length).toBe(1)
            expect(await favoriteIdsFor(bob.id)).toEqual([])

            const listed = await request("GET", "/v1/me/favourites", { user: alice })
            expect(listed.status).toBe(200)
            const body = (await listed.json()) as { data: Array<{ id: string }> }
            expect(body.data.map((entry) => entry.id)).toEqual([cafe.id])
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "PUT without a usable Idempotency-Key is rejected with the validation_failed shape and changes nothing",
        async () => {
            const alice = await createUser()
            const cafe = await createCafe({ name: "Missing Key Cafe" })
            const { request } = makeApp()

            const missing = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
            })
            expect(missing.status).toBe(422)
            expect(
                ((await missing.json()) as { error: { code: string } }).error.code,
            ).toBe("validation_failed")

            const blank = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": "   " },
            })
            expect(blank.status).toBe(422)
            expect(
                ((await blank.json()) as { error: { code: string } }).error.code,
            ).toBe("validation_failed")

            expect(await favoriteIdsFor(alice.id)).toEqual([])
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "replaying the same Idempotency-Key after a lost response returns the same state with no second membership change",
        async () => {
            const alice = await createUser()
            const cafe = await createCafe({ name: "Replay Favourite Cafe" })
            const key = randomUUID()
            const { request } = makeApp()

            const first = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": key },
            })
            expect(first.status).toBe(200)
            expect(await first.json()).toEqual({ favorited: true })
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])

            // The client never saw the first response and retries the same write.
            const replay = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": key },
            })
            expect(replay.status).toBe(200)
            expect(await replay.json()).toEqual({ favorited: true })
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])
            expect(await idempotencyRowCount(alice.id, key)).toBe(1)
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "PUT with favorited false removes the cafe and replaying that key keeps it removed",
        async () => {
            const alice = await createUser()
            const cafe = await createCafe({ name: "Remove Favourite Cafe" })
            const removeKey = randomUUID()
            const { request } = makeApp()

            const add = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": randomUUID() },
            })
            expect(add.status).toBe(200)
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])

            const remove = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: false },
                headers: { "idempotency-key": removeKey },
            })
            expect(remove.status).toBe(200)
            expect(await remove.json()).toEqual({ favorited: false })
            expect(await favoriteIdsFor(alice.id)).toEqual([])

            const replay = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: false },
                headers: { "idempotency-key": removeKey },
            })
            expect(replay.status).toBe(200)
            expect(await replay.json()).toEqual({ favorited: false })
            expect(await favoriteIdsFor(alice.id)).toEqual([])
            expect(await idempotencyRowCount(alice.id, removeKey)).toBe(1)

            const listed = await request("GET", "/v1/me/favourites", { user: alice })
            expect(listed.status).toBe(200)
            expect(((await listed.json()) as { data: unknown[] }).data).toEqual([])
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "unauthenticated PUT calls are rejected with 401 and never fall back to device auth",
        async () => {
            const alice = await createUser()
            const cafe = await createCafe({ name: "Anonymous Set Cafe" })
            const { request } = makeApp()

            const anonymous = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                body: { favorited: true },
                headers: { "idempotency-key": randomUUID() },
            })
            expect(anonymous.status).toBe(401)
            expect(
                ((await anonymous.json()) as { error: { code: string } }).error.code,
            ).toBe("unauthenticated")

            const anonymousNoBody = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                headers: { "idempotency-key": randomUUID() },
            })
            expect(anonymousNoBody.status).toBe(401)
            expect(
                ((await anonymousNoBody.json()) as { error: { code: string } }).error.code,
            ).toBe("unauthenticated")

            const deviceOnly = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                body: { favorited: true },
                headers: {
                    "idempotency-key": randomUUID(),
                    "x-device-id": randomUUID(),
                },
            })
            expect(deviceOnly.status).toBe(401)
            expect(
                ((await deviceOnly.json()) as { error: { code: string } }).error.code,
            ).toBe("unauthenticated")

            expect(await favoriteIdsFor(alice.id)).toEqual([])
            expect(await favoriteIdsFor(cafe.id)).toEqual([])
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the legacy toggle endpoint still behaves exactly as before and shares the same membership",
        async () => {
            const alice = await createUser()
            const cafe = await createCafe({ name: "Legacy Toggle Cafe" })
            const { request } = makeApp()

            const legacyAdd = await request("POST", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
            })
            expect(legacyAdd.status).toBe(200)
            expect(await legacyAdd.json()).toEqual({ favorited: true })
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])

            const putRemove = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: false },
                headers: { "idempotency-key": randomUUID() },
            })
            expect(putRemove.status).toBe(200)
            expect(await putRemove.json()).toEqual({ favorited: false })
            expect(await favoriteIdsFor(alice.id)).toEqual([])

            const legacyReadd = await request("POST", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
            })
            expect(legacyReadd.status).toBe(200)
            expect(await legacyReadd.json()).toEqual({ favorited: true })
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])

            const putSame = await request("PUT", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
                body: { favorited: true },
                headers: { "idempotency-key": randomUUID() },
            })
            expect(putSame.status).toBe(200)
            expect(await putSame.json()).toEqual({ favorited: true })
            expect(await favoriteIdsFor(alice.id)).toEqual([cafe.id])

            const legacyRemove = await request("POST", `/v1/me/favourites/${cafe.id}`, {
                user: alice,
            })
            expect(legacyRemove.status).toBe(200)
            expect(await legacyRemove.json()).toEqual({ favorited: false })
            expect(await favoriteIdsFor(alice.id)).toEqual([])
        },
        20_000,
    )
})

describe("me favourites set OpenAPI contract", () => {
    test("the OpenAPI document gains the PUT route with the favorited body and Idempotency-Key header", () => {
        const document = buildOpenApiDocument(createApp()) as {
            paths: Record<
                string,
                Record<
                    string,
                    {
                        "x-auth-requirement"?: string
                        requestBody?: {
                            content?: Record<string, { schema?: Record<string, unknown> }>
                        }
                        parameters?: Array<{
                            name: string
                            in: string
                            required?: boolean
                            schema?: Record<string, unknown>
                        }>
                    }
                >
            >
        }
        const operation = document.paths["/v1/me/favourites/{cafeId}"]?.put
        expect(operation).toBeDefined()
        expect(operation?.["x-auth-requirement"]).toBe("session")

        const bodySchema = operation?.requestBody?.content?.["application/json"]
            ?.schema as
            | { properties?: Record<string, unknown>; required?: string[] }
            | undefined
        expect(bodySchema?.properties?.favorited).toEqual({ type: "boolean" })
        expect(bodySchema?.required).toContain("favorited")

        const header = (operation?.parameters ?? []).find(
            (parameter) => parameter.in === "header",
        )
        expect(header?.name).toBe("Idempotency-Key")
        expect(header?.required).toBe(true)
        expect(header?.schema?.type).toBe("string")
    })
})
