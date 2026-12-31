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
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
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
const {
    currentMonthKey,
    getLastNMonths,
    getMonthWindow,
} = await import("../../manila")

const client = dbUrl ? new Client({ connectionString: dbUrl }) : null
if (client) await client.connect()

const createdCafes: string[] = []
const createdUsers: string[] = []
const createdBuckets: Array<{ scope: string; subjectId: string }> = []

afterEach(async () => {
    if (!client) return
    if (createdCafes.length > 0) {
        const ids = createdCafes.splice(0)
        await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [ids])
    }
    if (createdUsers.length > 0) {
        const ids = createdUsers.splice(0)
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [ids])
    }
    for (const bucket of createdBuckets.splice(0)) {
        await client.query(
            "DELETE FROM rate_limit_buckets WHERE scope = $1 AND subject_id = $2",
            [bucket.scope, bucket.subjectId],
        )
    }
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

function appWithClock(now?: Date) {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        explore: now ? { now: () => now } : undefined,
    })
}

async function getJson(
    app: ReturnType<typeof createApp>,
    path: string,
    headers: Record<string, string> = {},
) {
    const response = await app.handle(
        new Request(`http://localhost${path}`, { headers }),
    )
    const body = await response.json()
    return { response, body }
}

async function postJson(
    app: ReturnType<typeof createApp>,
    path: string,
    payload: unknown,
) {
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
        }),
    )
    return { response, body: await response.json() }
}

interface CafeInput {
    id?: string
    name?: string
    slug?: string
    thumbnail?: string | null
    description?: string | null
    city?: string
    province?: string
    region?: string
    lat?: number | null
    lng?: number | null
    isTest?: boolean
    isPublished?: boolean
    isActive?: boolean
    isHiddenGem?: boolean
    isChain?: boolean
    isHalalCertified?: boolean | null
    operatingHours?: unknown
    averageRating?: number | null
}

async function insertCafe(input: CafeInput = {}): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = input.id ?? randomUUID()
    const name = input.name ?? `Test Cafe ${id.slice(0, 8)}`
    const slug = input.slug ?? `test-cafe-${id.slice(0, 12)}`
    const thumbnail =
        input.thumbnail === undefined ? "https://cdn.test/cafe.jpg" : input.thumbnail
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, description,
            address_display, city_municipality, province, region,
            lat, lng, price_level,
            is_test, is_published, is_active, is_hidden_gem, is_chain,
            is_halal_certified, operating_hours, coffee_style
        ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, $11, $12,
            $13, $14, $15, $16, $17,
            $18, $19, $20
        )`,
        [
            id,
            name,
            slug,
            thumbnail,
            input.description ?? "A cafe for explore tests",
            `Address ${id.slice(0, 6)}`,
            input.city ?? "Makati",
            input.province ?? "Metro Manila",
            input.region ?? "NCR - National Capital Region",
            input.lat ?? null,
            input.lng ?? null,
            "mid",
            input.isTest ?? false,
            input.isPublished ?? true,
            input.isActive ?? true,
            input.isHiddenGem ?? false,
            input.isChain ?? false,
            input.isHalalCertified ?? null,
            input.operatingHours ? JSON.stringify(input.operatingHours) : null,
            "classic",
        ],
    )
    if (input.averageRating !== undefined && input.averageRating !== null) {
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, $3)
             ON CONFLICT (cafe_id) DO UPDATE
             SET average_rating = EXCLUDED.average_rating,
                 total_reviews = EXCLUDED.total_reviews`,
            [id, input.averageRating, 10],
        )
    }
    createdCafes.push(id)
    return id
}

async function insertUser(
    input: {
        name?: string
        username?: string
        image?: string | null
        isPrivate?: boolean
    } = {},
): Promise<string> {
    if (!client) throw new Error("database unavailable")
    const id = randomUUID()
    const username = input.username ?? `explore_${id.replace(/-/g, "").slice(-18)}`
    await client.query(
        `INSERT INTO "user" (id, name, email, username, image, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, $5, 'user', $6, false)`,
        [
            id,
            input.name ?? "Explore Test User",
            `explore-${id}@example.com`,
            username,
            input.image ?? null,
            input.isPrivate ?? false,
        ],
    )
    createdUsers.push(id)
    return id
}

async function closeEnoughCoordinates(): Promise<{ lat: number; lng: number }> {
    // Keep far from the Philippine catalogue so fixture results are isolated.
    const seed = randomUUID().replace(/-/g, "").slice(0, 8)
    const value = Number.parseInt(seed, 16) / 0xffffffff
    return { lat: -40 + value * 10, lng: -100 + value * 10 }
}

async function insertVisit(
    userId: string,
    cafeId: string,
    visitedAt: Date,
): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO cafe_visits (user_id, cafe_id, visited_at) VALUES ($1, $2, $3)`,
        [userId, cafeId, visitedAt],
    )
}

async function insertSnapshot(input: {
    cafeId: string
    yearMonth: string
    region: string | null
    rank: number
    score: number
    visitCount?: number
    reviewCount?: number
    avgRating?: number | null
}): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO monthly_leaderboard_snapshots
            (type, year_month, region, cafe_id, rank, score, visit_count, review_count, avg_rating)
         VALUES ('cafe', $1, $2, $3, $4, $5, $6, $7, $8)`,
        [
            input.yearMonth,
            input.region,
            input.cafeId,
            input.rank,
            input.score,
            input.visitCount ?? 0,
            input.reviewCount ?? 0,
            input.avgRating ?? null,
        ],
    )
}

async function insertUserSnapshot(input: {
    userId: string
    yearMonth: string
    region: string | null
    rank: number
    score: number
    visitCount?: number
    cafesVisited?: number
}): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO monthly_leaderboard_snapshots
            (type, year_month, region, user_id, rank, score, visit_count, cafes_visited)
         VALUES ('user', $1, $2, $3, $4, $5, $6, $7)`,
        [
            input.yearMonth,
            input.region,
            input.userId,
            input.rank,
            input.score,
            input.visitCount ?? 0,
            input.cafesVisited ?? 0,
        ],
    )
}

async function insertReview(input: {
    userId: string
    cafeId: string
    createdAt: Date
}): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
         VALUES ($1, $2, 5, 'Explores test review', 'published', $3)`,
        [input.cafeId, input.userId, input.createdAt],
    )
}

async function insertSchedule(input: {
    cafeId: string
    start: Date
    end: Date
    priority?: number
    regionContext?: string | null
    isActive?: boolean
    slotType?: string
}): Promise<void> {
    if (!client) throw new Error("database unavailable")
    await client.query(
        `INSERT INTO featured_schedules
            (cafe_id, slot_type, start_date, end_date, priority, region_context, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
            input.cafeId,
            input.slotType ?? "hero",
            input.start,
            input.end,
            input.priority ?? 0,
            input.regionContext ?? null,
            input.isActive ?? true,
        ],
    )
}

const withDb = <T>(fn: (db: Client) => Promise<T>): Promise<T> => fn(client!)

describe("explore nearby and map", () => {
    test.skipIf(dbUrl === null)(
        "nearby and map exclude Test cafes and unpublished or deactivated cafes",
        async () => {
            const { lat, lng } = await closeEnoughCoordinates()
            const published = await insertCafe({ lat, lng })
            const testCafe = await insertCafe({ lat: lat + 0.0001, lng, isTest: true })
            const unpublished = await insertCafe({ lat: lat + 0.0002, lng, isPublished: false })
            const deactivated = await insertCafe({ lat: lat + 0.0003, lng, isActive: false })
            const hiddenGem = await insertCafe({ lat: lat + 0.0004, lng, isHiddenGem: true })

            const app = appWithClock()
            const nearby = await getJson(
                app,
                `/v1/explore/nearby?lat=${lat}&lng=${lng}&radius_meters=200&limit=20`,
            )
            expect(nearby.response.status).toBe(200)
            const nearbyIds = (nearby.body as Array<{ id: string }>).map((row) => row.id)
            expect(nearbyIds).toContain(published)
            expect(nearbyIds).not.toContain(testCafe)
            expect(nearbyIds).not.toContain(unpublished)
            expect(nearbyIds).not.toContain(deactivated)

            const map = await getJson(
                app,
                `/v1/explore/map?sw_lat=${lat - 0.001}&sw_lng=${lng - 0.001}&ne_lat=${lat + 0.001}&ne_lng=${lng + 0.001}`,
            )
            expect(map.response.status).toBe(200)
            const mapIds = (map.body as Array<{ id: string }>).map((row) => row.id)
            expect(mapIds).toContain(published)
            expect(mapIds).not.toContain(testCafe)
            expect(mapIds).not.toContain(unpublished)
            expect(mapIds).not.toContain(deactivated)
            // Map hides hidden gems unless they graduate; nearby is a presence check.
            expect(mapIds).not.toContain(hiddenGem)

            // The camelCase query aliases the System's MapBounds uses work too.
            const camelMap = await getJson(
                app,
                `/v1/explore/map?swLat=${lat - 0.001}&swLng=${lng - 0.001}&neLat=${lat + 0.001}&neLng=${lng + 0.001}`,
            )
            expect(camelMap.response.status).toBe(200)
        },
    )
})

describe("explore featured", () => {
    test.skipIf(dbUrl === null)(
        "daily featured returns the active highest-priority hero schedule",
        async () => {
            const now = new Date("2026-12-19T04:00:00.000Z")
            const lower = await insertCafe({ slug: `daily-low-${randomUUID().slice(0, 8)}` })
            const higher = await insertCafe({ slug: `daily-high-${randomUUID().slice(0, 8)}` })
            await insertSchedule({
                cafeId: lower,
                start: new Date(now.getTime() - 60_000),
                end: new Date(now.getTime() + 60_000),
                priority: 10,
            })
            await insertSchedule({
                cafeId: higher,
                start: new Date(now.getTime() - 60_000),
                end: new Date(now.getTime() + 60_000),
                priority: 5000,
            })

            const app = appWithClock(now)
            const { response, body } = await getJson(app, "/v1/explore/featured/daily")
            expect(response.status).toBe(200)
            expect((body as { id: string }).id).toBe(higher)
        },
    )

    test.skipIf(dbUrl === null)(
        "location featured returns the scheduled cafe for a city and falls back to the top city cafe",
        async () => {
            const now = new Date("2026-12-19T04:00:00.000Z")
            const city = `Testville ${randomUUID().slice(0, 8)}`
            const scheduled = await insertCafe({ city })
            await insertSchedule({
                cafeId: scheduled,
                start: new Date(now.getTime() - 60_000),
                end: new Date(now.getTime() + 60_000),
                priority: 9000,
                regionContext: city,
            })

            const app = appWithClock(now)
            const scheduledResponse = await getJson(
                app,
                `/v1/explore/featured/location?city=${encodeURIComponent(city)}`,
            )
            expect(scheduledResponse.response.status).toBe(200)
            expect((scheduledResponse.body as { id: string }).id).toBe(scheduled)

            // Remove the schedule so the city's algorithmic fallback answers.
            await withDb(async (db) => {
                await db.query("DELETE FROM featured_schedules WHERE cafe_id = $1", [
                    scheduled,
                ])
            })

            const city2 = `Fallbackville ${randomUUID().slice(0, 8)}`
            const only = await insertCafe({ city: city2, averageRating: 4.9 })
            const fallbackResponse = await getJson(
                app,
                `/v1/explore/featured/location?city=${encodeURIComponent(city2)}`,
            )
            expect(fallbackResponse.response.status).toBe(200)
            expect((fallbackResponse.body as { id: string }).id).toBe(only)
        },
    )

    test.skipIf(dbUrl === null)(
        "a location-featured query with no city or region returns null",
        async () => {
            const { response, body } = await getJson(
                appWithClock(),
                "/v1/explore/featured/location",
            )
            expect(response.status).toBe(200)
            expect(body).toBeNull()
        },
    )
})

describe("explore leaderboards", () => {
    test.skipIf(dbUrl === null)(
        "current month is computed live and only counts visits inside the Manila month",
        async () => {
            const now = new Date()
            const region = `Test Region ${randomUUID()}`
            const cafeId = await insertCafe({ region })
            const userId = await insertUser()

            const monthWindow = getMonthWindow(currentMonthKey(now))!
            const previousMonthKey = getLastNMonths(2, now)[1]!
            const previousWindow = getMonthWindow(previousMonthKey)!

            // 00:30 Manila on the 1st of this month (in current month) and
            // 23:30 Manila on the last day of last month (in previous month).
            await insertVisit(
                userId,
                cafeId,
                new Date(monthWindow.startUtc.getTime() + 30 * 60 * 1000),
            )
            await insertVisit(
                userId,
                cafeId,
                new Date(monthWindow.startUtc.getTime() - 30 * 60 * 1000),
            )

            const app = appWithClock(now)
            const current = await getJson(
                app,
                `/v1/explore/leaderboards/cafes?region=${encodeURIComponent(region)}`,
            )
            expect(current.response.status).toBe(200)
            const currentBody = current.body as {
                leaderboard: Array<Record<string, unknown>>
                selectedMonth: string
                region: string
            }
            expect(currentBody.selectedMonth).toBe(currentMonthKey(now))
            expect(currentBody.region).toBe(region)
            expect(currentBody.leaderboard).toHaveLength(1)
            expect(currentBody.leaderboard[0]).toMatchObject({
                rank: 1,
                cafeId,
                score: 5,
                visitCount: 1,
                reviewCount: 0,
                avgRating: null,
                nationwideRank: 1,
            })

            const previous = await getJson(
                app,
                `/v1/explore/leaderboards/cafes?region=${encodeURIComponent(region)}&year_month=${previousMonthKey}`,
            )
            expect(previous.response.status).toBe(200)
            const previousBody = previous.body as {
                leaderboard: Array<Record<string, unknown>>
                selectedMonth: string
            }
            expect(previousBody.selectedMonth).toBe(previousMonthKey)
            expect(previousBody.leaderboard).toHaveLength(1)
            expect(previousBody.leaderboard[0]).toMatchObject({
                cafeId,
                visitCount: 1,
                score: 5,
            })
            expect(previousWindow.endUtc.getTime()).toBe(monthWindow.startUtc.getTime())
        },
    )

    test.skipIf(dbUrl === null)(
        "past month reads the stored snapshot, excludes a Test cafe from it, and ignores live activity",
        async () => {
            const now = new Date()
            const region = `Snapshot Region ${randomUUID()}`
            const pastMonth = getLastNMonths(2, now)[1]!
            const visited = await insertCafe({ region, thumbnail: null })
            const testCafe = await insertCafe({ region, isTest: true })
            const userId = await insertUser()

            await insertSnapshot({
                cafeId: visited,
                yearMonth: pastMonth,
                region,
                rank: 1,
                score: 432,
                visitCount: 7,
                reviewCount: 3,
                avgRating: 4.5,
            })
            await insertSnapshot({
                cafeId: testCafe,
                yearMonth: pastMonth,
                region,
                rank: 2,
                score: 999,
                visitCount: 1,
            })

            // Current-month activity must not alter the frozen past snapshot.
            const currentWindow = getMonthWindow(currentMonthKey(now))!
            await insertVisit(
                userId,
                visited,
                new Date(currentWindow.startUtc.getTime() + 60_000),
            )

            const app = appWithClock(now)
            const { response, body } = await getJson(
                app,
                `/v1/explore/leaderboards/cafes?region=${encodeURIComponent(region)}&year_month=${pastMonth}`,
            )
            expect(response.status).toBe(200)
            const leaderboard = (
                body as { leaderboard: Array<Record<string, unknown>> }
            ).leaderboard
            expect(leaderboard).toHaveLength(1)
            expect(leaderboard[0]).toMatchObject({
                rank: 1,
                cafeId: visited,
                score: 432,
                visitCount: 7,
                reviewCount: 3,
                avgRating: 4.5,
                thumbnail: "placeholder",
            })
            expect(leaderboard.map((entry) => entry.cafeId)).not.toContain(testCafe)
        },
    )
})

describe("explore user leaderboards", () => {
    const USER_ENTRY_KEYS = [
        "avatarUrl",
        "cafesVisited",
        "displayName",
        "is_supporter",
        "rank",
        "score",
        "userId",
        "username",
        "visitCount",
    ]

    test.skipIf(dbUrl === null)(
        "the current Manila month computes live and reports the live month as selectedMonth",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const region = `User Live Region ${randomUUID()}`
            const cafeId = await insertCafe({ region })
            const username = `live_${randomUUID().replace(/-/g, "").slice(-12)}`
            const userId = await insertUser({
                name: "Live User",
                username,
                image: "https://cdn.test/live-user.png",
            })
            await insertVisit(userId, cafeId, new Date("2026-12-12T02:00:00.000Z"))

            const app = appWithClock(now)
            const { response, body } = await getJson(
                app,
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(region)}`,
            )
            expect(response.status).toBe(200)
            const payload = body as {
                leaderboard: Array<Record<string, unknown>>
                selectedMonth: string
                region: string
            }
            expect(payload.selectedMonth).toBe("2026-12")
            expect(payload.region).toBe(region)
            expect(Object.keys(payload).sort()).toEqual([
                "leaderboard",
                "region",
                "selectedMonth",
            ])
            expect(payload.leaderboard).toHaveLength(1)
            expect(payload.leaderboard[0]).toEqual({
                rank: 1,
                userId,
                username,
                displayName: "Live User",
                avatarUrl: "https://cdn.test/live-user.png",
                is_supporter: false,
                score: 4,
                visitCount: 1,
                cafesVisited: 1,
            })
            expect(Object.keys(payload.leaderboard[0]!).sort()).toEqual(USER_ENTRY_KEYS)
        },
    )

    test.skipIf(dbUrl === null)(
        "a past month with an existing user snapshot reads the snapshot; a past month without one falls back to live historical computation",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const snapshotRegion = `User Snapshot Region ${randomUUID()}`
            const snapshotCafe = await insertCafe({ region: snapshotRegion })
            const snapshotUsername = `snap_${randomUUID().replace(/-/g, "").slice(-12)}`
            const snapshotUserId = await insertUser({
                name: "Snapshot User",
                username: snapshotUsername,
                image: "https://cdn.test/snapshot-user.png",
            })
            // Live activity for the same past month must not override the frozen snapshot.
            await insertVisit(
                snapshotUserId,
                snapshotCafe,
                new Date("2026-11-10T02:00:00.000Z"),
            )
            await insertUserSnapshot({
                userId: snapshotUserId,
                yearMonth: "2026-11",
                region: snapshotRegion,
                rank: 1,
                score: 432,
                visitCount: 7,
                cafesVisited: 4,
            })

            const app = appWithClock(now)
            const snapshotResponse = await getJson(
                app,
                `/v1/explore/leaderboards/users?year_month=2026-11&region=${encodeURIComponent(snapshotRegion)}`,
            )
            expect(snapshotResponse.response.status).toBe(200)
            const snapshotPayload = snapshotResponse.body as {
                leaderboard: Array<Record<string, unknown>>
                selectedMonth: string
                region: string
            }
            expect(snapshotPayload.selectedMonth).toBe("2026-11")
            expect(snapshotPayload.region).toBe(snapshotRegion)
            expect(snapshotPayload.leaderboard).toHaveLength(1)
            expect(snapshotPayload.leaderboard[0]).toEqual({
                rank: 1,
                userId: snapshotUserId,
                username: snapshotUsername,
                displayName: "Snapshot User",
                avatarUrl: "https://cdn.test/snapshot-user.png",
                is_supporter: false,
                score: 432,
                visitCount: 7,
                cafesVisited: 4,
            })
            expect(Object.keys(snapshotPayload.leaderboard[0]!).sort()).toEqual(
                USER_ENTRY_KEYS,
            )

            const fallbackRegion = `User Fallback Region ${randomUUID()}`
            const fallbackCafe = await insertCafe({ region: fallbackRegion })
            const fallbackUserId = await insertUser({ name: "Fallback User" })
            await insertVisit(
                fallbackUserId,
                fallbackCafe,
                new Date("2026-11-11T02:00:00.000Z"),
            )

            const fallbackResponse = await getJson(
                app,
                `/v1/explore/leaderboards/users?year_month=2026-11&region=${encodeURIComponent(fallbackRegion)}`,
            )
            expect(fallbackResponse.response.status).toBe(200)
            const fallbackPayload = fallbackResponse.body as {
                leaderboard: Array<Record<string, unknown>>
                selectedMonth: string
            }
            expect(fallbackPayload.selectedMonth).toBe("2026-11")
            expect(fallbackPayload.leaderboard).toHaveLength(1)
            expect(fallbackPayload.leaderboard[0]).toMatchObject({
                rank: 1,
                userId: fallbackUserId,
                displayName: "Fallback User",
                is_supporter: false,
                score: 4,
                visitCount: 1,
                cafesVisited: 1,
            })
            expect(Object.keys(fallbackPayload.leaderboard[0]!).sort()).toEqual(
                USER_ENTRY_KEYS,
            )
        },
    )

    test.skipIf(dbUrl === null)(
        "private profiles never appear on the public Top Users leaderboard (live or snapshot)",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const liveRegion = `User Privacy Live ${randomUUID()}`
            const liveCafe = await insertCafe({ region: liveRegion })
            const privateLiveId = await insertUser({
                name: "Private Live",
                isPrivate: true,
            })
            const publicLiveId = await insertUser({ name: "Public Live" })
            await insertVisit(
                privateLiveId,
                liveCafe,
                new Date("2026-12-12T02:00:00.000Z"),
            )
            await insertVisit(
                publicLiveId,
                liveCafe,
                new Date("2026-12-12T03:00:00.000Z"),
            )
            // Give the private user extra standing so it would rank above the public user if it leaked.
            await insertReview({
                userId: privateLiveId,
                cafeId: liveCafe,
                createdAt: new Date("2026-12-12T04:00:00.000Z"),
            })

            const app = appWithClock(now)
            const live = await getJson(
                app,
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(liveRegion)}`,
            )
            expect(live.response.status).toBe(200)
            const livePayload = live.body as {
                leaderboard: Array<Record<string, unknown>>
            }
            const liveIds = livePayload.leaderboard.map((entry) => entry.userId)
            expect(liveIds).toContain(publicLiveId)
            expect(liveIds).not.toContain(privateLiveId)
            expect(JSON.stringify(live.body)).not.toContain("Private Live")

            const snapshotRegion = `User Privacy Snapshot ${randomUUID()}`
            const privateSnapUsername = `privsnap_${randomUUID().replace(/-/g, "").slice(-10)}`
            const privateSnapId = await insertUser({
                name: "Private Snap",
                username: privateSnapUsername,
                isPrivate: true,
            })
            const publicSnapId = await insertUser({ name: "Public Snap" })
            await insertUserSnapshot({
                userId: privateSnapId,
                yearMonth: "2026-11",
                region: snapshotRegion,
                rank: 1,
                score: 500,
                visitCount: 9,
                cafesVisited: 5,
            })
            await insertUserSnapshot({
                userId: publicSnapId,
                yearMonth: "2026-11",
                region: snapshotRegion,
                rank: 2,
                score: 120,
                visitCount: 4,
                cafesVisited: 2,
            })

            const snapshot = await getJson(
                app,
                `/v1/explore/leaderboards/users?year_month=2026-11&region=${encodeURIComponent(snapshotRegion)}`,
            )
            expect(snapshot.response.status).toBe(200)
            const snapshotPayload = snapshot.body as {
                leaderboard: Array<Record<string, unknown>>
            }
            const snapshotIds = snapshotPayload.leaderboard.map(
                (entry) => entry.userId,
            )
            expect(snapshotIds).toContain(publicSnapId)
            expect(snapshotIds).not.toContain(privateSnapId)
            expect(JSON.stringify(snapshot.body)).not.toContain("Private Snap")
            expect(JSON.stringify(snapshot.body)).not.toContain(
                privateSnapUsername,
            )
        },
    )

    test.skipIf(dbUrl === null)(
        "a missing or future month clamps to the current Manila month",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const region = `User Clamp Region ${randomUUID()}`
            const app = appWithClock(now)

            const missing = await getJson(
                app,
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(region)}`,
            )
            expect(missing.response.status).toBe(200)
            expect((missing.body as { selectedMonth: string }).selectedMonth).toBe(
                "2026-12",
            )

            const future = await getJson(
                app,
                `/v1/explore/leaderboards/users?year_month=2027-01&region=${encodeURIComponent(region)}`,
            )
            expect(future.response.status).toBe(200)
            expect((future.body as { selectedMonth: string }).selectedMonth).toBe(
                "2026-12",
            )
        },
    )

    test.skipIf(dbUrl === null)(
        "equal scores dense-rank as 1, 1, 2 matching the cafe leaderboard tie semantics",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const region = `User Tie Region ${randomUUID()}`
            const cafeId = await insertCafe({ region })
            const tiedA = await insertUser({
                name: "Tied A",
                username: `tiea_${randomUUID().replace(/-/g, "").slice(-10)}`,
            })
            const tiedB = await insertUser({
                name: "Tied B",
                username: `tieb_${randomUUID().replace(/-/g, "").slice(-10)}`,
            })
            const third = await insertUser({
                name: "Third User",
                username: `tiec_${randomUUID().replace(/-/g, "").slice(-10)}`,
            })
            await insertVisit(tiedA, cafeId, new Date("2026-12-10T02:00:00.000Z"))
            await insertVisit(tiedB, cafeId, new Date("2026-12-10T02:00:00.000Z"))
            await insertVisit(third, cafeId, new Date("2026-12-10T02:00:00.000Z"))
            await insertReview({
                userId: tiedA,
                cafeId,
                createdAt: new Date("2026-12-10T03:00:00.000Z"),
            })
            await insertReview({
                userId: tiedB,
                cafeId,
                createdAt: new Date("2026-12-10T03:00:00.000Z"),
            })

            const app = appWithClock(now)
            const { response, body } = await getJson(
                app,
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(region)}`,
            )
            expect(response.status).toBe(200)
            const leaderboard = (
                body as { leaderboard: Array<{ rank: number; score: number; userId: string }> }
            ).leaderboard
            expect(leaderboard.map((entry) => entry.score)).toEqual([9, 9, 4])
            expect(leaderboard.map((entry) => entry.rank)).toEqual([1, 1, 2])
            expect(
                leaderboard.slice(0, 2).map((entry) => entry.userId).sort(),
            ).toEqual([tiedA, tiedB].sort())
            expect(leaderboard[2]!.userId).toBe(third)
        },
    )

    test.skipIf(dbUrl === null)(
        "region filters to that region's slice; region omitted returns the nationwide board",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const regionA = `User Region A ${randomUUID()}`
            const regionB = `User Region B ${randomUUID()}`
            const cafeA = await insertCafe({ region: regionA })
            const cafeB = await insertCafe({ region: regionB })
            const userA = await insertUser({ name: "Region A User" })
            const userB = await insertUser({ name: "Region B User" })
            await insertVisit(userA, cafeA, new Date("2026-12-12T02:00:00.000Z"))
            await insertVisit(userB, cafeB, new Date("2026-12-12T02:00:00.000Z"))

            const app = appWithClock(now)
            const { response, body } = await getJson(
                app,
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(regionA)}`,
            )
            expect(response.status).toBe(200)
            const filteredIds = (
                body as { leaderboard: Array<{ userId: string }> }
            ).leaderboard.map((entry) => entry.userId)
            expect(filteredIds).toContain(userA)
            expect(filteredIds).not.toContain(userB)

            const nationalUser = await insertUser({ name: "Nationwide User" })
            const regionalOnly = await insertUser({ name: "Regional Only User" })
            await insertUserSnapshot({
                userId: nationalUser,
                yearMonth: "2026-07",
                region: null,
                rank: 1,
                score: 100,
                visitCount: 2,
                cafesVisited: 1,
            })
            await insertUserSnapshot({
                userId: regionalOnly,
                yearMonth: "2026-07",
                region: regionA,
                rank: 1,
                score: 999,
                visitCount: 9,
                cafesVisited: 8,
            })

            const nationwide = await getJson(
                app,
                "/v1/explore/leaderboards/users?year_month=2026-07",
            )
            expect(nationwide.response.status).toBe(200)
            const nationwideBody = nationwide.body as {
                leaderboard: Array<{ userId: string; score: number }>
                selectedMonth: string
                region: string | null
            }
            expect(nationwideBody.selectedMonth).toBe("2026-07")
            expect(nationwideBody.region).toBeNull()
            const nationwideIds = nationwideBody.leaderboard.map(
                (entry) => entry.userId,
            )
            expect(nationwideIds).toContain(nationalUser)
            expect(nationwideIds).not.toContain(regionalOnly)
        },
    )

    test.skipIf(dbUrl === null)(
        "limit clamps to 1-100 and defaults to 20",
        async () => {
            const now = new Date("2026-12-15T04:00:00.000Z")
            const region = `User Limit Region ${randomUUID()}`
            const count = 105
            const ids = Array.from({ length: count }, () => randomUUID())
            const names = ids.map((_, index) => `Bulk User ${index}`)
            const emails = ids.map((id, index) => `bulk-${index}-${id}@example.test`)
            const usernames = ids.map(
                (id, index) => `bulk_${index}_${id.replace(/-/g, "").slice(-10)}`,
            )
            await client!.query(
                `INSERT INTO "user" (id, name, email, username, role, is_private, profile_completed)
                 SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[])
                    AS t(id, name, email, username),
                    (SELECT 'user'::text, false, false)`,
                [ids, names, emails, usernames],
            )
            createdUsers.push(...ids)
            await client!.query(
                `INSERT INTO monthly_leaderboard_snapshots
                    (type, year_month, region, user_id, rank, score, visit_count, cafes_visited)
                 SELECT 'user', $1, $2, t.id, t.rank, t.score, 1, 1
                 FROM unnest($3::uuid[], $4::int[], $5::int[]) AS t(id, rank, score)`,
                [
                    "2026-08",
                    region,
                    ids,
                    ids.map((_, index) => index + 1),
                    ids.map((_, index) => count - index),
                ],
            )

            const app = appWithClock(now)
            const base = `/v1/explore/leaderboards/users?year_month=2026-08&region=${encodeURIComponent(region)}`

            const defaultPage = await getJson(app, base)
            expect(defaultPage.response.status).toBe(200)
            expect(
                (defaultPage.body as { leaderboard: unknown[] }).leaderboard,
            ).toHaveLength(20)

            const upper = await getJson(app, `${base}&limit=500`)
            expect(upper.response.status).toBe(200)
            expect((upper.body as { leaderboard: unknown[] }).leaderboard).toHaveLength(
                100,
            )

            const lower = await getJson(app, `${base}&limit=0`)
            expect(lower.response.status).toBe(200)
            expect((lower.body as { leaderboard: unknown[] }).leaderboard).toHaveLength(
                1,
            )
        },
    )

    test("the OpenAPI document gains the top-users route", async () => {
        const { buildOpenApiDocument } = await import("../../openapi")
        const document = buildOpenApiDocument(createApp()) as {
            paths: Record<string, Record<string, { parameters?: Array<{ name: string }> }>>
        }
        const operation = document.paths["/v1/explore/leaderboards/users"]?.get
        expect(operation).toBeDefined()
        const parameterNames = (operation?.parameters ?? []).map(
            (parameter) => parameter.name,
        )
        expect(parameterNames).toEqual(
            expect.arrayContaining(["region", "limit", "year_month", "month"]),
        )
    })
})

const CAFE_CARD_KEYS = [
    "id",
    "name",
    "slug",
    "thumbnail",
    "gallery",
    "description",
    "address_display",
    "area",
    "city_municipality",
    "province",
    "region",
    "lat",
    "lng",
    "price_level",
    "coffee_style",
    "roaster",
    "brew_methods",
    "specialty",
    "milk_options",
    "tags",
    "operating_hours",
    "socials",
    "phone",
    "email",
    "website_url",
    "payment_methods",
    "has_wifi",
    "has_smoking",
    "has_sockets",
    "has_aircon",
    "has_parking",
    "has_outdoor_seating",
    "has_indoor_seating",
    "has_restroom",
    "has_bidet",
    "has_non_dairy",
    "has_decaf",
    "is_pet_friendly",
    "is_work_friendly",
    "serves_food",
    "is_active",
    "is_published",
    "is_verified",
    "is_claimed",
    "owner_ids",
    "contributor_id",
    "featured_until",
    "is_hidden_gem",
    "finding_hint",
    "is_chain",
    "is_halal_certified",
    "straw_type",
    "straw_type_other",
    "created_at",
    "updated_at",
    "average_rating",
    "total_reviews",
].sort()

describe("city landing listing", () => {
    test.skipIf(dbUrl === null)(
        "matches on both city and province, includes hidden gems, and hides Test and unpublished cafes",
        async () => {
            const city = `Landingville ${randomUUID().slice(0, 8)}`
            const province = `Test Province ${randomUUID().slice(0, 8)}`
            const published = await insertCafe({ city, province })
            const hiddenGem = await insertCafe({
                city,
                province,
                isHiddenGem: true,
            })
            const otherCity = await insertCafe({
                city: `Elsewhere ${randomUUID().slice(0, 8)}`,
                province,
            })
            const testCafe = await insertCafe({ city, province, isTest: true })
            const unpublished = await insertCafe({ city, province, isPublished: false })

            const app = appWithClock()
            const { response, body } = await getJson(
                app,
                `/v1/cafes/locations/${encodeURIComponent(province)}/${encodeURIComponent(city)}`,
            )
            expect(response.status).toBe(200)
            const ids = (body as Array<{ id: string }>).map((row) => row.id)
            expect(ids).toContain(published)
            expect(ids).toContain(hiddenGem)
            expect(ids).not.toContain(otherCity)
            expect(ids).not.toContain(testCafe)
            expect(ids).not.toContain(unpublished)

            for (const row of body as Array<{ city_municipality: string; province: string }>) {
                expect(row.city_municipality.toLowerCase()).toContain(city.toLowerCase())
                expect(row.province.toLowerCase()).toContain(province.toLowerCase())
            }

            // Slug segments from the website route resolve the same way.
            const sluggedProvince = province.toLowerCase().replace(/\s+/g, "-")
            const sluggedCity = city.toLowerCase().replace(/\s+/g, "-")
            const slugged = await getJson(
                app,
                `/v1/cafes/locations/${sluggedProvince}/${sluggedCity}`,
            )
            expect(slugged.response.status).toBe(200)
            expect((slugged.body as Array<{ id: string }>).map((row) => row.id)).toContain(
                published,
            )
        },
    )

    test.skipIf(dbUrl === null)(
        "cagayan-de-oro and cagayan-de-oro-city return identical cafe sets containing both stored spellings",
        async () => {
            const province = "Misamis Oriental"
            const withoutCity = await insertCafe({
                city: "Cagayan de Oro",
                province,
            })
            const withCity = await insertCafe({
                city: "Cagayan de Oro City",
                province,
            })
            const substringCity = await insertCafe({
                city: "Cagayan de Oro Heights",
                province,
            })
            const hiddenGem = await insertCafe({
                city: "Cagayan de Oro",
                province,
                isHiddenGem: true,
            })
            const testCafe = await insertCafe({
                city: "Cagayan de Oro City",
                province,
                isTest: true,
            })
            const unpublished = await insertCafe({
                city: "Cagayan de Oro",
                province,
                isPublished: false,
            })
            const inactive = await insertCafe({
                city: "Cagayan de Oro City",
                province,
                isActive: false,
            })

            const app = appWithClock()
            const short = await getJson(
                app,
                "/v1/cafes/locations/misamis-oriental/cagayan-de-oro",
            )
            const long = await getJson(
                app,
                "/v1/cafes/locations/misamis-oriental/cagayan-de-oro-city",
            )
            expect(short.response.status).toBe(200)
            expect(long.response.status).toBe(200)

            const shortRows = short.body as Array<Record<string, unknown> & { id: string }>
            const longRows = long.body as Array<Record<string, unknown> & { id: string }>
            const shortIds = shortRows.map((row) => row.id).sort()
            const longIds = longRows.map((row) => row.id).sort()

            expect(shortIds).toEqual(longIds)
            expect(shortIds).toContain(withoutCity)
            expect(shortIds).toContain(withCity)
            expect(shortIds).toContain(hiddenGem)
            expect(shortIds).not.toContain(substringCity)
            expect(shortIds).not.toContain(testCafe)
            expect(shortIds).not.toContain(unpublished)
            expect(shortIds).not.toContain(inactive)
            expect(
                new Set(
                    shortRows
                        .filter(
                            (row) =>
                                row.id === withoutCity || row.id === withCity,
                        )
                        .map((row) => row.city_municipality),
                ),
            ).toEqual(new Set(["Cagayan de Oro", "Cagayan de Oro City"]))

            for (const row of shortRows) {
                expect(Object.keys(row).sort()).toEqual(CAFE_CARD_KEYS)
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "a city whose name only contains another city's name as a substring is not merged into it",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const province = `Substring Province ${suffix}`
            const bago = await insertCafe({ city: "Bago", province })
            await insertCafe({ city: "Bagong", province })

            const sluggedProvince = province.toLowerCase().replace(/\s+/g, "-")
            const { response, body } = await getJson(
                appWithClock(),
                `/v1/cafes/locations/${sluggedProvince}/bago`,
            )
            expect(response.status).toBe(200)
            expect(
                (body as Array<{ id: string }>).map((row) => row.id),
            ).toEqual([bago])
        },
    )
})

describe("hidden gems", () => {
    test.skipIf(dbUrl === null)(
        "returns hidden-gem stats and current/previous month unique visitors",
        async () => {
            const now = new Date()
            const userId = await insertUser()
            const slug = `hidden-gem-${randomUUID().slice(0, 10)}`
            const cafeId = await insertCafe({
                slug,
                isHiddenGem: true,
                isPublished: true,
            })
            const currentWindow = getMonthWindow(currentMonthKey(now))!
            const previousWindow = getMonthWindow(getLastNMonths(2, now)[1]!)!
            await insertVisit(
                userId,
                cafeId,
                new Date(currentWindow.startUtc.getTime() + 60_000),
            )
            await insertVisit(
                userId,
                cafeId,
                new Date(previousWindow.startUtc.getTime() + 60_000),
            )

            const app = appWithClock(now)
            const { response, body } = await getJson(
                app,
                `/v1/explore/hidden-gems/${slug}`,
            )
            expect(response.status).toBe(200)
            expect(body).toMatchObject({
                isHiddenGem: true,
                currentMonthVisitors: 1,
                previousMonthVisitors: 1,
            })
        },
    )

    test.skipIf(dbUrl === null)(
        "a missing or Test cafe hidden gem returns not_found",
        async () => {
            const slug = `hidden-test-${randomUUID().slice(0, 10)}`
            await insertCafe({ slug, isTest: true, isHiddenGem: true })
            const { response, body } = await getJson(
                appWithClock(),
                `/v1/explore/hidden-gems/${slug}`,
            )
            expect(response.status).toBe(404)
            expect((body as { error: { code: string } }).error.code).toBe("not_found")
        },
    )
})

describe("locations and weather feeds", () => {
    test("location tree returns Philippine regions, provinces and cities", async () => {
        const { response, body } = await getJson(
            appWithClock(),
            "/v1/explore/locations",
        )
        expect(response.status).toBe(200)
        const regions = (body as { regions: Array<{ name: string; provinces: Array<{ name: string; cities: string[] }> }> }).regions
        expect(regions.length).toBeGreaterThan(10)
        const ncr = regions.find((region) => region.name.includes("National Capital"))
        expect(ncr?.provinces[0]?.name).toBe("Metro Manila")
        expect(ncr?.provinces[0]?.cities).toContain("Makati")
    })

    test.skipIf(dbUrl === null)(
        "reverse geocoding returns the matched Philippine region, province and city",
        async () => {
            const originalFetch = globalThis.fetch
            const subject = `rv-${randomUUID()}`
            createdBuckets.push({ scope: "explore-reverse-geocode", subjectId: subject })
            globalThis.fetch = (async () =>
                new Response(
                    JSON.stringify({
                        display_name: "Makati, Metro Manila, Philippines",
                        address: {
                            city: "Makati",
                            state: "Metro Manila",
                            country: "Philippines",
                        },
                    }),
                    { headers: { "content-type": "application/json" } },
                )) as unknown as typeof fetch
            try {
                const { response, body } = await getJson(
                    appWithClock(),
                    "/v1/explore/locations/reverse?lat=14.5547&lng=121.0244",
                    { "cf-connecting-ip": subject },
                )
                expect(response.status).toBe(200)
                expect(response.headers.get("ratelimit-limit")).toBe("30")
                expect(body).toMatchObject({
                    success: true,
                    data: {
                        region: "NCR - National Capital Region",
                        province: "Metro Manila",
                        city: "Makati",
                    },
                })
            } finally {
                globalThis.fetch = originalFetch
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "reverse geocoding degrades to a failed result when the provider is unavailable",
        async () => {
            const originalFetch = globalThis.fetch
            const subject = `rvfail-${randomUUID()}`
            createdBuckets.push({ scope: "explore-reverse-geocode", subjectId: subject })
            globalThis.fetch = (async () => {
                throw new Error("upstream down")
            }) as unknown as typeof fetch
            try {
                const { response, body } = await getJson(
                    appWithClock(),
                    "/v1/explore/locations/reverse?lat=14.5547&lng=121.0244",
                    { "cf-connecting-ip": subject },
                )
                expect(response.status).toBe(200)
                expect(body).toMatchObject({ success: false })
            } finally {
                globalThis.fetch = originalFetch
            }
        },
    )

    test.skipIf(dbUrl === null)(
        "from-ip reads CF-Connecting-IP only and never produces a presence/visit token",
        async () => {
            const originalFetch = globalThis.fetch
            const ip = `203.0.113.${Math.floor(Math.random() * 200) + 20}`
            const subject = ip
            createdBuckets.push({
                scope: "explore-locations-from-ip",
                subjectId: subject,
            })
            const requestedUrls: string[] = []
            globalThis.fetch = (async (input: string | URL | Request) => {
                requestedUrls.push(String(input))
                return new Response(
                    JSON.stringify({
                        status: "success",
                        city: "Makati",
                        regionName: "Metro Manila",
                        lat: 14.55,
                        lon: 121.02,
                    }),
                    { headers: { "content-type": "application/json" } },
                )
            }) as unknown as typeof fetch
            try {
                const before = await client!.query<{ count: string }>(
                    "SELECT count(*) AS count FROM cafe_visits",
                )
                const { response, body } = await getJson(
                    appWithClock(),
                    "/v1/explore/locations/from-ip",
                    {
                        "cf-connecting-ip": ip,
                        "x-forwarded-for": "198.51.100.77",
                    },
                )
                expect(response.status).toBe(200)
                expect(body).toEqual({
                    city: "Makati",
                    region: "Metro Manila",
                    lat: 14.55,
                    lng: 121.02,
                })
                expect(requestedUrls[0]).toContain(encodeURIComponent(ip))
                expect(requestedUrls[0]).not.toContain("198.51.100.77")
                const keys = Object.keys(body as Record<string, unknown>)
                expect(keys.some((key) => /visit|token|presence/i.test(key))).toBe(false)
                const after = await client!.query<{ count: string }>(
                    "SELECT count(*) AS count FROM cafe_visits",
                )
                expect(after.rows[0]?.count).toBe(before.rows[0]?.count)
            } finally {
                globalThis.fetch = originalFetch
            }
        },
    )

    test("parse-maps-url extracts coordinates from a full Google Maps URL", async () => {
        const { response, body } = await postJson(
            appWithClock(),
            "/v1/explore/locations/parse-maps-url",
            { url: "https://maps.google.com/?q=14.5547,121.0244" },
        )
        expect(response.status).toBe(200)
        expect(body).toEqual({ lat: 14.5547, lng: 121.0244 })
    })

    test("weather returns the conditions the Surprise Me roll needs", async () => {
        const originalFetch = globalThis.fetch
        const requestedUrls: string[] = []
        globalThis.fetch = (async (input: string | URL | Request) => {
            requestedUrls.push(String(input))
            return new Response(
                JSON.stringify({
                    current_condition: [
                        {
                            temp_C: "32",
                            FeelsLikeC: "36",
                            humidity: "70",
                            precipMM: "0.0",
                            weatherDesc: [{ value: "Partly cloudy" }],
                            weatherCode: "116",
                        },
                    ],
                }),
                { headers: { "content-type": "application/json" } },
            )
        }) as unknown as typeof fetch
        try {
            const { response, body } = await getJson(
                appWithClock(),
                "/v1/explore/weather?lat=14.5547&lng=121.0244",
            )
            expect(response.status).toBe(200)
            expect(body).toEqual({
                weather: {
                    tempC: 32,
                    feelsLikeC: 36,
                    humidity: 70,
                    precipMM: 0,
                    condition: "Partly cloudy",
                    weatherCode: 116,
                },
                label: "32°C · Partly cloudy",
            })
            expect(requestedUrls[0]).toContain("14.5500,121.0000")
        } finally {
            globalThis.fetch = originalFetch
        }
    })

    test("a cafe with no weather still answers with null conditions", async () => {
        const originalFetch = globalThis.fetch
        globalThis.fetch = (async () => {
            throw new Error("wttr down")
        }) as unknown as typeof fetch
        try {
            const { response, body } = await getJson(
                appWithClock(),
                "/v1/explore/weather?lat=10.1234&lng=123.5678",
            )
            expect(response.status).toBe(200)
            expect(body).toEqual({ weather: null, label: null })
        } finally {
            globalThis.fetch = originalFetch
        }
    })
})
