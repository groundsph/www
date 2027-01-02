import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const liveDatabaseUrl = await reachableDatabaseUrl()
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { createApp } = await import("../../app")
const { awardBadgeByName } = await import("../badge-awards")

const EYE_SPY = "Eye Spy"
const TRUSTED_ORIGIN = "https://grounds.ph"

type ErrorEnvelope = {
    error: { code: string; message: string; details: Record<string, unknown> }
    request_id: string
    server_time: string
}

interface TestUser {
    id: string
    username: string
}

const createdUserIds: string[] = []
const createdCafeIds: string[] = []
const createdBadgeIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(): Promise<TestUser> {
    const id = randomUUID()
    const username = `t01_${id.replace(/-/g, "").slice(-14)}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `Ticket 01 ${id.slice(0, 8)}`, `${username}@example.com`, username],
    )
    createdUserIds.push(id)
    return { id, username }
}

async function createCafe(contributorId: string): Promise<{ id: string }> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-12)
    const db = await dbClient()
    await db.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             price_level, is_test, is_published, is_active, contributor_id)
         VALUES ($1, $2, $3, '1 Test Street', 'Manila', 'Metro Manila', 'NCR',
                 'budget', false, true, true, $4)`,
        [id, `Cafe ${suffix}`, `t01-cafe-${suffix}`, contributorId],
    )
    createdCafeIds.push(id)
    return { id }
}

async function createBadgeDefinition(name: string): Promise<{ id: string; name: string }> {
    const db = await dbClient()
    const existing = await db.query<{ id: string; name: string }>(
        "SELECT id, name FROM badge_definitions WHERE name = $1 LIMIT 1",
        [name],
    )
    if (existing.rows[0]) {
        return { id: String(existing.rows[0].id), name }
    }
    const id = randomUUID()
    await db.query(
        `INSERT INTO badge_definitions
            (id, name, description, image_url, category, rarity)
         VALUES ($1, $2, 'Open the map to see where the cafes are.', 'https://cdn.test/eye-spy.png',
                 'achievement', 'common')`,
        [id, name],
    )
    createdBadgeIds.push(id)
    return { id, name }
}

async function parkDefinition(name: string): Promise<{ id: string; name: string } | null> {
    const db = await dbClient()
    const existing = await db.query<{ id: string; name: string }>(
        "SELECT id, name FROM badge_definitions WHERE name = $1 LIMIT 1",
        [name],
    )
    const row = existing.rows[0]
    if (!row) return null
    await db.query("UPDATE badge_definitions SET name = $2 WHERE id = $1", [
        row.id,
        `Parked ${randomUUID()}`,
    ])
    return { id: String(row.id), name }
}

async function restoreDefinition(parked: { id: string; name: string }): Promise<void> {
    const db = await dbClient()
    await db.query("UPDATE badge_definitions SET name = $2 WHERE id = $1", [
        parked.id,
        parked.name,
    ])
}

function makeApp() {
    const tokens = new Map<string, string>()
    const app = createApp({
        allowedOrigins: [TRUSTED_ORIGIN],
        identity: {
            resolveSession: async (request: Request) => {
                const cookie = request.headers.get("cookie") ?? ""
                const match = cookie.match(
                    /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/,
                )
                if (!match) return null
                const userId = tokens.get(match[1]!)
                if (!userId) return null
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

    async function request(method: string, routePath: string, user?: TestUser) {
        const headers: Record<string, string> = {}
        if (user) {
            const token = `t-${user.id}`
            tokens.set(token, user.id)
            headers.cookie = `better-auth.session_token=${token}`
            headers.origin = TRUSTED_ORIGIN
        }
        return app.handle(
            new Request(`http://localhost${routePath}`, { method, headers }),
        )
    }

    return { request }
}

beforeEach(() => {
    createdUserIds.length = 0
    createdCafeIds.length = 0
    createdBadgeIds.length = 0
})

afterEach(async () => {
    if (!client || liveDatabaseUrl === null) return
    try {
        if (createdUserIds.length > 0) {
            await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
                createdUserIds,
            ])
        }
        if (createdCafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                createdCafeIds,
            ])
        }
        if (createdBadgeIds.length > 0) {
            await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [
                createdBadgeIds,
            ])
        }
    } finally {
        createdUserIds.length = 0
        createdCafeIds.length = 0
        createdBadgeIds.length = 0
    }
})

describe("POST /v1/me/badges/eye-spy", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a signed-in person without Eye Spy gets it from one request; a second request changes nothing and keeps the first awarded_at",
        async () => {
            const alice = await createUser()
            const definition = await createBadgeDefinition(EYE_SPY)
            const { request } = makeApp()

            const first = await request("POST", "/v1/me/badges/eye-spy", alice)
            expect(first.status).toBe(200)
            const firstBody = (await first.json()) as {
                awarded: boolean
                awarded_at: string
                badge: { id: string; name: string; description: string; image_url: string }
            }
            expect(firstBody.awarded).toBe(true)
            expect(firstBody.badge.id).toBe(definition.id)
            expect(firstBody.badge.name).toBe(EYE_SPY)
            expect(firstBody.badge.image_url).toBe("https://cdn.test/eye-spy.png")
            expect(typeof firstBody.awarded_at).toBe("string")

            const db = await dbClient()
            const stored = await db.query<{ awarded_at: Date }>(
                `SELECT awarded_at FROM user_badges
                  WHERE user_id = $1 AND badge_id = $2`,
                [alice.id, definition.id],
            )
            expect(stored.rows).toHaveLength(1)
            expect(stored.rows[0]!.awarded_at.toISOString()).toBe(firstBody.awarded_at)

            await Bun.sleep(10)
            const second = await request("POST", "/v1/me/badges/eye-spy", alice)
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as {
                awarded: boolean
                awarded_at: string
            }
            expect(secondBody.awarded).toBe(false)
            expect(secondBody.awarded_at).toBe(firstBody.awarded_at)

            const rows = await db.query<{ count: number }>(
                `SELECT count(*)::int AS count FROM user_badges
                  WHERE user_id = $1 AND badge_id = $2`,
                [alice.id, definition.id],
            )
            expect(rows.rows[0]?.count).toBe(1)
            const kept = await db.query<{ awarded_at: Date }>(
                `SELECT awarded_at FROM user_badges
                  WHERE user_id = $1 AND badge_id = $2`,
                [alice.id, definition.id],
            )
            expect(kept.rows[0]!.awarded_at.toISOString()).toBe(firstBody.awarded_at)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "a request with no session is refused and writes nothing",
        async () => {
            const alice = await createUser()
            await createBadgeDefinition(EYE_SPY)
            const { request } = makeApp()

            const anonymous = await request("POST", "/v1/me/badges/eye-spy")
            expect(anonymous.status).toBe(401)
            expect(((await anonymous.json()) as ErrorEnvelope).error.code).toBe(
                "unauthenticated",
            )

            const db = await dbClient()
            const rows = await db.query<{ count: number }>(
                `SELECT count(*)::int AS count FROM user_badges WHERE user_id = $1`,
                [alice.id],
            )
            expect(rows.rows[0]?.count).toBe(0)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "when the Eye Spy definition does not exist, the request reports an error, gives nothing and is logged",
        async () => {
            const alice = await createUser()
            const parked = await parkDefinition(EYE_SPY)
            const logged = spyOn(console, "error").mockImplementation(() => {})
            try {
                const { request } = makeApp()
                const response = await request("POST", "/v1/me/badges/eye-spy", alice)
                expect(response.status).toBe(500)
                const body = (await response.json()) as ErrorEnvelope
                expect(body.error.code).toBe("internal_error")
                expect(body.error.message).toContain(EYE_SPY)
                expect(logged).toHaveBeenCalled()

                const db = await dbClient()
                const rows = await db.query<{ count: number }>(
                    `SELECT count(*)::int AS count FROM user_badges WHERE user_id = $1`,
                    [alice.id],
                )
                expect(rows.rows[0]?.count).toBe(0)
            } finally {
                logged.mockRestore()
                if (parked) await restoreDefinition(parked)
            }
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the award refreshes the person's Cafe Journey widget data",
        async () => {
            const alice = await createUser()
            await createBadgeDefinition(EYE_SPY)
            const { request } = makeApp()

            const awarded = await request("POST", "/v1/me/badges/eye-spy", alice)
            expect(awarded.status).toBe(200)
            expect(((await awarded.json()) as { awarded: boolean }).awarded).toBe(true)

            const db = await dbClient()
            const snapshots = await db.query<{
                payload: {
                    badges: number
                    badge_list: Array<{ name: string }>
                    valid_until?: string
                }
                valid_until: Date
            }>(
                `SELECT payload, valid_until FROM widget_snapshots
                  WHERE user_id = $1 AND kind = 'journey'`,
                [alice.id],
            )
            expect(snapshots.rows).toHaveLength(1)
            const snapshot = snapshots.rows[0]!
            expect(snapshot.valid_until.getTime()).toBeGreaterThan(Date.now() - 5_000)
            expect(snapshot.payload.badges).toBe(1)
            expect(snapshot.payload.badge_list.map((badge) => badge.name)).toContain(
                EYE_SPY,
            )

            const journey = await request("GET", "/v1/widgets/journey", alice)
            expect(journey.status).toBe(200)
            const journeyBody = (await journey.json()) as {
                badges: number
                badge_list: Array<{ name: string }>
            }
            expect(journeyBody.badges).toBe(1)
            expect(journeyBody.badge_list.map((badge) => badge.name)).toContain(EYE_SPY)
        },
    )

    test.skipIf(liveDatabaseUrl === null)(
        "the award by badge name is one shared API function that the existing badge sweep also uses",
        async () => {
            expect(typeof awardBadgeByName).toBe("function")

            const recordsSource = readFileSync(
                path.resolve(import.meta.dir, "../records.ts"),
                "utf8",
            )
            const sweepStart = recordsSource.indexOf("async function runBadgeSweep")
            expect(sweepStart).toBeGreaterThan(-1)
            const sweepEnd = recordsSource.indexOf("async function listBadges", sweepStart)
            expect(sweepEnd).toBeGreaterThan(sweepStart)
            const sweepBody = recordsSource.slice(sweepStart, sweepEnd)
            expect(sweepBody).toContain("awardBadgeByName(")
            expect(sweepBody).not.toContain(".insert(userBadges)")

            const routeStart = recordsSource.indexOf('apiPath("/me/badges/eye-spy")')
            expect(routeStart).toBeGreaterThan(-1)
            const routeBody = recordsSource.slice(routeStart)
            expect(routeBody).toContain("awardBadgeByName(")

            const alice = await createUser()
            for (let index = 0; index < 5; index += 1) {
                await createCafe(alice.id)
            }
            await createBadgeDefinition("Scout")
            const { request } = makeApp()

            const badges = await request("GET", "/v1/me/badges", alice)
            expect(badges.status).toBe(200)
            const badgesBody = (await badges.json()) as { awarded_badges: string[] }
            expect(badgesBody.awarded_badges).toContain("Scout")

            const again = await awardBadgeByName(alice.id, "Scout")
            expect(again.ok).toBe(true)
            if (again.ok) {
                expect(again.awarded).toBe(false)
                expect(again.badge.name).toBe("Scout")
                expect(again.awardedAt).not.toBeNull()
            }
        },
    )
})
