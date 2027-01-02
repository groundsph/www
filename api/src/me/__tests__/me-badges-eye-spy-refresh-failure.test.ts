import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { reachableDatabaseUrl } from "../../__tests__/support"

process.env.BETTER_AUTH_SECRET ??= "test-secret-at-least-32-characters-long"
process.env.BETTER_AUTH_URL ??= "https://localhost:3000"

const liveDatabaseUrl = await reachableDatabaseUrl()
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

let refreshAttempts = 0

mock.module("../../widgets/refresh", () => ({
    refreshUserWidgetSnapshots: async () => {
        refreshAttempts += 1
        throw new Error("journey refresh failed")
    },
    expireUserWidgetSnapshots: async () => {},
    computeHomeWidgetPayload: async () => ({}),
}))

const { createApp } = await import("../../app")

const EYE_SPY = "Eye Spy"
const TRUSTED_ORIGIN = "https://grounds.ph"

const createdUserIds: string[] = []
const createdBadgeIds: string[] = []
let client: Client | null = null

async function dbClient(): Promise<Client> {
    if (!client) {
        client = new Client({ connectionString: liveDatabaseUrl! })
        await client.connect()
    }
    return client
}

async function createUser(): Promise<{ id: string }> {
    const id = randomUUID()
    const username = `t01r_${id.replace(/-/g, "").slice(-13)}`
    const db = await dbClient()
    await db.query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `Ticket 01 ${id.slice(0, 8)}`, `${username}@example.com`, username],
    )
    createdUserIds.push(id)
    return { id }
}

async function ensureEyeSpyBadge(): Promise<{ id: string }> {
    const db = await dbClient()
    const existing = await db.query<{ id: string }>(
        "SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1",
        [EYE_SPY],
    )
    if (existing.rows[0]) return { id: String(existing.rows[0].id) }
    const id = randomUUID()
    await db.query(
        `INSERT INTO badge_definitions
            (id, name, description, image_url, category, rarity)
         VALUES ($1, $2, 'Open the map to see where the cafes are.', 'https://cdn.test/eye-spy.png',
                 'achievement', 'common')`,
        [id, EYE_SPY],
    )
    createdBadgeIds.push(id)
    return { id }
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
    async function request(method: string, routePath: string, userId: string) {
        const token = `t-${userId}`
        tokens.set(token, userId)
        return app.handle(
            new Request(`http://localhost${routePath}`, {
                method,
                headers: {
                    cookie: `better-auth.session_token=${token}`,
                    origin: TRUSTED_ORIGIN,
                },
            }),
        )
    }
    return { request }
}

beforeEach(() => {
    createdUserIds.length = 0
    createdBadgeIds.length = 0
    refreshAttempts = 0
})

afterEach(async () => {
    if (!client || liveDatabaseUrl === null) return
    try {
        if (createdUserIds.length > 0) {
            await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
                createdUserIds,
            ])
        }
        if (createdBadgeIds.length > 0) {
            await client.query("DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])", [
                createdBadgeIds,
            ])
        }
    } finally {
        createdUserIds.length = 0
        createdBadgeIds.length = 0
    }
})

describe("POST /v1/me/badges/eye-spy widget refresh", () => {
    test.skipIf(liveDatabaseUrl === null)(
        "a failed refresh does not undo the award",
        async () => {
            const alice = await createUser()
            const definition = await ensureEyeSpyBadge()
            const logged = spyOn(console, "error").mockImplementation(() => {})
            try {
                const { request } = makeApp()
                const response = await request("POST", "/v1/me/badges/eye-spy", alice.id)
                expect(response.status).toBe(200)
                const body = (await response.json()) as {
                    awarded: boolean
                    awarded_at: string
                }
                expect(body.awarded).toBe(true)
                expect(typeof body.awarded_at).toBe("string")
                expect(refreshAttempts).toBe(1)
                expect(
                    logged.mock.calls.some((call) =>
                        call.some(
                            (part) =>
                                typeof part === "string" &&
                                part.includes("widget snapshot refresh failed"),
                        ),
                    ),
                ).toBe(true)

                const db = await dbClient()
                const rows = await db.query<{ awarded_at: Date }>(
                    `SELECT awarded_at FROM user_badges
                      WHERE user_id = $1 AND badge_id = $2`,
                    [alice.id, definition.id],
                )
                expect(rows.rows).toHaveLength(1)
                expect(rows.rows[0]!.awarded_at.toISOString()).toBe(body.awarded_at)
            } finally {
                logged.mockRestore()
            }
        },
    )
})
