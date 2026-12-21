import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { eq } from "drizzle-orm"
import { Client } from "pg"
import { user as userTable } from "../../../../db/schema"
import { reachableDatabaseUrl } from "../../__tests__/support"
import { getDatabase } from "../../db"
import { SUPPORTER_BADGE_NAME, recomputeSupporterForUser } from "../index"

const discoveredDatabaseUrl = await reachableDatabaseUrl()
if (discoveredDatabaseUrl && !process.env.DATABASE_URL) {
    process.env.DATABASE_URL = discoveredDatabaseUrl
}
const live = discoveredDatabaseUrl !== null
const databaseUrl = discoveredDatabaseUrl ?? process.env.DATABASE_URL ?? ""

const DAY_MS = 86_400_000

describe.skipIf(!live)("reusable supporter recompute capability", () => {
    let client: Client
    let badge: { id: string; created: boolean }
    let userId: string
    let email: string
    let trackedTransactionIds: string[]

    beforeAll(async () => {
        client = new Client({ connectionString: databaseUrl })
        await client.connect()
        const existing = await client.query(
            "SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1",
            [SUPPORTER_BADGE_NAME],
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
                    SUPPORTER_BADGE_NAME,
                    "Supports the platform",
                    "https://cdn.grounds.ph/badges/groundsph-supporter.png",
                ],
            )
            badge = { id, created: true }
        }
    })

    beforeEach(async () => {
        userId = randomUUID()
        const username = `recompute_${randomUUID().replace(/-/g, "").slice(0, 12)}`
        email = `${username}@example.test`
        trackedTransactionIds = []
        await client.query(
            `INSERT INTO "user" (id, name, email, email_verified, username, created_at, updated_at)
             VALUES ($1, 'Recompute User', $2, true, $3, now(), now())`,
            [userId, email, username],
        )
    })

    afterEach(async () => {
        await client.query("DELETE FROM supporter_subscriptions WHERE user_id = $1", [
            userId,
        ])
        if (trackedTransactionIds.length > 0) {
            await client.query(
                "DELETE FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                [trackedTransactionIds],
            )
        }
        await client.query("DELETE FROM user_badges WHERE user_id = $1", [userId])
        await client.query('DELETE FROM "user" WHERE id = $1', [userId])
    })

    afterAll(async () => {
        if (badge.created && badge.id) {
            await client.query("DELETE FROM badge_definitions WHERE id = $1", [badge.id])
        }
        await client.end()
    })

    async function insertPayment(input: {
        createdAt: Date
        expiresAt: Date | null
        isLifetime?: boolean
        revokedAt?: Date | null
    }): Promise<string> {
        const transactionId = `recompute_tx_${randomUUID()}`
        trackedTransactionIds.push(transactionId)
        await client.query(
            `INSERT INTO supporter_subscriptions
                (user_id, provider, external_transaction_id, email, from_name, amount,
                 currency, is_subscription, is_lifetime, supporter_expires_at,
                 revoked_at, created_at)
             VALUES ($1, 'buymeacoffee', $2, $3, 'Recompute User', 10, 'USD', false, $4, $5, $6, $7)`,
            [
                userId,
                transactionId,
                email,
                input.isLifetime ?? false,
                input.expiresAt,
                input.revokedAt ?? null,
                input.createdAt,
            ],
        )
        return transactionId
    }

    async function insertLegacyKofiPayment(input: {
        createdAt: Date
        amount: number
        currency: string | null
        isSubscription?: boolean
    }): Promise<string> {
        const transactionId = `kofi_tx_${randomUUID()}`
        trackedTransactionIds.push(transactionId)
        await client.query(
            `INSERT INTO supporter_subscriptions
                (user_id, provider, kofi_transaction_id, email, from_name, amount,
                 currency, is_subscription, is_first_subscription, created_at)
             VALUES ($1, 'kofi', $2, $3, 'Legacy Supporter', $4, $5, $6, false, $7)`,
            [
                userId,
                transactionId,
                email,
                input.amount,
                input.currency,
                input.isSubscription ?? false,
                input.createdAt,
            ],
        )
        return transactionId
    }

    async function seedSupporterState(now: Date) {
        await client.query(
            `UPDATE "user"
                SET is_supporter = true,
                    support_since = $2,
                    supporter_expires_at = $3
              WHERE id = $1`,
            [userId, new Date(now.getTime() - 5 * DAY_MS), new Date(now.getTime() + 5 * DAY_MS)],
        )
        await client.query(
            `INSERT INTO user_badges (user_id, badge_id, awarded_at)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, badge_id) DO NOTHING`,
            [userId, badge.id, now],
        )
    }

    async function readUserState() {
        const result = await client.query(
            `SELECT is_supporter, support_since, supporter_expires_at
               FROM "user" WHERE id = $1`,
            [userId],
        )
        return result.rows[0]
    }

    async function readBadgeCount(): Promise<number> {
        const result = await client.query(
            "SELECT id FROM user_badges WHERE user_id = $1 AND badge_id = $2",
            [userId, badge.id],
        )
        return result.rowCount ?? 0
    }

    test("ignores revoked payments and expired contributions and removes the badge when nothing valid remains", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        await seedSupporterState(now)
        const expiredCreatedAt = new Date(now.getTime() - 40 * DAY_MS)
        const expiredExpiry = new Date(now.getTime() - 10 * DAY_MS)
        await insertPayment({
            createdAt: new Date(now.getTime() - 30 * DAY_MS),
            expiresAt: null,
            isLifetime: true,
            revokedAt: new Date(now.getTime() - 2 * DAY_MS),
        })
        await insertPayment({
            createdAt: expiredCreatedAt,
            expiresAt: expiredExpiry,
            isLifetime: false,
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result).not.toBeNull()
        expect(result?.isSupporter).toBe(false)
        expect(result?.badgeRemoved).toBe(true)
        expect(result?.badgeAwarded).toBe(false)
        expect(result?.badgePresent).toBe(false)
        expect(result?.supportSince?.toISOString()).toBe(
            expiredCreatedAt.toISOString(),
        )
        expect(result?.supporterExpiresAt?.toISOString()).toBe(
            expiredExpiry.toISOString(),
        )

        const account = await readUserState()
        expect(account.is_supporter).toBe(false)
        expect(new Date(account.support_since).toISOString()).toBe(
            expiredCreatedAt.toISOString(),
        )
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            expiredExpiry.toISOString(),
        )
        expect(await readBadgeCount()).toBe(0)
    })

    test("clears both support dates and the badge when only revoked payments remain", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        await seedSupporterState(now)
        await insertPayment({
            createdAt: new Date(now.getTime() - 30 * DAY_MS),
            expiresAt: null,
            isLifetime: true,
            revokedAt: now,
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(false)
        expect(result?.supportSince).toBeNull()
        expect(result?.supporterExpiresAt).toBeNull()
        expect(result?.badgeRemoved).toBe(true)
        expect(result?.badgeAwarded).toBe(false)

        const account = await readUserState()
        expect(account.is_supporter).toBe(false)
        expect(account.support_since).toBeNull()
        expect(account.supporter_expires_at).toBeNull()
        expect(await readBadgeCount()).toBe(0)
    })

    test("uses the latest unexpired contribution and awards the badge once", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        const earliestNonRevoked = new Date(now.getTime() - 20 * DAY_MS)
        const futureExpiry = new Date(now.getTime() + 12 * DAY_MS)
        await insertPayment({
            createdAt: new Date(now.getTime() - 30 * DAY_MS),
            expiresAt: null,
            isLifetime: true,
            revokedAt: new Date(now.getTime() - DAY_MS),
        })
        await insertPayment({
            createdAt: earliestNonRevoked,
            expiresAt: new Date(now.getTime() - 2 * DAY_MS),
            isLifetime: false,
        })
        await insertPayment({
            createdAt: new Date(now.getTime() - 2 * DAY_MS),
            expiresAt: futureExpiry,
            isLifetime: false,
        })

        const first = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(first?.isSupporter).toBe(true)
        expect(first?.supporterUpdated).toBe(true)
        expect(first?.badgeAwarded).toBe(true)
        expect(first?.badgePresent).toBe(true)
        expect(first?.supportSince?.toISOString()).toBe(
            earliestNonRevoked.toISOString(),
        )
        expect(first?.supporterExpiresAt?.toISOString()).toBe(
            futureExpiry.toISOString(),
        )
        expect(await readBadgeCount()).toBe(1)

        const second = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(second?.isSupporter).toBe(true)
        expect(second?.supporterUpdated).toBe(false)
        expect(second?.badgeAwarded).toBe(false)
        expect(second?.badgeRemoved).toBe(false)
        expect(second?.badgePresent).toBe(true)
        expect(await readBadgeCount()).toBe(1)

        const account = await readUserState()
        expect(account.is_supporter).toBe(true)
        expect(new Date(account.support_since).toISOString()).toBe(
            earliestNonRevoked.toISOString(),
        )
        expect(new Date(account.supporter_expires_at).toISOString()).toBe(
            futureExpiry.toISOString(),
        )
    })

    test("any lifetime contribution wins over expiring payments", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        await insertPayment({
            createdAt: new Date(now.getTime() - 10 * DAY_MS),
            expiresAt: new Date(now.getTime() + 3 * DAY_MS),
            isLifetime: false,
        })
        await insertPayment({
            createdAt: new Date(now.getTime() - 5 * DAY_MS),
            expiresAt: null,
            isLifetime: true,
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(true)
        expect(result?.supporterExpiresAt).toBeNull()
        expect(result?.badgeAwarded).toBe(true)
        expect(await readBadgeCount()).toBe(1)
    })

    test("derives a legacy Ko-fi one-time contribution from created_at and awards the badge", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        const createdAt = new Date(now.getTime() - 5 * DAY_MS)
        await insertLegacyKofiPayment({
            createdAt,
            amount: 12,
            currency: "USD",
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(true)
        expect(result?.supportSince?.toISOString()).toBe(createdAt.toISOString())
        expect(result?.supporterExpiresAt?.toISOString()).toBe(
            new Date(createdAt.getTime() + 30 * DAY_MS).toISOString(),
        )
        expect(result?.badgeAwarded).toBe(true)
        expect(await readBadgeCount()).toBe(1)
    })

    test("derives a legacy Ko-fi subscription contribution as created_at + 37 days", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        const createdAt = new Date(now.getTime() - 5 * DAY_MS)
        await insertLegacyKofiPayment({
            createdAt,
            amount: 5,
            currency: "USD",
            isSubscription: true,
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(true)
        expect(result?.supporterExpiresAt?.toISOString()).toBe(
            new Date(createdAt.getTime() + 37 * DAY_MS).toISOString(),
        )
        expect(result?.badgeAwarded).toBe(true)
    })

    test("treats a legacy Ko-fi payment at or above 45 USD-equivalent as lifetime", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        await insertLegacyKofiPayment({
            createdAt: new Date(now.getTime() - 5 * DAY_MS),
            amount: 50,
            currency: "USD",
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(true)
        expect(result?.supporterExpiresAt).toBeNull()
        expect(result?.badgeAwarded).toBe(true)
        expect(await readBadgeCount()).toBe(1)
    })

    test("never treats an unknown-currency legacy Ko-fi payment as lifetime", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        const createdAt = new Date(now.getTime() - 5 * DAY_MS)
        await insertLegacyKofiPayment({
            createdAt,
            amount: 1000,
            currency: "XYZ",
        })

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(true)
        expect(result?.supporterExpiresAt?.toISOString()).toBe(
            new Date(createdAt.getTime() + 30 * DAY_MS).toISOString(),
        )
    })

    test("a legacy Ko-fi contribution still expires when its derived expiry is in the past", async () => {
        const now = new Date("2026-12-21T00:00:00.000Z")
        const createdAt = new Date(now.getTime() - 40 * DAY_MS)
        await insertLegacyKofiPayment({
            createdAt,
            amount: 12,
            currency: "USD",
        })
        await seedSupporterState(now)

        const result = await getDatabase().transaction((tx) =>
            recomputeSupporterForUser(tx, userId, { now }),
        )
        expect(result?.isSupporter).toBe(false)
        expect(result?.supportSince?.toISOString()).toBe(createdAt.toISOString())
        expect(result?.supporterExpiresAt?.toISOString()).toBe(
            new Date(createdAt.getTime() + 30 * DAY_MS).toISOString(),
        )
        expect(result?.badgeRemoved).toBe(true)
        expect(await readBadgeCount()).toBe(0)
    })

    test("is exposed for reuse without depending on the webhook route", () => {
        const source = readFileSync(resolve(import.meta.dir, "../recompute.ts"), "utf8")
        expect(source).not.toContain("/inbound")
        expect(source).not.toContain("buymeacoffee")
        expect(source).not.toContain("webhook")
        expect(source).not.toContain("Elysia")
    })
})
