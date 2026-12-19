import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../../__tests__/support"

setDefaultTimeout(30_000)

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

async function reachable(url: string | null): Promise<string | null> {
    if (!url) return null
    try {
        const database = new URL(url).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 })
    try {
        await client.connect()
        await client.query("SELECT role, moderator_regions FROM \"user\" LIMIT 0")
        await client.query("SELECT 1 FROM cafes LIMIT 0")
        await client.query("SELECT 1 FROM cafe_claims LIMIT 0")
        await client.query("SELECT 1 FROM reviews LIMIT 0")
        await client.query("SELECT 1 FROM notifications LIMIT 0")
        await client.query("SELECT 1 FROM system_logs LIMIT 0")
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

function buildAuthOnlyApp() {
    const users = new Map<string, {
        id: string
        username: string | null
        role: "user" | "writer" | "moderator" | "admin"
        isPrivate: boolean
        profileCompleted: boolean
        moderatorRegions: string[]
    }>([
        ["plain", {
            id: "plain",
            username: "plain",
            role: "user",
            isPrivate: false,
            profileCompleted: false,
            moderatorRegions: [],
        }],
        ["writer", {
            id: "writer",
            username: "writer",
            role: "writer",
            isPrivate: false,
            profileCompleted: false,
            moderatorRegions: [],
        }],
        ["mod", {
            id: "mod",
            username: "mod",
            role: "moderator",
            isPrivate: false,
            profileCompleted: false,
            moderatorRegions: ["Metro Manila"],
        }],
        ["admin", {
            id: "admin",
            username: "admin",
            role: "admin",
            isPrivate: false,
            profileCompleted: false,
            moderatorRegions: [],
        }],
    ])
    return createApp({
        identity: {
            resolveSession: async (request) => {
                const id = request.headers.get("x-test-user")
                if (!id || !users.has(id)) return null
                return {
                    id: `session-${id}`,
                    userId: id,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id,
                        email: `${id}@example.test`,
                        name: id,
                    },
                }
            },
            loadProfile: async (userId: string) => users.get(userId) ?? null,
        },
    })
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const fixturePrefix = `t53-${randomUUID().slice(0, 8)}`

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
    await withClient(async (client) => {
        if (userIds.length > 0 || cafeIds.length > 0) {
            await client.query(
                `DELETE FROM system_logs
                  WHERE user_id = ANY($1::uuid[])
                     OR entity_id = ANY($2::uuid[])`,
                [userIds, cafeIds],
            )
        }
        if (userIds.length > 0) {
            await client.query(
                "DELETE FROM notifications WHERE user_id = ANY($1::uuid[])",
                [userIds],
            )
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM reviews WHERE cafe_id = ANY($1::uuid[])", [
                cafeIds,
            ])
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [cafeIds])
        }
        if (userIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [userIds])
        }
    })
}

afterEach(cleanup)

async function createUser(
    role: "user" | "writer" | "moderator" | "admin" = "user",
    regions: string[] = [],
    label = "cafe",
): Promise<string> {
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

interface CafeFixture {
    id: string
    name: string
    slug: string
    region: string
    province: string
    city: string
}

async function createCafe(options: {
    region?: string
    province?: string
    city?: string
    name?: string
    isPublished?: boolean
    isTest?: boolean
    contributorId?: string
    createdAt?: Date
} = {}): Promise<CafeFixture> {
    const id = randomUUID()
    const slug = `${fixturePrefix}-${id.slice(0, 8)}`
    const region = options.region ?? "Metro Manila"
    const province = options.province ?? `Province ${fixturePrefix}`
    const city = options.city ?? `City ${fixturePrefix}`
    const name = options.name ?? `Cafe ${fixturePrefix} ${id.slice(0, 4)}`
    await withClient(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province, region,
                 price_level, is_published, is_active, is_test, contributor_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10, $11, $12, $12)`,
            [
                id,
                name,
                slug,
                "123 Test Street",
                city,
                province,
                region,
                "budget",
                options.isPublished ?? false,
                options.isTest ?? false,
                options.contributorId ?? null,
                options.createdAt ?? new Date(),
            ],
        )
    })
    createdCafeIds.push(id)
    return { id, name, slug, region, province, city }
}

async function queryOne<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
): Promise<T | null> {
    return withClient(async (client) => {
        const result = await client.query(sql, params)
        return (result.rows[0] as T | undefined) ?? null
    })
}

async function queryAll<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
): Promise<T[]> {
    return withClient(async (client) => {
        const result = await client.query(sql, params)
        return result.rows as T[]
    })
}

const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
    { method: "GET", path: "/v1/manage/cafes/pending" },
    { method: "POST", path: `/v1/manage/cafes/${randomUUID()}/approve` },
    { method: "POST", path: `/v1/manage/cafes/${randomUUID()}/reject`, body: { reason: "no" } },
    { method: "POST", path: `/v1/manage/cafes/${randomUUID()}/unpublish` },
    { method: "DELETE", path: `/v1/manage/cafes/${randomUUID()}` },
    { method: "GET", path: "/v1/manage/cafes" },
    { method: "GET", path: "/v1/manage/cafes/filters" },
    {
        method: "POST",
        path: "/v1/manage/cafes/bulk-chain",
        body: { cafe_ids: [randomUUID()], is_chain: true },
    },
    {
        method: "POST",
        path: `/v1/manage/cafes/${randomUUID()}/test-flag`,
        body: { is_test: true },
    },
    { method: "GET", path: `/v1/manage/cafes/${randomUUID()}/edit-permission` },
]

describe("manage cafes authorization boundary", () => {
    test("a non-staff caller is refused every endpoint in this ticket", async () => {
        const app = buildAuthOnlyApp()
        for (const endpoint of endpoints) {
            const anonymous = await request(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status).toBe(401)
            expect(anonymous.json.error.code).toBe("unauthenticated")

            for (const user of ["plain", "writer"]) {
                const response = await request(app, endpoint.method, endpoint.path, {
                    user,
                    body: endpoint.body,
                })
                expect(response.response.status).toBe(403)
                expect(response.json.error.code).toBe("forbidden")
            }
        }
    })

    test("admin-only endpoints refuse a moderator", async () => {
        const app = buildAuthOnlyApp()
        const adminOnly = endpoints.filter((endpoint) =>
            endpoint.path.includes("/unpublish") ||
            endpoint.method === "DELETE" ||
            endpoint.path.includes("/bulk-chain") ||
            endpoint.path.includes("/test-flag"),
        )
        expect(adminOnly.length).toBe(4)
        for (const endpoint of adminOnly) {
            const response = await request(app, endpoint.method, endpoint.path, {
                user: "mod",
                body: endpoint.body,
            })
            expect(response.response.status).toBe(403)
            expect(response.json.error.code).toBe("forbidden")
        }
    })
})

describe("manage cafes region scoping", () => {
    test("a moderator sees only cafes in their regions and cross-region actions look missing", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const moderator = await createUser("moderator", ["Metro Manila"], "mod")
        const admin = await createUser("admin", [], "admin")

        const manilaPending = await createCafe({
            region: "Metro Manila",
            province: `Province ${fixturePrefix}`,
            isPublished: false,
        })
        const cebuPending = await createCafe({
            region: "Central Visayas",
            province: `Province ${fixturePrefix}`,
            isPublished: false,
        })
        const manilaPublished = await createCafe({
            region: "Metro Manila",
            province: `Province ${fixturePrefix}`,
            isPublished: true,
        })
        const cebuPublished = await createCafe({
            region: "Central Visayas",
            province: `Province ${fixturePrefix}`,
            isPublished: true,
        })

        const pending = await request(app, "GET", "/v1/manage/cafes/pending", {
            user: moderator,
        })
        expect(pending.response.status).toBe(200)
        const pendingIds = (pending.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(pendingIds).toContain(manilaPending.id)
        expect(pendingIds).not.toContain(cebuPending.id)

        const list = await request(app, "GET", "/v1/manage/cafes?limit=100", {
            user: moderator,
        })
        expect(list.response.status).toBe(200)
        const listIds = (list.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(listIds).toContain(manilaPublished.id)
        expect(listIds).toContain(manilaPending.id)
        expect(listIds).not.toContain(cebuPublished.id)
        expect(listIds).not.toContain(cebuPending.id)

        const adminPending = await request(app, "GET", "/v1/manage/cafes/pending", {
            user: admin,
        })
        const adminPendingIds = (adminPending.json.data as Array<{ id: string }>).map(
            (row) => row.id,
        )
        expect(adminPendingIds).toContain(cebuPending.id)

        const missing = await request(
            app,
            "POST",
            `/v1/manage/cafes/${randomUUID()}/approve`,
            { user: moderator },
        )
        expect(missing.response.status).toBe(404)
        const crossRegion = await request(
            app,
            "POST",
            `/v1/manage/cafes/${cebuPending.id}/approve`,
            { user: moderator },
        )
        expect(crossRegion.response.status).toBe(404)
        expect(crossRegion.json.error).toEqual(missing.json.error)

        const unchanged = await queryOne<{ is_published: boolean }>(
            "SELECT is_published FROM cafes WHERE id = $1",
            [cebuPending.id],
        )
        expect(unchanged?.is_published).toBe(false)

        const rejectMissing = await request(
            app,
            "POST",
            `/v1/manage/cafes/${randomUUID()}/reject`,
            { user: moderator, body: { reason: "Duplicate" } },
        )
        const rejectCrossRegion = await request(
            app,
            "POST",
            `/v1/manage/cafes/${cebuPending.id}/reject`,
            { user: moderator, body: { reason: "Duplicate" } },
        )
        expect(rejectCrossRegion.response.status).toBe(404)
        expect(rejectCrossRegion.json.error).toEqual(rejectMissing.json.error)
        expect(
            await queryOne("SELECT id FROM cafes WHERE id = $1", [cebuPending.id]),
        ).not.toBeNull()
    })
})

describe("manage cafes approve and reject", () => {
    test("approving records the decision and notifies the submitter", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const moderator = await createUser("moderator", ["Metro Manila"], "approver")
        const contributor = await createUser("user", [], "contributor")
        const cafe = await createCafe({
            region: "Metro Manila",
            isPublished: false,
            contributorId: contributor,
        })

        const approved = await request(
            app,
            "POST",
            `/v1/manage/cafes/${cafe.id}/approve`,
            { user: moderator },
        )
        expect(approved.response.status).toBe(200)
        expect(approved.json.success).toBe(true)
        expect(approved.json.status).toBe("approved")

        const row = await queryOne<{ is_published: boolean }>(
            "SELECT is_published FROM cafes WHERE id = $1",
            [cafe.id],
        )
        expect(row?.is_published).toBe(true)

        const notification = await queryOne<{ type: string; title: string; message: string }>(
            `SELECT type, title, message FROM notifications
              WHERE user_id = $1 AND data->>'cafe_id' = $2
              ORDER BY created_at DESC LIMIT 1`,
            [contributor, cafe.id],
        )
        expect(notification).not.toBeNull()
        expect(notification?.type).toBe("cafe_approved")
        expect(`${notification?.title} ${notification?.message}`).toContain(cafe.name)

        const audit = await queryOne<{ action: string; entity_type: string; user_id: string }>(
            `SELECT action, entity_type, user_id FROM system_logs
              WHERE entity_id = $1 AND entity_type = 'cafe' AND action = 'approve'
              LIMIT 1`,
            [cafe.id],
        )
        expect(audit).not.toBeNull()
        expect(audit?.user_id).toBe(moderator)
    })

    test("rejecting records the decision and notifies the submitter with the reason", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const moderator = await createUser("moderator", ["Metro Manila"], "rejecter")
        const contributor = await createUser("user", [], "contributor")
        const cafe = await createCafe({
            region: "Metro Manila",
            isPublished: false,
            contributorId: contributor,
        })

        const rejected = await request(
            app,
            "POST",
            `/v1/manage/cafes/${cafe.id}/reject`,
            { user: moderator, body: { reason: "Duplicate listing" } },
        )
        expect(rejected.response.status).toBe(200)
        expect(rejected.json.success).toBe(true)
        expect(rejected.json.status).toBe("rejected")

        expect(await queryOne("SELECT id FROM cafes WHERE id = $1", [cafe.id])).toBeNull()

        const notification = await queryOne<{ type: string; message: string }>(
            `SELECT type, message FROM notifications
              WHERE user_id = $1 AND data->>'cafe_id' = $2
              ORDER BY created_at DESC LIMIT 1`,
            [contributor, cafe.id],
        )
        expect(notification).not.toBeNull()
        expect(notification?.type).toBe("cafe_rejected")
        expect(notification?.message).toContain("Duplicate listing")

        const audit = await queryOne<{ action: string; entity_type: string; user_id: string }>(
            `SELECT action, entity_type, user_id FROM system_logs
              WHERE entity_id = $1 AND entity_type = 'cafe' AND action = 'reject'
              LIMIT 1`,
            [cafe.id],
        )
        expect(audit).not.toBeNull()
        expect(audit?.user_id).toBe(moderator)
    })
})

describe("manage cafes lifecycle admin actions", () => {
    test("unpublish and delete are admin actions that audit themselves", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const admin = await createUser("admin", [], "lifecycle")
        const cafe = await createCafe({ isPublished: true })

        const unpublished = await request(
            app,
            "POST",
            `/v1/manage/cafes/${cafe.id}/unpublish`,
            { user: admin },
        )
        expect(unpublished.response.status).toBe(200)
        expect(unpublished.json.success).toBe(true)
        expect(
            (
                await queryOne<{ is_published: boolean }>(
                    "SELECT is_published FROM cafes WHERE id = $1",
                    [cafe.id],
                )
            )?.is_published,
        ).toBe(false)

        const deleteCafe = await createCafe({ isPublished: true })
        const deleted = await request(app, "DELETE", `/v1/manage/cafes/${deleteCafe.id}`, {
            user: admin,
        })
        expect(deleted.response.status).toBe(200)
        expect(deleted.json.success).toBe(true)
        expect(
            await queryOne("SELECT id FROM cafes WHERE id = $1", [deleteCafe.id]),
        ).toBeNull()

        const auditRows = await queryAll<{ action: string; entity_id: string }>(
            `SELECT action, entity_id FROM system_logs
              WHERE entity_id = ANY($1::uuid[]) AND entity_type = 'cafe'`,
            [[cafe.id, deleteCafe.id]],
        )
        expect(auditRows.some((row) => row.entity_id === cafe.id)).toBe(true)
        expect(
            auditRows.some((row) => row.entity_id === deleteCafe.id && row.action === "delete"),
        ).toBe(true)
    })

    test("bulk-chain marks cafés as a chain and is admin-only", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const admin = await createUser("admin", [], "bulk")
        const first = await createCafe({ isPublished: true })
        const second = await createCafe({ isPublished: true })

        const response = await request(app, "POST", "/v1/manage/cafes/bulk-chain", {
            user: admin,
            body: { cafe_ids: [first.id, second.id], is_chain: true },
        })
        expect(response.response.status).toBe(200)
        expect(response.json.success).toBe(true)
        expect(response.json.count).toBe(2)

        const rows = await queryAll<{ is_chain: boolean }>(
            "SELECT is_chain FROM cafes WHERE id = ANY($1::uuid[])",
            [[first.id, second.id]],
        )
        expect(rows.every((row) => row.is_chain === true)).toBe(true)
    })
})

describe("manage cafes administrative list and filters", () => {
    test("the list pages with a stable cursor and returns filter options", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const admin = await createUser("admin", [], "list")
        const region = `Region ${fixturePrefix}`
        const province = `Province ${fixturePrefix}`
        const city = `City ${fixturePrefix}`

        const created: CafeFixture[] = []
        for (let index = 0; index < 3; index += 1) {
            created.push(
                await createCafe({
                    region,
                    province,
                    city,
                    name: `${fixturePrefix} Cafe ${index}`,
                    isPublished: true,
                    createdAt: new Date(Date.UTC(2026, 0, index + 1)),
                }),
            )
        }

        const firstPage = await request(
            app,
            "GET",
            `/v1/manage/cafes?is_published=true&region=${encodeURIComponent(region)}&sort=name&limit=2`,
            { user: admin },
        )
        expect(firstPage.response.status).toBe(200)
        expect(firstPage.json.data).toHaveLength(2)
        expect(firstPage.json.page.has_more).toBe(true)
        expect(typeof firstPage.json.page.next_cursor).toBe("string")

        const secondPage = await request(
            app,
            "GET",
            `/v1/manage/cafes?is_published=true&region=${encodeURIComponent(region)}&sort=name&limit=2&cursor=${encodeURIComponent(firstPage.json.page.next_cursor)}`,
            { user: admin },
        )
        expect(secondPage.response.status).toBe(200)
        expect(secondPage.json.data).toHaveLength(1)
        expect(secondPage.json.page.has_more).toBe(false)
        expect(secondPage.json.page.next_cursor).toBeNull()

        const ids = [
            ...(firstPage.json.data as Array<{ id: string }>),
            ...(secondPage.json.data as Array<{ id: string }>),
        ].map((row) => row.id)
        expect(new Set(ids).size).toBe(3)

        const wrongSort = await request(
            app,
            "GET",
            `/v1/manage/cafes?sort=city&limit=1&cursor=${encodeURIComponent(firstPage.json.page.next_cursor)}`,
            { user: admin },
        )
        expect(wrongSort.response.status).toBe(422)

        const newestFirst = await request(
            app,
            "GET",
            `/v1/manage/cafes?is_published=true&region=${encodeURIComponent(region)}&limit=2`,
            { user: admin },
        )
        expect(newestFirst.response.status).toBe(200)
        expect(newestFirst.json.data).toHaveLength(2)
        expect(typeof newestFirst.json.page.next_cursor).toBe("string")
        const newestSecond = await request(
            app,
            "GET",
            `/v1/manage/cafes?is_published=true&region=${encodeURIComponent(region)}&limit=2&cursor=${encodeURIComponent(newestFirst.json.page.next_cursor)}`,
            { user: admin },
        )
        expect(newestSecond.response.status).toBe(200)
        expect(newestSecond.json.data).toHaveLength(1)
        const newestIds = [
            ...(newestFirst.json.data as Array<{ id: string }>),
            ...(newestSecond.json.data as Array<{ id: string }>),
        ].map((row) => row.id)
        expect(new Set(newestIds).size).toBe(3)

        const filters = await request(app, "GET", "/v1/manage/cafes/filters", {
            user: admin,
        })
        expect(filters.response.status).toBe(200)
        expect(filters.json.provinces).toContain(province)
        const cityGroup = (filters.json.cities as Array<{ province: string; cities: string[] }>)
            .find((group) => group.province === province)
        expect(cityGroup?.cities).toContain(city)
        expect(filters.json.totalPublished).toBeGreaterThanOrEqual(3)
        expect(filters.json.total_published).toBe(filters.json.totalPublished)
    })
})

describe("manage cafes test cafes", () => {
    test("a Test cafe is invisible to staff through queue and list, and toggled only by the flag endpoint", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const admin = await createUser("admin", [], "testflag")
        const region = `Region ${fixturePrefix}`
        const province = `Province ${fixturePrefix}`
        const city = `City ${fixturePrefix}`

        const visible = await createCafe({
            region,
            province,
            city,
            isPublished: true,
            isTest: false,
        })
        const testProvince = `TestOnly ${fixturePrefix}`
        const testCafe = await createCafe({
            region,
            province: testProvince,
            city,
            isPublished: true,
            isTest: true,
        })
        const pendingTestCafe = await createCafe({
            region,
            province: testProvince,
            city,
            isPublished: false,
            isTest: true,
        })

        const list = await request(
            app,
            "GET",
            `/v1/manage/cafes?region=${encodeURIComponent(region)}&limit=100`,
            { user: admin },
        )
        const listIds = (list.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(listIds).toContain(visible.id)
        expect(listIds).not.toContain(testCafe.id)

        const pending = await request(app, "GET", "/v1/manage/cafes/pending?limit=100", {
            user: admin,
        })
        const pendingIds = (pending.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(pendingIds).not.toContain(pendingTestCafe.id)

        const filters = await request(app, "GET", "/v1/manage/cafes/filters", {
            user: admin,
        })
        expect(filters.json.provinces).toContain(province)
        expect(filters.json.provinces).not.toContain(testProvince)

        const approveTest = await request(
            app,
            "POST",
            `/v1/manage/cafes/${pendingTestCafe.id}/approve`,
            { user: admin },
        )
        expect(approveTest.response.status).toBe(404)
        expect(
            (
                await queryOne<{ is_published: boolean }>(
                    "SELECT is_published FROM cafes WHERE id = $1",
                    [pendingTestCafe.id],
                )
            )?.is_published,
        ).toBe(false)

        const flagOn = await request(
            app,
            "POST",
            `/v1/manage/cafes/${visible.id}/test-flag`,
            { user: admin, body: { is_test: true } },
        )
        expect(flagOn.response.status).toBe(200)
        expect((await queryOne<{ is_test: boolean }>(
            "SELECT is_test FROM cafes WHERE id = $1",
            [visible.id],
        ))?.is_test).toBe(true)

        const afterFlagOn = await request(
            app,
            "GET",
            `/v1/manage/cafes?region=${encodeURIComponent(region)}&limit=100&is_published=true`,
            { user: admin },
        )
        const afterIds = (afterFlagOn.json.data as Array<{ id: string }>).map((row) => row.id)
        expect(afterIds).not.toContain(visible.id)

        const flagOff = await request(
            app,
            "POST",
            `/v1/manage/cafes/${visible.id}/test-flag`,
            { user: admin, body: { is_test: false } },
        )
        expect(flagOff.response.status).toBe(200)
        expect((await queryOne<{ is_test: boolean }>(
            "SELECT is_test FROM cafes WHERE id = $1",
            [visible.id],
        ))?.is_test).toBe(false)
    })

    test("edit-permission reflects role and region scope", async () => {
        if (!liveDatabaseUrl) return
        const app = buildApp()
        const admin = await createUser("admin", [], "editadmin")
        const moderator = await createUser("moderator", ["Metro Manila"], "editmod")
        const remoteModerator = await createUser("moderator", ["Central Visayas"], "editmod2")
        const manilaCafe = await createCafe({ region: "Metro Manila", isPublished: true })
        const cebuCafe = await createCafe({ region: "Central Visayas", isPublished: true })

        const adminPermission = await request(
            app,
            "GET",
            `/v1/manage/cafes/${cebuCafe.id}/edit-permission`,
            { user: admin },
        )
        expect(adminPermission.response.status).toBe(200)
        expect(adminPermission.json.canEdit).toBe(true)
        expect(adminPermission.json.role).toBe("admin")

        const moderatorPermission = await request(
            app,
            "GET",
            `/v1/manage/cafes/${manilaCafe.id}/edit-permission`,
            { user: moderator },
        )
        expect(moderatorPermission.response.status).toBe(200)
        expect(moderatorPermission.json.canEdit).toBe(true)
        expect(moderatorPermission.json.role).toBe("moderator")

        const missing = await request(
            app,
            "GET",
            `/v1/manage/cafes/${randomUUID()}/edit-permission`,
            { user: remoteModerator },
        )
        const crossRegion = await request(
            app,
            "GET",
            `/v1/manage/cafes/${manilaCafe.id}/edit-permission`,
            { user: remoteModerator },
        )
        expect(crossRegion.response.status).toBe(404)
        expect(crossRegion.json.error).toEqual(missing.json.error)
    })
})
