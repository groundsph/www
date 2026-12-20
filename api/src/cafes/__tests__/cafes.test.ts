import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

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

const client = dbUrl ? new Client({ connectionString: dbUrl }) : null
if (client) await client.connect()

const createdCafes: string[] = []
const createdUsers: string[] = []

afterEach(async () => {
    if (!client) return
    if (createdCafes.length > 0) {
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
            createdCafes.splice(0),
        ])
    }
    if (createdUsers.length > 0) {
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
            createdUsers.splice(0),
        ])
    }
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

function makeApp() {
    return createApp({ allowedOrigins: ["https://grounds.ph"] })
}

async function request(
    app: ReturnType<typeof makeApp>,
    path: string,
) {
    const response = await app.handle(new Request(`http://localhost${path}`))
    const body = await response.json()
    return { response, body }
}

interface CafeSeed {
    id?: string
    name?: string
    slug?: string
    region?: string
    city?: string
    province?: string
    description?: string
    thumbnail?: string | null
    isTest?: boolean
    isPublished?: boolean
    isActive?: boolean
    isHiddenGem?: boolean
    isChain?: boolean
    isHalalCertified?: boolean
    hasWifi?: boolean
    priceLevel?: "budget" | "mid" | "premium" | "luxury"
    coffeeStyle?: "classic" | "artisan"
    tags?: string[] | null
    paymentMethods?: string | null
    operatingHours?: unknown
    createdAt?: string
    averageRating?: number | null
    totalReviews?: number
}

async function insertCafe(seed: CafeSeed = {}): Promise<{
    id: string
    slug: string
    name: string
}> {
    if (!client) throw new Error("database unavailable")
    const id = seed.id ?? randomUUID()
    const name = seed.name ?? `Cafe ${id.slice(0, 8)}`
    const slug = seed.slug ?? `cafe-${id.replace(/-/g, "").slice(-16)}`
    const region = seed.region ?? `Region ${id.slice(0, 8)}`
    const city = seed.city ?? `City ${id.slice(0, 8)}`
    const province = seed.province ?? `Province ${id.slice(0, 8)}`
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, description,
            address_display, city_municipality, province, region,
            price_level, coffee_style, tags, payment_methods,
            is_test, is_published, is_active, is_hidden_gem, is_chain,
            is_halal_certified, has_wifi, operating_hours, created_at
        ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, $11, $12, $13,
            $14, $15, $16, $17, $18,
            $19, $20, $21, $22
        )`,
        [
            id,
            name,
            slug,
            seed.thumbnail === undefined
                ? `https://cdn.test/${slug}.jpg`
                : seed.thumbnail,
            seed.description ?? null,
            `Address ${id.slice(0, 6)}`,
            city,
            province,
            region,
            seed.priceLevel ?? "mid",
            seed.coffeeStyle ?? "classic",
            seed.tags ?? null,
            seed.paymentMethods ?? "cash, card",
            seed.isTest ?? false,
            seed.isPublished ?? true,
            seed.isActive ?? true,
            seed.isHiddenGem ?? false,
            seed.isChain ?? false,
            seed.isHalalCertified ?? false,
            seed.hasWifi ?? true,
            seed.operatingHours
                ? JSON.stringify(seed.operatingHours)
                : null,
            seed.createdAt ?? new Date().toISOString(),
        ],
    )
    if (seed.averageRating !== undefined || seed.totalReviews !== undefined) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, $3)
             ON CONFLICT (cafe_id) DO UPDATE
             SET average_rating = EXCLUDED.average_rating,
                 total_reviews = EXCLUDED.total_reviews`,
            [id, seed.averageRating ?? null, seed.totalReviews ?? 0],
        )
    }
    createdCafes.push(id)
    return { id, slug, name }
}

async function insertUser(): Promise<string> {
    if (!client) throw new Error("database unavailable")
    // Prefer an existing account so this fixture does not insert a new row
    // under another test file's global user sweep while the suite runs in
    // parallel. A clean database still gets its own isolated account.
    const existing = await client.query<{ id: string }>(
        `SELECT id FROM "user" ORDER BY created_at ASC NULLS LAST, id ASC LIMIT 1`,
    )
    if (existing.rows[0]?.id) return existing.rows[0].id
    const id = randomUUID()
    await client.query(
        `INSERT INTO "user" (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, false)`,
        [
            id,
            "Cafe Tester",
            `cafe-tester-${id}@example.com`,
            `cafe_tester_${id.replace(/-/g, "").slice(-16)}`,
        ],
    )
    createdUsers.push(id)
    return id
}

interface ListBody {
    data: Array<Record<string, unknown>>
    page: {
        next_cursor: string | null
        has_more: boolean
        limit: number
    }
}

async function collectPages(
    app: ReturnType<typeof makeApp>,
    basePath: string,
): Promise<{
    rows: Array<Record<string, unknown>>
    pageCount: number
}> {
    const rows: Array<Record<string, unknown>> = []
    let cursor: string | null = null
    let pageCount = 0
    for (;;) {
        const separator = basePath.includes("?") ? "&" : "?"
        const path =
            cursor === null
                ? basePath
                : `${basePath}${separator}cursor=${encodeURIComponent(cursor)}`
        const { response, body } = await request(app, path)
        expect(response.status).toBe(200)
        const list = body as ListBody
        rows.push(...list.data)
        pageCount += 1
        if (!list.page.has_more || list.page.next_cursor === null) break
        cursor = list.page.next_cursor
    }
    return { rows, pageCount }
}

describe("cafe discovery", () => {
    test.skipIf(dbUrl === null)(
        "lists cafes with the product's filters and pages with a stable cursor",
        async () => {
            const region = `Filter Region ${randomUUID()}`
            const created = new Date("2026-01-01T00:00:00.000Z").getTime()
            const wifi = await insertCafe({
                region,
                hasWifi: true,
                tags: ["cozy", "wifi"],
                priceLevel: "budget",
                createdAt: new Date(created + 1000).toISOString(),
            })
            const specialty = await insertCafe({
                region,
                hasWifi: true,
                tags: ["specialty"],
                priceLevel: "premium",
                coffeeStyle: "artisan",
                createdAt: new Date(created + 2000).toISOString(),
            })
            const noWifi = await insertCafe({
                region,
                hasWifi: false,
                tags: ["quiet"],
                priceLevel: "budget",
                createdAt: new Date(created + 3000).toISOString(),
            })
            const chain = await insertCafe({
                region,
                hasWifi: true,
                isChain: true,
                createdAt: new Date(created + 4000).toISOString(),
            })
            const fourth = await insertCafe({
                region,
                hasWifi: true,
                createdAt: new Date(created + 5000).toISOString(),
            })

            const app = makeApp()
            const encodedRegion = encodeURIComponent(region)

            // Default listing excludes chains and filters by amenity/tag/price.
            const filtered = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&has_wifi=true&limit=50`,
            )
            expect(filtered.response.status).toBe(200)
            const filteredIds = (filtered.body as ListBody).data.map(
                (row) => row.id,
            )
            expect(filteredIds).toContain(wifi.id)
            expect(filteredIds).toContain(specialty.id)
            expect(filteredIds).toContain(fourth.id)
            expect(filteredIds).not.toContain(noWifi.id)
            expect(filteredIds).not.toContain(chain.id)

            const tagged = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&tags=cozy&limit=50`,
            )
            expect((tagged.body as ListBody).data.map((row) => row.id)).toEqual([
                wifi.id,
            ])

            const premium = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&price_level=premium&coffee_style=artisan&limit=50`,
            )
            expect(
                (premium.body as ListBody).data.map((row) => row.id),
            ).toEqual([specialty.id])

            const withChains = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&include_chains=true&limit=50`,
            )
            expect(
                (withChains.body as ListBody).data.map((row) => row.id),
            ).toContain(chain.id)

            const separated = await insertCafe({
                region,
                hasWifi: true,
                createdAt: new Date(created + 6000).toISOString(),
            })

            // Paging while the catalogue receives a new row never repeats one.
            const first = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&sort=newest&limit=2`,
            )
            expect(first.response.status).toBe(200)
            const firstBody = first.body as ListBody
            expect(firstBody.page.has_more).toBe(true)
            expect(typeof firstBody.page.next_cursor).toBe("string")
            expect(firstBody.data[0]?.id).toBe(separated.id)

            await insertCafe({
                region,
                hasWifi: true,
                createdAt: new Date(created + 7000).toISOString(),
            })

            const second = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&sort=newest&limit=2&cursor=${encodeURIComponent(firstBody.page.next_cursor!)}`,
            )
            const secondBody = second.body as ListBody
            expect(secondBody.data.map((row) => row.id)).not.toContain(
                separated.id,
            )

            const { rows } = await collectPages(
                app,
                `/v1/cafes?region=${encodedRegion}&limit=2`,
            )
            const ids = rows.map((row) => row.id)
            expect(new Set(ids).size).toBe(ids.length)
            expect(ids).toContain(wifi.id)
            expect(ids).toContain(specialty.id)
            expect(ids).toContain(noWifi.id)
            expect(ids).toContain(fourth.id)
            expect(ids).toContain(separated.id)
            expect(ids).not.toContain(chain.id)

            // A cursor issued for one sort is refused for another.
            const mismatched = await request(
                app,
                `/v1/cafes?region=${encodedRegion}&sort=rating&cursor=${encodeURIComponent(firstBody.page.next_cursor!)}`,
            )
            expect(mismatched.response.status).toBe(422)
            expect(
                (mismatched.body as { error: { code: string } }).error.code,
            ).toBe("validation_failed")
        },
    )

    test.skipIf(dbUrl === null)(
        "the published count matches the rows the list returns across all pages",
        async () => {
            const region = `Count Region ${randomUUID()}`
            const visible = [
                await insertCafe({ region }),
                await insertCafe({ region }),
                await insertCafe({ region }),
            ]
            await insertCafe({ region, isTest: true })
            await insertCafe({ region, isPublished: false })
            await insertCafe({ region, isActive: false })
            await insertCafe({ region, isChain: true })

            const app = makeApp()
            const encodedRegion = encodeURIComponent(region)
            const countResponse = await request(
                app,
                `/v1/cafes/count?region=${encodedRegion}`,
            )
            expect(countResponse.response.status).toBe(200)
            const count = (countResponse.body as { count: number }).count

            const { rows } = await collectPages(
                app,
                `/v1/cafes?region=${encodedRegion}&limit=2`,
            )
            expect(count).toBe(rows.length)
            expect(count).toBe(visible.length)
            expect(rows.map((row) => row.id).sort()).toEqual(
                visible.map((cafe) => cafe.id).sort(),
            )
        },
    )

    test.skipIf(dbUrl === null)(
        "bulk resolves requested ids or slugs and refuses more than the maximum",
        async () => {
            const byId = await insertCafe()
            const bySlug = await insertCafe()
            const testCafe = await insertCafe({ isTest: true })
            const unpublished = await insertCafe({ isPublished: false })
            const deactivated = await insertCafe({ isActive: false })

            const app = makeApp()
            const byIds = await request(
                app,
                `/v1/cafes/bulk?ids=${byId.id},${testCafe.id},${unpublished.id},${deactivated.id}`,
            )
            expect(byIds.response.status).toBe(200)
            expect(
                (byIds.body as { data: Array<{ id: string }> }).data.map(
                    (row) => row.id,
                ),
            ).toEqual([byId.id])

            const bySlugs = await request(
                app,
                `/v1/cafes/bulk?slugs=${bySlug.slug},${testCafe.slug}`,
            )
            expect(bySlugs.response.status).toBe(200)
            expect(
                (bySlugs.body as { data: Array<{ id: string }> }).data.map(
                    (row) => row.id,
                ),
            ).toEqual([bySlug.id])

            const both = await request(
                app,
                `/v1/cafes/bulk?ids=${byId.id}&slugs=${bySlug.slug}`,
            )
            expect(
                (both.body as { data: Array<{ id: string }> }).data.map(
                    (row) => row.id,
                ),
            ).toEqual([byId.id, bySlug.id])

            const tooManyIds = Array.from({ length: 101 }, () => randomUUID())
            const refused = await request(
                app,
                `/v1/cafes/bulk?ids=${tooManyIds.join(",")}`,
            )
            expect(refused.response.status).toBe(422)
            expect(
                (refused.body as { error: { code: string } }).error.code,
            ).toBe("validation_failed")
        },
    )

    test.skipIf(dbUrl === null)(
        "detail returns named related data in one response and refuses unknown includes",
        async () => {
            const cafe = await insertCafe({
                paymentMethods: "cash, gcash, card",
                isHalalCertified: true,
                description: "Detail fixture",
            })
            const user = await insertUser()
            if (!client) throw new Error("database unavailable")
            const menuId = randomUUID()
            await client.query(
                `INSERT INTO cafe_menu_items
                    (id, cafe_id, name, description, category, price,
                     is_available, is_signature, is_showcased, is_food,
                     is_hot, is_cold, is_vegan, is_vegetarian, allergens,
                     size_options, sort_order)
                 VALUES ($1, $2, 'Reserve Drink', 'House espresso and milk',
                         'Espresso Drinks', 180, true, true, true, false,
                         false, true, true, true, ARRAY['milk'],
                         $3, 2)`,
                [
                    menuId,
                    cafe.id,
                    JSON.stringify([
                        { label: "12oz", price: 180 },
                        { label: "16oz", price: 210 },
                    ]),
                ],
            )
            await client.query(
                `INSERT INTO cafe_stories (cafe_id, content)
                 VALUES ($1, 'A story about this cafe')`,
                [cafe.id],
            )
            const reviewId = randomUUID()
            await client.query(
                `INSERT INTO reviews
                    (id, cafe_id, user_id, rating, comment, status, images,
                     created_at)
                 VALUES ($1, $2, $3, 5, 'Great coffee', 'published',
                         ARRAY['https://cdn.test/review.jpg'],
                         '2026-06-01T00:00:00.000Z')`,
                [reviewId, cafe.id, user],
            )
            await client.query(
                `INSERT INTO contribution_logs
                    (user_id, cafe_id, action_type, details)
                 VALUES ($1, $2, 'CREATE', $3::jsonb)`,
                [user, cafe.id, JSON.stringify({ field: "menu" })],
            )
            await client.query(
                `INSERT INTO cafe_visits (user_id, cafe_id, visited_at)
                 VALUES ($1, $2, now())`,
                [user, cafe.id],
            )

            const app = makeApp()
            const detail = await request(app, `/v1/cafes/${cafe.slug}`)
            expect(detail.response.status).toBe(200)
            const detailBody = detail.body as {
                data: Record<string, unknown>
                included?: Record<string, unknown>
            }
            expect(detailBody.data.id).toBe(cafe.id)
            expect(detailBody.data.payment_methods).toBe("cash, gcash, card")
            expect(detailBody.data.has_wifi).toBe(true)
            expect(detailBody.data.is_halal_certified).toBe(true)
            expect(detailBody.data.story).toEqual({
                content: "A story about this cafe",
            })
            expect(detailBody.included).toBeUndefined()

            const included = await request(
                app,
                `/v1/cafes/${cafe.slug}?include=menu,reviews,story,contributions,visits`,
            )
            expect(included.response.status).toBe(200)
            const body = included.body as {
                data: Record<string, unknown>
                included?: {
                    menu?: Array<Record<string, unknown>>
                    reviews?: {
                        reviews?: Array<Record<string, unknown>>
                        total?: number
                    }
                    story?: { content: string } | null
                    contributions?: Array<Record<string, unknown>>
                    visits?: {
                        total_visits?: number
                        unique_visitors?: number
                        today?: { visitors: unknown[] }
                    }
                }
            }
            expect(body.data.id).toBe(cafe.id)
            const menu = body.included?.menu ?? []
            expect(menu).toHaveLength(1)
            expect(menu[0]).toMatchObject({
                id: menuId,
                name: "Reserve Drink",
                is_showcased: true,
                is_signature: true,
                is_cold: true,
                is_available: true,
                allergens: ["milk"],
                size_options: [
                    { label: "12oz", price: 180 },
                    { label: "16oz", price: 210 },
                ],
            })
            expect(body.included?.reviews?.reviews).toHaveLength(1)
            expect(body.included?.reviews?.reviews?.[0]).toMatchObject({
                id: reviewId,
                rating: 5,
                comment: "Great coffee",
            })
            expect(body.included?.story).toMatchObject({
                content: "A story about this cafe",
            })
            expect(body.included?.contributions).toHaveLength(1)
            expect(body.included?.contributions?.[0]).toMatchObject({
                user_id: user,
                cafe_id: cafe.id,
                action_type: "CREATE",
            })
            expect(body.included?.visits?.total_visits).toBe(1)
            expect(body.included?.visits?.unique_visitors).toBe(1)
            expect(body.included?.visits?.today?.visitors).toHaveLength(1)

            const duplicate = await request(
                app,
                `/v1/cafes/${cafe.slug}?include=menu,menu`,
            )
            expect(duplicate.response.status).toBe(200)
            expect(Object.keys((duplicate.body as {
                included: Record<string, unknown>
            }).included)).toEqual(["menu"])

            const unknown = await request(
                app,
                `/v1/cafes/${cafe.slug}?include=does_not_exist`,
            )
            expect(unknown.response.status).toBe(422)
            const envelope = unknown.body as {
                error: {
                    code: string
                    details: { issues?: Array<{ path: string }> }
                }
            }
            expect(envelope.error.code).toBe("validation_failed")
            expect(
                envelope.error.details.issues?.some(
                    (issue) => issue.path === "include",
                ),
            ).toBe(true)
        },
    )

    test.skipIf(dbUrl === null)(
        "Test, unpublished and deactivated cafes never appear to a visitor",
        async () => {
            const region = `Hidden Region ${randomUUID()}`
            const visible = await insertCafe({ region })
            const testCafe = await insertCafe({ region, isTest: true })
            const unpublished = await insertCafe({ region, isPublished: false })
            const deactivated = await insertCafe({ region, isActive: false })

            const app = makeApp()
            const list = await request(
                app,
                `/v1/cafes?region=${encodeURIComponent(region)}&limit=50`,
            )
            const listedIds = (list.body as ListBody).data.map((row) => row.id)
            expect(listedIds).toEqual([visible.id])
            expect(listedIds).not.toContain(testCafe.id)
            expect(listedIds).not.toContain(unpublished.id)
            expect(listedIds).not.toContain(deactivated.id)

            const count = await request(
                app,
                `/v1/cafes/count?region=${encodeURIComponent(region)}`,
            )
            expect((count.body as { count: number }).count).toBe(1)

            const bulk = await request(
                app,
                `/v1/cafes/bulk?ids=${visible.id},${testCafe.id},${unpublished.id},${deactivated.id}&slugs=${testCafe.slug},${unpublished.slug},${deactivated.slug}`,
            )
            expect(
                (bulk.body as { data: Array<{ id: string }> }).data.map(
                    (row) => row.id,
                ),
            ).toEqual([visible.id])

            for (const hidden of [testCafe, unpublished, deactivated]) {
                const detail = await request(
                    app,
                    `/v1/cafes/${hidden.slug}`,
                )
                expect(detail.response.status).toBe(404)
                expect(
                    (detail.body as { error: { code: string } }).error.code,
                ).toBe("not_found")
            }
        },
    )

    test("a missing cafe is not-found and distinguishable from forbidden", async () => {
        const app = makeApp()
        const missing = await request(
            app,
            `/v1/cafes/no-such-cafe-${randomUUID()}`,
        )
        expect(missing.response.status).toBe(404)
        expect(
            (missing.body as { error: { code: string; retryable: boolean } })
                .error,
        ).toMatchObject({ code: "not_found", retryable: false })
        expect(missing.response.status).not.toBe(403)
        expect(
            (missing.body as { error: { code: string } }).error.code,
        ).not.toBe("forbidden")
    })
})
