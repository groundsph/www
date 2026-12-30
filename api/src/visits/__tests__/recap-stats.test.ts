import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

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
        await client.query(
            `SELECT is_supporter, supporter_expires_at FROM "user" LIMIT 0`,
        )
        await client.query("SELECT 1 FROM cafe_visits LIMIT 0")
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")
const { buildOpenApiDocument } = await import("../../openapi")

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000

function manila(
    year: number,
    month: number,
    day: number,
    hour = 0,
    minute = 0,
): Date {
    return new Date(
        Date.UTC(year, month - 1, day, hour, minute) - MANILA_OFFSET_MS,
    )
}

interface TestUser {
    id: string
    username: string
    name: string
}

interface TestCafe {
    id: string
    name: string
    slug: string
    thumbnail: string | null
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

afterEach(async () => {
    if (!client) return
    const users = createdUserIds.splice(0)
    const cafes = createdCafeIds.splice(0)
    if (users.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [users])
    }
    if (cafes.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafes])
    }
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

async function createUser(
    label: string,
    options: {
        isSupporter?: boolean
        supporterExpiresAt?: Date | null
    } = {},
): Promise<TestUser> {
    const id = randomUUID()
    const username = `sb06_${label}_${id.replace(/-/g, "").slice(0, 10)}`
    const name = `SB06 ${label} ${id.slice(0, 6)}`
    const isSupporter = options.isSupporter ?? false
    const expiresAt = isSupporter ? (options.supporterExpiresAt ?? null) : null
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed,
             is_supporter, support_since, supporter_expires_at)
         VALUES ($1, $2, $3, $4, 'user', false, true, $5, $6, $7)`,
        [
            id,
            name,
            `${username}@example.test`,
            username,
            isSupporter,
            isSupporter ? new Date("2026-01-01T00:00:00.000Z") : null,
            expiresAt,
        ],
    )
    createdUserIds.push(id)
    return { id, username, name }
}

async function createCafe(options: {
    name?: string
    city?: string
    province?: string
    region?: string
    thumbnail?: string | null
} = {}): Promise<TestCafe> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-10)
    const name = options.name ?? `SB06 Cafe ${suffix}`
    const slug = `sb06-cafe-${suffix}`
    const thumbnail = options.thumbnail ?? null
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality,
             province, region, price_level, is_test, is_published, is_active)
         VALUES ($1, $2, $3, $4, '1 Test Street', $5, $6, $7, 'budget',
                 false, true, true)`,
        [
            id,
            name,
            slug,
            thumbnail,
            options.city ?? "Cebu City",
            options.province ?? "Cebu",
            options.region ?? "Central Visayas",
        ],
    )
    createdCafeIds.push(id)
    return { id, name, slug, thumbnail }
}

async function seedVisit(
    userId: string,
    cafeId: string,
    visitedAt: Date | string,
): Promise<void> {
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), userId, cafeId, visitedAt],
    )
}

function makeApp(now: () => Date = () => new Date()) {
    const app = createApp({
        allowedOrigins: ["https://grounds.ph"],
        visits: { now },
        resolveSession: async (request) => {
            const userId = request.headers.get("x-test-user")
            if (!userId) return null
            return {
                id: `test-session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.test`,
                    name: "Test User",
                    image: null,
                },
            }
        },
    })
    async function request(
        method: string,
        path: string,
        options: { user?: TestUser } = {},
    ) {
        const headers: Record<string, string> = {}
        if (options.user) headers["x-test-user"] = options.user.id
        return app.handle(
            new Request(`http://localhost${path}`, { method, headers }),
        )
    }
    return { app, request }
}

type ErrorEnvelope = {
    error: {
        code: string
        message: string
        details: Record<string, unknown>
    }
}

describe("monthly recap and visit stats", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a Visit at 23:59 Manila on the 31st and one at 00:01 on the 1st land in different months",
        async () => {
            const user = await createUser("boundary", { isSupporter: true })
            const cafe = await createCafe({ name: "Boundary Cafe" })
            await seedVisit(user.id, cafe.id, "2026-10-31T15:59:00.000Z")
            await seedVisit(user.id, cafe.id, "2026-10-31T16:01:00.000Z")

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const october = await request("GET", "/v1/me/recap/2026-10", {
                user,
            })
            expect(october.status).toBe(200)
            expect(await october.json()).toEqual({
                month: "2026-10",
                visits: 1,
                cafes: 1,
                cities: 1,
                new_cafes: 1,
                most_visited_cafe: {
                    id: cafe.id,
                    name: cafe.name,
                    slug: cafe.slug,
                    thumbnail: null,
                    visit_count: 1,
                },
                passport_cafes: [
                    {
                        id: cafe.id,
                        name: cafe.name,
                        slug: cafe.slug,
                        thumbnail: null,
                        visit_count: 1,
                    },
                ],
            })

            const november = await request("GET", "/v1/me/recap/2026-11", {
                user,
            })
            expect(november.status).toBe(200)
            expect(await november.json()).toMatchObject({
                month: "2026-11",
                visits: 1,
                cafes: 1,
                cities: 1,
                new_cafes: 0,
            })
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "finished months list newest first, omit the current month and empty months, and gain last month at 00:00 Manila on the 1st",
        async () => {
            const user = await createUser("months", { isSupporter: true })
            const cafe = await createCafe({ name: "Months Cafe" })
            await seedVisit(user.id, cafe.id, manila(2026, 8, 10, 12))
            await seedVisit(user.id, cafe.id, manila(2026, 9, 10, 12))
            await seedVisit(user.id, cafe.id, manila(2026, 12, 10, 12))

            let now = new Date("2026-12-31T15:59:59.000Z")
            const { request } = makeApp(() => now)

            const beforeJanuary = await request("GET", "/v1/me/recap", {
                user,
            })
            expect(beforeJanuary.status).toBe(200)
            const beforeBody = (await beforeJanuary.json()) as {
                months: Array<{
                    month: string
                    visits: number
                    cafes: number
                    cities: number
                }>
            }
            expect(beforeBody.months.map((entry) => entry.month)).toEqual([
                "2026-09",
                "2026-08",
            ])
            expect(beforeBody.months[0]).toMatchObject({
                visits: 1,
                cafes: 1,
                cities: 1,
            })

            const currentDetail = await request(
                "GET",
                "/v1/me/recap/2026-12",
                { user },
            )
            expect(currentDetail.status).toBe(404)
            const emptyDetail = await request(
                "GET",
                "/v1/me/recap/2026-10",
                { user },
            )
            expect(emptyDetail.status).toBe(404)
            const invalidMonth = await request(
                "GET",
                "/v1/me/recap/2026-13",
                { user },
            )
            expect(invalidMonth.status).toBe(422)

            now = new Date("2026-12-31T16:00:00.000Z")
            const onJanuaryFirst = await request("GET", "/v1/me/recap", {
                user,
            })
            expect(onJanuaryFirst.status).toBe(200)
            const afterBody = (await onJanuaryFirst.json()) as {
                months: Array<{ month: string }>
            }
            expect(afterBody.months.map((entry) => entry.month)).toEqual([
                "2026-12",
                "2026-09",
                "2026-08",
            ])
            const nowFinished = await request(
                "GET",
                "/v1/me/recap/2026-12",
                { user },
            )
            expect(nowFinished.status).toBe(200)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a recap month matches a hand-worked example, including a tied most visited cafe and up to four passport cafes",
        async () => {
            const user = await createUser("recap", { isSupporter: true })
            const cafeA = await createCafe({
                name: "Alpha Coffee",
                city: "Cebu City",
                province: "Cebu",
                thumbnail: "https://cdn.test/alpha.jpg",
            })
            const cafeB = await createCafe({
                name: "Beta Roasters",
                city: "Cebu City",
                province: "Cebu",
                thumbnail: "https://cdn.test/beta.jpg",
            })
            const cafeC = await createCafe({
                name: "Gamma Cafe",
                city: "Davao City",
                province: "Davao del Sur",
                thumbnail: null,
            })
            const cafeD = await createCafe({
                name: "Delta Brew",
                city: "Manila",
                province: "Metro Manila",
                thumbnail: "https://cdn.test/delta.jpg",
            })
            const cafeE = await createCafe({
                name: "Epsilon Sips",
                city: "Cebu City",
                province: "Cebu",
                thumbnail: "https://cdn.test/epsilon.jpg",
            })
            const cafeF = await createCafe({
                name: "Zeta Cups",
                city: "Baguio City",
                province: "Benguet",
                thumbnail: "https://cdn.test/zeta.jpg",
            })

            await seedVisit(user.id, cafeA.id, manila(2026, 10, 15, 9))
            await seedVisit(user.id, cafeE.id, manila(2026, 10, 16, 9))

            await seedVisit(user.id, cafeA.id, manila(2026, 11, 2, 10))
            await seedVisit(user.id, cafeA.id, manila(2026, 11, 10, 11))
            await seedVisit(user.id, cafeA.id, manila(2026, 11, 20, 12))

            await seedVisit(user.id, cafeB.id, manila(2026, 11, 3, 9))
            await seedVisit(user.id, cafeB.id, manila(2026, 11, 12, 13))
            await seedVisit(user.id, cafeB.id, manila(2026, 11, 25, 14))

            await seedVisit(user.id, cafeC.id, manila(2026, 11, 5, 15))
            await seedVisit(user.id, cafeC.id, manila(2026, 11, 6, 16))

            await seedVisit(user.id, cafeD.id, manila(2026, 11, 9, 17))
            await seedVisit(user.id, cafeE.id, manila(2026, 11, 8, 18))
            await seedVisit(user.id, cafeF.id, manila(2026, 11, 7, 19))

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const list = await request("GET", "/v1/me/recap", { user })
            expect(list.status).toBe(200)
            const listBody = (await list.json()) as {
                months: Array<Record<string, unknown>>
            }
            expect(listBody.months.map((entry) => entry.month)).toEqual([
                "2026-11",
                "2026-10",
            ])
            expect(listBody.months[0]).toEqual({
                month: "2026-11",
                visits: 11,
                cafes: 6,
                cities: 4,
                new_cafes: 4,
                most_visited_cafe: {
                    id: cafeB.id,
                    name: cafeB.name,
                    slug: cafeB.slug,
                    thumbnail: "https://cdn.test/beta.jpg",
                    visit_count: 3,
                },
            })

            const detail = await request("GET", "/v1/me/recap/2026-11", {
                user,
            })
            expect(detail.status).toBe(200)
            expect(await detail.json()).toEqual({
                month: "2026-11",
                visits: 11,
                cafes: 6,
                cities: 4,
                new_cafes: 4,
                most_visited_cafe: {
                    id: cafeB.id,
                    name: cafeB.name,
                    slug: cafeB.slug,
                    thumbnail: "https://cdn.test/beta.jpg",
                    visit_count: 3,
                },
                passport_cafes: [
                    {
                        id: cafeB.id,
                        name: cafeB.name,
                        slug: cafeB.slug,
                        thumbnail: "https://cdn.test/beta.jpg",
                        visit_count: 3,
                    },
                    {
                        id: cafeA.id,
                        name: cafeA.name,
                        slug: cafeA.slug,
                        thumbnail: "https://cdn.test/alpha.jpg",
                        visit_count: 3,
                    },
                    {
                        id: cafeC.id,
                        name: cafeC.name,
                        slug: cafeC.slug,
                        thumbnail: null,
                        visit_count: 2,
                    },
                    {
                        id: cafeD.id,
                        name: cafeD.name,
                        slug: cafeD.slug,
                        thumbnail: "https://cdn.test/delta.jpg",
                        visit_count: 1,
                    },
                ],
            })
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "visit stats match a hand-worked example, including a midnight window and a streak across New Year",
        async () => {
            const user = await createUser("stats", { isSupporter: true })
            const cafeA = await createCafe({
                name: "Kape Kup",
                city: "Cebu City",
                province: "Cebu",
                thumbnail: "https://cdn.test/kape.jpg",
            })
            const cafeB = await createCafe({
                name: "Timpla",
                city: "Cebu City",
                province: "Cebu",
                thumbnail: "https://cdn.test/timpla.jpg",
            })
            const cafeC = await createCafe({
                name: "Casa",
                city: "Manila",
                province: "Metro Manila",
                thumbnail: null,
            })
            const cafeD = await createCafe({
                name: "Ejs",
                city: "Davao City",
                province: "Davao del Sur",
                thumbnail: "https://cdn.test/ejs.jpg",
            })

            await seedVisit(user.id, cafeA.id, manila(2025, 12, 24, 10, 0))
            await seedVisit(user.id, cafeA.id, manila(2025, 12, 30, 23, 15))
            await seedVisit(user.id, cafeB.id, manila(2025, 12, 31, 0, 45))
            await seedVisit(user.id, cafeB.id, manila(2026, 1, 2, 23, 15))
            await seedVisit(user.id, cafeC.id, manila(2026, 1, 3, 0, 45))
            await seedVisit(user.id, cafeA.id, manila(2026, 1, 5, 11, 0))
            await seedVisit(user.id, cafeC.id, manila(2026, 1, 20, 15, 0))
            await seedVisit(user.id, cafeD.id, manila(2026, 1, 27, 16, 0))

            const { request } = makeApp(
                () => new Date("2026-02-15T00:00:00.000Z"),
            )
            const response = await request("GET", "/v1/me/visit-stats", {
                user,
            })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                visit_count: 8,
                visits_needed: 0,
                weekday_visits: {
                    mon: 1,
                    tue: 3,
                    wed: 2,
                    thu: 0,
                    fri: 1,
                    sat: 1,
                    sun: 0,
                },
                top_weekday: "tue",
                busiest_window: {
                    start_hour: 23,
                    end_hour: 1,
                    visit_count: 4,
                },
                first_visit_share: 0.5,
                cities: 3,
                longest_week_streak: 3,
                regulars: [
                    {
                        id: cafeA.id,
                        name: cafeA.name,
                        slug: cafeA.slug,
                        thumbnail: "https://cdn.test/kape.jpg",
                        visit_count: 3,
                    },
                    {
                        id: cafeC.id,
                        name: cafeC.name,
                        slug: cafeC.slug,
                        thumbnail: null,
                        visit_count: 2,
                    },
                    {
                        id: cafeB.id,
                        name: cafeB.name,
                        slug: cafeB.slug,
                        thumbnail: "https://cdn.test/timpla.jpg",
                        visit_count: 2,
                    },
                ],
            })
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "with fewer than 5 Visits, stats return only the count and how many more are needed",
        async () => {
            const user = await createUser("few", { isSupporter: true })
            const cafe = await createCafe({ name: "Few Visits Cafe" })
            await seedVisit(user.id, cafe.id, manila(2026, 11, 2, 10))
            await seedVisit(user.id, cafe.id, manila(2026, 11, 3, 10))
            await seedVisit(user.id, cafe.id, manila(2026, 11, 4, 10))

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const response = await request("GET", "/v1/me/visit-stats", {
                user,
            })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                visit_count: 3,
                visits_needed: 2,
            })

            const emptyUser = await createUser("empty", {
                isSupporter: true,
            })
            const empty = await request("GET", "/v1/me/visit-stats", {
                user: emptyUser,
            })
            expect(empty.status).toBe(200)
            expect(await empty.json()).toEqual({
                visit_count: 0,
                visits_needed: 5,
            })
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "signed-out people are refused and signed-in non-Supporters get a clear Supporter only error",
        async () => {
            const nonSupporter = await createUser("non", { isSupporter: false })
            const expired = await createUser("expired", {
                isSupporter: true,
                supporterExpiresAt: new Date("2026-11-30T15:59:59.000Z"),
            })
            const lifetime = await createUser("lifetime", {
                isSupporter: true,
                supporterExpiresAt: null,
            })
            const future = await createUser("future", {
                isSupporter: true,
                supporterExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
            })

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const paths = [
                "/v1/me/recap",
                "/v1/me/recap/2026-11",
                "/v1/me/visit-stats",
            ]
            for (const path of paths) {
                const anonymous = await request("GET", path)
                expect(anonymous.status, `anonymous ${path}`).toBe(401)
                expect(
                    ((await anonymous.json()) as ErrorEnvelope).error.code,
                ).toBe("unauthenticated")

                for (const user of [nonSupporter, expired]) {
                    const refused = await request("GET", path, { user })
                    expect(refused.status, `${user.name} ${path}`).toBe(403)
                    const body = (await refused.json()) as ErrorEnvelope
                    expect(body.error.code).toBe("forbidden")
                    expect(body.error.message).toContain("Supporter only")
                    expect(body.error.details).toMatchObject({
                        reason: "supporter_only",
                    })
                }
            }

            for (const user of [lifetime, future]) {
                const recap = await request("GET", "/v1/me/recap", { user })
                expect(recap.status).toBe(200)
                const stats = await request("GET", "/v1/me/visit-stats", {
                    user,
                })
                expect(stats.status).toBe(200)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the owner's Visits still count after a cafe is no longer public",
        async () => {
            const user = await createUser("hidden", { isSupporter: true })
            const cafe = await createCafe({
                name: "Unpublished Cafe",
                thumbnail: "https://cdn.test/hidden.jpg",
            })
            await seedVisit(user.id, cafe.id, manila(2026, 11, 2, 10))

            const db = await dbClient()
            await db.query(
                "UPDATE cafes SET is_published = false, is_active = false WHERE id = $1",
                [cafe.id],
            )

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const recapList = await request("GET", "/v1/me/recap", { user })
            expect(recapList.status).toBe(200)
            const recapListBody = (await recapList.json()) as {
                months: Array<{
                    month: string
                    visits: number
                    most_visited_cafe: { id: string }
                }>
            }
            expect(recapListBody.months).toHaveLength(1)
            expect(recapListBody.months[0]).toMatchObject({
                month: "2026-11",
                visits: 1,
                cafes: 1,
                most_visited_cafe: { id: cafe.id },
            })

            const recapDetail = await request(
                "GET",
                "/v1/me/recap/2026-11",
                { user },
            )
            expect(recapDetail.status).toBe(200)
            expect(await recapDetail.json()).toMatchObject({
                month: "2026-11",
                visits: 1,
                most_visited_cafe: { id: cafe.id },
            })

            const stats = await request("GET", "/v1/me/visit-stats", {
                user,
            })
            expect(stats.status).toBe(200)
            expect(await stats.json()).toEqual({
                visit_count: 1,
                visits_needed: 4,
            })
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "there is no way to ask for another person's recap or stats",
        async () => {
            const alice = await createUser("alice", { isSupporter: true })
            const bob = await createUser("bob", { isSupporter: true })
            const cafeA = await createCafe({ name: "Alice Cafe" })
            const cafeB = await createCafe({ name: "Bob Cafe One" })
            const cafeC = await createCafe({ name: "Bob Cafe Two" })

            await seedVisit(alice.id, cafeA.id, manila(2026, 11, 2, 10))
            await seedVisit(bob.id, cafeB.id, manila(2026, 11, 2, 10))
            await seedVisit(bob.id, cafeC.id, manila(2026, 11, 3, 10))

            const { request } = makeApp(
                () => new Date("2026-12-15T00:00:00.000Z"),
            )
            const query = `?user_id=${bob.id}&userId=${bob.id}`

            const recapList = await request(
                "GET",
                `/v1/me/recap${query}`,
                { user: alice },
            )
            expect(recapList.status).toBe(200)
            const recapListBody = (await recapList.json()) as {
                months: Array<{
                    month: string
                    visits: number
                    most_visited_cafe: { id: string }
                }>
            }
            expect(recapListBody.months).toHaveLength(1)
            expect(recapListBody.months[0]).toMatchObject({
                month: "2026-11",
                visits: 1,
                most_visited_cafe: { id: cafeA.id },
            })

            const recapDetail = await request(
                "GET",
                `/v1/me/recap/2026-11${query}`,
                { user: alice },
            )
            expect(recapDetail.status).toBe(200)
            const detailBody = (await recapDetail.json()) as {
                visits: number
                most_visited_cafe: { id: string }
            }
            expect(detailBody).toMatchObject({
                visits: 1,
                most_visited_cafe: { id: cafeA.id },
            })

            const stats = await request(
                "GET",
                `/v1/me/visit-stats${query}`,
                { user: alice },
            )
            expect(stats.status).toBe(200)
            expect(await stats.json()).toEqual({
                visit_count: 1,
                visits_needed: 4,
            })

            for (const path of [
                `/v1/users/${bob.username}/recap`,
                `/v1/users/${bob.username}/recap/2026-11`,
                `/v1/users/${bob.username}/visit-stats`,
                `/v1/me/recap/2026-11/${bob.id}`,
                `/v1/me/visit-stats/${bob.id}`,
            ]) {
                const response = await request("GET", path, { user: alice })
                expect(response.status, path).toBe(404)
            }
        },
    )
})

describe("recap and stats OpenAPI contract", () => {
    test("the recap and stats routes are documented as session routes with response schemas", () => {
        const document = buildOpenApiDocument(createApp())
        const paths: Array<[string, string]> = [
            ["/v1/me/recap", "get"],
            ["/v1/me/recap/{month}", "get"],
            ["/v1/me/visit-stats", "get"],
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
            expect(responses?.["403"], pathKey).toBeDefined()
        }
    })
})
