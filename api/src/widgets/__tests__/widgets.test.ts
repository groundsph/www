import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../../app"
import { reachableDatabaseUrl } from "../../__tests__/support"
import {
    WIDGET_PAYLOAD_MAX_BYTES,
    materialiseWidgetSnapshots,
    widgetResponseSizes,
} from "../index"

async function testDatabaseUrl(): Promise<string | null> {
    const candidate = await reachableDatabaseUrl()
    if (!candidate) return null
    try {
        const database = new URL(candidate).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return candidate
}

const databaseUrl = await testDatabaseUrl()
const NOW = new Date("2099-12-11T04:00:00.000Z") // 12:00 Manila, 2099-12-11 — isolates shared dev fixtures

interface Fixture {
    client: Client
    viewer: { id: string; username: string }
    actor: { id: string; username: string }
    cafeIds: [string, string, string]
    cafeSlugs: [string, string, string]
    testCafeId: string
    testCafeSlug: string
    blogSlugs: string[]
    badgeName: string
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBlogIds: string[] = []
const createdBadgeIds: string[] = []
let fixture: Fixture | null = null

async function cleanup(client: Client): Promise<void> {
    await client.query(
        "DELETE FROM widget_snapshots WHERE user_id = ANY($1::uuid[])",
        [createdUserIds],
    ).catch(() => {})
    if (createdBlogIds.length > 0) {
        await client.query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [
            createdBlogIds,
        ])
    }
    if (createdBadgeIds.length > 0) {
        await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [
            createdBadgeIds,
        ])
    }
    await client.query(
        "DELETE FROM reviews WHERE user_id = ANY($1::uuid[])",
        [createdUserIds],
    )
    await client.query(
        "DELETE FROM cafe_visits WHERE user_id = ANY($1::uuid[])",
        [createdUserIds],
    )
    await client.query(
        "DELETE FROM cafe_rating_stats WHERE cafe_id = ANY($1::uuid[])",
        [createdCafeIds],
    )
    await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
        createdCafeIds,
    ])
    await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
        createdUserIds,
    ])
}

async function createFixture(client: Client): Promise<Fixture> {
    const viewerId = randomUUID()
    const actorId = randomUUID()
    const viewerUsername = `widget_viewer_${viewerId.slice(0, 8)}`
    const actorUsername = `widget_actor_${actorId.slice(0, 8)}`
    for (const [id, username] of [
        [viewerId, viewerUsername],
        [actorId, actorUsername],
    ] as const) {
        await client.query(
            `INSERT INTO "user" (id, name, email, email_verified, role, username, is_private, deleted_at, image)
             VALUES ($1, $2, $3, true, 'user', $4, false, NULL, $5)`,
            [
                id,
                `Widget ${username}`,
                `${username}@example.test`,
                username,
                `https://cdn.grounds.ph/avatars/${id}.webp`,
            ],
        )
        createdUserIds.push(id)
    }

    const cafes: Array<{
        slug: string
        name: string
        lat: number
        lng: number
        rating: number
        isTest?: boolean
    }> = [
        {
            slug: `widget-cafe-1-${viewerId.slice(0, 6)}`,
            name: "Widget Cafe One",
            lat: 14.55,
            lng: 121.02,
            rating: 4.9,
        },
        {
            slug: `widget-cafe-2-${viewerId.slice(0, 6)}`,
            name: "Widget Cafe Two",
            lat: 14.5509,
            lng: 121.02,
            rating: 4.5,
        },
        {
            slug: `widget-cafe-3-${viewerId.slice(0, 6)}`,
            name: "Widget Cafe Three".padEnd(320, " long"),
            lat: 14.555,
            lng: 121.02,
            rating: 4.1,
        },
    ]
    const cafeIds: string[] = []
    for (const cafe of cafes) {
        const id = randomUUID()
        await client.query(
            `INSERT INTO cafes (
                id, name, slug, thumbnail, description, address_display,
                city_municipality, province, region, lat, lng, price_level,
                is_test, is_published, is_active, is_hidden_gem, is_chain
             ) VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10, $11, 'mid'::price_level,
                false, true, true, false, false
             )`,
            [
                id,
                cafe.name,
                cafe.slug,
                `https://cdn.grounds.ph/cafes/${id}/cover.webp`,
                "Widget fixture cafe",
                `${cafe.name.slice(0, 40)} Street`,
                "Makati",
                "Metro Manila",
                "NCR",
                cafe.lat,
                cafe.lng,
            ],
        )
        createdCafeIds.push(id)
        cafeIds.push(id)
        await client.query(
            `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
             VALUES ($1, $2, 12)`,
            [id, cafe.rating],
        )
    }

    const testCafeId = randomUUID()
    const testCafeSlug = `widget-test-cafe-${viewerId.slice(0, 6)}`
    await client.query(
        `INSERT INTO cafes (
            id, name, slug, thumbnail, address_display, city_municipality,
            province, region, lat, lng, price_level, is_test, is_published,
            is_active, is_hidden_gem, is_chain
         ) VALUES (
            $1, 'Widget Hidden Test Cafe', $2, 'https://cdn.grounds.ph/test.webp',
            'Test Street', 'Makati', 'Metro Manila', 'NCR', 14.55, 121.02,
            'mid'::price_level, true, true, true, false, false
         )`,
        [testCafeId, testCafeSlug],
    )
    createdCafeIds.push(testCafeId)

    // Viewer has a 3-day streak ending on the fixed Manila day.
    const visitInputs: Array<{ userId: string; cafeId: string; at: Date }> = [
        { userId: viewerId, cafeId: cafeIds[0]!, at: new Date(NOW.getTime() - 60_000) },
        { userId: viewerId, cafeId: cafeIds[1]!, at: new Date(NOW.getTime() - 86_400_000) },
        { userId: viewerId, cafeId: cafeIds[2]!, at: new Date(NOW.getTime() - 2 * 86_400_000) },
        { userId: actorId, cafeId: cafeIds[0]!, at: new Date(NOW.getTime() - 120_000) },
        { userId: actorId, cafeId: cafeIds[1]!, at: new Date(NOW.getTime() - 3 * 3_600_000) },
        { userId: actorId, cafeId: cafeIds[2]!, at: new Date(NOW.getTime() - 4 * 3_600_000) },
    ]
    for (const visit of visitInputs) {
        await client.query(
            `INSERT INTO cafe_visits (user_id, cafe_id, visited_at) VALUES ($1, $2, $3)`,
            [visit.userId, visit.cafeId, visit.at],
        )
    }

    await client.query(
        `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
         VALUES ($1, $2, 5, 'Great', 'published', $3)`,
        [cafeIds[0], viewerId, new Date(NOW.getTime() - 5_000)],
    )
    await client.query(
        `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
         VALUES ($1, $2, 4, 'Nice', 'published', $3)`,
        [cafeIds[1], actorId, new Date(NOW.getTime() - 6_000)],
    )
    // Hidden review must not appear in activity or counts.
    await client.query(
        `INSERT INTO reviews (cafe_id, user_id, rating, comment, status, created_at)
         VALUES ($1, $2, 1, 'Hidden', 'hidden', $3)`,
        [cafeIds[2], actorId, new Date(NOW.getTime() - 7_000)],
    )

    const badgeId = randomUUID()
    const badgeName = `Widget Badge ${viewerId.slice(0, 6)}`
    await client.query(
        `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity, metadata)
         VALUES ($1, $2, 'Earned a widget badge', 'https://cdn.grounds.ph/badge.png',
                 'achievement'::badge_category, 'rare'::badge_rarity, '{"icon_name":"Compass"}'::jsonb)`,
        [badgeId, badgeName],
    )
    createdBadgeIds.push(badgeId)
    await client.query(
        `INSERT INTO user_badges (user_id, badge_id, awarded_at)
         VALUES ($1, $2, $3)`,
        [viewerId, badgeId, new Date(NOW.getTime() - 10_000)],
    )

    const blogSlugs = [
        `widget-blog-a-${viewerId.slice(0, 6)}`,
        `widget-blog-b-${viewerId.slice(0, 6)}`,
        `widget-blog-c-${viewerId.slice(0, 6)}`,
    ]
    const blogInputs = [
        { slug: blogSlugs[0]!, title: "Widget Blog A", publishedAt: new Date(NOW.getTime() - 1000), cafeId: cafeIds[0]! },
        { slug: blogSlugs[1]!, title: "Widget Blog B".padEnd(300, " title"), publishedAt: new Date(NOW.getTime() - 2000), cafeId: null },
        { slug: blogSlugs[2]!, title: "Widget Blog C", publishedAt: new Date(NOW.getTime() - 3000), cafeId: cafeIds[1]! },
        { slug: `widget-blog-test-${viewerId.slice(0, 6)}`, title: "Widget Test Cafe Post", publishedAt: new Date(NOW.getTime() - 500), cafeId: testCafeId },
        { slug: `widget-blog-draft-${viewerId.slice(0, 6)}`, title: "Widget Draft Post", publishedAt: new Date(NOW.getTime() - 400), cafeId: null, status: "draft" },
    ]
    for (const blog of blogInputs) {
        const id = randomUUID()
        await client.query(
            `INSERT INTO blog_posts
                (id, author_id, cafe_id, title, slug, content, excerpt, status,
                 published_at, cover_image, category)
             VALUES ($1, $2, $3, $4, $5, 'Widget blog content', $6, $7, $8,
                     'https://cdn.grounds.ph/blogs/cover.webp', 'news')`,
            [
                id,
                actorId,
                blog.cafeId,
                blog.title,
                blog.slug,
                "Widget blog excerpt ".padEnd(400, "x"),
                blog.status ?? "published",
                blog.publishedAt,
            ],
        )
        createdBlogIds.push(id)
    }

    return {
        client,
        viewer: { id: viewerId, username: viewerUsername },
        actor: { id: actorId, username: actorUsername },
        cafeIds: [cafeIds[0]!, cafeIds[1]!, cafeIds[2]!],
        cafeSlugs: [cafes[0]!.slug, cafes[1]!.slug, cafes[2]!.slug],
        testCafeId,
        testCafeSlug,
        blogSlugs,
        badgeName,
    }
}

function createWidgetApp(identityId: string, username: string) {
    return createApp({
        databaseUrl: databaseUrl!,
        widgets: { now: () => NOW },
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(
                    /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
                )
                if (!match || match[1] !== `token-${identityId}`) return null
                return {
                    id: `session-${identityId}`,
                    userId: identityId,
                    expiresAt: new Date(Date.now() + 3_600_000),
                    user: {
                        id: identityId,
                        email: `${username}@example.test`,
                        name: username,
                        image: null,
                    },
                }
            },
            loadProfile: async (id: string) =>
                id === identityId
                    ? {
                          id,
                          username,
                          role: "user" as const,
                          isPrivate: false,
                          profileCompleted: true,
                          moderatorRegions: [],
                      }
                    : null,
        },
    })
}

function authHeaders(userId: string, extra: Record<string, string> = {}) {
    return {
        cookie: `better-auth.session_token=token-${userId}`,
        ...extra,
    }
}

function assertSize(rawBody: string, label: string): number {
    const bytes = Buffer.byteLength(rawBody, "utf8")
    expect(bytes, `${label} payload bytes`).toBeLessThanOrEqual(
        WIDGET_PAYLOAD_MAX_BYTES,
    )
    return bytes
}

describe.skipIf(databaseUrl === null)("widget bundle endpoints", () => {
    beforeAll(async () => {
        if (!databaseUrl) return
        const client = new Client({ connectionString: databaseUrl })
        await client.connect()
        fixture = await createFixture(client)
    })

    afterAll(async () => {
        if (fixture) {
            await cleanup(fixture.client)
            await fixture.client.end().catch(() => {})
        }
    })

    test("each widget endpoint returns everything its widget shows in one response, under 3 KB, with sized image addresses", async () => {
        const app = createWidgetApp(fixture!.viewer.id, fixture!.viewer.username)
        const viewerHeaders = authHeaders(fixture!.viewer.id)

        const measured: Record<string, number> = {}
        const get = async (path: string, headers: Record<string, string> = {}) => {
            const response = await app.handle(
                new Request(`http://localhost${path}`, { headers }),
            )
            const raw = await response.text()
            return { response, raw, body: raw ? JSON.parse(raw) : null }
        }

        const home = await get("/v1/widgets/home", viewerHeaders)
        expect(home.response.status).toBe(200)
        expect(home.body.kind).toBe("home")
        expect(home.body.v).toBe(1)
        expect(typeof home.body.server_time).toBe("string")
        expect(home.body.daily.date).toBe("2099-12-11")
        expect(typeof home.body.daily.cafe.slug).toBe("string")
        expect(home.body.daily.cafe.slug).not.toBe(fixture!.testCafeSlug)
        expect(typeof home.body.daily.why).toBe("string")
        expect(typeof home.body.cafe_images).toBe("object")
        expect(home.body.cafe_images).not.toBeNull()
        for (const url of Object.values(home.body.cafe_images) as string[]) {
            const parsed = new URL(url)
            expect(parsed.protocol).toMatch(/^https?:$/)
            if (parsed.hostname === "cdn.grounds.ph") {
                expect(url).toContain("/cdn-cgi/image/width=640,format=auto/")
            }
        }
        expect(Array.isArray(home.body.leaderboard)).toBe(true)
        expect(home.body.leaderboard).toHaveLength(3)
        expect(home.body.leaderboard[0].rank).toBe(1)
        expect(
            home.body.leaderboard.map((entry: { slug: string }) => entry.slug),
        ).toContain(fixture!.cafeSlugs[0])
        for (const entry of home.body.leaderboard) {
            expect("thumbnail_url" in entry.cafe).toBe(true)
            expect(
                entry.cafe.thumbnail_url === null ||
                    typeof entry.cafe.thumbnail_url === "string",
            ).toBe(true)
        }
        expect(Array.isArray(home.body.activity)).toBe(true)
        expect(home.body.activity).toHaveLength(3)
        expect(home.body.activity[0].excerpt).toBe("Great")
        expect(home.body.activity[0].cafe.thumbnail_url).toContain(
            "/cdn-cgi/image/width=640",
        )
        expect(home.body.activity[0].user.avatar_url).toContain(
            "/cdn-cgi/image/width=128",
        )
        measured.home = assertSize(home.raw, "home")

        const journey = await get("/v1/widgets/journey", viewerHeaders)
        expect(journey.response.status).toBe(200)
        expect(journey.body.kind).toBe("journey")
        expect(journey.body.visited).toBe(3)
        expect(journey.body.visits).toBe(3)
        expect(journey.body.reviews).toBe(1)
        expect(journey.body.badges).toBe(1)
        expect(journey.body.badge_list.map((b: { name: string }) => b.name)).toContain(
            fixture!.badgeName,
        )
        expect(journey.body.streak).toBe(3)
        expect(typeof journey.body.next_milestone).toBe("string")
        expect(journey.body.badge_list[0].key).toBeString()
        expect(journey.body.badge_list[0].key.length).toBeGreaterThan(0)
        expect(journey.body.badge_list[0].icon_key).toBe("Compass")
        expect(journey.body.recent_visits).toHaveLength(3)
        expect(
            journey.body.recent_visits.map((v: { slug: string }) => v.slug),
        ).toEqual(fixture!.cafeSlugs)
        for (const visit of journey.body.recent_visits) {
            expect(typeof visit.name).toBe("string")
            expect(Number.isNaN(Date.parse(visit.visited_at))).toBe(false)
            expect(typeof visit.visit_count).toBe("number")
            expect(visit.thumbnail_url).toContain("/cdn-cgi/image/width=640,format=auto")
            expect(visit.thumbnail_url).toContain(`/cafes/`)
        }
        measured.journey = assertSize(journey.raw, "journey")

        const blogs = await get("/v1/widgets/blogs")
        expect(blogs.response.status).toBe(200)
        expect(blogs.body.kind).toBe("blogs")
        expect(blogs.body.posts).toHaveLength(3)
        expect(blogs.body.posts.map((p: { slug: string }) => p.slug)).toEqual(
            fixture!.blogSlugs,
        )
        for (const post of blogs.body.posts) {
            expect(typeof post.title).toBe("string")
            expect(typeof post.published_at).toBe("string")
        }
        expect(JSON.stringify(blogs.body)).not.toContain(fixture!.testCafeSlug)
        expect(JSON.stringify(blogs.body)).not.toContain("Widget Draft Post")
        for (const post of blogs.body.posts) {
            expect(post.cover_url).toBe(
                "https://cdn.grounds.ph/cdn-cgi/image/width=640,format=auto/blogs/cover.webp",
            )
        }
        measured.blogs = assertSize(blogs.raw, "blogs")

        const activity = await get("/v1/widgets/activity", viewerHeaders)
        expect(activity.response.status).toBe(200)
        expect(activity.body.kind).toBe("activity")
        expect(activity.body.activity).toHaveLength(3)
        for (const item of activity.body.activity) {
            expect(["visit", "review"]).toContain(item.action)
            expect(typeof item.user.username).toBe("string")
            expect(typeof item.cafe.slug).toBe("string")
            expect(Number.isNaN(Date.parse(item.at))).toBe(false)
        }
        expect(JSON.stringify(activity.body)).not.toContain("Hidden")
        expect(activity.body.activity[0].action).toBe("review")
        expect(activity.body.activity[0].excerpt).toBe("Great")
        expect(activity.body.activity[1].excerpt).toBe("Nice")
        expect(activity.body.activity[2].excerpt).toBeNull()
        for (const item of activity.body.activity) {
            expect(item.cafe.thumbnail_url).toContain("/cdn-cgi/image/width=640")
            expect(item.user.avatar_url).toContain("/cdn-cgi/image/width=128")
        }
        measured.activity = assertSize(activity.raw, "activity")

        const daily = await get("/v1/widgets/daily?days=5")
        expect(daily.response.status).toBe(200)
        expect(daily.body.kind).toBe("daily")
        expect(daily.body.daily).toHaveLength(5)
        expect(daily.body.daily.map((d: { date: string }) => d.date)).toEqual([
            "2099-12-11",
            "2099-12-12",
            "2099-12-13",
            "2099-12-14",
            "2099-12-15",
        ])
        for (const day of daily.body.daily) {
            expect(day.cafe.slug).not.toBe(fixture!.testCafeSlug)
            if (day.cafe) {
                const imageUrl = new URL(daily.body.cafe_images[day.cafe.slug])
                expect(imageUrl.protocol).toMatch(/^https?:$/)
                if (imageUrl.hostname === "cdn.grounds.ph") {
                    expect(imageUrl.pathname).toContain(
                        "/cdn-cgi/image/width=640,format=auto/",
                    )
                }
            }
        }
        expect(daily.body.days).toHaveLength(5)
        measured.daily = assertSize(daily.raw, "daily")

        const nearby = await get(
            "/v1/widgets/nearby?lat=14.55&lng=121.02",
            viewerHeaders,
        )
        expect(nearby.response.status).toBe(200)
        expect(nearby.body.kind).toBe("nearby")
        expect(nearby.body.nearby).toHaveLength(3)
        expect(nearby.body.nearby.map((c: { slug: string }) => c.slug)).toEqual(
            fixture!.cafeSlugs,
        )
        expect(nearby.body.nearby[0].distance_m).toBeLessThanOrEqual(
            nearby.body.nearby[1].distance_m,
        )
        expect(JSON.stringify(nearby.body)).not.toContain(fixture!.testCafeSlug)
        for (const item of nearby.body.nearby) {
            expect(typeof item.thumbnail_url).toBe("string")
            expect(item.thumbnail_url).toContain("/cdn-cgi/image/width=640,format=auto")
        }
        measured.nearby = assertSize(nearby.raw, "nearby")
        if (process.env.WIDGET_SIZE_REPORT === "1") {
            console.log(`[widgets] measured payload bytes ${JSON.stringify(measured)}`)
        }

        // Ensure the size report stays honest: every measured payload is under 3 KB.
        const sizes = widgetResponseSizes(measured)
        expect(sizes.max_bytes).toBeLessThanOrEqual(WIDGET_PAYLOAD_MAX_BYTES)
    })

    test("shared parts are public and personal parts are not", async () => {
        const app = createWidgetApp(fixture!.viewer.id, fixture!.viewer.username)
        const viewerHeaders = authHeaders(fixture!.viewer.id)

        for (const path of [
            "/v1/widgets/home",
            "/v1/widgets/journey",
            "/v1/widgets/activity",
            "/v1/widgets/nearby?lat=14.55&lng=121.02",
        ]) {
            const anonymous = await app.handle(
                new Request(`http://localhost${path}`),
            )
            expect(anonymous.status, `${path} anonymous`).toBe(401)
            const body = (await anonymous.json()) as { error: { code: string } }
            expect(body.error.code).toBe("unauthenticated")

            const response = await app.handle(
                new Request(`http://localhost${path}`, { headers: viewerHeaders }),
            )
            expect(response.status, `${path} signed-in`).toBe(200)
            expect(response.headers.get("cache-control")).toContain("private")
            expect(response.headers.get("cache-control")).not.toContain("public")
            expect(response.headers.get("cache-control")).toContain("max-age=900")
            expect(response.headers.get("vary")?.toLowerCase()).toContain(
                "authorization",
            )
        }

        for (const path of [
            "/v1/widgets/blogs",
            "/v1/widgets/daily?days=5",
            "/v1/widgets/public/daily",
            "/v1/widgets/public/leaderboard",
            "/v1/widgets/public/home",
        ]) {
            const response = await app.handle(
                new Request(`http://localhost${path}`),
            )
            expect(response.status, path).toBe(200)
            expect(response.headers.get("cache-control"), path).toContain("public")
            expect(response.headers.get("cache-control"), path).toContain(
                "max-age=900",
            )
            const body = (await response.json()) as Record<string, unknown>
            expect(body.kind, path).toBeString()
            expect(body.v, path).toBe(1)
            expect(body.version, path).toBe(1)
        }

        const publicLb = await app.handle(
            new Request("http://localhost/v1/widgets/public/leaderboard"),
        )
        const publicLbBody = (await publicLb.json()) as {
            month: string
            top_cafes: Array<{
                slug: string
                name: string
                score: number
                thumbnail_url: string | null
            }>
        }
        expect(publicLbBody.month).toMatch(/^\d{4}-\d{2}$/)
        expect(Array.isArray(publicLbBody.top_cafes)).toBe(true)
        for (const cafe of publicLbBody.top_cafes) {
            expect(typeof cafe.slug).toBe("string")
            expect(typeof cafe.name).toBe("string")
            expect(typeof cafe.score).toBe("number")
            expect(cafe.thumbnail_url === null || typeof cafe.thumbnail_url === "string").toBe(true)
            expect(JSON.stringify(cafe)).not.toContain(fixture!.testCafeSlug)
        }

        const publicLeaderboard = await app.handle(
            new Request("http://localhost/v1/widgets/public/leaderboard"),
        )
        const publicBody = (await publicLeaderboard.json()) as {
            leaderboard: Array<{ cafe: { slug: string } }>
        }
        const home = await app.handle(
            new Request("http://localhost/v1/widgets/home", {
                headers: viewerHeaders,
            }),
        )
        const homeBody = (await home.json()) as {
            leaderboard: Array<{ cafe: { slug: string } }>
        }
        expect(publicBody.leaderboard.map((e) => e.cafe.slug)).toEqual(
            homeBody.leaderboard.map((e) => e.cafe.slug),
        )

        const badDays = await app.handle(
            new Request("http://localhost/v1/widgets/daily?days=0"),
        )
        expect(badDays.status).toBe(422)
    })

    test("every response has a strong validator and an unchanged request returns no body", async () => {
        const app = createWidgetApp(fixture!.viewer.id, fixture!.viewer.username)
        const viewerHeaders = authHeaders(fixture!.viewer.id)
        const endpoints: Array<{ path: string; headers: Record<string, string> }> = [
            { path: "/v1/widgets/home", headers: viewerHeaders },
            { path: "/v1/widgets/journey", headers: viewerHeaders },
            { path: "/v1/widgets/activity", headers: viewerHeaders },
            { path: "/v1/widgets/blogs", headers: {} },
            { path: "/v1/widgets/daily?days=5", headers: {} },
            { path: "/v1/widgets/nearby?lat=14.55&lng=121.02", headers: viewerHeaders },
            { path: "/v1/widgets/public/daily", headers: {} },
            { path: "/v1/widgets/public/leaderboard", headers: {} },
        ]

        for (const endpoint of endpoints) {
            const first = await app.handle(
                new Request(`http://localhost${endpoint.path}`, {
                    headers: endpoint.headers,
                }),
            )
            expect(first.status, endpoint.path).toBe(200)
            const etag = first.headers.get("etag")
            expect(etag, `${endpoint.path} etag`).not.toBeNull()
            expect(etag!).toMatch(/^"[0-9a-f]{64}"$/)
            expect(etag!.startsWith("W/")).toBe(false)
            const firstBody = await first.text()
            expect(Buffer.byteLength(firstBody, "utf8")).toBeLessThanOrEqual(
                WIDGET_PAYLOAD_MAX_BYTES,
            )

            const repeat = await app.handle(
                new Request(`http://localhost${endpoint.path}`, {
                    headers: endpoint.headers,
                }),
            )
            expect(repeat.status, endpoint.path).toBe(200)
            expect(repeat.headers.get("etag"), `${endpoint.path} repeat etag`).toBe(
                etag,
            )
            expect(await repeat.text(), `${endpoint.path} repeat body`).toBe(firstBody)

            let currentEtag = etag!
            let conditional: Response | null = null
            for (let attempt = 0; attempt < 3; attempt += 1) {
                conditional = await app.handle(
                    new Request(`http://localhost${endpoint.path}`, {
                        headers: {
                            ...endpoint.headers,
                            "if-none-match": currentEtag,
                        },
                    }),
                )
                if (conditional.status === 304) break
                // A concurrently changed shared fixture changes the payload;
                // capture its fresh validator and try the unchanged request again.
                if (conditional.status === 200) {
                    const fresh = conditional.headers.get("etag")
                    await conditional.text()
                    if (!fresh || fresh === currentEtag) break
                    currentEtag = fresh
                    continue
                }
                break
            }
            expect(conditional!.status, endpoint.path).toBe(304)
            expect(conditional!.headers.get("etag")).toBe(currentEtag)
            expect(conditional!.headers.get("x-request-id")).toBeTruthy()
            expect(await conditional!.text()).toBe("")
        }
    })

    test("the scheduled materialiser writes per-person snapshots that the endpoints read", async () => {
        const app = createWidgetApp(fixture!.viewer.id, fixture!.viewer.username)
        const viewerHeaders = authHeaders(fixture!.viewer.id)
        const client = fixture!.client

        await client.query(
            "DELETE FROM widget_snapshots WHERE user_id = $1",
            [fixture!.viewer.id],
        )

        const result = await materialiseWidgetSnapshots({
            databaseUrl: databaseUrl!,
            now: NOW,
        })
        expect(result.snapshotsWritten).toBeGreaterThanOrEqual(3)

        const rows = await client.query<{
            kind: string
            etag: string
            payload: Record<string, unknown>
        }>(
            `SELECT kind, etag, payload FROM widget_snapshots
             WHERE user_id = $1 ORDER BY kind`,
            [fixture!.viewer.id],
        )
        expect(rows.rows.map((row) => row.kind)).toEqual([
            "activity",
            "home",
            "journey",
        ])
        for (const row of rows.rows) {
            expect(row.payload.kind).toBe(row.kind)
            expect(row.etag).toMatch(/^"[0-9a-f]{64}"$/)
            expect(JSON.stringify(row.payload)).not.toContain("actorId")
            expect(JSON.stringify(row.payload)).not.toContain("isPrivate")
        }

        const homeRow = rows.rows.find((row) => row.kind === "home")!
        const home = await app.handle(
            new Request("http://localhost/v1/widgets/home", {
                headers: viewerHeaders,
            }),
        )
        expect(home.status).toBe(200)
        expect(home.headers.get("etag")).toBe(homeRow.etag)
    })

    test("materialising only home still computes the activity feed", async () => {
        const client = fixture!.client
        await client.query(
            "DELETE FROM widget_snapshots WHERE user_id = $1 AND kind = $2",
            [fixture!.viewer.id, "home"],
        )
        const result = await materialiseWidgetSnapshots({
            databaseUrl: databaseUrl!,
            now: NOW,
            kinds: ["home"],
            userIds: [fixture!.viewer.id],
        })
        expect(result.snapshotsWritten).toBe(1)
        const rows = await client.query<{ payload: Record<string, unknown> }>(
            `SELECT payload FROM widget_snapshots
             WHERE user_id = $1 AND kind = 'home'`,
            [fixture!.viewer.id],
        )
        expect(rows.rows).toHaveLength(1)
        const activity = rows.rows[0]!.payload.activity
        expect(Array.isArray(activity)).toBe(true)
        expect(activity).toHaveLength(3)
    })
})
