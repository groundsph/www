import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"

setDefaultTimeout(20_000)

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
        await client.query("SELECT role, moderator_regions FROM \"user\" LIMIT 0")
        await client.query("SELECT 1 FROM reviews LIMIT 0")
        await client.query("SELECT 1 FROM review_interactions LIMIT 0")
        await client.query("SELECT 1 FROM blog_posts LIMIT 0")
        await client.query("SELECT 1 FROM blog_reports LIMIT 0")
        await client.query("SELECT 1 FROM system_logs LIMIT 0")
        await client.query("SELECT 1 FROM notifications LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL ??= liveDatabaseUrl
const { createApp } = await import("../../../app")

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdReviewIds: string[] = []
const createdPostIds: string[] = []
const createdReportIds: string[] = []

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
    const reviewIds = createdReviewIds.splice(0)
    const postIds = createdPostIds.splice(0)
    const reportIds = createdReportIds.splice(0)
    await withClient(async (client) => {
        const entityIds = [...reviewIds, ...postIds, ...reportIds]
        if (entityIds.length > 0 || userIds.length > 0) {
            await client.query(
                `DELETE FROM system_logs
                  WHERE entity_id = ANY($1::uuid[])
                     OR user_id = ANY($2::uuid[])`,
                [entityIds, userIds],
            )
            await client.query(
                "DELETE FROM notifications WHERE user_id = ANY($1::uuid[])",
                [userIds],
            )
        }
        if (reviewIds.length > 0) {
            await client.query(
                "DELETE FROM review_interactions WHERE review_id = ANY($1::uuid[])",
                [reviewIds],
            )
            await client.query("DELETE FROM reviews WHERE id = ANY($1::uuid[])", [reviewIds])
        }
        if (postIds.length > 0 || userIds.length > 0) {
            await client.query(
                "DELETE FROM blog_reports WHERE blog_post_id = ANY($1::uuid[]) OR reporter_id = ANY($2::uuid[])",
                [postIds, userIds],
            )
            await client.query(
                "DELETE FROM blog_posts WHERE id = ANY($1::uuid[]) OR author_id = ANY($2::uuid[])",
                [postIds, userIds],
            )
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
    })
}

afterEach(cleanup)

async function createUser(role = "user", regions: string[] = [], label = "mod"): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role, username, moderator_regions)
             VALUES ($1, $2, $3, $4, $5, $6::text[])`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                role,
                `${label}_${id.replace(/-/g, "").slice(0, 12)}`,
                regions,
            ],
        )
    })
    createdUserIds.push(id)
    return id
}

async function createCafe(region: string): Promise<string> {
    const id = randomUUID()
    const slug = `mod-cafe-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, owner_ids, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], true, true, false)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Test City",
                "Test Province",
                region,
                "budget",
                [],
            ],
        )
    })
    createdCafeIds.push(id)
    return id
}

async function createReview(options: {
    cafeId: string
    userId: string
    status?: string
    comment?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews
                (id, cafe_id, user_id, rating, comment, status, created_at, updated_at)
             VALUES ($1, $2, $3, 4, $4, $5, now(), now())`,
            [
                id,
                options.cafeId,
                options.userId,
                options.comment ?? "A review",
                options.status ?? "published",
            ],
        )
    })
    createdReviewIds.push(id)
    return id
}

async function addReviewReport(reviewId: string, reporterId: string): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO review_interactions (id, review_id, user_id, interaction_type)
             VALUES ($1, $2, $3, 'report')`,
            [id, reviewId, reporterId],
        )
    })
    return id
}

async function createPost(options: {
    authorId: string
    cafeId?: string | null
    status?: string
    title?: string
    rejectedBy?: string | null
    rejectedAt?: Date | null
}): Promise<string> {
    const id = randomUUID()
    const slug = `mod-post-${id.slice(0, 12)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO blog_posts
                (id, author_id, cafe_id, title, slug, content, status, category,
                 rejected_by, rejected_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'community', $8, $9, now(), now())`,
            [
                id,
                options.authorId,
                options.cafeId ?? null,
                options.title ?? `Post ${slug}`,
                slug,
                "Post body",
                options.status ?? "pending",
                options.rejectedBy ?? null,
                options.rejectedAt ?? null,
            ],
        )
    })
    createdPostIds.push(id)
    return id
}

async function createBlogReport(options: {
    postId: string
    reporterId: string
    status?: string
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO blog_reports
                (id, blog_post_id, reporter_id, reason, details, status, created_at)
             VALUES ($1, $2, $3, 'spam', 'Report details', $4, now())`,
            [id, options.postId, options.reporterId, options.status ?? "pending"],
        )
    })
    createdReportIds.push(id)
    return id
}

async function readRow(table: string, id: string): Promise<Record<string, unknown> | null> {
    return withClient(async (client) => {
        const result = await client.query(`SELECT * FROM ${table} WHERE id = $1 LIMIT 1`, [id])
        return (result.rows[0] as Record<string, unknown> | undefined) ?? null
    })
}

async function readAuditLogs(entityId: string): Promise<Array<Record<string, unknown>>> {
    return withClient(async (client) => {
        const result = await client.query(
            "SELECT * FROM system_logs WHERE entity_id = $1 ORDER BY created_at DESC",
            [entityId],
        )
        return result.rows as Array<Record<string, unknown>>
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

type App = ReturnType<typeof createApp>

async function request(
    app: App,
    method: string,
    path: string,
    options: { user?: string; body?: unknown } = {},
) {
    const headers: Record<string, string> = {}
    if (options.user) headers["x-test-user"] = options.user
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

describeDb("manage moderation, community posts and blog reports", () => {
    test("a non-staff caller is refused every endpoint in this ticket", async () => {
        const app = buildApp()
        const plain = await createUser("user", [], "plain")
        const writer = await createUser("writer", [], "writer")
        const id = randomUUID()
        const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "GET", path: "/v1/manage/reviews/reported" },
            { method: "GET", path: "/v1/manage/reviews/flagged" },
            { method: "GET", path: "/v1/manage/reviews/moderation" },
            {
                method: "POST",
                path: `/v1/manage/reviews/${id}/moderate`,
                body: { status: "hidden" },
            },
            { method: "DELETE", path: `/v1/manage/reviews/${id}` },
            { method: "GET", path: "/v1/manage/moderation/posts" },
            {
                method: "POST",
                path: `/v1/manage/moderation/posts/${id}/reject`,
                body: { reason: "A valid rejection reason" },
            },
            { method: "GET", path: "/v1/manage/moderation/stats" },
            { method: "GET", path: "/v1/manage/blog/reports" },
            {
                method: "POST",
                path: `/v1/manage/blog/reports/${id}/resolve`,
                body: { resolution: "dismiss" },
            },
            { method: "POST", path: `/v1/manage/blog/posts/${id}/archive` },
        ]

        for (const endpoint of endpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status).toBe(401)
            expect(anonymous.json.error.code).toBe("unauthenticated")

            for (const userId of [plain, writer]) {
                const refused = await request(app, endpoint.method, endpoint.path, {
                    user: userId,
                    body: endpoint.body,
                })
                expect(refused.response.status).toBe(403)
                expect(refused.json.error.code).toBe("forbidden")
            }
        }
    })

    test("a moderator is refused a review or post outside their assigned regions", async () => {
        const app = buildApp()
        const moderator = await createUser("moderator", ["Metro Manila"], "regionmod")
        const admin = await createUser("admin", [], "regionadmin")
        const author = await createUser("user", [], "regionauthor")
        const reporter = await createUser("user", [], "regionreporter")
        const manilaCafe = await createCafe("Metro Manila")
        const cebuCafe = await createCafe("Central Visayas")

        const manilaReview = await createReview({ cafeId: manilaCafe, userId: author })
        const cebuReview = await createReview({ cafeId: cebuCafe, userId: author })
        await addReviewReport(manilaReview, reporter)
        await addReviewReport(cebuReview, reporter)

        const manilaPost = await createPost({ authorId: author, cafeId: manilaCafe })
        const cebuPost = await createPost({ authorId: author, cafeId: cebuCafe })
        const cebuReport = await createBlogReport({ postId: cebuPost, reporterId: reporter })
        const manilaReport = await createBlogReport({ postId: manilaPost, reporterId: reporter })

        const reported = await request(app, "GET", "/v1/manage/reviews/reported", {
            user: moderator,
        })
        expect(reported.response.status).toBe(200)
        const reportedIds = (reported.json.data as Array<{ id: string }>).map((r) => r.id)
        expect(reportedIds).toContain(manilaReview)
        expect(reportedIds).not.toContain(cebuReview)

        const missing = await request(
            app,
            "POST",
            `/v1/manage/reviews/${randomUUID()}/moderate`,
            { user: moderator, body: { status: "hidden" } },
        )
        expect(missing.response.status).toBe(404)

        const outsideReview = await request(
            app,
            "POST",
            `/v1/manage/reviews/${cebuReview}/moderate`,
            { user: moderator, body: { status: "hidden" } },
        )
        expect(outsideReview.response.status).toBe(404)
        expect(outsideReview.json.error).toEqual(missing.json.error)

        const outsideDelete = await request(
            app,
            "DELETE",
            `/v1/manage/reviews/${cebuReview}`,
            { user: moderator },
        )
        expect(outsideDelete.response.status).toBe(404)
        expect((await readRow("reviews", cebuReview))?.status).toBe("published")

        const insideReview = await request(
            app,
            "POST",
            `/v1/manage/reviews/${manilaReview}/moderate`,
            { user: moderator, body: { status: "hidden" } },
        )
        expect(insideReview.response.status).toBe(200)
        expect((await readRow("reviews", manilaReview))?.status).toBe("hidden")

        const adminOutside = await request(
            app,
            "POST",
            `/v1/manage/reviews/${cebuReview}/moderate`,
            { user: admin, body: { status: "hidden" } },
        )
        expect(adminOutside.response.status).toBe(200)

        const outsidePost = await request(
            app,
            "POST",
            `/v1/manage/moderation/posts/${cebuPost}/reject`,
            { user: moderator, body: { reason: "Rejected outside region" } },
        )
        expect(outsidePost.response.status).toBe(404)
        expect((await readRow("blog_posts", cebuPost))?.status).toBe("pending")

        const insidePost = await request(
            app,
            "POST",
            `/v1/manage/moderation/posts/${manilaPost}/reject`,
            { user: moderator, body: { reason: "Rejected inside region" } },
        )
        expect(insidePost.response.status).toBe(200)

        const outsideArchive = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${cebuPost}/archive`,
            { user: moderator },
        )
        expect(outsideArchive.response.status).toBe(404)
        expect((await readRow("blog_posts", cebuPost))?.status).toBe("pending")

        const outsideResolve = await request(
            app,
            "POST",
            `/v1/manage/blog/reports/${cebuReport}/resolve`,
            { user: moderator, body: { resolution: "dismiss" } },
        )
        expect(outsideResolve.response.status).toBe(404)
        expect((await readRow("blog_reports", cebuReport))?.status).toBe("pending")

        const insideResolve = await request(
            app,
            "POST",
            `/v1/manage/blog/reports/${manilaReport}/resolve`,
            { user: moderator, body: { resolution: "dismiss" } },
        )
        expect(insideResolve.response.status).toBe(200)
    })

    test("moderating a review changes its status and records the decision", async () => {
        const app = buildApp()
        const moderator = await createUser("moderator", [], "reviewmod")
        const author = await createUser("user", [], "reviewauthor")
        const reporter = await createUser("user", [], "reviewreporter")
        const cafe = await createCafe("Metro Manila")
        const review = await createReview({
            cafeId: cafe,
            userId: author,
            status: "published",
            comment: "Needs moderation",
        })
        await addReviewReport(review, reporter)
        await addReviewReport(review, moderator)

        const hidden = await request(
            app,
            "POST",
            `/v1/manage/reviews/${review}/moderate`,
            { user: moderator, body: { status: "hidden" } },
        )
        expect(hidden.response.status).toBe(200)
        expect(hidden.json.status).toBe("hidden")

        const stored = await readRow("reviews", review)
        expect(stored?.status).toBe("hidden")

        const logs = await readAuditLogs(review)
        expect(logs.length).toBeGreaterThanOrEqual(1)
        const decision = logs.find((log) => log.action === "reject")
        expect(decision).toBeTruthy()
        expect(decision?.entity_type).toBe("review")
        expect(decision?.user_id).toBe(moderator)
        expect((decision?.before_value as { status?: string })?.status).toBe("published")
        expect((decision?.after_value as { status?: string })?.status).toBe("hidden")

        // Publishing a review clears its pending reports.
        const published = await request(
            app,
            "POST",
            `/v1/manage/reviews/${review}/moderate`,
            { user: moderator, body: { status: "published" } },
        )
        expect(published.response.status).toBe(200)
        const remainingReports = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM review_interactions WHERE review_id = $1 AND interaction_type = 'report'",
                [review],
            )
            return result.rows[0].count as number
        })
        expect(remainingReports).toBe(0)
        const approveLog = (await readAuditLogs(review)).find((log) => log.action === "approve")
        expect(approveLog).toBeTruthy()
        expect((approveLog?.after_value as { status?: string })?.status).toBe("published")

        const invalid = await request(
            app,
            "POST",
            `/v1/manage/reviews/${review}/moderate`,
            { user: moderator, body: { status: "deleted" } },
        )
        expect(invalid.response.status).toBe(422)
    })

    test("resolving a blog report records the resolution and can archive the post", async () => {
        const app = buildApp()
        const moderator = await createUser("moderator", [], "reportmod")
        const author = await createUser("user", [], "reportauthor")
        const reporter = await createUser("user", [], "reportreporter")
        const post = await createPost({ authorId: author, status: "published" })
        const report = await createBlogReport({ postId: post, reporterId: reporter })

        const resolved = await request(
            app,
            "POST",
            `/v1/manage/blog/reports/${report}/resolve`,
            {
                user: moderator,
                body: { resolution: "review", admin_notes: "Removed after review" },
            },
        )
        expect(resolved.response.status).toBe(200)
        expect(resolved.json.status).toBe("reviewed")

        const storedReport = await readRow("blog_reports", report)
        expect(storedReport?.status).toBe("reviewed")
        expect(storedReport?.reviewed_by).toBe(moderator)
        expect(storedReport?.reviewed_at).toBeTruthy()
        expect(storedReport?.admin_notes).toBe("Removed after review")
        expect((await readRow("blog_posts", post))?.status).toBe("archived")

        const logs = await readAuditLogs(report)
        expect(logs.some((log) => log.entity_type === "blog_report")).toBe(true)

        const secondPost = await createPost({ authorId: author, status: "published" })
        const secondReport = await createBlogReport({ postId: secondPost, reporterId: reporter })
        const dismissed = await request(
            app,
            "POST",
            `/v1/manage/blog/reports/${secondReport}/resolve`,
            { user: moderator, body: { resolution: "dismiss" } },
        )
        expect(dismissed.response.status).toBe(200)
        expect((await readRow("blog_reports", secondReport))?.status).toBe("dismissed")
        expect((await readRow("blog_posts", secondPost))?.status).toBe("published")

        const alreadyProcessed = await request(
            app,
            "POST",
            `/v1/manage/blog/reports/${secondReport}/resolve`,
            { user: moderator, body: { resolution: "review" } },
        )
        expect(alreadyProcessed.response.status).toBe(422)

        const thirdPost = await createPost({ authorId: author, status: "published" })
        const archived = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${thirdPost}/archive`,
            { user: moderator },
        )
        expect(archived.response.status).toBe(200)
        expect((await readRow("blog_posts", thirdPost))?.status).toBe("archived")
        const archiveLogs = await readAuditLogs(thirdPost)
        expect(archiveLogs.some((log) => log.entity_type === "blog")).toBe(true)
    })

    test("rejecting a community post records the reason", async () => {
        const app = buildApp()
        const moderator = await createUser("moderator", [], "postmod")
        const author = await createUser("user", [], "postauthor")
        const post = await createPost({
            authorId: author,
            status: "pending",
            title: "Rejected community post",
        })

        const shortReason = await request(
            app,
            "POST",
            `/v1/manage/moderation/posts/${post}/reject`,
            { user: moderator, body: { reason: "no" } },
        )
        expect(shortReason.response.status).toBe(422)
        expect((await readRow("blog_posts", post))?.status).toBe("pending")

        const rejected = await request(
            app,
            "POST",
            `/v1/manage/moderation/posts/${post}/reject`,
            { user: moderator, body: { reason: "Promotional material, not a community story" } },
        )
        expect(rejected.response.status).toBe(200)
        expect(rejected.json.status).toBe("rejected")
        expect(rejected.json.rejection_reason).toBe(
            "Promotional material, not a community story",
        )

        const stored = await readRow("blog_posts", post)
        expect(stored?.status).toBe("rejected")
        expect(stored?.rejection_reason).toBe("Promotional material, not a community story")
        expect(stored?.rejected_by).toBe(moderator)
        expect(stored?.rejected_at).toBeTruthy()

        const notification = await withClient(async (client) => {
            const result = await client.query(
                "SELECT type, title, message, data FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
                [author],
            )
            return result.rows[0] as Record<string, unknown> | undefined
        })
        expect(notification?.type).toBe("blog_rejected")
        expect(String(notification?.message)).toContain(
            "Promotional material, not a community story",
        )

        const logs = await readAuditLogs(post)
        const rejectionLog = logs.find((log) => log.action === "reject")
        expect(rejectionLog).toBeTruthy()
        expect(rejectionLog?.entity_type).toBe("blog")
        expect((rejectionLog?.after_value as { rejection_reason?: string })?.rejection_reason).toBe(
            "Promotional material, not a community story",
        )
    })

    test("the moderation statistics agree with the queues they summarise", async () => {
        const app = buildApp()
        const admin = await createUser("admin", [], "statsadmin")
        const author = await createUser("user", [], "statsauthor")
        const pending = await createPost({ authorId: author, status: "pending" })
        await createPost({ authorId: author, status: "pending" })

        const stats = await request(app, "GET", "/v1/manage/moderation/stats", { user: admin })
        expect(stats.response.status).toBe(200)

        const expected = await withClient(async (client) => {
            const result = await client.query(
                `SELECT
                    count(*) FILTER (WHERE status = 'pending')::int AS pending,
                    count(*) FILTER (WHERE status = 'published')::int AS approved,
                    count(*) FILTER (WHERE status = 'rejected' OR (status = 'archived' AND rejected_by IS NOT NULL))::int AS rejected
                 FROM blog_posts`,
            )
            return result.rows[0] as { pending: number; approved: number; rejected: number }
        })
        expect(stats.json).toEqual({
            pending: expected.pending,
            approved: expected.approved,
            rejected: expected.rejected,
        })

        const queue = await request(
            app,
            "GET",
            "/v1/manage/moderation/posts?limit=100",
            { user: admin },
        )
        expect(queue.response.status).toBe(200)
        const queueIds = (queue.json.data as Array<{ id: string }>).map((post) => post.id)
        expect(queueIds).toContain(pending)
        if (expected.pending <= 100) {
            expect(queueIds.length).toBe(expected.pending)
        }

        const rejected = await request(
            app,
            "POST",
            `/v1/manage/moderation/posts/${pending}/reject`,
            { user: admin, body: { reason: "Rejected for stats check" } },
        )
        expect(rejected.response.status).toBe(200)

        const after = await request(app, "GET", "/v1/manage/moderation/stats", { user: admin })
        expect(after.json.pending).toBe(expected.pending - 1)
        expect(after.json.rejected).toBe(expected.rejected + 1)

        const queueAfter = await request(
            app,
            "GET",
            "/v1/manage/moderation/posts?limit=100",
            { user: admin },
        )
        expect((queueAfter.json.data as Array<{ id: string }>).map((post) => post.id)).not.toContain(
            pending,
        )
    })
})
