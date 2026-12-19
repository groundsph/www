import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(20_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function liveDatabaseUrl(): Promise<string | null> {
    const candidate = localDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: candidate,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM cafe_reports LIMIT 0")
        await client.query("SELECT 1 FROM rate_limit_buckets LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const dbUrl = await liveDatabaseUrl()
if (dbUrl) process.env.DATABASE_URL ??= dbUrl

const { createApp } = await import("../../app")
const { CAFE_REPORT_RATE_LIMIT } = await import("../index")

const client = dbUrl ? new Client({ connectionString: dbUrl }) : null
if (client) await client.connect()

const createdCafeIds: string[] = []
const createdUserIds: string[] = []

afterEach(async () => {
    if (!client) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    if (userIds.length > 0) {
        await client.query(
            `DELETE FROM rate_limit_buckets
              WHERE scope = $1 AND subject_id = ANY($2::text[])`,
            [CAFE_REPORT_RATE_LIMIT.scope, userIds],
        )
    }
    if (cafeIds.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
    }
    if (userIds.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
    }
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

function makeApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const userId = request.headers.get("x-test-user")
                if (!userId) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.test`,
                        name: "Test Person",
                    },
                }
            },
        },
    })
}

async function request(
    app: ReturnType<typeof makeApp>,
    path: string,
    options: { method?: string; user?: string; body?: unknown } = {},
) {
    const headers = new Headers()
    if (options.body !== undefined) headers.set("content-type", "application/json")
    if (options.user) headers.set("x-test-user", options.user)
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method: options.method ?? "GET",
            headers,
            body:
                options.body === undefined
                    ? undefined
                    : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let body: any = null
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        body = text
    }
    return { response, body }
}

interface CafeSeed {
    slug?: string
    isTest?: boolean
    isPublished?: boolean
    paymentMethods?: string
    hasWifi?: boolean
    hasSockets?: boolean
    hasAircon?: boolean
    hasParking?: boolean
    isHalalCertified?: boolean
}

async function insertCafe(seed: CafeSeed = {}): Promise<{ id: string; slug: string }> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = seed.slug ?? `cafe-${id.replace(/-/g, "").slice(-16)}`
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, address_display,
            city_municipality, province, region, price_level,
            payment_methods, has_wifi, has_sockets, has_aircon,
            has_parking, is_halal_certified, is_test, is_published,
            is_active, owner_ids
         ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, 'mid',
            $9, $10, $11, $12,
            $13, $14, $15, $16,
            true, '{}'::uuid[]
         )`,
        [
            id,
            `Cafe ${slug}`,
            slug,
            `https://cdn.test/${slug}.jpg`,
            `Address ${id.slice(0, 6)}`,
            "Makati",
            "Metro Manila",
            "NCR",
            seed.paymentMethods ?? "cash, gcash, card",
            seed.hasWifi ?? true,
            seed.hasSockets ?? true,
            seed.hasAircon ?? true,
            seed.hasParking ?? false,
            seed.isHalalCertified ?? false,
            seed.isTest ?? false,
            seed.isPublished ?? true,
        ],
    )
    createdCafeIds.push(id)
    return { id, slug }
}

async function insertUser(label = "cafe-sub"): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const username = `${label}_${id.replace(/-/g, "").slice(-14)}`
    await client.query(
        `INSERT INTO "user" (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `Person ${username}`, `${username}@example.test`, username],
    )
    createdUserIds.push(id)
    return id
}

async function insertMenuItem(
    cafeId: string,
    item: {
        name: string
        category: string
        price: number
        sortOrder?: number
        isAvailable?: boolean
        isSignature?: boolean
        isShowcased?: boolean
        isFood?: boolean
        isHot?: boolean
        isCold?: boolean
        allergens?: string[] | null
        sizeOptions?: Array<{ label: string; price: number }> | null
    },
): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_menu_items (
            id, cafe_id, name, description, category, price,
            image_url, is_available, is_signature, is_showcased,
            is_food, is_hot, is_cold, calories, is_vegan, is_vegetarian,
            allergens, size_options, community_submitted, sort_order
         ) VALUES (
            $1, $2, $3, $4, $5, $6,
            null, $7, $8, $9,
            $10, $11, $12, null, false, true,
            $13, $14, false, $15
         )`,
        [
            id,
            cafeId,
            item.name,
            `${item.name} description`,
            item.category,
            item.price,
            item.isAvailable ?? true,
            item.isSignature ?? false,
            item.isShowcased ?? false,
            item.isFood ?? false,
            item.isHot ?? false,
            item.isCold ?? false,
            item.allergens ?? null,
            item.sizeOptions == null ? null : JSON.stringify(item.sizeOptions),
            item.sortOrder ?? 0,
        ],
    )
    return id
}

async function insertStory(cafeId: string, content: string): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO cafe_stories (id, cafe_id, content) VALUES ($1, $2, $3)`,
        [id, cafeId, content],
    )
    return id
}

async function insertReview(input: {
    cafeId: string
    userId: string
    rating?: number
    comment?: string
    createdAt?: string
    isPinned?: boolean
}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO reviews (
            id, cafe_id, user_id, rating, comment, status, images,
            is_pinned_by_owner, created_at
         ) VALUES ($1, $2, $3, $4, $5, 'published', null, $6, $7)`,
        [
            id,
            input.cafeId,
            input.userId,
            input.rating ?? 5,
            input.comment ?? "Great coffee",
            input.isPinned ?? false,
            input.createdAt ?? new Date().toISOString(),
        ],
    )
    return id
}

async function insertContribution(input: {
    cafeId: string
    userId: string
    actionType: string
    details: unknown
    createdAt?: string
}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    await client.query(
        `INSERT INTO contribution_logs (
            id, user_id, cafe_id, action_type, details, created_at
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
            id,
            input.userId,
            input.cafeId,
            input.actionType,
            JSON.stringify(input.details ?? {}),
            input.createdAt ?? new Date().toISOString(),
        ],
    )
    return id
}

async function insertVisit(
    userId: string,
    cafeId: string,
    visitedAt: Date = new Date(),
): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO cafe_visits (user_id, cafe_id, visited_at)
         VALUES ($1, $2, $3)`,
        [userId, cafeId, visitedAt],
    )
}

async function insertCollection(input: {
    userId: string
    title: string
    items: Array<{ cafeId: string; note?: string }>
    createdAt?: string
}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const slug = `collection-${id.replace(/-/g, "").slice(-14)}`
    await client.query(
        `INSERT INTO collections (
            id, user_id, title, slug, description, cover_image,
            items, item_count, is_public, created_at, updated_at
         ) VALUES (
            $1, $2, $3, $4, null, null,
            $5::jsonb, $6, true, $7::timestamptz, $7::timestamptz
         )`,
        [
            id,
            input.userId,
            input.title,
            slug,
            JSON.stringify(input.items),
            input.items.length,
            input.createdAt ?? new Date().toISOString(),
        ],
    )
    return id
}

describe("cafe sub-resources", () => {
    test.skipIf(dbUrl === null)(
        "a visitor reads the menu with every flag, allergen, size option and the cafe's payment and amenity flags",
        async () => {
            const cafe = await insertCafe({
                paymentMethods: "cash, gcash, card",
                hasWifi: true,
                hasSockets: true,
                hasAircon: true,
                hasParking: false,
                isHalalCertified: true,
            })
            const first = await insertMenuItem(cafe.id, {
                name: "Small Americano",
                category: "Espresso Drinks",
                price: 140,
                sortOrder: 1,
                isCold: true,
            })
            const showcased = await insertMenuItem(cafe.id, {
                name: "House Latte",
                category: "Espresso Drinks",
                price: 180,
                sortOrder: 2,
                isSignature: true,
                isShowcased: true,
                isHot: true,
                allergens: ["milk"],
                sizeOptions: [
                    { label: "12oz", price: 180 },
                    { label: "16oz", price: 210 },
                ],
            })
            const food = await insertMenuItem(cafe.id, {
                name: "Croissant",
                category: "Food",
                price: 120,
                sortOrder: 0,
                isFood: true,
                isAvailable: false,
                allergens: null,
                sizeOptions: null,
            })

            const app = makeApp()
            const menu = await request(app, `/v1/cafes/${cafe.slug}/menu`)
            expect(menu.response.status).toBe(200)
            const items = menu.body.data as Array<Record<string, unknown>>
            expect(items.map((item) => item.id)).toEqual([
                first,
                showcased,
                food,
            ])

            const showcasedItem = items.find((item) => item.id === showcased)
            expect(showcasedItem).toMatchObject({
                is_showcased: true,
                isShowcased: true,
                is_signature: true,
                isSignature: true,
                is_available: true,
                isAvailable: true,
                is_food: false,
                isFood: false,
                is_hot: true,
                isHot: true,
                is_cold: false,
                isCold: false,
                sort_order: 2,
                sortOrder: 2,
                allergens: ["milk"],
                size_options: [
                    { label: "12oz", price: 180 },
                    { label: "16oz", price: 210 },
                ],
            })

            const foodItem = items.find((item) => item.id === food)
            expect(foodItem).toMatchObject({
                is_food: true,
                isFood: true,
                is_available: false,
                isAvailable: false,
                allergens: null,
                size_options: null,
            })

            const detail = await request(app, `/v1/cafes/${cafe.slug}`)
            expect(detail.response.status).toBe(200)
            expect(detail.body.data).toMatchObject({
                payment_methods: "cash, gcash, card",
                has_wifi: true,
                has_sockets: true,
                has_aircon: true,
                has_parking: false,
                is_halal_certified: true,
            })
        },
    )

    test.skipIf(dbUrl === null)(
        "a visitor reads reviews with cursor pagination, story, contributions and visit statistics",
        async () => {
            const cafe = await insertCafe()
            const author = await insertUser("author")
            const visitor = await insertUser("visitor")
            const privateVisitor = await insertUser("private")

            const pinned = await insertReview({
                cafeId: cafe.id,
                userId: author,
                rating: 5,
                comment: "Pinned favourite",
                createdAt: "2026-06-01T00:00:00.000Z",
                isPinned: true,
            })
            const newest = await insertReview({
                cafeId: cafe.id,
                userId: visitor,
                rating: 4,
                comment: "Newest review",
                createdAt: "2026-06-03T00:00:00.000Z",
            })
            const oldest = await insertReview({
                cafeId: cafe.id,
                userId: author,
                rating: 3,
                comment: "Oldest review",
                createdAt: "2026-06-02T00:00:00.000Z",
            })

            await insertStory(cafe.id, "A story about this cafe")
            const created = await insertContribution({
                cafeId: cafe.id,
                userId: author,
                actionType: "CREATE",
                details: { field: "menu" },
                createdAt: "2026-06-01T00:00:00.000Z",
            })
            const updated = await insertContribution({
                cafeId: cafe.id,
                userId: visitor,
                actionType: "UPDATE",
                details: { field: "price" },
                createdAt: "2026-06-02T00:00:00.000Z",
            })

            if (!client) throw new Error("database unavailable")
            await client.query(
                `UPDATE "user" SET is_private = true WHERE id = $1`,
                [privateVisitor],
            )
            await insertVisit(visitor, cafe.id, new Date())
            await insertVisit(author, cafe.id, new Date(Date.now() - 60_000))
            await insertVisit(privateVisitor, cafe.id, new Date())
            await insertVisit(visitor, cafe.id, new Date("2020-01-01T00:00:00.000Z"))

            const app = makeApp()

            const firstPage = await request(
                app,
                `/v1/cafes/${cafe.slug}/reviews?limit=2`,
            )
            expect(firstPage.response.status).toBe(200)
            expect(firstPage.body.total).toBe(3)
            expect(firstPage.body.page.has_more).toBe(true)
            expect(typeof firstPage.body.page.next_cursor).toBe("string")
            expect(
                (firstPage.body.data as Array<{ id: string }>).map((r) => r.id),
            ).toEqual([pinned, newest])

            const secondPage = await request(
                app,
                `/v1/cafes/${cafe.slug}/reviews?limit=2&cursor=${encodeURIComponent(firstPage.body.page.next_cursor)}`,
            )
            expect(secondPage.response.status).toBe(200)
            expect(secondPage.body.page.has_more).toBe(false)
            expect(
                (secondPage.body.data as Array<{ id: string }>).map((r) => r.id),
            ).toEqual([oldest])
            const firstReview = (firstPage.body.data as Array<Record<string, any>>)[0]
            expect(firstReview).toMatchObject({
                id: pinned,
                rating: 5,
                comment: "Pinned favourite",
                is_pinned_by_owner: true,
                is_edited: false,
                likes_count: 0,
                images: null,
                review_interactions: [],
                author: {
                    username: expect.any(String),
                    display_name: expect.any(String),
                },
                owner_response: null,
            })

            const story = await request(app, `/v1/cafes/${cafe.slug}/story`)
            expect(story.response.status).toBe(200)
            expect(story.body.data).toMatchObject({
                content: "A story about this cafe",
            })
            expect(story.body.content).toBe("A story about this cafe")

            const contributions = await request(
                app,
                `/v1/cafes/${cafe.slug}/contributions`,
            )
            expect(contributions.response.status).toBe(200)
            const contributionRows = contributions.body.data as Array<
                Record<string, unknown>
            >
            expect(contributionRows.map((row) => row.id)).toEqual([updated, created])
            expect(contributionRows[0]).toMatchObject({
                user_id: visitor,
                cafe_id: cafe.id,
                action_type: "UPDATE",
                details: { field: "price" },
                author: { id: visitor },
            })

            const visits = await request(app, `/v1/cafes/${cafe.slug}/visits`)
            expect(visits.response.status).toBe(200)
            expect(visits.body).toMatchObject({
                total_visits: 4,
                unique_visitors: 3,
                totalVisits: 4,
                uniqueVisitors: 3,
            })
            expect(visits.body.today.visitors).toHaveLength(2)
            expect(visits.body.visitors).toHaveLength(2)
            const visitorIds = (
                visits.body.today.visitors as Array<{ userId: string }>
            ).map((entry) => entry.userId)
            expect(visitorIds).toContain(visitor)
            expect(visitorIds).toContain(author)
            expect(visitorIds).not.toContain(privateVisitor)
        },
    )

    test.skipIf(dbUrl === null)(
        "a signed-in person sees which of their own collections contain the cafe",
        async () => {
            const cafe = await insertCafe()
            const owner = await insertUser("coll-owner")
            const other = await insertUser("coll-other")
            const empty = await insertUser("coll-empty")

            const withCafe = await insertCollection({
                userId: owner,
                title: "With cafe",
                items: [{ cafeId: cafe.id, note: "Try the latte" }],
            })
            const withoutCafe = await insertCollection({
                userId: owner,
                title: "Without cafe",
                items: [],
            })
            await insertCollection({
                userId: other,
                title: "Other's collection",
                items: [{ cafeId: cafe.id }],
            })

            const app = makeApp()
            const anonymous = await request(
                app,
                `/v1/cafes/${cafe.slug}/collections`,
            )
            expect(anonymous.response.status).toBe(401)
            expect(anonymous.body.error.code).toBe("unauthenticated")

            const own = await request(app, `/v1/cafes/${cafe.slug}/collections`, {
                user: owner,
            })
            expect(own.response.status).toBe(200)
            const rows = own.body.data as Array<Record<string, unknown>>
            expect(rows).toHaveLength(2)
            const byId = new Map(rows.map((row) => [row.id, row]))
            expect(byId.get(withCafe)).toMatchObject({
                title: "With cafe",
                hasCafe: true,
                has_cafe: true,
                itemCount: 1,
                item_count: 1,
                isPublic: true,
                is_public: true,
            })
            expect(byId.get(withoutCafe)).toMatchObject({
                title: "Without cafe",
                hasCafe: false,
                has_cafe: false,
            })
            expect(rows.map((row) => row.title)).not.toContain(
                "Other's collection",
            )

            const none = await request(app, `/v1/cafes/${cafe.slug}/collections`, {
                user: empty,
            })
            expect(none.response.status).toBe(200)
            expect(none.body.data).toEqual([])
        },
    )

    test.skipIf(dbUrl === null)(
        "five unique reports auto-hide the cafe and a repeat report from one person does not count twice",
        async () => {
            const cafe = await insertCafe()
            const reporter = await insertUser("reporter")
            const app = makeApp()

            const anonymous = await request(
                app,
                `/v1/cafes/${cafe.slug}/reports`,
                {
                    method: "POST",
                    body: { reason: "permanently_closed", details: "Closed" },
                },
            )
            expect(anonymous.response.status).toBe(401)

            const first = await request(app, `/v1/cafes/${cafe.slug}/reports`, {
                method: "POST",
                user: reporter,
                body: { reason: "permanently_closed", details: "Closed" },
            })
            expect(first.response.status).toBe(201)
            expect(first.body).toMatchObject({
                success: true,
                cafe_id: cafe.id,
                status: "pending",
            })

            const repeat = await request(app, `/v1/cafes/${cafe.slug}/reports`, {
                method: "POST",
                user: reporter,
                body: { reason: "permanently_closed", details: "Still closed" },
            })
            expect(repeat.response.status).toBe(422)
            expect(repeat.body.error.code).toBe("validation_failed")

            if (!client) throw new Error("database unavailable")
            const count = await client.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM cafe_reports WHERE cafe_id = $1",
                [cafe.id],
            )
            expect(count.rows[0]?.count).toBe(1)

            for (let index = 0; index < 3; index += 1) {
                const user = await insertUser(`auto-hide-${index}`)
                const reported = await request(
                    app,
                    `/v1/cafes/${cafe.slug}/reports`,
                    {
                        method: "POST",
                        user,
                        body: { reason: "permanently_closed" },
                    },
                )
                expect(reported.response.status).toBe(201)
            }

            const stillVisible = await request(app, `/v1/cafes/${cafe.slug}`)
            expect(stillVisible.response.status).toBe(200)

            const fifthUser = await insertUser("auto-hide-4")
            const fifth = await request(app, `/v1/cafes/${cafe.slug}/reports`, {
                method: "POST",
                user: fifthUser,
                body: { reason: "does_not_exist" },
            })
            expect(fifth.response.status).toBe(201)

            const hidden = await request(app, `/v1/cafes/${cafe.slug}`)
            expect(hidden.response.status).toBe(404)
            const stored = await client.query<{ is_published: boolean }>(
                "SELECT is_published FROM cafes WHERE id = $1",
                [cafe.id],
            )
            expect(stored.rows[0]?.is_published).toBe(false)
        },
    )

    test.skipIf(dbUrl === null)(
        "a report is rate limited with retry headers and does not record duplicates",
        async () => {
            const cafe = await insertCafe()
            const reporter = await insertUser("rate-reporter")
            const app = makeApp()

            const first = await request(app, `/v1/cafes/${cafe.slug}/reports`, {
                method: "POST",
                user: reporter,
                body: { reason: "other", details: "Wrong hours" },
            })
            expect(first.response.status).toBe(201)

            let limited: Awaited<ReturnType<typeof request>> | null = null
            for (
                let attempt = 1;
                attempt < CAFE_REPORT_RATE_LIMIT.limit + 2;
                attempt += 1
            ) {
                const result = await request(
                    app,
                    `/v1/cafes/${cafe.slug}/reports`,
                    {
                        method: "POST",
                        user: reporter,
                        body: { reason: "other" },
                    },
                )
                if (result.response.status === 429) {
                    limited = result
                    break
                }
                expect(result.response.status).toBe(422)
            }
            expect(limited).not.toBeNull()
            expect(limited!.body.error.code).toBe("rate_limited")
            expect(limited!.response.headers.get("ratelimit-limit")).toBe(
                String(CAFE_REPORT_RATE_LIMIT.limit),
            )
            expect(
                Number(limited!.response.headers.get("retry-after")),
            ).toBeGreaterThanOrEqual(1)

            if (!client) throw new Error("database unavailable")
            const count = await client.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM cafe_reports WHERE cafe_id = $1",
                [cafe.id],
            )
            expect(count.rows[0]?.count).toBe(1)
        },
    )

    test.skipIf(dbUrl === null)(
        "a Test cafe's sub-resources are unreachable for a visitor",
        async () => {
            const cafe = await insertCafe({ isTest: true })
            const user = await insertUser("test-cafe")
            await insertMenuItem(cafe.id, {
                name: "Hidden Latte",
                category: "Drinks",
                price: 150,
            })
            await insertStory(cafe.id, "Secret story")
            await insertReview({ cafeId: cafe.id, userId: user })
            await insertContribution({
                cafeId: cafe.id,
                userId: user,
                actionType: "CREATE",
                details: {},
            })
            await insertVisit(user, cafe.id, new Date())
            await insertCollection({
                userId: user,
                title: "Test collection",
                items: [{ cafeId: cafe.id }],
            })

            const app = makeApp()
            for (const suffix of [
                "/menu",
                "/reviews",
                "/story",
                "/contributions",
                "/visits",
            ]) {
                const result = await request(app, `/v1/cafes/${cafe.slug}${suffix}`)
                expect(result.response.status).toBe(404)
                expect(result.body.error.code).toBe("not_found")
            }

            const collections = await request(
                app,
                `/v1/cafes/${cafe.slug}/collections`,
                { user },
            )
            expect(collections.response.status).toBe(404)
            expect(collections.body.error.code).toBe("not_found")

            const report = await request(app, `/v1/cafes/${cafe.slug}/reports`, {
                method: "POST",
                user,
                body: { reason: "other" },
            })
            expect(report.response.status).toBe(404)
            expect(report.body.error.code).toBe("not_found")

            if (!client) throw new Error("database unavailable")
            const stored = await client.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM cafe_reports WHERE cafe_id = $1",
                [cafe.id],
            )
            expect(stored.rows[0]?.count).toBe(0)
        },
    )
})
