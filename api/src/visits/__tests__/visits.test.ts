import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { localDatabaseUrl } from "../../__tests__/support"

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
    const client = new Client({
        connectionString: url,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query("SELECT 1 FROM presence_sessions LIMIT 0")
        await client.query("SELECT 1 FROM visit_tokens LIMIT 0")
        await client.query("SELECT 1 FROM visit_idempotency_keys LIMIT 0")
        await client.query("SELECT 1 FROM cafe_visits LIMIT 0")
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
const { buildOpenApiDocument } = await import("../../openapi")

const createdUserIds: string[] = []
const createdCafeIds: string[] = []

async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    if (!liveDatabaseUrl) throw new Error("database unavailable")
    const client = new Client({ connectionString: liveDatabaseUrl })
    await client.connect()
    try {
        return await fn(client)
    } finally {
        await client.end().catch(() => {})
    }
}

async function query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
): Promise<T[]> {
    return withClient(async (client) => {
        const result = await client.query<T>(sql, params)
        return result.rows
    })
}

async function cleanup(): Promise<void> {
    if (!liveDatabaseUrl) return
    const userIds = createdUserIds.splice(0)
    const cafeIds = createdCafeIds.splice(0)
    await withClient(async (client) => {
        if (userIds.length > 0) {
            await client.query(
                "DELETE FROM \"user\" WHERE id = ANY($1::uuid[])",
                [userIds],
            )
        }
        if (cafeIds.length > 0) {
            await client.query("DELETE FROM cafes WHERE id = ANY($1::uuid[])", [
                cafeIds,
            ])
        }
    })
}

afterEach(cleanup)

interface TestUser {
    id: string
    username: string
}

async function createUser(label = "visit"): Promise<TestUser> {
    const id = randomUUID()
    const username = `t33_${id.replace(/-/g, "").slice(0, 12)}`
    await query(
        `INSERT INTO "user"
            (id, name, email, username, role, is_private, profile_completed)
         VALUES ($1, $2, $3, $4, 'user', false, true)`,
        [id, `${label} ${id.slice(0, 6)}`, `${username}@example.test`, username],
    )
    createdUserIds.push(id)
    return { id, username }
}

interface TestCafe {
    id: string
    slug: string
}

async function createCafe(options: {
    name?: string
    lat?: number | null
    lng?: number | null
} = {}): Promise<TestCafe> {
    const id = randomUUID()
    const suffix = id.replace(/-/g, "").slice(-10)
    const slug = `t33-cafe-${suffix}`
    const name = options.name ?? `Visit Cafe ${suffix}`
    await query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region,
             lat, lng, price_level, is_published, is_active, is_test)
         VALUES ($1, $2, $3, '1 Test Street', 'Cebu City', 'Cebu', 'Central Visayas',
                 $4, $5, 'budget', true, true, false)`,
        [
            id,
            name,
            slug,
            options.lat === undefined ? 10.3305 : options.lat,
            options.lng === undefined ? 123.9055 : options.lng,
        ],
    )
    createdCafeIds.push(id)
    return { id, slug }
}

function createTestApp(now?: () => Date) {
    return createApp({
        allowedOrigins: ["https://grounds.ph"],
        visits: now ? { now } : undefined,
        resolveSession: async (request) => {
            const userId = request.headers.get("x-test-user")
            if (!userId) return null
            return {
                id: `test-session-${userId}`,
                userId,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
                user: {
                    id: userId,
                    email: `${userId}@example.test`,
                    name: "Test User",
                    image: null,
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
    options: {
        userId?: string
        body?: unknown
        headers?: Record<string, string>
    } = {},
): Promise<Response> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    if (options.userId) headers["x-test-user"] = options.userId
    if (options.body !== undefined) headers["content-type"] = "application/json"
    return app.handle(
        new Request(`http://localhost${path}`, {
            method,
            headers,
            body:
                options.body !== undefined
                    ? JSON.stringify(options.body)
                    : undefined,
        }),
    )
}

async function submitPresence(
    app: App,
    userId: string,
    cafe: TestCafe,
    overrides: Record<string, unknown> = {},
): Promise<Response> {
    return request(app, "POST", "/v1/visits/presence/sessions", {
        userId,
        body: {
            cafe_id: cafe.id,
            verdict: "present",
            evidence: { samples: [], source: "client" },
            ...overrides,
        },
    })
}

async function issueVisitToken(
    app: App,
    userId: string,
    cafe: TestCafe,
): Promise<{ token: string; sessionId: string }> {
    const response = await submitPresence(app, userId, cafe)
    expect(response.status).toBe(201)
    const body = (await response.json()) as {
        session_id: string
        visit_token: string
    }
    expect(typeof body.visit_token).toBe("string")
    return { token: body.visit_token, sessionId: body.session_id }
}

async function countVisits(userId: string, cafeId: string): Promise<number> {
    const rows = await query<{ count: number | string }>(
        `SELECT count(*)::int AS count
           FROM cafe_visits
          WHERE user_id = $1 AND cafe_id = $2`,
        [userId, cafeId],
    )
    return Number(rows[0]?.count ?? 0)
}

describe("visits and presence", () => {
    test("every visits route is protected by the auth guard", async () => {
        const app = createTestApp()
        const cafeId = randomUUID()
        const visitId = randomUUID()
        const cases: Array<[string, string, unknown]> = [
            [
                "POST",
                "/v1/visits/presence/sessions",
                { cafe_id: cafeId, verdict: "present", evidence: { a: 1 } },
            ],
            [
                "POST",
                "/v1/visits/presence/samples",
                {
                    cafe_id: cafeId,
                    samples: [
                        {
                            lat: 10.3305,
                            lng: 123.9055,
                            accuracy: 10,
                            timestamp: Date.now(),
                        },
                    ],
                },
            ],
            ["POST", "/v1/visits", { visit_token: "not-a-token" }],
            [
                "PATCH",
                `/v1/visits/${visitId}`,
                { companions: [] },
            ],
            ["GET", "/v1/visits/today/any-cafe", undefined],
        ]

        for (const [method, path, body] of cases) {
            const response = await request(app, method, path, { body })
            expect(response.status, `${method} ${path}`).toBe(401)
            const payload = (await response.json()) as {
                error: { code: string }
            }
            expect(payload.error.code, `${method} ${path}`).toBe(
                "unauthenticated",
            )
        }
    })

    test("a presence submission stores evidence verbatim and issues a Visit token without recomputing from raw samples", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe()
        const evidence = {
            // Raw samples that a server recomputation would reject, yet the
            // client's verdict is present. The server must store what arrived.
            samples: [
                { lat: 0, lng: 0, accuracy: 500, timestamp: 1 },
                { lat: 1, lng: 1, accuracy: 500, timestamp: 2 },
            ],
            distance_m: 99_999,
            client_verdict: "present",
        }
        const attestation = {
            key_id: "test-key",
            assertion: "base64-app-attest",
            client_data_hash: "abc",
        }

        const response = await submitPresence(app, user.id, cafe, {
            evidence,
            attestation,
        })
        expect(response.status).toBe(201)
        const body = (await response.json()) as {
            session_id: string
            verdict: string
            visit_token: string | null
            token: string | null
            expires_at: string | null
            attestation_stored: boolean
        }
        expect(body.verdict).toBe("present")
        expect(typeof body.visit_token).toBe("string")
        expect(body.token).toBe(body.visit_token)
        expect(body.expires_at).toBeTruthy()
        expect(body.attestation_stored).toBe(true)

        const sessions = await query(
            `SELECT user_id, cafe_id, verdict, evidence, attestation, source
               FROM presence_sessions
              WHERE id = $1`,
            [body.session_id],
        )
        expect(sessions).toHaveLength(1)
        expect(sessions[0]?.user_id).toBe(user.id)
        expect(sessions[0]?.cafe_id).toBe(cafe.id)
        expect(sessions[0]?.verdict).toBe("present")
        expect(sessions[0]?.evidence).toEqual(evidence)
        expect(sessions[0]?.attestation).toEqual(attestation)
        expect(sessions[0]?.source).toBe("client")

        const tokens = await query(
            `SELECT token_hash, expires_at, used_at
               FROM visit_tokens
              WHERE presence_session_id = $1`,
            [body.session_id],
        )
        expect(tokens).toHaveLength(1)
        expect(tokens[0]?.token_hash).not.toBe(body.visit_token)
        expect(tokens[0]?.used_at).toBeNull()
    })

    test("the optional attestation block is stored when present and its absence does not fail the submission", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe()

        const without = await submitPresence(app, user.id, cafe, {
            verdict: "present",
            evidence: { method: "wifi" },
        })
        expect(without.status).toBe(201)
        const withoutBody = (await without.json()) as {
            session_id: string
            attestation_stored: boolean
            visit_token: string | null
        }
        expect(withoutBody.attestation_stored).toBe(false)
        expect(typeof withoutBody.visit_token).toBe("string")
        const withoutRows = await query(
            "SELECT attestation FROM presence_sessions WHERE id = $1",
            [withoutBody.session_id],
        )
        expect(withoutRows[0]?.attestation).toBeNull()

        const attestation = { key_id: "k", assertion: "a", counter: 1 }
        const withBlock = await submitPresence(app, user.id, cafe, {
            verdict: "present",
            evidence: { method: "gps" },
            attestation,
        })
        expect(withBlock.status).toBe(201)
        const withBody = (await withBlock.json()) as {
            session_id: string
            attestation_stored: boolean
        }
        expect(withBody.attestation_stored).toBe(true)
        const withRows = await query(
            "SELECT attestation FROM presence_sessions WHERE id = $1",
            [withBody.session_id],
        )
        expect(withRows[0]?.attestation).toEqual(attestation)

        const notPresent = await submitPresence(app, user.id, cafe, {
            verdict: "not_present",
            evidence: { reason: "far-away" },
        })
        expect(notPresent.status).toBe(201)
        const notPresentBody = (await notPresent.json()) as {
            session_id: string
            verdict: string
            visit_token: string | null
            expires_at: string | null
        }
        expect(notPresentBody.verdict).toBe("not_present")
        expect(notPresentBody.visit_token).toBeNull()
        expect(notPresentBody.expires_at).toBeNull()
        const tokens = await query(
            "SELECT id FROM visit_tokens WHERE presence_session_id = $1",
            [notPresentBody.session_id],
        )
        expect(tokens).toHaveLength(0)
    })

    test("raw-sample fallback evaluates presence and stores the submitted samples", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe({ lat: 10.3305, lng: 123.9055 })
        const now = Date.UTC(2026, 1, 14, 6, 0, 0)
        const samples = [
            { lat: 10.3305, lng: 123.9055, accuracy: 15, timestamp: now - 90_000 },
            { lat: 10.3305, lng: 123.9055, accuracy: 15, timestamp: now },
        ]
        const response = await request(app, "POST", "/v1/visits/presence/samples", {
            userId: user.id,
            body: {
                cafe_id: cafe.id,
                samples,
                attestation: { key_id: "sample-key", assertion: "x" },
            },
        })
        expect(response.status).toBe(201)
        const body = (await response.json()) as {
            session_id: string
            verdict: string
            source: string
            visit_token: string | null
            attestation_stored: boolean
        }
        expect(body.verdict).toBe("present")
        expect(body.source).toBe("server")
        expect(typeof body.visit_token).toBe("string")
        expect(body.attestation_stored).toBe(true)

        const rows = await query(
            "SELECT evidence, attestation, source FROM presence_sessions WHERE id = $1",
            [body.session_id],
        )
        expect(rows[0]?.source).toBe("server")
        expect(rows[0]?.evidence).toEqual({ samples })
        expect(rows[0]?.attestation).toEqual({
            key_id: "sample-key",
            assertion: "x",
        })

        const rejected = await request(app, "POST", "/v1/visits/presence/samples", {
            userId: user.id,
            body: {
                cafe_id: cafe.id,
                samples: [
                    {
                        lat: 10.3305,
                        lng: 123.9055,
                        accuracy: 500,
                        timestamp: now,
                    },
                ],
            },
        })
        expect(rejected.status).toBe(201)
        const rejectedBody = (await rejected.json()) as {
            verdict: string
            visit_token: string | null
        }
        expect(rejectedBody.verdict).toBe("not_present")
        expect(rejectedBody.visit_token).toBeNull()
    })

    test("a Visit cannot be recorded without a Visit token issued by a presence submission", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe()

        const missing = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body: { cafe_id: cafe.id },
        })
        expect(missing.status).toBe(422)
        expect(await countVisits(user.id, cafe.id)).toBe(0)

        const forged = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body: {
                cafe_id: cafe.id,
                visit_token: `vt_${randomUUID()}`,
            },
        })
        expect(forged.status).toBe(403)
        const forgedBody = (await forged.json()) as {
            error: { code: string; details: Record<string, unknown> }
        }
        expect(forgedBody.error.code).toBe("forbidden")
        expect(forgedBody.error.details.reason).toBe("invalid")
        expect(await countVisits(user.id, cafe.id)).toBe(0)

        const { token, sessionId } = await issueVisitToken(app, user.id, cafe)
        const tokens = await query(
            "SELECT id FROM visit_tokens WHERE presence_session_id = $1",
            [sessionId],
        )
        expect(tokens).toHaveLength(1)

        const recorded = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body: { cafe_id: cafe.id, visit_token: token },
        })
        expect(recorded.status).toBe(201)
        const recordedBody = (await recorded.json()) as {
            success: boolean
            visit_id: string
            visit_count: number
            visit: { cafe_id: string; user_id: string }
        }
        expect(recordedBody.success).toBe(true)
        expect(recordedBody.visit_count).toBe(1)
        expect(recordedBody.visit.cafe_id).toBe(cafe.id)
        expect(recordedBody.visit.user_id).toBe(user.id)
        expect(await countVisits(user.id, cafe.id)).toBe(1)
    })

    test("a token is single-use, expires, and is refused for a different cafe or a different person", async () => {
        const app = createTestApp()
        const owner = await createUser("owner")
        const stranger = await createUser("stranger")
        const cafeA = await createCafe({ name: "Cafe A" })
        const cafeB = await createCafe({ name: "Cafe B" })
        const { token, sessionId } = await issueVisitToken(
            app,
            owner.id,
            cafeA,
        )

        const wrongPerson = await request(app, "POST", "/v1/visits", {
            userId: stranger.id,
            body: { cafe_id: cafeA.id, visit_token: token },
        })
        expect(wrongPerson.status).toBe(403)
        expect(
            ((await wrongPerson.json()) as { error: { details: { reason: string } } })
                .error.details.reason,
        ).toBe("user_mismatch")
        expect(await countVisits(owner.id, cafeA.id)).toBe(0)
        expect(await countVisits(stranger.id, cafeA.id)).toBe(0)

        const wrongCafe = await request(app, "POST", "/v1/visits", {
            userId: owner.id,
            body: { cafe_id: cafeB.id, visit_token: token },
        })
        expect(wrongCafe.status).toBe(403)
        expect(
            ((await wrongCafe.json()) as { error: { details: { reason: string } } })
                .error.details.reason,
        ).toBe("cafe_mismatch")
        expect(await countVisits(owner.id, cafeB.id)).toBe(0)

        const unusedRows = await query(
            "SELECT used_at FROM visit_tokens WHERE presence_session_id = $1",
            [sessionId],
        )
        expect(unusedRows[0]?.used_at).toBeNull()

        const accepted = await request(app, "POST", "/v1/visits", {
            userId: owner.id,
            body: { cafe_id: cafeA.id, visit_token: token },
        })
        expect(accepted.status).toBe(201)
        expect(await countVisits(owner.id, cafeA.id)).toBe(1)

        const reused = await request(app, "POST", "/v1/visits", {
            userId: owner.id,
            body: { cafe_id: cafeA.id, visit_token: token },
            headers: { "idempotency-key": randomUUID() },
        })
        expect(reused.status).toBe(403)
        expect(
            ((await reused.json()) as { error: { details: { reason: string } } })
                .error.details.reason,
        ).toBe("used")
        expect(await countVisits(owner.id, cafeA.id)).toBe(1)

        const expiredToken = await issueVisitToken(app, owner.id, cafeB)
        await query(
            `UPDATE visit_tokens
                SET expires_at = now() - interval '1 minute'
              WHERE presence_session_id = $1`,
            [expiredToken.sessionId],
        )
        const expired = await request(app, "POST", "/v1/visits", {
            userId: owner.id,
            body: { cafe_id: cafeB.id, visit_token: expiredToken.token },
        })
        expect(expired.status).toBe(403)
        expect(
            ((await expired.json()) as { error: { details: { reason: string } } })
                .error.details.reason,
        ).toBe("expired")
        expect(await countVisits(owner.id, cafeB.id)).toBe(0)
    })

    test("a retry with the same idempotency key does not record a second Visit on the same day", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe()
        const { token } = await issueVisitToken(app, user.id, cafe)
        const key = randomUUID()
        const body = { cafe_id: cafe.id, visit_token: token }

        const first = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body,
            headers: { "idempotency-key": key },
        })
        expect(first.status).toBe(201)
        const firstBody = (await first.json()) as {
            visit_id: string
            visit_count: number
        }
        expect(firstBody.visit_count).toBe(1)
        expect(await countVisits(user.id, cafe.id)).toBe(1)

        const retry = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body,
            headers: { "idempotency-key": key },
        })
        expect(retry.status).toBe(201)
        const retryBody = (await retry.json()) as {
            visit_id: string
            visit_count: number
        }
        expect(retryBody.visit_id).toBe(firstBody.visit_id)
        expect(retryBody.visit_count).toBe(1)
        expect(await countVisits(user.id, cafe.id)).toBe(1)

        const keys = await query(
            `SELECT count(*)::int AS count
               FROM visit_idempotency_keys
              WHERE user_id = $1 AND idempotency_key = $2`,
            [user.id, key],
        )
        expect(Number(keys[0]?.count)).toBe(1)
    })

    test("two check-ins at one cafe on one day count as one Visit", async () => {
        const app = createTestApp()
        const user = await createUser()
        const cafe = await createCafe()
        const firstToken = await issueVisitToken(app, user.id, cafe)
        const secondToken = await issueVisitToken(app, user.id, cafe)

        const first = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body: { cafe_id: cafe.id, visit_token: firstToken.token },
        })
        expect(first.status).toBe(201)
        const firstBody = (await first.json()) as {
            visit_id: string
            visit_count: number
            already_visited_today: boolean
        }
        expect(firstBody.visit_count).toBe(1)
        expect(firstBody.already_visited_today).toBe(false)

        const second = await request(app, "POST", "/v1/visits", {
            userId: user.id,
            body: { cafe_id: cafe.id, visit_token: secondToken.token },
        })
        expect(second.status).toBe(200)
        const secondBody = (await second.json()) as {
            visit_id: string
            visit_count: number
            already_visited_today: boolean
        }
        expect(secondBody.visit_id).toBe(firstBody.visit_id)
        expect(secondBody.visit_count).toBe(1)
        expect(secondBody.already_visited_today).toBe(true)
        expect(await countVisits(user.id, cafe.id)).toBe(1)

        const today = await request(
            app,
            "GET",
            `/v1/visits/today/${cafe.slug}`,
            { userId: user.id },
        )
        expect(today.status).toBe(200)
        const todayBody = (await today.json()) as {
            visit: { id: string; cafe_id: string } | null
        }
        expect(todayBody.visit?.id).toBe(firstBody.visit_id)
        expect(todayBody.visit?.cafe_id).toBe(cafe.id)
    })

    test("Companions can be added to an existing visit by its author only", async () => {
        const app = createTestApp()
        const author = await createUser("author")
        const companionB = await createUser("companion-b")
        const companionC = await createUser("companion-c")
        const cafe = await createCafe()
        const { token } = await issueVisitToken(app, author.id, cafe)

        const recorded = await request(app, "POST", "/v1/visits", {
            userId: author.id,
            body: { cafe_id: cafe.id, visit_token: token },
        })
        expect(recorded.status).toBe(201)
        const { visit_id: visitId } = (await recorded.json()) as {
            visit_id: string
        }

        const byStranger = await request(app, "PATCH", `/v1/visits/${visitId}`, {
            userId: companionB.id,
            body: { companions: [companionC.id] },
        })
        expect(byStranger.status).toBe(403)
        const unchanged = await query(
            "SELECT companions FROM cafe_visits WHERE id = $1",
            [visitId],
        )
        expect(
            Array.isArray(unchanged[0]?.companions)
                ? (unchanged[0]?.companions as string[])
                : [],
        ).toEqual([])

        const byAuthor = await request(app, "PATCH", `/v1/visits/${visitId}`, {
            userId: author.id,
            body: { companions: [companionB.id, companionC.id] },
        })
        expect(byAuthor.status).toBe(200)
        const updated = (await byAuthor.json()) as {
            success: boolean
            visit: { id: string; companions: string[] }
            companions: string[]
        }
        expect(updated.success).toBe(true)
        expect(updated.visit.id).toBe(visitId)
        expect(new Set(updated.companions)).toEqual(
            new Set([companionB.id, companionC.id]),
        )

        const stored = await query<{ companions: string[] }>(
            "SELECT companions FROM cafe_visits WHERE id = $1",
            [visitId],
        )
        expect(new Set(stored[0]?.companions ?? [])).toEqual(
            new Set([companionB.id, companionC.id]),
        )

        const today = await request(
            app,
            "GET",
            `/v1/visits/today/${cafe.slug}`,
            { userId: author.id },
        )
        const todayBody = (await today.json()) as {
            visit: {
                companions: Array<{
                    id: string
                    username: string
                    display_name: string
                }>
            } | null
        }
        expect(new Set(todayBody.visit?.companions.map((c) => c.id))).toEqual(
            new Set([companionB.id, companionC.id]),
        )
    })

    test("the day boundary is anchored to Philippine time, not the server timezone", async () => {
        let current = new Date("2026-06-30T15:59:00.000Z")
        const app = createTestApp(() => current)
        const user = await createUser()
        const cafe = await createCafe()

        async function checkIn(): Promise<{
            status: number
            visitId: string
            visitCount: number
        }> {
            const { token } = await issueVisitToken(app, user.id, cafe)
            const response = await request(app, "POST", "/v1/visits", {
                userId: user.id,
                body: { cafe_id: cafe.id, visit_token: token },
            })
            const body = (await response.json()) as {
                visit_id: string
                visit_count: number
            }
            return {
                status: response.status,
                visitId: body.visit_id,
                visitCount: body.visit_count,
            }
        }

        // 2026-06-30 15:59Z is 2026-06-30 23:59 Manila.
        const first = await checkIn()
        expect(first.status).toBe(201)
        expect(first.visitCount).toBe(1)

        // 2026-06-30 16:01Z is 2026-07-01 00:01 Manila — a new Philippine day,
        // even though it is still 2026-06-30 in UTC.
        current = new Date("2026-06-30T16:01:00.000Z")
        const second = await checkIn()
        expect(second.status).toBe(201)
        expect(second.visitId).not.toBe(first.visitId)
        expect(second.visitCount).toBe(2)

        // 2026-06-30 23:50Z is still 2026-07-01 07:50 Manila, the same day as
        // the second check-in.
        current = new Date("2026-06-30T23:50:00.000Z")
        const third = await checkIn()
        expect(third.status).toBe(200)
        expect(third.visitId).toBe(second.visitId)
        expect(third.visitCount).toBe(2)
        expect(await countVisits(user.id, cafe.id)).toBe(2)

        const rows = await query<{ visited_at: Date }>(
            `SELECT visited_at
               FROM cafe_visits
              WHERE user_id = $1 AND cafe_id = $2
              ORDER BY visited_at ASC`,
            [user.id, cafe.id],
        )
        expect(rows.map((row) => row.visited_at.toISOString())).toEqual([
            "2026-06-30T15:59:00.000Z",
            "2026-06-30T16:01:00.000Z",
        ])
    })

    test("the visits routes are documented with request and response schemas", () => {
        const document = buildOpenApiDocument(createApp()) as {
            paths: Record<
                string,
                Record<
                    string,
                    {
                        "x-auth-requirement"?: string
                        responses: Record<string, unknown>
                    }
                >
            >
        }
        const expected: Array<[string, string, string]> = [
            ["post", "/v1/visits/presence/sessions", "201"],
            ["post", "/v1/visits/presence/samples", "201"],
            ["post", "/v1/visits", "201"],
            ["patch", "/v1/visits/{id}", "200"],
            ["get", "/v1/visits/today/{slug}", "200"],
        ]
        for (const [method, pathKey, status] of expected) {
            const operation = document.paths[pathKey]?.[method]
            expect(operation, `${method} ${pathKey}`).toBeDefined()
            expect(operation?.["x-auth-requirement"]).toBe("session")
            expect(operation?.responses?.[status]).toBeDefined()
        }
    })
})
