import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHmac, randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../../app"
import { reachableDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(30_000)

const TEST_SECRET = "test-bmc-signing-secret"
const EVENT_CREATED = 1_798_761_600 // 2027-01-01T00:00:00.000Z
const EVENT_CREATED_ISO = "2027-01-01T00:00:00.000Z"
const EVENT_EXPIRY_ISO = "2027-01-31T00:00:00.000Z" // + 30 days
const DAY_SECONDS = 86_400

const discoveredDatabaseUrl = await reachableDatabaseUrl()
if (discoveredDatabaseUrl && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = discoveredDatabaseUrl
}
const live = discoveredDatabaseUrl !== null
const databaseUrl = discoveredDatabaseUrl ?? process.env.DATABASE_URL ?? ""

function sign(rawBody: string, secret = TEST_SECRET): string {
    return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")
}

interface UserFixture {
    userId: string
    username: string
    email: string
}

let fixture: UserFixture
let createdUserIds: string[] = []
let trackedTransactionIds: string[] = []
let trackedEventIds: string[] = []

function nextEventId(): number {
    const id = Math.floor(Math.random() * 800_000_000_000) + 100_000_000_000
    trackedEventIds.push(String(id))
    return id
}

function nextTransactionId(): string {
    const id = `bmc_tx_${randomUUID()}`
    trackedTransactionIds.push(id)
    return id
}

function makeEmail(prefix = "bmc"): string {
    return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}@example.test`
}

async function createUser(client: Client): Promise<UserFixture> {
    const id = randomUUID()
    const username = `bmc_${randomUUID().replace(/-/g, "").slice(0, 12)}`
    const email = makeEmail(username)
    await client.query(
        `INSERT INTO "user" (id, name, email, email_verified, username, created_at, updated_at)
         VALUES ($1, $2, $3, true, $4, now(), now())`,
        [id, "Test Supporter", email, username],
    )
    createdUserIds.push(id)
    return { userId: id, username, email }
}

interface DonationEnvelopeOptions {
    eventId?: number
    type?: string
    liveMode?: boolean
    created?: number
    attempt?: number
    transactionId?: string
    amount?: number
    currency?: string
    email?: string
    name?: string
    note?: string | null
    noteHidden?: string
    dataOverrides?: Record<string, unknown>
}

function donationEnvelope(options: DonationEnvelopeOptions = {}) {
    const created = options.created ?? EVENT_CREATED
    return {
        event_id: options.eventId ?? nextEventId(),
        type: options.type ?? "donation.created",
        live_mode: options.liveMode ?? true,
        created,
        attempt: options.attempt ?? 1,
        data: {
            id: Math.floor(Math.random() * 1_000_000),
            object: "payment",
            transaction_id: options.transactionId ?? nextTransactionId(),
            status: "succeeded",
            refunded: "false",
            amount: options.amount ?? 12,
            coffee_count: 3,
            coffee_price: 4,
            currency: options.currency ?? "USD",
            total_amount_charged: options.amount ?? 12,
            application_fee: 0.6,
            supporter_name: options.name ?? "Test Supporter",
            supporter_name_type: "default",
            supporter_id: 42,
            supporter_email: options.email ?? fixture.email,
            support_note: options.note === undefined ? "Keep it up" : options.note,
            note_hidden: options.noteHidden ?? "false",
            support_type: "Supporter",
            message: "Test Supporter bought 3 coffees",
            created_at: created,
            refunded_at: null,
            ...options.dataOverrides,
        },
    }
}

function ignoredEnvelope(type: string) {
    return {
        event_id: nextEventId(),
        type,
        live_mode: true,
        created: EVENT_CREATED,
        attempt: 1,
        data: { id: 1234, status: "succeeded" },
    }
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

describe.skipIf(!live)("POST /v1/inbound/webhooks/buymeacoffee", () => {
    let client: Client
    let app: ReturnType<typeof createApp>
    let badge: { id: string; created: boolean }
    const previousSecret = process.env.BMC_WEBHOOK_SIGNING_SECRET
    const previousDiscord = process.env.DISCORD_WEBHOOK_URL

    beforeAll(async () => {
        client = new Client({ connectionString: databaseUrl })
        await client.connect()
        const existing = await client.query(
            "SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1",
            ["GroundsPH Supporter"],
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
                    "GroundsPH Supporter",
                    "Supports the platform",
                    "https://cdn.grounds.ph/badges/groundsph-supporter.png",
                ],
            )
            badge = { id, created: true }
        }
    })

    beforeEach(async () => {
        process.env.BMC_WEBHOOK_SIGNING_SECRET = TEST_SECRET
        delete process.env.DISCORD_WEBHOOK_URL
        app = createApp()
        createdUserIds = []
        trackedTransactionIds = []
        trackedEventIds = []
        fixture = await createUser(client)
    })

    afterEach(async () => {
        if (trackedEventIds.length > 0) {
            await client.query(
                "DELETE FROM webhook_events WHERE event_id = ANY($1::text[])",
                [trackedEventIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE user_id = ANY($1::uuid[])",
                [createdUserIds],
            )
        }
        if (trackedTransactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                [trackedTransactionIds],
            )
        }
        if (createdUserIds.length > 0) {
            await client.query("DELETE FROM user_badges WHERE user_id = ANY($1::uuid[])", [
                createdUserIds,
            ])
            await client.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
                createdUserIds,
            ])
        }
    })

    afterAll(async () => {
        if (badge.created && badge.id) {
            await client.query("DELETE FROM badge_definitions WHERE id = $1", [badge.id])
        }
        await client.end()
        if (previousSecret === undefined) delete process.env.BMC_WEBHOOK_SIGNING_SECRET
        else process.env.BMC_WEBHOOK_SIGNING_SECRET = previousSecret
        if (previousDiscord === undefined) delete process.env.DISCORD_WEBHOOK_URL
        else process.env.DISCORD_WEBHOOK_URL = previousDiscord
    })

    async function postRaw(
        rawBody: string,
        options: { signature?: string | null; secret?: string } = {},
    ): Promise<Response> {
        const headers: Record<string, string> = { "content-type": "application/json" }
        if (options.signature !== null) {
            headers["x-signature-sha256"] =
                options.signature ?? sign(rawBody, options.secret ?? TEST_SECRET)
        }
        return app.handle(
            new Request("http://localhost/v1/inbound/webhooks/buymeacoffee", {
                method: "POST",
                headers,
                body: rawBody,
            }),
        )
    }

    async function postEnvelope(envelope: unknown): Promise<Response> {
        return postRaw(JSON.stringify(envelope))
    }

    async function userRow(userId: string) {
        const result = await client.query(
            `SELECT is_supporter, support_since, supporter_expires_at
               FROM "user" WHERE id = $1`,
            [userId],
        )
        return result.rows[0]
    }

    async function badgeCount(userId: string): Promise<number> {
        const result = await client.query(
            "SELECT id FROM user_badges WHERE user_id = $1 AND badge_id = $2",
            [userId, badge.id],
        )
        return result.rowCount ?? 0
    }

    async function paymentRows(transactionId: string) {
        const result = await client.query(
            `SELECT user_id, provider, external_transaction_id, email, amount,
                    currency, is_subscription, is_lifetime, created_at,
                    supporter_expires_at, revoked_at, kofi_transaction_id
               FROM supporter_subscriptions
              WHERE external_transaction_id = $1`,
            [transactionId],
        )
        return result.rows
    }

    test("refuses missing and wrong signatures with 401 and leaves no mutation", async () => {
        const transactionId = nextTransactionId()
        const envelope = donationEnvelope({ transactionId })
        const raw = JSON.stringify(envelope)

        for (const options of [
            { signature: null },
            { signature: "deadbeef" },
            { signature: sign(raw, "wrong-secret") },
        ]) {
            const response = await postRaw(raw, options)
            const body = (await response.json()) as Record<string, unknown>
            expectErrorEnvelope(response.status, body, 401, "unauthenticated")
        }

        const events = await client.query(
            "SELECT event_id FROM webhook_events WHERE event_id = $1",
            [String(envelope.event_id)],
        )
        expect(events.rowCount).toBe(0)
        expect(await paymentRows(transactionId)).toEqual([])
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("refuses invalid JSON, malformed envelopes and invalid donation data with 400", async () => {
        const invalidJson = await postRaw("{not-json")
        expectErrorEnvelope(
            invalidJson.status,
            (await invalidJson.json()) as Record<string, unknown>,
            400,
            "malformed_request",
        )

        const missingEventId = donationEnvelope() as Record<string, unknown>
        delete missingEventId.event_id
        const missingType = donationEnvelope() as Record<string, unknown>
        delete missingType.type
        const missingCreated = donationEnvelope() as Record<string, unknown>
        delete missingCreated.created
        const missingAttempt = donationEnvelope() as Record<string, unknown>
        delete missingAttempt.attempt

        const malformedEnvelopes: Array<Record<string, unknown>> = [
            missingEventId,
            missingType,
            missingCreated,
            missingAttempt,
            { ...donationEnvelope(), event_id: "123" },
            { ...donationEnvelope(), live_mode: "true" },
            { ...donationEnvelope(), attempt: "1" },
            { ...donationEnvelope(), created: "2027-01-01" },
            { ...donationEnvelope(), data: [] },
            { ...donationEnvelope(), data: null },
            donationEnvelope({ dataOverrides: { transaction_id: 42 } }),
            donationEnvelope({ dataOverrides: { amount: "12" } }),
            donationEnvelope({ dataOverrides: { currency: "" } }),
            donationEnvelope({ dataOverrides: { supporter_email: null } }),
        ]

        for (const envelope of malformedEnvelopes) {
            const response = await postEnvelope(envelope)
            const body = (await response.json()) as Record<string, unknown>
            expectErrorEnvelope(response.status, body, 400, "malformed_request")
        }

        if (trackedEventIds.length > 0) {
            const events = await client.query(
                "SELECT event_id FROM webhook_events WHERE event_id = ANY($1::text[])",
                [trackedEventIds],
            )
            expect(events.rowCount).toBe(0)
        }
        if (trackedTransactionIds.length > 0) {
            const payments = await client.query(
                "SELECT id FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                [trackedTransactionIds],
            )
            expect(payments.rowCount).toBe(0)
        }
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("acknowledges live_mode false test events with 200 and no mutation", async () => {
        const transactionId = nextTransactionId()
        const envelope = donationEnvelope({
            transactionId,
            liveMode: false,
        })
        const response = await postEnvelope(envelope)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            recorded: false,
            userFound: false,
            supporterUpdated: false,
            badgeAwarded: false,
        })

        const events = await client.query(
            "SELECT event_id FROM webhook_events WHERE event_id = $1",
            [String(envelope.event_id)],
        )
        expect(events.rowCount).toBe(0)
        expect(await paymentRows(transactionId)).toEqual([])
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("replays the same event_id with recorded false and no second payment or badge", async () => {
        const transactionId = nextTransactionId()
        const envelope = donationEnvelope({ transactionId })
        const raw = JSON.stringify(envelope)

        const first = await postRaw(raw)
        expect(first.status).toBe(200)
        expect(await first.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })
        const expiryAfterFirst = (await userRow(fixture.userId)).supporter_expires_at

        const replay = await postRaw(raw)
        expect(replay.status).toBe(200)
        expect(await replay.json()).toEqual({
            success: true,
            recorded: false,
            userFound: false,
            supporterUpdated: false,
            badgeAwarded: false,
        })

        expect((await paymentRows(transactionId)).length).toBe(1)
        expect(await badgeCount(fixture.userId)).toBe(1)
        expect((await userRow(fixture.userId)).supporter_expires_at).toEqual(
            expiryAfterFirst,
        )
        const events = await client.query(
            "SELECT event_id FROM webhook_events WHERE event_id = $1",
            [String(envelope.event_id)],
        )
        expect(events.rowCount).toBe(1)
    })

    test("records a linked one-time donation, recomputes supporter status and awards the badge", async () => {
        const transactionId = nextTransactionId()
        const envelope = donationEnvelope({
            transactionId,
            email: `  ${fixture.email.toUpperCase()}  `,
            amount: 12,
            currency: "USD",
        })
        const response = await postEnvelope(envelope)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })

        const payments = await paymentRows(transactionId)
        expect(payments.length).toBe(1)
        const payment = payments[0]
        expect(payment.user_id).toBe(fixture.userId)
        expect(payment.provider).toBe("buymeacoffee")
        expect(payment.external_transaction_id).toBe(transactionId)
        expect(Number(payment.amount)).toBe(12)
        expect(payment.currency).toBe("USD")
        expect(payment.is_subscription).toBe(false)
        expect(payment.is_lifetime).toBe(false)
        expect(payment.revoked_at).toBeNull()
        expect(payment.kofi_transaction_id).toBeNull()
        expect(new Date(payment.created_at).toISOString()).toBe(EVENT_CREATED_ISO)
        expect(new Date(payment.supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )

        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(EVENT_CREATED_ISO)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("stores an unclaimed donation when no account matches the email", async () => {
        const transactionId = nextTransactionId()
        const email = makeEmail("unclaimed")
        const envelope = donationEnvelope({
            transactionId,
            email,
            amount: 8,
            currency: "USD",
        })
        const response = await postEnvelope(envelope)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            recorded: true,
            userFound: false,
            supporterUpdated: false,
            badgeAwarded: false,
        })

        const payments = await paymentRows(transactionId)
        expect(payments.length).toBe(1)
        expect(payments[0].user_id).toBeNull()
        expect(payments[0].provider).toBe("buymeacoffee")
        expect(Number(payments[0].amount)).toBe(8)
        expect(payments[0].currency).toBe("USD")
        expect(new Date(payments[0].created_at).toISOString()).toBe(EVENT_CREATED_ISO)
        expect(new Date(payments[0].supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )

        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("support_since comes from the earliest non-revoked payment", async () => {
        const earlierId = nextTransactionId()
        await client.query(
            `INSERT INTO supporter_subscriptions
                (user_id, provider, external_transaction_id, email, from_name, amount,
                 currency, is_subscription, is_lifetime, supporter_expires_at, created_at)
             VALUES ($1, 'buymeacoffee', $2, $3, 'Earlier', 5, 'USD', false, false, $4, $5)`,
            [
                fixture.userId,
                earlierId,
                fixture.email,
                new Date((EVENT_CREATED - 60 * DAY_SECONDS) * 1000),
                new Date((EVENT_CREATED - 61 * DAY_SECONDS) * 1000),
            ],
        )

        const envelope = donationEnvelope({ amount: 10, currency: "USD" })
        const response = await postEnvelope(envelope)
        expect(response.status).toBe(200)
        expect((await response.json()) as Record<string, unknown>).toMatchObject({
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })

        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(
            new Date((EVENT_CREATED - 61 * DAY_SECONDS) * 1000).toISOString(),
        )
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )
    })

    test("lifetime threshold is 45 USD-equivalent and does not expire", async () => {
        const transactionId = nextTransactionId()
        const envelope = donationEnvelope({
            transactionId,
            amount: 45,
            currency: "USD",
        })
        const response = await postEnvelope(envelope)
        expect(response.status).toBe(200)
        expect((await response.json()) as Record<string, unknown>).toMatchObject({
            success: true,
            recorded: true,
            userFound: true,
        })

        const payments = await paymentRows(transactionId)
        expect(payments[0].is_lifetime).toBe(true)
        expect(payments[0].supporter_expires_at).toBeNull()
        expect(Number(payments[0].amount)).toBe(45)
        expect(payments[0].currency).toBe("USD")

        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(account.supporter_expires_at).toBeNull()
        expect(new Date(account.support_since).toISOString()).toBe(EVENT_CREATED_ISO)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("converts non-USD amounts for the lifetime threshold and never qualifies unknown currencies", async () => {
        // PHP 3000 * 0.018 = 54 USD-equivalent → lifetime.
        const lifetimeId = nextTransactionId()
        const lifetime = await postEnvelope(
            donationEnvelope({
                transactionId: lifetimeId,
                email: makeEmail("php_lifetime"),
                amount: 3000,
                currency: "PHP",
            }),
        )
        expect(lifetime.status).toBe(200)
        const lifetimeRows = await paymentRows(lifetimeId)
        expect(lifetimeRows[0].is_lifetime).toBe(true)
        expect(lifetimeRows[0].supporter_expires_at).toBeNull()
        expect(Number(lifetimeRows[0].amount)).toBe(3000)
        expect(lifetimeRows[0].currency).toBe("PHP")

        // PHP 1000 * 0.018 = 18 USD-equivalent → 30-day contribution.
        const belowId = nextTransactionId()
        await postEnvelope(
            donationEnvelope({
                transactionId: belowId,
                email: makeEmail("php_below"),
                amount: 1000,
                currency: "PHP",
            }),
        )
        const belowRows = await paymentRows(belowId)
        expect(belowRows[0].is_lifetime).toBe(false)
        expect(new Date(belowRows[0].supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )

        // An amount far above 45 in an unknown currency is not lifetime.
        const unknownId = nextTransactionId()
        await postEnvelope(
            donationEnvelope({
                transactionId: unknownId,
                email: makeEmail("unknown_currency"),
                amount: 1000,
                currency: "XYZ",
            }),
        )
        const unknownRows = await paymentRows(unknownId)
        expect(unknownRows[0].is_lifetime).toBe(false)
        expect(new Date(unknownRows[0].supporter_expires_at).toISOString()).toBe(
            EVENT_EXPIRY_ISO,
        )
        expect(Number(unknownRows[0].amount)).toBe(1000)
        expect(unknownRows[0].currency).toBe("XYZ")
    })

    test("a grant event for an existing external transaction id updates in place and never shortens expiry", async () => {
        const transactionId = nextTransactionId()
        const laterCreated = EVENT_CREATED + 10 * DAY_SECONDS
        const latestCreated = laterCreated + 5 * DAY_SECONDS

        const first = await postEnvelope(
            donationEnvelope({
                transactionId,
                created: laterCreated,
                amount: 12,
                currency: "USD",
            }),
        )
        expect(first.status).toBe(200)
        expect(await first.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })
        const laterExpiryIso = new Date(
            (laterCreated + 30 * DAY_SECONDS) * 1000,
        ).toISOString()

        // Earlier created time on the same transaction must not shorten expiry.
        const earlier = await postEnvelope(
            donationEnvelope({
                transactionId,
                created: EVENT_CREATED,
                amount: 20,
                currency: "USD",
            }),
        )
        expect(earlier.status).toBe(200)
        expect(await earlier.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        let rows = await paymentRows(transactionId)
        expect(rows.length).toBe(1)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(laterExpiryIso)
        expect(Number(rows[0].amount)).toBe(20)
        expect(
            new Date((await userRow(fixture.userId)).supporter_expires_at).toISOString(),
        ).toBe(laterExpiryIso)

        // A newer created time extends the same row and the account expiry.
        const extended = await postEnvelope(
            donationEnvelope({
                transactionId,
                created: latestCreated,
                amount: 25,
                currency: "USD",
            }),
        )
        expect(extended.status).toBe(200)
        expect(await extended.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: false,
        })
        const latestExpiryIso = new Date(
            (latestCreated + 30 * DAY_SECONDS) * 1000,
        ).toISOString()
        rows = await paymentRows(transactionId)
        expect(rows.length).toBe(1)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(
            latestExpiryIso,
        )
        expect(Number(rows[0].amount)).toBe(25)
        expect(
            new Date((await userRow(fixture.userId)).supporter_expires_at).toISOString(),
        ).toBe(latestExpiryIso)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("ignored event types return 200 and mutate nothing", async () => {
        const types = [
            "extra_purchase.created",
            "extra_purchase.updated",
            "extra_purchase.refunded",
            "commission_order.created",
            "wishlist_payment.created",
            "membership.paused",
            "unlisted.type",
        ]
        const eventIds: string[] = []
        for (const type of types) {
            const envelope = ignoredEnvelope(type)
            eventIds.push(String(envelope.event_id))
            const response = await postEnvelope(envelope)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                success: true,
                recorded: true,
                userFound: false,
                supporterUpdated: false,
                badgeAwarded: false,
            })
        }

        const events = await client.query(
            "SELECT event_id FROM webhook_events WHERE event_id = ANY($1::text[])",
            [eventIds],
        )
        expect(events.rowCount).toBe(types.length)
        const payments = await client.query(
            "SELECT id FROM supporter_subscriptions WHERE user_id = $1",
            [fixture.userId],
        )
        expect(payments.rowCount).toBe(0)
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("the Ko-fi inbound route is gone for POST and GET", async () => {
        for (const method of ["POST", "GET"]) {
            const response = await app.handle(
                new Request("http://localhost/v1/inbound/webhooks/kofi", {
                    method,
                    headers: { "content-type": "application/json" },
                    body: method === "POST" ? JSON.stringify({ data: "{}" }) : undefined,
                }),
            )
            const body = (await response.json()) as Record<string, unknown>
            expectErrorEnvelope(response.status, body, 404, "not_found")
        }
    })

    test("sends a Discord notification after commit with the Buy Me a Coffee accent and footer", async () => {
        const received: Array<Record<string, unknown>> = []
        const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            async fetch(request) {
                received.push((await request.json()) as Record<string, unknown>)
                return new Response("ok", { status: 204 })
            },
        })
        try {
            process.env.DISCORD_WEBHOOK_URL = `http://127.0.0.1:${server.port}/webhook`
            const transactionId = nextTransactionId()
            const response = await postEnvelope(
                donationEnvelope({
                    transactionId,
                    amount: 15,
                    currency: "USD",
                    name: "Alex",
                    note: "Keep going!",
                }),
            )
            expect(response.status).toBe(200)
            expect(received.length).toBe(1)
            const embeds = received[0].embeds as Array<Record<string, unknown>>
            expect(Array.isArray(embeds)).toBe(true)
            const embed = embeds[0]
            expect(embed.color).toBe(0x74512d)
            expect(String(embed.title)).toContain("Buy Me a Coffee")
            expect(String(embed.title)).not.toContain("☕")
            const footer = embed.footer as { text: string }
            expect(footer.text).toContain("Buy Me a Coffee")
            expect(footer.text).toContain("GroundsPH")
            expect(JSON.stringify(embed)).not.toContain("Ko-fi")
            expect(JSON.stringify(embed)).not.toContain("kofi")
            expect((await paymentRows(transactionId)).length).toBe(1)
        } finally {
            server.stop(true)
            delete process.env.DISCORD_WEBHOOK_URL
        }
    })

    test("a failing or unreachable Discord endpoint never fails or retries delivery", async () => {
        let hits = 0
        const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            async fetch() {
                hits += 1
                return new Response("failure", { status: 500 })
            },
        })
        try {
            process.env.DISCORD_WEBHOOK_URL = `http://127.0.0.1:${server.port}/webhook`
            const failingTx = nextTransactionId()
            const failingResponse = await postEnvelope(
                donationEnvelope({ transactionId: failingTx }),
            )
            expect(failingResponse.status).toBe(200)
            expect(
                (await failingResponse.json()) as Record<string, unknown>,
            ).toMatchObject({ success: true, recorded: true })
            expect(hits).toBe(1)
            await new Promise((resolve) => setTimeout(resolve, 100))
            expect(hits).toBe(1)
            expect((await paymentRows(failingTx)).length).toBe(1)
        } finally {
            server.stop(true)
            delete process.env.DISCORD_WEBHOOK_URL
        }

        const closed = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            fetch() {
                return new Response("ok")
            },
        })
        const closedUrl = `http://127.0.0.1:${closed.port}/webhook`
        closed.stop(true)
        process.env.DISCORD_WEBHOOK_URL = closedUrl
        try {
            const unreachableTx = nextTransactionId()
            const response = await postEnvelope(
                donationEnvelope({ transactionId: unreachableTx }),
            )
            expect(response.status).toBe(200)
            expect((await response.json()) as Record<string, unknown>).toMatchObject({
                success: true,
                recorded: true,
                userFound: true,
            })
            expect((await paymentRows(unreachableTx)).length).toBe(1)
        } finally {
            delete process.env.DISCORD_WEBHOOK_URL
        }
    })

    test("concurrent deliveries for the same account serialize on the account lock", async () => {
        const lockClient = new Client({ connectionString: databaseUrl })
        await lockClient.connect()
        try {
            await lockClient.query("BEGIN")
            await lockClient.query('SELECT id FROM "user" WHERE id = $1 FOR UPDATE', [
                fixture.userId,
            ])

            const first = donationEnvelope({
                transactionId: nextTransactionId(),
                created: EVENT_CREATED,
                amount: 10,
                currency: "USD",
            })
            const second = donationEnvelope({
                transactionId: nextTransactionId(),
                created: EVENT_CREATED + 5 * DAY_SECONDS,
                amount: 15,
                currency: "USD",
            })

            let settled = 0
            const firstPromise = postEnvelope(first).then(async (response) => {
                settled += 1
                return { response, body: (await response.json()) as Record<string, unknown> }
            })
            const secondPromise = postEnvelope(second).then(async (response) => {
                settled += 1
                return { response, body: (await response.json()) as Record<string, unknown> }
            })

            await new Promise((resolve) => setTimeout(resolve, 250))
            expect(settled).toBe(0)

            await lockClient.query("COMMIT")
            const [firstResult, secondResult] = await Promise.all([
                firstPromise,
                secondPromise,
            ])
            expect(firstResult.response.status).toBe(200)
            expect(secondResult.response.status).toBe(200)
            expect(firstResult.body.recorded).toBe(true)
            expect(secondResult.body.recorded).toBe(true)
            expect(firstResult.body.userFound).toBe(true)
            expect(secondResult.body.userFound).toBe(true)
            expect(
                [firstResult.body.badgeAwarded, secondResult.body.badgeAwarded].filter(
                    Boolean,
                ).length,
            ).toBe(1)

            const payments = await client.query(
                `SELECT external_transaction_id, created_at, supporter_expires_at
                   FROM supporter_subscriptions
                  WHERE user_id = $1
                  ORDER BY created_at`,
                [fixture.userId],
            )
            expect(payments.rowCount).toBe(2)
            expect(payments.rows.map((row) => row.external_transaction_id).sort()).toEqual(
                [
                    first.data.transaction_id,
                    second.data.transaction_id,
                ].sort(),
            )

            const expectedExpiryIso = new Date(
                (EVENT_CREATED + 5 * DAY_SECONDS + 30 * DAY_SECONDS) * 1000,
            ).toISOString()
            const account = await userRow(fixture.userId)
            expect(account.is_supporter).toBe(true)
            expect(new Date(account.support_since).toISOString()).toBe(EVENT_CREATED_ISO)
            expect(new Date(account.supporter_expires_at).toISOString()).toBe(
                expectedExpiryIso,
            )
            expect(await badgeCount(fixture.userId)).toBe(1)
        } finally {
            await lockClient.query("ROLLBACK").catch(() => {})
            await lockClient.end().catch(() => {})
        }
    })
})
