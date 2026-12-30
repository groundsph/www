import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query(
            "SELECT 1 FROM blog_posts LIMIT 0",
        )
        await client.query("SELECT 1 FROM blog_reports LIMIT 0")
        await client.query("SELECT 1 FROM rate_limit_buckets LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL ??= liveDatabaseUrl
const { createApp } = await import("../../app")
const {
    BLOG_REPORT_RATE_LIMIT,
    BLOG_VIEW_RATE_LIMIT,
} = await import("../index")

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdPostIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: liveDatabaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function cleanup(): Promise<void> {
    if (!liveDatabaseUrl) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    const postIds = createdPostIds.splice(0)
    await withClient(async (client) => {
        if (postIds.length > 0 || userIds.length > 0) {
            await client.query(
                `DELETE FROM blog_reports
                  WHERE blog_post_id = ANY($1::uuid[])
                     OR reporter_id = ANY($2::uuid[])`,
                [postIds, userIds],
            )
            await client.query(
                `DELETE FROM blog_posts
                  WHERE id = ANY($1::uuid[])
                     OR author_id = ANY($2::uuid[])`,
                [postIds, userIds],
            )
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
        await client.query(
            "DELETE FROM rate_limit_buckets WHERE scope = ANY($1::text[])",
            [[BLOG_VIEW_RATE_LIMIT.scope, BLOG_REPORT_RATE_LIMIT.scope]],
        )
    })
}

afterEach(cleanup)

async function createUser(role = "user", label = "blog"): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role, username)
             VALUES ($1, $2, $3, $4, $5)`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                role,
                `${label}_${id.replace(/-/g, "").slice(0, 12)}`,
            ],
        )
    })
    createdUserIds.push(id)
    return id
}

async function createCafe(options: { isTest?: boolean } = {}): Promise<string> {
    const id = randomUUID()
    const slug = `blog-cafe-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, owner_ids, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], true, true, $10)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Cebu City",
                "Cebu",
                "Central Visayas",
                "budget",
                [],
                options.isTest ?? false,
            ],
        )
    })
    createdCafeIds.push(id)
    return id
}

interface PostFixture {
    id: string
    slug: string
}

async function createPost(options: {
    authorId: string
    title: string
    slug?: string
    status?: string
    featured?: boolean
    cafeId?: string | null
    category?: string
    viewsCount?: number
    publishedAt?: Date | null
    content?: string
    excerpt?: string | null
}): Promise<PostFixture> {
    const id = randomUUID()
    const slug = options.slug ?? `blog-${id.slice(0, 12)}`
    const status = options.status ?? "published"
    const publishedAt =
        options.publishedAt !== undefined
            ? options.publishedAt
            : status === "published"
              ? new Date()
              : null
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO blog_posts
                (id, author_id, cafe_id, title, slug, content, excerpt, status, category,
                 featured, views_count, published_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now())`,
            [
                id,
                options.authorId,
                options.cafeId ?? null,
                options.title,
                slug,
                options.content ?? `Content for ${options.title}`,
                options.excerpt ?? null,
                status,
                options.category ?? "news",
                options.featured ?? false,
                options.viewsCount ?? 0,
                publishedAt,
            ],
        )
    })
    createdPostIds.push(id)
    return { id, slug }
}

async function countReports(postId: string, reporterId?: string): Promise<number> {
    return withClient(async (client) => {
        const result = reporterId
            ? await client.query(
                  "SELECT count(*)::int AS count FROM blog_reports WHERE blog_post_id = $1 AND reporter_id = $2",
                  [postId, reporterId],
              )
            : await client.query(
                  "SELECT count(*)::int AS count FROM blog_reports WHERE blog_post_id = $1",
                  [postId],
              )
        return result.rows[0].count as number
    })
}

async function readPost(postId: string): Promise<Record<string, unknown> | null> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT * FROM blog_posts WHERE id = $1 LIMIT 1",
            [postId],
        )
        return (result.rows[0] as Record<string, unknown> | undefined) ?? null
    })
}

function buildApp() {
    return createApp({
        resolveSession: async (request) => {
            const id = request.headers.get("x-test-user")
            if (!id) return null
            return {
                id: `session-${id}`,
                userId: id,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id,
                    email: `${id}@example.test`,
                    name: "Test User",
                },
            }
        },
    })
}

async function request(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { user?: string; address?: string; body?: unknown } = {},
) {
    const headers: Record<string, string> = {}
    if (options.user) headers["x-test-user"] = options.user
    if (options.address) headers["cf-connecting-ip"] = options.address
    if (options.body !== undefined) headers["content-type"] = "application/json"
    const response = await app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        }),
    )
    const text = await response.text()
    let json: any = null
    try {
        json = text ? JSON.parse(text) : null
    } catch {
        json = text
    }
    return { response, json }
}

const describeDb = liveDatabaseUrl ? describe : describe.skip

describeDb("blog surface", () => {
    test("only published posts appear in the list, the featured list and the single-post response", async () => {
        const author = await createUser("writer", "author")
        const token = `token${randomUUID().replace(/-/g, "").slice(0, 10)}`
        const published = await createPost({
            authorId: author,
            title: `Published ${token}`,
            status: "published",
            featured: true,
            publishedAt: new Date(Date.now() - 60_000),
        })
        const publishedPlain = await createPost({
            authorId: author,
            title: `Published plain ${token}`,
            status: "published",
            featured: false,
            category: "community",
            publishedAt: new Date(Date.now() - 30_000),
        })
        const hiddenStatuses = ["draft", "pending", "rejected", "archived"] as const
        const hidden: PostFixture[] = []
        for (const status of hiddenStatuses) {
            hidden.push(
                await createPost({
                    authorId: author,
                    title: `Hidden ${status} ${token}`,
                    status,
                    // A pending/featured post must still not leak into featured.
                    featured: true,
                    publishedAt: new Date(),
                }),
            )
        }

        const app = buildApp()

        const list = await request(
            app,
            "GET",
            `/v1/blog/posts?limit=50&search=${encodeURIComponent(token)}`,
        )
        expect(list.response.status).toBe(200)
        expect(Array.isArray(list.json.posts)).toBe(true)
        const listSlugs = (list.json.posts as Array<{ slug: string; status: string }>).map(
            (post) => post.slug,
        )
        expect(new Set(listSlugs)).toEqual(new Set([published.slug, publishedPlain.slug]))
        expect(
            (list.json.posts as Array<{ status: string }>).every(
                (post) => post.status === "published",
            ),
        ).toBe(true)
        for (const post of hidden) {
            expect(listSlugs).not.toContain(post.slug)
        }

        const featured = await request(app, "GET", "/v1/blog/posts/featured?limit=20")
        expect(featured.response.status).toBe(200)
        const featuredSlugs = (featured.json.posts as Array<{ slug: string }>).map(
            (post) => post.slug,
        )
        expect(featuredSlugs).toContain(published.slug)
        expect(featuredSlugs).not.toContain(publishedPlain.slug)
        for (const post of hidden) {
            expect(featuredSlugs).not.toContain(post.slug)
        }

        const single = await request(app, "GET", `/v1/blog/posts/${published.slug}`)
        expect(single.response.status).toBe(200)
        expect(single.json.slug).toBe(published.slug)
        expect(single.json.status).toBe("published")

        for (const post of hidden) {
            const hiddenSingle = await request(
                app,
                "GET",
                `/v1/blog/posts/${post.slug}`,
            )
            expect(hiddenSingle.response.status).toBe(404)
            expect(hiddenSingle.json.error.code).toBe("not_found")
        }

        const missing = await request(app, "GET", "/v1/blog/posts/no-such-post-slug")
        expect(missing.response.status).toBe(404)
        expect(missing.json.error.code).toBe("not_found")
    })

    test("a post attached to a Test cafe does not appear anywhere publicly", async () => {
        const author = await createUser("user", "author")
        const testCafe = await createCafe({ isTest: true })
        const normalCafe = await createCafe({ isTest: false })
        const token = `token${randomUUID().replace(/-/g, "").slice(0, 10)}`
        const testPost = await createPost({
            authorId: author,
            title: `Test cafe post ${token}`,
            cafeId: testCafe,
            status: "published",
            featured: true,
        })
        const normalPost = await createPost({
            authorId: author,
            title: `Normal cafe post ${token}`,
            cafeId: normalCafe,
            status: "published",
            featured: true,
        })

        const app = buildApp()

        const list = await request(
            app,
            "GET",
            `/v1/blog/posts?limit=50&search=${encodeURIComponent(token)}`,
        )
        expect(list.response.status).toBe(200)
        expect((list.json.posts as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
            normalPost.slug,
        ])

        const featured = await request(app, "GET", "/v1/blog/posts/featured?limit=20")
        expect(featured.response.status).toBe(200)
        const featuredSlugs = (featured.json.posts as Array<{ slug: string }>).map(
            (post) => post.slug,
        )
        expect(featuredSlugs).toContain(normalPost.slug)
        expect(featuredSlugs).not.toContain(testPost.slug)

        const single = await request(app, "GET", `/v1/blog/posts/${testPost.slug}`)
        expect(single.response.status).toBe(404)
        expect(single.json.error.code).toBe("not_found")

        const normalSingle = await request(app, "GET", `/v1/blog/posts/${normalPost.slug}`)
        expect(normalSingle.response.status).toBe(200)
        expect(normalSingle.json.slug).toBe(normalPost.slug)
    })

    test("cafe summaries include the cafe average rating", async () => {
        const author = await createUser("writer", "cafeauthor")
        const token = `token${randomUUID().replace(/-/g, "").slice(0, 10)}`
        const ratedCafe = await createCafe({ isTest: false })
        const unratedCafe = await createCafe({ isTest: false })
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO cafe_rating_stats (cafe_id, average_rating, total_reviews)
                 VALUES ($1, $2, $3)`,
                [ratedCafe, 4.5, 2],
            )
        })
        const ratedPost = await createPost({
            authorId: author,
            title: `Rated cafe post ${token}`,
            cafeId: ratedCafe,
            status: "published",
            publishedAt: new Date(Date.now() - 60_000),
        })
        const unratedPost = await createPost({
            authorId: author,
            title: `Unrated cafe post ${token}`,
            cafeId: unratedCafe,
            status: "published",
            publishedAt: new Date(Date.now() - 30_000),
        })

        const app = buildApp()

        const list = await request(
            app,
            "GET",
            `/v1/blog/posts?limit=50&search=${encodeURIComponent(token)}`,
        )
        expect(list.response.status).toBe(200)
        const posts = list.json.posts as Array<{
            slug: string
            cafe: { id: string; average_rating: number | null } | null
        }>
        const rated = posts.find((post) => post.slug === ratedPost.slug)
        const unrated = posts.find((post) => post.slug === unratedPost.slug)
        expect(rated?.cafe?.id).toBe(ratedCafe)
        expect(rated?.cafe?.average_rating).toBe(4.5)
        expect(unrated?.cafe?.id).toBe(unratedCafe)
        expect(unrated?.cafe?.average_rating).toBeNull()

        const single = await request(app, "GET", `/v1/blog/posts/${ratedPost.slug}`)
        expect(single.response.status).toBe(200)
        expect(single.json.cafe.average_rating).toBe(4.5)
    })

    test("view count increment is rate limited so an anonymous caller cannot inflate it without limit", async () => {
        const author = await createUser("user", "author")
        const post = await createPost({
            authorId: author,
            title: "View limited post",
            viewsCount: 0,
        })
        const app = buildApp()
        const limit = BLOG_VIEW_RATE_LIMIT.limit
        const address = "198.51.100.201"

        const statuses: number[] = []
        let rateLimitedBody: any = null
        let limitedResponse: Response | null = null
        for (let index = 0; index < limit + 3; index += 1) {
            const result = await request(
                app,
                "POST",
                `/v1/blog/posts/${post.id}/view`,
                { address },
            )
            statuses.push(result.response.status)
            if (result.response.status === 429) {
                limitedResponse = result.response
                rateLimitedBody = result.json
            }
        }

        expect(statuses.slice(0, limit).every((status) => status === 200)).toBe(true)
        expect(statuses.slice(limit).every((status) => status === 429)).toBe(true)
        expect(rateLimitedBody.error.code).toBe("rate_limited")
        expect(Number(limitedResponse!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)
        expect(Number(limitedResponse!.headers.get("ratelimit-limit"))).toBe(limit)
        expect(limitedResponse!.headers.get("ratelimit-remaining")).toBe("0")

        const stored = await readPost(post.id)
        expect(stored?.views_count).toBe(limit)
    })

    test("a submitted community post is queued for moderation", async () => {
        const author = await createUser("user", "community")
        const app = buildApp()

        const anonymous = await request(app, "POST", "/v1/blog/posts/community", {
            body: { title: "Anonymous post", content: "Should fail" },
        })
        expect(anonymous.response.status).toBe(401)
        expect(anonymous.json.error.code).toBe("unauthenticated")

        const title = `Community write ${randomUUID().slice(0, 8)}`
        const submitted = await request(app, "POST", "/v1/blog/posts/community", {
            user: author,
            body: {
                title,
                excerpt: "A summary for moderation",
                content: "A visitor's community story.",
                cover_image: "https://cdn.grounds.ph/blog/cover.webp",
                images: [],
            },
        })
        expect(submitted.response.status).toBe(201)
        expect(submitted.json.status).toBe("pending")
        expect(submitted.json.category).toBe("community")
        expect(typeof submitted.json.slug).toBe("string")
        expect(submitted.json.id).toBeTruthy()
        createdPostIds.push(submitted.json.id)

        const stored = await readPost(submitted.json.id)
        expect(stored?.status).toBe("pending")
        expect(stored?.category).toBe("community")
        expect(stored?.author_id).toBe(author)
        expect(stored?.title).toBe(title)
        expect(stored?.excerpt).toBe("A summary for moderation")
        expect(stored?.content).toBe("A visitor's community story.")
        expect(stored?.cover_image).toBe("https://cdn.grounds.ph/blog/cover.webp")
        expect(stored?.published_at).toBeNull()

        // The post is queued, not published: it is not readable publicly.
        const publicRead = await request(app, "GET", `/v1/blog/posts/${submitted.json.slug}`)
        expect(publicRead.response.status).toBe(404)
        expect(publicRead.json.error.code).toBe("not_found")
    })

    test("reporting a post records the report and is rate limited", async () => {
        const author = await createUser("user", "author")
        const reporter = await createUser("user", "reporter")
        const post = await createPost({
            authorId: author,
            title: "Reportable post",
        })
        const app = buildApp()

        const anonymous = await request(
            app,
            "POST",
            `/v1/blog/posts/${post.id}/reports`,
            { body: { reason: "spam", details: "Spam" } },
        )
        expect(anonymous.response.status).toBe(401)
        expect(anonymous.json.error.code).toBe("unauthenticated")

        const recorded = await request(
            app,
            "POST",
            `/v1/blog/posts/${post.id}/reports`,
            {
                user: reporter,
                body: { reason: "spam", details: "Looks like spam" },
            },
        )
        expect(recorded.response.status).toBe(201)
        expect(recorded.json.success).toBe(true)
        expect(recorded.json.status).toBe("pending")
        expect(await countReports(post.id, reporter)).toBe(1)

        const storedReport = await withClient(async (client) => {
            const result = await client.query(
                `SELECT reason, details, status FROM blog_reports
                 WHERE blog_post_id = $1 AND reporter_id = $2
                 ORDER BY created_at DESC LIMIT 1`,
                [post.id, reporter],
            )
            return result.rows[0]
        })
        expect(storedReport).toEqual({
            reason: "spam",
            details: "Looks like spam",
            status: "pending",
        })

        const limit = BLOG_REPORT_RATE_LIMIT.limit
        // The first request above already consumed one slot in the bucket.
        let sawRateLimit = false
        let rateLimitedBody: any = null
        let limitedResponse: Response | null = null
        for (let index = 1; index < limit + 2; index += 1) {
            const result = await request(
                app,
                "POST",
                `/v1/blog/posts/${post.id}/reports`,
                {
                    user: reporter,
                    body: { reason: "spam", details: "Again" },
                },
            )
            if (result.response.status === 429) {
                sawRateLimit = true
                rateLimitedBody = result.json
                limitedResponse = result.response
                break
            }
        }
        expect(sawRateLimit).toBe(true)
        expect(rateLimitedBody.error.code).toBe("rate_limited")
        expect(Number(limitedResponse!.headers.get("retry-after"))).toBeGreaterThanOrEqual(1)
        expect(await countReports(post.id, reporter)).toBe(1)
    })
    test("a cafe's owner or staff reads its attached posts, including drafts", async () => {
        const author = await createUser("writer", "cafeauthor")
        const nonOwner = await createUser("user", "cafenonowner")
        const moderator = await createUser("moderator", "cafestaff")
        const cafeId = await createCafe({ isTest: false })
        const cafeSlug = await withClient(async (client) => {
            const result = await client.query("SELECT slug FROM cafes WHERE id = $1", [cafeId])
            return String(result.rows[0]?.slug)
        })
        const published = await createPost({
            authorId: author,
            title: "Published cafe post",
            status: "published",
            cafeId,
        })
        const draft = await createPost({
            authorId: author,
            title: "Draft cafe post",
            status: "draft",
            cafeId,
        })
        const app = buildApp()

        const anonymous = await request(app, "GET", `/v1/cafes/${cafeSlug}/blog-posts`)
        expect(anonymous.response.status).toBe(401)

        const refused = await request(app, "GET", `/v1/cafes/${cafeSlug}/blog-posts`, {
            user: nonOwner,
        })
        expect(refused.response.status).toBe(403)

        await withClient(async (client) => {
            await client.query("UPDATE cafes SET owner_ids = $2::uuid[] WHERE id = $1", [
                cafeId,
                [author],
            ])
        })
        const ownerList = await request(app, "GET", `/v1/cafes/${cafeSlug}/blog-posts`, {
            user: author,
        })
        expect(ownerList.response.status).toBe(200)
        const ownerSlugs = (ownerList.json.data as Array<{ slug: string }>).map(
            (post) => post.slug,
        )
        expect(ownerSlugs).toContain(published.slug)
        expect(ownerSlugs).toContain(draft.slug)
        expect(ownerSlugs).toHaveLength(2)
        expect("posts" in ownerList.json).toBe(false)

        const staffList = await request(app, "GET", `/v1/cafes/${cafeSlug}/blog-posts`, {
            user: moderator,
        })
        expect(staffList.response.status).toBe(200)
        expect((staffList.json.data as Array<{ slug: string }>).map((post) => post.slug)).toHaveLength(2)
    })

    test("a signed-in person lists their own blog posts including drafts and unpublished states", async () => {
        const author = await createUser("user", "selfpost")
        const other = await createUser("user", "otherpost")
        const draft = await createPost({
            authorId: author,
            title: "My draft",
            status: "draft",
        })
        const published = await createPost({
            authorId: author,
            title: "My published",
            status: "published",
        })
        await createPost({
            authorId: other,
            title: "Someone else's post",
            status: "published",
        })
        const app = buildApp()

        const anonymous = await request(app, "GET", "/v1/me/blog-posts")
        expect(anonymous.response.status).toBe(401)

        const mine = await request(app, "GET", "/v1/me/blog-posts?page_size=50", {
            user: author,
        })
        expect(mine.response.status).toBe(200)
        const slugs = (mine.json.data as Array<{ slug: string }>).map((post) => post.slug)
        expect(slugs).toContain(draft.slug)
        expect(slugs).toContain(published.slug)
        expect(slugs).toHaveLength(2)
        expect(mine.json.total).toBe(2)
        expect(mine.json.page_size).toBe(50)
        expect(mine.json.has_more).toBe(false)
        expect("posts" in mine.json).toBe(false)
        expect("pageSize" in mine.json).toBe(false)
        expect("hasMore" in mine.json).toBe(false)
    })

})
