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
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT id FROM cafes LIMIT 0")
        await client.query("SELECT id FROM cafe_visits LIMIT 0")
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

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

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
    const username = `t36_${id.replace(/-/g, "").slice(-14)}`
    const name = options.name ?? `Ticket 36 ${id.slice(0, 8)}`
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
    const slug = `t36-cafe-${suffix}`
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

async function seedVisit(
    userId: string,
    cafeId: string,
    visitedAt: string,
): Promise<string> {
    const db = await dbClient()
    const id = randomUUID()
    await db.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
         VALUES ($1, $2, $3, $4)`,
        [id, userId, cafeId, visitedAt],
    )
    return id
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
        user?: TestUser,
        body?: unknown,
    ) {
        const headers: Record<string, string> = {}
        if (user) Object.assign(headers, authHeaders(user))
        if (body !== undefined) headers["content-type"] = "application/json"
        return app.handle(
            new Request(`http://localhost${path}`, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
            }),
        )
    }
    return { app, request }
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

describe("me saved lists", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "toggling a cafe in the wishlist, favourites or visited list twice returns it to its original state",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const cafeA = await createCafe({ name: "Alpha Cafe" })
            const cafeB = await createCafe({ name: "Beta Cafe" })
            const { request } = makeApp()

            for (const path of ["/v1/me/wishlist", "/v1/me/favourites", "/v1/me/visited"]) {
                const anonymous = await request("GET", path)
                expect(anonymous.status).toBe(401)
                expect(((await anonymous.json()) as ErrorEnvelope).error.code).toBe("unauthenticated")

                const anonymousToggle = await request("POST", `${path}/${cafeA.id}`)
                expect(anonymousToggle.status).toBe(401)

                const initial = await request("GET", path, alice)
                expect(initial.status).toBe(200)
                const initialBody = (await initial.json()) as {
                    data: unknown[]
                    page: { has_more: boolean; next_cursor: string | null; limit: number }
                }
                expect(initialBody.data).toEqual([])
                expect(initialBody.page.has_more).toBe(false)
            }

            const lists = [
                {
                    path: "/v1/me/wishlist",
                    cafe: cafeA,
                    on: { added: true },
                    off: { added: false },
                },
                {
                    path: "/v1/me/favourites",
                    cafe: cafeB,
                    on: { favorited: true },
                    off: { favorited: false },
                },
                {
                    path: "/v1/me/visited",
                    cafe: cafeA,
                    on: { visited: true },
                    off: { visited: false },
                },
            ]

            for (const entry of lists) {
                const first = await request(
                    "POST",
                    `${entry.path}/${entry.cafe.id}`,
                    alice,
                )
                expect(first.status).toBe(200)
                expect(await first.json()).toEqual(entry.on)

                const listed = await request("GET", entry.path, alice)
                expect(listed.status).toBe(200)
                const listedBody = (await listed.json()) as {
                    data: Array<{ id: string; name: string; slug: string }>
                }
                expect(listedBody.data.map((cafe) => cafe.id)).toEqual([entry.cafe.id])
                expect(listedBody.data[0]?.name).toBe(entry.cafe.name)
                expect(listedBody.data[0]?.slug).toBe(entry.cafe.slug)

                // Another person's list is untouched.
                const bobs = await request("GET", entry.path, bob)
                expect(((await bobs.json()) as { data: unknown[] }).data).toEqual([])

                const second = await request(
                    "POST",
                    `${entry.path}/${entry.cafe.id}`,
                    alice,
                )
                expect(second.status).toBe(200)
                expect(await second.json()).toEqual(entry.off)

                const after = await request("GET", entry.path, alice)
                const afterBody = (await after.json()) as { data: unknown[] }
                expect(afterBody.data).toEqual([])
            }

            const [passportRow] = (
                await (await dbClient()).query<{
                    passport: {
                        wishlist_ids?: string[]
                        favorite_ids?: string[]
                        visited_ids?: string[]
                    } | null
                }>("SELECT passport FROM \"user\" WHERE id = $1", [alice.id])
            ).rows
            expect(passportRow?.passport?.wishlist_ids ?? []).toEqual([])
            expect(passportRow?.passport?.favorite_ids ?? []).toEqual([])
            expect(passportRow?.passport?.visited_ids ?? []).toEqual([])

            const missingCafe = await request(
                "POST",
                `/v1/me/wishlist/${randomUUID()}`,
                alice,
            )
            expect(missingCafe.status).toBe(404)
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a person reads their own saved lists and never another person's",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const cafe = await createCafe()
            const db = await dbClient()
            await db.query(
                `UPDATE "user"
                    SET passport = $2
                  WHERE id = $1`,
                [
                    bob.id,
                    JSON.stringify({
                        visited_ids: [cafe.id],
                        visits: [{ cafe_id: cafe.id, visited_at: "2026-01-01T00:00:00Z" }],
                        wishlist_ids: [cafe.id],
                        favorite_ids: [cafe.id],
                    }),
                ],
            )

            const { request } = makeApp()
            for (const path of ["/v1/me/wishlist", "/v1/me/favourites", "/v1/me/visited"]) {
                const aliceList = await request(
                    "GET",
                    `${path}?user_id=${bob.id}&userId=${bob.id}`,
                    alice,
                )
                expect(aliceList.status).toBe(200)
                expect(((await aliceList.json()) as { data: unknown[] }).data).toEqual([])

                const bobList = await request("GET", path, bob)
                expect(bobList.status).toBe(200)
                const bobBody = (await bobList.json()) as {
                    data: Array<{ id: string }>
                }
                expect(bobBody.data.map((entry) => entry.id)).toEqual([cafe.id])
            }
        },
        20_000,
    )
    test.skipIf(liveDatabaseUrl === null)(
        "pages a saved list with a stable cursor over saved order",
        async () => {
            const alice = await createUser()
            const firstCafe = await createCafe({ name: "First Saved" })
            const secondCafe = await createCafe({ name: "Second Saved" })
            const { request } = makeApp()

            await request("POST", `/v1/me/wishlist/${firstCafe.id}`, alice)
            await request("POST", `/v1/me/wishlist/${secondCafe.id}`, alice)

            const pageOne = await request("GET", "/v1/me/wishlist?limit=1", alice)
            expect(pageOne.status).toBe(200)
            const firstBody = (await pageOne.json()) as {
                data: Array<{ id: string }>
                page: { next_cursor: string | null; has_more: boolean; limit: number }
            }
            expect(firstBody.data.map((cafe) => cafe.id)).toEqual([firstCafe.id])
            expect(firstBody.page.has_more).toBe(true)
            expect(typeof firstBody.page.next_cursor).toBe("string")

            const pageTwo = await request(
                "GET",
                `/v1/me/wishlist?limit=1&cursor=${firstBody.page.next_cursor}`,
                alice,
            )
            expect(pageTwo.status).toBe(200)
            const secondBody = (await pageTwo.json()) as {
                data: Array<{ id: string }>
                page: { next_cursor: string | null; has_more: boolean }
            }
            expect(secondBody.data.map((cafe) => cafe.id)).toEqual([secondCafe.id])
            expect(secondBody.page.has_more).toBe(false)
            expect(secondBody.page.next_cursor).toBeNull()

            const badSort = await request("GET", "/v1/me/wishlist?sort=name", alice)
            expect(badSort.status).toBe(422)
        },
        20_000,
    )

})

describe("me visit history and count", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a person reads their own visit history and visit count, and never another person's",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const cafeA = await createCafe({ name: "Alice Cafe" })
            const cafeB = await createCafe({ name: "Bob Cafe" })
            await seedVisit(alice.id, cafeA.id, "2026-02-01T02:00:00Z")
            await seedVisit(bob.id, cafeB.id, "2026-02-02T02:00:00Z")

            const { request } = makeApp()

            const anonymousHistory = await request("GET", "/v1/me/visits")
            expect(anonymousHistory.status).toBe(401)
            const anonymousCount = await request("GET", "/v1/me/visits/count")
            expect(anonymousCount.status).toBe(401)

            const history = await request(
                "GET",
                `/v1/me/visits?user_id=${bob.id}&userId=${bob.id}`,
                alice,
            )
            expect(history.status).toBe(200)
            const historyBody = (await history.json()) as {
                data: Array<{
                    cafeId: string
                    cafeName: string
                    cafeSlug: string
                    visitCount: number
                    lastVisit: string
                }>
                page: { has_more: boolean; next_cursor: string | null; limit: number }
            }
            expect(historyBody.data.map((entry) => entry.cafeId)).toEqual([cafeA.id])
            expect(historyBody.data[0]?.cafeName).toBe(cafeA.name)
            expect(historyBody.data[0]?.cafeSlug).toBe(cafeA.slug)
            expect(historyBody.data[0]?.visitCount).toBe(1)
            expect(new Date(historyBody.data[0]!.lastVisit).toISOString()).toBe(
                "2026-02-01T02:00:00.000Z",
            )
            expect(historyBody.data.some((entry) => entry.cafeId === cafeB.id)).toBe(false)

            const count = await request(
                "GET",
                `/v1/me/visits/count?user_id=${bob.id}&userId=${bob.id}`,
                alice,
            )
            expect(count.status).toBe(200)
            expect(await count.json()).toEqual({
                visit_count: 1,
                cafes_visited: 1,
            })

            const bobHistory = await request("GET", "/v1/me/visits", bob)
            expect(bobHistory.status).toBe(200)
            const bobHistoryBody = (await bobHistory.json()) as {
                data: Array<{ cafeId: string }>
            }
            expect(bobHistoryBody.data.map((entry) => entry.cafeId)).toEqual([cafeB.id])
            const bobCount = await request("GET", "/v1/me/visits/count", bob)
            expect(await bobCount.json()).toEqual({
                visit_count: 1,
                cafes_visited: 1,
            })
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the visit count counts Manila days, not taps, and cafes visited is a distinct measure",
        async () => {
            const alice = await createUser()
            const bob = await createUser()
            const cafeA = await createCafe({ name: "Day Cafe A" })
            const cafeB = await createCafe({ name: "Day Cafe B" })

            // Alice: two cafes on one Manila day and one of them the next day.
            // Three taps, two Manila days, two distinct cafes.
            await seedVisit(alice.id, cafeA.id, "2026-03-01T01:00:00Z")
            await seedVisit(alice.id, cafeB.id, "2026-03-01T05:00:00Z")
            await seedVisit(alice.id, cafeA.id, "2026-03-02T01:00:00Z")

            // Bob: the same cafe on two Manila days. Two taps, two days, one cafe.
            await seedVisit(bob.id, cafeA.id, "2026-03-01T01:00:00Z")
            await seedVisit(bob.id, cafeA.id, "2026-03-03T01:00:00Z")

            const { request } = makeApp()

            const aliceCount = await request("GET", "/v1/me/visits/count", alice)
            expect(aliceCount.status).toBe(200)
            expect(await aliceCount.json()).toEqual({
                visit_count: 2,
                cafes_visited: 2,
            })

            const bobCount = await request("GET", "/v1/me/visits/count", bob)
            expect(bobCount.status).toBe(200)
            expect(await bobCount.json()).toEqual({
                visit_count: 2,
                cafes_visited: 1,
            })
        },
        20_000,
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the day boundary is anchored to Philippine time, not the server's timezone",
        async () => {
            const alice = await createUser()
            const cafeA = await createCafe()
            const cafeB = await createCafe()

            // 23:30 and 00:30 Manila on consecutive days, both on the same UTC date.
            await seedVisit(alice.id, cafeA.id, "2026-04-01T15:30:00Z")
            await seedVisit(alice.id, cafeB.id, "2026-04-01T16:30:00Z")

            const { request } = makeApp()
            const count = await request("GET", "/v1/me/visits/count", alice)
            expect(count.status).toBe(200)
            expect(await count.json()).toEqual({
                visit_count: 2,
                cafes_visited: 2,
            })
        },
        20_000,
    )
})

describe("me saved lists and visits OpenAPI contract", () => {
    test("the saved list and visit routes are documented as session routes with response schemas", () => {
        const document = buildOpenApiDocument(createApp())
        const paths: Array<[string, string]> = [
            ["/v1/me/wishlist", "get"],
            ["/v1/me/wishlist/{cafeId}", "post"],
            ["/v1/me/favourites", "get"],
            ["/v1/me/favourites/{cafeId}", "post"],
            ["/v1/me/visited", "get"],
            ["/v1/me/visited/{cafeId}", "post"],
            ["/v1/me/visits", "get"],
            ["/v1/me/visits/count", "get"],
        ]
        for (const [pathKey, method] of paths) {
            const operation = document.paths[pathKey]?.[method] as
                | Record<string, unknown>
                | undefined
            expect(operation, `${method} ${pathKey}`).toBeDefined()
            expect(operation?.["x-auth-requirement"], pathKey).toBe("session")
            const responses = operation?.responses as Record<string, unknown>
            expect(responses?.["200"], pathKey).toBeDefined()
            expect(responses?.["401"], pathKey).toBeDefined()
        }
    })
})
