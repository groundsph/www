import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Client } from "pg"
import { createApp } from "../../app"

const TEST_TOKEN = "test-kofi-verification-token"

function loadDatabaseUrl(): string | null {
    if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL
    if (process.env.DATABASE_URL) return process.env.DATABASE_URL
    const envPath = resolve(import.meta.dir, "../../../../.env.local")
    if (!existsSync(envPath)) return null
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
        const match = line.match(/^\s*DATABASE_URL\s*=\s*(.*?)\s*$/)
        if (!match) continue
        const value = match[1].replace(/^["']|["']$/g, "")
        if (value) {
            process.env.DATABASE_URL = value
            return value
        }
    }
    return null
}

const databaseUrl = loadDatabaseUrl()

async function reachable(url: string | null): Promise<boolean> {
    if (!url) return false
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 1000 })
    try {
        await client.connect()
        await client.query("SELECT 1")
        return true
    } catch {
        return false
    } finally {
        await client.end().catch(() => {})
    }
}

const live = await reachable(databaseUrl)

interface Fixture {
    userId: string
    username: string
    email: string
    transactionIds: string[]
    sessionIds: string[]
}

interface BadgeFixture {
    id: string
    created: boolean
}

const fixture: Fixture = {
    userId: "",
    username: "",
    email: "",
    transactionIds: [],
    sessionIds: [],
}

let badge: BadgeFixture = { id: "", created: false }

function payload(overrides: Record<string, unknown> = {}) {
    return {
        verification_token: TEST_TOKEN,
        message_id: `msg-${randomUUID()}`,
        timestamp: new Date().toISOString(),
        type: "Donation",
        is_public: true,
        from_name: "Test Supporter",
        message: "Keep it up",
        amount: "10.00",
        url: "https://ko-fi.com/groundsph",
        email: fixture.email,
        currency: "USD",
        is_subscription_payment: false,
        is_first_subscription_payment: false,
        kofi_transaction_id: `kofi-${randomUUID()}`,
        shop_items: null,
        tier_name: null,
        shipping: null,
        ...overrides,
    }
}

function formRequest(
    data: unknown,
    options: { headers?: Record<string, string> } = {},
): Request {
    return new Request("http://localhost/v1/inbound/webhooks/kofi", {
        method: "POST",
        headers: {
            "content-type": "application/x-www-form-urlencoded",
            ...options.headers,
        },
        body: new URLSearchParams({ data: JSON.stringify(data) }).toString(),
    })
}

function expectErrorEnvelope(
    status: number,
    body: Record<string, unknown>,
    expectedStatus: number,
    expectedCode: string,
) {
    expect(status).toBe(expectedStatus)
    expect(Object.keys(body).sort()).toEqual(["error", "request_id", "server_time"])
    const error = body.error as Record<string, unknown>
    expect(Object.keys(error).sort()).toEqual(["code", "details", "message", "retryable"])
    expect(error.code).toBe(expectedCode)
    expect(typeof error.message).toBe("string")
    expect(typeof error.retryable).toBe("boolean")
    expect(typeof body.request_id).toBe("string")
    expect(Number.isNaN(Date.parse(String(body.server_time)))).toBe(false)
}

describe.skipIf(!live)("POST /v1/inbound/webhooks/kofi", () => {
    let client: Client
    let app: ReturnType<typeof createApp>
    const previousToken = process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN
    const previousDiscord = process.env.DISCORD_WEBHOOK_URL

    beforeAll(async () => {
        client = new Client({ connectionString: databaseUrl! })
        await client.connect()

        const existing = await client.query(
            "SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1",
            ["Grounds Supporter"],
        )
        if (existing.rows[0]) {
            badge = { id: existing.rows[0].id, created: false }
        } else {
            const id = randomUUID()
            await client.query(
                `INSERT INTO badge_definitions
                    (id, name, description, image_url, category, rarity)
                 VALUES ($1, $2, $3, $4, 'monetary', 'common')`,
                [
                    id,
                    "Grounds Supporter",
                    "Supports the platform",
                    "https://cdn.grounds.ph/badges/grounds-supporter.png",
                ],
            )
            badge = { id, created: true }
        }
    })

    beforeEach(async () => {
        process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN = TEST_TOKEN
        delete process.env.DISCORD_WEBHOOK_URL
        app = createApp()

        const id = randomUUID()
        const username = `kofitest_${randomUUID().replace(/-/g, "").slice(0, 12)}`
        const email = `${username}@example.test`
        fixture.userId = id
        fixture.username = username
        fixture.email = email
        fixture.transactionIds = []
        fixture.sessionIds = []

        await client.query(
            `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
             VALUES ($1, $2, $3, true, now(), now())`,
            [id, "Test Supporter", email],
        )
        await client.query(
            "INSERT INTO profiles (id, username, display_name) VALUES ($1, $2, $3)",
            [id, username, "Test Supporter"],
        )
    })

    afterEach(async () => {
        if (fixture.sessionIds.length > 0) {
            await client.query("DELETE FROM session WHERE id = ANY($1::uuid[])", [
                fixture.sessionIds,
            ])
        }
        if (fixture.transactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE kofi_transaction_id = ANY($1::text[])",
                [fixture.transactionIds],
            )
        }
        await client.query("DELETE FROM supporter_subscriptions WHERE user_id = $1", [
            fixture.userId,
        ])
        await client.query("DELETE FROM user_badges WHERE user_id = $1", [fixture.userId])
        await client.query("DELETE FROM profiles WHERE id = $1", [fixture.userId])
        await client.query('DELETE FROM "user" WHERE id = $1', [fixture.userId])
    })

    afterAll(async () => {
        if (badge.created && badge.id) {
            await client.query("DELETE FROM badge_definitions WHERE id = $1", [badge.id])
        }
        await client.end()
        if (previousToken === undefined) delete process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN
        else process.env.KOFI_WEBHOOK_VERIFICATION_TOKEN = previousToken
        if (previousDiscord === undefined) delete process.env.DISCORD_WEBHOOK_URL
        else process.env.DISCORD_WEBHOOK_URL = previousDiscord
    })

    test("a notification with a wrong verification token is refused", async () => {
        const transactionId = `kofi-${randomUUID()}`
        fixture.transactionIds.push(transactionId)
        const response = await app.handle(
            formRequest(payload({ verification_token: "wrong-token", kofi_transaction_id: transactionId })),
        )
        const body = (await response.json()) as Record<string, unknown>
        expectErrorEnvelope(response.status, body, 401, "unauthenticated")

        const subscriptionRows = await client.query(
            "SELECT id FROM supporter_subscriptions WHERE kofi_transaction_id = $1",
            [transactionId],
        )
        expect(subscriptionRows.rowCount).toBe(0)

        const profileRows = await client.query(
            `SELECT is_supporter, support_since, supporter_expires_at
             FROM profiles WHERE id = $1`,
            [fixture.userId],
        )
        expect(profileRows.rows[0].is_supporter).toBe(false)
        expect(profileRows.rows[0].support_since).toBeNull()
        expect(profileRows.rows[0].supporter_expires_at).toBeNull()

        const badgeRows = await client.query(
            "SELECT id FROM user_badges WHERE user_id = $1",
            [fixture.userId],
        )
        expect(badgeRows.rowCount).toBe(0)
    })

    test("a genuine notification records the payment, updates supporter status and awards badges", async () => {
        const transactionId = `kofi-${randomUUID()}`
        fixture.transactionIds.push(transactionId)
        const response = await app.handle(
            formRequest(
                payload({
                    kofi_transaction_id: transactionId,
                    amount: "10.00",
                    currency: "USD",
                }),
            ),
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })

        const subscriptionRows = await client.query(
            `SELECT user_id, email, from_name, amount, currency, message,
                    is_subscription, is_first_subscription, tier_name
             FROM supporter_subscriptions WHERE kofi_transaction_id = $1`,
            [transactionId],
        )
        expect(subscriptionRows.rowCount).toBe(1)
        expect(subscriptionRows.rows[0]).toMatchObject({
            user_id: fixture.userId,
            email: fixture.email,
            from_name: "Test Supporter",
            currency: "USD",
            message: "Keep it up",
            is_subscription: false,
            is_first_subscription: false,
            tier_name: null,
        })
        expect(Number(subscriptionRows.rows[0].amount)).toBeCloseTo(10, 4)

        const profileRows = await client.query(
            `SELECT is_supporter, support_since, supporter_expires_at
             FROM profiles WHERE id = $1`,
            [fixture.userId],
        )
        const profile = profileRows.rows[0]
        expect(profile.is_supporter).toBe(true)
        expect(profile.support_since).not.toBeNull()
        expect(profile.supporter_expires_at).not.toBeNull()
        const days = (new Date(profile.supporter_expires_at).getTime() - Date.now()) / 86_400_000
        expect(days).toBeGreaterThan(29)
        expect(days).toBeLessThan(31)

        const badgeRows = await client.query(
            "SELECT badge_id FROM user_badges WHERE user_id = $1",
            [fixture.userId],
        )
        expect(badgeRows.rowCount).toBe(1)
        expect(badgeRows.rows[0].badge_id).toBe(badge.id)
    })

    test("a replayed notification is refused and does not award a badge twice", async () => {
        const transactionId = `kofi-${randomUUID()}`
        fixture.transactionIds.push(transactionId)
        const data = payload({ kofi_transaction_id: transactionId })

        const first = await app.handle(formRequest(data))
        expect(first.status).toBe(200)
        const firstBody = (await first.json()) as Record<string, unknown>
        expect(firstBody.badgeAwarded).toBe(true)

        const profileAfterFirst = await client.query(
            "SELECT supporter_expires_at FROM profiles WHERE id = $1",
            [fixture.userId],
        )
        const expiryAfterFirst = profileAfterFirst.rows[0].supporter_expires_at

        const replay = await app.handle(formRequest(data))
        const replayBody = (await replay.json()) as Record<string, unknown>
        expectErrorEnvelope(replay.status, replayBody, 409, "duplicate_notification")

        const subscriptions = await client.query(
            "SELECT id FROM supporter_subscriptions WHERE kofi_transaction_id = $1",
            [transactionId],
        )
        expect(subscriptions.rowCount).toBe(1)

        const badges = await client.query(
            "SELECT id FROM user_badges WHERE user_id = $1 AND badge_id = $2",
            [fixture.userId, badge.id],
        )
        expect(badges.rowCount).toBe(1)

        const profileAfterReplay = await client.query(
            "SELECT supporter_expires_at FROM profiles WHERE id = $1",
            [fixture.userId],
        )
        expect(profileAfterReplay.rows[0].supporter_expires_at).toEqual(expiryAfterFirst)
    })

    test("a browser session cannot reach the endpoint without the verification token", async () => {
        const sessionId = randomUUID()
        const sessionToken = randomUUID()
        fixture.sessionIds.push(sessionId)
        await client.query(
            `INSERT INTO session (id, token, expires_at, created_at, updated_at, user_id)
             VALUES ($1, $2, now() + interval '1 day', now(), now(), $3)`,
            [sessionId, sessionToken, fixture.userId],
        )

        const response = await app.handle(
            new Request("http://localhost/v1/inbound/webhooks/kofi", {
                method: "POST",
                headers: {
                    "content-type": "application/x-www-form-urlencoded",
                    cookie: `better-auth.session_token=${sessionToken}`,
                },
                body: new URLSearchParams({
                    data: JSON.stringify(payload({ verification_token: "" })),
                }).toString(),
            }),
        )
        const body = (await response.json()) as Record<string, unknown>
        expectErrorEnvelope(response.status, body, 401, "unauthenticated")

        const getResponse = await app.handle(
            new Request("http://localhost/v1/inbound/webhooks/kofi", {
                method: "GET",
                headers: { cookie: `better-auth.session_token=${sessionToken}` },
            }),
        )
        const getBody = (await getResponse.json()) as Record<string, unknown>
        expectErrorEnvelope(getResponse.status, getBody, 404, "not_found")
    })
})
