import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHmac, randomUUID } from "node:crypto"
import { Client } from "pg"
import { createApp } from "../../app"
import { reachableDatabaseUrl } from "../../__tests__/support"

setDefaultTimeout(30_000)

const TEST_SECRET = "test-bmc-signing-secret"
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

function nowSeconds(): number {
    return Math.floor(Date.now() / 1000)
}

function isoFromSeconds(seconds: number): string {
    return new Date(seconds * 1000).toISOString()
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
    const id = `bmc_sub_${randomUUID()}`
    trackedTransactionIds.push(id)
    return id
}

function makeEmail(prefix = "bmc_sub"): string {
    return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}@example.test`
}

async function createUser(client: Client): Promise<UserFixture> {
    const id = randomUUID()
    const username = `bmc_sub_${randomUUID().replace(/-/g, "").slice(0, 12)}`
    const email = makeEmail(username)
    await client.query(
        `INSERT INTO "user" (id, name, email, email_verified, username, created_at, updated_at)
         VALUES ($1, $2, $3, true, $4, now(), now())`,
        [id, "Test Recurring Supporter", email, username],
    )
    createdUserIds.push(id)
    return { userId: id, username, email }
}

interface SubscriptionEnvelopeOptions {
    eventId?: number
    type?: string
    liveMode?: boolean
    created?: number
    attempt?: number
    pspId?: string
    amount?: number
    currency?: string
    email?: string
    name?: string
    status?: string
    periodEnd?: number
    omitPeriodEnd?: boolean
    tierName?: string
    dataOverrides?: Record<string, unknown>
}

function subscriptionEnvelope(options: SubscriptionEnvelopeOptions & { object: string }) {
    const created = options.created ?? nowSeconds()
    const pspId = options.pspId ?? nextTransactionId()
    const data: Record<string, unknown> = {
        id: Math.floor(Math.random() * 1_000_000),
        object: options.object,
        psp_id: pspId,
        duration_type: "month",
        status: options.status ?? "active",
        canceled: "false",
        cancel_at_period_end: "false",
        paused: "false",
        supporter_name: options.name ?? "Test Member",
        supporter_name_type: "default",
        supporter_id: 42,
        supporter_email: options.email ?? fixture.email,
        supporter_feedback: null,
        support_note: "Keep it up",
        note_hidden: false,
        amount: options.amount ?? 5,
        currency: options.currency ?? "USD",
        started_at: created,
        canceled_at: null,
        current_period_start: created,
    }
    if (!options.omitPeriodEnd && options.periodEnd !== undefined) {
        data.current_period_end = options.periodEnd
    }
    if (options.object === "membership" && options.tierName !== undefined) {
        data.membership_level_id = 7
        data.membership_level_name = options.tierName
    }
    if (options.dataOverrides) Object.assign(data, options.dataOverrides)
    return {
        event_id: options.eventId ?? nextEventId(),
        type: options.type ?? `${options.object === "membership" ? "membership" : "recurring_donation"}.started`,
        live_mode: options.liveMode ?? true,
        created,
        attempt: options.attempt ?? 1,
        data,
    }
}

function membershipEnvelope(options: SubscriptionEnvelopeOptions = {}) {
    return subscriptionEnvelope({ ...options, object: "membership" })
}

function recurringEnvelope(options: SubscriptionEnvelopeOptions = {}) {
    return subscriptionEnvelope({ ...options, object: "recurring_donation" })
}

interface DonationEnvelopeOptions {
    eventId?: number
    type?: string
    created?: number
    transactionId?: string
    amount?: number
    currency?: string
    email?: string
    name?: string
}

function donationEnvelope(options: DonationEnvelopeOptions = {}) {
    const created = options.created ?? nowSeconds()
    return {
        event_id: options.eventId ?? nextEventId(),
        type: options.type ?? "donation.created",
        live_mode: true,
        created,
        attempt: 1,
        data: {
            id: Math.floor(Math.random() * 1_000_000),
            object: "payment",
            transaction_id: options.transactionId ?? nextTransactionId(),
            status: options.type === "donation.refunded" ? "refunded" : "succeeded",
            refunded: options.type === "donation.refunded" ? "true" : "false",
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
            support_note: "Keep it up",
            note_hidden: "false",
            support_type: "Supporter",
            message: "Test Supporter bought 3 coffees",
            created_at: created,
            refunded_at: options.type === "donation.refunded" ? created : null,
        },
    }
}

describe.skipIf(!live)("Buy Me a Coffee webhook: recurring and revocations", () => {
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

    async function postRaw(rawBody: string): Promise<Response> {
        return app.handle(
            new Request("http://localhost/v1/inbound/webhooks/buymeacoffee", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-signature-sha256": sign(rawBody),
                },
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
                    period_end_at, supporter_expires_at, revoked_at, tier_name
               FROM supporter_subscriptions
              WHERE external_transaction_id = $1`,
            [transactionId],
        )
        return result.rows
    }

    async function eventRowCount(eventId: number): Promise<number> {
        const result = await client.query(
            "SELECT event_id FROM webhook_events WHERE event_id = $1",
            [String(eventId)],
        )
        return result.rowCount ?? 0
    }

    test("membership.started records a recurring payment with period end + 7 days and tier name", async () => {
        const created = nowSeconds()
        const periodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        const envelope = membershipEnvelope({
            type: "membership.started",
            created,
            pspId,
            periodEnd,
            tierName: "Gold supporter",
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

        const expectedExpiry = isoFromSeconds(periodEnd + 7 * DAY_SECONDS)
        const rows = await paymentRows(pspId)
        expect(rows.length).toBe(1)
        expect(rows[0].provider).toBe("buymeacoffee")
        expect(rows[0].is_subscription).toBe(true)
        expect(rows[0].is_lifetime).toBe(false)
        expect(rows[0].revoked_at).toBeNull()
        expect(rows[0].tier_name).toBe("Gold supporter")
        expect(new Date(rows[0].created_at).toISOString()).toBe(isoFromSeconds(created))
        expect(new Date(rows[0].period_end_at).toISOString()).toBe(isoFromSeconds(periodEnd))
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(expectedExpiry)

        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(isoFromSeconds(created))
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(expectedExpiry)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("recurring_donation.started records a recurring payment and falls back to event created + 37 days", async () => {
        const created = nowSeconds()
        const pspId = nextTransactionId()
        const response = await postEnvelope(
            recurringEnvelope({ type: "recurring_donation.started", created, pspId }),
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: true,
        })

        const expectedExpiry = isoFromSeconds(created + 37 * DAY_SECONDS)
        const rows = await paymentRows(pspId)
        expect(rows.length).toBe(1)
        expect(rows[0].is_subscription).toBe(true)
        expect(rows[0].period_end_at).toBeNull()
        expect(rows[0].tier_name).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(expectedExpiry)
        const account = await userRow(fixture.userId)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(expectedExpiry)

        // membership.started with no current_period_end uses the same fallback.
        const otherCreated = nowSeconds() + 5
        const unclaimedPsp = nextTransactionId()
        const unclaimed = await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created: otherCreated,
                pspId: unclaimedPsp,
                email: makeEmail("fallback"),
                tierName: "Basic",
            }),
        )
        expect(unclaimed.status).toBe(200)
        const unclaimedRows = await paymentRows(unclaimedPsp)
        expect(unclaimedRows.length).toBe(1)
        expect(new Date(unclaimedRows[0].supporter_expires_at).toISOString()).toBe(
            isoFromSeconds(otherCreated + 37 * DAY_SECONDS),
        )
        expect(unclaimedRows[0].period_end_at).toBeNull()
        expect(unclaimedRows[0].tier_name).toBe("Basic")
    })

    test("membership.updated active extends a later period end and never shortens on earlier or equal period end", async () => {
        const created = nowSeconds()
        const p1 = created + 10 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd: p1,
                tierName: "Gold supporter",
            }),
        )

        const p2 = p1 + 30 * DAY_SECONDS
        const extended = await postEnvelope(
            membershipEnvelope({
                type: "membership.updated",
                created: created + 5 * DAY_SECONDS,
                pspId,
                periodEnd: p2,
                status: "active",
                tierName: "Gold supporter",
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
        const p2Expiry = isoFromSeconds(p2 + 7 * DAY_SECONDS)
        let rows = await paymentRows(pspId)
        expect(rows.length).toBe(1)
        expect(new Date(rows[0].period_end_at).toISOString()).toBe(isoFromSeconds(p2))
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(p2Expiry)
        let account = await userRow(fixture.userId)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(p2Expiry)
        expect(await badgeCount(fixture.userId)).toBe(1)

        const earlier = await postEnvelope(
            membershipEnvelope({
                type: "membership.updated",
                created: created + 7 * DAY_SECONDS,
                pspId,
                periodEnd: p1 - 5 * DAY_SECONDS,
                status: "active",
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
        rows = await paymentRows(pspId)
        expect(new Date(rows[0].period_end_at).toISOString()).toBe(isoFromSeconds(p2))
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(p2Expiry)
        account = await userRow(fixture.userId)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(p2Expiry)

        const equal = await postEnvelope(
            membershipEnvelope({
                type: "membership.updated",
                created: created + 9 * DAY_SECONDS,
                pspId,
                periodEnd: p2,
                status: "active",
            }),
        )
        expect(equal.status).toBe(200)
        expect(await equal.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        rows = await paymentRows(pspId)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(p2Expiry)
        account = await userRow(fixture.userId)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(p2Expiry)
    })

    test("recurring_donation.updated active extends a later period end and never shortens", async () => {
        const created = nowSeconds()
        const p1 = created + 8 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.started",
                created,
                pspId,
                periodEnd: p1,
            }),
        )

        const p2 = p1 + 30 * DAY_SECONDS
        const extended = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.updated",
                created: created + 2 * DAY_SECONDS,
                pspId,
                periodEnd: p2,
                status: "active",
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
        const p2Expiry = isoFromSeconds(p2 + 7 * DAY_SECONDS)
        let rows = await paymentRows(pspId)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(p2Expiry)
        expect(new Date(rows[0].period_end_at).toISOString()).toBe(isoFromSeconds(p2))
        expect(
            new Date((await userRow(fixture.userId)).supporter_expires_at).toISOString(),
        ).toBe(p2Expiry)

        const earlier = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.updated",
                created: created + 3 * DAY_SECONDS,
                pspId,
                periodEnd: p1,
                status: "active",
            }),
        )
        expect(earlier.status).toBe(200)
        rows = await paymentRows(pspId)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(p2Expiry)
        expect(new Date(rows[0].period_end_at).toISOString()).toBe(isoFromSeconds(p2))
        expect(
            new Date((await userRow(fixture.userId)).supporter_expires_at).toISOString(),
        ).toBe(p2Expiry)
    })

    test("cancelled-status update follows the cancellation rule", async () => {
        const created = nowSeconds()
        const futurePeriodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd: futurePeriodEnd,
            }),
        )

        const cancelledUpdate = await postEnvelope(
            membershipEnvelope({
                type: "membership.updated",
                created: created + 60,
                pspId,
                periodEnd: futurePeriodEnd,
                status: "canceled",
            }),
        )
        expect(cancelledUpdate.status).toBe(200)
        expect(await cancelledUpdate.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        const expectedExpiry = isoFromSeconds(futurePeriodEnd + 7 * DAY_SECONDS)
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(expectedExpiry)
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(expectedExpiry)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("membership.cancelled with a future current_period_end leaves the payment intact", async () => {
        const created = nowSeconds()
        const futurePeriodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd: futurePeriodEnd,
            }),
        )

        const cancelled = await postEnvelope(
            membershipEnvelope({
                type: "membership.cancelled",
                created: created + 120,
                pspId,
                periodEnd: futurePeriodEnd,
                status: "canceled",
            }),
        )
        expect(cancelled.status).toBe(200)
        expect(await cancelled.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        const expectedExpiry = isoFromSeconds(futurePeriodEnd + 7 * DAY_SECONDS)
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(expectedExpiry)
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(expectedExpiry)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("recurring_donation.cancelled with a future current_period_end leaves the payment intact", async () => {
        const created = nowSeconds()
        const futurePeriodEnd = created + 15 * DAY_SECONDS
        const pspId = nextTransactionId()
        const email = makeEmail("recurring_cancel_future")
        await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.started",
                created,
                pspId,
                periodEnd: futurePeriodEnd,
                email,
            }),
        )

        const cancelled = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.cancelled",
                created: created + 120,
                pspId,
                periodEnd: futurePeriodEnd,
                status: "canceled",
                email,
            }),
        )
        expect(cancelled.status).toBe(200)
        expect(await cancelled.json()).toEqual({
            success: true,
            recorded: true,
            userFound: false,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        const expectedExpiry = isoFromSeconds(futurePeriodEnd + 7 * DAY_SECONDS)
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(expectedExpiry)
    })

    test("recurring_donation.cancelled with the paid-through instant already past revokes immediately and recomputes", async () => {
        const created = nowSeconds()
        const pastPeriodEnd = created - 3 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.started",
                created,
                pspId,
                periodEnd: pastPeriodEnd,
            }),
        )
        // Within grace, still a supporter before the cancellation.
        expect((await userRow(fixture.userId)).is_supporter).toBe(true)
        expect(await badgeCount(fixture.userId)).toBe(1)

        const cancelled = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.cancelled",
                created: created + 60,
                pspId,
                periodEnd: pastPeriodEnd,
                status: "canceled",
            }),
        )
        expect(cancelled.status).toBe(200)
        expect(await cancelled.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: false,
        })
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).not.toBeNull()
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("membership.updated with cancelled status and a past paid-through instant revokes immediately", async () => {
        const created = nowSeconds()
        const pastPeriodEnd = created - 2 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd: pastPeriodEnd,
            }),
        )
        expect((await userRow(fixture.userId)).is_supporter).toBe(true)

        const cancelled = await postEnvelope(
            membershipEnvelope({
                type: "membership.updated",
                created: created + 60,
                pspId,
                periodEnd: pastPeriodEnd,
                status: "cancelled",
            }),
        )
        expect(cancelled.status).toBe(200)
        expect(await cancelled.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: false,
        })
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).not.toBeNull()
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("donation.refunded revokes the matching payment and recomputes from remaining valid payments", async () => {
        const created = nowSeconds()
        const tx1 = nextTransactionId()
        const tx2 = nextTransactionId()
        await postEnvelope(donationEnvelope({ transactionId: tx1, created, amount: 12 }))
        const created2 = created + DAY_SECONDS
        await postEnvelope(
            donationEnvelope({ transactionId: tx2, created: created2, amount: 10 }),
        )
        expect((await userRow(fixture.userId)).is_supporter).toBe(true)
        expect(await badgeCount(fixture.userId)).toBe(1)

        const refund1 = await postEnvelope(
            donationEnvelope({
                type: "donation.refunded",
                transactionId: tx1,
                created: created2 + 60,
            }),
        )
        expect(refund1.status).toBe(200)
        expect(await refund1.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: false,
        })
        expect((await paymentRows(tx1))[0].revoked_at).not.toBeNull()
        expect((await paymentRows(tx2))[0].revoked_at).toBeNull()
        let account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(isoFromSeconds(created2))
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            isoFromSeconds(created2 + 30 * DAY_SECONDS),
        )
        expect(await badgeCount(fixture.userId)).toBe(1)

        const refund2 = await postEnvelope(
            donationEnvelope({
                type: "donation.refunded",
                transactionId: tx2,
                created: created2 + 120,
            }),
        )
        expect(refund2.status).toBe(200)
        expect(await refund2.json()).toEqual({
            success: true,
            recorded: true,
            userFound: true,
            supporterUpdated: true,
            badgeAwarded: false,
        })
        expect((await paymentRows(tx2))[0].revoked_at).not.toBeNull()
        account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await badgeCount(fixture.userId)).toBe(0)
    })

    test("refunds and cancellations for unknown transaction ids return 200, record once, log and mutate nothing", async () => {
        const validTx = nextTransactionId()
        const created = nowSeconds()
        await postEnvelope(donationEnvelope({ transactionId: validTx, created }))
        const beforeAccount = await userRow(fixture.userId)

        const unknownRefundTx = nextTransactionId()
        const unknownMembershipTx = nextTransactionId()
        const unknownRecurringTx = nextTransactionId()
        const unknownCases = [
            {
                transactionId: unknownRefundTx,
                envelope: donationEnvelope({
                    type: "donation.refunded",
                    transactionId: unknownRefundTx,
                    created: created + 60,
                }),
            },
            {
                transactionId: unknownMembershipTx,
                envelope: membershipEnvelope({
                    type: "membership.cancelled",
                    pspId: unknownMembershipTx,
                    created: created + 60,
                    dataOverrides: { status: "canceled" },
                }),
            },
            {
                transactionId: unknownRecurringTx,
                envelope: recurringEnvelope({
                    type: "recurring_donation.cancelled",
                    pspId: unknownRecurringTx,
                    created: created + 60,
                    dataOverrides: { status: "canceled" },
                }),
            },
        ]

        const warnings: string[] = []
        const originalWarn = console.warn
        console.warn = (...args: unknown[]) => {
            warnings.push(args.map((arg) => String(arg)).join(" "))
        }
        try {
            for (const { envelope } of unknownCases) {
                const response = await postEnvelope(envelope)
                expect(response.status).toBe(200)
                expect(await response.json()).toEqual({
                    success: true,
                    recorded: true,
                    userFound: false,
                    supporterUpdated: false,
                    badgeAwarded: false,
                })
                expect(await eventRowCount(envelope.event_id)).toBe(1)
            }
        } finally {
            console.warn = originalWarn
        }

        expect(warnings).toHaveLength(3)
        unknownCases.forEach(({ transactionId }, index) => {
            expect(warnings[index]).toContain(transactionId)
        })

        const validRows = await paymentRows(validTx)
        expect(validRows.length).toBe(1)
        expect(validRows[0].revoked_at).toBeNull()
        const afterAccount = await userRow(fixture.userId)
        expect(afterAccount).toEqual(beforeAccount)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("membership.paused and unlisted recurring statuses return 200 and mutate nothing", async () => {
        const created = nowSeconds()
        const periodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd,
            }),
        )
        const beforeAccount = await userRow(fixture.userId)

        const ignored = [
            membershipEnvelope({
                type: "membership.paused",
                pspId,
                created: created + 60,
                periodEnd,
                dataOverrides: { status: "paused" },
            }),
            membershipEnvelope({
                type: "membership.updated",
                pspId,
                created: created + 60,
                periodEnd,
                dataOverrides: { status: "paused" },
            }),
            membershipEnvelope({
                type: "membership.updated",
                pspId,
                created: created + 60,
                periodEnd,
                dataOverrides: { status: "past_due" },
            }),
            recurringEnvelope({
                type: "recurring_donation.updated",
                pspId,
                created: created + 60,
                periodEnd,
                dataOverrides: { status: "paused" },
            }),
        ]
        for (const envelope of ignored) {
            const response = await postEnvelope(envelope)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
                success: true,
                recorded: true,
                userFound: false,
                supporterUpdated: false,
                badgeAwarded: false,
            })
            expect(await eventRowCount(envelope.event_id)).toBe(1)
        }

        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(
            isoFromSeconds(periodEnd + 7 * DAY_SECONDS),
        )
        expect(await userRow(fixture.userId)).toEqual(beforeAccount)
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("replaying a recurring grant event_id is idempotent", async () => {
        const created = nowSeconds()
        const periodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        const envelope = membershipEnvelope({
            type: "membership.started",
            created,
            pspId,
            periodEnd,
            tierName: "Gold supporter",
        })
        const raw = JSON.stringify(envelope)
        const first = await postRaw(raw)
        expect(first.status).toBe(200)
        expect((await first.json()) as Record<string, unknown>).toMatchObject({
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
        const rows = await paymentRows(pspId)
        expect(rows.length).toBe(1)
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(
            isoFromSeconds(periodEnd + 7 * DAY_SECONDS),
        )
        expect((await userRow(fixture.userId)).supporter_expires_at).toEqual(
            expiryAfterFirst,
        )
        expect(await badgeCount(fixture.userId)).toBe(1)
        expect(await eventRowCount(envelope.event_id)).toBe(1)
    })

    test("replaying a refund event_id is idempotent", async () => {
        const created = nowSeconds()
        const txId = nextTransactionId()
        await postEnvelope(donationEnvelope({ transactionId: txId, created }))
        const refundEnvelope = donationEnvelope({
            type: "donation.refunded",
            transactionId: txId,
            created: created + 60,
        })
        const raw = JSON.stringify(refundEnvelope)
        const first = await postRaw(raw)
        expect(first.status).toBe(200)
        expect((await first.json()) as Record<string, unknown>).toMatchObject({
            recorded: true,
            userFound: true,
        })
        const revokedAfterFirst = new Date((await paymentRows(txId))[0].revoked_at).getTime()

        const replay = await postRaw(raw)
        expect(replay.status).toBe(200)
        expect(await replay.json()).toEqual({
            success: true,
            recorded: false,
            userFound: false,
            supporterUpdated: false,
            badgeAwarded: false,
        })
        expect(new Date((await paymentRows(txId))[0].revoked_at).getTime()).toBe(
            revokedAfterFirst,
        )
        const account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(false)
        expect(await badgeCount(fixture.userId)).toBe(0)
        expect(await eventRowCount(refundEnvelope.event_id)).toBe(1)
    })

    test("replaying a cancellation event_id is idempotent", async () => {
        const created = nowSeconds()
        const futurePeriodEnd = created + 20 * DAY_SECONDS
        const pspId = nextTransactionId()
        await postEnvelope(
            membershipEnvelope({
                type: "membership.started",
                created,
                pspId,
                periodEnd: futurePeriodEnd,
            }),
        )
        const cancellationEnvelope = membershipEnvelope({
            type: "membership.cancelled",
            created: created + 60,
            pspId,
            periodEnd: futurePeriodEnd,
            status: "canceled",
        })
        const raw = JSON.stringify(cancellationEnvelope)
        const first = await postRaw(raw)
        expect(first.status).toBe(200)
        expect((await first.json()) as Record<string, unknown>).toMatchObject({
            recorded: true,
            userFound: true,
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
        const rows = await paymentRows(pspId)
        expect(rows[0].revoked_at).toBeNull()
        expect(new Date(rows[0].supporter_expires_at).toISOString()).toBe(
            isoFromSeconds(futurePeriodEnd + 7 * DAY_SECONDS),
        )
        expect((await userRow(fixture.userId)).supporter_expires_at).toEqual(
            expiryAfterFirst,
        )
        expect(await badgeCount(fixture.userId)).toBe(1)
        expect(await eventRowCount(cancellationEnvelope.event_id)).toBe(1)
    })

    test("an existing legacy Ko-fi supporter keeps status and badge through unrelated BMC grant, refund and cancellation", async () => {
        const created = nowSeconds()
        const legacyCreatedAt = new Date(
            (created - 5 * DAY_SECONDS) * 1000,
        )
        const legacyTransactionId = `kofi_legacy_${randomUUID()}`
        await client.query(
            `INSERT INTO supporter_subscriptions
                (user_id, provider, kofi_transaction_id, email, from_name, amount,
                 currency, is_subscription, is_first_subscription, created_at)
             VALUES ($1, 'kofi', $2, $3, 'Legacy Supporter', 12, 'USD', false, false, $4)`,
            [fixture.userId, legacyTransactionId, fixture.email, legacyCreatedAt],
        )
        const legacyExpiry = new Date(
            legacyCreatedAt.getTime() + 30 * DAY_SECONDS * 1000,
        )
        await client.query(
            `UPDATE "user"
                SET is_supporter = true,
                    support_since = $2,
                    supporter_expires_at = $3
              WHERE id = $1`,
            [fixture.userId, legacyCreatedAt, legacyExpiry],
        )
        await client.query(
            `INSERT INTO user_badges (user_id, badge_id, awarded_at)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, badge_id) DO NOTHING`,
            [fixture.userId, badge.id, legacyCreatedAt],
        )
        expect(await badgeCount(fixture.userId)).toBe(1)

        const donationTx = nextTransactionId()
        const granted = await postEnvelope(
            donationEnvelope({ transactionId: donationTx, created, amount: 10 }),
        )
        expect(granted.status).toBe(200)
        expect(await badgeCount(fixture.userId)).toBe(1)

        const refunded = await postEnvelope(
            donationEnvelope({
                type: "donation.refunded",
                transactionId: donationTx,
                created: created + 60,
            }),
        )
        expect(refunded.status).toBe(200)
        expect(await refunded.json()).toMatchObject({
            success: true,
            recorded: true,
            userFound: true,
        })
        let account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(
            legacyCreatedAt.toISOString(),
        )
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            legacyExpiry.toISOString(),
        )
        expect(await badgeCount(fixture.userId)).toBe(1)

        const pspId = nextTransactionId()
        const pastPeriodEnd = created - 3 * DAY_SECONDS
        const started = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.started",
                created,
                pspId,
                periodEnd: pastPeriodEnd,
            }),
        )
        expect(started.status).toBe(200)
        const cancelled = await postEnvelope(
            recurringEnvelope({
                type: "recurring_donation.cancelled",
                created: created + 120,
                pspId,
                periodEnd: pastPeriodEnd,
                status: "canceled",
            }),
        )
        expect(cancelled.status).toBe(200)
        account = await userRow(fixture.userId)
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            legacyExpiry.toISOString(),
        )
        expect(await badgeCount(fixture.userId)).toBe(1)
    })

    test("notifies Discord for recurring grants and revocations with the Buy Me a Coffee embed", async () => {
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
            const created = nowSeconds()
            const periodEnd = created + 20 * DAY_SECONDS
            const pspId = nextTransactionId()
            const started = await postEnvelope(
                membershipEnvelope({
                    type: "membership.started",
                    created,
                    pspId,
                    periodEnd,
                    tierName: "Gold supporter",
                    name: "Alex",
                }),
            )
            expect(started.status).toBe(200)
            expect(received).toHaveLength(1)
            const grantEmbed = (received[0].embeds as Array<Record<string, unknown>>)[0]
            expect(grantEmbed.color).toBe(0x74512d)
            expect(String(grantEmbed.title)).toContain("Buy Me a Coffee")
            const grantFooter = grantEmbed.footer as { text: string }
            expect(grantFooter.text).toContain("Buy Me a Coffee")
            expect(grantFooter.text).toContain("GroundsPH")
            expect(JSON.stringify(grantEmbed)).not.toContain("Ko-fi")
            expect(JSON.stringify(grantEmbed)).not.toContain("☕")

            const cancelled = await postEnvelope(
                membershipEnvelope({
                    type: "membership.cancelled",
                    created: created + 60,
                    pspId,
                    periodEnd,
                    status: "canceled",
                }),
            )
            expect(cancelled.status).toBe(200)
            expect(received).toHaveLength(2)
            const revokeEmbed = (received[1].embeds as Array<Record<string, unknown>>)[0]
            expect(revokeEmbed.color).toBe(0x74512d)
            expect(String(revokeEmbed.title)).toContain("Buy Me a Coffee")
            const revokeFooter = revokeEmbed.footer as { text: string }
            expect(revokeFooter.text).toContain("Buy Me a Coffee")
            expect(revokeFooter.text).toContain("GroundsPH")
            expect(JSON.stringify(revokeEmbed)).not.toContain("Ko-fi")
            expect(JSON.stringify(revokeEmbed)).not.toContain("☕")
        } finally {
            server.stop(true)
            delete process.env.DISCORD_WEBHOOK_URL
        }
    })

    test("a failing Discord endpoint logs, never fails and never retries recurring grant or revocation delivery", async () => {
        let hits = 0
        const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            async fetch() {
                hits += 1
                return new Response("failure", { status: 500 })
            },
        })
        const errors: string[] = []
        const originalError = console.error
        console.error = (...args: unknown[]) => {
            errors.push(args.map((arg) => String(arg)).join(" "))
        }
        try {
            process.env.DISCORD_WEBHOOK_URL = `http://127.0.0.1:${server.port}/webhook`
            const created = nowSeconds()
            const periodEnd = created + 20 * DAY_SECONDS
            const pspId = nextTransactionId()
            const started = await postEnvelope(
                membershipEnvelope({
                    type: "membership.started",
                    created,
                    pspId,
                    periodEnd,
                }),
            )
            expect(started.status).toBe(200)
            expect(await started.json()).toMatchObject({
                success: true,
                recorded: true,
            })

            const cancelled = await postEnvelope(
                membershipEnvelope({
                    type: "membership.cancelled",
                    created: created + 60,
                    pspId,
                    periodEnd,
                    status: "canceled",
                }),
            )
            expect(cancelled.status).toBe(200)
            expect(await cancelled.json()).toMatchObject({
                success: true,
                recorded: true,
            })

            expect(hits).toBe(2)
            await new Promise((resolve) => setTimeout(resolve, 100))
            expect(hits).toBe(2)
            expect(errors.some((line) => line.includes("Discord notification failed"))).toBe(true)
            expect((await paymentRows(pspId)).length).toBe(1)
        } finally {
            console.error = originalError
            server.stop(true)
            delete process.env.DISCORD_WEBHOOK_URL
        }
    })
})
