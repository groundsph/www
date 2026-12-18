import crypto from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool, type Client } from "pg"
import { reviewInteractions, reviews } from "@/db/schema"
import {
    applyMigrationsFrom,
    createTemporaryRehearsalDatabase,
    readJournalEntries,
    withClient,
} from "./support/test-database"

const INVARIANT_MIGRATION_TAG = "0031_shared_invariants"
const journalEntry = readJournalEntries().find(
    (entry) => entry.tag === INVARIANT_MIGRATION_TAG
)
if (!journalEntry) {
    throw new Error(`Migration ${INVARIANT_MIGRATION_TAG} is missing from the journal`)
}
const invariantMigrationIdx = journalEntry.idx

const database = await createTemporaryRehearsalDatabase()
const describeDb = database ? describe : describe.skip

let migrated = false
beforeAll(async () => {
    if (!database || migrated) return
    await applyMigrationsFrom(database.url, invariantMigrationIdx)
    migrated = true
})

afterAll(async () => {
    await database?.drop()
})

function id(): string {
    return crypto.randomUUID()
}

async function insertUser(client: Client, options: { role?: string | null } = {}): Promise<string> {
    const userId = id()
    const email = `${userId}@example.test`
    if ("role" in options) {
        await client.query(
            `INSERT INTO "user" (id, name, email, role) VALUES ($1, $2, $3, $4)`,
            [userId, "Test User", email, options.role]
        )
    } else {
        await client.query(
            `INSERT INTO "user" (id, name, email) VALUES ($1, $2, $3)`,
            [userId, "Test User", email]
        )
    }
    return userId
}

async function insertCafe(
    client: Client,
    overrides: { priceLevel?: string } = {}
): Promise<string> {
    const cafeId = id()
    await client.query(
        `INSERT INTO cafes
            (id, name, slug, address_display, city_municipality, province, region, price_level, lat, lng)
         VALUES ($1, $2, $3, '123 Test St', 'Manila', 'Metro Manila', 'NCR', $4, 14.5995, 120.9842)`,
        [cafeId, `Cafe ${cafeId.slice(0, 8)}`, `cafe-${cafeId}`, overrides.priceLevel ?? "mid"]
    )
    return cafeId
}

async function insertMenuItem(
    client: Client,
    cafeId: string,
    price: number,
    isAvailable = true
): Promise<string> {
    const itemId = id()
    await client.query(
        `INSERT INTO cafe_menu_items
            (id, cafe_id, name, category, price, is_available)
         VALUES ($1, $2, 'Item', 'Coffee', $3, $4)`,
        [itemId, cafeId, price, isAvailable]
    )
    return itemId
}

async function insertReview(client: Client, cafeId: string, userId: string): Promise<string> {
    const reviewId = id()
    await client.query(
        `INSERT INTO reviews (id, cafe_id, user_id, rating, comment)
         VALUES ($1, $2, $3, 5, 'Great')`,
        [reviewId, cafeId, userId]
    )
    return reviewId
}

async function insertCollection(client: Client, userId: string): Promise<string> {
    const collectionId = id()
    await client.query(
        `INSERT INTO collections (id, user_id, title, slug)
         VALUES ($1, $2, 'Favorites', $3)`,
        [collectionId, userId, `collection-${collectionId}`]
    )
    return collectionId
}

async function insertCrawl(client: Client, userId: string): Promise<string> {
    const crawlId = id()
    await client.query(
        `INSERT INTO cafe_crawls (id, user_id, title, slug)
         VALUES ($1, $2, 'Route', $3)`,
        [crawlId, userId, `crawl-${crawlId}`]
    )
    return crawlId
}

async function insertCampaign(
    client: Client,
    cafeId: string,
    userId: string
): Promise<string> {
    const campaignId = id()
    await client.query(
        `INSERT INTO discount_campaigns
            (id, cafe_id, name, discount_type, discount_value, max_redemptions, max_per_user,
             start_date, end_date, created_by)
         VALUES ($1, $2, 'Promo', 'percentage', 10, 10, 1, now() - interval '1 day', now() + interval '1 day', $3)`,
        [campaignId, cafeId, userId]
    )
    return campaignId
}

async function insertVoucher(
    client: Client,
    campaignId: string,
    userId: string
): Promise<{ voucherId: string; code: string }> {
    const voucherId = id()
    const code = `GROUNDS-${voucherId.slice(0, 8)}`
    await client.query(
        `INSERT INTO discount_vouchers (id, campaign_id, code, status, user_id)
         VALUES ($1, $2, $3, 'claimed', $4)`,
        [voucherId, campaignId, code, userId]
    )
    return { voucherId, code }
}

async function insertRedemptionLog(
    client: Client,
    voucherId: string,
    campaignId: string,
    cafeId: string,
    userId: string,
    code: string
): Promise<string> {
    const logId = id()
    await client.query(
        `INSERT INTO voucher_redemption_logs
            (id, voucher_id, campaign_id, cafe_id, redeemed_by, code,
             discount_type, discount_value, redemption_method)
         VALUES ($1, $2, $3, $4, $5, $6, 'percentage', 10, 'qr_scan')`,
        [logId, voucherId, campaignId, cafeId, userId, code]
    )
    return logId
}

async function expectViolation(
    promise: Promise<unknown>,
    code: string = "23514"
): Promise<void> {
    try {
        await promise
    } catch (error) {
        expect((error as { code?: string }).code).toBe(code)
        return
    }
    throw new Error("Expected the database to reject the write")
}

describeDb("shared database invariants", () => {
    it("gives user.role a default and allows only the four roles", async () => {
        await withClient(database!.url, async (client) => {
            const defaultUser = await insertUser(client)
            const defaultRow = await client.query<{ role: string }>(
                `SELECT role FROM "user" WHERE id = $1`,
                [defaultUser]
            )
            expect(defaultRow.rows[0]?.role).toBe("user")

            for (const role of ["user", "writer", "moderator", "admin"]) {
                const userId = await insertUser(client, { role })
                const row = await client.query<{ role: string }>(
                    `SELECT role FROM "user" WHERE id = $1`,
                    [userId]
                )
                expect(row.rows[0]?.role).toBe(role)
            }

            await expectViolation(
                insertUser(client, { role: "superadmin" }),
                "23514"
            )
            await expectViolation(insertUser(client, { role: null }), "23502")
        })
    })

    it("computes cafes.price_level from available menu items once there are five", async () => {
        await withClient(database!.url, async (client) => {
            const cafeId = await insertCafe(client, { priceLevel: "budget" })
            const items: string[] = []
            for (const price of [500, 500, 500, 500]) {
                items.push(await insertMenuItem(client, cafeId, price))
            }
            let row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            expect(row.rows[0]?.price_level).toBe("budget")

            const fifth = await insertMenuItem(client, cafeId, 500)
            row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            expect(row.rows[0]?.price_level).toBe("luxury")

            await client.query(
                "UPDATE cafe_menu_items SET price = 300 WHERE id = ANY($1::uuid[])",
                [[...items, fifth]]
            )
            row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            expect(row.rows[0]?.price_level).toBe("premium")

            // Below the five-item threshold the stored level is preserved.
            await client.query(
                "UPDATE cafe_menu_items SET is_available = false WHERE id = $1",
                [fifth]
            )
            row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            expect(row.rows[0]?.price_level).toBe("premium")

            await client.query(
                "UPDATE cafe_menu_items SET is_available = true, price = 150 WHERE id = $1",
                [fifth]
            )
            row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            // avg = (4 * 300 + 150) / 5 = 270
            expect(row.rows[0]?.price_level).toBe("premium")

            await client.query(
                "UPDATE cafe_menu_items SET price = 150 WHERE id = ANY($1::uuid[])",
                [[...items, fifth]]
            )
            row = await client.query<{ price_level: string }>(
                "SELECT price_level FROM cafes WHERE id = $1",
                [cafeId]
            )
            expect(row.rows[0]?.price_level).toBe("mid")
        })
    })

    it("rejects a direct write to a trigger-owned counter", async () => {
        await withClient(database!.url, async (client) => {
            const userId = await insertUser(client)
            const cafeId = await insertCafe(client)
            const reviewId = await insertReview(client, cafeId, userId)

            await expectViolation(
                client.query("UPDATE reviews SET likes_count = 99 WHERE id = $1", [reviewId]),
                "23514"
            )
            await expectViolation(
                client.query(
                    `INSERT INTO reviews (cafe_id, user_id, rating, comment, likes_count)
                     VALUES ($1, $2, 5, 'ok', 3)`,
                    [cafeId, userId]
                ),
                "23514"
            )

            const cafeWithFive = await insertCafe(client)
            for (let i = 0; i < 5; i++) {
                await insertMenuItem(client, cafeWithFive, 300)
            }
            await expectViolation(
                client.query(
                    "UPDATE cafes SET price_level = 'budget' WHERE id = $1",
                    [cafeWithFive]
                ),
                "23514"
            )

            const collectionId = await insertCollection(client, userId)
            await expectViolation(
                client.query(
                    "UPDATE collections SET likes_count = 2 WHERE id = $1",
                    [collectionId]
                ),
                "23514"
            )

            const crawlId = await insertCrawl(client, userId)
            await expectViolation(
                client.query(
                    "UPDATE cafe_crawls SET likes_count = 2 WHERE id = $1",
                    [crawlId]
                ),
                "23514"
            )

            const campaignId = await insertCampaign(client, cafeId, userId)
            await expectViolation(
                client.query(
                    "UPDATE discount_campaigns SET current_redemptions = 2 WHERE id = $1",
                    [campaignId]
                ),
                "23514"
            )
        })
    })

    it("computes review likes_count from review_interactions for either writer", async () => {
        await withClient(database!.url, async (client) => {
            const user1 = await insertUser(client)
            const user2 = await insertUser(client)
            const user3 = await insertUser(client)
            const cafeId = await insertCafe(client)
            const reviewId = await insertReview(client, cafeId, user1)

            // Raw SQL writer.
            await client.query(
                `INSERT INTO review_interactions (review_id, user_id, interaction_type)
                 VALUES ($1, $2, 'like')`,
                [reviewId, user2]
            )

            // Drizzle writer (the application schema shape).
            const pool = new Pool({ connectionString: database!.url })
            try {
                const db = drizzle(pool)
                await db.insert(reviewInteractions).values({
                    reviewId,
                    userId: user3,
                    interactionType: "like",
                })

                // A report is not a like.
                await client.query(
                    `INSERT INTO review_interactions (review_id, user_id, interaction_type)
                     VALUES ($1, $2, 'report')`,
                    [reviewId, user3]
                )

                const [row] = await db
                    .select({ likesCount: reviews.likesCount })
                    .from(reviews)
                    .where(eq(reviews.id, reviewId))
                expect(row?.likesCount).toBe(2)
            } finally {
                await pool.end()
            }

            await client.query(
                `DELETE FROM review_interactions
                  WHERE review_id = $1 AND user_id = $2 AND interaction_type = 'like'`,
                [reviewId, user2]
            )
            const afterDelete = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM reviews WHERE id = $1",
                [reviewId]
            )
            expect(afterDelete.rows[0]?.likes_count).toBe(1)

            await client.query(
                `UPDATE review_interactions
                    SET interaction_type = 'report'
                  WHERE review_id = $1 AND user_id = $2`,
                [reviewId, user3]
            )
            const afterUpdate = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM reviews WHERE id = $1",
                [reviewId]
            )
            expect(afterUpdate.rows[0]?.likes_count).toBe(0)
        })
    })

    it("computes collection likes_count from collection_likes", async () => {
        await withClient(database!.url, async (client) => {
            const user1 = await insertUser(client)
            const user2 = await insertUser(client)
            const collectionId = await insertCollection(client, user1)

            const like1 = id()
            const like2 = id()
            await client.query(
                `INSERT INTO collection_likes (id, collection_id, user_id) VALUES ($1, $2, $3), ($4, $2, $5)`,
                [like1, collectionId, user1, like2, user2]
            )
            let row = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM collections WHERE id = $1",
                [collectionId]
            )
            expect(row.rows[0]?.likes_count).toBe(2)

            await client.query("DELETE FROM collection_likes WHERE id = $1", [like1])
            row = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM collections WHERE id = $1",
                [collectionId]
            )
            expect(row.rows[0]?.likes_count).toBe(1)
        })
    })

    it("computes cafe_crawls likes_count from cafe_crawl_likes", async () => {
        await withClient(database!.url, async (client) => {
            const user1 = await insertUser(client)
            const user2 = await insertUser(client)
            const crawlId = await insertCrawl(client, user1)

            const like1 = id()
            const like2 = id()
            await client.query(
                `INSERT INTO cafe_crawl_likes (id, crawl_id, user_id) VALUES ($1, $2, $3), ($4, $2, $5)`,
                [like1, crawlId, user1, like2, user2]
            )
            let row = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM cafe_crawls WHERE id = $1",
                [crawlId]
            )
            expect(row.rows[0]?.likes_count).toBe(2)

            await client.query("DELETE FROM cafe_crawl_likes WHERE id = $1", [like2])
            row = await client.query<{ likes_count: number }>(
                "SELECT likes_count FROM cafe_crawls WHERE id = $1",
                [crawlId]
            )
            expect(row.rows[0]?.likes_count).toBe(1)
        })
    })

    it("computes discount_campaigns.current_redemptions from redemption logs", async () => {
        await withClient(database!.url, async (client) => {
            const owner = await insertUser(client)
            const user = await insertUser(client)
            const cafeId = await insertCafe(client)
            const campaignId = await insertCampaign(client, cafeId, owner)
            const otherCampaignId = await insertCampaign(client, cafeId, owner)
            const voucher = await insertVoucher(client, campaignId, user)

            const log1 = await insertRedemptionLog(
                client,
                voucher.voucherId,
                campaignId,
                cafeId,
                owner,
                voucher.code
            )
            const log2 = await insertRedemptionLog(
                client,
                voucher.voucherId,
                campaignId,
                cafeId,
                owner,
                voucher.code
            )

            let row = await client.query<{ current_redemptions: number }>(
                "SELECT current_redemptions FROM discount_campaigns WHERE id = $1",
                [campaignId]
            )
            expect(row.rows[0]?.current_redemptions).toBe(2)

            // Moving a log to another campaign fixes both counters.
            await client.query(
                "UPDATE voucher_redemption_logs SET campaign_id = $1 WHERE id = $2",
                [otherCampaignId, log2]
            )
            row = await client.query<{ current_redemptions: number }>(
                "SELECT current_redemptions FROM discount_campaigns WHERE id = $1",
                [campaignId]
            )
            expect(row.rows[0]?.current_redemptions).toBe(1)
            const other = await client.query<{ current_redemptions: number }>(
                "SELECT current_redemptions FROM discount_campaigns WHERE id = $1",
                [otherCampaignId]
            )
            expect(other.rows[0]?.current_redemptions).toBe(1)

            await client.query("DELETE FROM voucher_redemption_logs WHERE id = $1", [log1])
            row = await client.query<{ current_redemptions: number }>(
                "SELECT current_redemptions FROM discount_campaigns WHERE id = $1",
                [campaignId]
            )
            expect(row.rows[0]?.current_redemptions).toBe(0)
        })
    })

    it("keeps every invariant in the database catalog after migrations run", async () => {
        await withClient(database!.url, async (client) => {
            const constraints = await client.query<{ conname: string }>(
                `SELECT conname FROM pg_constraint
                  WHERE conrelid = '"user"'::regclass
                    AND conname = 'user_role_check'`
            )
            expect(constraints.rows.map((row) => row.conname)).toEqual([
                "user_role_check",
            ])

            const triggers = await client.query<{ name: string }>(`
                SELECT n.nspname || '.' || c.relname || '.' || t.tgname AS name
                  FROM pg_trigger t
                  JOIN pg_class c ON c.oid = t.tgrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE NOT t.tgisinternal
                   AND n.nspname = 'public'
            `)
            const triggerNames = triggers.rows.map((row) => row.name)
            for (const expected of [
                "public.cafe_menu_items.trg_cafe_menu_items_price_level",
                "public.voucher_redemption_logs.trg_voucher_redemption_logs_campaign_redemptions",
                "public.review_interactions.trg_review_interactions_review_likes",
                "public.collection_likes.trg_collection_likes_collection_likes",
                "public.cafe_crawl_likes.trg_cafe_crawl_likes_cafe_crawl_likes",
                "public.reviews.trg_reviews_likes_count_guard",
                "public.collections.trg_collections_likes_count_guard",
                "public.cafe_crawls.trg_cafe_crawls_likes_count_guard",
                "public.discount_campaigns.trg_discount_campaigns_redemptions_guard",
                "public.cafes.trg_cafes_price_level_guard",
                "public.cafes.set_updated_at_cafes",
                "public.reviews.set_updated_at_reviews",
                "public.profiles.set_updated_at_profiles",
                "public.cafe_menu_items.trigger_cafe_menu_items_updated_at",
                "public.owner_review_responses.trigger_owner_review_responses_update",
            ]) {
                expect(triggerNames).toContain(expected)
            }

            const functions = await client.query<{ name: string }>(`
                SELECT n.nspname || '.' || p.proname AS name
                  FROM pg_proc p
                  JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public'
            `)
            const functionNames = functions.rows.map((row) => row.name)
            for (const expected of [
                "public.recalculate_cafe_price_level",
                "public.recalculate_campaign_redemptions",
                "public.recalculate_review_likes_count",
                "public.recalculate_collection_likes_count",
                "public.recalculate_cafe_crawl_likes_count",
                "public.guard_reviews_likes_count",
                "public.guard_collections_likes_count",
                "public.guard_cafe_crawls_likes_count",
                "public.guard_campaign_redemptions",
                "public.guard_cafes_price_level",
            ]) {
                expect(functionNames).toContain(expected)
            }
        })
    })
})
