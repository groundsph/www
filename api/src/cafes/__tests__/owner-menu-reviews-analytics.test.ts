import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"
import type { MediaObjectStorage } from "../../media"

setDefaultTimeout(20_000)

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
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM cafe_menu_items LIMIT 0")
        await client.query("SELECT 1 FROM reviews LIMIT 0")
        await client.query("SELECT 1 FROM owner_review_responses LIMIT 0")
        await client.query("SELECT 1 FROM cafe_page_views LIMIT 0")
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
const { getCafeAnalyticsForCafe } = await import("../owner-analytics")

class MemoryStorage implements MediaObjectStorage {
    async createPresignedUploadUrl() {
        return { success: true, signedUrl: "https://r2.test/upload" }
    }
    async head() {
        return { success: true, exists: true, size: 1, contentType: "image/png" }
    }
    async readPrefix() {
        return { success: true, bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }
    }
    async upload() {
        return { success: true }
    }
    async delete() {
        return { success: true, deleted: 0 }
    }
    getPublicUrl(bucket: string, path: string) {
        return `https://cdn.test/${bucket}/${path}`
    }
}

type Role = "user" | "writer" | "moderator" | "admin"
const roles = new Map<string, Role>()

function buildApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        storage: new MemoryStorage(),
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
                    name: "Owner Test",
                    image: null,
                },
            }
        },
        identity: {
            loadProfile: async (userId: string) => ({
                id: userId,
                username: `owner_${userId.replace(/-/g, "").slice(-12)}`,
                role: roles.get(userId) ?? "user",
                isPrivate: false,
                profileCompleted: true,
                moderatorRegions: [],
            }),
        },
    })
}

type App = ReturnType<typeof buildApp>

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []

async function createUser(label = "owner", role: Role = "user"): Promise<string> {
    const id = randomUUID()
    roles.set(id, role)
    createdUserIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, profile_completed, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, false, true, '{}')`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                `owner_${id.replace(/-/g, "").slice(-12)}`,
                role,
            ],
        )
    })
    return id
}

async function createCafe(options: {
    ownerIds?: string[]
    priceLevel?: string
} = {}): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `owner-mra-${id.slice(0, 8)}`
    createdCafeIds.push(id)
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, description, address_display, city_municipality, province, region,
                 price_level, owner_ids,
                 is_published, is_active, is_verified, is_claimed, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::uuid[],
                     true, true, false, false, false)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                null,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                options.priceLevel ?? "budget",
                options.ownerIds ?? [],
            ],
        )
    })
    return { id, slug }
}

async function seedMenuItem(
    cafeId: string,
    item: { name: string; price: number; isAvailable?: boolean; sortOrder?: number },
): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_menu_items
                (id, cafe_id, name, category, price, sort_order, is_available)
             VALUES ($1, $2, $3, 'Coffee', $4, $5, $6)`,
            [
                id,
                cafeId,
                item.name,
                item.price,
                item.sortOrder ?? 0,
                item.isAvailable ?? true,
            ],
        )
    })
    return id
}

async function seedReview(
    cafeId: string,
    userId: string,
    comment = "Great coffee",
): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status)
             VALUES ($1, $2, $3, 5, $4, 'published')`,
            [id, cafeId, userId, comment],
        )
    })
    return id
}

async function insertPageView(input: {
    cafeId: string
    visitorId: string | null
    viewedAt: Date
    referrer?: string | null
    deviceType?: string | null
}): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_page_views
                (id, cafe_id, visitor_id, viewed_at, referrer, device_type)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                randomUUID(),
                input.cafeId,
                input.visitorId,
                input.viewedAt,
                input.referrer ?? null,
                input.deviceType ?? null,
            ],
        )
    })
}

afterEach(async () => {
    if (!liveDatabaseUrl) return
    await withClient(async (client) => {
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafe_page_views WHERE cafe_id = ANY($1::uuid[])", [
                createdCafeIds,
            ])
            await client.query("DELETE FROM cafe_menu_items WHERE cafe_id = ANY($1::uuid[])", [
                createdCafeIds,
            ])
            await client.query("DELETE FROM reviews WHERE cafe_id = ANY($1::uuid[])", [
                createdCafeIds,
            ])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds.splice(0),
            ])
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
                createdUserIds,
            ])
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                createdUserIds.splice(0),
            ])
        }
        roles.clear()
    })
})

interface ApiResponse {
    status: number
    json: any
    text: string
    headers: Headers
}

async function request(
    app: App,
    method: string,
    path: string,
    userId?: string,
    body?: unknown,
): Promise<ApiResponse> {
    const headers = new Headers()
    if (userId) headers.set("x-test-user", userId)
    if (body !== undefined) headers.set("content-type", "application/json")
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
    )
    const text = await response.text()
    let json: unknown = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = null
    }
    return { status: response.status, json, text, headers: response.headers }
}

describe.skipIf(liveDatabaseUrl === null)("owner menu, reviews and analytics", () => {
    test("an owner adds, edits and removes menu items on their own cafe and is refused another's", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const other = await createUser("other")
        const cafe = await createCafe({ ownerIds: [owner] })
        const otherCafe = await createCafe({ ownerIds: [other] })

        expect(
            (await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, undefined, {
                name: "Americano",
                category: "Coffee",
                price: 120,
            })).status,
        ).toBe(401)

        const added = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Americano",
            category: "Coffee",
            price: 120,
        })
        expect(added.status).toBe(201)
        const itemId = added.json.item.id
        expect(added.json.item.name).toBe("Americano")
        expect(added.json.item.price).toBe(120)

        const refusedAdd = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, other, {
            name: "Intruder",
            category: "Coffee",
            price: 100,
        })
        expect(refusedAdd.status).toBe(403)
        expect(refusedAdd.json.error.code).toBe("forbidden")

        const edited = await request(app, "PATCH", `/v1/menu/items/${itemId}`, owner, {
            name: "Long Black",
            price: 135,
        })
        expect(edited.status).toBe(200)
        expect(edited.json.item.name).toBe("Long Black")
        expect(edited.json.item.price).toBe(135)

        const refusedEdit = await request(app, "PATCH", `/v1/menu/items/${itemId}`, other, {
            name: "Hijacked",
        })
        expect(refusedEdit.status).toBe(403)

        const refusedDelete = await request(app, "DELETE", `/v1/menu/items/${itemId}`, other)
        expect(refusedDelete.status).toBe(403)

        const rowsAfterEdit = await withClient(async (client) => {
            const result = await client.query(
                "SELECT name, price FROM cafe_menu_items WHERE id = $1",
                [itemId],
            )
            return result.rows[0]
        })
        expect(rowsAfterEdit.name).toBe("Long Black")
        expect(rowsAfterEdit.price).toBe(135)

        const removed = await request(app, "DELETE", `/v1/menu/items/${itemId}`, owner)
        expect(removed.status).toBe(200)
        expect(removed.json.success).toBe(true)
        expect(removed.json.deleted).toBe(true)

        const remaining = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM cafe_menu_items WHERE cafe_id = $1",
                [cafe.id],
            )
            return result.rows[0].count as number
        })
        expect(remaining).toBe(0)

        // A foreign cafe stays untouched by the refused writes.
        const otherMenuCount = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM cafe_menu_items WHERE cafe_id = $1",
                [otherCafe.id],
            )
            return result.rows[0].count as number
        })
        expect(otherMenuCount).toBe(0)
    })

    test("an owner's direct menu write records its provenance as community-submitted", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const cafe = await createCafe({ ownerIds: [owner] })

        const added = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Flat White",
            category: "Coffee",
            price: 150,
        })
        expect(added.status).toBe(201)
        expect(added.json.item.community_submitted).toBe(true)
        expect(added.json.item.last_updated_by).toBe(owner)

        const row = await withClient(async (client) => {
            const result = await client.query(
                `SELECT community_submitted, last_updated_by
                   FROM cafe_menu_items WHERE id = $1`,
                [added.json.item.id],
            )
            return result.rows[0]
        })
        expect(row.community_submitted).toBe(true)
        expect(row.last_updated_by).toBe(owner)
    })

    test("an owner writes allergens, size_options and one showcased item", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const cafe = await createCafe({ ownerIds: [owner] })

        const first = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Latte",
            category: "Coffee",
            price: 180,
            allergens: ["milk", "not-a-token", "peanuts", "milk"],
            size_options: [
                { label: "Hot 12oz", price: 180 },
                { label: "Iced 16oz", price: 200 },
            ],
            is_showcased: true,
        })
        expect(first.status).toBe(201)
        expect(first.json.item.allergens).toEqual(["milk", "peanuts"])
        expect(first.json.item.size_options).toEqual([
            { label: "Hot 12oz", price: 180 },
            { label: "Iced 16oz", price: 200 },
        ])
        expect(first.json.item.is_showcased).toBe(true)

        const second = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Mocha",
            category: "Coffee",
            price: 200,
            is_showcased: true,
        })
        expect(second.status).toBe(201)
        expect(second.json.item.is_showcased).toBe(true)

        const third = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Espresso",
            category: "Coffee",
            price: 120,
        })
        expect(third.status).toBe(201)
        expect(third.json.item.is_showcased).toBe(false)

        const patched = await request(app, "PATCH", `/v1/menu/items/${third.json.item.id}`, owner, {
            is_showcased: true,
            allergens: ["soy"],
            size_options: [{ label: "Single", price: 120 }],
        })
        expect(patched.status).toBe(200)
        expect(patched.json.item.is_showcased).toBe(true)
        expect(patched.json.item.allergens).toEqual(["soy"])
        expect(patched.json.item.size_options).toEqual([{ label: "Single", price: 120 }])

        const rows = await withClient(async (client) => {
            const result = await client.query(
                `SELECT name, is_showcased FROM cafe_menu_items
                  WHERE cafe_id = $1 ORDER BY name`,
                [cafe.id],
            )
            return result.rows
        })
        expect(rows.filter((row: any) => row.is_showcased).map((row: any) => row.name)).toEqual([
            "Espresso",
        ])
    })

    test("a menu write recomputes price_level from available items and leaves it untouched below five", async () => {
        const app = buildApp()
        const owner = await createUser("owner")

        const cafe = await createCafe({ ownerIds: [owner], priceLevel: "budget" })
        for (let i = 0; i < 4; i += 1) {
            await seedMenuItem(cafe.id, { name: `Item ${i}`, price: 500, sortOrder: i })
        }
        const added = await request(app, "POST", `/v1/cafes/${cafe.slug}/menu/items`, owner, {
            name: "Item 4",
            category: "Coffee",
            price: 500,
        })
        expect(added.status).toBe(201)
        const levelAfterFive = await withClient(async (client) => {
            const result = await client.query(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafe.id],
            )
            return result.rows[0].price_level
        })
        expect(levelAfterFive).toBe("luxury")

        const sparse = await createCafe({ ownerIds: [owner], priceLevel: "budget" })
        const seeded = await seedMenuItem(sparse.id, { name: "Only", price: 100 })
        await seedMenuItem(sparse.id, { name: "Two", price: 100 })
        await seedMenuItem(sparse.id, { name: "Three", price: 100 })
        const updated = await request(app, "PATCH", `/v1/menu/items/${seeded}`, owner, {
            price: 600,
        })
        expect(updated.status).toBe(200)
        const sparseLevel = await withClient(async (client) => {
            const result = await client.query(
                "SELECT price_level FROM cafes WHERE id = $1",
                [sparse.id],
            )
            return result.rows[0].price_level
        })
        expect(sparseLevel).toBe("budget")
    })

    test("an owner responds to a review on their own cafe, removes the response, and pins and unpins one", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const reviewer = await createUser("reviewer")
        const other = await createUser("other")
        const cafe = await createCafe({ ownerIds: [owner] })
        const otherCafe = await createCafe({ ownerIds: [other] })
        const reviewId = await seedReview(cafe.id, reviewer)
        const foreignReviewId = await seedReview(otherCafe.id, reviewer, "Other cafe")
        const secondReviewId = await seedReview(cafe.id, reviewer, "Second")

        const list = await request(app, "GET", `/v1/cafes/${cafe.slug}/reviews/manage`, owner)
        expect(list.status).toBe(200)
        expect(list.json.reviews.map((review: any) => review.id)).toContain(reviewId)
        expect(list.json.total).toBe(2)

        expect(
            (await request(app, "GET", `/v1/cafes/${cafe.slug}/reviews/manage`, other)).status,
        ).toBe(403)
        expect(
            (await request(app, "GET", `/v1/cafes/${cafe.slug}/reviews/manage`)).status,
        ).toBe(401)

        const responded = await request(app, "POST", `/v1/reviews/${reviewId}/response`, owner, {
            response: "Thank you for visiting!",
        })
        expect(responded.status).toBe(200)
        expect(responded.json.success).toBe(true)

        const storedResponse = await withClient(async (client) => {
            const result = await client.query(
                `SELECT review_id, owner_id, response
                   FROM owner_review_responses WHERE review_id = $1`,
                [reviewId],
            )
            return result.rows[0]
        })
        expect(storedResponse.review_id).toBe(reviewId)
        expect(storedResponse.owner_id).toBe(owner)
        expect(storedResponse.response).toBe("Thank you for visiting!")

        // A response cannot be attached to a review on a cafe the caller does not own.
        const refusedResponse = await request(app, "POST", `/v1/reviews/${foreignReviewId}/response`, owner, {
            response: "Wrong cafe",
        })
        expect(refusedResponse.status).toBe(403)
        const foreignResponses = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM owner_review_responses WHERE review_id = $1",
                [foreignReviewId],
            )
            return result.rows[0].count as number
        })
        expect(foreignResponses).toBe(0)

        const edited = await request(app, "POST", `/v1/reviews/${reviewId}/response`, owner, {
            response: "Thank you again!",
        })
        expect(edited.status).toBe(200)
        const responseCount = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM owner_review_responses WHERE review_id = $1",
                [reviewId],
            )
            return result.rows[0].count as number
        })
        expect(responseCount).toBe(1)

        const deletedResponse = await request(
            app,
            "DELETE",
            `/v1/reviews/${reviewId}/response`,
            owner,
        )
        expect(deletedResponse.status).toBe(200)
        expect(deletedResponse.json.deleted).toBe(true)
        expect(
            (
                await withClient(async (client) => {
                    const result = await client.query(
                        "SELECT count(*)::int AS count FROM owner_review_responses WHERE review_id = $1",
                        [reviewId],
                    )
                    return result.rows[0].count as number
                })
            ),
        ).toBe(0)

        const pinned = await request(app, "POST", `/v1/reviews/${reviewId}/pin`, owner)
        expect(pinned.status).toBe(200)
        expect(pinned.json.is_pinned_by_owner).toBe(true)
        const pinnedRow = await withClient(async (client) => {
            const result = await client.query(
                "SELECT is_pinned_by_owner, pinned_at FROM reviews WHERE id = $1",
                [reviewId],
            )
            return result.rows[0]
        })
        expect(pinnedRow.is_pinned_by_owner).toBe(true)
        expect(pinnedRow.pinned_at).not.toBeNull()

        const refusedPin = await request(app, "POST", `/v1/reviews/${foreignReviewId}/pin`, owner)
        expect(refusedPin.status).toBe(403)
        expect(
            (
                await withClient(async (client) => {
                    const result = await client.query(
                        "SELECT is_pinned_by_owner FROM reviews WHERE id = $1",
                        [foreignReviewId],
                    )
                    return result.rows[0].is_pinned_by_owner
                })
            ),
        ).toBe(false)

        expect((await request(app, "POST", `/v1/reviews/${secondReviewId}/pin`, other)).status).toBe(403)

        const unpinned = await request(app, "DELETE", `/v1/reviews/${reviewId}/pin`, owner)
        expect(unpinned.status).toBe(200)
        expect(unpinned.json.is_pinned_by_owner).toBe(false)
        const unpinnedRow = await withClient(async (client) => {
            const result = await client.query(
                "SELECT is_pinned_by_owner, pinned_at FROM reviews WHERE id = $1",
                [reviewId],
            )
            return result.rows[0]
        })
        expect(unpinnedRow.is_pinned_by_owner).toBe(false)
        expect(unpinnedRow.pinned_at).toBeNull()
    })

    test("an owner reads their cafe's analytics and exports them, and is refused another cafe's", async () => {
        const app = buildApp()
        const owner = await createUser("owner")
        const other = await createUser("other")
        const cafe = await createCafe({ ownerIds: [owner] })
        const otherCafe = await createCafe({ ownerIds: [other] })

        const now = Date.now()
        const day = 24 * 60 * 60 * 1000
        await insertPageView({
            cafeId: cafe.id,
            visitorId: "visitor-1",
            viewedAt: new Date(now - 2 * day),
            referrer: "https://www.google.com/search?q=coffee",
            deviceType: "mobile",
        })
        await insertPageView({
            cafeId: cafe.id,
            visitorId: "visitor-2",
            viewedAt: new Date(now - 2 * day),
            referrer: "https://grounds.ph/cafe/a",
            deviceType: "desktop",
        })
        await insertPageView({
            cafeId: cafe.id,
            visitorId: "visitor-1",
            viewedAt: new Date(now - 10 * day),
            referrer: null,
            deviceType: "mobile",
        })
        await insertPageView({
            cafeId: cafe.id,
            visitorId: "visitor-3",
            viewedAt: new Date(now - 40 * day),
            referrer: "https://www.bing.com/",
            deviceType: "tablet",
        })
        await insertPageView({
            cafeId: otherCafe.id,
            visitorId: "visitor-4",
            viewedAt: new Date(now - 1 * day),
            deviceType: "mobile",
        })

        const analytics = await request(app, "GET", `/v1/cafes/${cafe.slug}/analytics?days=30`, owner)
        expect(analytics.status).toBe(200)
        expect(analytics.json.totalViews).toBe(3)
        expect(analytics.json.uniqueVisitors).toBe(2)
        expect(analytics.json.viewsByDay).toHaveLength(31)
        expect(analytics.json.viewsByDay.reduce((sum: number, row: any) => sum + row.views, 0)).toBe(3)
        expect(analytics.json.deviceBreakdown).toEqual({ mobile: 2, desktop: 1, tablet: 0 })
        const referrers = analytics.json.topReferrers as Array<{ referrer: string; count: number }>
        expect(referrers.find((row) => row.referrer === "google.com")?.count).toBe(1)
        expect(referrers.find((row) => row.referrer === "Internal")?.count).toBe(1)
        expect(typeof analytics.json.periodStart).toBe("string")
        expect(typeof analytics.json.periodEnd).toBe("string")
        expect(analytics.json.data.totalViews).toBe(analytics.json.totalViews)

        expect((await request(app, "GET", `/v1/cafes/${cafe.slug}/analytics`, other)).status).toBe(403)
        expect((await request(app, "GET", `/v1/cafes/${cafe.slug}/analytics`)).status).toBe(401)

        const exported = await request(app, "GET", `/v1/cafes/${cafe.slug}/analytics/export?days=7`, owner)
        expect(exported.status).toBe(200)
        expect(exported.headers.get("content-type")).toContain("text/csv")
        expect(exported.headers.get("content-disposition")).toContain("attachment")
        const lines = exported.text.trim().split("\n")
        expect(lines[0]).toBe("date,views,unique_visitors")
        expect(lines).toHaveLength(8)
        expect(exported.text).toContain(",views,unique_visitors")

        const refusedExport = await request(
            app,
            "GET",
            `/v1/cafes/${cafe.slug}/analytics/export?days=7`,
            other,
        )
        expect(refusedExport.status).toBe(403)
        expect((await request(app, "GET", `/v1/cafes/${cafe.slug}/analytics/export?days=7`)).status).toBe(401)
    })
    test("cafe analytics day buckets use the Manila calendar at UTC day boundaries", async () => {
        const owner = await createUser("owner")
        const cafe = await createCafe({ ownerIds: [owner] })
        // 17:00 UTC on 1 October is 01:00 Manila on 2 October.
        await insertPageView({
            cafeId: cafe.id,
            visitorId: "manila-boundary-visitor",
            viewedAt: new Date("2026-10-01T17:00:00.000Z"),
            deviceType: "mobile",
        })
        const analytics = await getCafeAnalyticsForCafe(
            cafe.id,
            1,
            new Date("2026-10-02T10:00:00.000Z"),
        )
        expect(analytics.periodStart).toBe("2026-10-01T10:00:00.000Z")
        expect(analytics.periodEnd).toBe("2026-10-02T10:00:00.000Z")
        expect(analytics.totalViews).toBe(1)
        expect(
            analytics.viewsByDay.find((row) => row.date === "2026-10-02")?.views,
        ).toBe(1)
        expect(
            analytics.viewsByDay.find((row) => row.date === "2026-10-01")?.views,
        ).toBe(0)
    })

})
