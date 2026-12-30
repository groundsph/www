import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../../app"
import { localDatabaseUrl } from "../../__tests__/support"
import { WIDGET_PAYLOAD_MAX_BYTES, materialiseWidgetSnapshots } from "../index"
import { strongEtagFor } from "../validator"
import type { UserRole } from "../../identity/types"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function requireDevDatabaseUrl(): string {
    const candidate = localDatabaseUrl()
    if (!candidate) throw new Error("DATABASE_URL is required for widget parity tests")
    const name = new URL(candidate).pathname.replace(/^\//, "")
    if (!name || name === "groundsph") {
        throw new Error(`Refusing to run widget parity tests against database "${name}"`)
    }
    process.env.DATABASE_URL = candidate
    return candidate
}

const databaseUrl = requireDevDatabaseUrl()

const TINY_WEBP_BYTES = Buffer.from(
    "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=",
    "base64",
)

interface TestUser {
    id: string
    username: string
    name: string
}

interface WidgetWorld {
    client: Client
    avatarB: string
    avatarPrivate: string
    viewer: TestUser
    publicActor: TestUser
    privateActor: TestUser
    follower: TestUser
    admin: TestUser
    cafeA: { id: string; slug: string; name: string; thumbnail: string }
    cafeB: { id: string; slug: string; name: string; thumbnail: string }
    cafeC: { id: string; slug: string; name: string; thumbnail: string }
    testCafe: { id: string; slug: string; name: string }
    unpublishedCafe: { id: string; slug: string; name: string }
    badge: { id: string; name: string; iconName: string }
    privateComment: string
    hiddenComment: string
    testCafeComment: string
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBadgeIds: string[] = []

let world: WidgetWorld | null = null
let imageServer: ReturnType<typeof Bun.serve> | null = null
let serverImageRequests = 0

async function makeUser(
    client: Client,
    label: string,
    options: { isPrivate?: boolean; role?: "user" | "admin"; image?: string | null } = {},
): Promise<TestUser> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(0, 10)
    const username = `w44_${label}_${suffix}`
    const name = `W44 ${label} Person ${suffix}`
    await client.query(
        `INSERT INTO "user"
            (id, name, email, email_verified, role, username, is_private, profile_completed, deleted_at, image)
         VALUES ($1, $2, $3, true, $4, $5, $6, true, NULL, $7)`,
        [
            id,
            name,
            `${username}@example.test`,
            options.role ?? "user",
            username,
            options.isPrivate ?? false,
            options.image ?? null,
        ],
    )
    createdUserIds.push(id)
    return { id, username, name }
}

async function makeCafe(
    client: Client,
    label: string,
    options: {
        thumbnail: string
        isTest?: boolean
        isPublished?: boolean
        rating?: number
    },
): Promise<{ id: string; slug: string; name: string; thumbnail: string }> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(0, 8)
    const slug = `w44-${label}-${suffix}`
    const name = `W44 ${label} Cafe ${suffix}`
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, description, address_display,
            city_municipality, province, region, lat, lng, price_level,
            is_test, is_published, is_active, is_hidden_gem, is_chain
         ) VALUES (
            $1, $2, $3, $4, 'Widget parity fixture', 'Street 44',
            'Taguig', 'Metro Manila', 'NCR', 14.6105, 121.0355, 'mid'::price_level,
            $5, $6, true, false, false
         )`,
        [
            id,
            name,
            slug,
            options.thumbnail,
            options.isTest ?? false,
            options.isPublished ?? true,
        ],
    )
    createdCafeIds.push(id)
    await client.query(
        `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
         VALUES ($1, $2, 4)`,
        [id, options.rating ?? 4.5],
    )
    return { id, slug, name, thumbnail: options.thumbnail }
}

async function setupWorld(): Promise<WidgetWorld> {
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()

    imageServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
            const url = new URL(request.url)
            if (url.pathname.startsWith("/images/")) {
                serverImageRequests += 1
                return new Response(TINY_WEBP_BYTES, {
                    status: 200,
                    headers: {
                        "content-type": "image/webp",
                        "cache-control": "public, max-age=3600",
                    },
                })
            }
            return new Response("not found", { status: 404 })
        },
    })
    const imageBase = `http://127.0.0.1:${imageServer.port}`

    const avatarB = `https://cdn.grounds.ph/avatars/${randomUUID()}.webp`
    const avatarPrivate = `https://cdn.grounds.ph/avatars/${randomUUID()}.webp`

    const viewer = await makeUser(client, "viewer", {
        image: `https://cdn.grounds.ph/avatars/${randomUUID()}.webp`,
    })
    const publicActor = await makeUser(client, "public", { image: avatarB })
    const privateActor = await makeUser(client, "private", {
        isPrivate: true,
        image: avatarPrivate,
    })
    const follower = await makeUser(client, "follower", {})
    const admin = await makeUser(client, "admin", { role: "admin" })

    await client.query(
        `INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2)`,
        [follower.id, privateActor.id],
    )
    await client.query(
        `INSERT INTO user_follows (follower_id, following_id) VALUES ($1, $2)`,
        [viewer.id, publicActor.id],
    )
    await client.query(
        `INSERT INTO follow_requests (requester_id, target_id, status)
         VALUES ($1, $2, 'pending')`,
        [viewer.id, privateActor.id],
    )

    const cafeA = await makeCafe(client, "alpha", {
        thumbnail: `https://cdn.grounds.ph/cafes/${randomUUID()}/cover.webp`,
        rating: 4.9,
    })
    const cafeB = await makeCafe(client, "beta", {
        thumbnail: `${imageBase}/images/cafe-b.webp`,
        rating: 4.6,
    })
    const cafeC = await makeCafe(client, "gamma", {
        thumbnail: `https://cdn.grounds.ph/cafes/${randomUUID()}/cover.webp`,
        rating: 4.7,
    })
    const testCafeRaw = await makeCafe(client, "test", {
        thumbnail: "https://cdn.grounds.ph/test-cafe.webp",
        isTest: true,
    })
    const unpublishedRaw = await makeCafe(client, "unpublished", {
        thumbnail: "https://cdn.grounds.ph/unpublished-cafe.webp",
        isPublished: false,
    })

    const base = Date.now() - 3_600_000
    const at = (minutesOffset: number) => new Date(base + minutesOffset * 60_000)

    const visitInputs: Array<{ userId: string; cafeId: string; at: Date }> = [
        { userId: viewer.id, cafeId: cafeA.id, at: at(10) },
        { userId: viewer.id, cafeId: cafeC.id, at: at(5) },
        { userId: publicActor.id, cafeId: testCafeRaw.id, at: at(20) },
        { userId: publicActor.id, cafeId: unpublishedRaw.id, at: at(21) },
        { userId: privateActor.id, cafeId: testCafeRaw.id, at: at(22) },
    ]
    for (const visit of visitInputs) {
        await client.query(
            `INSERT INTO cafe_visits (user_id, cafe_id, visited_at) VALUES ($1, $2, $3)`,
            [visit.userId, visit.cafeId, visit.at],
        )
    }

    const testCafeComment = "TEST_CAFE_REVIEW_SECRET_8u7y should never appear"
    await client.query(
        `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status, created_at)
         VALUES ($1, $2, $3, 5, $4, 'published', $5)`,
        [randomUUID(), testCafeRaw.id, publicActor.id, testCafeComment, at(23)],
    )

    const badgeId = randomUUID()
    const badgeName = `W44 Flask Taster ${viewer.id.slice(0, 8)}`
    await client.query(
        `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity, metadata)
         VALUES ($1, $2, 'Widget parity badge', 'https://cdn.grounds.ph/badges/flask.webp',
                 'achievement'::badge_category, 'rare'::badge_rarity, $3::jsonb)`,
        [badgeId, badgeName, JSON.stringify({ icon_name: "FlaskConical" })],
    )
    createdBadgeIds.push(badgeId)
    await client.query(
        `INSERT INTO user_badges (user_id, badge_id, awarded_at) VALUES ($1, $2, $3)`,
        [viewer.id, badgeId, at(8)],
    )

    return {
        client,
        avatarB,
        avatarPrivate,
        viewer,
        publicActor,
        privateActor,
        follower,
        admin,
        cafeA,
        cafeB,
        cafeC,
        testCafe: testCafeRaw,
        unpublishedCafe: unpublishedRaw,
        badge: { id: badgeId, name: badgeName, iconName: "FlaskConical" },
        privateComment: "PRIVATE_REVIEW_SECRET_44",
        hiddenComment: "HIDDEN_SECRET_COMMENT_do_not_show_123",
        testCafeComment,
    }
}

async function cleanupWorld(): Promise<void> {
    if (imageServer) {
        imageServer.stop(true)
        imageServer = null
    }
    if (!world) return
    const client = world.client
    const allUserIds = [...createdUserIds]
    await client.query("DELETE FROM widget_snapshots WHERE user_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM follow_requests WHERE requester_id = ANY($1::uuid[]) OR target_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM user_follows WHERE follower_id = ANY($1::uuid[]) OR following_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM review_interactions WHERE review_id IN (SELECT id FROM reviews WHERE user_id = ANY($1::uuid[]))", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM reviews WHERE user_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM cafe_visits WHERE user_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query("DELETE FROM cafe_rating_stats WHERE cafe_id = ANY($1::uuid[])", [createdCafeIds]).catch(() => {})
    await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [createdCafeIds]).catch(() => {})
    await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [createdBadgeIds]).catch(() => {})
    await client.query("DELETE FROM system_logs WHERE actor_id = ANY($1::uuid[])", [allUserIds]).catch(() => {})
    await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [allUserIds]).catch(() => {})
    await client.end().catch(() => {})
}

function createWidgetApp() {
    return createApp({
        databaseUrl,
        allowedOrigins: ["https://grounds.ph"],
        identity: {
            resolveSession: async (request: Request) => {
                const header = request.headers.get("authorization") ?? ""
                const cookie = request.headers.get("cookie") ?? ""
                const token =
                    header.match(/^Bearer token-(.+)$/)?.[1] ??
                    cookie.match(/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=token-([^;]+)/)?.[1]
                if (!token) return null
                return {
                    id: `session-${token}`,
                    userId: token,
                    expiresAt: new Date(Date.now() + 3_600_000),
                    user: {
                        id: token,
                        email: `${token}@example.test`,
                        name: "Widget Tester",
                        image: null,
                    },
                }
            },
            loadProfile: async (id: string) => {
                const client = new Client({ connectionString: databaseUrl })
                await client.connect()
                try {
                    const result = await client.query<{
                        username: string | null
                        role: string | null
                        is_private: boolean | null
                        profile_completed: boolean | null
                    }>(
                        `SELECT username, role, is_private, profile_completed FROM "user" WHERE id = $1 AND deleted_at IS NULL`,
                        [id],
                    )
                    const row = result.rows[0]
                    if (!row) return null
                    const role: UserRole =
                        row.role === "admin" || row.role === "moderator" || row.role === "writer"
                            ? row.role
                            : "user"
                    return {
                        id,
                        username: row.username,
                        role,
                        isPrivate: Boolean(row.is_private),
                        profileCompleted: Boolean(row.profile_completed),
                        moderatorRegions: [],
                    }
                } finally {
                    await client.end()
                }
            },
        },
    })
}

type App = ReturnType<typeof createWidgetApp>

interface WidgetPayloadActivityItem {
    action: string
    cafe: { slug: string; thumbnail_url?: string | null }
    excerpt?: string | null
    rating?: number | null
    user: { username: string; avatar_url?: string | null }
}

interface WidgetPayload {
    v: number
    version: number
    visited: number
    visits: number
    reviews: number
    badges: number
    recent_visits: Array<{
        slug: string
        name: string
        thumbnail_url: string
        visit_count: number
        visited_at: string
    }>
    badge_list: Array<{
        name: string
        key: string
        icon_key: string | null
        rarity: string
    }>
    activity: WidgetPayloadActivityItem[]
    posts: Array<{ slug: string; title: string; cover_url: string | null }>
    daily: Array<{
        cafe: {
            slug: string
            name: string
            city: string
            price_level: string
            open_now: boolean
        }
    }>
    cafe_images: Record<string, string>
    nearby: Array<{
        slug: string
        distance_m: number
        thumbnail_url?: string | null
    }>
    month: string
    top_cafes: Array<{
        rank: number
        slug: string
        name: string
        score: number
        rating?: number | null
        thumbnail_url?: string | null
    }>
    leaderboard: Array<{
        rank?: number
        slug?: string
        name?: string
        cafe: { slug?: string; thumbnail_url?: string | null }
    }>
    visit_token: string
    review?: { id?: string }
    id?: string
}

async function requestJson(
    app: App,
    path: string,
    options: {
        method?: string
        userId?: string
        tokenAuth?: boolean
        body?: unknown
        headers?: Record<string, string>
    } = {},
): Promise<{ response: Response; raw: string; body: WidgetPayload }> {
    const headers: Record<string, string> = {
        origin: "https://grounds.ph",
        ...(options.headers ?? {}),
    }
    if (options.userId) {
        if (options.tokenAuth) headers.authorization = `Bearer token-${options.userId}`
        else headers.cookie = `better-auth.session_token=token-${options.userId}`
    }
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method: options.method ?? "GET",
            headers,
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
    )
    const raw = await response.text()
    const parsed = raw ? JSON.parse(raw) : null
    return { response, raw, body: parsed as WidgetPayload }
}

async function clearSnapshots(userIds: readonly string[]): Promise<void> {
    await world!.client.query(
        "DELETE FROM widget_snapshots WHERE user_id = ANY($1::uuid[])",
        [userIds],
    )
}

async function snapshotRow(userId: string, kind: string) {
    const result = await world!.client.query<{
        payload: WidgetPayload
        etag: string
        computed_at: Date
        valid_until: Date
    }>(
        `SELECT payload, etag, computed_at, valid_until
         FROM widget_snapshots WHERE user_id = $1 AND kind = $2`,
        [userId, kind],
    )
    return result.rows[0] ?? null
}

let orderTick = 0
function nextOrderAt(): Date {
    // Inside Nov 2099: ahead of real-time test fixtures, but before the Dec 2099
    // window used by widgets.test.ts so parallel files never share feed ranks.
    orderTick += 1
    return new Date(Date.UTC(2099, 10, 20, 12, 0, 0) + orderTick * 60_000)
}

function expectSizedCdnUrl(value: unknown, originalImageUrl: string): void {
    expect(typeof value).toBe("string")
    const url = new URL(String(value))
    const original = new URL(originalImageUrl)
    expect(url.protocol).toBe("https:")
    expect(url.hostname).toBe("cdn.grounds.ph")
    const match = url.pathname.match(/^\/cdn-cgi\/image\/width=(\d+),format=auto(\/.*)$/)
    expect(match, `sized Cloudflare path expected in ${url.pathname}`).not.toBeNull()
    expect(match![2]).toBe(original.pathname)
}

describe("ticket 44 widget data over HTTP", () => {
    beforeAll(async () => {
        world = await setupWorld()
    })

    afterAll(async () => {
        await cleanupWorld()
    })

    test("each new field is present and sized image addresses resolve while build 9 shapes keep working", async () => {
        const w = world!
        await w.client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 5, 'Public field-check review note', 'published', $3)`,
            [w.cafeA.id, w.publicActor.id, nextOrderAt()],
        )
        await clearSnapshots([w.viewer.id])
        const app = createWidgetApp()
        const uid = w.viewer.id

        const journey = await requestJson(app, "/v1/widgets/journey", { userId: uid })
        expect(journey.response.status).toBe(200)
        expect(journey.body.v).toBe(1)
        expect(journey.body.version).toBe(1)
        expect(typeof journey.body.visited).toBe("number")
        expect(typeof journey.body.visits).toBe("number")
        expect(Array.isArray(journey.body.recent_visits)).toBe(true)
        expect(journey.body.recent_visits.length).toBeGreaterThan(0)
        expect(
            journey.body.recent_visits.map((v: { slug: string }) => v.slug),
        ).toEqual([w.cafeA.slug, w.cafeC.slug])
        expect(journey.body.recent_visits[0].thumbnail_url).toBeString()
        expect(typeof journey.body.recent_visits[0].visit_count).toBe("number")
        const visitForA = journey.body.recent_visits.find(
            (v: { slug: string }) => v.slug === w.cafeA.slug,
        )
        expectSizedCdnUrl(visitForA!.thumbnail_url, w.cafeA.thumbnail)
        expect(typeof visitForA!.name).toBe("string")
        expect(Number.isNaN(Date.parse(visitForA!.visited_at))).toBe(false)

        const viewerBadge = journey.body.badge_list.find(
            (b: { name: string }) => b.name === w.badge.name,
        )
        expect(viewerBadge).toBeDefined()
        expect(typeof viewerBadge!.key).toBe("string")
        expect(viewerBadge!.key.length).toBeGreaterThan(0)
        expect(viewerBadge!.icon_key).toBe("FlaskConical")
        expect(viewerBadge!.rarity).toBe("rare")

        const activity = await requestJson(app, "/v1/widgets/activity", {
            userId: uid,
            tokenAuth: true,
        })
        expect(activity.response.status).toBe(200)
        expect(activity.body.activity).toHaveLength(3)
        const publicReviewItem = activity.body.activity.find(
            (item: { action: string; cafe: { slug: string } }) =>
                item.action === "review" && item.cafe.slug === w.cafeA.slug,
        )
        expect(publicReviewItem).toBeDefined()
        expect(publicReviewItem!.excerpt).toBe("Public field-check review note")
        expect(publicReviewItem!.user.username).toBe(w.publicActor.username)
        expect(publicReviewItem!.rating).toBe(5)
        expectSizedCdnUrl(publicReviewItem!.cafe.thumbnail_url, w.cafeA.thumbnail)
        expectSizedCdnUrl(publicReviewItem!.user.avatar_url, w.avatarB)

        const blogs = await requestJson(app, "/v1/widgets/blogs")
        expect(blogs.response.status).toBe(200)
        expect(Array.isArray(blogs.body.posts)).toBe(true)
        for (const post of blogs.body.posts) {
            expect(typeof post.slug).toBe("string")
            expect(typeof post.title).toBe("string")
            expect("cover_url" in post).toBe(true)
            if (post.cover_url !== null) {
                expect(new URL(post.cover_url).protocol).toBe("https:")
            }
        }

        const daily = await requestJson(app, "/v1/widgets/daily?days=5")
        expect(daily.response.status).toBe(200)
        expect(daily.body.daily).toHaveLength(5)
        expect(typeof daily.body.cafe_images).toBe("object")
        for (const item of daily.body.daily) {
            expect(typeof item.cafe.slug).toBe("string")
            expect(typeof item.cafe.name).toBe("string")
            expect(typeof item.cafe.city).toBe("string")
            expect(typeof item.cafe.price_level).toBe("string")
            expect(typeof item.cafe.open_now).toBe("boolean")
            const imageUrl = new URL(daily.body.cafe_images[item.cafe.slug])
            expect(imageUrl.protocol).toMatch(/^https?:$/)
            if (imageUrl.hostname === "cdn.grounds.ph") {
                expect(imageUrl.pathname).toContain(
                    "/cdn-cgi/image/width=640,format=auto/",
                )
            }
        }

        const nearby = await requestJson(
            app,
            "/v1/widgets/nearby?lat=14.6105&lng=121.0355",
            { userId: uid },
        )
        expect(nearby.response.status).toBe(200)
        expect(nearby.body.nearby.length).toBeGreaterThan(0)
        for (const item of nearby.body.nearby) {
            expect("thumbnail_url" in item).toBe(true)
            expect(typeof item.distance_m).toBe("number")
        }

        const pubLb = await requestJson(app, "/v1/widgets/public/leaderboard")
        expect(pubLb.response.status).toBe(200)
        expect(pubLb.body.month).toMatch(/^\d{4}-\d{2}$/)
        expect(Array.isArray(pubLb.body.top_cafes)).toBe(true)
        expect(pubLb.body.leaderboard.length).toBeLessThanOrEqual(3)
        for (const entry of pubLb.body.top_cafes) {
            expect(typeof entry.rank).toBe("number")
            expect(typeof entry.slug).toBe("string")
            expect(typeof entry.name).toBe("string")
            expect(typeof entry.score).toBe("number")
            expect("rating" in entry).toBe(true)
            expect("thumbnail_url" in entry).toBe(true)
        }

        const pubHome = await requestJson(app, "/v1/widgets/public/home")
        expect(pubHome.response.status).toBe(200)
        expect(pubHome.body.month).toBe(pubLb.body.month)
        for (const entry of pubHome.body.leaderboard) {
            expect("thumbnail_url" in entry.cafe).toBe(true)
        }

        for (const raw of [
            journey.raw,
            activity.raw,
            blogs.raw,
            daily.raw,
            nearby.raw,
            pubLb.raw,
            pubHome.raw,
        ]) {
            expect(Buffer.byteLength(raw, "utf8")).toBeLessThanOrEqual(WIDGET_PAYLOAD_MAX_BYTES)
        }

        // Personal widget endpoints still refuse anonymous callers and stay private-cached.
        const anon = await requestJson(app, "/v1/widgets/journey")
        expect(anon.response.status).toBe(401)
        expect(journey.response.headers.get("cache-control")).toContain("private")
        expect(activity.response.headers.get("cache-control")).toContain("private")
        expect(activity.response.headers.get("vary")?.toLowerCase()).toContain("authorization")
    })

    test("sized image addresses resolve to real image bytes over HTTP", async () => {
        const w = world!
        await w.client.query(
            `INSERT INTO cafe_visits (user_id, cafe_id, visited_at)
             VALUES ($1, $2, $3)`,
            [w.viewer.id, w.cafeB.id, nextOrderAt()],
        )
        await clearSnapshots([w.viewer.id])
        const app = createWidgetApp()

        const journey = await requestJson(app, "/v1/widgets/journey", { userId: w.viewer.id })
        expect(journey.response.status).toBe(200)
        const localVisit = journey.body.recent_visits.find(
            (v: { slug: string }) => v.slug === w.cafeB.slug,
        )
        expect(localVisit).toBeDefined()
        expect(localVisit!.thumbnail_url).toBe(w.cafeB.thumbnail)

        const beforeCount = serverImageRequests
        const fetched = await fetch(localVisit!.thumbnail_url)
        expect(fetched.status).toBe(200)
        expect(fetched.headers.get("content-type")).toContain("image/")
        const bytes = new Uint8Array(await fetched.arrayBuffer())
        expect(bytes.length).toBe(TINY_WEBP_BYTES.length)
        expect(serverImageRequests).toBe(beforeCount + 1)

        const cdnUrls = journey.body.recent_visits
            .map((v: { thumbnail_url: string | null }) => v.thumbnail_url)
            .filter(
                (u: string | null): u is string =>
                    typeof u === "string" && u.includes("cdn.grounds.ph"),
            )
        expect(cdnUrls.length).toBeGreaterThan(0)
        for (const sized of cdnUrls) {
            const parsed = new URL(sized)
            expect(parsed.hostname).toBe("cdn.grounds.ph")
            expect(parsed.pathname).toContain("/cdn-cgi/image/width=640,")
            const restoredPath = parsed.pathname.replace(/^\/cdn-cgi\/image\/[^/]+/, "")
            expect(restoredPath.startsWith("/")).toBe(true)
            expect(restoredPath.length).toBeGreaterThan(1)
        }
    })

    test("recording a visit over HTTP refreshes the stored journey, home and activity copies", async () => {
        const w = world!
        await clearSnapshots([w.viewer.id])
        const app = createWidgetApp()
        const uid = w.viewer.id

        const beforeJourney = await requestJson(app, "/v1/widgets/journey", { userId: uid })
        const beforeHome = await requestJson(app, "/v1/widgets/home", { userId: uid })
        const beforeActivity = await requestJson(app, "/v1/widgets/activity", { userId: uid })
        expect(beforeJourney.response.status).toBe(200)
        expect(beforeHome.response.status).toBe(200)
        expect(beforeActivity.response.status).toBe(200)

        const storedBeforeJourney = await snapshotRow(uid, "journey")
        const storedBeforeHome = await snapshotRow(uid, "home")
        const storedBeforeActivity = await snapshotRow(uid, "activity")
        expect(storedBeforeJourney).not.toBeNull()
        expect(storedBeforeHome).not.toBeNull()
        expect(storedBeforeActivity).not.toBeNull()

        const newCafe = await makeCafe(w.client, "newvisit", {
            thumbnail: `https://cdn.grounds.ph/cafes/${randomUUID()}/cover.webp`,
        })

        const presence = await requestJson(app, "/v1/visits/presence/sessions", {
            method: "POST",
            userId: uid,
            body: {
                cafe_id: newCafe.id,
                verdict: "present",
                evidence: { samples: [], source: "client" },
            },
        })
        expect(presence.response.status).toBe(201)
        const token = presence.body.visit_token
        expect(token).toBeString()

        const recorded = await requestJson(app, "/v1/visits", {
            method: "POST",
            userId: uid,
            body: { cafe_id: newCafe.id, visit_token: token },
        })
        expect(recorded.response.status).toBe(201)

        // Stored copies in widget_snapshots are refreshed before any further GET.
        const storedAfterJourney = await snapshotRow(uid, "journey")
        const storedAfterHome = await snapshotRow(uid, "home")
        const storedAfterActivity = await snapshotRow(uid, "activity")

        expect(storedAfterJourney!.etag).not.toBe(storedBeforeJourney!.etag)
        expect(storedAfterJourney!.payload.visits).toBe(
            storedBeforeJourney!.payload.visits + 1,
        )
        expect(
            storedAfterJourney!.payload.recent_visits.map((v: { slug: string }) => v.slug),
        ).toContain(newCafe.slug)
        expect(storedAfterJourney!.etag).toBe(
            strongEtagFor(JSON.stringify(storedAfterJourney!.payload)),
        )
        expect(storedAfterHome!.etag).not.toBe(storedBeforeHome!.etag)
        expect(storedAfterActivity!.etag).not.toBe(storedBeforeActivity!.etag)

        const revalidate = await requestJson(app, "/v1/widgets/journey", {
            userId: uid,
            headers: { "if-none-match": beforeJourney.response.headers.get("etag")! },
        })
        expect(revalidate.response.status).toBe(200)
        expect(revalidate.body.visits).toBe(beforeJourney.body.visits + 1)
        expect(revalidate.response.headers.get("etag")).toBe(storedAfterJourney!.etag)

        // Other tests can post future-dated fixtures into the shared feed; pin the
        // visit timestamp to rank first in the global top three and read it back.
        await w.client.query(
            `UPDATE cafe_visits SET visited_at = $1 WHERE user_id = $2 AND cafe_id = $3`,
            [nextOrderAt(), uid, newCafe.id],
        )
        const activityAfter = await requestJson(app, "/v1/widgets/activity", { userId: uid })
        expect(activityAfter.response.status).toBe(200)
        const visitInActivity = activityAfter.body.activity.find(
            (item: { cafe: { slug: string }; action: string }) =>
                item.action === "visit" && item.cafe.slug === newCafe.slug,
        )
        expect(visitInActivity).toBeDefined()
        expect(visitInActivity!.excerpt).toBeNull()
        expect(visitInActivity!.cafe.thumbnail_url).toBeString()
    })

    test("recording and editing a review refreshes stored excerpts and journey counts", async () => {
        const w = world!
        const actorId = w.publicActor.id
        await clearSnapshots([actorId])
        const app = createWidgetApp()

        await requestJson(app, "/v1/widgets/activity", { userId: actorId })
        await requestJson(app, "/v1/widgets/journey", { userId: actorId })
        const beforeActivity = await snapshotRow(actorId, "activity")
        const beforeJourney = await snapshotRow(actorId, "journey")

        const comment = "Fresh espresso pulled sweet with cocoa finish 44"
        const created = await requestJson(
            app,
            `/v1/cafes/${w.cafeC.slug}/reviews`,
            {
                method: "POST",
                userId: actorId,
                body: { rating: 5, comment },
            },
        )
        expect(created.response.status).toBe(201)
        const reviewId = created.body.review?.id ?? created.body.id
        expect(reviewId).toBeString()

        const afterActivity = await snapshotRow(actorId, "activity")
        const afterJourney = await snapshotRow(actorId, "journey")
        expect(afterActivity!.etag).not.toBe(beforeActivity!.etag)
        expect(afterJourney!.payload.reviews).toBe(beforeJourney!.payload.reviews + 1)

        await w.client.query(
            `UPDATE reviews SET created_at = $1 WHERE id = $2`,
            [nextOrderAt(), String(reviewId)],
        )
        await clearSnapshots([actorId])
        const getActivity = await requestJson(app, "/v1/widgets/activity", { userId: actorId })
        expect(getActivity.response.status).toBe(200)
        expect(getActivity.raw).toContain(comment)
        const refreshedStored = await snapshotRow(actorId, "activity")
        expect(getActivity.response.headers.get("etag")).toBe(
            refreshedStored!.etag,
        )
        const storedReviewItem = refreshedStored!.payload.activity.find(
            (item: { cafe: { slug: string }; action: string }) =>
                item.action === "review" && item.cafe.slug === w.cafeC.slug,
        )
        expect(storedReviewItem).toBeDefined()
        expect(storedReviewItem!.excerpt).toBe(comment)
        expect(storedReviewItem!.cafe.thumbnail_url).toContain("/cdn-cgi/image/width=640")

        const editedComment = "Updated review note for widget excerpt parity"
        const edited = await requestJson(app, `/v1/reviews/${reviewId}`, {
            method: "PATCH",
            userId: actorId,
            body: { comment: editedComment },
        })
        expect(edited.response.status).toBe(200)
        const afterEditActivity = await snapshotRow(actorId, "activity")
        const editedItem = afterEditActivity!.payload.activity.find(
            (item: { cafe: { slug: string }; action: string }) =>
                item.action === "review" && item.cafe.slug === w.cafeC.slug,
        )
        expect(editedItem?.excerpt).toBe(editedComment)
        expect(JSON.stringify(afterEditActivity!.payload)).not.toContain(comment)
    })

    test("recording and revoking a badge refreshes the stored journey copy", async () => {
        const w = world!
        const targetId = w.follower.id
        await clearSnapshots([targetId])
        const app = createWidgetApp()

        await requestJson(app, "/v1/widgets/journey", { userId: targetId })
        const before = await snapshotRow(targetId, "journey")
        expect(before).not.toBeNull()

        const awarded = await requestJson(
            app,
            `/v1/manage/badges/${w.badge.id}/award`,
            {
                method: "POST",
                userId: w.admin.id,
                body: { user_id: targetId },
            },
        )
        expect(awarded.response.status).toBe(200)

        const afterAward = await snapshotRow(targetId, "journey")
        expect(afterAward!.etag).not.toBe(before!.etag)
        expect(afterAward!.payload.badges).toBe(before!.payload.badges + 1)
        const storedBadge = afterAward!.payload.badge_list.find(
            (b: { name: string }) => b.name === w.badge.name,
        )
        expect(storedBadge).toBeDefined()
        expect(storedBadge!.icon_key).toBe("FlaskConical")
        expect(typeof storedBadge!.key).toBe("string")

        const served = await requestJson(app, "/v1/widgets/journey", { userId: targetId })
        expect(served.response.status).toBe(200)
        expect(JSON.stringify(served.body)).toContain(w.badge.name)
        expect(served.response.headers.get("etag")).toBe(afterAward!.etag)

        const revoked = await requestJson(
            app,
            `/v1/manage/badges/${w.badge.id}/revoke`,
            {
                method: "POST",
                userId: w.admin.id,
                body: { user_id: targetId },
            },
        )
        expect(revoked.response.status).toBe(200)
        const afterRevoke = await snapshotRow(targetId, "journey")
        expect(afterRevoke!.payload.badges).toBe(before!.payload.badges)
        expect(afterRevoke!.payload.badge_list).toHaveLength(before!.payload.badge_list.length)
        expect(JSON.stringify(afterRevoke!.payload)).not.toContain(w.badge.name)
    })

    test("widget snapshot triggers and functions are removed from the database", async () => {
        const triggers = await world!.client.query<{ tgname: string }>(
            `SELECT tgname FROM pg_trigger WHERE tgname LIKE $1`,
            ["%widget_snapshots%"],
        )
        expect(triggers.rows).toEqual([])
        const functions = await world!.client.query<{ proname: string }>(
            `SELECT p.proname
               FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'public'
                AND (p.proname LIKE $1 OR p.proname LIKE $2)`,
            ["%widget_snapshots%", "%widget_%snapshots%"],
        )
        expect(functions.rows).toEqual([])
    })

    test("editing a review directly invalidates its cached excerpt on the next read", async () => {
        const w = world!
        const comment = "EDITABLE_CACHED_EXCERPT_before_edit_44"
        const edited = "EDITABLE_CACHED_EXCERPT_after_edit_44"
        const reviewId = randomUUID()
        await w.client.query(
            `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, $3, 5, $4, 'published', $5)`,
            [reviewId, w.cafeB.id, w.publicActor.id, comment, nextOrderAt()],
        )
        await clearSnapshots([w.viewer.id])
        const app = createWidgetApp()

        const warm = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(warm.response.status).toBe(200)
        expect(warm.raw).toContain(comment)
        expect(
            JSON.stringify((await snapshotRow(w.viewer.id, "activity"))!.payload),
        ).toContain(comment)

        await w.client.query(
            `UPDATE reviews SET comment = $1, rating = 4, is_edited = true WHERE id = $2`,
            [edited, reviewId],
        )
        const after = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(after.response.status).toBe(200)
        expect(after.raw).toContain(edited)
        expect(after.raw).not.toContain(comment)
        const editedItem = after.body.activity.find(
            (item: { action: string; cafe: { slug: string }; excerpt?: string | null }) =>
                item.action === "review" &&
                item.cafe.slug === w.cafeB.slug &&
                item.excerpt === edited,
        )
        expect(editedItem).toBeDefined()
        expect(editedItem?.rating).toBe(4)
        expect(editedItem?.excerpt).toBe(edited)
        expect(
            JSON.stringify((await snapshotRow(w.viewer.id, "activity"))!.payload),
        ).not.toContain(comment)
    })

    test("reviews, excerpts, images and activity respect privacy across snapshots and on-demand reads", async () => {
        const w = world!
        const privateAt = nextOrderAt()
        const hiddenAt = nextOrderAt()
        const privateVisitAt = nextOrderAt()
        await w.client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 4, $3, 'published', $4)`,
            [w.cafeB.id, w.privateActor.id, w.privateComment, privateAt],
        )
        await w.client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 1, $3, 'hidden', $4)`,
            [w.cafeA.id, w.privateActor.id, w.hiddenComment, hiddenAt],
        )
        await w.client.query(
            `INSERT INTO cafe_visits (user_id, cafe_id, visited_at) VALUES ($1, $2, $3)`,
            [w.privateActor.id, w.cafeB.id, privateVisitAt],
        )

        await clearSnapshots([w.viewer.id, w.follower.id, w.privateActor.id])
        const app = createWidgetApp()

        for (const viewerId of [w.viewer.id, w.follower.id]) {
            const activity = await requestJson(app, "/v1/widgets/activity", { userId: viewerId })
            const home = await requestJson(app, "/v1/widgets/home", { userId: viewerId })
            expect(activity.response.status).toBe(200)
            expect(home.response.status).toBe(200)
            for (const raw of [activity.raw, home.raw]) {
                expect(raw).not.toContain(w.testCafe.slug)
                expect(raw).not.toContain(w.testCafe.name)
                expect(raw).not.toContain(w.unpublishedCafe.slug)
                expect(raw).not.toContain(w.hiddenComment)
                expect(raw).not.toContain(w.testCafeComment)
                expect(raw).not.toContain("isPrivate")
                expect(raw).not.toContain("actorId")
            }

            if (viewerId === w.viewer.id) {
                expect(activity.raw).not.toContain(w.privateActor.username)
                expect(activity.raw).not.toContain(w.privateActor.name)
                expect(activity.raw).not.toContain(w.privateComment)
                expect(activity.raw).not.toContain(w.avatarPrivate)
            } else {
                expect(activity.raw).toContain(w.privateActor.username)
                expect(activity.raw).toContain(w.privateComment)
            }
        }

        const ownActivity = await requestJson(app, "/v1/widgets/activity", {
            userId: w.privateActor.id,
        })
        const ownJourney = await requestJson(app, "/v1/widgets/journey", {
            userId: w.privateActor.id,
        })
        expect(ownActivity.raw).toContain(w.privateComment)
        expect(ownJourney.raw).toContain(w.cafeB.slug)

        // Materialised snapshots stored in Postgres respect privacy too.
        const materialised = await materialiseWidgetSnapshots({
            databaseUrl,
            now: new Date(),
            userIds: [w.viewer.id, w.follower.id],
        })
        expect(materialised.usersProcessed).toBe(2)
        expect(materialised.snapshotsWritten).toBe(6)
        const viewerStored = await snapshotRow(w.viewer.id, "activity")
        const followerStored = await snapshotRow(w.follower.id, "activity")
        const viewerHomeStored = await snapshotRow(w.viewer.id, "home")
        const viewerStoredJson = JSON.stringify(viewerStored!.payload)
        const viewerHomeJson = JSON.stringify(viewerHomeStored!.payload)
        expect(viewerStoredJson).not.toContain(w.privateActor.username)
        expect(viewerStoredJson).not.toContain(w.privateComment)
        expect(viewerHomeJson).not.toContain(w.privateActor.username)
        expect(viewerHomeJson).not.toContain(w.privateComment)
        expect(JSON.stringify(followerStored!.payload)).toContain(w.privateComment)
        expect(JSON.stringify(followerStored!.payload)).not.toContain(w.hiddenComment)

        // Non-follower snapshots do not pick up private activity on later refresh either.
        const extraSecret = "NEW_PRIVATE_SECRET_AFTER_REFRESH_77"
        await w.client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 5, $3, 'published', $4)`,
            [w.cafeA.id, w.privateActor.id, extraSecret, nextOrderAt()],
        )
        await clearSnapshots([w.viewer.id, w.follower.id])
        const viewerAfter = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        const followerAfter = await requestJson(app, "/v1/widgets/activity", {
            userId: w.follower.id,
        })
        expect(viewerAfter.raw).not.toContain(extraSecret)
        expect(followerAfter.raw).toContain(extraSecret)
        const viewerRowAfter = await snapshotRow(w.viewer.id, "activity")
        expect(JSON.stringify(viewerRowAfter!.payload)).not.toContain(extraSecret)
    })

    test("privacy, moderation, visibility and unfollow changes never serve stale cached excerpts", async () => {
        const w = world!
        const client = w.client
        const app = createWidgetApp()

        // 1. Public actor turns profile private while viewer holds a cached snapshot.
        const revokeActor = await makeUser(client, "revoke", {
            isPrivate: false,
            image: `https://cdn.grounds.ph/avatars/${randomUUID()}.webp`,
        })
        const revokeSecret = "REVOKE_SECRET_1"
        await client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 5, $3, 'published', $4)`,
            [w.cafeA.id, revokeActor.id, revokeSecret, nextOrderAt()],
        )
        await clearSnapshots([w.viewer.id])
        const warmViewer = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(warmViewer.raw).toContain(revokeSecret)
        expect(JSON.stringify((await snapshotRow(w.viewer.id, "activity"))!.payload)).toContain(
            revokeSecret,
        )

        await client.query(`UPDATE "user" SET is_private = true WHERE id = $1`, [
            revokeActor.id,
        ])
        const afterPrivate = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(afterPrivate.response.status).toBe(200)
        expect(afterPrivate.raw).not.toContain(revokeSecret)
        expect(afterPrivate.raw).not.toContain(revokeActor.username)
        expect(
            JSON.stringify((await snapshotRow(w.viewer.id, "activity"))!.payload),
        ).not.toContain(revokeSecret)

        // 2. Hiding a review removes its excerpt from other viewers' cached activity.
        const hideSecret = "HIDE_SECRET_2"
        const hideReviewId = randomUUID()
        await client.query(
            `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, $3, 5, $4, 'published', $5)`,
            [
                hideReviewId,
                w.cafeB.id,
                w.publicActor.id,
                hideSecret,
                nextOrderAt(),
            ],
        )
        await clearSnapshots([w.viewer.id])
        const warmBeforeHide = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(warmBeforeHide.raw).toContain(hideSecret)

        await client.query(`UPDATE reviews SET status = 'hidden' WHERE id = $1`, [
            hideReviewId,
        ])
        const afterHide = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(afterHide.response.status).toBe(200)
        expect(afterHide.raw).not.toContain(hideSecret)

        // 3. Unfollow removes the private author's activity from cached copies.
        await clearSnapshots([w.follower.id])
        const warmFollower = await requestJson(app, "/v1/widgets/activity", {
            userId: w.follower.id,
        })
        expect(warmFollower.raw).toContain(w.privateComment)

        await client.query(
            `DELETE FROM user_follows WHERE follower_id = $1 AND following_id = $2`,
            [w.follower.id, w.privateActor.id],
        )
        const afterUnfollow = await requestJson(app, "/v1/widgets/activity", {
            userId: w.follower.id,
        })
        expect(afterUnfollow.response.status).toBe(200)
        expect(afterUnfollow.raw).not.toContain(w.privateComment)

        // 4. Unpublishing a cafe removes its review excerpt from cached activity.
        const unpublishedSecret = "UNPUBLISH_SECRET_4"
        await client.query(
            `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
             VALUES ($1, $2, 5, $3, 'published', $4)`,
            [
                w.cafeC.id,
                w.publicActor.id,
                unpublishedSecret,
                nextOrderAt(),
            ],
        )
        await clearSnapshots([w.viewer.id])
        const warmBeforeUnpub = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(warmBeforeUnpub.raw).toContain(unpublishedSecret)

        await client.query(`UPDATE cafes SET is_published = false WHERE id = $1`, [
            w.cafeC.id,
        ])
        const afterUnpub = await requestJson(app, "/v1/widgets/activity", {
            userId: w.viewer.id,
        })
        expect(afterUnpub.response.status).toBe(200)
        expect(afterUnpub.raw).not.toContain(unpublishedSecret)
        expect(afterUnpub.raw).not.toContain(w.cafeC.slug)
    })
})
