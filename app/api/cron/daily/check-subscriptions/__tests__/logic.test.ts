import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { config } from "dotenv"
import { Client } from "pg"

config({ path: path.join(process.cwd(), ".env.local"), quiet: true })

const candidateUrl = process.env.DATABASE_URL ?? null

async function testDatabaseUrl(): Promise<string | null> {
    if (!candidateUrl) return null
    try {
        const database = new URL(candidateUrl).pathname.replace(/^\//, "")
        if (database === "groundsph") return null
    } catch {
        return null
    }
    const client = new Client({
        connectionString: candidateUrl,
        connectionTimeoutMillis: 2000,
    })
    try {
        await client.connect()
        await client.query(
            'SELECT is_supporter, supporter_expires_at FROM "user" LIMIT 0',
        )
        await client.query("SELECT 1 FROM supporter_subscriptions LIMIT 0")
        await client.query("SELECT 1 FROM entitlements LIMIT 0")
        return candidateUrl
    } catch {
        return null
    } finally {
        await client.end().catch(() => {})
    }
}

const liveDatabaseUrl = await testDatabaseUrl()
if (liveDatabaseUrl) process.env.DATABASE_URL = liveDatabaseUrl

const { checkSubscriptions } = await import("../logic")

const SUPPORTER_BADGE_NAME = "GroundsPH Supporter"

describe.skipIf(liveDatabaseUrl === null)(
    "website daily subscription cleanup",
    () => {
        let client: Client
        const createdUserIds: string[] = []
        const createdTransactionIds: string[] = []
        const createdBadgeIds: string[] = []

        beforeAll(async () => {
            client = new Client({ connectionString: liveDatabaseUrl! })
            await client.connect()
        })

        afterAll(async () => {
            if (createdUserIds.length > 0) {
                await client.query(
                    'DELETE FROM "user" WHERE id = ANY($1::uuid[])',
                    [createdUserIds],
                )
            }
            if (createdTransactionIds.length > 0) {
                await client.query(
                    "DELETE FROM supporter_subscriptions WHERE external_transaction_id = ANY($1::text[])",
                    [createdTransactionIds],
                )
                await client.query(
                    "DELETE FROM entitlements WHERE original_transaction_id = ANY($1::text[])",
                    [createdTransactionIds],
                )
            }
            if (createdBadgeIds.length > 0) {
                await client.query(
                    "DELETE FROM badge_definitions WHERE id = ANY($1::uuid[])",
                    [createdBadgeIds],
                )
            }
            await client.end().catch(() => {})
        })

        test("leaves active App Store Supporters alone and clears ended ones", async () => {
            const now = new Date("2035-08-15T04:00:00.000Z")
            const past = new Date(now.getTime() - 86_400_000)
            const future = new Date(now.getTime() + 86_400_000)

            let badgeId =
                (
                    await client.query<{ id: string }>(
                        "SELECT id FROM badge_definitions WHERE name = $1 LIMIT 1",
                        [SUPPORTER_BADGE_NAME],
                    )
                ).rows[0]?.id ?? null
            if (!badgeId) {
                badgeId = randomUUID()
                createdBadgeIds.push(badgeId)
                await client.query(
                    `INSERT INTO badge_definitions (id, name, description, image_url, category, rarity)
                     VALUES ($1, $2, 'Supporter badge', 'https://cdn.grounds.ph/badge.png',
                             'achievement'::badge_category, 'rare'::badge_rarity)`,
                    [badgeId, SUPPORTER_BADGE_NAME],
                )
            }

            const activeId = randomUUID()
            const endedId = randomUUID()
            createdUserIds.push(activeId, endedId)
            for (const [userId, expiresAt] of [
                [activeId, future],
                [endedId, past],
            ] as const) {
                const username = `webdaily_${userId.slice(0, 8)}`
                await client.query(
                    `INSERT INTO "user"
                        (id, name, email, email_verified, role, username,
                         is_private, is_supporter, support_since, supporter_expires_at)
                     VALUES ($1, $2, $3, true, 'user', $4, false, true, $5, $6)`,
                    [
                        userId,
                        `Website Daily ${username}`,
                        `${username}@example.test`,
                        username,
                        past,
                        expiresAt,
                    ],
                )
                const originalTransactionId = `otx-${randomUUID()}`
                createdTransactionIds.push(originalTransactionId)
                await client.query(
                    `INSERT INTO supporter_subscriptions
                        (user_id, provider, external_transaction_id, email, from_name,
                         amount, currency, is_subscription, period_end_at,
                         supporter_expires_at, is_lifetime, environment, signed_at,
                         created_at)
                     VALUES ($1, 'app_store', $2, $3, 'App Store', 149, 'PHP', true,
                             $4, $4, false, 'Production', $4, $4)`,
                    [
                        userId,
                        originalTransactionId,
                        `person-${userId}@example.test`,
                        expiresAt,
                    ],
                )
                await client.query(
                    `INSERT INTO entitlements
                        (user_id, product_id, source, original_transaction_id,
                         expires_at, created_at, updated_at)
                     VALUES ($1, 'com.groundsph.app.supporter.monthly', 'iap', $2,
                             $3, $4, $4)`,
                    [userId, originalTransactionId, expiresAt, past],
                )
                await client.query(
                    "INSERT INTO user_badges (user_id, badge_id) VALUES ($1, $2)",
                    [userId, badgeId],
                )
            }

            const result = await checkSubscriptions({ now })
            expect(result.success).toBe(true)

            const users = await client.query<{
                id: string
                is_supporter: boolean
            }>(
                'SELECT id, is_supporter FROM "user" WHERE id = ANY($1::uuid[])',
                [[activeId, endedId]],
            )
            const supporterById = new Map(
                users.rows.map((row) => [row.id, row.is_supporter]),
            )
            expect(supporterById.get(activeId)).toBe(true)
            expect(supporterById.get(endedId)).toBe(false)

            const badges = await client.query<{ user_id: string }>(
                "SELECT user_id FROM user_badges WHERE user_id = ANY($1::uuid[]) AND badge_id = $2",
                [[activeId, endedId], badgeId],
            )
            expect(badges.rows.map((row) => row.user_id)).toEqual([activeId])
        })
    },
)
