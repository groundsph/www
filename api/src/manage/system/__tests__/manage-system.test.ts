import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"
import type { HousekeepingStorage } from "../housekeeping"

setDefaultTimeout(30_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const TEST_MONTHS = ["2021-01", "2021-02"]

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
        await client.query("SELECT 1 FROM feature_flags LIMIT 0")
        await client.query("SELECT 1 FROM monthly_leaderboard_snapshots LIMIT 0")
        await client.query("SELECT 1 FROM avatar_deletion_queue LIMIT 0")
        await client.query("SELECT 1 FROM cafe_visits LIMIT 0")
        await client.query("SELECT 1 FROM system_logs LIMIT 0")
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

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdReviewIds: string[] = []
const createdFlagKeys: string[] = []
const createdQueueIds: string[] = []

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
    const flagKeys = createdFlagKeys.splice(0)
    const queueIds = createdQueueIds.splice(0)
    await withClient(async (client) => {
        if (userIds.length > 0) {
            await client.query("DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])", [
                userIds,
            ])
        }
        if (reviewIds.length > 0) {
            await client.query("DELETE FROM reviews WHERE id = ANY($1::uuid[])", [reviewIds])
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafe_visits WHERE cafe_id = ANY($1::uuid[])", [
                cafeIds,
            ])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
        if (flagKeys.length > 0) {
            await client.query("DELETE FROM feature_flags WHERE key = ANY($1::text[])", [
                flagKeys,
            ])
        }
        if (queueIds.length > 0) {
            await client.query(
                "DELETE FROM avatar_deletion_queue WHERE id = ANY($1::uuid[])",
                [queueIds],
            )
        }
        await client.query(
            "DELETE FROM monthly_leaderboard_snapshots WHERE year_month = ANY($1::text[])",
            [TEST_MONTHS],
        )
    })
}

beforeEach(cleanup)
afterEach(cleanup)

async function createUser(role = "user", label = "user", image: string | null = null): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, role, username, image)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                id,
                `${label} ${id.slice(0, 6)}`,
                `${label}-${id}@example.test`,
                role,
                `${label}_${id.replace(/-/g, "").slice(0, 12)}`,
                image,
            ],
        )
    })
    createdUserIds.push(id)
    return id
}

async function createCafe(options: {
    region?: string
    thumbnail?: string | null
    gallery?: string[] | null
    badgeStampUrl?: string | null
} = {}): Promise<string> {
    const id = randomUUID()
    const slug = `sys-cafe-${id.slice(0, 8)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, owner_ids, is_published, is_active, is_test,
                 thumbnail, gallery, badge_stamp_url)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], true, true, false, $10, $11::text[], $12)`,
            [
                id,
                `Cafe ${slug}`,
                slug,
                "123 Test Street",
                "Test City",
                "Test Province",
                options.region ?? "NCR - National Capital Region",
                "budget",
                [],
                options.thumbnail ?? null,
                options.gallery ?? null,
                options.badgeStampUrl ?? null,
            ],
        )
    })
    createdCafeIds.push(id)
    return id
}

async function createReview(options: {
    cafeId: string
    userId: string
    images: string[] | null
}): Promise<string> {
    const id = randomUUID()
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO reviews
                (id, cafe_id, user_id, rating, comment, status, images, created_at, updated_at)
             VALUES ($1, $2, $3, 4, 'A review', 'published', $4::text[], now(), now())`,
            [id, options.cafeId, options.userId, options.images],
        )
    })
    createdReviewIds.push(id)
    return id
}

async function addVisit(userId: string, cafeId: string, visitedAt: string): Promise<void> {
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafe_visits (user_id, cafe_id, visited_at)
             VALUES ($1, $2, $3)`,
            [userId, cafeId, visitedAt],
        )
    })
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
    return { response, json }
}

class MemoryStorage implements HousekeepingStorage {
    readonly objects = new Map<string, Set<string>>()
    readonly deleted: Array<{ bucket: string; paths: string[] }> = []

    put(bucket: string, path: string): void {
        if (!this.objects.has(bucket)) this.objects.set(bucket, new Set())
        this.objects.get(bucket)!.add(path)
    }

    has(bucket: string, path: string): boolean {
        return this.objects.get(bucket)?.has(path) ?? false
    }

    async list(bucket: string, options?: { limit?: number; offset?: number }) {
        const paths = Array.from(this.objects.get(bucket) ?? [])
        const offset = options?.offset ?? 0
        const limit = options?.limit ?? 1000
        return {
            success: true,
            files: paths.slice(offset, offset + limit).map((path) => ({
                name: path.split("/").pop() ?? path,
                path,
                size: 1,
                lastModified: new Date(),
                isDirectory: false,
            })),
        }
    }

    async delete(bucket: string, paths: string[]) {
        this.deleted.push({ bucket, paths: [...paths] })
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

const describeDb = liveDatabaseUrl ? describe : describe.skip

describeDb("manage system: flags, snapshots and housekeeping", () => {
    test("only an admin reaches every endpoint in this ticket", async () => {
        const app = buildApp()
        const plain = await createUser("user", "plain")
        const writer = await createUser("writer", "writer")
        const moderator = await createUser("moderator", "moderator")
        const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "GET", path: "/v1/manage/feature-flags" },
            {
                method: "PATCH",
                path: "/v1/manage/feature-flags/chat_enabled",
                body: { enabled: false },
            },
            { method: "GET", path: "/v1/manage/leaderboards/snapshots?months=2021-01" },
            {
                method: "POST",
                path: "/v1/manage/leaderboards/snapshots/backfill",
                body: { months: ["2021-01"] },
            },
            { method: "DELETE", path: "/v1/manage/leaderboards/snapshots?month=2021-01" },
            { method: "POST", path: "/v1/manage/system/cleanup-orphaned-images" },
            { method: "POST", path: "/v1/manage/system/process-avatar-queue" },
        ]

        for (const endpoint of endpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status).toBe(401)
            expect(anonymous.json.error.code).toBe("unauthenticated")

            for (const userId of [plain, writer, moderator]) {
                const refused = await request(app, endpoint.method, endpoint.path, {
                    user: userId,
                    body: endpoint.body,
                })
                expect(refused.response.status).toBe(403)
                expect(refused.json.error.code).toBe("forbidden")
            }
        }
    })

    test("toggling a flag changes what a client sees on its next meta request", async () => {
        const app = buildApp()
        const admin = await createUser("admin", "flagadmin")
        const key = `test_meta_flag_${randomUUID().slice(0, 8)}`
        createdFlagKeys.push(key)

        const disabled = await request(app, "PATCH", `/v1/manage/feature-flags/${key}`, {
            user: admin,
            body: {
                enabled: false,
                platform: "ios",
                min_version: "2.0.0",
                rollout_pct: 50,
            },
        })
        expect(disabled.response.status).toBe(200)
        expect(disabled.json.key).toBe(key)
        expect(disabled.json.enabled).toBe(false)

        const stored = await withClient(async (client) => {
            const result = await client.query(
                "SELECT enabled, platform, min_version, rollout_pct FROM feature_flags WHERE key = $1",
                [key],
            )
            return result.rows[0]
        })
        expect(stored).toEqual({
            enabled: false,
            platform: "ios",
            min_version: "2.0.0",
            rollout_pct: 50,
        })

        const metaDisabled = await request(app, "GET", "/v1/platform/meta")
        expect(metaDisabled.response.status).toBe(200)
        expect(metaDisabled.json.flags[key]).toBe(false)

        const flagsDisabled = await request(app, "GET", "/v1/platform/flags", {})
        expect(flagsDisabled.response.status).toBe(200)
        expect(flagsDisabled.json.flags[key]).toBe(false)

        const enabled = await request(app, "PATCH", `/v1/manage/feature-flags/${key}`, {
            user: admin,
            body: { enabled: true },
        })
        expect(enabled.response.status).toBe(200)
        expect(enabled.json.enabled).toBe(true)
        // Omitted fields are preserved by a partial update.
        expect(enabled.json.platform).toBe("ios")
        expect(enabled.json.min_version).toBe("2.0.0")
        expect(enabled.json.rollout_pct).toBe(50)

        const metaEnabled = await request(app, "GET", "/v1/platform/meta")
        expect(metaEnabled.json.flags[key]).toBe(true)

        const listed = await request(app, "GET", "/v1/manage/feature-flags", {
            user: admin,
        })
        expect(listed.response.status).toBe(200)
        const rows = listed.json.data as Array<{ key: string; enabled: boolean }>
        expect(rows.find((row) => row.key === key)?.enabled).toBe(true)
    })

    test("snapshot status reports missing months, a backfill fills exactly those and is idempotent", async () => {
        const app = buildApp()
        const admin = await createUser("admin", "snapadmin")
        const visitor = await createUser("user", "snapvisitor")
        const cafe = await createCafe()
        await addVisit(visitor, cafe, "2021-01-15T04:00:00.000Z")

        // 2021-02 is already fully snapshotted (global user and cafe slices).
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO monthly_leaderboard_snapshots
                    (type, year_month, region, user_id, rank, score)
                 VALUES ('user', '2021-02', NULL, $1, 1, 999)`,
                [visitor],
            )
            await client.query(
                `INSERT INTO monthly_leaderboard_snapshots
                    (type, year_month, region, cafe_id, rank, score)
                 VALUES ('cafe', '2021-02', NULL, $1, 1, 999)`,
                [cafe],
            )
        })

        const status = await request(
            app,
            "GET",
            "/v1/manage/leaderboards/snapshots?months=2021-01,2021-02",
            { user: admin },
        )
        expect(status.response.status).toBe(200)
        const months = status.json.data as Array<{
            yearMonth: string
            userCount: number
            cafeCount: number
            hasMissing: boolean
        }>
        const jan = months.find((m) => m.yearMonth === "2021-01")
        const feb = months.find((m) => m.yearMonth === "2021-02")
        expect(jan?.hasMissing).toBe(true)
        expect(jan?.userCount).toBe(0)
        expect(jan?.cafeCount).toBe(0)
        expect(feb?.hasMissing).toBe(false)
        expect(feb?.userCount).toBe(1)
        expect(feb?.cafeCount).toBe(1)
        expect(status.json.missing).toEqual(["2021-01"])

        const backfill = await request(
            app,
            "POST",
            "/v1/manage/leaderboards/snapshots/backfill",
            { user: admin, body: { months: ["2021-01", "2021-02"] } },
        )
        expect(backfill.response.status).toBe(200)
        expect(backfill.json.backfilled).toEqual(["2021-01"])

        const janRowsBefore = await withClient(async (client) => {
            const result = await client.query(
                `SELECT type, region, user_id, cafe_id, score
                   FROM monthly_leaderboard_snapshots
                  WHERE year_month = '2021-01'
                  ORDER BY type, region NULLS FIRST, user_id NULLS FIRST, cafe_id NULLS FIRST`,
            )
            return result.rows as Array<{
                type: string
                region: string | null
                user_id: string | null
                cafe_id: string | null
                score: number
            }>
        })
        expect(
            janRowsBefore.some(
                (row) =>
                    row.type === "user" &&
                    row.region === null &&
                    row.user_id === visitor &&
                    row.score > 0,
            ),
        ).toBe(true)
        expect(
            janRowsBefore.some(
                (row) =>
                    row.type === "cafe" &&
                    row.region === null &&
                    row.cafe_id === cafe &&
                    row.score > 0,
            ),
        ).toBe(true)

        const febRowsBefore = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count, min(score)::int AS score FROM monthly_leaderboard_snapshots WHERE year_month = '2021-02'",
            )
            return result.rows[0]
        })
        expect(febRowsBefore).toEqual({ count: 2, score: 999 })

        const again = await request(
            app,
            "POST",
            "/v1/manage/leaderboards/snapshots/backfill",
            { user: admin, body: { months: ["2021-01"] } },
        )
        expect(again.response.status).toBe(200)
        expect(again.json.backfilled).toEqual([])

        const janCountAfterSecond = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM monthly_leaderboard_snapshots WHERE year_month = '2021-01'",
            )
            return result.rows[0].count as number
        })
        expect(janCountAfterSecond).toBe(janRowsBefore.length)

        const deleted = await request(
            app,
            "DELETE",
            "/v1/manage/leaderboards/snapshots?month=2021-01",
            { user: admin },
        )
        expect(deleted.response.status).toBe(200)
        expect(deleted.json.deletedCount).toBe(janRowsBefore.length)

        const countsAfterDelete = await withClient(async (client) => {
            const result = await client.query(
                "SELECT year_month, count(*)::int AS count FROM monthly_leaderboard_snapshots WHERE year_month = ANY($1::text[]) GROUP BY year_month",
                [TEST_MONTHS],
            )
            return result.rows as Array<{ year_month: string; count: number }>
        })
        expect(countsAfterDelete).toEqual([{ year_month: "2021-02", count: 2 }])

        const deletedByBody = await request(
            app,
            "DELETE",
            "/v1/manage/leaderboards/snapshots",
            { user: admin, body: { month: "2021-02" } },
        )
        expect(deletedByBody.response.status).toBe(200)
        expect(deletedByBody.json.deletedCount).toBe(2)
        const remainingSnapshots = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM monthly_leaderboard_snapshots WHERE year_month = ANY($1::text[])",
                [TEST_MONTHS],
            )
            return result.rows[0].count as number
        })
        expect(remainingSnapshots).toBe(0)
    })

    test("housekeeping deletes only objects no row references", async () => {
        const storage = new MemoryStorage()
        const app = buildApp(storage)
        const admin = await createUser("admin", "cleanadmin")

        const avatarUrl = "https://cdn.test/avatars/keep-avatar.png?v=1"
        const user = await createUser("user", "cleanuser", avatarUrl)
        const cafe = await createCafe({
            thumbnail: "https://cdn.test/cafes/cafe-ref.png",
            gallery: ["https://cdn.test/cafes/gallery-ref.png"],
            badgeStampUrl: "https://cdn.test/badges/stamp.png",
        })
        const review = await createReview({
            cafeId: cafe,
            userId: user,
            images: ["https://cdn.test/reviews/review-ref.png"],
        })
        expect(review).toBeTruthy()

        storage.put("cafes", "cafe-ref.png")
        storage.put("cafes", "gallery-ref.png")
        storage.put("cafes", "orphan-cafe.png")
        storage.put("avatars", "keep-avatar.png")
        storage.put("avatars", "orphan-avatar.png")
        storage.put("reviews", "review-ref.png")
        storage.put("reviews", "orphan-review.png")
        storage.put("badges", "stamp.png")
        storage.put("badges", "orphan-badge.png")
        storage.put("blogs", "orphan-blog.png")

        const cleanupResult = await request(
            app,
            "POST",
            "/v1/manage/system/cleanup-orphaned-images",
            { user: admin },
        )
        expect(cleanupResult.response.status).toBe(200)
        expect(cleanupResult.json.success).toBe(true)
        expect(cleanupResult.json.deleted.cafes).toBe(1)
        expect(cleanupResult.json.deleted.avatars).toBe(1)
        expect(cleanupResult.json.deleted.reviews).toBe(1)
        expect(cleanupResult.json.deleted.badges).toBe(1)
        expect(cleanupResult.json.deleted.blogs).toBe(1)

        expect(storage.has("cafes", "cafe-ref.png")).toBe(true)
        expect(storage.has("cafes", "gallery-ref.png")).toBe(true)
        expect(storage.has("cafes", "orphan-cafe.png")).toBe(false)
        expect(storage.has("avatars", "keep-avatar.png")).toBe(true)
        expect(storage.has("avatars", "orphan-avatar.png")).toBe(false)
        expect(storage.has("reviews", "review-ref.png")).toBe(true)
        expect(storage.has("reviews", "orphan-review.png")).toBe(false)
        expect(storage.has("badges", "stamp.png")).toBe(true)
        expect(storage.has("badges", "orphan-badge.png")).toBe(false)
        expect(storage.has("blogs", "orphan-blog.png")).toBe(false)

        // Avatar deletion queue removes only the queued object and its row.
        storage.put("avatars", "queued-avatar.png")
        const queueId = randomUUID()
        createdQueueIds.push(queueId)
        await withClient(async (client) => {
            await client.query(
                `INSERT INTO avatar_deletion_queue (id, user_id, avatar_url)
                 VALUES ($1, $2, 'https://cdn.test/avatars/queued-avatar.png')`,
                [queueId, user],
            )
        })

        const queued = await request(
            app,
            "POST",
            "/v1/manage/system/process-avatar-queue",
            { user: admin },
        )
        expect(queued.response.status).toBe(200)
        expect(queued.json.success).toBe(true)
        expect(queued.json.processed).toBeGreaterThanOrEqual(1)
        expect(storage.has("avatars", "queued-avatar.png")).toBe(false)
        expect(storage.has("avatars", "keep-avatar.png")).toBe(true)

        const remainingQueue = await withClient(async (client) => {
            const result = await client.query(
                "SELECT count(*)::int AS count FROM avatar_deletion_queue WHERE id = $1",
                [queueId],
            )
            return result.rows[0].count as number
        })
        expect(remainingQueue).toBe(0)
    })
})
