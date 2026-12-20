import { afterAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const TRUSTED_ORIGIN = "https://grounds.ph"

async function safeDatabaseUrl(): Promise<string | null> {
    const candidate = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? localDatabaseUrl()
    if (!candidate) return null
    try {
        const url = new URL(candidate)
        const database = url.pathname.replace(/^\//, "")
        // Never run fixtures against the live production database.
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({ connectionString: candidate, connectionTimeoutMillis: 1500 })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return candidate
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const databaseUrl = await safeDatabaseUrl()
if (databaseUrl) process.env.DATABASE_URL ??= databaseUrl

const { createApp } = await import("../../app")

interface TestProfile {
    id: string
    username: string | null
    role: "user" | "writer" | "moderator" | "admin"
    isPrivate: boolean
    profileCompleted: boolean
    moderatorRegions: string[]
}

function makeProfile(id: string, role: TestProfile["role"] = "user"): TestProfile {
    return {
        id,
        username: `${id}-user`,
        role,
        isPrivate: false,
        profileCompleted: false,
        moderatorRegions: [],
    }
}

function errorEnvelope(body: unknown): {
    code: string
    message: string
    details: Record<string, unknown>
} {
    return (body as { error: { code: string; message: string; details: Record<string, unknown> } })
        .error
}

async function send(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    options: { userId?: string; body?: unknown; origin?: string } = {},
): Promise<{ response: Response; body: unknown }> {
    const headers: Record<string, string> = {}
    if (options.userId) {
        headers.cookie = `better-auth.session_token=token-${options.userId}`
        if (method !== "GET") headers.origin = options.origin ?? TRUSTED_ORIGIN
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
    let body: unknown = null
    if (text.length > 0) {
        try {
            body = JSON.parse(text)
        } catch {
            body = text
        }
    }
    return { response, body }
}

const endpoints: Array<{ method: string; path: string; body?: unknown }> = [
    { method: "GET", path: "/v1/manage/users" },
    { method: "GET", path: "/v1/manage/users/staff" },
    { method: "GET", path: "/v1/manage/users/profiles" },
    { method: "GET", path: "/v1/manage/users/search?q=ab" },
    { method: "PATCH", path: `/v1/manage/users/${randomUUID()}/role`, body: { role: "writer" } },
    { method: "PATCH", path: `/v1/manage/users/${randomUUID()}/regions`, body: { regions: ["Cebu"] } },
    { method: "DELETE", path: `/v1/manage/users/${randomUUID()}`, body: { confirmation: "DELETE" } },
    { method: "POST", path: `/v1/manage/users/${randomUUID()}/activity-stats` },
]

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
                    user: { id: userId, email: `${userId}@example.com`, name: userId, image: null },
                }
            },
            loadProfile: async (userId: string) => users.get(userId) ?? null,
        },
    })
}

describe("manage users authorization boundary", () => {
    test("only an admin reaches every endpoint in this ticket", async () => {
        const app = buildAuthOnlyApp()

        for (const endpoint of endpoints) {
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

    test("a moderator cannot change their own role or their own regions", async () => {
        const app = buildAuthOnlyApp()
        const moderatorId = "mod"

        const roleChange = await send(app, "PATCH", `/v1/manage/users/${moderatorId}/role`, {
            userId: moderatorId,
            body: { role: "admin" },
        })
        expect(roleChange.response.status).toBe(403)
        expect(errorEnvelope(roleChange.body).code).toBe("forbidden")

        const regionChange = await send(app, "PATCH", `/v1/manage/users/${moderatorId}/regions`, {
            userId: moderatorId,
            body: { regions: ["Cebu"] },
        })
        expect(regionChange.response.status).toBe(403)
        expect(errorEnvelope(regionChange.body).code).toBe("forbidden")
    })

    test("a role assignment outside the four allowed values is refused", async () => {
        const app = buildAuthOnlyApp()
        const response = await send(app, "PATCH", `/v1/manage/users/${randomUUID()}/role`, {
            userId: "admin",
            body: { role: "superadmin" },
        })
        expect(response.response.status).toBe(422)
        expect(errorEnvelope(response.body).code).toBe("validation_failed")
        const issues = (errorEnvelope(response.body).details as { issues?: Array<{ path: string }> })
            .issues
        expect(issues?.some((issue) => issue.path === "role")).toBe(true)
    })

    test("an admin cannot change their own role and a deletion without confirmation is refused", async () => {
        const app = buildAuthOnlyApp()
        const selfRole = await send(app, "PATCH", "/v1/manage/users/admin/role", {
            userId: "admin",
            body: { role: "user" },
        })
        expect(selfRole.response.status).toBe(403)
        expect(errorEnvelope(selfRole.body).code).toBe("forbidden")

        const missingConfirmation = await send(app, "DELETE", `/v1/manage/users/${randomUUID()}`, {
            userId: "admin",
            body: {},
        })
        expect(missingConfirmation.response.status).toBe(422)
        expect(errorEnvelope(missingConfirmation.body).code).toBe("validation_failed")

        const wrongConfirmation = await send(app, "DELETE", `/v1/manage/users/${randomUUID()}`, {
            userId: "admin",
            body: { confirmation: "yes" },
        })
        expect(wrongConfirmation.response.status).toBe(422)
        expect(errorEnvelope(wrongConfirmation.body).code).toBe("validation_failed")
    })
})

interface SeedUser {
    id: string
    name: string
    email: string
    username: string
    role?: "user" | "writer" | "moderator" | "admin"
    moderatorRegions?: string[] | null
    createdAt?: Date
    isSupporter?: boolean
    stats?: unknown
    passport?: unknown
}

async function withDatabase<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ connectionString: databaseUrl! })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end()
    }
}

async function insertUser(client: Client, seed: SeedUser): Promise<void> {
    await client.query(
        `INSERT INTO "user"
            (id, name, email, username, role, moderator_regions, created_at, is_supporter, stats, passport)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            seed.id,
            seed.name,
            seed.email,
            seed.username,
            seed.role ?? "user",
            seed.moderatorRegions ?? null,
            seed.createdAt ?? new Date(),
            seed.isSupporter ?? false,
            seed.stats === undefined ? null : JSON.stringify(seed.stats),
            seed.passport === undefined ? null : JSON.stringify(seed.passport),
        ],
    )
}

async function cleanupUsers(client: Client, ids: string[]): Promise<void> {
    if (ids.length === 0) return
    await client.query(
        `DELETE FROM system_logs
          WHERE user_id = ANY($1::uuid[])
             OR (entity_type = 'user' AND entity_id = ANY($1::uuid[]))`,
        [ids],
    )
    await client.query(`DELETE FROM "user" WHERE id = ANY($1::uuid[])`, [ids])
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
                    user: { id: userId, email: null, name: null, image: null },
                }
            },
        },
    })
}

const createdIds: string[] = []

afterAll(async () => {
    if (!databaseUrl || createdIds.length === 0) return
    await withDatabase((client) => cleanupUsers(client, createdIds))
})

describe("manage users against the database", () => {
    test.skipIf(databaseUrl === null)(
        "a role change is written, audited, and clears moderator regions when leaving moderator",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const adminId = randomUUID()
            const targetId = randomUUID()
            createdIds.push(adminId, targetId)

            await withDatabase(async (client) => {
                await insertUser(client, {
                    id: adminId,
                    name: "Admin Audit",
                    email: `admin_${suffix}@example.com`,
                    username: `admin_${suffix}`,
                    role: "admin",
                })
                await insertUser(client, {
                    id: targetId,
                    name: "Target Person",
                    email: `target_${suffix}@example.com`,
                    username: `target_${suffix}`,
                    role: "moderator",
                    moderatorRegions: ["Cebu"],
                })
            })

            const app = buildDatabaseApp()
            const promote = await send(app, "PATCH", `/v1/manage/users/${targetId}/role`, {
                userId: adminId,
                body: { role: "writer" },
            })
            expect(promote.response.status).toBe(200)

            await withDatabase(async (client) => {
                const userResult = await client.query(
                    "SELECT role, moderator_regions FROM \"user\" WHERE id = $1",
                    [targetId],
                )
                expect(userResult.rows[0]).toEqual({ role: "writer", moderator_regions: null })

                const logResult = await client.query(
                    `SELECT user_id, action, entity_type, entity_id, before_value, after_value, metadata
                       FROM system_logs
                      WHERE entity_id = $1 AND entity_type = 'user' AND action = 'role_change'`,
                    [targetId],
                )
                expect(logResult.rows.length).toBe(1)
                const log = logResult.rows[0] as {
                    user_id: string
                    action: string
                    entity_type: string
                    entity_id: string
                    before_value: { role?: string }
                    after_value: { role?: string }
                    metadata: { previousRole?: string; newRole?: string }
                }
                expect(log.user_id).toBe(adminId)
                expect(log.before_value.role).toBe("moderator")
                expect(log.after_value.role).toBe("writer")
                expect(log.metadata.previousRole).toBe("moderator")
                expect(log.metadata.newRole).toBe("writer")
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "assigning regions changes what a moderator can reach on the next request",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const adminId = randomUUID()
            const moderatorId = randomUUID()
            createdIds.push(adminId, moderatorId)

            await withDatabase(async (client) => {
                await insertUser(client, {
                    id: adminId,
                    name: "Admin Regions",
                    email: `admin_${suffix}@example.com`,
                    username: `admin_${suffix}`,
                    role: "admin",
                })
                await insertUser(client, {
                    id: moderatorId,
                    name: "Moderator Regions",
                    email: `mod_${suffix}@example.com`,
                    username: `mod_${suffix}`,
                    role: "moderator",
                    moderatorRegions: ["Metro Manila"],
                })
            })

            const app = buildDatabaseApp()

            // A moderator cannot change their own role or regions; the DB stays put.
            const selfRole = await send(
                app,
                "PATCH",
                `/v1/manage/users/${moderatorId}/role`,
                { userId: moderatorId, body: { role: "admin" } },
            )
            expect(selfRole.response.status).toBe(403)
            const selfRegions = await send(
                app,
                "PATCH",
                `/v1/manage/users/${moderatorId}/regions`,
                { userId: moderatorId, body: { regions: ["Cebu"] } },
            )
            expect(selfRegions.response.status).toBe(403)
            await withDatabase(async (client) => {
                const unchanged = await client.query(
                    "SELECT role, moderator_regions FROM \"user\" WHERE id = $1",
                    [moderatorId],
                )
                expect(unchanged.rows[0]).toEqual({
                    role: "moderator",
                    moderator_regions: ["Metro Manila"],
                })
            })

            app.get(
                "/v1/__test/region/:region",
                ({ params }) => ({ region: params.region }),
                {
                    auth: {
                        staff: true,
                        region: ({ params }) => params.region,
                    },
                },
            )

            const before = await send(app, "GET", "/v1/__test/region/Cebu", {
                userId: moderatorId,
            })
            expect(before.response.status).toBe(404)

            const assign = await send(
                app,
                "PATCH",
                `/v1/manage/users/${moderatorId}/regions`,
                {
                    userId: adminId,
                    body: { regions: ["Cebu", " Cebu ", ""] },
                },
            )
            expect(assign.response.status).toBe(200)

            const cebu = await send(app, "GET", "/v1/__test/region/Cebu", {
                userId: moderatorId,
            })
            expect(cebu.response.status).toBe(200)

            const manila = await send(app, "GET", "/v1/__test/region/Metro%20Manila", {
                userId: moderatorId,
            })
            expect(manila.response.status).toBe(404)

            await withDatabase(async (client) => {
                const result = await client.query(
                    "SELECT moderator_regions FROM \"user\" WHERE id = $1",
                    [moderatorId],
                )
                expect(result.rows[0]?.moderator_regions).toEqual(["Cebu"])

                const logResult = await client.query(
                    `SELECT action, entity_id, before_value, after_value
                       FROM system_logs
                      WHERE entity_id = $1 AND entity_type = 'user'`,
                    [moderatorId],
                )
                expect(logResult.rows.length).toBe(1)
                expect(logResult.rows[0]?.action).toBe("role_change")
                expect(logResult.rows[0]?.before_value).toEqual({
                    moderator_regions: ["Metro Manila"],
                })
                expect(logResult.rows[0]?.after_value).toEqual({
                    moderator_regions: ["Cebu"],
                })
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "deleting an account requires a confirmation and writes an audit entry",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const adminId = randomUUID()
            const targetId = randomUUID()
            createdIds.push(adminId, targetId)

            await withDatabase(async (client) => {
                await insertUser(client, {
                    id: adminId,
                    name: "Admin Delete",
                    email: `admin_${suffix}@example.com`,
                    username: `admin_${suffix}`,
                    role: "admin",
                })
                await insertUser(client, {
                    id: targetId,
                    name: "Delete Target",
                    email: `delete_${suffix}@example.com`,
                    username: `delete_${suffix}`,
                    role: "user",
                })
            })

            const app = buildDatabaseApp()
            const unconfirmed = await send(app, "DELETE", `/v1/manage/users/${targetId}`, {
                userId: adminId,
                body: {},
            })
            expect(unconfirmed.response.status).toBe(422)

            await withDatabase(async (client) => {
                const exists = await client.query("SELECT 1 FROM \"user\" WHERE id = $1", [targetId])
                expect(exists.rows.length).toBe(1)
                const logs = await client.query(
                    `SELECT 1 FROM system_logs WHERE entity_id = $1 AND action = 'delete'`,
                    [targetId],
                )
                expect(logs.rows.length).toBe(0)
            })

            const confirmed = await send(app, "DELETE", `/v1/manage/users/${targetId}`, {
                userId: adminId,
                body: { confirmation: "DELETE" },
            })
            expect(confirmed.response.status).toBe(200)

            await withDatabase(async (client) => {
                const exists = await client.query("SELECT 1 FROM \"user\" WHERE id = $1", [targetId])
                expect(exists.rows.length).toBe(0)

                const logs = await client.query(
                    `SELECT user_id, action, entity_type, entity_id, before_value, metadata
                       FROM system_logs
                      WHERE entity_id = $1 AND entity_type = 'user' AND action = 'delete'`,
                    [targetId],
                )
                expect(logs.rows.length).toBe(1)
                const log = logs.rows[0] as {
                    user_id: string
                    action: string
                    entity_type: string
                    entity_id: string
                    before_value: { username?: string; role?: string }
                    metadata: { reason?: string; confirmation?: string; retention_policy?: string }
                }
                expect(log.user_id).toBe(adminId)
                expect(log.before_value.username).toBe(`delete_${suffix}`)
                expect(log.before_value.role).toBe("user")
                expect(log.metadata.reason).toBe("User deleted by admin")
                expect(log.metadata.confirmation).toBe("DELETE")
                expect(typeof log.metadata.retention_policy).toBe("string")
            })
        },
    )

    test.skipIf(databaseUrl === null)(
        "the people list and the staff list page with a stable cursor",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const adminId = randomUUID()
            const peoplePrefix = `people_${suffix}`
            const staffPrefix = `staff_${suffix}`
            const peopleIds: string[] = []
            const staffIds: string[] = []
            createdIds.push(adminId)

            const base = new Date("2026-01-01T00:00:00.000Z")
            const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000)

            await withDatabase(async (client) => {
                await insertUser(client, {
                    id: adminId,
                    name: "Admin Lists",
                    email: `admin_${suffix}@example.com`,
                    username: `admin_${suffix}`,
                    role: "admin",
                })
                for (let index = 1; index <= 5; index += 1) {
                    const id = randomUUID()
                    peopleIds.push(id)
                    createdIds.push(id)
                    await insertUser(client, {
                        id,
                        name: `${peoplePrefix} Person ${index}`,
                        email: `${peoplePrefix}_${index}@example.com`,
                        username: `${peoplePrefix}_${index}`,
                        role: "user",
                        createdAt: at(index),
                    })
                }
                const staffRoles: Array<"admin" | "moderator" | "writer"> = [
                    "moderator",
                    "admin",
                    "writer",
                    "moderator",
                ]
                for (let index = 1; index <= staffRoles.length; index += 1) {
                    const id = randomUUID()
                    staffIds.push(id)
                    createdIds.push(id)
                    await insertUser(client, {
                        id,
                        name: `${staffPrefix} Staff ${index}`,
                        email: `${staffPrefix}_${index}@example.com`,
                        username: `${staffPrefix}_${index}`,
                        role: staffRoles[index - 1],
                        createdAt: at(index),
                        moderatorRegions: staffRoles[index - 1] === "moderator" ? ["Cebu"] : null,
                    })
                }
            })

            const app = buildDatabaseApp()

            const firstPeople = await send(
                app,
                "GET",
                `/v1/manage/users?search=${peoplePrefix}&sort=newest&limit=2`,
                { userId: adminId },
            )
            expect(firstPeople.response.status).toBe(200)
            const firstPeopleBody = firstPeople.body as {
                data: Array<{ id: string }>
                page: { next_cursor: string | null; has_more: boolean; limit: number }
            }
            expect(firstPeopleBody.data.map((row) => row.id)).toEqual([
                peopleIds[4],
                peopleIds[3],
            ])
            expect(firstPeopleBody.page.has_more).toBe(true)
            const peopleCursor = firstPeopleBody.page.next_cursor
            expect(typeof peopleCursor).toBe("string")

            // Insert a person whose sort key sits between page 1's last row and the rest.
            const insertedId = randomUUID()
            createdIds.push(insertedId)
            await withDatabase(async (client) => {
                await insertUser(client, {
                    id: insertedId,
                    name: `${peoplePrefix} Inserted`,
                    email: `${peoplePrefix}_inserted@example.com`,
                    username: `${peoplePrefix}_inserted`,
                    role: "user",
                    createdAt: at(3.5),
                })
            })

            const seenPeople: string[] = firstPeopleBody.data.map((row) => row.id)
            let cursor: string | null = peopleCursor
            let guard = 0
            while (cursor !== null && guard < 10) {
                guard += 1
                const next = await send(
                    app,
                    "GET",
                    `/v1/manage/users?search=${peoplePrefix}&sort=newest&limit=2&cursor=${cursor}`,
                    { userId: adminId },
                )
                expect(next.response.status).toBe(200)
                const body = next.body as {
                    data: Array<{ id: string }>
                    page: { next_cursor: string | null; has_more: boolean }
                }
                seenPeople.push(...body.data.map((row) => row.id))
                cursor = body.page.has_more ? body.page.next_cursor : null
            }
            expect(seenPeople).toEqual([
                peopleIds[4],
                peopleIds[3],
                insertedId,
                peopleIds[2],
                peopleIds[1],
                peopleIds[0],
            ])
            expect(new Set(seenPeople).size).toBe(seenPeople.length)

            const firstStaff = await send(
                app,
                "GET",
                `/v1/manage/users/staff?search=${staffPrefix}&sort=newest&limit=2`,
                { userId: adminId },
            )
            expect(firstStaff.response.status).toBe(200)
            const firstStaffBody = firstStaff.body as {
                data: Array<{ id: string; role: string }>
                page: { next_cursor: string | null; has_more: boolean }
            }
            expect(firstStaffBody.data.map((row) => row.id)).toEqual([staffIds[3], staffIds[2]])
            expect(firstStaffBody.data.every((row) => row.role !== "user")).toBe(true)

            const seenStaff: string[] = firstStaffBody.data.map((row) => row.id)
            cursor = firstStaffBody.page.next_cursor
            guard = 0
            while (cursor !== null && guard < 10) {
                guard += 1
                const next = await send(
                    app,
                    "GET",
                    `/v1/manage/users/staff?search=${staffPrefix}&sort=newest&limit=2&cursor=${cursor}`,
                    { userId: adminId },
                )
                expect(next.response.status).toBe(200)
                const body = next.body as {
                    data: Array<{ id: string }>
                    page: { next_cursor: string | null; has_more: boolean }
                }
                seenStaff.push(...body.data.map((row) => row.id))
                cursor = body.page.has_more ? body.page.next_cursor : null
            }
            expect(seenStaff).toEqual([...staffIds].reverse())
            expect(new Set(seenStaff).size).toBe(seenStaff.length)
        },
    )

    test.skipIf(databaseUrl === null)(
        "an admin can reach every endpoint in this ticket",
        async () => {
            const suffix = randomUUID().slice(0, 8)
            const adminId = randomUUID()
            const memberId = randomUUID()
            const moderatorId = randomUUID()
            const deleteId = randomUUID()
            createdIds.push(adminId, memberId, moderatorId, deleteId)

            await withDatabase(async (client) => {
                for (const seed of [
                    {
                        id: adminId,
                        name: `Admin Reach ${suffix}`,
                        email: `reach_admin_${suffix}@example.com`,
                        username: `reach_admin_${suffix}`,
                        role: "admin" as const,
                    },
                    {
                        id: memberId,
                        name: `Member Reach ${suffix}`,
                        email: `reach_member_${suffix}@example.com`,
                        username: `reach_member_${suffix}`,
                        role: "user" as const,
                    },
                    {
                        id: moderatorId,
                        name: `Moderator Reach ${suffix}`,
                        email: `reach_mod_${suffix}@example.com`,
                        username: `reach_mod_${suffix}`,
                        role: "moderator" as const,
                        moderatorRegions: ["Cebu"],
                    },
                    {
                        id: deleteId,
                        name: `Delete Reach ${suffix}`,
                        email: `reach_delete_${suffix}@example.com`,
                        username: `reach_delete_${suffix}`,
                        role: "user" as const,
                    },
                ]) {
                    await insertUser(client, seed)
                }
            })

            const app = buildDatabaseApp()
            const prefix = "reach_"
            const results = [
                await send(app, "GET", `/v1/manage/users?search=${prefix}`, { userId: adminId }),
                await send(app, "GET", `/v1/manage/users/staff?search=${prefix}`, {
                    userId: adminId,
                }),
                await send(app, "GET", `/v1/manage/users/profiles?search=${prefix}`, {
                    userId: adminId,
                }),
                await send(app, "GET", `/v1/manage/users/search?q=reach_member_${suffix}`, {
                    userId: adminId,
                }),
                await send(app, "PATCH", `/v1/manage/users/${memberId}/role`, {
                    userId: adminId,
                    body: { role: "writer" },
                }),
                await send(app, "PATCH", `/v1/manage/users/${moderatorId}/regions`, {
                    userId: adminId,
                    body: { regions: ["Cebu", "Metro Manila"] },
                }),
                await send(app, "POST", `/v1/manage/users/${memberId}/activity-stats`, {
                    userId: adminId,
                }),
                await send(app, "DELETE", `/v1/manage/users/${deleteId}`, {
                    userId: adminId,
                    body: { confirmation: "DELETE" },
                }),
            ]

            for (const result of results) {
                expect(result.response.status).toBe(200)
            }

            const searchBody = results[3]!.body as { data: Array<{ id: string }> }
            expect(searchBody.data.some((row) => row.id === memberId)).toBe(true)

            const activityBody = results[6]!.body as {
                data: { id: string; stats: { scout_rank: string; activity_points: number } }
            }
            expect(activityBody.data.id).toBe(memberId)
            expect(activityBody.data.stats.scout_rank).toBe("novice")
            expect(activityBody.data.stats.activity_points).toBe(0)
        },
    )
})
