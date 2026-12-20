import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(20_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

function safeDatabaseUrl(raw: string | null): string | null {
    if (!raw) return null
    try {
        const database = decodeURIComponent(new URL(raw).pathname.replace(/^\//, ""))
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    return raw
}

const databaseUrl = safeDatabaseUrl(localDatabaseUrl())
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

const { createApp } = await import("../../app")

const PREFIX = `t56-${randomUUID().slice(0, 8)}`
const FAKE_ID = "00000000-0000-4000-8000-000000000000"
const TRUSTED_ORIGIN = "https://grounds.ph"

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function databaseReachable(): Promise<boolean> {
    if (!databaseUrl) return false
    try {
        await withClient(async (client) => {
            await client.query("SELECT 1 FROM events LIMIT 0")
            await client.query("SELECT 1 FROM blog_posts LIMIT 0")
            await client.query("SELECT 1 FROM notifications LIMIT 0")
            await client.query("SELECT 1 FROM system_logs LIMIT 0")
        })
        return true
    } catch {
        return false
    }
}

const hasDatabase = await databaseReachable()

const userIds = {
    author: randomUUID(),
    otherAuthor: randomUUID(),
    writer: randomUUID(),
    otherWriter: randomUUID(),
    moderator: randomUUID(),
    admin: randomUUID(),
}
const cafeId = randomUUID()
const createdEventIds: string[] = []
const createdPostIds: string[] = []

function buildApp() {
    return createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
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
                        image: null,
                    },
                }
            },
        },
    })
}

async function request(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { user?: string; body?: unknown } = {},
): Promise<{ response: Response; body: any }> {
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
    let body: any = null
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        body = text
    }
    return { response, body }
}

function errorCode(body: any): string | undefined {
    return body?.error?.code
}

async function seedEvent(options: {
    title?: string
    status?: string
    createdBy?: string
} = {}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO events
                (id, title, description, start_date, location_name, address, region,
                 status, created_by)
             VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7, $8::event_status, $9)`,
            [
                id,
                options.title ?? `${PREFIX} Event`,
                "An event for tests",
                "2026-12-20T02:00:00Z",
                "Test Venue",
                "1 Test Street",
                "Metro Manila",
                options.status ?? "pending",
                options.createdBy ?? userIds.author,
            ],
        )
    })
    createdEventIds.push(id)
    return id
}

async function seedPost(options: {
    authorId: string
    title?: string
    status?: string
    featured?: boolean
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO blog_posts
                (id, author_id, title, slug, content, status, category, featured)
             VALUES ($1, $2, $3, $4, $5, $6::blog_status, 'news', $7)`,
            [
                id,
                options.authorId,
                options.title ?? `${PREFIX} Post`,
                `${PREFIX.toLowerCase()}-${id.slice(0, 8)}`,
                "Post content for tests",
                options.status ?? "pending",
                options.featured ?? false,
            ],
        )
    })
    createdPostIds.push(id)
    return id
}

async function eventStatus(id: string): Promise<string | null> {
    return withClient(async (client) => {
        const result = await client.query<{ status: string }>(
            "SELECT status FROM events WHERE id = $1",
            [id],
        )
        return result.rows[0]?.status ?? null
    })
}

async function eventTitle(id: string): Promise<string | null> {
    return withClient(async (client) => {
        const result = await client.query<{ title: string }>(
            "SELECT title FROM events WHERE id = $1",
            [id],
        )
        return result.rows[0]?.title ?? null
    })
}

async function postFeatured(id: string): Promise<boolean | null> {
    return withClient(async (client) => {
        const result = await client.query<{ featured: boolean }>(
            "SELECT featured FROM blog_posts WHERE id = $1",
            [id],
        )
        return result.rows[0]?.featured ?? null
    })
}

async function postStatus(id: string): Promise<string | null> {
    return withClient(async (client) => {
        const result = await client.query<{ status: string }>(
            "SELECT status FROM blog_posts WHERE id = $1",
            [id],
        )
        return result.rows[0]?.status ?? null
    })
}

async function systemLogsFor(entityId: string) {
    return withClient(async (client) => {
        const result = await client.query(
            `SELECT action, entity_type, before_value, after_value, metadata, user_id
               FROM system_logs
              WHERE entity_id = $1`,
            [entityId],
        )
        return result.rows as Array<{
            action: string
            entity_type: string
            before_value: Record<string, unknown> | null
            after_value: Record<string, unknown> | null
            metadata: Record<string, unknown> | null
            user_id: string
        }>
    })
}

async function notificationsFor(userId: string) {
    return withClient(async (client) => {
        const result = await client.query(
            `SELECT type, title, message, data
               FROM notifications
              WHERE user_id = $1`,
            [userId],
        )
        return result.rows as Array<{
            type: string
            title: string
            message: string
            data: Record<string, unknown> | null
        }>
    })
}

async function cleanup(): Promise<void> {
    if (!hasDatabase || !databaseUrl) return
    const eventIds = createdEventIds.splice(0)
    const postIds = createdPostIds.splice(0)
    const allUserIds = Object.values(userIds)
    await withClient(async (client) => {
        if (eventIds.length > 0) {
            await client.query("DELETE FROM events WHERE id = ANY($1::uuid[])", [eventIds])
        }
        if (postIds.length > 0) {
            await client.query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [postIds])
        }
        await client.query("DELETE FROM events WHERE title LIKE $1", [`${PREFIX}%`])
        await client.query("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [
            allUserIds,
        ])
        await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
            allUserIds,
        ])
    })
}

beforeAll(async () => {
    if (!hasDatabase) return
    await withClient(async (client) => {
        const roles: Array<[string, string, string]> = [
            [userIds.author, "user", "author"],
            [userIds.otherAuthor, "user", "other"],
            [userIds.writer, "writer", "writer"],
            [userIds.otherWriter, "writer", "otherwriter"],
            [userIds.moderator, "moderator", "moderator"],
            [userIds.admin, "admin", "admin"],
        ]
        for (const [id, role, label] of roles) {
            await client.query(
                `INSERT INTO "user" (id, name, email, username, role)
                 VALUES ($1, $2, $3, $4, $5)`,
                [
                    id,
                    `${PREFIX} ${label}`,
                    `${PREFIX}-${label}-${id.slice(0, 6)}@example.test`,
                    `t56_${id.replace(/-/g, "").slice(0, 12)}`,
                    role,
                ],
            )
        }
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, is_published, is_active, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'budget', true, true, false)`,
            [
                cafeId,
                `${PREFIX} Cafe`,
                `${PREFIX}-cafe`,
                "1 Test Street",
                "Manila",
                "Metro Manila",
                "Metro Manila",
            ],
        )
    })
})

afterEach(cleanup)

afterAll(async () => {
    if (!hasDatabase || !databaseUrl) return
    await withClient(async (client) => {
        const allUserIds = Object.values(userIds)
        await client.query("DELETE FROM events WHERE title LIKE $1", [`${PREFIX}%`])
        await client.query("DELETE FROM blog_posts WHERE title LIKE $1", [`${PREFIX}%`])
        await client.query("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [
            allUserIds,
        ])
        await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
            allUserIds,
        ])
        await client.query("DELETE FROM cafes WHERE id = $1", [cafeId])
        await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [allUserIds])
    })
})

const manageEndpoints: Array<{
    method: string
    path: string
    body?: unknown
}> = [
    { method: "GET", path: "/v1/manage/events" },
    { method: "GET", path: "/v1/manage/events/pending" },
    { method: "GET", path: "/v1/manage/events/cafe/any-slug" },
    { method: "POST", path: `/v1/manage/events/${FAKE_ID}/approve`, body: {} },
    { method: "POST", path: `/v1/manage/events/${FAKE_ID}/reject`, body: { reason: "no" } },
    { method: "POST", path: `/v1/manage/events/${FAKE_ID}/publish`, body: {} },
    { method: "POST", path: `/v1/manage/events/${FAKE_ID}/cancel`, body: {} },
    {
        method: "POST",
        path: "/v1/manage/events",
        body: {
            title: "Created by test",
            start_date: "2026-12-20T02:00:00Z",
        },
    },
    { method: "PATCH", path: `/v1/manage/events/${FAKE_ID}`, body: { title: "Edited" } },
    { method: "DELETE", path: `/v1/manage/events/${FAKE_ID}` },
    { method: "GET", path: "/v1/manage/blog/posts" },
    { method: "POST", path: "/v1/manage/blog/posts", body: { title: "Post", content: "Body" } },
    { method: "PATCH", path: `/v1/manage/blog/posts/${FAKE_ID}`, body: { title: "Edited" } },
    { method: "DELETE", path: `/v1/manage/blog/posts/${FAKE_ID}` },
    { method: "POST", path: `/v1/manage/blog/posts/${FAKE_ID}/approve`, body: {} },
    {
        method: "POST",
        path: `/v1/manage/blog/posts/${FAKE_ID}/featured`,
        body: { featured: true },
    },
    { method: "GET", path: "/v1/manage/blog/writer-posts" },
    { method: "GET", path: `/v1/manage/blog/writer-posts/${FAKE_ID}` },
]

describe.skipIf(!hasDatabase)("manage events and blog", () => {
    test("a non-staff caller is refused every endpoint in this ticket", async () => {
        const app = buildApp()

        for (const endpoint of manageEndpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect({
                path: endpoint.path,
                method: endpoint.method,
                status: anonymous.response.status,
                code: errorCode(anonymous.body),
            }).toEqual({
                path: endpoint.path,
                method: endpoint.method,
                status: 401,
                code: "unauthenticated",
            })

            const regular = await request(app, endpoint.method, endpoint.path, {
                user: userIds.author,
                body: endpoint.body,
            })
            expect({
                path: endpoint.path,
                method: endpoint.method,
                status: regular.response.status,
                code: errorCode(regular.body),
            }).toEqual({
                path: endpoint.path,
                method: endpoint.method,
                status: 403,
                code: "forbidden",
            })
        }
    })

    test("publishing and cancelling are staff actions and an author cannot publish their own queued event", async () => {
        const app = buildApp()
        const pendingId = await seedEvent({ title: `${PREFIX} Author queued`, createdBy: userIds.author })
        const toCancelId = await seedEvent({ title: `${PREFIX} Cancel queued`, createdBy: userIds.author })

        for (const userId of [userIds.author, userIds.writer]) {
            const publish = await request(
                app,
                "POST",
                `/v1/manage/events/${pendingId}/publish`,
                { user: userId, body: {} },
            )
            expect(publish.response.status).toBe(403)
            expect(errorCode(publish.body)).toBe("forbidden")
            expect(await eventStatus(pendingId)).toBe("pending")

            const cancel = await request(
                app,
                "POST",
                `/v1/manage/events/${toCancelId}/cancel`,
                { user: userId, body: {} },
            )
            expect(cancel.response.status).toBe(403)
            expect(await eventStatus(toCancelId)).toBe("pending")
        }

        const moderatorPublish = await request(
            app,
            "POST",
            `/v1/manage/events/${pendingId}/publish`,
            { user: userIds.moderator, body: {} },
        )
        expect(moderatorPublish.response.status).toBe(200)
        expect(await eventStatus(pendingId)).toBe("published")

        const adminCancel = await request(
            app,
            "POST",
            `/v1/manage/events/${toCancelId}/cancel`,
            { user: userIds.admin, body: {} },
        )
        expect(adminCancel.response.status).toBe(200)
        expect(await eventStatus(toCancelId)).toBe("cancelled")
    })

    test("editing an event does not change its status", async () => {
        const app = buildApp()
        const pendingId = await seedEvent({ title: `${PREFIX} Edit target`, status: "pending" })

        const edit = await request(app, "PATCH", `/v1/manage/events/${pendingId}`, {
            user: userIds.moderator,
            body: {
                title: `${PREFIX} Edited title`,
                status: "published",
            },
        })
        expect(edit.response.status).toBe(200)
        expect(await eventTitle(pendingId)).toBe(`${PREFIX} Edited title`)
        expect(await eventStatus(pendingId)).toBe("pending")

        const publish = await request(app, "POST", `/v1/manage/events/${pendingId}/publish`, {
            user: userIds.moderator,
            body: {},
        })
        expect(publish.response.status).toBe(200)
        expect(await eventStatus(pendingId)).toBe("published")

        const editPublished = await request(app, "PATCH", `/v1/manage/events/${pendingId}`, {
            user: userIds.moderator,
            body: { title: `${PREFIX} Edited again`, status: "cancelled" },
        })
        expect(editPublished.response.status).toBe(200)
        expect(await eventStatus(pendingId)).toBe("published")
    })

    test("approving and rejecting a submitted community event records the decision and notifies the submitter", async () => {
        const app = buildApp()
        const approveId = await seedEvent({ title: `${PREFIX} Approve me`, createdBy: userIds.author })
        const rejectId = await seedEvent({ title: `${PREFIX} Reject me`, createdBy: userIds.author })

        const approve = await request(app, "POST", `/v1/manage/events/${approveId}/approve`, {
            user: userIds.moderator,
            body: {},
        })
        expect(approve.response.status).toBe(200)
        expect(await eventStatus(approveId)).toBe("published")

        const approveLogs = (await systemLogsFor(approveId)).filter(
            (log) => log.action === "approve" && log.entity_type === "event",
        )
        expect(approveLogs.length).toBe(1)
        expect(approveLogs[0].after_value).toMatchObject({ status: "published" })
        expect(approveLogs[0].user_id).toBe(userIds.moderator)

        const approveNotifications = (await notificationsFor(userIds.author)).filter(
            (notification) => notification.type === "event_approved",
        )
        expect(approveNotifications.length).toBe(1)
        expect(approveNotifications[0].data).toMatchObject({ event_id: approveId })

        const reject = await request(app, "POST", `/v1/manage/events/${rejectId}/reject`, {
            user: userIds.admin,
            body: { reason: "Not a cafe event" },
        })
        expect(reject.response.status).toBe(200)
        expect(await eventStatus(rejectId)).toBeNull()

        const rejectLogs = (await systemLogsFor(rejectId)).filter(
            (log) => log.action === "reject" && log.entity_type === "event",
        )
        expect(rejectLogs.length).toBe(1)
        expect(rejectLogs[0].after_value).toMatchObject({ status: "rejected" })
        expect(rejectLogs[0].metadata).toMatchObject({ reason: "Not a cafe event" })

        const rejectNotifications = (await notificationsFor(userIds.author)).filter(
            (notification) => notification.type === "event_rejected",
        )
        expect(rejectNotifications.length).toBe(1)
        expect(rejectNotifications[0].message).toContain("Not a cafe event")
        expect(rejectNotifications[0].data).toMatchObject({
            event_id: rejectId,
            reason: "Not a cafe event",
        })
    })

    test("a writer reaches their own posts and is refused an editorial action", async () => {
        const app = buildApp()
        const ownPostId = await seedPost({
            authorId: userIds.writer,
            title: `${PREFIX} Writer own post`,
            status: "draft",
        })
        const otherPostId = await seedPost({
            authorId: userIds.otherWriter,
            title: `${PREFIX} Writer other post`,
            status: "pending",
        })

        const list = await request(app, "GET", "/v1/manage/blog/writer-posts", {
            user: userIds.writer,
        })
        expect(list.response.status).toBe(200)
        const listedIds = ((list.body.posts ?? list.body.data ?? []) as Array<{ id: string }>).map(
            (post) => post.id,
        )
        expect(listedIds).toContain(ownPostId)
        expect(listedIds).not.toContain(otherPostId)

        const own = await request(
            app,
            "GET",
            `/v1/manage/blog/writer-posts/${ownPostId}`,
            { user: userIds.writer },
        )
        expect(own.response.status).toBe(200)
        expect((own.body.post ?? own.body).id).toBe(ownPostId)

        const other = await request(
            app,
            "GET",
            `/v1/manage/blog/writer-posts/${otherPostId}`,
            { user: userIds.writer },
        )
        expect(other.response.status).toBe(404)
        expect(errorCode(other.body)).toBe("not_found")

        const approve = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${otherPostId}/approve`,
            { user: userIds.writer, body: {} },
        )
        expect(approve.response.status).toBe(403)
        expect(errorCode(approve.body)).toBe("forbidden")
        expect(await postStatus(otherPostId)).toBe("pending")

        const featured = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${ownPostId}/featured`,
            { user: userIds.writer, body: { featured: true } },
        )
        expect(featured.response.status).toBe(403)
        expect(await postFeatured(ownPostId)).toBe(false)

        const edit = await request(app, "PATCH", `/v1/manage/blog/posts/${ownPostId}`, {
            user: userIds.writer,
            body: { title: "Writer cannot use staff endpoint" },
        })
        expect(edit.response.status).toBe(403)
    })

    test("staff can create, edit and delete events and blog posts, and approving a post notifies its author", async () => {
        const app = buildApp()

        const createdEvent = await request(app, "POST", "/v1/manage/events", {
            user: userIds.moderator,
            body: {
                title: `${PREFIX} Created event`,
                start_date: "2026-12-21T02:00:00Z",
                cafe_id: cafeId,
            },
        })
        expect(createdEvent.response.status).toBe(201)
        const eventId = createdEvent.body.event.id as string
        createdEventIds.push(eventId)
        expect(createdEvent.body.event.status).toBe("draft")
        expect(createdEvent.body.event.cafe_id).toBe(cafeId)

        const editedEvent = await request(app, "PATCH", `/v1/manage/events/${eventId}`, {
            user: userIds.moderator,
            body: { description: "Updated description" },
        })
        expect(editedEvent.response.status).toBe(200)
        expect(editedEvent.body.event.description).toBe("Updated description")

        const deletedEvent = await request(app, "DELETE", `/v1/manage/events/${eventId}`, {
            user: userIds.moderator,
        })
        expect(deletedEvent.response.status).toBe(200)
        expect(await eventStatus(eventId)).toBeNull()

        const createdPost = await request(app, "POST", "/v1/manage/blog/posts", {
            user: userIds.moderator,
            body: {
                title: `${PREFIX} Created post`,
                content: "A freshly written post",
            },
        })
        expect(createdPost.response.status).toBe(201)
        const postId = createdPost.body.post.id as string
        createdPostIds.push(postId)
        expect(createdPost.body.post.status).toBe("draft")
        expect(createdPost.body.post.author_id).toBe(userIds.moderator)

        const approved = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${postId}/approve`,
            { user: userIds.moderator, body: {} },
        )
        expect(approved.response.status).toBe(200)
        expect(await postStatus(postId)).toBe("published")
        const postNotifications = (await notificationsFor(userIds.moderator)).filter(
            (notification) => notification.type === "blog_approved",
        )
        expect(postNotifications.length).toBe(1)
        expect(postNotifications[0].data).toMatchObject({ post_id: postId })

        const deletedPost = await request(app, "DELETE", `/v1/manage/blog/posts/${postId}`, {
            user: userIds.admin,
        })
        expect(deletedPost.response.status).toBe(200)
        expect(await postStatus(postId)).toBeNull()
    })

    test("featuring a post is an admin action", async () => {
        const app = buildApp()
        const postId = await seedPost({
            authorId: userIds.author,
            title: `${PREFIX} Feature target`,
            status: "published",
            featured: false,
        })

        for (const userId of [userIds.moderator, userIds.writer, userIds.author]) {
            const response = await request(
                app,
                "POST",
                `/v1/manage/blog/posts/${postId}/featured`,
                { user: userId, body: { featured: true } },
            )
            expect(response.response.status).toBe(403)
            expect(errorCode(response.body)).toBe("forbidden")
            expect(await postFeatured(postId)).toBe(false)
        }

        const admin = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${postId}/featured`,
            { user: userIds.admin, body: { featured: true } },
        )
        expect(admin.response.status).toBe(200)
        expect(await postFeatured(postId)).toBe(true)

        const unfeatured = await request(
            app,
            "POST",
            `/v1/manage/blog/posts/${postId}/featured`,
            { user: userIds.admin, body: { featured: false } },
        )
        expect(unfeatured.response.status).toBe(200)
        expect(await postFeatured(postId)).toBe(false)
    })
})
