import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"
import type { HousekeepingStorage } from "../housekeeping"

setDefaultTimeout(30_000)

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
        await client.query("SELECT 1 FROM system_logs LIMIT 0")
        await client.query("SELECT 1 FROM cafe_page_views LIMIT 0")
        await client.query("SELECT 1 FROM feature_flags LIMIT 0")
        await client.query("SELECT 1 FROM blog_posts LIMIT 0")
        await client.query("SELECT 1 FROM cafe_claims LIMIT 0")
        return url
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await reachable(localDatabaseUrl())
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl
const { createApp } = await import("../../../app")
const { getSystemLogStats } = await import("../logs")
const { getSiteAnalytics } = await import("../analytics")

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdReviewIds: string[] = []
const createdBlogPostIds: string[] = []
const createdClaimIds: string[] = []
const createdFlagKeys: string[] = []
const createdLogIds: string[] = []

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
    const postIds = createdBlogPostIds.splice(0)
    const claimIds = createdClaimIds.splice(0)
    const flagKeys = createdFlagKeys.splice(0)
    const logIds = createdLogIds.splice(0)
    await withClient(async (client) => {
        if (logIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE id = ANY($1::uuid[])", [logIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [userIds])
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE entity_id = ANY($1::uuid[])", [cafeIds])
        }
        if (claimIds.length > 0) {
            await client.query("DELETE FROM cafe_claims WHERE id = ANY($1::uuid[])", [claimIds])
        }
        if (reviewIds.length > 0) {
            await client.query("DELETE FROM reviews WHERE id = ANY($1::uuid[])", [reviewIds])
        }
        if (postIds.length > 0) {
            await client.query("DELETE FROM blog_posts WHERE id = ANY($1::uuid[])", [postIds])
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafe_page_views WHERE cafe_id = ANY($1::uuid[])", [cafeIds])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (flagKeys.length > 0) {
            await client.query("DELETE FROM feature_flags WHERE key = ANY($1::text[])", [flagKeys])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
    })
}

beforeEach(cleanup)
afterEach(cleanup)

async function createUser(
    role = "user",
    label = "user",
): Promise<{ id: string; username: string; name: string }> {
    const id = randomUUID()
    const username = `${label}_${id.replace(/-/g, "").slice(0, 12)}`
    const name = `${label} ${id.slice(0, 6)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, username, role)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, name, `${label}-${id}@example.test`, username, role],
        )
    })
    createdUserIds.push(id)
    return { id, username, name }
}

async function createCafe(options: {
    name?: string
    region?: string
    isPublished?: boolean
    isVerified?: boolean
} = {}): Promise<string> {
    const id = randomUUID()
    const slug = `t59-cafe-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, owner_ids, is_published, is_active, is_verified, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'budget', $8::uuid[], $9, true, $10, false)`,
            [
                id,
                options.name ?? `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Test City",
                "Test Province",
                options.region ?? "NCR - National Capital Region",
                [],
                options.isPublished ?? true,
                options.isVerified ?? false,
            ],
        )
    })
    createdCafeIds.push(id)
    return id
}

async function insertLog(input: {
    userId: string
    action: string
    entityType: string
    entityId?: string
    before?: unknown
    after?: unknown
    metadata?: unknown
    userAgent?: string | null
    createdAt?: Date
}): Promise<string> {
    const id = randomUUID()
    const entityId = input.entityId ?? randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO system_logs
                (id, user_id, action, entity_type, entity_id, before_value, after_value,
                 user_agent, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb, $10)`,
            [
                id,
                input.userId,
                input.action,
                input.entityType,
                entityId,
                input.before === undefined ? null : JSON.stringify(input.before),
                input.after === undefined ? null : JSON.stringify(input.after),
                input.userAgent ?? null,
                input.metadata === undefined ? null : JSON.stringify(input.metadata),
                input.createdAt ?? new Date(),
            ],
        )
    })
    createdLogIds.push(id)
    return id
}

async function insertPageView(input: {
    cafeId: string
    visitorId: string
    viewedAt: Date
    referrer?: string | null
    deviceType?: string | null
}): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_page_views
                (cafe_id, visitor_id, viewed_at, referrer, device_type)
             VALUES ($1, $2, $3, $4, $5)`,
            [
                input.cafeId,
                input.visitorId,
                input.viewedAt,
                input.referrer ?? null,
                input.deviceType ?? null,
            ],
        )
    })
}

class MemoryStorage implements HousekeepingStorage {
    readonly name = "memory-test"
    readonly objects = new Map<string, Map<string, number>>()

    put(bucket: string, path: string, size: number): void {
        if (!this.objects.has(bucket)) this.objects.set(bucket, new Map())
        this.objects.get(bucket)!.set(path, size)
    }

    has(bucket: string, path: string): boolean {
        return this.objects.get(bucket)?.has(path) ?? false
    }

    async list(bucket: string, options?: { limit?: number; offset?: number }) {
        const entries = Array.from(this.objects.get(bucket)?.entries() ?? [])
        const offset = options?.offset ?? 0
        const limit = options?.limit ?? 1000
        return {
            success: true,
            files: entries.slice(offset, offset + limit).map(([path, size]) => ({
                name: path.split("/").pop() ?? path,
                path,
                size,
                lastModified: new Date(),
                isDirectory: false,
            })),
        }
    }

    async delete(bucket: string, paths: string[]) {
        for (const path of paths) this.objects.get(bucket)?.delete(path)
        return { success: true, deleted: paths.length }
    }

    getPublicUrl(bucket: string, path: string): string {
        return `https://cdn.test/${bucket}/${path}`
    }

    extractPathFromUrl(url: string, bucket: string): string | null {
        const prefix = `https://cdn.test/${bucket}/`
        if (!url.startsWith(prefix)) return null
        return url.slice(prefix.length).split("?")[0] || null
    }
}

function buildApp(storage?: HousekeepingStorage) {
    return createApp({
        databaseUrl: liveDatabaseUrl ?? undefined,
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
        ...(storage ? { system: { storage } } : {}),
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
    return { response, json, text }
}

const describeDb = liveDatabaseUrl ? describe : describe.skip

describeDb("manage logs, analytics and system statistics", () => {
    test("only an admin reaches the audit log, its statistics, its export, analytics and system stats", async () => {
        const app = buildApp()
        const plain = await createUser("user", "plain")
        const writer = await createUser("writer", "writer")
        const moderator = await createUser("moderator", "moderator")
        const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "GET", path: "/v1/manage/logs" },
            { method: "GET", path: "/v1/manage/logs/stats" },
            { method: "GET", path: "/v1/manage/logs/export" },
            { method: "GET", path: "/v1/manage/analytics/site" },
            { method: "GET", path: "/v1/manage/analytics/cafes" },
            { method: "GET", path: "/v1/manage/system/stats" },
        ]

        for (const endpoint of endpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status).toBe(401)
            expect(anonymous.json.error.code).toBe("unauthenticated")

            for (const user of [plain, writer, moderator]) {
                const refused = await request(app, endpoint.method, endpoint.path, {
                    user: user.id,
                    body: endpoint.body,
                })
                expect(refused.response.status).toBe(403)
                expect(refused.json.error.code).toBe("forbidden")
            }
        }
    })

    test("no endpoint accepts an audit entry; the server writes entries as a side effect", async () => {
        const app = buildApp()
        const admin = await createUser("admin", "auditadmin")
        const action = `forged_${randomUUID().slice(0, 8)}`

        const attempts: Array<{ method: string; path: string; body?: unknown }> = [
            {
                method: "POST",
                path: "/v1/manage/logs",
                body: {
                    action,
                    entity_type: "cafe",
                    entity_id: randomUUID(),
                    before: null,
                    after: { forged: true },
                },
            },
            {
                method: "PUT",
                path: "/v1/manage/logs",
                body: { action, entity_type: "cafe", entity_id: randomUUID() },
            },
            {
                method: "PATCH",
                path: "/v1/manage/logs",
                body: { action, entity_type: "cafe", entity_id: randomUUID() },
            },
            {
                method: "DELETE",
                path: "/v1/manage/logs",
                body: { action, entity_type: "cafe", entity_id: randomUUID() },
            },
            {
                method: "POST",
                path: "/v1/manage/logs/entries",
                body: { action, entity_type: "cafe", entity_id: randomUUID() },
            },
        ]

        for (const attempt of attempts) {
            const result = await request(app, attempt.method, attempt.path, {
                user: admin.id,
                body: attempt.body,
            })
            expect(result.response.status).toBeGreaterThanOrEqual(400)
            expect(result.response.status).not.toBe(401)
            expect(result.response.status).not.toBe(403)
        }

        const forged = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM system_logs WHERE action = $1",
                [action],
            )
            return result.rows[0].count as number
        })
        expect(forged).toBe(0)

        // A privileged action writes the entry naming the actor, entity and change.
        const admin2 = await createUser("admin", "flagadmin")
        const key = `t59_audit_${randomUUID().slice(0, 8)}`
        createdFlagKeys.push(key)
        const patched = await request(app, "PATCH", `/v1/manage/feature-flags/${key}`, {
            user: admin2.id,
            body: { enabled: false, platform: "ios", min_version: "2.1.0" },
        })
        expect(patched.response.status).toBe(200)

        const entry = await withClient(async (client) => {
            const result = await client.query(
                `SELECT id, user_id, action, entity_type, entity_id, before_value, after_value, metadata
                   FROM system_logs
                  WHERE user_id = $1 AND entity_type = 'feature_flag'
                  ORDER BY created_at DESC
                  LIMIT 1`,
                [admin2.id],
            )
            return result.rows[0] as {
                id: string
                user_id: string
                action: string
                entity_type: string
                entity_id: string
                before_value: Record<string, unknown> | null
                after_value: Record<string, unknown> | null
                metadata: Record<string, unknown> | null
            }
        })
        expect(entry).toBeDefined()
        expect(entry.user_id).toBe(admin2.id)
        expect(entry.action).toBe("update")
        expect(entry.entity_type).toBe("feature_flag")
        expect(entry.entity_id).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        )
        expect(entry.after_value).toMatchObject({
            key,
            enabled: false,
            platform: "ios",
            min_version: "2.1.0",
        })
        expect(entry.metadata).toMatchObject({ key })
        createdLogIds.push(entry.id)

        const listed = await request(
            app,
            "GET",
            `/v1/manage/logs?entity_type=feature_flag&user_id=${admin2.id}`,
            { user: admin2.id },
        )
        expect(listed.response.status).toBe(200)
        const log = listed.json.data[0]
        expect(log.action).toBe("update")
        expect(log.entityType).toBe("feature_flag")
        expect(log.user).toMatchObject({
            username: admin2.username,
            displayName: admin2.name,
        })
        expect(log.afterValue).toMatchObject({ key, enabled: false })
    })

    test("the audit log pages with a stable cursor and its filters work", async () => {
        const app = buildApp()
        const admin = await createUser("admin", "logadmin")
        const other = await createUser("user", "logother")
        const base = Date.now() - 60 * 60 * 1000
        const entityId = randomUUID()

        const firstId = await insertLog({
            userId: admin.id,
            action: "create",
            entityType: "cafe",
            entityId,
            after: { name: "One" },
            metadata: { tag: "alpha" },
            createdAt: new Date(base + 1000),
        })
        const secondId = await insertLog({
            userId: admin.id,
            action: "update",
            entityType: "cafe",
            entityId: randomUUID(),
            before: { name: "Old" },
            after: { name: "New" },
            metadata: { tag: "beta" },
            createdAt: new Date(base + 2000),
        })
        const thirdId = await insertLog({
            userId: admin.id,
            action: "delete",
            entityType: "review",
            entityId: randomUUID(),
            before: { comment: "gone" },
            metadata: { note: "needle-in-metadata" },
            createdAt: new Date(base + 3000),
        })
        const fourthId = await insertLog({
            userId: other.id,
            action: "update",
            entityType: "feature_flag",
            entityId: randomUUID(),
            after: { enabled: true },
            metadata: { tag: "other" },
            createdAt: new Date(base + 4000),
        })

        const pageOne = await request(
            app,
            "GET",
            `/v1/manage/logs?limit=2&user_id=${admin.id}`,
            { user: admin.id },
        )
        expect(pageOne.response.status).toBe(200)
        expect(pageOne.json.data.map((log: { id: string }) => log.id)).toEqual([
            thirdId,
            secondId,
        ])
        expect(pageOne.json.logs).toEqual(pageOne.json.data)
        expect(pageOne.json.page.has_more).toBe(true)
        expect(pageOne.json.page.limit).toBe(2)
        expect(typeof pageOne.json.page.next_cursor).toBe("string")
        expect(pageOne.json.total).toBe(3)

        const pageTwo = await request(
            app,
            "GET",
            `/v1/manage/logs?limit=2&user_id=${admin.id}&cursor=${pageOne.json.page.next_cursor}`,
            { user: admin.id },
        )
        expect(pageTwo.response.status).toBe(200)
        expect(pageTwo.json.data.map((log: { id: string }) => log.id)).toEqual([firstId])
        expect(pageTwo.json.page.has_more).toBe(false)
        expect(pageTwo.json.page.next_cursor).toBeNull()

        const byAction = await request(
            app,
            "GET",
            `/v1/manage/logs?action=update&user_id=${admin.id}`,
            { user: admin.id },
        )
        expect(byAction.json.data.map((log: { id: string }) => log.id)).toEqual([secondId])

        const byEntity = await request(
            app,
            "GET",
            `/v1/manage/logs?entityType=review&user_id=${admin.id}`,
            { user: admin.id },
        )
        expect(byEntity.json.data.map((log: { id: string }) => log.id)).toEqual([thirdId])

        const byUser = await request(app, "GET", `/v1/manage/logs?userId=${other.id}`, {
            user: admin.id,
        })
        expect(byUser.json.data.map((log: { id: string }) => log.id)).toEqual([fourthId])

        const bySearch = await request(
            app,
            "GET",
            `/v1/manage/logs?search=needle-in-metadata&user_id=${admin.id}`,
            { user: admin.id },
        )
        expect(bySearch.json.data.map((log: { id: string }) => log.id)).toEqual([thirdId])

        const start = new Date(base + 2000).toISOString()
        const end = new Date(base + 3000).toISOString()
        const byDate = await request(
            app,
            "GET",
            `/v1/manage/logs?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}&user_id=${admin.id}`,
            { user: admin.id },
        )
        expect(byDate.json.data.map((log: { id: string }) => log.id)).toEqual([
            thirdId,
            secondId,
        ])

        const badCursor = await request(app, "GET", "/v1/manage/logs?cursor=not-a-cursor", {
            user: admin.id,
        })
        expect(badCursor.response.status).toBe(422)
        expect(badCursor.json.error.code).toBe("validation_failed")

        // Stats are site-wide, so use unique action/entity identifiers to
        // distinguish these fixtures from any other activity in the database.
        const suffix = randomUUID().slice(0, 8)
        const statsAction = `t59_action_${suffix}`
        const statsEntityType = `t59_entity_${suffix}`
        await insertLog({
            userId: admin.id,
            action: statsAction,
            entityType: statsEntityType,
            metadata: { tag: "stats-one" },
            createdAt: new Date(base + 5000),
        })
        await insertLog({
            userId: admin.id,
            action: statsAction,
            entityType: statsEntityType,
            metadata: { tag: "stats-two" },
            createdAt: new Date(base + 6000),
        })

        const stats = await request(app, "GET", "/v1/manage/logs/stats?days=30", {
            user: admin.id,
        })
        expect(stats.response.status).toBe(200)
        expect(stats.json.totalLogs).toBeGreaterThanOrEqual(6)
        const uniqueAction = (
            stats.json.logsByAction as Array<{ action: string; count: number }>
        ).find((item) => item.action === statsAction)
        expect(uniqueAction?.count).toBe(2)
        const uniqueEntity = (
            stats.json.logsByEntityType as Array<{ entityType: string; count: number }>
        ).find((item) => item.entityType === statsEntityType)
        expect(uniqueEntity?.count).toBe(2)
        const otherUser = (stats.json.logsByUser as Array<{ userId: string; count: number }>)
            .find((item) => item.userId === other.id)
        if (otherUser) expect(otherUser.count).toBe(1)
        expect(Array.isArray(stats.json.dailyTrend)).toBe(true)
        expect(stats.json.dailyTrend.length).toBeGreaterThanOrEqual(1)
        expect(stats.json.logs_by_action).toEqual(stats.json.logsByAction)
        expect(stats.json.logs_by_entity_type).toEqual(
            (stats.json.logsByEntityType as Array<{ entityType: string; count: number }>).map(
                (item) => ({ entity_type: item.entityType, count: item.count }),
            ),
        )

        const csv = await request(app, "GET", "/v1/manage/logs/export?action=update", {
            user: admin.id,
        })
        expect(csv.response.status).toBe(200)
        expect(csv.response.headers.get("content-type")).toContain("text/csv")
        const lines = csv.text.trim().split("\n")
        expect(lines[0]).toBe(
            "ID,Timestamp,User,Action,Entity Type,Entity ID,Before,After,User Agent",
        )
        expect(lines.length).toBe(3)
        expect(csv.text).toContain(secondId)
        expect(csv.text).toContain(fourthId)
        expect(csv.text).not.toContain(thirdId)
    })

    test("site analytics and system statistics return the same figures the website reports", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const admin = await createUser("admin", "statsadmin")
        const cafeA = await createCafe({ name: "Analytics Cafe A" })
        const cafeB = await createCafe({ name: "Analytics Cafe B" })
        const cafeHidden = await createCafe({
            name: "Analytics Cafe Unpublished",
            isPublished: false,
        })

        const now = Date.now()
        const day = 24 * 60 * 60 * 1000
        await insertPageView({
            cafeId: cafeA,
            visitorId: "visitor-1",
            viewedAt: new Date(now - 2 * day),
            referrer: "https://www.google.com/search?q=coffee",
            deviceType: "mobile",
        })
        await insertPageView({
            cafeId: cafeA,
            visitorId: "visitor-2",
            viewedAt: new Date(now - 2 * day),
            referrer: "https://grounds.ph/cafe/a",
            deviceType: "desktop",
        })
        await insertPageView({
            cafeId: cafeA,
            visitorId: "visitor-1",
            viewedAt: new Date(now - 10 * day),
            referrer: "https://www.google.com/",
            deviceType: "mobile",
        })
        await insertPageView({
            cafeId: cafeB,
            visitorId: "visitor-3",
            viewedAt: new Date(now - 1 * day),
            referrer: null,
            deviceType: "tablet",
        })
        await insertPageView({
            cafeId: cafeA,
            visitorId: "visitor-5",
            viewedAt: new Date(now - 20 * day),
            referrer: "https://www.bing.com/",
            deviceType: "desktop",
        })
        await insertPageView({
            cafeId: cafeA,
            visitorId: "visitor-4",
            viewedAt: new Date(now - 40 * day),
            referrer: "https://google.com/",
            deviceType: "mobile",
        })

        const site = await request(app, "GET", "/v1/manage/analytics/site?days=30", {
            user: admin.id,
        })
        expect(site.response.status).toBe(200)
        expect(site.json.totalViews).toBe(5)
        expect(site.json.uniqueVisitors).toBe(4)
        expect(site.json.deviceBreakdown).toEqual({ mobile: 2, desktop: 2, tablet: 1 })
        expect(site.json.avgViewsPerDay).toBe(0.2)
        expect(site.json.data.totalViews).toBe(site.json.totalViews)
        expect(
            (site.json.viewsByDay as Array<{ views: number; uniqueVisitors: number }>).reduce(
                (sum, item) => sum + item.views,
                0,
            ),
        ).toBe(site.json.totalViews)
        const referrers = site.json.topReferrers as Array<{
            referrer: string
            count: number
        }>
        expect(referrers).toHaveLength(3)
        expect(referrers.find((item) => item.referrer === "google.com")?.count).toBe(2)
        expect(referrers.find((item) => item.referrer === "bing.com")?.count).toBe(1)
        expect(referrers.find((item) => item.referrer === "Internal")?.count).toBe(1)
        const topCafeA = (site.json.topCafes as Array<{
            cafeId: string
            views: number
            uniqueVisitors: number
            cafeName: string
            cafeSlug: string
        }>).find((cafe) => cafe.cafeId === cafeA)
        expect(topCafeA).toMatchObject({
            cafeId: cafeA,
            cafeName: "Analytics Cafe A",
            views: 4,
            uniqueVisitors: 3,
        })
        const topCafeB = (site.json.topCafes as Array<{
            cafeId: string
            views: number
            uniqueVisitors: number
        }>).find((cafe) => cafe.cafeId === cafeB)
        expect(topCafeB).toMatchObject({ views: 1, uniqueVisitors: 1 })

        const cafes = await request(app, "GET", "/v1/manage/analytics/cafes", {
            user: admin.id,
        })
        expect(cafes.response.status).toBe(200)
        const summary = cafes.json.data as Array<{
            cafeId: string
            cafeName: string
            thumbnail: string | null
            region: string
            totalViews: number
            uniqueVisitors: number
            viewsLastWeek: number
            trend: string
            isChain: boolean
        }>
        expect(summary.some((row) => row.cafeId === cafeHidden)).toBe(false)
        const cafeARow = summary.find((row) => row.cafeId === cafeA)
        expect(cafeARow).toMatchObject({
            cafeId: cafeA,
            cafeName: "Analytics Cafe A",
            thumbnail: null,
            region: "NCR - National Capital Region",
            totalViews: 3,
            uniqueVisitors: 2,
            viewsLastWeek: 2,
            trend: "up",
            isChain: false,
        })
        const cafeBRow = summary.find((row) => row.cafeId === cafeB)
        expect(cafeBRow).toMatchObject({
            totalViews: 1,
            uniqueVisitors: 1,
            viewsLastWeek: 1,
            trend: "up",
        })

        // System statistics match direct database counts and storage listings.
        const verifiedCafe = await createCafe({ isPublished: true, isVerified: true })
        const reviewId = randomUUID()
        createdReviewIds.push(reviewId)
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO reviews
                    (id, cafe_id, user_id, rating, comment, status, created_at, updated_at)
                 VALUES ($1, $2, $3, 5, 'Great', 'published', now(), now())`,
                [reviewId, verifiedCafe, admin.id],
            )
        })
        const postId = randomUUID()
        createdBlogPostIds.push(postId)
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO blog_posts
                    (id, author_id, title, slug, content, status, category, featured)
                 VALUES ($1, $2, $3, $4, $5, 'published'::blog_status, 'news', false)`,
                [
                    postId,
                    admin.id,
                    "System stats post",
                    `t59-post-${postId.slice(0, 8)}`,
                    "Post content",
                ],
            )
        })
        const claimId = randomUUID()
        createdClaimIds.push(claimId)
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO cafe_claims
                    (id, cafe_id, user_id, proof_text, status)
                 VALUES ($1, $2, $3, 'Proof', 'pending')`,
                [claimId, verifiedCafe, admin.id],
            )
        })

        storage.put("cafes", "cafe-1.png", 100)
        storage.put("cafes", "cafe-2.png", 200)
        storage.put("reviews", "review-1.png", 50)
        storage.put("avatars", "avatar-1.png", 25)
        storage.put("badges", "badge-1.png", 10)

        async function readCounts() {
            return await withClient(async (client) => {
                const users = await client.query("SELECT count(*)::int AS count FROM \"user\"")
                const cafesTotal = await client.query("SELECT count(*)::int AS count FROM cafes")
                const cafesVerified = await client.query(
                    "SELECT count(*)::int AS count FROM cafes WHERE is_verified = true",
                )
                const cafesPublished = await client.query(
                    "SELECT count(*)::int AS count FROM cafes WHERE is_published = true",
                )
                const reviewsTotal = await client.query("SELECT count(*)::int AS count FROM reviews")
                const postsTotal = await client.query("SELECT count(*)::int AS count FROM blog_posts")
                const claimsPending = await client.query(
                    "SELECT count(*)::int AS count FROM cafe_claims WHERE status = 'pending'",
                )
                return {
                    users: users.rows[0].count as number,
                    cafesTotal: cafesTotal.rows[0].count as number,
                    cafesVerified: cafesVerified.rows[0].count as number,
                    cafesPublished: cafesPublished.rows[0].count as number,
                    reviewsTotal: reviewsTotal.rows[0].count as number,
                    postsTotal: postsTotal.rows[0].count as number,
                    claimsPending: claimsPending.rows[0].count as number,
                }
            })
        }

        let stats: Awaited<ReturnType<typeof request>> | null = null
        let expected: Awaited<ReturnType<typeof readCounts>> | null = null
        for (let attempt = 0; attempt < 5; attempt += 1) {
            stats = await request(app, "GET", "/v1/manage/system/stats", {
                user: admin.id,
            })
            expect(stats.response.status).toBe(200)
            expect(stats.json.success).toBe(true)
            const body = stats.json.data
            expect(stats.json.system).toEqual(body.system)
            expect(stats.json.storage).toEqual(body.storage)
            expect(stats.json.business).toEqual(body.business)
            expected = await readCounts()
            if (
                body.system.users_count === expected.users &&
                body.business.cafes_total === expected.cafesTotal &&
                body.business.cafes_verified === expected.cafesVerified &&
                body.business.cafes_published === expected.cafesPublished &&
                body.business.reviews_total === expected.reviewsTotal &&
                body.business.blog_posts_total === expected.postsTotal &&
                body.business.pending_claims === expected.claimsPending
            ) {
                break
            }
        }
        expect(stats).not.toBeNull()
        expect(expected).not.toBeNull()
        const body = stats!.json.data
        expect(body.system.users_count).toBe(expected!.users)
        expect(body.system.db_size_bytes).toBeGreaterThan(0)
        expect(body.business).toEqual({
            cafes_total: expected!.cafesTotal,
            cafes_verified: expected!.cafesVerified,
            cafes_published: expected!.cafesPublished,
            reviews_total: expected!.reviewsTotal,
            blog_posts_total: expected!.postsTotal,
            pending_claims: expected!.claimsPending,
        })
        expect(body.storage).toMatchObject({
            total_bytes: 385,
            provider: "memory-test",
            storage_limit_bytes: 1024 * 1024 * 1024,
            storage_left_bytes: 1024 * 1024 * 1024 - 385,
            buckets: {
                cafes: 300,
                reviews: 50,
                avatars: 25,
                blogs: 0,
                badges: 10,
                menu_photos: 0,
                events: 0,
                ownership_proofs: 0,
                collections: 0,
            },
        })
    })
    test("analytics and log day buckets follow the Manila calendar, not the host or UTC day", async () => {
        const admin = await createUser("admin", "manilabucket")
        const cafe = await createCafe({ name: "Manila Bucket Cafe" })
        // 17:00 UTC on 1 October is 01:00 Manila on 2 October.
        await insertPageView({
            cafeId: cafe,
            visitorId: "manila-boundary-visitor",
            viewedAt: new Date("2026-10-01T17:00:00.000Z"),
            deviceType: "mobile",
        })
        await insertLog({
            userId: admin.id,
            action: "manila_boundary",
            entityType: "test",
            createdAt: new Date("2026-10-01T17:00:00.000Z"),
        })
        const fixedNow = new Date("2026-10-02T10:00:00.000Z")

        const site = await getSiteAnalytics(1, fixedNow)
        expect(site.periodStart).toBe("2026-10-01T10:00:00.000Z")
        expect(site.periodEnd).toBe("2026-10-02T10:00:00.000Z")
        expect(
            site.viewsByDay.find((row) => row.date === "2026-10-02")?.views,
        ).toBe(1)
        expect(
            site.viewsByDay.find((row) => row.date === "2026-10-01")?.views,
        ).toBe(0)

        const stats = await getSystemLogStats(1, fixedNow)
        expect(
            stats.dailyTrend.find((row) => row.date === "2026-10-02")?.count,
        ).toBeGreaterThanOrEqual(1)
        expect(
            stats.dailyTrend.find((row) => row.date === "2026-10-01"),
        ).toBeUndefined()
    })

})
