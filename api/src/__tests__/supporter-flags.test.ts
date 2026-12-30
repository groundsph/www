import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { createRequire } from "node:module"
import { Client } from "pg"
import { localDatabaseUrl } from "./support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function safeDatabaseUrl(raw: string | null): string | null {
    if (!raw) return null
    try {
        const database = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""))
        if (database === "groundsph" || !database) return null
    } catch {
        return null
    }
    return raw
}

async function reachable(raw: string | null): Promise<string | null> {
    const candidate = safeDatabaseUrl(raw)
    if (!candidate) return null
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT is_supporter, supporter_expires_at FROM \"user\" LIMIT 0")
        await client.query("SELECT 1 FROM cafe_visits LIMIT 0")
        await client.query("SELECT 1 FROM contribution_logs LIMIT 0")
        await client.query("SELECT 1 FROM owner_review_responses LIMIT 0")
        await client.query("SELECT 1 FROM follow_requests LIMIT 0")
        await client.query("SELECT 1 FROM blog_posts LIMIT 0")
        await client.query("SELECT 1 FROM collections LIMIT 0")
        await client.query("SELECT 1 FROM cafe_crawls LIMIT 0")
        await client.query("SELECT 1 FROM events LIMIT 0")
        await client.query("SELECT 1 FROM rate_limit_buckets LIMIT 0")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await reachable(localDatabaseUrl())
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../app")

const client = databaseUrl === null ? null : new Client({ connectionString: databaseUrl })
if (client) await client.connect()

const RUN = `sb4${randomUUID().replace(/-/g, "").slice(0, 8)}`
const SEARCH_IP = "198.51.100.240"

const userIds: string[] = []
const cafeIds: string[] = []
const blogPostIds: string[] = []
const collectionIds: string[] = []
const crawlIds: string[] = []
const eventIds: string[] = []

async function query<T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
): Promise<T[]> {
    if (!client) throw new Error("test database is unavailable")
    const result = await client.query(text, params)
    return result.rows as T[]
}

afterEach(async () => {
    if (!client) return
    const cafes = cafeIds.splice(0)
    const users = userIds.splice(0)
    const posts = blogPostIds.splice(0)
    const collections = collectionIds.splice(0)
    const crawls = crawlIds.splice(0)
    const events = eventIds.splice(0)

    if (events.length > 0) {
        await query("DELETE FROM events WHERE id = ANY($1::uuid[])", [events])
    }
    if (posts.length > 0) {
        await query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [posts])
    }
    if (collections.length > 0) {
        await query("DELETE FROM collections WHERE id = ANY($1::uuid[])", [collections])
    }
    if (crawls.length > 0) {
        await query("DELETE FROM cafe_crawls WHERE id = ANY($1::uuid[])", [crawls])
    }
    if (cafes.length > 0) {
        await query("DELETE FROM reviews WHERE cafe_id = ANY($1::uuid[])", [cafes])
        await query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafes])
    }
    if (users.length > 0) {
        await query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [users])
    }
    await query(
        "DELETE FROM rate_limit_buckets WHERE scope = 'search' AND subject_id = $1",
        [SEARCH_IP],
    )
})

afterAll(async () => {
    await client?.end().catch(() => {})
})

interface FixtureUser {
    id: string
    username: string
    name: string
}

async function createUser(
    label: string,
    options: {
        isSupporter?: boolean
        supporterExpiresAt?: Date | null
        isPrivate?: boolean
        role?: string
    } = {},
): Promise<FixtureUser> {
    const id = randomUUID()
    const username = `${RUN}_${label}`
    const name = `Supporter Flag ${label}`
    await query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed, image,
             is_supporter, support_since, supporter_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10)`,
        [
            id,
            name,
            `${username}@example.test`,
            username,
            options.role ?? "user",
            options.isPrivate ?? false,
            `https://cdn.test/${username}.jpg`,
            options.isSupporter ?? false,
            options.isSupporter ? new Date(Date.now() - 30 * 86400000) : null,
            options.supporterExpiresAt ?? null,
        ],
    )
    userIds.push(id)
    return { id, username, name }
}

async function createCafe(
    label: string,
    region: string,
    contributorId?: string,
): Promise<{ id: string; slug: string; name: string; region: string }> {
    const id = randomUUID()
    const slug = `${RUN}-cafe-${label}`
    const name = `Supporter Flag Cafe ${label} ${RUN}`
    await query(
        `INSERT INTO cafes
            (id, name, slug, thumbnail, address_display, city_municipality, province, region,
             price_level, is_test, is_published, is_active, contributor_id)
         VALUES ($1, $2, $3, $4, '1 Test Street', 'Test City', 'Test Province', $5,
                 'mid', false, true, true, $6)`,
        [id, name, slug, `https://cdn.test/${slug}.jpg`, region, contributorId ?? null],
    )
    cafeIds.push(id)
    return { id, slug, name, region }
}

async function seedFollow(followerId: string, followingId: string, createdAt = new Date()): Promise<void> {
    await query(
        `INSERT INTO user_follows (id, follower_id, following_id, created_at)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), followerId, followingId, createdAt],
    )
}

async function seedVisit(
    userId: string,
    cafeId: string,
    visitedAt = new Date(),
    companions: string[] | null = null,
): Promise<void> {
    await query(
        `INSERT INTO cafe_visits (id, user_id, cafe_id, visited_at, companions)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), userId, cafeId, visitedAt, companions],
    )
}

async function seedContribution(userId: string, cafeId: string, createdAt = new Date()): Promise<void> {
    await query(
        `INSERT INTO contribution_logs (id, user_id, cafe_id, action_type, details, created_at)
         VALUES ($1, $2, $3, 'UPDATE', '{"field":"hours"}', $4)`,
        [randomUUID(), userId, cafeId, createdAt],
    )
}

async function seedReview(input: {
    userId: string
    cafeId: string
    comment: string
    createdAt?: Date
}): Promise<string> {
    const id = randomUUID()
    await query(
        `INSERT INTO reviews (id, cafe_id, user_id, rating, comment, status, images, created_at)
         VALUES ($1, $2, $3, 5, $4, 'published', $5, $6)`,
        [
            id,
            input.cafeId,
            input.userId,
            input.comment,
            [`https://cdn.test/${id}.jpg`],
            input.createdAt ?? new Date(),
        ],
    )
    return id
}

async function seedBlogPost(authorId: string, cafeId: string, label: string): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `${RUN}-post-${label}`
    await query(
        `INSERT INTO blog_posts
            (id, author_id, cafe_id, title, slug, content, excerpt, status, category,
             featured, views_count, published_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'Supporter flag post', 'Excerpt', 'published', 'news',
                 false, 0, now(), now(), now())`,
        [id, authorId, cafeId, `Post ${label} ${RUN}`, slug],
    )
    blogPostIds.push(id)
    return { id, slug }
}

async function seedCollection(userId: string, cafeId: string, label: string): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `${RUN}-collection-${label}`
    await query(
        `INSERT INTO collections
            (id, user_id, title, slug, description, cover_image, items, item_count,
             is_public, created_at)
         VALUES ($1, $2, $3, $4, 'A list', $5, $6::jsonb, 1, true, now())`,
        [
            id,
            userId,
            `Collection ${label} ${RUN}`,
            slug,
            `https://cdn.test/${slug}.jpg`,
            JSON.stringify([{ cafeId }]),
        ],
    )
    collectionIds.push(id)
    return { id, slug }
}

async function seedCrawl(userId: string, label: string): Promise<{ id: string; slug: string }> {
    const id = randomUUID()
    const slug = `${RUN}-crawl-${label}`
    await query(
        `INSERT INTO cafe_crawls
            (id, user_id, title, slug, description, cover_image, status, is_public,
             item_count, created_at)
         VALUES ($1, $2, $3, $4, 'A route', $5, 'published', true, 1, now())`,
        [id, userId, `Crawl ${label} ${RUN}`, slug, `https://cdn.test/${slug}.jpg`],
    )
    crawlIds.push(id)
    return { id, slug }
}

async function seedEvent(creatorId: string, cafeId: string, label: string): Promise<{ id: string }> {
    const id = randomUUID()
    const start = new Date(Date.now() + 7 * 86400000)
    await query(
        `INSERT INTO events
            (id, title, description, start_date, location_name, address, region, cafe_id,
             ticket_link, is_national, status, created_by, created_at, updated_at)
         VALUES ($1, $2, 'A meetup', $3, 'Test Venue', '1 Test Street', 'Test Region', $4,
                 'https://example.test/tickets', false, 'published'::event_status, $5, now(), now())`,
        [id, `Event ${label} ${RUN}`, start, cafeId, creatorId],
    )
    eventIds.push(id)
    return { id }
}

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
                        name: "Supporter Flag Tester",
                        image: null,
                    },
                }
            },
        },
    })
}

type App = ReturnType<typeof makeApp>

async function request(
    app: App,
    method: string,
    pathname: string,
    options: {
        userId?: string
        body?: unknown
        headers?: Record<string, string>
    } = {},
): Promise<{ response: Response; body: any }> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.userId) headers["x-test-user"] = options.userId
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${pathname}`, {
            method,
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

const SUPPORTER_DETAIL_KEYS = /support|amount|provider/i

function expectPersonFlag(
    person: any,
    expected: boolean,
    label: string,
    allowedSupporterKeys: string[] = ["is_supporter"],
): void {
    expect(person, `${label}: person is missing`).toBeTruthy()
    expect(typeof person.is_supporter, `${label}: is_supporter is boolean`).toBe("boolean")
    expect(person.is_supporter, `${label}: is_supporter`).toBe(expected)
    const supporterKeys = Object.keys(person).filter((key) =>
        SUPPORTER_DETAIL_KEYS.test(key),
    )
    expect(supporterKeys.sort(), `${label}: only allowed Supporter fields are exposed`).toEqual(
        [...allowedSupporterKeys].sort(),
    )
}

function byId<T extends { id?: string; user_id?: string; userId?: string }>(
    rows: T[],
    id: string,
): T | undefined {
    return rows.find(
        (row) => row.id === id || row.user_id === id || row.userId === id,
    )
}

describe("Supporter flags on person photo responses", () => {
    test.skipIf(databaseUrl === null)(
        "[test] every person photo surface carries is_supporter for active, expired and non-Supporters",
        async () => {
            const app = makeApp()
            const future = new Date(Date.now() + 24 * 3600 * 1000)
            const past = new Date(Date.now() - 24 * 3600 * 1000)
            const region = `Region ${RUN}`

            const active = await createUser("active", {
                isSupporter: true,
                supporterExpiresAt: future,
            })
            const expired = await createUser("expired", {
                isSupporter: true,
                supporterExpiresAt: past,
            })
            const regular = await createUser("regular", { isSupporter: false })
            const viewer = await createUser("viewer")
            const followTarget = await createUser("target")
            const requestTarget = await createUser("requests", { isPrivate: true })

            const mainCafe = await createCafe("main", region, active.id)
            const expiredCafe = await createCafe("expired", region, expired.id)

            await seedFollow(viewer.id, active.id)
            await seedFollow(viewer.id, expired.id)
            await seedFollow(viewer.id, regular.id)
            await seedFollow(active.id, followTarget.id)
            await seedFollow(expired.id, followTarget.id)
            await seedFollow(regular.id, followTarget.id)
            await seedFollow(followTarget.id, active.id)
            await seedFollow(followTarget.id, expired.id)
            await seedFollow(followTarget.id, regular.id)

            for (const requester of [active, expired, regular]) {
                await query(
                    `INSERT INTO follow_requests (requester_id, target_id, status)
                     VALUES ($1, $2, 'pending')`,
                    [requester.id, requestTarget.id],
                )
            }

            const baseTime = Date.now()
            let minute = 1
            for (const person of [active, expired, regular]) {
                await seedVisit(
                    person.id,
                    mainCafe.id,
                    new Date(baseTime - minute * 60000),
                )
                await seedContribution(
                    person.id,
                    mainCafe.id,
                    new Date(baseTime - minute * 60000),
                )
                minute += 1
            }
            const expiredReviewId = await seedReview({
                userId: expired.id,
                cafeId: mainCafe.id,
                comment: "Expired review",
                createdAt: new Date(baseTime - 3000),
            })
            const activeReviewId = await seedReview({
                userId: active.id,
                cafeId: mainCafe.id,
                comment: "Active review",
                createdAt: new Date(baseTime - 2000),
            })
            const regularReviewId = await seedReview({
                userId: regular.id,
                cafeId: mainCafe.id,
                comment: "Regular review",
                createdAt: new Date(baseTime - 1000),
            })
            await query(
                `INSERT INTO owner_review_responses (id, review_id, owner_id, response)
                 VALUES ($1, $2, $3, 'Thanks for visiting')`,
                [randomUUID(), expiredReviewId, active.id],
            )
            await seedVisit(
                viewer.id,
                mainCafe.id,
                new Date(baseTime),
                [active.id, expired.id, regular.id],
            )

            const activePost = await seedBlogPost(active.id, mainCafe.id, "active")
            const expiredPost = await seedBlogPost(expired.id, mainCafe.id, "expired")
            const regularPost = await seedBlogPost(regular.id, mainCafe.id, "regular")
            const activeCollection = await seedCollection(active.id, mainCafe.id, "active")
            const expiredCollection = await seedCollection(expired.id, mainCafe.id, "expired")
            const regularCollection = await seedCollection(regular.id, mainCafe.id, "regular")
            const activeCrawl = await seedCrawl(active.id, "active")
            const expiredCrawl = await seedCrawl(expired.id, "expired")
            const regularCrawl = await seedCrawl(regular.id, "regular")
            const activeEvent = await seedEvent(active.id, mainCafe.id, "active")
            const expiredEvent = await seedEvent(expired.id, mainCafe.id, "expired")
            const regularEvent = await seedEvent(regular.id, mainCafe.id, "regular")

            const expected: Array<[FixtureUser, boolean]> = [
                [active, true],
                [expired, false],
                [regular, false],
            ]

            const feed = await request(app, "GET", "/v1/me/feed?limit=50", {
                userId: viewer.id,
            })
            expect(feed.response.status).toBe(200)
            const feedGroup = (feed.body.data as any[]).find(
                (group) => group.cafe_id === mainCafe.id,
            )
            expect(feedGroup, "feed group").toBeTruthy()
            for (const [person, flag] of expected) {
                expectPersonFlag(
                    feedGroup.visitors.find((visitor: any) => visitor.id === person.id),
                    flag,
                    `feed visitor ${person.username}`,
                )
            }

            const recent = await request(app, "GET", "/v1/reviews/recent?limit=100")
            expect(recent.response.status).toBe(200)
            for (const [reviewId, person, flag] of [
                [activeReviewId, active, true],
                [expiredReviewId, expired, false],
                [regularReviewId, regular, false],
            ] as const) {
                const review = (recent.body.data as any[]).find((row) => row.id === reviewId)
                expect(review, "recent review").toBeTruthy()
                expectPersonFlag(review.author, flag, `recent review author ${person.username}`)
            }

            const cafeReviews = await request(
                app,
                "GET",
                `/v1/cafes/${mainCafe.slug}/reviews?limit=100`,
            )
            expect(cafeReviews.response.status).toBe(200)
            for (const [reviewId, person, flag] of [
                [activeReviewId, active, true],
                [expiredReviewId, expired, false],
                [regularReviewId, regular, false],
            ] as const) {
                const review = (cafeReviews.body.data as any[]).find(
                    (row) => row.id === reviewId,
                )
                expect(review, "cafe review").toBeTruthy()
                expectPersonFlag(review.author, flag, `cafe review author ${person.username}`)
                if (reviewId === expiredReviewId) {
                    expectPersonFlag(review.owner_response.owner, true, "owner response")
                }
            }

            const mineActive = await request(
                app,
                "GET",
                `/v1/cafes/${mainCafe.slug}/reviews/mine`,
                { userId: active.id },
            )
            expect(mineActive.response.status).toBe(200)
            expectPersonFlag(mineActive.body.author, true, "mine review active")

            const mineExpired = await request(
                app,
                "GET",
                `/v1/cafes/${mainCafe.slug}/reviews/mine`,
                { userId: expired.id },
            )
            expect(mineExpired.response.status).toBe(200)
            expectPersonFlag(mineExpired.body.author, false, "mine review expired")

            const detail = await request(
                app,
                "GET",
                `/v1/cafes/${mainCafe.slug}?include=reviews,contributions,visits`,
            )
            expect(detail.response.status).toBe(200)
            expectPersonFlag(detail.body.data.contributor, true, "cafe detail contributor")

            const expiredDetail = await request(app, "GET", `/v1/cafes/${expiredCafe.slug}`)
            expect(expiredDetail.response.status).toBe(200)
            expectPersonFlag(
                expiredDetail.body.data.contributor,
                false,
                "expired cafe contributor",
            )

            const detailReviews = (detail.body.included.reviews as any).reviews as any[]
            for (const [reviewId, person, flag] of [
                [activeReviewId, active, true],
                [expiredReviewId, expired, false],
                [regularReviewId, regular, false],
            ] as const) {
                const review = detailReviews.find((row) => row.id === reviewId)
                expect(review, "included cafe review").toBeTruthy()
                expectPersonFlag(
                    review.author,
                    flag,
                    `included cafe review author ${person.username}`,
                )
                if (reviewId === expiredReviewId) {
                    expectPersonFlag(review.owner_response.owner, true, "included owner response")
                }
            }

            const contributions = await request(
                app,
                "GET",
                `/v1/cafes/${mainCafe.slug}/contributions?limit=100`,
            )
            expect(contributions.response.status).toBe(200)
            for (const [person, flag] of expected) {
                const row = (contributions.body.data as any[]).find(
                    (item) => item.author.id === person.id,
                )
                expect(row, "cafe contribution").toBeTruthy()
                expectPersonFlag(row.author, flag, `cafe contribution author ${person.username}`)
            }
            const includedContributions = detail.body.included.contributions as any[]
            for (const [person, flag] of expected) {
                const row = includedContributions.find(
                    (item) => item.author.id === person.id,
                )
                expect(row, "included cafe contribution").toBeTruthy()
                expectPersonFlag(
                    row.author,
                    flag,
                    `included cafe contribution author ${person.username}`,
                )
            }

            const visits = await request(app, "GET", `/v1/cafes/${mainCafe.slug}/visits`)
            expect(visits.response.status).toBe(200)
            for (const [person, flag] of expected) {
                const row = (visits.body.visitors as any[]).find(
                    (item) => item.user_id === person.id,
                )
                expect(row, "cafe visitor").toBeTruthy()
                expectPersonFlag(row, flag, `cafe visitor ${person.username}`)
            }
            const includedVisitors = detail.body.included.visits.visitors as any[]
            for (const [person, flag] of expected) {
                const row = includedVisitors.find((item) => item.user_id === person.id)
                expect(row, "included cafe visitor").toBeTruthy()
                expectPersonFlag(row, flag, `included cafe visitor ${person.username}`)
            }

            const followers = await request(
                app,
                "GET",
                `/v1/users/${followTarget.username}/followers?limit=100`,
            )
            expect(followers.response.status).toBe(200)
            for (const [person, flag] of expected) {
                expectPersonFlag(
                    byId(followers.body.data as any[], person.id),
                    flag,
                    `follower ${person.username}`,
                )
            }

            const following = await request(
                app,
                "GET",
                `/v1/users/${followTarget.username}/following?limit=100`,
            )
            expect(following.response.status).toBe(200)
            for (const [person, flag] of expected) {
                expectPersonFlag(
                    byId(following.body.data as any[], person.id),
                    flag,
                    `following ${person.username}`,
                )
            }

            const followRequests = await request(
                app,
                "GET",
                "/v1/me/follow-requests?limit=100",
                { userId: requestTarget.id },
            )
            expect(followRequests.response.status).toBe(200)
            for (const [person, flag] of expected) {
                const row = (followRequests.body.data as any[]).find(
                    (item) => item.requester.id === person.id,
                )
                expect(row, "follow request").toBeTruthy()
                expectPersonFlag(row.requester, flag, `follow requester ${person.username}`)
            }

            const today = await request(
                app,
                "GET",
                `/v1/visits/today/${mainCafe.slug}`,
                { userId: viewer.id },
            )
            expect(today.response.status).toBe(200)
            expect(today.body.visit, "today visit").toBeTruthy()
            for (const [person, flag] of expected) {
                const companion = (today.body.visit.companions as any[]).find(
                    (item) => item.id === person.id,
                )
                expect(companion, "visit companion").toBeTruthy()
                expectPersonFlag(companion, flag, `companion ${person.username}`)
            }

            const leaderboard = await request(
                app,
                "GET",
                `/v1/explore/leaderboards/users?region=${encodeURIComponent(region)}&limit=100`,
            )
            expect(leaderboard.response.status).toBe(200)
            for (const [person, flag] of expected) {
                const row = (leaderboard.body.leaderboard as any[]).find(
                    (item) => item.userId === person.id,
                )
                expect(row, "leaderboard user").toBeTruthy()
                expectPersonFlag(row, flag, `leaderboard user ${person.username}`)
            }

            const blogList = await request(
                app,
                "GET",
                `/v1/blog/posts?cafe_id=${mainCafe.id}&limit=100`,
            )
            expect(blogList.response.status).toBe(200)
            for (const [post, person, flag] of [
                [activePost, active, true],
                [expiredPost, expired, false],
                [regularPost, regular, false],
            ] as const) {
                const row = (blogList.body.data as any[]).find((item) => item.id === post.id)
                expect(row, "blog post").toBeTruthy()
                expectPersonFlag(row.author, flag, `blog author ${person.username}`)
            }
            const blogDetail = await request(app, "GET", `/v1/blog/posts/${activePost.slug}`)
            expect(blogDetail.response.status).toBe(200)
            expectPersonFlag(blogDetail.body.author, true, "blog detail author")

            const crawlList = await request(
                app,
                "GET",
                `/v1/community/crawls?search=${RUN}&limit=100`,
            )
            expect(crawlList.response.status).toBe(200)
            for (const [crawl, person, flag] of [
                [activeCrawl, active, true],
                [expiredCrawl, expired, false],
                [regularCrawl, regular, false],
            ] as const) {
                const row = (crawlList.body.data as any[]).find((item) => item.id === crawl.id)
                expect(row, "crawl list").toBeTruthy()
                expectPersonFlag(row.author, flag, `crawl author ${person.username}`)
            }
            const crawlDetail = await request(
                app,
                "GET",
                `/v1/community/crawls/slug/${activeCrawl.slug}`,
            )
            expect(crawlDetail.response.status).toBe(200)
            expectPersonFlag(crawlDetail.body.author, true, "crawl detail author")
            const profileCrawls = await request(
                app,
                "GET",
                `/v1/users/${expired.username}/crawls?limit=100`,
            )
            expect(profileCrawls.response.status).toBe(200)
            expectPersonFlag(
                (profileCrawls.body.data as any[])[0]?.author,
                false,
                "profile crawl author",
            )

            const collectionList = await request(
                app,
                "GET",
                `/v1/community/collections?search=${RUN}&limit=100`,
            )
            expect(collectionList.response.status).toBe(200)
            for (const [collection, person, flag] of [
                [activeCollection, active, true],
                [expiredCollection, expired, false],
                [regularCollection, regular, false],
            ] as const) {
                const row = (collectionList.body.data as any[]).find(
                    (item) => item.id === collection.id,
                )
                expect(row, "collection list").toBeTruthy()
                expectPersonFlag(row.author, flag, `collection author ${person.username}`)
            }
            const collectionDetail = await request(
                app,
                "GET",
                `/v1/community/collections/${activeCollection.slug}`,
            )
            expect(collectionDetail.response.status).toBe(200)
            expectPersonFlag(collectionDetail.body.author, true, "collection detail author")

            const eventList = await request(
                app,
                "GET",
                `/v1/community/events?cafe_id=${mainCafe.id}&limit=100`,
            )
            expect(eventList.response.status).toBe(200)
            for (const [event, person, flag] of [
                [activeEvent, active, true],
                [expiredEvent, expired, false],
                [regularEvent, regular, false],
            ] as const) {
                const row = (eventList.body.data as any[]).find((item) => item.id === event.id)
                expect(row, "event list").toBeTruthy()
                expectPersonFlag(row.creator, flag, `event creator ${person.username}`)
            }
            const eventDetail = await request(
                app,
                "GET",
                `/v1/community/events/${activeEvent.id}`,
            )
            expect(eventDetail.response.status).toBe(200)
            expectPersonFlag(eventDetail.body.creator, true, "event detail creator")

            for (const [person, flag] of expected) {
                const profile = await request(app, "GET", `/v1/users/${person.username}`)
                expect(profile.response.status).toBe(200)
                expectPersonFlag(profile.body, flag, `public profile ${person.username}`, [
                    "is_supporter",
                    "support_since",
                    "supporter_expires_at",
                ])
            }
            const activeMe = await request(app, "GET", "/v1/me", { userId: active.id })
            expect(activeMe.response.status).toBe(200)
            expectPersonFlag(activeMe.body.profile, true, "own profile active", [
                "is_supporter",
                "support_since",
                "supporter_expires_at",
            ])
            const expiredMe = await request(app, "GET", "/v1/me", { userId: expired.id })
            expect(expiredMe.response.status).toBe(200)
            expectPersonFlag(expiredMe.body.profile, false, "own profile expired", [
                "is_supporter",
                "support_since",
                "supporter_expires_at",
            ])

            const rawExpired = await query<{
                is_supporter: boolean
                supporter_expires_at: Date
            }>(
                `SELECT is_supporter, supporter_expires_at FROM "user" WHERE id = $1`,
                [expired.id],
            )
            expect(rawExpired[0]?.is_supporter).toBe(true)
            expect(new Date(rawExpired[0]!.supporter_expires_at).getTime()).toBeLessThan(
                Date.now(),
            )

            const searchHeaders = { "cf-connecting-ip": SEARCH_IP }
            const userSearch = await request(
                app,
                "GET",
                `/v1/search/users?q=${RUN}&limit=100`,
                { userId: viewer.id, headers: searchHeaders },
            )
            expect(userSearch.response.status).toBe(200)
            for (const [person, flag] of expected) {
                expectPersonFlag(
                    byId(userSearch.body as any[], person.id),
                    flag,
                    `user search ${person.username}`,
                )
            }
            const unifiedSearch = await request(
                app,
                "GET",
                `/v1/search?q=${RUN}&limit=20`,
                { headers: searchHeaders },
            )
            expect(unifiedSearch.response.status).toBe(200)
            for (const [person, flag] of expected) {
                expectPersonFlag(
                    byId(unifiedSearch.body.users as any[], person.id),
                    flag,
                    `unified search ${person.username}`,
                )
            }
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] an expired Supporter is false before cleanup and profile fields keep names, types and the same rule",
        async () => {
            const app = makeApp()
            const future = new Date(Date.now() + 24 * 3600 * 1000)
            const past = new Date(Date.now() - 24 * 3600 * 1000)
            const active = await createUser("profileActive", {
                isSupporter: true,
                supporterExpiresAt: future,
            })
            const expired = await createUser("profileExpired", {
                isSupporter: true,
                supporterExpiresAt: past,
            })
            const lifetime = await createUser("profileLifetime", {
                isSupporter: true,
                supporterExpiresAt: null,
            })
            const regular = await createUser("profileRegular", {
                isSupporter: false,
            })

            for (const [person, flag] of [
                [active, true],
                [expired, false],
                [lifetime, true],
                [regular, false],
            ] as const) {
                const me = await request(app, "GET", "/v1/me", { userId: person.id })
                expect(me.response.status).toBe(200)
                const profile = me.body.profile
                expect(profile.is_supporter, `me ${person.username}`).toBe(flag)
                expect(typeof profile.is_supporter).toBe("boolean")
                expect(
                    profile.support_since === null || typeof profile.support_since === "string",
                ).toBe(true)
                expect(
                    profile.supporter_expires_at === null ||
                        typeof profile.supporter_expires_at === "string",
                ).toBe(true)
                const supporterKeys = Object.keys(profile).filter((key) =>
                    SUPPORTER_DETAIL_KEYS.test(key),
                )
                expect(supporterKeys.sort()).toEqual([
                    "is_supporter",
                    "support_since",
                    "supporter_expires_at",
                ])

                const publicProfile = await request(
                    app,
                    "GET",
                    `/v1/users/${person.username}`,
                )
                expect(publicProfile.response.status).toBe(200)
                expect(publicProfile.body.is_supporter, `public ${person.username}`).toBe(flag)
                expect(typeof publicProfile.body.is_supporter).toBe("boolean")
                expect(
                    publicProfile.body.support_since === null ||
                        typeof publicProfile.body.support_since === "string",
                ).toBe(true)
                expect(
                    publicProfile.body.supporter_expires_at === null ||
                        typeof publicProfile.body.supporter_expires_at === "string",
                ).toBe(true)
                const publicSupporterKeys = Object.keys(publicProfile.body).filter((key) =>
                    SUPPORTER_DETAIL_KEYS.test(key),
                )
                expect(publicSupporterKeys.sort()).toEqual([
                    "is_supporter",
                    "support_since",
                    "supporter_expires_at",
                ])
            }

            const patched = await request(app, "PATCH", "/v1/me", {
                userId: expired.id,
                body: { display_name: "Still Expired" },
            })
            expect(patched.response.status).toBe(200)
            expect(patched.body.profile.is_supporter).toBe(false)

            if (!client) throw new Error("test database is unavailable")
            const raw = await query<{ is_supporter: boolean }>(
                `SELECT is_supporter FROM "user" WHERE id = $1`,
                [expired.id],
            )
            expect(raw[0]?.is_supporter).toBe(true)
        },
    )

    test.skipIf(databaseUrl === null)(
        "[test] list endpoints send no extra database query per person",
        async () => {
            const app = makeApp()
            const region = `Query Region ${RUN}`
            const viewer = await createUser("queryViewer")
            const followTarget = await createUser("queryTarget")
            const requestTarget = await createUser("queryRequests", {
                isPrivate: true,
            })
            const cafe = await createCafe("query", region)

            const people = [
                await createUser("queryP1"),
                await createUser("queryP2"),
                await createUser("queryP3"),
                await createUser("queryP4"),
            ]

            const first = people[0]!
            const seedPersonRows = async (person: FixtureUser) => {
                await seedFollow(viewer.id, person.id)
                await seedFollow(person.id, followTarget.id)
                await seedFollow(followTarget.id, person.id)
                await query(
                    `INSERT INTO follow_requests (requester_id, target_id, status)
                     VALUES ($1, $2, 'pending')`,
                    [person.id, requestTarget.id],
                )
                await seedVisit(person.id, cafe.id)
                await seedContribution(person.id, cafe.id)
                await seedReview({
                    userId: person.id,
                    cafeId: cafe.id,
                    comment: `Query review ${person.username}`,
                })
                await seedBlogPost(person.id, cafe.id, `query-${person.username}`)
                await seedCollection(person.id, cafe.id, `query-${person.username}`)
                await seedCrawl(person.id, `query-${person.username}`)
                await seedEvent(person.id, cafe.id, `query-${person.username}`)
            }
            await seedPersonRows(first)
            await seedVisit(viewer.id, cafe.id, new Date(), [first.id])

            const endpoints: Array<{
                name: string
                path: string
                userId?: string
                headers?: Record<string, string>
            }> = [
                { name: "feed", path: "/v1/me/feed?limit=50", userId: viewer.id },
                { name: "recent reviews", path: "/v1/reviews/recent?limit=100" },
                { name: "cafe reviews", path: `/v1/cafes/${cafe.slug}/reviews?limit=100` },
                {
                    name: "cafe detail includes",
                    path: `/v1/cafes/${cafe.slug}?include=reviews,contributions,visits`,
                },
                {
                    name: "cafe contributions",
                    path: `/v1/cafes/${cafe.slug}/contributions?limit=100`,
                },
                { name: "cafe visits", path: `/v1/cafes/${cafe.slug}/visits` },
                {
                    name: "followers",
                    path: `/v1/users/${followTarget.username}/followers?limit=100`,
                },
                {
                    name: "following",
                    path: `/v1/users/${followTarget.username}/following?limit=100`,
                },
                {
                    name: "follow requests",
                    path: "/v1/me/follow-requests?limit=100",
                    userId: requestTarget.id,
                },
                {
                    name: "companions",
                    path: `/v1/visits/today/${cafe.slug}`,
                    userId: viewer.id,
                },
                {
                    name: "user leaderboard",
                    path: `/v1/explore/leaderboards/users?region=${encodeURIComponent(region)}&limit=100`,
                },
                { name: "blog", path: `/v1/blog/posts?cafe_id=${cafe.id}&limit=100` },
                { name: "crawls", path: `/v1/community/crawls?search=${RUN}&limit=100` },
                {
                    name: "collections",
                    path: `/v1/community/collections?search=${RUN}&limit=100`,
                },
                {
                    name: "events",
                    path: `/v1/community/events?cafe_id=${cafe.id}&limit=100`,
                },
                {
                    name: "user search",
                    path: `/v1/search/users?q=${RUN}&limit=100`,
                    userId: viewer.id,
                    headers: { "cf-connecting-ip": SEARCH_IP },
                },
                {
                    name: "unified search",
                    path: `/v1/search?q=${RUN}&limit=20`,
                    headers: { "cf-connecting-ip": SEARCH_IP },
                },
            ]

            const rootRequire = createRequire(
                path.resolve(import.meta.dir, "../../../package.json"),
            )
            const rootPg = rootRequire("pg") as {
                Pool: { prototype: { query: (...args: any[]) => unknown } }
            }
            const apiPg = (await import("pg")) as unknown as {
                Pool: { prototype: { query: (...args: any[]) => unknown } }
            }
            const countQueries = async (
                pathname: string,
                options: { userId?: string; headers?: Record<string, string> },
            ): Promise<{ queries: number; status: number }> => {
                let queries = 0
                const prototypes = [rootPg.Pool.prototype, apiPg.Pool.prototype]
                const originals = prototypes.map((prototype) => prototype.query)
                for (const prototype of prototypes) {
                    prototype.query = function (this: unknown, ...args: any[]) {
                        queries += 1
                        return originals[prototypes.indexOf(prototype)]!.apply(
                            this,
                            args as never,
                        )
                    }
                }
                try {
                    const { response } = await request(app, "GET", pathname, options)
                    return { queries, status: response.status }
                } finally {
                    prototypes.forEach((prototype, index) => {
                        prototype.query = originals[index]!
                    })
                }
            }

            const baseline = new Map<string, number>()
            for (const endpoint of endpoints) {
                const { queries, status } = await countQueries(endpoint.path, {
                    userId: endpoint.userId,
                    headers: endpoint.headers,
                })
                expect(status, `${endpoint.name} status`).toBe(200)
                expect(queries, `${endpoint.name} issues queries`).toBeGreaterThan(0)
                baseline.set(endpoint.name, queries)
            }

            for (const person of people.slice(1)) {
                await seedPersonRows(person)
            }
            const extra = people.slice(1).map((person) => person.id)
            await query(
                `UPDATE cafe_visits SET companions = $1::uuid[]
                  WHERE user_id = $2 AND cafe_id = $3`,
                [[first.id, ...extra], viewer.id, cafe.id],
            )

            for (const endpoint of endpoints) {
                const { queries, status } = await countQueries(endpoint.path, {
                    userId: endpoint.userId,
                    headers: endpoint.headers,
                })
                expect(status, `${endpoint.name} status with four people`).toBe(200)
                expect(queries, `${endpoint.name} query count growth`).toBe(
                    baseline.get(endpoint.name)!,
                )
            }
        },
    )

    test("[test] the committed API document carries is_supporter beside every person photo on the covered surfaces", async () => {
        const committedPath = path.resolve(import.meta.dir, "../../openapi.json")
        const document = JSON.parse(await readFile(committedPath, "utf8")) as {
            paths: Record<
                string,
                Record<
                    string,
                    { responses?: Record<string, { content?: Record<string, { schema?: unknown }> }> }
                >
            >
        }

        const coveredPaths = [
            "/v1/me/feed",
            "/v1/reviews/recent",
            "/v1/cafes/{slug}/reviews",
            "/v1/cafes/{slug}/reviews/mine",
            "/v1/cafes/{slug}/reviews/manage",
            "/v1/cafes/{slug}/blog-posts",
            "/v1/cafes/{slug}",
            "/v1/cafes/{slug}/contributions",
            "/v1/cafes/{slug}/visits",
            "/v1/users/{username}/followers",
            "/v1/users/{username}/following",
            "/v1/me/follow-requests",
            "/v1/visits/today/{slug}",
            "/v1/explore/leaderboards/users",
            "/v1/blog/posts",
            "/v1/blog/posts/featured",
            "/v1/blog/posts/community",
            "/v1/blog/posts/{slug}",
            "/v1/community/crawls",
            "/v1/community/crawls/slug/{slug}",
            "/v1/community/crawls/{id}",
            "/v1/community/collections",
            "/v1/community/collections/{id}",
            "/v1/community/events",
            "/v1/community/events/upcoming",
            "/v1/community/events/month",
            "/v1/community/events/{id}",
            "/v1/users/{username}",
            "/v1/users/{username}/crawls",
            "/v1/me/crawls",
            "/v1/me/collections",
            "/v1/me",
            "/v1/me/mall-verifications/{slug}",
            "/v1/search/users",
            "/v1/search",
        ]

        const requiredBeforeSupporterFlag = new Set([
            "/v1/me",
            "/v1/users/{username}",
            "/v1/search/users",
            "/v1/search",
        ])

        let checkedPhotos = 0
        const inspect = (
            value: unknown,
            label: string,
            requiresOptionalFlag: boolean,
        ): void => {
            if (Array.isArray(value)) {
                value.forEach((entry, index) =>
                    inspect(entry, `${label}[${index}]`, requiresOptionalFlag),
                )
                return
            }
            if (!value || typeof value !== "object") return
            const schema = value as Record<string, any>
            for (const key of ["anyOf", "oneOf", "allOf"]) {
                if (Array.isArray(schema[key])) {
                    schema[key].forEach((entry: unknown, index: number) =>
                        inspect(entry, `${label}.${key}[${index}]`, requiresOptionalFlag),
                    )
                }
            }
            if (schema.items) inspect(schema.items, `${label}.items`, requiresOptionalFlag)
            if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
                inspect(
                    schema.additionalProperties,
                    `${label}.additionalProperties`,
                    requiresOptionalFlag,
                )
            }
            const properties = schema.properties as Record<string, unknown> | undefined
            if (!properties || typeof properties !== "object") return
            const hasPhoto =
                Object.prototype.hasOwnProperty.call(properties, "avatar_url") ||
                Object.prototype.hasOwnProperty.call(properties, "avatarUrl")
            if (hasPhoto) {
                checkedPhotos += 1
                expect(
                    properties.is_supporter,
                    `${label} declares is_supporter beside its photo`,
                ).toBeDefined()
                if (requiresOptionalFlag) {
                    expect(
                        schema.required ?? [],
                        `${label} keeps is_supporter optional for older app builds`,
                    ).not.toContain("is_supporter")
                }
            }
            for (const [key, child] of Object.entries(properties)) {
                inspect(child, `${label}.properties.${key}`, requiresOptionalFlag)
            }
        }

        for (const routePath of coveredPaths) {
            const pathItem = document.paths[routePath]
            expect(pathItem, `${routePath} is documented`).toBeDefined()
            const requiresOptionalFlag = !requiredBeforeSupporterFlag.has(routePath)
            for (const [method, operation] of Object.entries(pathItem!)) {
                for (const [status, response] of Object.entries(operation.responses ?? {})) {
                    if (!/^2\d\d$/.test(status)) continue
                    const schema = response.content?.["application/json"]?.schema
                    if (schema) {
                        inspect(
                            schema,
                            `${method.toUpperCase()} ${routePath} ${status}`,
                            requiresOptionalFlag,
                        )
                    }
                }
            }
        }
        expect(checkedPhotos).toBeGreaterThan(20)
    })
})
