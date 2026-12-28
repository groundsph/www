import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function rootEnvDatabaseUrl(): string | null {
    const envPath = path.resolve(import.meta.dir, "../../../../.env.local")
    if (!existsSync(envPath)) return null
    const raw = readFileSync(envPath, "utf8")
    return /^DATABASE_URL\s*=\s*"?([^"\n]+)"?/m.exec(raw)?.[1]?.trim() || null
}

async function reachableDatabaseUrl(): Promise<string | null> {
    const candidate = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? rootEnvDatabaseUrl()
    if (!candidate) return null
    try {
        const name = new URL(candidate).pathname.replace(/^\//, "")
        if (name === "groundsph" || !name) return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT id, username, is_private FROM \"user\" LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await reachableDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../../app")

// Non-literal specifiers: the website has its own type check and dependencies, so the
// API's must not follow these imports. They load only when the database tests run.
const websiteProfileActions: string = "@/app/api/actions/profile"
const websiteContributionActions: string = "@/app/api/actions/contributions"

interface WebsiteProfileActions {
    getFullProfileData(
        userId: string,
        viewerId: string,
    ): Promise<{
        allBadges: Array<Record<string, unknown> & { id: string }>
        profile: { badges: Array<{ badge_id: string; awarded_at: string | null }> }
        passportCafes: {
            visited: Array<{
                slug: string
                thumbnail: string | null
                badge_stamp_url: string | null
                visited_at: string
                visitCount: number
            }>
            favorites: Array<{ slug: string }>
            wishlist: Array<{ slug: string }>
        }
    }>
}

interface WebsiteContributionActions {
    getUserContributions(userId: string): Promise<Array<{ action_type: string }>>
}

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown>; retryable: boolean }
    request_id: string
    server_time: string
}

function errorEnvelope(body: unknown): ErrorEnvelope["error"] {
    return (body as ErrorEnvelope).error
}

function sessionFor(userId: string, name = "Test User") {
    return {
        id: `session-${userId}`,
        userId,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        user: { id: userId, email: `${userId}@example.com`, name, image: null },
    }
}

function cookie(userId: string): string {
    return `better-auth.session_token=token-${userId}`
}

function makeApp() {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const raw = request.headers.get("cookie") ?? ""
                const match = raw.match(/better-auth\.session_token=token-([^;]+)/)
                if (!match) return null
                return sessionFor(match[1]!)
            },
        },
    })
}

async function request(
    app: ReturnType<typeof makeApp>,
    pathname: string,
    options: { userId?: string; headers?: Record<string, string> } = {},
) {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.userId) headers.cookie = cookie(options.userId)
    return app.handle(new Request(`http://localhost${pathname}`, { headers }))
}

const userIds: string[] = []
const badgeIds: string[] = []
const cafeIds: string[] = []

const fixtureClient =
    databaseUrl === null ? null : new Client({ connectionString: databaseUrl })
if (fixtureClient) await fixtureClient.connect()

afterAll(async () => {
    await fixtureClient?.end().catch(() => {})
})

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    if (!fixtureClient) throw new Error("test database is unavailable")
    return fn(fixtureClient)
}

async function insertUser(input: {
    username?: string
    name?: string
    isPrivate?: boolean
    bio?: string
    role?: string
    dietaryAllergens?: string[]
    image?: string | null
} = {}): Promise<{ id: string; username: string }> {
    const id = randomUUID()
    const username = input.username ?? `u_${id.replace(/-/g, "").slice(-16)}`
    const name = input.name ?? `Name ${username}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user"
                (id, name, email, username, role, is_private, bio, image, dietary_allergens, profile_completed)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`,
            [
                id,
                name,
                `${id}@example.com`,
                username,
                input.role ?? "user",
                input.isPrivate ?? false,
                input.bio ?? "Coffee explorer",
                input.image ?? null,
                input.dietaryAllergens ?? null,
            ],
        )
    })
    userIds.push(id)
    return { id, username }
}

async function insertCafe(options: { isTest?: boolean; isPublished?: boolean; isActive?: boolean } = {}): Promise<{
    id: string
    slug: string
    name: string
}> {
    const id = randomUUID()
    const slug = `cafe-${id.replace(/-/g, "").slice(-12)}`
    const name = `Cafe ${slug}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, thumbnail, address_display, city_municipality, province, region, price_level, is_test, is_published, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'mid', $9, $10, $11)`,
            [
                id,
                name,
                slug,
                `https://cdn.test/${slug}.jpg`,
                "1 Test Street",
                "Cebu City",
                "Cebu",
                "Region VII",
                options.isTest ?? false,
                options.isPublished ?? true,
                options.isActive ?? true,
            ],
        )
    })
    cafeIds.push(id)
    return { id, slug, name }
}

async function insertReview(input: {
    userId: string
    cafeId: string
    comment?: string
    rating?: number
    createdAt?: string
    status?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews
                (id, cafe_id, user_id, rating, comment, status, images, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
                id,
                input.cafeId,
                input.userId,
                input.rating ?? 5,
                input.comment ?? "Lovely coffee",
                input.status ?? "published",
                [`https://cdn.test/${id}.jpg`],
                input.createdAt ?? "2026-06-01T00:00:00.000Z",
            ],
        )
    })
    return id
}

async function insertVisit(userId: string, cafeId: string, visitedAt: string): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at)
             VALUES ($1, $2, $3, $4)`,
            [randomUUID(), userId, cafeId, visitedAt],
        )
    })
}

async function insertContribution(
    userId: string,
    cafeId: string,
    createdAt = "2026-04-01T00:00:00.000Z",
    actionType = "UPDATE",
) {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO contribution_logs (id, user_id, cafe_id, action_type, details, created_at)
             VALUES ($1, $2, $3, $5, '{"field":"hours"}', $4)`,
            [id, userId, cafeId, createdAt, actionType],
        )
    })
    return id
}

async function insertFollow(followerId: string, followingId: string, createdAt: string): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO user_follows (id, follower_id, following_id, created_at)
             VALUES ($1, $2, $3, $4)`,
            [id, followerId, followingId, createdAt],
        )
    })
    return id
}

afterEach(async () => {
    if (!databaseUrl) return
    const uniqueCafeIds = [...new Set(cafeIds.splice(0))]
    const uniqueUserIds = [...new Set(userIds.splice(0))]
    const uniqueBadgeIds = badgeIds.splice(0)
    await withClient(async (client) => {
        if (uniqueBadgeIds.length > 0) {
            await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [uniqueBadgeIds])
        }
        if (uniqueCafeIds.length > 0) {
            // Delete reviews first: the production database trigger
            // update_cafe_rating_stats() upserts a cafe_rating_stats row for
            // the review's cafe, which fails if the cafe was cascade-deleted
            // in the same statement.
            await client.query("DELETE FROM reviews WHERE cafe_id = ANY($1::uuid[])", [
                uniqueCafeIds,
            ])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [uniqueCafeIds])
        }
        if (uniqueUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [uniqueUserIds])
        }
    })
})

async function setProfile(
    userId: string,
    stats: Record<string, unknown> | null,
    passport: Record<string, unknown> | null,
): Promise<void> {
    await withClient(async (client) => {
        await client.query('UPDATE "user" SET stats = $2, passport = $3 WHERE id = $1', [
            userId,
            stats === null ? null : JSON.stringify(stats),
            passport === null ? null : JSON.stringify(passport),
        ])
    })
}

type ProfileData = {
    rank: Record<string, unknown>
    totals: Record<string, unknown>
    visits: Array<Record<string, unknown>>
    favorite_spots: Array<Record<string, unknown>>
    favorites: Array<Record<string, unknown>>
    wishlist: Array<Record<string, unknown>>
    badges: Array<Record<string, unknown>>
}

async function insertBadge(input: {
    name: string
    rarity: "common" | "rare" | "legendary"
    metadata?: unknown
    createdAt?: string | null
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO badge_definitions
                (id, name, description, image_url, category, rarity, metadata, created_at)
             VALUES ($1, $2, $3, '', 'achievement', $4, $5, $6)`,
            [
                id,
                input.name,
                `About ${input.name}`,
                input.rarity,
                input.metadata === undefined ? null : JSON.stringify(input.metadata),
                input.createdAt ?? null,
            ],
        )
    })
    badgeIds.push(id)
    return id
}

async function award(userId: string, badgeId: string, awardedAt: string | null): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO user_badges (id, user_id, badge_id, awarded_at, evidence_url)
             VALUES ($1, $2, $3, $4, 'https://cdn.test/private-evidence.jpg')`,
            [randomUUID(), userId, badgeId, awardedAt],
        )
    })
}

async function seedProfile(options: { isPrivate?: boolean } = {}) {
    const owner = await insertUser(options)
    const regular = await insertCafe()
    const once = await insertCafe()
    const saved = await insertCafe()
    const wished = await insertCafe()
    const fixture = await insertCafe({ isTest: true })
    await insertVisit(owner.id, fixture.id, "2026-05-02T02:00:00.000Z")
    await insertVisit(owner.id, once.id, "2026-05-01T02:00:00.000Z")
    await insertVisit(owner.id, regular.id, "2026-06-01T02:00:00.000Z")
    await insertVisit(owner.id, regular.id, "2026-06-03T02:00:00.000Z")
    await insertContribution(owner.id, regular.id, "2026-04-01T00:00:00.000Z", "CREATE")
    await insertContribution(owner.id, regular.id, "2026-04-02T00:00:00.000Z", "UPDATE")
    await insertContribution(owner.id, once.id, "2026-04-03T00:00:00.000Z", "SUGGEST")
    await setProfile(
        owner.id,
        {
            scout_rank: "explorer",
            activity_points: 45,
            total_photos: 7,
            total_reviews: 3,
            total_scouted: 2,
        },
        { visited_ids: [], favorite_ids: [saved.id, regular.id], wishlist_ids: [wished.id] },
    )
    return { owner, regular, once, saved, wished }
}

describe("profile data", () => {
    test.skipIf(databaseUrl === null)(
        "[test] rank, totals, visit entries and favorites match what the website reads",
        async () => {
            const { owner, regular, once, saved, wished } = await seedProfile()

            const response = await request(makeApp(), `/v1/users/${owner.username}/profile-data`)
            expect(response.status).toBe(200)
            expect(response.headers.get("cache-control")).toBe("private, no-store")
            const data = (await response.json()) as ProfileData

            expect(data.rank).toEqual({
                scout_rank: "explorer",
                activity_points: 45,
                next_rank: "expert",
                points_to_next_rank: 30,
                progress: 33,
            })
            expect(data.totals).toEqual({
                total_reviews: 3,
                total_photos: 7,
                total_scouted: 2,
                contributions: 2,
            })
            expect(data.visits.map((v) => v.cafe_id)).toEqual([once.id, regular.id])
            expect(data.visits[1]).toEqual({
                cafe_id: regular.id,
                name: regular.name,
                slug: regular.slug,
                thumbnail: `https://cdn.test/${regular.slug}.jpg`,
                badge_stamp_url: null,
                visit_count: 2,
                first_visit: "2026-06-01T02:00:00.000Z",
                last_visit: "2026-06-03T02:00:00.000Z",
            })
            expect(data.favorite_spots.map((v) => [v.cafe_id, v.visit_count])).toEqual([
                [regular.id, 2],
            ])
            expect(data.favorites.map((c) => c.cafe_id)).toEqual([saved.id, regular.id])
            expect(data.wishlist).toEqual([
                {
                    cafe_id: wished.id,
                    name: wished.name,
                    slug: wished.slug,
                    thumbnail: `https://cdn.test/${wished.slug}.jpg`,
                },
            ])

            const { getFullProfileData }: WebsiteProfileActions = await import(websiteProfileActions)
            const { getUserContributions }: WebsiteContributionActions = await import(
                websiteContributionActions
            )
            const { passportCafes } = await getFullProfileData(owner.id, owner.id)
            expect(
                data.visits.map((v) => [
                    v.slug,
                    v.thumbnail,
                    v.badge_stamp_url,
                    v.first_visit,
                    v.visit_count,
                ]),
            ).toEqual(
                passportCafes.visited.map((v) => [
                    v.slug,
                    v.thumbnail,
                    v.badge_stamp_url,
                    new Date(v.visited_at).toISOString(),
                    v.visitCount,
                ]),
            )
            expect(data.favorites.map((c) => c.slug)).toEqual(
                passportCafes.favorites.map((c) => c.slug),
            )
            expect(data.wishlist.map((c) => c.slug)).toEqual(
                passportCafes.wishlist.map((c) => c.slug),
            )
            const timeline = await getUserContributions(owner.id)
            expect(data.totals.contributions).toBe(
                timeline.filter((log) => log.action_type !== "SUGGEST").length,
            )
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] a person with no activity reads as the website shows a new account",
        async () => {
            const owner = await insertUser()
            await setProfile(owner.id, null, null)

            const response = await request(makeApp(), `/v1/users/${owner.username}/profile-data`)
            expect(response.status).toBe(200)
            const { badges, ...data } = (await response.json()) as ProfileData
            expect(badges.filter((b) => b.earned || b.awarded_at !== null)).toEqual([])
            expect(data).toEqual({
                rank: {
                    scout_rank: "novice",
                    activity_points: 0,
                    next_rank: "scout",
                    points_to_next_rank: 10,
                    progress: 0,
                },
                totals: { total_reviews: 0, total_photos: 0, total_scouted: 0, contributions: 0 },
                visits: [],
                favorite_spots: [],
                favorites: [],
                wishlist: [],
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] a stored scout_rank outside the known ranks reads as novice",
        async () => {
            const owner = await insertUser()
            await setProfile(
                owner.id,
                { scout_rank: "archivist", activity_points: 5 },
                null,
            )

            const response = await request(makeApp(), `/v1/users/${owner.username}/profile-data`)
            expect(response.status).toBe(200)
            const data = (await response.json()) as ProfileData
            expect(data.rank).toEqual({
                scout_rank: "novice",
                activity_points: 5,
                next_rank: "scout",
                points_to_next_rank: 5,
                progress: 50,
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] unpublished and deactivated cafes are omitted from visits, favorite spots, favorites and wishlist",
        async () => {
            const owner = await insertUser()
            const published = await insertCafe()
            const unpublished = await insertCafe({ isPublished: false })
            const deactivated = await insertCafe({ isActive: false })
            await insertVisit(owner.id, published.id, "2026-05-01T02:00:00.000Z")
            await insertVisit(owner.id, unpublished.id, "2026-05-02T02:00:00.000Z")
            await insertVisit(owner.id, deactivated.id, "2026-05-03T02:00:00.000Z")
            await insertVisit(owner.id, published.id, "2026-05-04T02:00:00.000Z")
            await setProfile(
                owner.id,
                null,
                {
                    visited_ids: [],
                    favorite_ids: [unpublished.id, published.id, deactivated.id],
                    wishlist_ids: [deactivated.id, unpublished.id],
                },
            )

            const response = await request(makeApp(), `/v1/users/${owner.username}/profile-data`)
            expect(response.status).toBe(200)
            const data = (await response.json()) as ProfileData
            expect(data.visits.map((v) => v.cafe_id)).toEqual([published.id])
            expect(data.favorite_spots.map((v) => v.cafe_id)).toEqual([published.id])
            expect(data.favorites.map((c) => c.cafe_id)).toEqual([published.id])
            expect(data.wishlist).toEqual([])

            const { getFullProfileData }: WebsiteProfileActions = await import(websiteProfileActions)
            const { passportCafes } = await getFullProfileData(owner.id, owner.id)
            expect(passportCafes.visited.map((c) => c.slug)).toEqual([published.slug])
            expect(passportCafes.favorites.map((c) => c.slug)).toEqual([published.slug])
            expect(passportCafes.wishlist).toEqual([])
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] every badge definition with the person's earned state, earned first then by rarity and name",
        async () => {
            const owner = await insertUser()
            const other = await insertUser()
            const tag = owner.username
            const metadata = { icon_name: "Compass", nested: { steps: [1, 2] } }
            const earnedCommon = await insertBadge({
                name: `A ${tag}`,
                rarity: "common",
                metadata,
                createdAt: "2025-01-02T03:04:05.000Z",
            })
            const earnedRare = await insertBadge({ name: `B ${tag}`, rarity: "rare" })
            const common = await insertBadge({ name: `C ${tag}`, rarity: "common" })
            const rare = await insertBadge({ name: `D ${tag}`, rarity: "rare" })
            const legendaryLater = await insertBadge({ name: `F ${tag}`, rarity: "legendary" })
            const legendary = await insertBadge({ name: `E ${tag}`, rarity: "legendary" })
            await award(owner.id, earnedCommon, "2025-10-02T00:00:00.000Z")
            await award(owner.id, earnedRare, null)
            await award(other.id, legendary, "2025-11-01T00:00:00.000Z")

            const response = await request(makeApp(), `/v1/users/${owner.username}/profile-data`)
            expect(response.status).toBe(200)
            const body = await response.text()
            expect(body).not.toContain("private-evidence")
            const { badges } = JSON.parse(body) as ProfileData
            const seeded = badges.filter((b) => badgeIds.includes(b.id as string))
            expect(seeded.map((b) => b.id)).toEqual([
                earnedRare,
                earnedCommon,
                legendary,
                legendaryLater,
                rare,
                common,
            ])
            expect(seeded[1]).toEqual({
                id: earnedCommon,
                name: `A ${tag}`,
                description: `About A ${tag}`,
                image_url: "",
                category: "achievement",
                rarity: "common",
                metadata,
                created_at: "2025-01-02T03:04:05.000Z",
                earned: true,
                awarded_at: "2025-10-02T00:00:00.000Z",
            })
            expect(seeded[0]).toMatchObject({
                metadata: null,
                created_at: null,
                earned: true,
                awarded_at: null,
            })
            expect(seeded[2]).toMatchObject({ earned: false, awarded_at: null })

            const { getFullProfileData }: WebsiteProfileActions = await import(websiteProfileActions)
            const website = await getFullProfileData(owner.id, owner.id)
            const byId = (a: { id?: unknown }, b: { id?: unknown }) =>
                String(a.id).localeCompare(String(b.id))
            expect(
                badges.map(({ earned: _earned, awarded_at: _awardedAt, ...rest }) => rest).sort(byId),
            ).toEqual([...website.allBadges].sort(byId))
            expect(
                badges
                    .filter((b) => b.earned)
                    .map((b) => [b.id, b.awarded_at])
                    .sort(),
            ).toEqual(website.profile.badges.map((b) => [b.badge_id, b.awarded_at]).sort())
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] a private profile's data is read only by the owner and approved followers",
        async () => {
            const app = makeApp()
            const { owner, regular } = await seedProfile({ isPrivate: true })
            const follower = await insertUser()
            const stranger = await insertUser()
            const pending = await insertUser()
            await insertFollow(follower.id, owner.id, "2026-06-05T00:00:00.000Z")
            await withClient(async (client) => {
                await client.query(
                    `INSERT INTO follow_requests (id, requester_id, target_id, status)
                     VALUES ($1, $2, $3, 'pending')`,
                    [randomUUID(), pending.id, owner.id],
                )
            })
            const path = `/v1/users/${owner.username}/profile-data`

            for (const userId of [undefined, stranger.id, pending.id]) {
                const refused = await request(app, path, { userId })
                expect(refused.status).toBe(404)
                const body = await refused.text()
                expect(body).not.toContain(regular.slug)
            }
            for (const userId of [owner.id, follower.id]) {
                const allowed = await request(app, path, { userId })
                expect(allowed.status).toBe(200)
                const data = (await allowed.json()) as ProfileData
                expect(data.visits).toHaveLength(2)
                expect(JSON.stringify(data)).not.toMatch(/proof|evidence/i)
            }
        },
    )
})
