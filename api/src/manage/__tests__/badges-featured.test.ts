import {
    afterAll,
    describe,
    expect,
    setDefaultTimeout,
    test,
} from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(30_000)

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

const TRUSTED_ORIGIN = "https://grounds.ph"
const PREFIX = `t57-${randomUUID().slice(0, 8)}`
const FAKE_ID = "00000000-0000-4000-8000-000000000000"

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBadgeIds: string[] = []
const createdScheduleIds: string[] = []

async function withDatabase<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function databaseReady(): Promise<boolean> {
    if (!databaseUrl) return false
    try {
        await withDatabase(async (client) => {
            await client.query("SELECT 1 FROM \"user\" LIMIT 0")
            await client.query("SELECT 1 FROM badge_definitions LIMIT 0")
            await client.query("SELECT 1 FROM user_badges LIMIT 0")
            await client.query("SELECT 1 FROM featured_schedules LIMIT 0")
            await client.query("SELECT 1 FROM system_logs LIMIT 0")
        })
        return true
    } catch {
        return false
    }
}

const hasDatabase = await databaseReady()

interface TestProfile {
    id: string
    username: string | null
    role: "user" | "writer" | "moderator" | "admin"
    isPrivate: boolean
    profileCompleted: boolean
    moderatorRegions: string[]
}

function makeProfile(id: string, role: TestProfile["role"]): TestProfile {
    return {
        id,
        username: `${id}-user`,
        role,
        isPrivate: false,
        profileCompleted: false,
        moderatorRegions: [],
    }
}

function buildAuthOnlyApp() {
    const users = new Map<string, TestProfile>([
        ["plain", makeProfile("plain", "user")],
        ["writer", makeProfile("writer", "writer")],
        ["mod", makeProfile("mod", "moderator")],
        ["admin", makeProfile("admin", "admin")],
    ])
    return createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(/better-auth\.session_token=token-([^;]+)/)
                if (!match) return null
                const userId = match[1]!
                if (!users.has(userId)) return null
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.com`,
                        name: userId,
                        image: null,
                    },
                }
            },
            loadProfile: async (userId: string) => users.get(userId) ?? null,
        },
    })
}

function buildDatabaseApp() {
    return createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(/better-auth\.session_token=token-([^;]+)/)
                if (!match) return null
                const userId = match[1]!
                return {
                    id: `session-${userId}`,
                    userId,
                    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                    user: {
                        id: userId,
                        email: `${userId}@example.com`,
                        name: userId,
                        image: null,
                    },
                }
            },
        },
    })
}

async function send(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { userId?: string; body?: unknown } = {},
): Promise<{ response: Response; body: any }> {
    const headers: Record<string, string> = {}
    if (options.userId) {
        headers.cookie = `better-auth.session_token=token-${options.userId}`
        if (method !== "GET") headers.origin = TRUSTED_ORIGIN
    }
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
    if (text.length > 0) {
        try {
            body = JSON.parse(text)
        } catch {
            body = text
        }
    }
    return { response, body }
}

function errorEnvelope(body: any): {
    code: string
    message: string
    details: Record<string, unknown>
} {
    return body.error
}

interface SeedUser {
    id: string
    role?: "user" | "writer" | "moderator" | "admin"
}

async function seedUser(seed: SeedUser): Promise<string> {
    const suffix = seed.id.slice(0, 8)
    await withDatabase(async (client) => {
        await client.query(
            `INSERT INTO "user" (id, name, email, username, role)
             VALUES ($1, $2, $3, $4, $5)`,
            [
                seed.id,
                `${PREFIX} ${seed.role ?? "user"} ${suffix}`,
                `${PREFIX}-${seed.id}@example.test`,
                `${PREFIX.replace(/-/g, "_")}_${suffix}`,
                seed.role ?? "user",
            ],
        )
    })
    createdUserIds.push(seed.id)
    return seed.id
}

async function seedCafe(options: { name?: string; region?: string } = {}): Promise<string> {
    const id = randomUUID()
    const slug = `${PREFIX}-${id.slice(0, 8)}`
    await withDatabase(async (client) => {
        await client.query(
            `INSERT INTO cafes
                (id, name, slug, address_display, city_municipality, province,
                 region, price_level, thumbnail, is_published, is_test)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'mid', $8, true, false)`,
            [
                id,
                options.name ?? `${PREFIX} Cafe ${id.slice(0, 6)}`,
                slug,
                "1 Test Street",
                "Test City",
                "Test Province",
                options.region ?? "Metro Manila",
                "https://cdn.test/cafe.jpg",
            ],
        )
    })
    createdCafeIds.push(id)
    return id
}

function trackBadge(body: any): string {
    const id = body?.data?.id
    if (typeof id === "string") createdBadgeIds.push(id)
    return id
}

function trackSchedule(body: any): string {
    const id = body?.data?.id
    if (typeof id === "string") createdScheduleIds.push(id)
    return id
}

const endpointChecks: Array<{ method: string; path: string; body?: unknown }> = [
    { method: "GET", path: "/v1/manage/badges" },
    {
        method: "POST",
        path: "/v1/manage/badges",
        body: {
            name: "Auth Probe Badge",
            description: "Probe",
            image_url: "https://cdn.test/badge.png",
            category: "achievement",
            rarity: "common",
        },
    },
    {
        method: "PATCH",
        path: `/v1/manage/badges/${FAKE_ID}`,
        body: { name: "Updated Probe" },
    },
    { method: "DELETE", path: `/v1/manage/badges/${FAKE_ID}` },
    {
        method: "POST",
        path: `/v1/manage/badges/${FAKE_ID}/award`,
        body: { user_id: FAKE_ID },
    },
    {
        method: "POST",
        path: `/v1/manage/badges/${FAKE_ID}/revoke`,
        body: { user_id: FAKE_ID },
    },
    { method: "POST", path: `/v1/manage/badges/${FAKE_ID}/award-all` },
    { method: "GET", path: `/v1/manage/badges/${FAKE_ID}/users` },
    { method: "GET", path: "/v1/manage/badges/search-users?q=ab" },
    { method: "POST", path: "/v1/manage/badges/backfill" },
    { method: "GET", path: "/v1/manage/featured" },
    {
        method: "POST",
        path: "/v1/manage/featured",
        body: {
            cafe_id: FAKE_ID,
            start_date: "2026-02-01",
            end_date: "2026-02-10",
        },
    },
    {
        method: "PATCH",
        path: `/v1/manage/featured/${FAKE_ID}`,
        body: { priority: 2 },
    },
    { method: "DELETE", path: `/v1/manage/featured/${FAKE_ID}` },
    {
        method: "GET",
        path: "/v1/manage/featured/conflicts?start_date=2026-02-01&end_date=2026-02-10",
    },
    { method: "GET", path: "/v1/manage/featured/search-cafes?q=ab" },
]

async function cleanup(): Promise<void> {
    if (!hasDatabase) return
    await withDatabase(async (client) => {
        if (createdUserIds.length > 0) {
            await client.query(
                "DELETE FROM system_logs WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
        }
        if (createdBadgeIds.length > 0) {
            await client.query(
                "DELETE FROM system_logs WHERE entity_id = ANY($1::uuid[])",
                [createdBadgeIds],
            )
            await client.query(
                "DELETE FROM user_badges WHERE badge_id = ANY($1::uuid[])",
                [createdBadgeIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query(
                "DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
        }
        if (createdBadgeIds.length > 0) {
            await client.query(
                "DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])",
                [createdBadgeIds],
            )
        }
        if (createdScheduleIds.length > 0) {
            await client.query(
                "DELETE FROM system_logs WHERE entity_id = ANY($1::uuid[])",
                [createdScheduleIds],
            )
            await client.query(
                "DELETE FROM featured_schedules WHERE id = ANY($1::uuid[])",
                [createdScheduleIds],
            )
        }
        if (createdCafeIds.length > 0) {
            await client.query(
                "DELETE FROM featured_schedules WHERE cafe_id = ANY($1::uuid[])",
                [createdCafeIds],
            )
            await client.query(
                "DELETE FROM cafes WHERE id = ANY($1::uuid[])",
                [createdCafeIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM \"user\" WHERE id = ANY($1::uuid[])", [
                createdUserIds,
            ])
        }
    })
}

afterAll(async () => {
    await cleanup()
})

describe("manage badges and featured authorization boundary", () => {
    test("only an admin reaches every endpoint in this ticket", async () => {
        const app = buildAuthOnlyApp()

        for (const endpoint of endpointChecks) {
            const anonymous = await send(app, endpoint.method, endpoint.path, {
                body: endpoint.body,
            })
            expect(anonymous.response.status).toBe(401)
            expect(errorEnvelope(anonymous.body).code).toBe("unauthenticated")

            for (const userId of ["plain", "writer", "mod"]) {
                const response = await send(app, endpoint.method, endpoint.path, {
                    userId,
                    body: endpoint.body,
                })
                expect(response.response.status).toBe(403)
                expect(errorEnvelope(response.body).code).toBe("forbidden")
            }
        }
    })
})

describe("manage badges and featured schedules against the database", () => {
    test.skipIf(!hasDatabase)(
        "a badge definition can be created, edited and deleted without orphaning an awarded badge",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const memberId = await seedUser({ id: randomUUID(), role: "user" })
            const app = buildDatabaseApp()

            const create = await send(app, "POST", "/v1/manage/badges", {
                userId: adminId,
                body: {
                    name: `${PREFIX} Founder Badge`,
                    description: "Recognises founding contributions",
                    image_url: "https://cdn.test/badges/founder.png",
                    category: "monetary",
                    rarity: "rare",
                    metadata: { icon_name: "heart" },
                },
            })
            expect(create.response.status).toBe(201)
            const badge = create.body.data
            trackBadge(create.body)
            expect(badge).toMatchObject({
                name: `${PREFIX} Founder Badge`,
                description: "Recognises founding contributions",
                image_url: "https://cdn.test/badges/founder.png",
                category: "monetary",
                rarity: "rare",
                metadata: { icon_name: "heart" },
            })
            expect(typeof badge.id).toBe("string")
            expect(typeof badge.created_at).toBe("string")

            const list = await send(app, "GET", "/v1/manage/badges?limit=100", {
                userId: adminId,
            })
            expect(list.response.status).toBe(200)
            expect(list.body.data.some((row: any) => row.id === badge.id)).toBe(true)
            expect(list.body.page.limit).toBe(100)

            const update = await send(app, "PATCH", `/v1/manage/badges/${badge.id}`, {
                userId: adminId,
                body: { name: `${PREFIX} Founder Badge Renamed`, rarity: "legendary" },
            })
            expect(update.response.status).toBe(200)
            expect(update.body.data).toMatchObject({
                id: badge.id,
                name: `${PREFIX} Founder Badge Renamed`,
                rarity: "legendary",
            })

            const evidenceUrl = "https://cdn.test/evidence/founder-1.pdf"
            const award = await send(app, "POST", `/v1/manage/badges/${badge.id}/award`, {
                userId: adminId,
                body: { user_id: memberId, evidence_url: evidenceUrl },
            })
            expect(award.response.status).toBe(200)
            expect(award.body.data).toMatchObject({
                badge_id: badge.id,
                user_id: memberId,
                awarded: true,
                evidence_url: evidenceUrl,
            })

            await withDatabase(async (client) => {
                const awardRow = await client.query(
                    "SELECT evidence_url FROM user_badges WHERE badge_id = $1 AND user_id = $2",
                    [badge.id, memberId],
                )
                expect(awardRow.rows).toEqual([{ evidence_url: evidenceUrl }])

                const logs = await client.query(
                    `SELECT action, entity_type, entity_id
                       FROM system_logs
                      WHERE user_id = $1 AND entity_type = 'badge'`,
                    [adminId],
                )
                expect(logs.rows.some((row) => row.action === "create")).toBe(true)
                expect(logs.rows.some((row) => row.action === "update")).toBe(true)
            })

            const remove = await send(app, "DELETE", `/v1/manage/badges/${badge.id}`, {
                userId: adminId,
            })
            expect(remove.response.status).toBe(200)
            expect(remove.body.data).toEqual({ id: badge.id, deleted: true })

            await withDatabase(async (client) => {
                const badgeRows = await client.query(
                    "SELECT id FROM badge_definitions WHERE id = $1",
                    [badge.id],
                )
                expect(badgeRows.rows.length).toBe(0)
                const orphanRows = await client.query(
                    "SELECT id FROM user_badges WHERE badge_id = $1",
                    [badge.id],
                )
                expect(orphanRows.rows.length).toBe(0)
            })
        },
    )

    test.skipIf(!hasDatabase)(
        "awarding and revoking a badge changes the person's badge set",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const memberId = await seedUser({ id: randomUUID(), role: "user" })
            const app = buildDatabaseApp()

            const create = await send(app, "POST", "/v1/manage/badges", {
                userId: adminId,
                body: {
                    name: `${PREFIX} Award Flow Badge`,
                    description: "Award and revoke flow",
                    image_url: "https://cdn.test/badges/flow.png",
                    category: "social",
                    rarity: "common",
                },
            })
            expect(create.response.status).toBe(201)
            const badgeId = trackBadge(create.body)

            const award = await send(app, "POST", `/v1/manage/badges/${badgeId}/award`, {
                userId: adminId,
                body: { user_id: memberId },
            })
            expect(award.response.status).toBe(200)
            expect(award.body.data.awarded).toBe(true)

            const afterAward = await send(
                app,
                "GET",
                `/v1/manage/badges/${badgeId}/users`,
                { userId: adminId },
            )
            expect(afterAward.response.status).toBe(200)
            expect(afterAward.body.data.map((row: any) => row.user_id)).toContain(memberId)
            expect(
                afterAward.body.data.find((row: any) => row.user_id === memberId),
            ).toMatchObject({
                username: expect.any(String),
                display_name: expect.any(String),
            })

            const revoke = await send(app, "POST", `/v1/manage/badges/${badgeId}/revoke`, {
                userId: adminId,
                body: { user_id: memberId },
            })
            expect(revoke.response.status).toBe(200)
            expect(revoke.body.data.revoked).toBe(true)

            const afterRevoke = await send(
                app,
                "GET",
                `/v1/manage/badges/${badgeId}/users`,
                { userId: adminId },
            )
            expect(afterRevoke.response.status).toBe(200)
            expect(afterRevoke.body.data.map((row: any) => row.user_id)).not.toContain(
                memberId,
            )

            await withDatabase(async (client) => {
                const rows = await client.query(
                    "SELECT id FROM user_badges WHERE badge_id = $1 AND user_id = $2",
                    [badgeId, memberId],
                )
                expect(rows.rows.length).toBe(0)
            })
        },
    )

    test.skipIf(!hasDatabase)(
        "awarding a badge to everyone is idempotent",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const memberId = await seedUser({ id: randomUUID(), role: "user" })
            const app = buildDatabaseApp()

            const create = await send(app, "POST", "/v1/manage/badges", {
                userId: adminId,
                body: {
                    name: `${PREFIX} Everyone Badge`,
                    description: "Awarded to every account",
                    image_url: "https://cdn.test/badges/everyone.png",
                    category: "achievement",
                    rarity: "common",
                },
            })
            expect(create.response.status).toBe(201)
            const badgeId = trackBadge(create.body)

            const first = await send(
                app,
                "POST",
                `/v1/manage/badges/${badgeId}/award-all`,
                { userId: adminId },
            )
            expect(first.response.status).toBe(200)
            expect(first.body.data.awarded_count).toBeGreaterThan(0)

            const second = await send(
                app,
                "POST",
                `/v1/manage/badges/${badgeId}/award-all`,
                { userId: adminId },
            )
            expect(second.response.status).toBe(200)
            expect(second.body.data.awarded_count).toBe(0)

            await withDatabase(async (client) => {
                const memberRows = await client.query(
                    "SELECT id FROM user_badges WHERE badge_id = $1 AND user_id = $2",
                    [badgeId, memberId],
                )
                expect(memberRows.rows.length).toBe(1)

                const duplicateRows = await client.query(
                    `SELECT user_id, count(*)
                       FROM user_badges
                      WHERE badge_id = $1
                      GROUP BY user_id
                     HAVING count(*) > 1`,
                    [badgeId],
                )
                expect(duplicateRows.rows.length).toBe(0)
            })
        },
    )

    test.skipIf(!hasDatabase)(
        "a featured schedule reports a conflict before it is created",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const firstCafeId = await seedCafe({ name: `${PREFIX} Conflict Cafe A` })
            const secondCafeId = await seedCafe({ name: `${PREFIX} Conflict Cafe B` })
            const app = buildDatabaseApp()

            const createFirst = await send(app, "POST", "/v1/manage/featured", {
                userId: adminId,
                body: {
                    cafe_id: firstCafeId,
                    start_date: "2026-03-01",
                    end_date: "2026-03-10",
                    region_context: null,
                },
            })
            expect(createFirst.response.status).toBe(201)
            trackSchedule(createFirst.body)

            const conflict = await send(
                app,
                "GET",
                "/v1/manage/featured/conflicts?start_date=2026-03-05&end_date=2026-03-15",
                { userId: adminId },
            )
            expect(conflict.response.status).toBe(200)
            expect(conflict.body.data).toEqual({
                has_conflict: true,
                conflicting_cafe: `${PREFIX} Conflict Cafe A`,
            })

            const blocked = await send(app, "POST", "/v1/manage/featured", {
                userId: adminId,
                body: {
                    cafe_id: secondCafeId,
                    start_date: "2026-03-05",
                    end_date: "2026-03-15",
                    region_context: null,
                },
            })
            expect(blocked.response.status).toBe(422)
            expect(errorEnvelope(blocked.body).code).toBe("validation_failed")
            expect(errorEnvelope(blocked.body).details.has_conflict).toBe(true)
            expect(errorEnvelope(blocked.body).details.conflicting_cafe).toBe(
                `${PREFIX} Conflict Cafe A`,
            )

            await withDatabase(async (client) => {
                const rows = await client.query(
                    "SELECT id FROM featured_schedules WHERE cafe_id = $1",
                    [secondCafeId],
                )
                expect(rows.rows.length).toBe(0)
            })

            const noConflict = await send(
                app,
                "GET",
                "/v1/manage/featured/conflicts?start_date=2026-03-11&end_date=2026-03-20",
                { userId: adminId },
            )
            expect(noConflict.response.status).toBe(200)
            expect(noConflict.body.data).toEqual({
                has_conflict: false,
                conflicting_cafe: null,
            })

            const nonOverlapping = await send(app, "POST", "/v1/manage/featured", {
                userId: adminId,
                body: {
                    cafe_id: secondCafeId,
                    start_date: "2026-03-11",
                    end_date: "2026-03-20",
                    region_context: null,
                },
            })
            expect(nonOverlapping.response.status).toBe(201)
            trackSchedule(nonOverlapping.body)
        },
    )

    test.skipIf(!hasDatabase)(
        "a featured schedule can be created, edited and deleted",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const cafeId = await seedCafe({ name: `${PREFIX} Featured Cafe` })
            const app = buildDatabaseApp()

            const foundCafes = await send(
                app,
                "GET",
                `/v1/manage/featured/search-cafes?q=${encodeURIComponent(`${PREFIX} Featured`)}`,
                { userId: adminId },
            )
            expect(foundCafes.response.status).toBe(200)
            const cafeRow = foundCafes.body.data.find((row: any) => row.id === cafeId)
            expect(cafeRow).toMatchObject({
                id: cafeId,
                name: `${PREFIX} Featured Cafe`,
                region: "Metro Manila",
            })

            const create = await send(app, "POST", "/v1/manage/featured", {
                userId: adminId,
                body: {
                    cafe_id: cafeId,
                    start_date: "2026-04-01",
                    end_date: "2026-04-15",
                    region_context: "Metro Manila",
                    priority: 3,
                    custom_title: "April Feature",
                },
            })
            expect(create.response.status).toBe(201)
            const scheduleId = trackSchedule(create.body)
            expect(create.body.data).toMatchObject({
                cafe_id: cafeId,
                start_date: "2026-04-01",
                end_date: "2026-04-15",
                slot_type: "hero",
                region_context: "Metro Manila",
                priority: 3,
                is_active: true,
                custom_title: "April Feature",
                cafe: {
                    id: cafeId,
                    name: `${PREFIX} Featured Cafe`,
                    slug: expect.any(String),
                    city_municipality: "Test City",
                    region: "Metro Manila",
                },
            })
            expect(typeof scheduleId).toBe("string")

            const list = await send(app, "GET", "/v1/manage/featured?limit=100", {
                userId: adminId,
            })
            expect(list.response.status).toBe(200)
            expect(list.body.data.some((row: any) => row.id === scheduleId)).toBe(true)
            expect(list.body.page.limit).toBe(100)

            const update = await send(
                app,
                "PATCH",
                `/v1/manage/featured/${scheduleId}`,
                {
                    userId: adminId,
                    body: {
                        end_date: "2026-04-20",
                        priority: 5,
                        custom_title: "April Feature Extended",
                        is_active: false,
                    },
                },
            )
            expect(update.response.status).toBe(200)
            expect(update.body.data).toMatchObject({
                id: scheduleId,
                start_date: "2026-04-01",
                end_date: "2026-04-20",
                priority: 5,
                custom_title: "April Feature Extended",
                is_active: false,
            })

            await withDatabase(async (client) => {
                const logs = await client.query(
                    `SELECT action, entity_type, entity_id
                       FROM system_logs
                      WHERE user_id = $1 AND entity_type = 'featured' AND entity_id = $2`,
                    [adminId, scheduleId],
                )
                expect(logs.rows.map((row) => row.action).sort()).toEqual([
                    "create",
                    "update",
                ])
            })

            const remove = await send(
                app,
                "DELETE",
                `/v1/manage/featured/${scheduleId}`,
                { userId: adminId },
            )
            expect(remove.response.status).toBe(200)
            expect(remove.body.data).toEqual({ id: scheduleId, deleted: true })

            const listAfter = await send(app, "GET", "/v1/manage/featured?limit=100", {
                userId: adminId,
            })
            expect(listAfter.body.data.some((row: any) => row.id === scheduleId)).toBe(false)
        },
    )

    test.skipIf(!hasDatabase)(
        "an admin can reach every endpoint in this ticket",
        async () => {
            const adminId = await seedUser({ id: randomUUID(), role: "admin" })
            const memberId = await seedUser({ id: randomUUID(), role: "user" })
            const cafeId = await seedCafe({ name: `${PREFIX} Reach Cafe` })
            const app = buildDatabaseApp()

            const createBadge = await send(app, "POST", "/v1/manage/badges", {
                userId: adminId,
                body: {
                    name: `${PREFIX} Reach Badge`,
                    description: "Reach check",
                    image_url: "https://cdn.test/badges/reach.png",
                    category: "social",
                    rarity: "common",
                },
            })
            expect(createBadge.response.status).toBe(201)
            const badgeId = trackBadge(createBadge.body)

            const results = [
                await send(app, "GET", "/v1/manage/badges", { userId: adminId }),
                await send(app, "PATCH", `/v1/manage/badges/${badgeId}`, {
                    userId: adminId,
                    body: { description: "Reach check edited" },
                }),
                await send(app, "GET", `/v1/manage/badges/search-users?q=${PREFIX}`, {
                    userId: adminId,
                }),
                await send(app, "POST", `/v1/manage/badges/${badgeId}/award`, {
                    userId: adminId,
                    body: { user_id: memberId },
                }),
                await send(app, "GET", `/v1/manage/badges/${badgeId}/users`, {
                    userId: adminId,
                }),
                await send(app, "POST", `/v1/manage/badges/${badgeId}/revoke`, {
                    userId: adminId,
                    body: { user_id: memberId },
                }),
                await send(app, "POST", `/v1/manage/badges/${badgeId}/award-all`, {
                    userId: adminId,
                }),
                await send(app, "POST", "/v1/manage/badges/backfill", {
                    userId: adminId,
                }),
                await send(app, "GET", "/v1/manage/featured", { userId: adminId }),
                await send(app, "GET", "/v1/manage/featured/conflicts?start_date=2026-05-01&end_date=2026-05-02", {
                    userId: adminId,
                }),
                await send(
                    app,
                    "GET",
                    `/v1/manage/featured/search-cafes?q=${encodeURIComponent(`${PREFIX} Reach`)}`,
                    { userId: adminId },
                ),
            ]

            for (const result of results) {
                expect(result.response.status).toBe(200)
            }

            const createSchedule = await send(app, "POST", "/v1/manage/featured", {
                userId: adminId,
                body: {
                    cafe_id: cafeId,
                    start_date: "2026-05-01",
                    end_date: "2026-05-10",
                    region_context: null,
                },
            })
            expect(createSchedule.response.status).toBe(201)
            const scheduleId = trackSchedule(createSchedule.body)

            const updateSchedule = await send(
                app,
                "PATCH",
                `/v1/manage/featured/${scheduleId}`,
                { userId: adminId, body: { priority: 4 } },
            )
            expect(updateSchedule.response.status).toBe(200)

            const deleteSchedule = await send(
                app,
                "DELETE",
                `/v1/manage/featured/${scheduleId}`,
                { userId: adminId },
            )
            expect(deleteSchedule.response.status).toBe(200)

            const deleteBadge = await send(app, "DELETE", `/v1/manage/badges/${badgeId}`, {
                userId: adminId,
            })
            expect(deleteBadge.response.status).toBe(200)
        },
    )
})
